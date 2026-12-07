import fs from 'fs'
import os from 'os'
import path from 'path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getOpsFlagResult = vi.fn()
vi.mock('./telemetry', () => ({
  getOpsFlagResult: (...args: unknown[]) => getOpsFlagResult(...args)
}))

let configDirectory = ''
vi.mock('./paths', () => ({ configDir: () => configDirectory }))

import {
  _resetForTest,
  AGENT_AUTO_OPEN_FLAG_KEY,
  AGENT_AUTO_OPEN_STATE_FILE,
  COMPLETED_WORKFLOW_SETTING,
  comfySettingsFile,
  initAgentAutoOpen,
  recordCompletedWorkflow,
  shouldAutoOpenAgent
} from './agentAutoOpen'
import { OPS_FLAGS_FILE } from './opsFlag'

const BOOT = { distinctId: 'install-1' }
const ON = { kind: 'value', value: true }
const OFF = { kind: 'value', value: false }
const UNREACHABLE = { kind: 'unreachable' }

let buildDirectory = ''

const stateFile = (): string => path.join(configDirectory, AGENT_AUTO_OPEN_STATE_FILE)

function buildSettings(settings: unknown): string {
  const file = path.join(buildDirectory, `settings-${Math.random()}.json`)
  fs.writeFileSync(file, typeof settings === 'string' ? settings : JSON.stringify(settings))
  return file
}

const completedBuild = (): string => buildSettings({ [COMPLETED_WORKFLOW_SETTING]: true })

async function launch(flag: unknown): Promise<void> {
  _resetForTest()
  getOpsFlagResult.mockResolvedValueOnce(flag)
  await initAgentAutoOpen(BOOT)
}

beforeEach(() => {
  configDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-auto-open-'))
  buildDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-auto-open-build-'))
  getOpsFlagResult.mockReset()
  _resetForTest()
})

afterEach(() => {
  _resetForTest()
  fs.rmSync(configDirectory, { recursive: true, force: true })
  fs.rmSync(buildDirectory, { recursive: true, force: true })
})

describe('shouldAutoOpenAgent decision', () => {
  it.each([
    ['flag on, workflow completed', ON, true, true],
    ['flag on, no workflow completed', ON, false, false],
    ['flag off, workflow completed', OFF, true, false],
    ['flag off, no workflow completed', OFF, false, false],
    ['flag unreachable, workflow completed', UNREACHABLE, true, false],
    ['flag missing, workflow completed', { kind: 'value', value: undefined }, true, false],
    ['flag variant "on", workflow completed', { kind: 'value', value: 'on' }, true, true],
    ['flag variant "off", workflow completed', { kind: 'value', value: 'off' }, true, false],
    ['flag variant "control", workflow completed', { kind: 'value', value: 'control' }, true, false]
  ])('%s', async (_label, flag, completed, expected) => {
    if (completed) await recordCompletedWorkflow(completedBuild())

    await launch(flag)

    expect(shouldAutoOpenAgent()).toBe(expected)
    expect(getOpsFlagResult.mock.calls[0]?.[0]).toBe(AGENT_AUTO_OPEN_FLAG_KEY)
  })

  it('says yes once per device: the next ask in this launch and a later launch both get no', async () => {
    await recordCompletedWorkflow(completedBuild())
    await launch(ON)

    expect(shouldAutoOpenAgent()).toBe(true)
    expect(shouldAutoOpenAgent(), 'the next page in this launch').toBe(false)

    await launch(ON)
    expect(shouldAutoOpenAgent(), 'a later launch').toBe(false)
  })

  it('says no, then yes on the first ask after a workflow has been recorded', async () => {
    await launch(ON)
    expect(shouldAutoOpenAgent(), 'before any workflow completed').toBe(false)

    await recordCompletedWorkflow(completedBuild())

    expect(shouldAutoOpenAgent()).toBe(true)
    expect(shouldAutoOpenAgent()).toBe(false)
  })

  it('says no while this launch has not heard back about the flag', async () => {
    await recordCompletedWorkflow(completedBuild())
    _resetForTest()
    let answer: (result: unknown) => void = () => {}
    getOpsFlagResult.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))

    const init = initAgentAutoOpen(BOOT)
    expect(shouldAutoOpenAgent(), 'fetch still pending').toBe(false)

    answer(ON)
    await init
    expect(shouldAutoOpenAgent(), 'the answer is in').toBe(true)
  })

  it.each([
    ['answers off', OFF],
    ['cannot be reached', UNREACHABLE]
  ])('ignores an on value an earlier launch saved when this launch %s', async (_label, current) => {
    fs.writeFileSync(
      path.join(configDirectory, OPS_FLAGS_FILE),
      JSON.stringify({ [AGENT_AUTO_OPEN_FLAG_KEY]: { value: true, payload: null } })
    )
    await recordCompletedWorkflow(completedBuild())
    _resetForTest()
    getOpsFlagResult.mockReturnValueOnce(
      new Promise((resolve) => setTimeout(() => resolve(current), 20))
    )

    await initAgentAutoOpen(BOOT)

    expect(shouldAutoOpenAgent()).toBe(false)
  })

  it('never applies a flag answer that arrives after the fetch timed out', async () => {
    await recordCompletedWorkflow(completedBuild())
    await launch(UNREACHABLE)

    const onLate = getOpsFlagResult.mock.calls[0]?.[3]
    expect(onLate, 'no late-answer hook').toBeUndefined()
    expect(shouldAutoOpenAgent()).toBe(false)
  })

  it('does not say yes again after a corrupted state file is recovered from its backup', async () => {
    await recordCompletedWorkflow(completedBuild())
    await launch(ON)
    expect(shouldAutoOpenAgent()).toBe(true)

    fs.writeFileSync(stateFile(), '{not json')
    await recordCompletedWorkflow(completedBuild())
    await launch(ON)

    expect(shouldAutoOpenAgent()).toBe(false)
  })

  it('keeps the completed-workflow record when the state file is corrupted', async () => {
    await recordCompletedWorkflow(completedBuild())
    fs.writeFileSync(stateFile(), '{not json')

    await launch(ON)

    expect(shouldAutoOpenAgent()).toBe(true)
  })

  it('says no while "shown" cannot be written, and yes once it can', async () => {
    await recordCompletedWorkflow(completedBuild())
    fs.mkdirSync(`${stateFile()}.bak.tmp`)
    await launch(ON)

    expect(shouldAutoOpenAgent(), 'the write failed').toBe(false)

    fs.rmSync(`${stateFile()}.bak.tmp`, { recursive: true })
    expect(shouldAutoOpenAgent(), 'the write works again').toBe(true)
  })

  it('says no, and writes nothing, when neither the state file nor its backup can be read', async () => {
    await recordCompletedWorkflow(completedBuild())
    fs.writeFileSync(stateFile(), '{not json')
    fs.writeFileSync(`${stateFile()}.bak`, '{not json')
    await launch(ON)

    expect(shouldAutoOpenAgent()).toBe(false)
    expect(fs.readFileSync(stateFile(), 'utf-8')).toBe('{not json')
  })
})

describe('agent auto-open names shared with other projects', () => {
  it('uses the PostHog flag and the ComfyUI setting the frontend writes', () => {
    expect(AGENT_AUTO_OPEN_FLAG_KEY).toBe('agent_auto_open')
    expect(COMPLETED_WORKFLOW_SETTING).toBe('Comfy.Agent.CompletedWorkflow')
  })
})

describe('recordCompletedWorkflow', () => {
  const recorded = (): unknown =>
    fs.existsSync(stateFile())
      ? (JSON.parse(fs.readFileSync(stateFile(), 'utf-8')) as Record<string, unknown>)[
          'completedWorkflow'
        ]
      : undefined

  it.each([
    ['the setting is false', { [COMPLETED_WORKFLOW_SETTING]: false }],
    ['the setting is a string', { [COMPLETED_WORKFLOW_SETTING]: 'true' }],
    ['the setting is absent', { 'Comfy.ColorPalette': 'dark' }],
    ['the settings file is not JSON', '{not json'],
    ['the settings file is JSON null', 'null']
  ])('records nothing when %s', async (_label, settings) => {
    await recordCompletedWorkflow(buildSettings(settings))

    expect(recorded()).toBeUndefined()
  })

  it('records nothing for a missing settings file or an unknown location', async () => {
    await recordCompletedWorkflow(path.join(buildDirectory, 'missing.json'))
    await recordCompletedWorkflow(null)

    expect(recorded()).toBeUndefined()
  })

  it('keeps the record once set, whatever a later build says', async () => {
    await recordCompletedWorkflow(completedBuild())
    await recordCompletedWorkflow(buildSettings({ [COMPLETED_WORKFLOW_SETTING]: false }))

    expect(recorded()).toBe(true)
  })

  it('leaves an unreadable state file alone', async () => {
    fs.writeFileSync(stateFile(), '{not json')

    await recordCompletedWorkflow(completedBuild())

    expect(fs.readFileSync(stateFile(), 'utf-8')).toBe('{not json')
  })
})

describe('comfySettingsFile', () => {
  const root = path.resolve('/builds/one')

  it("reads the default user's settings in the build's own user directory", () => {
    expect(comfySettingsFile({ cwd: root, args: ['-s', path.join('ComfyUI', 'main.py')] })).toBe(
      path.join(root, 'ComfyUI', 'user', 'default', 'comfy.settings.json')
    )
  })

  it('follows a --user-directory the launch passes', () => {
    const userDir = path.resolve('/data/comfy-user')

    expect(
      comfySettingsFile({
        cwd: root,
        args: ['-s', path.join('ComfyUI', 'main.py'), '--user-directory', userDir]
      })
    ).toBe(path.join(userDir, 'default', 'comfy.settings.json'))
  })

  it('follows the last --user-directory, as ComfyUI does', () => {
    const adopted = path.resolve('/adopted')
    const override = path.resolve('/data/override')

    expect(
      comfySettingsFile({
        cwd: root,
        args: [
          '-s',
          path.join('ComfyUI', 'main.py'),
          '--base-directory',
          adopted,
          '--user-directory',
          path.join(adopted, 'user'),
          `--user-directory=${override}`
        ]
      })
    ).toBe(path.join(override, 'default', 'comfy.settings.json'))
  })

  it('uses the user folder of a --base-directory, and resolves a relative path from the launch folder', () => {
    const base = path.resolve('/data/base')

    expect(comfySettingsFile({ cwd: root, args: ['--base-directory', base] })).toBe(
      path.join(base, 'user', 'default', 'comfy.settings.json')
    )
    expect(comfySettingsFile({ cwd: root, args: ['--user-directory', 'my-user'] })).toBe(
      path.join(root, 'my-user', 'default', 'comfy.settings.json')
    )
  })

  it('has no answer for a launch without a working directory or arguments', () => {
    expect(comfySettingsFile({ args: [] })).toBeNull()
    expect(comfySettingsFile({ cwd: root })).toBeNull()
  })
})

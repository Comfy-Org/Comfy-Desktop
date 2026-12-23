import crypto from 'crypto'
import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mirrors = { pypiMirror: 'https://mirror.example/simple/', useChineseMirrors: false }

vi.mock('../settings', () => ({
  getMirrorConfig: () => mirrors
}))

import type * as pip from './pip'

vi.mock('./pip', async (importOriginal) => ({
  PYTORCH_RE: (await importOriginal<typeof pip>()).PYTORCH_RE,
  VALID_PIP_NAME: (await importOriginal<typeof pip>()).VALID_PIP_NAME,
  PYPI_INDEX_URL: (await importOriginal<typeof pip>()).PYPI_INDEX_URL,
  getPipIndexArgs: (await importOriginal<typeof pip>()).getPipIndexArgs,
  installFilteredRequirementsDetailed: vi.fn(async () => ({ code: 0, output: '' })),
  runUvPipDetailed: vi.fn(async () => ({ code: 0, output: '[]' }))
}))

const execCalls: { cmd: string; args: string[] }[] = []
const execAnswered: string[] = []
const slowTaskkill = { ms: 0 }
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcessModule>()
  const execFile = vi.fn(
    (
      cmd: string,
      args: string[],
      _opts: unknown,
      cb: (e: unknown, o: string, s: string) => void
    ) => {
      execCalls.push({ cmd, args })
      const discovery = cmd === 'pgrep' || cmd === 'powershell.exe'
      const answer = (): void => {
        execAnswered.push(cmd)
        cb(null, discovery ? '4242\n' : '', '')
      }
      if (slowTaskkill.ms > 0) setTimeout(answer, slowTaskkill.ms)
      else answer()
      return {}
    }
  )
  const spawn = vi.fn(actual.spawn)
  return { ...actual, execFile, spawn, default: { ...actual, execFile, spawn } }
})

import {
  brokenInstalledPackage,
  installAgentRequirements,
  invalidCachedWheel,
  planAgentRequirementsInstall,
  prefetchAgentRequirements,
  prepareAgentPrefetch,
  _resetAgentPrefetchesForTest,
  holdAgentPrefetch,
  restoreCoreFrontend,
  stopAgentPrefetches,
  uvErrorTail
} from './agentRequirementsLaunch'
import type { PrefetchRequest } from './agentRequirementsLaunch'
import type { PrefetchReport } from './agentRequirementsOverride'
import * as telemetry from './telemetry'
import { _setStageDepsForTest } from './agentWheelhouse'
import { installFilteredRequirementsDetailed, runUvPipDetailed, PYPI_INDEX_URL } from './pip'
import { spawn } from 'child_process'
import { getUvPath, getVenvDir, getVenvPythonPath, getLegacyVenvUvPath } from './pythonEnv'
import { findSitePackages } from '../sources/standalone/envPaths'
import type { InstallationRecord } from '../installations'
import type * as ChildProcessModule from 'child_process'

const mockInstall = vi.mocked(installFilteredRequirementsDetailed)
const mockUvPip = vi.mocked(runUvPipDetailed)

let installDir = ''

function touch(target: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, '')
}

function managedInstall(): InstallationRecord {
  touch(getUvPath(installDir))
  touch(getVenvPythonPath(installDir))
  return { installPath: installDir } as unknown as InstallationRecord
}

function writeAgentRequirements(): string {
  const reqPath = path.join(installDir, 'ComfyUI', 'agent_requirements.txt')
  fs.mkdirSync(path.dirname(reqPath), { recursive: true })
  fs.writeFileSync(reqPath, 'comfyui-agent==1.0.0\n')
  return reqPath
}

describe('planAgentRequirementsInstall', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-reqs-'))
    fs.mkdirSync(path.join(installDir, 'ComfyUI'), { recursive: true })
  })

  afterEach(() => {
    fs.rmSync(installDir, { recursive: true, force: true })
  })

  it('plans the install when the user typed the flag by hand', () => {
    const reqPath = writeAgentRequirements()
    const inst = managedInstall()

    expect(
      planAgentRequirementsInstall(inst, ['-s', 'main.py', '--enable-agent', '--listen'])
    ).toEqual({
      reqPath,
      uvPath: getUvPath(installDir),
      pythonPath: getVenvPythonPath(installDir),
      installPath: installDir
    })
  })

  it('plans nothing for a Comfy Cloud entry, which has no local install', () => {
    const cloud = {
      id: 'cloud',
      name: 'Comfy Cloud',
      sourceId: 'cloud'
    } as unknown as InstallationRecord

    expect(planAgentRequirementsInstall(cloud, ['--enable-agent'])).toBeNull()
  })

  it('plans the install when a beta grant added the flag', () => {
    const reqPath = writeAgentRequirements()
    const inst = managedInstall()

    const plan = planAgentRequirementsInstall(inst, [
      '-s',
      'main.py',
      '--feature-flag',
      'show_signin_button=true',
      '--enable-agent',
      '--listen'
    ])

    expect(plan?.reqPath).toBe(reqPath)
  })

  it('plans nothing when the flag is absent', () => {
    writeAgentRequirements()
    const inst = managedInstall()

    expect(planAgentRequirementsInstall(inst, ['-s', 'main.py', '--listen'])).toBeNull()
  })

  it('plans nothing when core ships no agent requirements file', () => {
    const inst = managedInstall()

    expect(planAgentRequirementsInstall(inst, ['--enable-agent'])).toBeNull()
  })

  it('plans nothing for an install with no Desktop-managed Python environment', () => {
    writeAgentRequirements()
    const inst = { installPath: installDir } as unknown as InstallationRecord

    expect(planAgentRequirementsInstall(inst, ['--enable-agent'])).toBeNull()
  })

  it('plans nothing when uv is missing from an otherwise managed install', () => {
    writeAgentRequirements()
    touch(getVenvPythonPath(installDir))
    const inst = { installPath: installDir } as unknown as InstallationRecord

    expect(planAgentRequirementsInstall(inst, ['--enable-agent'])).toBeNull()
  })

  it('targets the legacy venv for an adopted install', () => {
    const reqPath = writeAgentRequirements()
    const adoptedBaseDir = path.join(installDir, 'legacy')
    const adoptedPythonPath = path.join(adoptedBaseDir, '.venv', 'python-for-test')
    touch(getLegacyVenvUvPath(adoptedBaseDir))
    touch(adoptedPythonPath)
    const inst = {
      installPath: installDir,
      adopted: true,
      adoptedBaseDir,
      adoptedPythonPath
    } as unknown as InstallationRecord

    expect(planAgentRequirementsInstall(inst, ['--enable-agent'])).toEqual({
      reqPath,
      uvPath: getLegacyVenvUvPath(adoptedBaseDir),
      pythonPath: adoptedPythonPath,
      installPath: installDir
    })
  })
})

describe('installAgentRequirements', () => {
  let plan: PrefetchRequest['plan']
  let dir = ''

  beforeEach(() => {
    vi.clearAllMocks()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-install-'))
    plan = {
      reqPath: path.join(dir, 'ComfyUI', 'agent_requirements.txt'),
      uvPath: '/inst/standalone-env/bin/uv',
      pythonPath: '/inst/ComfyUI/.venv/bin/python3',
      installPath: dir
    }
    fs.mkdirSync(path.dirname(plan.reqPath), { recursive: true })
    fs.writeFileSync(plan.reqPath, 'comfy-agent==0.2.0\n')
  })

  afterEach(() => {
    mockInstall.mockReset()
    mockInstall.mockResolvedValue({ code: 0, output: '' })
    mockUvPip.mockReset()
    mockUvPip.mockResolvedValue({ code: 0, output: '[]' })
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const online = (
    impl: (...args: Parameters<typeof installFilteredRequirementsDetailed>) => unknown
  ) =>
    mockInstall.mockImplementation(async (...args) =>
      (args[8] as string[]).includes('--offline')
        ? { code: 1, output: '' }
        : (impl(...args) as ReturnType<typeof installFilteredRequirementsDetailed>)
    )

  it("checks uv's cache without writing, then installs the planned file from it through the shared uv helper", async () => {
    const sendOutput = vi.fn()

    await installAgentRequirements(plan, sendOutput)

    expect(
      mockInstall.mock.calls[0]![8],
      "a check takes no lock on a wheel another install's download is fetching"
    ).toEqual(['--offline', '--dry-run'])
    expect(mockInstall).toHaveBeenLastCalledWith(
      expect.stringMatching(/\.launch-agent-reqs-[\w-]+-core\.txt$/),
      plan.uvPath,
      plan.pythonPath,
      plan.installPath,
      expect.stringMatching(/^\.launch-agent-reqs-[\w-]+\.txt$/),
      expect.any(Function),
      expect.any(AbortSignal),
      mirrors,
      ['--offline'],
      expect.any(Function),
      undefined,
      undefined
    )
    expect(mockInstall, 'a cache hit downloads nothing').toHaveBeenCalledTimes(2)
    expect(sendOutput.mock.calls.join('')).toContain('Installing agent requirements')
  })

  it("installs ComfyUI's agent line with the Go agent, so comfy-cli comes with it", async () => {
    fs.writeFileSync(plan.reqPath, 'comfy-agent\n')
    const installed: string[] = []
    mockInstall.mockImplementation(async (file) => {
      installed.push(fs.readFileSync(file, 'utf-8'))
      return { code: 0, output: '' }
    })

    await installAgentRequirements(plan, vi.fn())

    expect(installed).toEqual(['comfy-agent[go-nonfree]\n', 'comfy-agent[go-nonfree]\n'])
    expect(fs.readFileSync(plan.reqPath, 'utf-8'), "ComfyUI's own file is not changed").toBe(
      'comfy-agent\n'
    )
    expect(
      fs.readdirSync(dir).filter((name) => name.endsWith('-core.txt')),
      'the copy is removed after the install'
    ).toEqual([])
  })

  it("installs ComfyUI's file itself when it already names the Go agent", async () => {
    fs.writeFileSync(plan.reqPath, 'comfy-agent\ncomfy-agent-go\n')

    await installAgentRequirements(plan, vi.fn())

    expect(mockInstall.mock.calls.map((args) => args[0])).toEqual([plan.reqPath, plan.reqPath])
  })

  it('downloads the missing wheels in parallel into a scratch target, with the mirrors, when the cache misses', async () => {
    online(async () => ({ code: 0, output: ' + comfy-agent==0.2.0\n' }))

    await installAgentRequirements(plan, vi.fn())

    const [resolve, fetch] = mockInstall.mock.calls.slice(1, 3)
    expect(resolve![7]).toBe(mirrors)
    expect(resolve![8]).toEqual(['--dry-run'])
    expect(fetch![7]).toBe(mirrors)
    expect((fetch![8] as string[]).slice(0, 2)).toEqual(['--no-deps', '--target'])
    expect(fetch![10], 'a launch waits on this, so it downloads in parallel').toBeUndefined()
  })

  it('sweeps what a crashed attempt left an hour ago, and leaves a younger attempt alone', async () => {
    const old = path.join(dir, '.launch-agent-fetch-1-7')
    const young = path.join(dir, '.launch-agent-fetch-1-8')
    for (const target of [old, young]) {
      fs.mkdirSync(path.join(target, 'comfy_agent'), { recursive: true })
      fs.writeFileSync(`${target}-src.txt`, 'comfy-agent==0.2.0\n')
    }
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000)
    fs.utimesSync(old, twoHoursAgo, twoHoursAgo)
    fs.utimesSync(`${old}-src.txt`, twoHoursAgo, twoHoursAgo)
    online(async () => ({ code: 0, output: '' }))
    const lstat = vi.spyOn(fs.promises, 'lstat')
    const rm = vi.spyOn(fs.promises, 'rm')
    try {
      await installAgentRequirements(plan, vi.fn())
      const seeded = [old, `${old}-src.txt`, young, `${young}-src.txt`]
      await vi.waitFor(
        () => expect(lstat.mock.calls.map(([at]) => at)).toEqual(expect.arrayContaining(seeded)),
        { timeout: 10_000 }
      )
      await Promise.allSettled(lstat.mock.results.map(({ value }) => value))
      await new Promise((resolve) => setImmediate(resolve))
      await Promise.allSettled(rm.mock.results.map(({ value }) => value))
    } finally {
      lstat.mockRestore()
      rm.mockRestore()
    }

    expect(fs.existsSync(old), 'the stale target dir is gone').toBe(false)
    expect(fs.existsSync(`${old}-src.txt`)).toBe(false)
    expect(fs.existsSync(young), 'a live attempt may still own it').toBe(true)
    expect(fs.existsSync(`${young}-src.txt`)).toBe(true)
  }, 15_000)

  it('clears only its own scratch files, not those of a concurrent attempt whose tag it prefixes', async () => {
    let miss = true
    const resolving: { tag: string; finish: () => void }[] = []
    mockInstall.mockImplementation(async (...args) => {
      if ((args[8] as string[]).includes('--offline')) return { code: miss ? 1 : 0, output: '' }
      const tag = /^(\.launch-agent-fetch-\d+-\d+)-/.exec(String(args[4]))![1]!
      return new Promise((resolve) =>
        resolving.push({ tag, finish: () => resolve({ code: 0, output: '' }) })
      )
    })
    const attempt = (tag: string): number => Number(tag.slice(tag.lastIndexOf('-') + 1))
    const own = (tag: string): string[] =>
      fs.readdirSync(dir).filter((name) => name === tag || name.startsWith(`${tag}-`))

    const first = installAgentRequirements(plan, vi.fn())
    await vi.waitFor(() => expect(resolving).toHaveLength(1))
    const n = attempt(resolving[0]!.tag)
    miss = false
    for (let used = n; used < n * 10 - 2; used++) await installAgentRequirements(plan, vi.fn())
    miss = true
    const second = installAgentRequirements(plan, vi.fn())
    await vi.waitFor(() => expect(resolving).toHaveLength(2))
    const secondTag = resolving[1]!.tag
    expect(secondTag, 'the second tag extends the first').toBe(`${resolving[0]!.tag}0`)
    fs.mkdirSync(path.join(dir, secondTag))
    const secondFiles = own(secondTag)

    resolving[0]!.finish()
    await first

    expect(own(resolving[0]!.tag), 'the first attempt cleared its own').toEqual([])
    expect(own(secondTag), 'and left the running one its files and --target dir').toEqual(
      secondFiles
    )
    expect(secondFiles).toEqual(expect.arrayContaining([secondTag, `${secondTag}-src.txt`]))
    resolving[1]!.finish()
    await second
    expect(own(secondTag)).toEqual([])
  })

  const INVALID_WHEEL_OUTPUT =
    'error: Failed to install: comfy_agent-0.2.0-py3-none-win_amd64.whl (comfy-agent==0.2.0)\n' +
    '  Caused by: comfy_agent-0.2.0-py3-none-win_amd64.whl: The wheel is invalid: Metadata field Name not found\n'

  const cacheCleans = (): string[][] =>
    mockUvPip.mock.calls.map((args) => args[1]).filter((args) => args[0] === 'cache')

  it("removes a damaged cached wheel from uv's cache once and installs again", async () => {
    let damaged = true
    mockInstall.mockImplementation(async () => {
      if (damaged) return { code: 1, output: INVALID_WHEEL_OUTPUT }
      return { code: 0, output: '' }
    })
    mockUvPip.mockImplementation(async (_uv, args) => {
      if (args[0] === 'cache') damaged = false
      return { code: 0, output: '' }
    })
    const emit = vi.spyOn(telemetry, 'emit')
    const sendOutput = vi.fn()

    await installAgentRequirements(plan, sendOutput)

    expect(cacheCleans()).toEqual([['cache', 'clean', 'comfy-agent']])
    expect(mockUvPip.mock.calls.find((args) => args[1][0] === 'cache')![2]).toBe(plan.installPath)
    expect(mockInstall.mock.calls.at(-1)![8], 'installs from the fresh cache').toEqual([
      '--offline'
    ])
    expect(emit).toHaveBeenCalledWith('comfy.platform.agent_requirements_cache_purged', {
      package: 'comfy-agent',
      cleaned: true
    })
    expect(sendOutput.mock.calls.join('')).toContain("uv's cached copy of comfy-agent is damaged")
    emit.mockRestore()
  })

  it('removes a damaged cached wheel at most once per launch, so a bad download cannot loop', async () => {
    mockInstall.mockResolvedValue({ code: 1, output: INVALID_WHEEL_OUTPUT })
    mockUvPip.mockResolvedValue({ code: 0, output: '' })

    await installAgentRequirements(plan, vi.fn())

    expect(cacheCleans()).toHaveLength(1)
  })

  it("gives up on a cache clean that waits on uv's lock, so the launch is not held", async () => {
    mockInstall.mockResolvedValue({ code: 1, output: INVALID_WHEEL_OUTPUT })
    let cleanSignal: AbortSignal | undefined
    mockUvPip.mockImplementation(async (_uv, args, _cwd, _out, uvSignal) => {
      if (args[0] === 'cache') cleanSignal = uvSignal
      return { code: 0, output: '' }
    })

    await installAgentRequirements(plan, vi.fn())

    expect(cleanSignal, 'the clean runs under a deadline').toBeInstanceOf(AbortSignal)
    expect(cleanSignal!.aborted).toBe(false)
  })

  it('leaves the cache alone when an install fails for any other reason', async () => {
    online(async () => ({ code: 2, output: 'error: Failed to download comfy-agent\n' }))

    await installAgentRequirements(plan, vi.fn())

    expect(cacheCleans()).toEqual([])
  })

  const BROKEN_PYYAML_OUTPUT =
    'error: Failed to read `pyyaml==6.0.3`\n' +
    '  cause: Failed to read metadata from installed package `pyyaml==6.0.3`\n' +
    '  cause: failed to open file `C:\\inst\\ComfyUI\\.venv\\Lib\\site-packages\\pyyaml-6.0.3.dist-info\\METADATA`: The system cannot find the file specified. (os error 2)\n'

  const repairs = (): { file: string; args: string[] }[] =>
    mockInstall.mock.calls.flatMap((args) =>
      (args[8] as string[]).includes('--reinstall-package')
        ? [{ file: path.basename(args[0]), args: args[8] as string[] }]
        : []
    )

  it('reinstalls a package whose install record is missing, then installs the agent', async () => {
    let broken = true
    const repairFiles: string[] = []
    mockInstall.mockImplementation(async (reqPath, ...rest) => {
      const extraArgs = rest[7] as string[]
      if (extraArgs.includes('--reinstall-package')) {
        repairFiles.push(fs.readFileSync(reqPath, 'utf-8'))
        broken = false
        return { code: 0, output: '' }
      }
      return broken ? { code: 2, output: BROKEN_PYYAML_OUTPUT } : { code: 0, output: '' }
    })
    const emit = vi.spyOn(telemetry, 'emit')
    const sendOutput = vi.fn()

    await installAgentRequirements(plan, sendOutput)

    expect(repairs().map((r) => r.args)).toEqual([
      ['--offline', '--no-deps', '--reinstall-package', 'pyyaml']
    ])
    expect(repairFiles, 'reinstalls the version that was installed').toEqual(['pyyaml==6.0.3\n'])
    expect(mockInstall.mock.calls.at(-1)![8], 'then installs the agent from the cache').toEqual([
      '--offline'
    ])
    expect(emit).toHaveBeenCalledWith('comfy.platform.agent_requirements_env_repaired', {
      package: 'pyyaml',
      repaired: true,
      online: false
    })
    expect(sendOutput.mock.calls.join('')).toContain('pyyaml 6.0.3')
    expect(
      fs.readdirSync(dir).filter((name) => name.startsWith('.launch-agent-repair-')),
      'removes its requirement file'
    ).toEqual([])
    emit.mockRestore()
  })

  it('downloads the damaged package when the cache does not hold it', async () => {
    let broken = true
    mockInstall.mockImplementation(async (_reqPath, ...rest) => {
      const extraArgs = rest[7] as string[]
      if (extraArgs.includes('--reinstall-package')) {
        if (extraArgs.includes('--offline')) return { code: 1, output: 'error: not in cache\n' }
        broken = false
        return { code: 0, output: '' }
      }
      return broken ? { code: 2, output: BROKEN_PYYAML_OUTPUT } : { code: 0, output: '' }
    })
    const emit = vi.spyOn(telemetry, 'emit')

    await installAgentRequirements(plan, vi.fn())

    expect(repairs().map((r) => r.args)).toEqual([
      ['--offline', '--no-deps', '--reinstall-package', 'pyyaml'],
      ['--no-deps', '--reinstall-package', 'pyyaml']
    ])
    expect(emit).toHaveBeenCalledWith('comfy.platform.agent_requirements_env_repaired', {
      package: 'pyyaml',
      repaired: true,
      online: true
    })
    emit.mockRestore()
  })

  it('tries each damaged package once, so a repair that does not take cannot loop', async () => {
    mockInstall.mockImplementation(async (_reqPath, ...rest) =>
      (rest[7] as string[]).includes('--reinstall-package')
        ? { code: 1, output: 'error: not in cache\n' }
        : { code: 2, output: BROKEN_PYYAML_OUTPUT }
    )
    const emit = vi.spyOn(telemetry, 'emit')

    await installAgentRequirements(plan, vi.fn())

    expect(repairs()).toHaveLength(2)
    expect(
      emit.mock.calls.filter(([name]) => name === 'comfy.platform.agent_requirements_env_repaired')
    ).toEqual([
      [
        'comfy.platform.agent_requirements_env_repaired',
        { package: 'pyyaml', repaired: false, online: true }
      ]
    ])
    emit.mockRestore()
  })

  it('reinstalls a package at most once even when the repair reports success', async () => {
    mockInstall.mockImplementation(async (_reqPath, ...rest) =>
      (rest[7] as string[]).includes('--reinstall-package')
        ? { code: 0, output: '' }
        : { code: 2, output: BROKEN_PYYAML_OUTPUT }
    )

    await installAgentRequirements(plan, vi.fn())

    expect(repairs().map((r) => r.args)).toEqual([
      ['--offline', '--no-deps', '--reinstall-package', 'pyyaml']
    ])
  })

  it('reinstalls nothing when an install fails for any other reason', async () => {
    mockInstall.mockResolvedValue({ code: 2, output: 'error: Failed to download comfy-agent\n' })

    await installAgentRequirements(plan, vi.fn())

    expect(repairs()).toEqual([])
  })

  it('reports a failed install and resolves so the launch continues', async () => {
    online(async () => ({ code: 2, output: 'No solution found\n' }))
    const sendOutput = vi.fn()

    await expect(installAgentRequirements(plan, sendOutput)).resolves.toBeUndefined()

    expect(sendOutput.mock.calls.join('')).toContain('exited with code 2')
  })

  it('does not reprint uv output it already streamed', async () => {
    online(async (...args: Parameters<typeof installFilteredRequirementsDetailed>) => {
      const stream = args[5]
      stream('ERROR: No solution found for comfyui-agent\n')
      return { code: 1, output: 'ERROR: No solution found for comfyui-agent\n' }
    })
    const sendOutput = vi.fn()

    await installAgentRequirements(plan, sendOutput)

    const reported = sendOutput.mock.calls.join('')
    expect(reported.match(/No solution found/g)).toHaveLength(1)
    expect(reported).toContain('exited with code 1')
  })

  it('reports a thrown install and resolves so the launch continues', async () => {
    online(async () => {
      throw new Error('EACCES: permission denied')
    })
    const sendOutput = vi.fn()

    await expect(installAgentRequirements(plan, sendOutput)).resolves.toBeUndefined()

    expect(sendOutput.mock.calls.join('')).toContain('EACCES: permission denied')
  })

  it('abandons an install that outlives the ceiling and lets the launch continue', async () => {
    vi.useFakeTimers()
    try {
      let uvSignal: AbortSignal | undefined
      online(async (...args: Parameters<typeof installFilteredRequirementsDetailed>) => {
        uvSignal = args[6]
        return new Promise((resolve) => {
          uvSignal!.addEventListener('abort', () => resolve({ code: 1, output: '' }), {
            once: true
          })
        })
      })
      const sendOutput = vi.fn()

      const pending = installAgentRequirements(plan, sendOutput)
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(20_000)
      await expect(pending).resolves.toBeUndefined()

      expect(uvSignal?.aborted).toBe(true)
      expect(sendOutput.mock.calls.join('')).toContain('continuing without it')
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops waiting for a uv that never exits after being killed', async () => {
    vi.useFakeTimers()
    try {
      online(() => new Promise<never>(() => {}))
      const sendOutput = vi.fn()

      const pending = installAgentRequirements(plan, sendOutput)
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(20_000)
      await vi.advanceTimersByTimeAsync(10_000)

      await expect(pending).resolves.toBeUndefined()
      expect(sendOutput.mock.calls.join('')).toContain('uv did not stop')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps waiting while uv is still within the grace period', async () => {
    vi.useFakeTimers()
    try {
      online(async (...args: Parameters<typeof installFilteredRequirementsDetailed>) => {
        const uvSignal = args[6]!
        return new Promise((resolve) => {
          uvSignal.addEventListener(
            'abort',
            () => setTimeout(() => resolve({ code: 1, output: '' }), 2_000),
            { once: true }
          )
        })
      })
      const sendOutput = vi.fn()

      const pending = installAgentRequirements(plan, sendOutput)
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(20_000)
      await vi.advanceTimersByTimeAsync(2_000)
      await pending

      const reported = sendOutput.mock.calls.join('')
      expect(reported).toContain('continuing without it')
      expect(reported).not.toContain('uv did not stop')
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports success for an install that finishes inside the grace period', async () => {
    vi.useFakeTimers()
    try {
      online(async (...args: Parameters<typeof installFilteredRequirementsDetailed>) => {
        const uvSignal = args[6]!
        return new Promise((resolve) => {
          uvSignal.addEventListener(
            'abort',
            () => setTimeout(() => resolve({ code: 0, output: '' }), 1_000),
            { once: true }
          )
        })
      })
      const sendOutput = vi.fn()

      const pending = installAgentRequirements(plan, sendOutput)
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(20_000)
      await vi.advanceTimersByTimeAsync(1_000)
      await pending

      const reported = sendOutput.mock.calls.join('')
      expect(reported).not.toContain('without it')
      expect(reported).not.toContain('uv did not stop')
      expect(reported).not.toContain('exited with code')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not cancel the launch when the ceiling fires', async () => {
    vi.useFakeTimers()
    try {
      const launchAbort = new AbortController()
      online(async (...args: Parameters<typeof installFilteredRequirementsDetailed>) => {
        const uvSignal = args[6]!
        return new Promise((resolve) => {
          uvSignal.addEventListener('abort', () => resolve({ code: 1, output: '' }), {
            once: true
          })
        })
      })

      const pending = installAgentRequirements(plan, vi.fn(), launchAbort.signal)
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(20_000)
      await pending

      expect(launchAbort.signal.aborted).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves the deadline behind no timer once the install finishes', async () => {
    vi.useFakeTimers()
    try {
      await installAgentRequirements(plan, vi.fn())
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('kills uv when the launch itself is cancelled', async () => {
    const launchAbort = new AbortController()
    let uvSignal: AbortSignal | undefined
    online(async (...args: Parameters<typeof installFilteredRequirementsDetailed>) => {
      uvSignal = args[6]
      launchAbort.abort()
      return { code: 1, output: '' }
    })

    await installAgentRequirements(plan, vi.fn(), launchAbort.signal)

    expect(uvSignal?.aborted).toBe(true)
  })

  it('stays quiet about a thrown install when the launch was cancelled', async () => {
    const launchAbort = new AbortController()
    online(async () => {
      launchAbort.abort()
      throw new Error('EIO')
    })
    const sendOutput = vi.fn()

    await installAgentRequirements(plan, sendOutput, launchAbort.signal)

    expect(sendOutput.mock.calls.join('')).not.toContain('EIO')
  })

  it('stays quiet about the exit code when the launch was cancelled mid-install', async () => {
    const abort = new AbortController()
    online(async () => {
      abort.abort()
      return { code: 1, output: '' }
    })
    const sendOutput = vi.fn()

    await installAgentRequirements(plan, sendOutput, abort.signal)

    expect(sendOutput.mock.calls.join('')).not.toContain('exited with code')
  })
})

describe('invalidCachedWheel', () => {
  it('names the package of the wheel uv calls invalid', () => {
    expect(
      invalidCachedWheel(
        'comfy_agent-0.2.0-py3-none-win_amd64.whl: The wheel is invalid: Metadata field Name not found'
      )
    ).toBe('comfy-agent')
  })

  it('reads the wheel name out of a full Windows cache path', () => {
    expect(
      invalidCachedWheel(
        '  Caused by: C:\\Users\\x\\AppData\\Local\\uv\\cache\\comfy_agent_go-0.2.0-py3-none-win_amd64.whl: The wheel is invalid: Metadata field Name not found'
      )
    ).toBe('comfy-agent-go')
  })

  it('reads the wheel name from the line above when uv puts the cause on its own line', () => {
    expect(
      invalidCachedWheel(
        'error: Failed to install: comfy_agent-0.2.0-py3-none-win_amd64.whl (comfy-agent==0.2.0)\n' +
          '  Caused by: The wheel is invalid: Metadata field Name not found\n'
      )
    ).toBe('comfy-agent')
  })

  it('names nothing for any other uv error', () => {
    expect(invalidCachedWheel('error: No solution found when resolving dependencies')).toBeNull()
    expect(
      invalidCachedWheel('error: Failed to download comfy_agent-0.2.0-py3-none-any.whl')
    ).toBeNull()
  })
})

describe('brokenInstalledPackage', () => {
  it('names an installed package whose METADATA is missing', () => {
    expect(
      brokenInstalledPackage(
        'error: Failed to read `prompt-toolkit==3.0.53`\n' +
          '  cause: Failed to read metadata from installed package `prompt-toolkit==3.0.53`\n' +
          '  cause: failed to open file `<install>\\ComfyUI\\.venv\\Lib\\site-packages\\prompt_toolkit-3.0.53.dist-info\\METADATA`: (os error 2)\n'
      )
    ).toEqual({ name: 'prompt-toolkit', version: '3.0.53' })
  })

  it("reads uv's older wording and a METADATA file it cannot parse", () => {
    expect(
      brokenInstalledPackage(
        'error: Failed to read metadata for: comfy-cli-slim==1.29.0.post6\n' +
          '  Caused by: Failed to parse METADATA file: `ComfyUI\\.venv\\Lib\\site-packages\\comfy_cli_slim-1.29.0.post6.dist-info\\METADATA`\n'
      )
    ).toEqual({ name: 'comfy-cli-slim', version: '1.29.0.post6' })
    expect(
      brokenInstalledPackage(
        'error: Failed to read metadata for: pyyaml==6.0.3\n' +
          '  cause: failed to open file `/inst/ComfyUI/.venv/lib/python3.12/site-packages/pyyaml-6.0.3.dist-info/METADATA`: No such file or directory (os error 2)\n'
      )
    ).toEqual({ name: 'pyyaml', version: '6.0.3' })
  })

  it('names nothing for a PyTorch package, which the requirement filter would drop', () => {
    expect(
      brokenInstalledPackage(
        'error: Failed to read `torch==2.9.1`\n' +
          '  cause: Failed to read metadata from installed package `torch==2.9.1`\n' +
          '  cause: failed to open file `<install>\\ComfyUI\\.venv\\Lib\\site-packages\\torch-2.9.1.dist-info\\METADATA`: (os error 2)\n'
      )
    ).toBeNull()
  })

  it('names nothing when the metadata error is not about an installed package', () => {
    expect(
      brokenInstalledPackage(
        'error: Failed to read metadata for: comfy-agent==0.2.0\n  Caused by: HTTP status client error (404)\n'
      )
    ).toBeNull()
    expect(
      brokenInstalledPackage('error: No solution found when resolving dependencies')
    ).toBeNull()
    expect(brokenInstalledPackage('')).toBeNull()
  })
})

describe('installAgentRequirements handing over to the background download', () => {
  let dir = ''
  let plan: PrefetchRequest['plan']

  beforeEach(() => {
    vi.clearAllMocks()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-handover-'))
    plan = {
      reqPath: path.join(dir, 'agent_requirements.txt'),
      uvPath: '/uv',
      pythonPath: '/py',
      installPath: dir
    }
    fs.writeFileSync(plan.reqPath, 'comfy-agent==0.2.0\n')
  })

  afterEach(() => {
    mockInstall.mockReset()
    mockInstall.mockResolvedValue({ code: 0, output: '' })
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const networkExits = (code: number, output = ''): void => {
    mockInstall.mockImplementation(async (...args) =>
      (args[8] as string[]).includes('--offline') ? { code: 1, output: '' } : { code, output }
    )
  }

  it("hands over core file's text when it does not download in time, and says so", async () => {
    networkExits(2)
    const onDeferred = vi.fn()
    const sendOutput = vi.fn()

    await installAgentRequirements(plan, sendOutput, undefined, undefined, null, onDeferred)

    expect(onDeferred).toHaveBeenCalledWith(
      { plan, steps: [{ text: 'comfy-agent[go-nonfree]==0.2.0\n' }], signature: 'core' },
      'agent'
    )
    expect(sendOutput.mock.calls.join('')).toContain(
      'Downloading the agent in the background; it starts on the next launch'
    )
  })

  it('hands over nothing for requirements uv proved unsatisfiable', async () => {
    networkExits(1, 'error: No solution found when resolving dependencies\n')
    const onDeferred = vi.fn()
    const sendOutput = vi.fn()

    await installAgentRequirements(plan, sendOutput, undefined, undefined, null, onDeferred)

    expect(onDeferred, 'no download can fix a resolve with no solution').not.toHaveBeenCalled()
    expect(sendOutput.mock.calls.join('')).not.toContain('next launch')
  })

  it('hands a core file uv proved unsatisfiable to onCoreFailed, with its error', async () => {
    networkExits(1, 'error: No solution found when resolving dependencies\n')
    const onCoreFailed = vi.fn()

    await installAgentRequirements(plan, vi.fn(), undefined, undefined, null, vi.fn(), onCoreFailed)

    expect(onCoreFailed).toHaveBeenCalledTimes(1)
    expect(onCoreFailed.mock.calls[0]![0]).toMatchObject({
      outcome: 'exited',
      exitCode: 1,
      errorTail: 'error: No solution found when resolving dependencies'
    })
  })

  it('hands a core file that only failed to download to the background, not to onCoreFailed', async () => {
    networkExits(2, 'error: Failed to download comfy-agent\n')
    const onDeferred = vi.fn()
    const onCoreFailed = vi.fn()

    await installAgentRequirements(
      plan,
      vi.fn(),
      undefined,
      undefined,
      null,
      onDeferred,
      onCoreFailed
    )

    expect(onDeferred).toHaveBeenCalledTimes(1)
    expect(onCoreFailed, 'a later download can fix it').not.toHaveBeenCalled()
  })

  it('reports, and does not hand over, a core file uv failed on for a reason no download fixes', async () => {
    networkExits(
      2,
      'error: failed to remove file `<venv>/lib/site.py`: Permission denied (os error 13)\n'
    )
    const onDeferred = vi.fn()
    const onCoreFailed = vi.fn()

    await installAgentRequirements(
      plan,
      vi.fn(),
      undefined,
      undefined,
      null,
      onDeferred,
      onCoreFailed
    )

    expect(onCoreFailed.mock.calls[0]![0]).toMatchObject({ outcome: 'exited', exitCode: 2 })
    expect(onDeferred, 'a later download cannot fix a permission error').not.toHaveBeenCalled()
  })

  it('hands over nothing when the launch is cancelled while core file is read', async () => {
    networkExits(2)
    const abort = new AbortController()
    const read = fs.promises.readFile
    vi.spyOn(fs.promises, 'readFile').mockImplementation((async (
      ...args: Parameters<typeof read>
    ) => {
      if (args[0] === plan.reqPath && mockInstall.mock.calls.length >= 2) abort.abort()
      return read(...args)
    }) as typeof read)
    const onDeferred = vi.fn()

    try {
      await installAgentRequirements(plan, vi.fn(), abort.signal, undefined, null, onDeferred)
    } finally {
      vi.mocked(fs.promises.readFile).mockRestore()
    }

    expect(
      mockInstall,
      'the network try ran, so the launch reached its deferral'
    ).toHaveBeenCalledTimes(2)
    expect(onDeferred).not.toHaveBeenCalled()
  })

  it('reports no core failure when the launch is cancelled after core file failed', async () => {
    networkExits(1, 'error: No solution found when resolving dependencies\n')
    const abort = new AbortController()
    const readdir = fs.promises.readdir
    vi.spyOn(fs.promises, 'readdir').mockImplementation((async (
      ...args: Parameters<typeof readdir>
    ) => {
      if (mockInstall.mock.calls.length >= 2) abort.abort()
      return readdir(...args)
    }) as typeof readdir)
    const onCoreFailed = vi.fn()

    try {
      await installAgentRequirements(
        plan,
        vi.fn(),
        abort.signal,
        undefined,
        null,
        vi.fn(),
        onCoreFailed
      )
    } finally {
      vi.mocked(fs.promises.readdir).mockRestore()
    }

    expect(abort.signal.aborted, 'cancelled once the network try had settled').toBe(true)
    expect(mockInstall).toHaveBeenCalledTimes(2)
    expect(onCoreFailed, 'a cancelled launch reports nothing').not.toHaveBeenCalled()
  })
})

describe('force-stopping an abandoned install', () => {
  let installDir = ''
  const planFor = (dir: string) => ({
    reqPath: path.join(dir, 'ComfyUI', 'agent_requirements.txt'),
    uvPath: path.join(dir, 'standalone-env', 'bin', 'uv'),
    pythonPath: path.join(dir, 'ComfyUI', '.venv', 'bin', 'python3'),
    installPath: dir
  })

  const deliverThenHang = (pid: number): void => {
    mockInstall.mockImplementation(
      (...args: Parameters<typeof installFilteredRequirementsDetailed>) => {
        if ((args[8] as string[]).includes('--offline'))
          return Promise.resolve({ code: 1, output: '' })
        args[9]?.(Object.assign(new EventEmitter(), { pid }) as never)
        return new Promise<never>(() => {})
      }
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    execCalls.length = 0
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-force-stop-'))
    fs.mkdirSync(path.join(installDir, 'ComfyUI'), { recursive: true })
    fs.writeFileSync(planFor(installDir).reqPath, 'comfyui-agent==1.0.0\n')
  })

  afterEach(() => {
    mockInstall.mockReset()
    mockInstall.mockResolvedValue({ code: 0, output: '' })
    fs.rmSync(installDir, { recursive: true, force: true })
  })

  it('kills the delivered process and nothing else, and clears its temp file', async () => {
    vi.useFakeTimers()
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    try {
      deliverThenHang(4242)
      const sendOutput = vi.fn()

      const pending = installAgentRequirements(planFor(installDir), sendOutput)
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalled())
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(2))
      const filtered = path.join(installDir, mockInstall.mock.calls[1]![4] as string)
      fs.writeFileSync(filtered, 'comfyui-agent==1.0.0\n')
      await vi.advanceTimersByTimeAsync(20_000)
      await vi.advanceTimersByTimeAsync(10_000)
      await expect(pending).resolves.toBeUndefined()

      if (process.platform === 'win32') {
        expect(execCalls).toEqual([{ cmd: 'taskkill', args: ['/F', '/T', '/PID', '4242'] }])
      } else {
        expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL')
        expect(kill).toHaveBeenCalledTimes(1)
        expect(execCalls).toEqual([])
      }
      expect(fs.existsSync(filtered)).toBe(false)
      expect(sendOutput.mock.calls.join('')).toContain('hard-stopped it')
    } finally {
      kill.mockRestore()
      vi.useRealTimers()
    }
  })

  it('hard-stops a uv that ignores the stop even when the launch itself was cancelled', async () => {
    vi.useFakeTimers()
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    try {
      deliverThenHang(4343)
      const launch = new AbortController()
      const sendOutput = vi.fn()

      const pending = installAgentRequirements(planFor(installDir), sendOutput, launch.signal)
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(2))
      launch.abort()
      await vi.advanceTimersByTimeAsync(10_000)

      expect(await pending, 'a cancelled launch reports no decision').toBeUndefined()
      expect(
        sendOutput.mock.calls.join(''),
        'the kill is the cancellation, not a failure worth showing'
      ).not.toMatch(/hard-stopped|exceeded|exited with code/)

      if (process.platform === 'win32') {
        expect(execCalls).toEqual([{ cmd: 'taskkill', args: ['/F', '/T', '/PID', '4343'] }])
      } else {
        expect(
          kill,
          'a caller waiting on the stop must not outlive a live uv'
        ).toHaveBeenCalledWith(-4343, 'SIGKILL')
      }
    } finally {
      kill.mockRestore()
      vi.useRealTimers()
    }
  })

  it('kills nothing when the helper never delivered a handle', async () => {
    vi.useFakeTimers()
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    try {
      mockInstall.mockImplementation((...args) =>
        (args[8] as string[]).includes('--offline')
          ? Promise.resolve({ code: 1, output: '' })
          : new Promise<never>(() => {})
      )

      const pending = installAgentRequirements(planFor(installDir), vi.fn())
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(20_000)
      await vi.advanceTimersByTimeAsync(10_000)
      await pending

      expect(kill).not.toHaveBeenCalled()
      expect(execCalls).toEqual([])
    } finally {
      kill.mockRestore()
      vi.useRealTimers()
    }
  })

  it('does not touch the process when the install exits normally', async () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    try {
      mockInstall.mockImplementationOnce(
        (...args: Parameters<typeof installFilteredRequirementsDetailed>) => {
          args[9]?.(Object.assign(new EventEmitter(), { pid: 4242 }) as never)
          return Promise.resolve({ code: 0, output: '' })
        }
      )

      await installAgentRequirements(planFor(installDir), vi.fn())

      expect(kill).not.toHaveBeenCalled()
      expect(execCalls).toEqual([])
    } finally {
      kill.mockRestore()
    }
  })
})

describe("core file's temporary copy", () => {
  it('is named per attempt, so two sessions of one install cannot remove each other', async () => {
    vi.clearAllMocks()
    const plan = {
      reqPath: '/inst/ComfyUI/agent_requirements.txt',
      uvPath: '/uv',
      pythonPath: '/py',
      installPath: '/inst'
    }

    await installAgentRequirements(plan, vi.fn())
    await installAgentRequirements(plan, vi.fn())

    const names = [...new Set(mockInstall.mock.calls.map((args) => args[4]))]
    expect(names, "each attempt's check and install share one name").toHaveLength(2)
  })
})

describe('installAgentRequirements with a version override', () => {
  const CORE_FILE = 'comfy-agent==0.2.0\ncomfy-cli==1.21.0\n'
  const CORE_WITH_GO = 'comfy-agent[go-nonfree]==0.2.0\ncomfy-cli==1.21.0\n'
  const INSTALLED = JSON.stringify([
    { name: 'comfy-agent', version: '0.2.0' },
    { name: 'comfy-cli', version: '1.21.0' },
    { name: 'requests', version: '2.32.0' }
  ])
  let plan: { reqPath: string; uvPath: string; pythonPath: string; installPath: string }
  let calls: { content: string; constraints: string | null; timeoutAt?: number }[] = []
  let respond: (call: { content: string; constraints: string | null }) => {
    code: number
    output: string
  }
  let cached = false
  let offlineTries = 0
  let fetched = new Set<string>()
  let resolved: string | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    cached = false
    offlineTries = 0
    fetched = new Set()
    resolved = null
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-override-'))
    const reqPath = path.join(installDir, 'ComfyUI', 'agent_requirements.txt')
    fs.mkdirSync(path.dirname(reqPath), { recursive: true })
    fs.writeFileSync(reqPath, CORE_FILE)
    plan = { reqPath, uvPath: '/uv', pythonPath: '/py', installPath: installDir }
    calls = []
    respond = () => ({ code: 0, output: '' })
    mockUvPip.mockResolvedValue({
      code: 0,
      output: `Using Python 3.12 environment at: .venv\n${INSTALLED}`
    })
    mockInstall.mockImplementation(async (file, ...rest) => {
      const extraArgs = rest[7] as string[] | undefined
      const at = extraArgs?.indexOf('--constraint') ?? -1
      const call = {
        content: fs.readFileSync(file, 'utf-8'),
        constraints:
          at >= 0 ? fs.readFileSync(path.join(installDir, extraArgs![at + 1]!), 'utf-8') : null
      }
      if (extraArgs?.includes('--target')) {
        if (resolved !== null) fetched.add(resolved)
        return { code: 0, output: '' }
      }
      if (extraArgs?.includes('--offline')) {
        if (!extraArgs.includes('--dry-run')) offlineTries++
        if (cached) return respond(call)
        return fetched.has(call.content) ? { code: 0, output: '' } : { code: 1, output: '' }
      }
      calls.push(call)
      const result = respond(call)
      if (result.code !== 0) return result
      resolved = call.content
      return { ...result, output: `${result.output} + pkg==1\n` }
    })
  })

  it('installs from the cache alone when it holds everything', async () => {
    cached = true
    const onCacheRescued = vi.fn()

    const decision = await installAgentRequirements(
      plan,
      vi.fn(),
      undefined,
      OVERRIDE,
      null,
      undefined,
      undefined,
      onCacheRescued
    )

    expect(decision).toMatchObject({ decision: 'applied' })
    expect(offlineTries, 'the override, and no core file after an applied one').toBe(1)
    expect(calls, 'nothing went to the network').toEqual([])
    expect(onCacheRescued, 'a warm cache is not a rescue').not.toHaveBeenCalled()
  })

  afterEach(() => {
    mockInstall.mockReset()
    mockInstall.mockResolvedValue({ code: 0, output: '' })
    fs.rmSync(installDir, { recursive: true, force: true })
  })

  const OVERRIDE = { 'comfy-agent': '0.2.3' }

  it('installs the overridden file once, keeping every other installed package from moving down', async () => {
    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(decision).toMatchObject({
      decision: 'applied',
      pins: new Map([['comfy-agent', '0.2.3']])
    })
    expect(decision).not.toHaveProperty('reason')
    expect(calls).toEqual([
      { content: 'comfy-agent==0.2.3\ncomfy-cli==1.21.0\n', constraints: 'requests>=2.32.0\n' }
    ])
  })

  it("keeps a local build pinned in the launch's own resolve, which sees it installed", async () => {
    mockUvPip.mockResolvedValue({
      code: 0,
      output: JSON.stringify([...JSON.parse(INSTALLED), { name: 'idna', version: '3.20+qa316' }])
    })

    await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(calls[0]!.constraints).toBe('requests>=2.32.0\nidna==3.20+qa316\n')
  })

  it("pins the frontend from ComfyUI's requirements.txt, freeing only it", async () => {
    fs.writeFileSync(
      path.join(installDir, 'ComfyUI', 'requirements.txt'),
      'comfyui-frontend-package==1.55.18\n'
    )
    const frontend = { 'comfyui-frontend-package': '1.55.19' }
    const decision = await installAgentRequirements(plan, vi.fn(), undefined, frontend)

    expect(decision).toMatchObject({
      decision: 'applied',
      pins: new Map([['comfyui-frontend-package', '1.55.19']])
    })
    expect(decision).not.toHaveProperty('reason')
    expect(calls).toEqual([
      {
        content: `${CORE_FILE}comfyui-frontend-package==1.55.19\n`,
        constraints: 'requests>=2.32.0\n'
      }
    ])
  })

  it("applies the agent pin alone when the frontend pin is no newer than ComfyUI's", async () => {
    fs.writeFileSync(
      path.join(installDir, 'ComfyUI', 'requirements.txt'),
      'comfyui-frontend-package==1.55.18\n'
    )
    mockUvPip.mockResolvedValue({
      code: 0,
      output: JSON.stringify([
        ...JSON.parse(INSTALLED),
        { name: 'comfyui-frontend-package', version: '1.55.18' }
      ])
    })
    const payload = { 'comfy-agent': '0.2.3', 'comfyui-frontend-package': '1.55.17' }
    const sendOutput = vi.fn()

    const decision = await installAgentRequirements(plan, sendOutput, undefined, payload)

    expect(sendOutput.mock.calls.join('')).toContain(
      "comfyui-frontend-package is not newer than ComfyUI's; keeping ComfyUI's"
    )
    expect(decision).toEqual({
      decision: 'applied',
      reason: 'frontend_not_newer',
      pins: new Map([['comfy-agent', '0.2.3']])
    })
    expect(calls).toEqual([
      {
        content: 'comfy-agent==0.2.3\ncomfy-cli==1.21.0\n',
        constraints: 'requests>=2.32.0\ncomfyui-frontend-package>=1.55.18\n'
      }
    ])
  })

  it('gives up on an agent-only override that failed before, by its own signature', async () => {
    fs.writeFileSync(
      path.join(installDir, 'ComfyUI', 'requirements.txt'),
      'comfyui-frontend-package==1.55.18\n'
    )
    const payload = { 'comfy-agent': '0.2.3', 'comfyui-frontend-package': '1.55.17' }
    const state = { signature: 'comfy-agent==0.2.3', failures: 2 }

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, payload, state)

    expect(decision).toEqual({
      decision: 'reverted',
      reason: 'previously_failed',
      pins: new Map([['comfy-agent', '0.2.3']])
    })
    expect(calls).toEqual([{ content: CORE_WITH_GO, constraints: null }])
    expect(mockUvPip, 'the latch is read before listing what is installed').not.toHaveBeenCalled()
  })

  it("names the agent-only pins ComfyUI can't take back when it gives up on them", async () => {
    fs.writeFileSync(plan.reqPath, 'comfy-agent\ncomfy-cli==1.21.0\n')
    fs.writeFileSync(
      path.join(installDir, 'ComfyUI', 'requirements.txt'),
      'comfyui-frontend-package==1.55.18\n'
    )
    const payload = { 'comfy-agent': '0.2.3', 'comfyui-frontend-package': '1.55.17' }
    const state = { signature: 'comfy-agent==0.2.3', failures: 2 }

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, payload, state)

    expect(decision).toMatchObject({
      decision: 'reverted',
      reason: 'previously_failed',
      staysInstalled: new Map([['comfy-agent', '0.2.3']])
    })
  })

  it('counts a failed listing against the agent-only override, not the payload it came from', async () => {
    fs.writeFileSync(
      path.join(installDir, 'ComfyUI', 'requirements.txt'),
      'comfyui-frontend-package==1.55.18\n'
    )
    mockUvPip.mockResolvedValue({ code: 1, output: '' })
    const payload = { 'comfy-agent': '0.2.3', 'comfyui-frontend-package': '1.55.17' }

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, payload)

    expect(decision).toEqual({
      decision: 'refused',
      reason: 'check_failed',
      pins: new Map([['comfy-agent', '0.2.3']])
    })
  })

  it('installs a comfy-agent-go pin on its own line, flooring everything else', async () => {
    const sendOutput = vi.fn()
    const go = { 'comfy-agent-go': '0.2.3' }
    const decision = await installAgentRequirements(plan, sendOutput, undefined, go)

    expect(decision).toMatchObject({
      decision: 'applied',
      pins: new Map([['comfy-agent-go', '0.2.3']])
    })
    expect(calls).toEqual([
      {
        content: 'comfy-cli==1.21.0\ncomfy-agent-go==0.2.3\n',
        constraints: 'requests>=2.32.0\n'
      }
    ])
    expect(sendOutput.mock.calls.join('')).not.toContain('bundled agent')
  })

  it("keeps a working agent when a Go pin alone meets core's placeholder agent line", async () => {
    fs.writeFileSync(plan.reqPath, 'comfy-agent==0.0.0.dev0\n')
    mockUvPip.mockResolvedValue({
      code: 0,
      output: JSON.stringify([
        { name: 'comfy-agent', version: '0.1.0rc2' },
        { name: 'comfy-agent-go', version: '0.1.0rc2' }
      ])
    })
    const go = { 'comfy-agent-go': '0.1.0rc3' }
    const decision = await installAgentRequirements(plan, vi.fn(), undefined, go)

    expect(decision).toMatchObject({ decision: 'applied' })
    expect(calls).toEqual([{ content: 'comfy-agent-go==0.1.0rc3\n', constraints: '\n' }])
  })

  it('installs a comfy-agent-go pin together with an agent pin', async () => {
    const both = { 'comfy-agent': '0.2.3', 'comfy-agent-go': '0.2.3' }
    const decision = await installAgentRequirements(plan, vi.fn(), undefined, both)

    expect(decision).toMatchObject({ decision: 'applied' })
    expect(calls).toEqual([
      {
        content: 'comfy-agent==0.2.3\ncomfy-cli==1.21.0\ncomfy-agent-go==0.2.3\n',
        constraints: 'requests>=2.32.0\n'
      }
    ])
  })

  it('installs a comfy-agent-go older than the agent, saying the agent will run its bundled one', async () => {
    const sendOutput = vi.fn()
    const old = { 'comfy-agent-go': '0.1.9' }
    const decision = await installAgentRequirements(plan, sendOutput, undefined, old)

    expect(decision).toMatchObject({ decision: 'applied' })
    expect(calls[0]!.content).toBe('comfy-cli==1.21.0\ncomfy-agent-go==0.1.9\n')
    expect(sendOutput.mock.calls.join('')).toContain(
      '⚠ comfy-agent-go 0.1.9 is older than comfy-agent 0.2.0; the agent will run its bundled agent, not the Go one'
    )
  })

  it("applies a Go pin on the same launch once core's file is in, and warns once it is", async () => {
    mockUvPip
      .mockResolvedValueOnce({
        code: 0,
        output: JSON.stringify([{ name: 'comfy-agent', version: '0.2.0' }])
      })
      .mockResolvedValueOnce({ code: 0, output: INSTALLED })
    const sendOutput = vi.fn()
    const old = { 'comfy-agent-go': '0.1.9' }
    const decision = await installAgentRequirements(plan, sendOutput, undefined, old)

    expect(decision).toMatchObject({
      decision: 'applied',
      pins: new Map([['comfy-agent-go', '0.1.9']])
    })
    expect(calls).toEqual([
      { content: CORE_WITH_GO, constraints: null },
      {
        content: 'comfy-cli==1.21.0\ncomfy-agent-go==0.1.9\n',
        constraints: 'requests>=2.32.0\n'
      }
    ])
    expect(
      sendOutput.mock.calls.join('').split('is older than comfy-agent 0.2.0').length - 1,
      'warned once, after the install, not on the attempt that waited for core'
    ).toBe(1)
  })

  it('says nothing about the Go carrier when the override is not cached yet', async () => {
    respond = ({ constraints }) => ({ code: constraints === null ? 0 : 2, output: '' })
    const sendOutput = vi.fn()
    const old = { 'comfy-agent-go': '0.1.9' }
    const decision = await installAgentRequirements(plan, sendOutput, undefined, old)

    expect(decision).toMatchObject({ decision: 'deferred', reason: 'not_cached' })
    expect(calls.at(-1), "core's file follows").toEqual({
      content: CORE_WITH_GO,
      constraints: null
    })
    expect(sendOutput.mock.calls.join('')).not.toContain('bundled agent')
  })

  it("lists the install's own environment as JSON, from the install dir", async () => {
    await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(mockUvPip).toHaveBeenCalledWith(
      '/uv',
      ['pip', 'list', '--format', 'json', '--python', '/py'],
      installDir,
      expect.any(Function),
      expect.any(AbortSignal),
      expect.any(Function)
    )
  })

  it('adds nothing to the override run but the constraints, and keeps the mirrors', async () => {
    await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    const [offline, resolve] = mockInstall.mock.calls
    expect(offline![8], 'the cache goes first').toEqual([
      '--offline',
      '--dry-run',
      '--constraint',
      expect.stringMatching(/^\.launch-agent-reqs-override-[\w-]+-constraints\.txt$/)
    ])
    expect(resolve![7], "the user's mirror setting still applies").toBe(mirrors)
    expect(resolve![8], 'the network try resolves under the same constraints').toEqual([
      '--dry-run',
      '--constraint',
      expect.stringMatching(/^\.launch-agent-fetch-[\w-]+-constraints\.txt$/)
    ])
  })

  it('stops waiting on the package listing as soon as the launch is cancelled', async () => {
    const abort = new AbortController()
    let listing: AbortSignal | undefined
    mockUvPip.mockImplementationOnce((...args) => {
      listing = args[4]
      queueMicrotask(() => abort.abort())
      return new Promise(() => {})
    })

    await installAgentRequirements(plan, vi.fn(), abort.signal, OVERRIDE)

    expect(calls).toEqual([])
    expect(listing?.aborted, 'the uv pip list process is told to stop too').toBe(true)
  })

  it("leaves a fresh install to core's file, refusing without a failure to count", async () => {
    mockUvPip.mockResolvedValue({
      code: 0,
      output: JSON.stringify([{ name: 'comfy-cli', version: '1.21.0' }])
    })
    const sendOutput = vi.fn()

    const decision = await installAgentRequirements(plan, sendOutput, undefined, OVERRIDE)

    expect(decision).toEqual({
      decision: 'refused',
      reason: 'core_first',
      pins: new Map([['comfy-agent', '0.2.3']])
    })
    expect(calls, 'only core file runs').toEqual([{ content: CORE_WITH_GO, constraints: null }])
    expect(sendOutput.mock.calls.join('')).toContain(
      "refused (core_first); using ComfyUI's versions"
    )
  })

  it("applies the override on the same launch once core's file has installed its packages", async () => {
    mockUvPip
      .mockResolvedValueOnce({
        code: 0,
        output: JSON.stringify([{ name: 'requests', version: '2.32.0' }])
      })
      .mockResolvedValueOnce({ code: 0, output: INSTALLED })

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(decision).toMatchObject({
      decision: 'applied',
      pins: new Map([['comfy-agent', '0.2.3']])
    })
    expect(calls, "core's file, then the override constrained by what it installed").toEqual([
      { content: CORE_WITH_GO, constraints: null },
      { content: 'comfy-agent==0.2.3\ncomfy-cli==1.21.0\n', constraints: 'requests>=2.32.0\n' }
    ])
  })

  it('defers a same-launch override that is not cached, with nothing to put back', async () => {
    mockUvPip
      .mockResolvedValueOnce({
        code: 0,
        output: JSON.stringify([{ name: 'requests', version: '2.32.0' }])
      })
      .mockResolvedValueOnce({ code: 0, output: INSTALLED })
    respond = (call) => ({ code: call.constraints === null ? 0 : 2, output: '' })

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(decision).toMatchObject({ decision: 'deferred', reason: 'not_cached' })
    expect(
      calls.map((c) => c.constraints !== null),
      'a cache-only install that failed moved nothing, so core file does not run again'
    ).toEqual([false, true])
  })

  it("does not try the override when core's file fails on a fresh install", async () => {
    mockUvPip.mockResolvedValue({
      code: 0,
      output: JSON.stringify([{ name: 'requests', version: '2.32.0' }])
    })
    respond = () => ({ code: 2, output: '' })

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(decision, 'not counted toward retiring the override').toMatchObject({
      decision: 'refused',
      reason: 'core_first'
    })
    expect(calls).toEqual([{ content: CORE_WITH_GO, constraints: null }])
  })

  it('falls back to core file when the override files cannot be written', async () => {
    plan.installPath = path.join(installDir, 'missing')

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(decision, 'an install dir that is gone makes the override write fail').toMatchObject({
      decision: 'reverted',
      reason: 'install_failed'
    })
    expect(
      mockInstall.mock.calls.map(([, , , , , , , , extraArgs]) => extraArgs),
      "core file's own cache check still runs, and finds nothing to install"
    ).toEqual([['--offline', '--dry-run']])
    expect(calls, 'the network try cannot write its scratch files there either').toEqual([])
  })

  it('says nothing about a fallback when the launch is cancelled during the override install', async () => {
    const abort = new AbortController()
    const sendOutput = vi.fn()
    respond = ({ constraints }) => {
      if (constraints) abort.abort()
      return { code: 1, output: '' }
    }

    await installAgentRequirements(plan, sendOutput, abort.signal, OVERRIDE)

    expect(sendOutput.mock.calls.join('')).not.toContain('not downloaded yet')
  })

  it("falls back to core file when core's file cannot be read for the override", async () => {
    const read = vi.spyOn(fs.promises, 'readFile').mockRejectedValueOnce(new Error('EIO'))

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)
    read.mockRestore()

    expect(decision).toMatchObject({ decision: 'refused', reason: 'check_failed' })
    expect(calls).toEqual([{ content: CORE_WITH_GO, constraints: null }])
  })

  it('gives each attempt its own files, so two sessions of one install cannot collide', async () => {
    const names = (): Set<string> =>
      new Set(
        mockInstall.mock.calls
          .map((args) => args[8] as string[])
          .filter((extraArgs) => extraArgs.includes('--constraint'))
          .map((extraArgs) => extraArgs[extraArgs.indexOf('--constraint') + 1]!)
      )
    await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)
    const first = names()
    mockInstall.mockClear()
    fetched.clear()
    await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)
    const second = names()

    expect(first.size, "the override's own file, and the network try's").toBe(2)
    expect(second.size).toBe(2)
    expect(
      [...first].filter((name) => second.has(name)),
      'no file is shared'
    ).toEqual([])
  })

  it('lists nothing for a launch that was cancelled before the override began', async () => {
    const abort = new AbortController()
    abort.abort()

    await installAgentRequirements(plan, vi.fn(), abort.signal, OVERRIDE)

    expect(mockUvPip).not.toHaveBeenCalled()
  })

  it('starts no install when the launch is cancelled while the packages are listed', async () => {
    const abort = new AbortController()
    const sendOutput = vi.fn()
    let listed = (): void => {}
    mockUvPip.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          listed = () => resolve({ code: 0, output: INSTALLED })
        })
    )
    const pending = installAgentRequirements(plan, sendOutput, abort.signal, OVERRIDE)
    await vi.waitFor(() => expect(mockUvPip).toHaveBeenCalled())

    abort.abort()
    listed()
    await pending
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(calls, 'a listing that answers after the cancel must not lead to an install').toEqual([])
    expect(sendOutput.mock.calls.join('')).not.toContain('Applying agent version override')
  })

  it("passes the constraints relative to the install dir, which is uv's cwd", async () => {
    await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    const extraArgs = mockInstall.mock.calls[1]![8] as string[]
    const constraint = extraArgs[extraArgs.indexOf('--constraint') + 1]!
    expect(path.isAbsolute(constraint), 'uv splits an absolute --constraint on spaces').toBe(false)
    expect(mockInstall.mock.calls[0]![3]).toBe(installDir)
  })

  it('leaves no overridden copy or constraints behind', async () => {
    await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    await vi.waitFor(() => expect(fs.readdirSync(installDir)).toEqual(['ComfyUI']))
  })

  it('installs core file alone, exactly as before, when there is no override', async () => {
    const decision = await installAgentRequirements(plan, vi.fn())

    expect(decision).toBeUndefined()
    expect(calls).toEqual([{ content: CORE_WITH_GO, constraints: null }])
    expect(mockUvPip).not.toHaveBeenCalled()
  })

  it('refuses an invalid payload and installs core file', async () => {
    const decision = await installAgentRequirements(plan, vi.fn(), undefined, {
      'comfy-agent': '0.2.3 --index-url https://evil.example/simple'
    })

    expect(decision).toEqual({ decision: 'refused', reason: 'bad_version' })
    expect(calls).toEqual([{ content: CORE_WITH_GO, constraints: null }])
  })

  it('refuses an override of a package core pins by a range', async () => {
    fs.writeFileSync(plan.reqPath, 'comfy-agent>=0.1\ncomfy-cli==1.21.0\n')

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(decision).toMatchObject({ decision: 'refused', reason: 'unsupported_line' })
    expect(calls.map((c) => c.content)).toEqual([
      'comfy-agent[go-nonfree]>=0.1\ncomfy-cli==1.21.0\n'
    ])
  })

  it('installs the pin in place of a line core left unpinned', async () => {
    fs.writeFileSync(plan.reqPath, 'comfy-agent\ncomfy-cli==1.21.0\n')

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(decision).toMatchObject({ decision: 'applied' })
    expect(calls.map((c) => c.content)).toEqual(['comfy-agent==0.2.3\ncomfy-cli==1.21.0\n'])
  })

  it('rolls a package core left unpinned back below the installed version', async () => {
    fs.writeFileSync(plan.reqPath, 'comfy-agent\ncomfy-cli==1.21.0\n')

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, {
      'comfy-agent': '0.1.0'
    })

    expect(decision).toMatchObject({ decision: 'applied' })
    expect(calls).toEqual([
      { content: 'comfy-agent==0.1.0\ncomfy-cli==1.21.0\n', constraints: 'requests>=2.32.0\n' }
    ])
  })

  it('still waits for core to install a package it left unpinned', async () => {
    fs.writeFileSync(plan.reqPath, 'comfy-agent\ncomfy-cli==1.21.0\n')
    mockUvPip.mockResolvedValue({
      code: 0,
      output: JSON.stringify([{ name: 'comfy-cli', version: '1.21.0' }])
    })

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

    expect(decision).toMatchObject({ decision: 'refused', reason: 'core_first' })
    expect(calls.map((c) => c.content)).toEqual(['comfy-agent[go-nonfree]\ncomfy-cli==1.21.0\n'])
  })

  it('refuses when the installed packages cannot be listed', async () => {
    for (const listed of [
      { code: 2, output: 'error: no virtual environment found' },
      { code: 0, output: 'not json' }
    ]) {
      calls = []
      fetched.clear()
      mockUvPip.mockResolvedValueOnce(listed)

      const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

      expect(decision).toMatchObject({ decision: 'refused', reason: 'check_failed' })
      expect(calls).toEqual([{ content: CORE_WITH_GO, constraints: null }])
    }
  })

  it('falls back to core file when an epoch pin is not cached', async () => {
    respond = ({ constraints }) => (constraints ? { code: 2, output: '' } : { code: 0, output: '' })

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, {
      'comfy-agent': '1!0.2.3'
    })

    expect(decision).toMatchObject({
      decision: 'deferred',
      reason: 'not_cached',
      pins: new Map([['comfy-agent', '1!0.2.3']])
    })
    expect(calls.map((c) => c.content)).toEqual([
      'comfy-agent==1!0.2.3\ncomfy-cli==1.21.0\n',
      CORE_WITH_GO
    ])
  })

  it('falls back to core file when the override cannot install in time, and says so once', async () => {
    respond = ({ constraints }) => (constraints ? { code: 2, output: '' } : { code: 0, output: '' })
    const sendOutput = vi.fn()

    const decision = await installAgentRequirements(
      plan,
      sendOutput,
      undefined,
      OVERRIDE,
      null,
      vi.fn()
    )

    expect(decision).toMatchObject({ decision: 'deferred', reason: 'not_cached' })
    expect(calls.map((c) => c.constraints === null)).toEqual([false, true])
    expect(calls[1]!.content).toBe(CORE_WITH_GO)
    expect(
      sendOutput.mock.calls
        .join('')
        .split('newer version in the background; it applies on the next launch'),
      "core's file is in, so the agent starts now and only the newer version waits"
    ).toHaveLength(2)
  })

  it('installs core file for a version this install already gave up on', async () => {
    const state = { signature: 'comfy-agent==0.2.3', failures: 2 }

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, state)

    expect(decision).toMatchObject({ decision: 'reverted', reason: 'previously_failed' })
    expect(calls).toEqual([{ content: CORE_WITH_GO, constraints: null }])
  })

  it("says ComfyUI's versions follow a reverted override of pinned lines", async () => {
    const sendOutput = vi.fn()

    const decision = await installAgentRequirements(plan, sendOutput, undefined, OVERRIDE, {
      signature: 'comfy-agent==0.2.3',
      failures: 2
    })

    expect(decision).not.toHaveProperty('staysInstalled')
    expect(sendOutput.mock.calls.join('')).toContain("failed before; using ComfyUI's versions")
    expect(mockUvPip).not.toHaveBeenCalled()
  })

  it("names only the reverted pins ComfyUI can't take back, from the record", async () => {
    fs.writeFileSync(plan.reqPath, 'comfy-agent\ncomfy-cli==1.21.0\n')
    const sendOutput = vi.fn()
    const both = { 'comfy-agent': '0.2.3', 'comfy-cli': '1.22.0' }

    const decision = await installAgentRequirements(plan, sendOutput, undefined, both, {
      signature: 'comfy-agent==0.2.3,comfy-cli==1.22.0',
      failures: 2
    })

    expect(decision).toMatchObject({
      decision: 'reverted',
      reason: 'previously_failed',
      staysInstalled: new Map([['comfy-agent', '0.2.3']])
    })
    expect(sendOutput.mock.calls.join('')).toContain(
      "failed before; ComfyUI's requirements don't pin comfy-agent, so they can't take comfy-agent==0.2.3 back if it went in"
    )
    expect(mockUvPip, 'the version comes from the record, not a listing').not.toHaveBeenCalled()
  })

  it("says ComfyUI's versions follow a reverted override when its file can't be read", async () => {
    const read = vi.spyOn(fs.promises, 'readFile').mockRejectedValueOnce(new Error('EIO'))

    const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, {
      signature: 'comfy-agent==0.2.3',
      failures: 2
    })
    read.mockRestore()

    expect(decision).toEqual({
      decision: 'reverted',
      reason: 'previously_failed',
      pins: new Map([['comfy-agent', '0.2.3']])
    })
    expect(calls).toEqual([{ content: CORE_WITH_GO, constraints: null }])
  })

  it('tries a new version even after an earlier one was reverted', async () => {
    const state = { signature: 'comfy-agent==0.2.3', failures: 2 }

    const decision = await installAgentRequirements(
      plan,
      vi.fn(),
      undefined,
      { 'comfy-agent': '0.2.4' },
      state
    )

    expect(decision?.decision).toBe('applied')
  })

  it('starts no fallback when the launch is cancelled during the override', async () => {
    const abort = new AbortController()
    mockUvPip.mockImplementationOnce(async () => {
      abort.abort()
      return { code: 1, output: '' }
    })

    await installAgentRequirements(plan, vi.fn(), abort.signal, OVERRIDE)

    expect(calls, 'a cancelled launch installs nothing more').toEqual([])
  })

  it('says the fallback follows when the override is not cached', async () => {
    respond = ({ constraints }) => (constraints ? { code: 2, output: '' } : { code: 0, output: '' })
    const sendOutput = vi.fn()

    await installAgentRequirements(plan, sendOutput, undefined, OVERRIDE)

    expect(sendOutput.mock.calls.join('')).toContain(
      "is not downloaded yet; using ComfyUI's versions"
    )
  })

  describe('handing a cache miss to the background download', () => {
    it("hands over core file, then the override, when core's packages are not in yet", async () => {
      mockUvPip.mockResolvedValue({
        code: 0,
        output: JSON.stringify([{ name: 'requests', version: '2.32.0' }])
      })
      respond = () => ({ code: 2, output: '' })
      const onDeferred = vi.fn()

      const decision = await installAgentRequirements(
        plan,
        vi.fn(),
        undefined,
        OVERRIDE,
        null,
        onDeferred
      )

      expect(decision).toMatchObject({ decision: 'refused', reason: 'core_first' })
      expect(onDeferred).toHaveBeenCalledTimes(1)
      expect(onDeferred).toHaveBeenCalledWith(
        {
          plan,
          steps: [
            { text: CORE_WITH_GO },
            { text: 'comfy-agent==0.2.3\ncomfy-cli==1.21.0\n', constraints: 'requests>=2.32.0\n' }
          ],
          signature: 'comfy-agent==0.2.3'
        },
        'agent'
      )
    })

    it('hands over one download when both the override and core file miss', async () => {
      respond = () => ({ code: 2, output: '' })
      const onDeferred = vi.fn()

      await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, null, onDeferred)

      expect(onDeferred).toHaveBeenCalledTimes(1)
      expect(onDeferred.mock.calls[0]![0]).toMatchObject({ signature: 'comfy-agent==0.2.3' })
    })

    it('hands over the agent-only override when its frontend pin was dropped', async () => {
      fs.writeFileSync(
        path.join(installDir, 'ComfyUI', 'requirements.txt'),
        'comfyui-frontend-package==1.55.18\n'
      )
      respond = () => ({ code: 2, output: '' })
      const onDeferred = vi.fn()
      const payload = { 'comfy-agent': '0.2.3', 'comfyui-frontend-package': '1.55.17' }

      const decision = await installAgentRequirements(
        plan,
        vi.fn(),
        undefined,
        payload,
        null,
        onDeferred
      )

      expect(decision).toMatchObject({ pins: new Map([['comfy-agent', '0.2.3']]) })
      expect(onDeferred.mock.calls[0]![0]).toMatchObject({ signature: 'comfy-agent==0.2.3' })
    })

    it("hands over core file's own text when there is no override", async () => {
      respond = () => ({ code: 2, output: '' })
      const onDeferred = vi.fn()

      await installAgentRequirements(plan, vi.fn(), undefined, undefined, null, onDeferred)

      expect(onDeferred).toHaveBeenCalledWith(
        { plan, steps: [{ text: CORE_WITH_GO }], signature: 'core' },
        'agent'
      )
    })

    it.each([
      ['agent', 'only the placeholder release', 'comfy-agent==0.0.0.dev0\n', '0.0.0.dev0'],
      ['update', 'the placeholder over a kept agent', 'comfy-agent==0.0.0.dev0\n', '0.1.0rc2'],
      ['update', 'a real release', CORE_FILE, '0.2.0']
    ])(
      "hands a deferred override over as '%s' when core's file pins %s",
      async (deferral, _label, coreFile, installedAgent) => {
        fs.writeFileSync(plan.reqPath, coreFile)
        mockUvPip.mockResolvedValue({
          code: 0,
          output: JSON.stringify([
            { name: 'comfy-agent', version: installedAgent },
            { name: 'comfy-cli', version: '1.21.0' }
          ])
        })
        respond = () => ({ code: 2, output: '' })
        const onDeferred = vi.fn()

        await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, null, onDeferred)

        expect(onDeferred).toHaveBeenCalledTimes(1)
        expect(onDeferred.mock.calls[0]![1], 'no agent runs on the placeholder release').toBe(
          deferral
        )
      }
    )

    it('hands over nothing when everything installs from the cache', async () => {
      const onDeferred = vi.fn()

      await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, null, onDeferred)

      expect(onDeferred).not.toHaveBeenCalled()
    })

    it('hands over nothing for a launch cancelled during the install', async () => {
      const abort = new AbortController()
      respond = () => {
        abort.abort()
        return { code: 2, output: '' }
      }
      const onDeferred = vi.fn()

      await installAgentRequirements(plan, vi.fn(), abort.signal, OVERRIDE, null, onDeferred)

      expect(onDeferred).not.toHaveBeenCalled()
    })

    it("carries uv's exit and error on a deferred decision", async () => {
      respond = ({ constraints }) =>
        constraints
          ? {
              code: 2,
              output: `Using Python 3.12 environment at: ${installDir}/ComfyUI/.venv\nerror: Failed to fetch: \`https://mirror.example/simple/comfy-agent/\`\n`
            }
          : { code: 0, output: '' }

      vi.useFakeTimers({ toFake: ['Date'] })
      const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE).finally(
        () => vi.useRealTimers()
      )

      expect(decision, 'a frozen clock leaves the network try the whole budget').toMatchObject({
        decision: 'deferred',
        install: {
          outcome: 'exited',
          exitCode: 2,
          budgetMs: 20_000,
          errorTail: 'error: Failed to fetch: `<url>'
        }
      })
    })

    it('defers a download uv 0.11 cut short, though it exits 1 like no solution', async () => {
      respond = ({ constraints }) =>
        constraints
          ? {
              code: 1,
              output:
                '  × Failed to download `comfy-agent==0.2.3`\n  ├─▶ error sending request for url\n  ╰─▶ Connection refused (os error 111)\n'
            }
          : { code: 0, output: '' }
      const onDeferred = vi.fn()

      const decision = await installAgentRequirements(
        plan,
        vi.fn(),
        undefined,
        OVERRIDE,
        null,
        onDeferred
      )

      expect(decision).toMatchObject({ decision: 'deferred', reason: 'not_cached' })
      expect(onDeferred).toHaveBeenCalledWith(expect.anything(), 'update')
    })

    it('reports no solution, not a deferral, even when a name in it reads like a download error', async () => {
      respond = ({ constraints }) =>
        constraints
          ? {
              code: 1,
              output:
                'error: No solution found when resolving dependencies\n  cause: Because there is no version of comfy-connector==9.9.9 and you require comfy-connector==9.9.9, we can conclude that your requirements are unsatisfiable.\n'
            }
          : { code: 0, output: '' }

      expect(await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)).toMatchObject({
        decision: 'reverted',
        reason: 'resolve_failed'
      })
    })

    it('retires a local failure even when uv mentioned a connection before it', async () => {
      respond = ({ constraints }) =>
        constraints
          ? {
              code: 2,
              output:
                'Resolved 61 packages, reusing the connection pool\nerror: failed to remove file `x.pyd`: Access is denied. (os error 5)\n'
            }
          : { code: 0, output: '' }

      expect(
        await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE),
        "only uv's error decides, not lines it printed before it"
      ).toMatchObject({ decision: 'reverted', reason: 'install_failed' })
    })

    it("defers a download failure whose cause comes after 500 characters of uv's error", async () => {
      respond = ({ constraints }) =>
        constraints
          ? {
              code: 1,
              output: `error: Failed to build \`comfy-agent\`\n${'  ╰─▶ backend frame\n'.repeat(40)}  ╰─▶ Connection refused (os error 111)\n`
            }
          : { code: 0, output: '' }

      expect(
        await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE),
        "the telemetry tail is cut at 500 characters; the decision reads all of uv's error"
      ).toMatchObject({ decision: 'deferred' })
    })

    it.each(['connecting', 'reconnect', 'disconnected', 'connections'])(
      'defers a failure uv describes as %s',
      async (word) => {
        respond = ({ constraints }) =>
          constraints
            ? { code: 2, output: `error: the index went away while ${word}\n` }
            : { code: 0, output: '' }

        expect(await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)).toMatchObject({
          decision: 'deferred'
        })
      }
    )

    it('retires a local failure on a path that names a package like connectorx', async () => {
      respond = ({ constraints }) =>
        constraints
          ? {
              code: 2,
              output:
                'error: failed to remove file `site-packages/connectorx/x.pyd`: Access is denied. (os error 5)\n'
            }
          : { code: 0, output: '' }

      expect(await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)).toMatchObject({
        decision: 'reverted',
        reason: 'install_failed'
      })
    })

    it('retires an override that fails on something no download fixes', async () => {
      respond = ({ constraints }) =>
        constraints
          ? {
              code: 2,
              output: 'error: failed to remove file `x.pyd`: Access is denied. (os error 5)\n'
            }
          : { code: 0, output: '' }
      const onDeferred = vi.fn()

      const decision = await installAgentRequirements(
        plan,
        vi.fn(),
        undefined,
        OVERRIDE,
        null,
        onDeferred
      )

      expect(decision).toMatchObject({ decision: 'reverted', reason: 'install_failed' })
      expect(onDeferred).not.toHaveBeenCalled()
    })

    it('defers a failure uv says nothing about', async () => {
      respond = ({ constraints }) =>
        constraints ? { code: 2, output: '' } : { code: 0, output: '' }

      expect(await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)).toMatchObject({
        decision: 'deferred'
      })
    })

    it('falls back from an override uv found no solution for, handing nothing over, as a resolve failure', async () => {
      respond = ({ constraints }) =>
        constraints
          ? { code: 1, output: 'error: No solution found when resolving dependencies\n' }
          : { code: 0, output: '' }
      const onDeferred = vi.fn()

      const decision = await installAgentRequirements(
        plan,
        vi.fn(),
        undefined,
        OVERRIDE,
        null,
        onDeferred
      )

      expect(decision, 'a resolve failure, which the launch does not count').toMatchObject({
        decision: 'reverted',
        reason: 'resolve_failed',
        install: {
          exitCode: 1,
          errorTail: 'error: No solution found when resolving dependencies'
        }
      })
      expect(onDeferred).not.toHaveBeenCalled()
    })

    it('defers, never retires, an override whose cache-only try found no solution when the network has nothing to fetch', async () => {
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--dry-run')) return { code: 0, output: '' }
        if (extraArgs.includes('--constraint'))
          return { code: 1, output: 'error: No solution found when resolving dependencies\n' }
        return { code: 0, output: '' }
      })
      const onDeferred = vi.fn()

      const decision = await installAgentRequirements(
        plan,
        vi.fn(),
        undefined,
        OVERRIDE,
        null,
        onDeferred
      )

      expect(
        decision,
        'a cache miss reads as no solution, and a dry-run that adds nothing does not make it a proof'
      ).toMatchObject({ decision: 'deferred', reason: 'not_cached' })
      expect(onDeferred).toHaveBeenCalledTimes(1)
      expect(
        await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, {
          signature: 'comfy-agent==0.2.3',
          failures: 1
        }),
        'one failure already counted: a second counted one would retire it'
      ).toMatchObject({ decision: 'deferred', reason: 'not_cached' })
    })

    it('puts core file back from the cache only after a same-launch retry that found no solution', async () => {
      mockUvPip
        .mockResolvedValueOnce({
          code: 0,
          output: JSON.stringify([{ name: 'requests', version: '2.32.0' }])
        })
        .mockResolvedValueOnce({ code: 0, output: INSTALLED })
      const tries: { core: boolean; offline: boolean }[] = []
      let coreFetched = false
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--target')) {
          coreFetched = true
          return { code: 0, output: '' }
        }
        const core = !extraArgs.includes('--constraint')
        const offline = extraArgs.includes('--offline')
        tries.push({ core, offline })
        if (!core) {
          return offline
            ? { code: 1, output: '' }
            : { code: 1, output: 'error: No solution found when resolving dependencies\n' }
        }
        if (offline) return { code: coreFetched ? 0 : 1, output: '' }
        return { code: 0, output: ' + comfy-agent==0.2.0\n' }
      })

      const decision = await installAgentRequirements(
        plan,
        vi.fn(),
        undefined,
        OVERRIDE,
        null,
        vi.fn()
      )

      expect(decision).toMatchObject({ decision: 'reverted', reason: 'resolve_failed' })
      const lastOverride = tries.map((t) => t.core).lastIndexOf(false)
      expect(
        tries.slice(lastOverride + 1),
        'core file again from the cache only, its check and then its install, never the network'
      ).toEqual([
        { core: true, offline: true },
        { core: true, offline: true }
      ])
    })

    it('puts core file back from the cache after a same-launch retry that did not go in', async () => {
      mockUvPip
        .mockResolvedValueOnce({
          code: 0,
          output: JSON.stringify([{ name: 'requests', version: '2.32.0' }])
        })
        .mockResolvedValueOnce({ code: 0, output: INSTALLED })
      const tries: string[][] = []
      let coreFetched = false
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--target')) {
          coreFetched = true
          return { code: 0, output: '' }
        }
        tries.push(extraArgs)
        if (extraArgs.includes('--constraint')) return { code: 2, output: '' }
        if (extraArgs.includes('--offline')) return { code: coreFetched ? 0 : 2, output: '' }
        return { code: 0, output: ' + comfy-agent==0.2.0\n' }
      })

      const decision = await installAgentRequirements(
        plan,
        vi.fn(),
        undefined,
        OVERRIDE,
        null,
        vi.fn()
      )

      expect(decision).toMatchObject({ decision: 'deferred' })
      expect(tries.at(-1), 'core file again, from the cache only').toEqual(['--offline'])
    })

    it('defers, never retires, an override whose cache-only try found no solution and whose network try ran out', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      try {
        mockInstall.mockImplementation(async (_file, ...rest) => {
          const extraArgs = rest[7] as string[]
          if (extraArgs.includes('--offline'))
            return { code: 1, output: 'error: No solution found\n' }
          const signal = rest[5] as AbortSignal
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => resolve({ code: 1, output: '' }))
          )
        })

        const pending = installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, null, vi.fn())
        let done = false
        void pending.then(() => (done = true))
        while (!done) {
          await new Promise((resolve) => setImmediate(resolve))
          await vi.advanceTimersToNextTimerAsync()
        }

        expect(
          await pending,
          'exit 1 from a cache-only try is a miss, not a proof: uv never saw the index'
        ).toMatchObject({ decision: 'deferred', reason: 'not_cached' })
      } finally {
        vi.useRealTimers()
      }
    })

    it('gives a second network try only what the first left of the budget', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      try {
        const budgets: number[] = []
        mockInstall.mockImplementation(async (_file, ...rest) => {
          const extraArgs = rest[7] as string[]
          if (extraArgs.includes('--offline')) return { code: 1, output: '' }
          const signal = rest[5] as AbortSignal
          const startedAt = Date.now()
          if (extraArgs.includes('--constraint')) {
            return new Promise((resolve) =>
              setTimeout(() => resolve({ code: 2, output: '' }), 5_000)
            )
          }
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => {
              budgets.push(Date.now() - startedAt)
              resolve({ code: 2, output: '' })
            })
          )
        })

        const pending = installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, null, vi.fn())
        let done = false
        void pending.then(() => (done = true))
        while (!done) {
          await new Promise((resolve) => setImmediate(resolve))
          await vi.advanceTimersToNextTimerAsync()
        }

        expect(budgets).toEqual([15_000])
      } finally {
        vi.useRealTimers()
      }
    })

    it('gives the network one shared budget, so a slow first try leaves the rest none', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      try {
        const budgets: number[] = []
        mockInstall.mockImplementation(async (_file, ...rest) => {
          const extraArgs = rest[7] as string[]
          if (extraArgs.includes('--offline')) return { code: 1, output: '' }
          const signal = rest[5] as AbortSignal
          const startedAt = Date.now()
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => {
              budgets.push(Date.now() - startedAt)
              resolve({ code: 1, output: '' })
            })
          )
        })
        const onDeferred = vi.fn()

        const pending = installAgentRequirements(
          plan,
          vi.fn(),
          undefined,
          OVERRIDE,
          null,
          onDeferred
        )
        let done = false
        void pending.then(() => (done = true))
        while (!done) {
          await new Promise((resolve) => setImmediate(resolve))
          await vi.advanceTimersToNextTimerAsync()
        }
        const decision = await pending

        expect(budgets, 'the override took it all; core file gets no network try').toEqual([20_000])
        expect(decision).toMatchObject({ decision: 'deferred', install: { outcome: 'timed_out' } })
        expect(onDeferred).toHaveBeenCalledTimes(1)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('the bounds', () => {
    beforeEach(() => {
      waiting = 0
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    let waiting = 0

    const hangUntilAborted = (startedAt: number) =>
      mockInstall.mockImplementation(async (file, ...rest) => {
        const signal = rest[5] as AbortSignal
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--offline')) return { code: 1, output: '' }
        calls.push({
          content: fs.readFileSync(file, 'utf-8'),
          constraints: extraArgs.includes('--constraint') ? 'yes' : null
        })
        waiting++
        return new Promise((resolve) =>
          signal.addEventListener('abort', () => {
            waiting--
            calls.at(-1)!.timeoutAt = Date.now() - startedAt
            resolve({ code: 1, output: '' })
          })
        )
      })

    const settle = async <T>(pending: Promise<T>): Promise<T> => {
      let done = false
      void pending.then(() => (done = true))
      while (!done) {
        await new Promise((resolve) => setImmediate(resolve))
        if (waiting > 0) await vi.advanceTimersToNextTimerAsync()
      }
      return pending
    }

    it('stops a stuck cache-only install at 120 s, then tries the network', async () => {
      const startedAt = Date.now()
      const stopped: number[] = []
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const signal = rest[5] as AbortSignal
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--dry-run')) return { code: 0, output: ' + comfy-agent==0.2.3\n' }
        if (!extraArgs.includes('--offline') || stopped.length > 0) return { code: 0, output: '' }
        waiting++
        return new Promise((resolve) =>
          signal.addEventListener('abort', () => {
            waiting--
            stopped.push(Date.now() - startedAt)
            resolve({ code: 1, output: '' })
          })
        )
      })

      const decision = await settle(installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE))

      expect(stopped, 'sized for writing the whole agent, not only a stuck uv').toEqual([120_000])
      expect(decision).toMatchObject({ decision: 'applied' })
    })

    it('installs what a quick download fetched on the same launch, held to the install bound and not the network budget', async () => {
      let downloaded = false
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const signal = rest[5] as AbortSignal
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--dry-run')) return { code: 0, output: ' + comfy-agent==0.2.3\n' }
        if (extraArgs.includes('--target')) {
          downloaded = true
          return { code: 0, output: '' }
        }
        if (!downloaded) return { code: 1, output: '' }
        waiting++
        return new Promise((resolve) => {
          const writing = setTimeout(() => {
            waiting--
            resolve({ code: 0, output: '' })
          }, 60_000)
          signal.addEventListener('abort', () => {
            clearTimeout(writing)
            waiting--
            resolve({ code: 1, output: '' })
          })
        })
      })

      const decision = await settle(installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE))

      expect(
        decision,
        'a 60 s install from the cache outlasts the 20 s network budget but not its own 120 s bound'
      ).toMatchObject({ decision: 'applied' })
    })

    it.each([
      ['resolving', '--dry-run'],
      ['downloading', '--target']
    ])(
      'leaves the environment alone when the network budget runs out while %s',
      async (_stage, stuck) => {
        const seen: string[][] = []
        mockInstall.mockImplementation(async (_file, ...rest) => {
          const signal = rest[5] as AbortSignal
          const extraArgs = rest[7] as string[]
          seen.push(extraArgs)
          if (extraArgs.includes('--offline')) return { code: 1, output: '' }
          if (!extraArgs.includes(stuck)) return { code: 0, output: ' + comfy-agent==0.2.3\n' }
          waiting++
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => {
              waiting--
              resolve({ code: 1, output: '' })
            })
          )
        })
        const onDeferred = vi.fn()

        const decision = await settle(
          installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, null, onDeferred)
        )

        expect(decision).toMatchObject({ decision: 'deferred', install: { outcome: 'timed_out' } })
        expect(onDeferred).toHaveBeenCalledTimes(1)
        expect(
          seen.filter(
            (args) => !['--dry-run', '--target', '--offline'].some((f) => args.includes(f))
          ),
          'only a resolve, a download into a scratch target, or an install from the cache ever runs'
        ).toEqual([])
      }
    )

    const fetchTimesOut = (stuck: '--dry-run' | '--target', cachedAfter: boolean) => {
      const retries: string[][] = []
      let stopped = false
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const signal = rest[5] as AbortSignal
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--offline')) {
          if (stopped && extraArgs.includes('--constraint')) retries.push(extraArgs)
          return { code: stopped && cachedAfter ? 0 : 1, output: '' }
        }
        if (!extraArgs.includes(stuck)) return { code: 0, output: ' + comfy-agent==0.2.3\n' }
        waiting++
        return new Promise((resolve) =>
          signal.addEventListener('abort', () => {
            waiting--
            stopped = true
            resolve({ code: 1, output: '' })
          })
        )
      })
      return retries
    }

    const downloadRunsOut = (
      afterStop: (extraArgs: string[], signal: AbortSignal) => Promise<UvResult> | UvResult
    ) => {
      const late: string[][] = []
      let stopped = false
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const signal = rest[5] as AbortSignal
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--offline')) {
          if (!stopped || !extraArgs.includes('--constraint')) return { code: 1, output: '' }
          late.push(extraArgs.filter((arg) => arg.startsWith('--') && arg !== '--constraint'))
          return afterStop(extraArgs, signal)
        }
        if (!extraArgs.includes('--target')) return { code: 0, output: ' + comfy-agent==0.2.3\n' }
        waiting++
        return new Promise((resolve) =>
          signal.addEventListener('abort', () => {
            waiting--
            stopped = true
            resolve({ code: 1, output: '' })
          })
        )
      })
      return late
    }
    type UvResult = { code: number; output: string }
    const lasting = (signal: AbortSignal, ms: number, result: UvResult, stoppedAt?: number[]) => {
      const startedAt = Date.now()
      waiting++
      return new Promise<UvResult>((resolve) => {
        const timer =
          ms === Infinity
            ? undefined
            : setTimeout(() => {
                waiting--
                resolve(result)
              }, ms)
        signal.addEventListener('abort', () => {
          clearTimeout(timer)
          waiting--
          stoppedAt?.push(Date.now() - startedAt)
          resolve({ code: 1, output: '' })
        })
      })
    }

    it('goes to the network without a cache-only install when the cache check would still download', async () => {
      const tries: string[][] = []
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const extraArgs = rest[7] as string[]
        tries.push(extraArgs.filter((arg) => arg.startsWith('--') && arg !== '--constraint'))
        if (extraArgs.includes('--offline') && extraArgs.includes('--dry-run')) {
          return tries.length === 1
            ? { code: 0, output: 'Would download 1 package\n + comfy-agent==0.2.3\n' }
            : { code: 0, output: '' }
        }
        if (extraArgs.includes('--dry-run')) return { code: 0, output: ' + comfy-agent==0.2.3\n' }
        return { code: 0, output: '' }
      })

      const onCacheRescued = vi.fn()

      const decision = await settle(
        installAgentRequirements(
          plan,
          vi.fn(),
          undefined,
          OVERRIDE,
          null,
          undefined,
          undefined,
          onCacheRescued
        )
      )

      expect(onCacheRescued, 'the download finished in time, no rescue').not.toHaveBeenCalled()
      expect(
        tries,
        'no install waits on a wheel another download is fetching: check, download, then install'
      ).toEqual([
        ['--offline', '--dry-run'],
        ['--dry-run'],
        ['--no-deps', '--target'],
        ['--offline']
      ])
      expect(decision).toMatchObject({ decision: 'applied' })
    })

    it('stops a cache check held up for 30 s, takes it as a miss, and never counts it', async () => {
      const checkStopped: number[] = []
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const signal = rest[5] as AbortSignal
        const extraArgs = rest[7] as string[]
        const override = extraArgs.includes('--constraint')
        if (override && extraArgs.includes('--offline') && extraArgs.includes('--dry-run')) {
          return lasting(signal, Infinity, { code: 0, output: '' }, checkStopped)
        }
        if (override) return { code: 2, output: 'error: Failed to download `comfy-agent`\n' }
        return { code: 0, output: '' }
      })
      const onDeferred = vi.fn()

      const decision = await settle(
        installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, null, onDeferred)
      )

      expect(checkStopped, 'a check is safe to stop: it writes nothing').toEqual([30_000])
      expect(decision, 'a miss, so it waits for the background download').toMatchObject({
        decision: 'deferred',
        reason: 'not_cached'
      })
      expect(onDeferred).toHaveBeenCalledTimes(1)
    })

    it('checks the cache without writing after a download ran out, then installs from it under the install bound', async () => {
      const late = downloadRunsOut((extraArgs, signal) =>
        extraArgs.includes('--dry-run')
          ? { code: 0, output: ' + comfy-agent==0.2.3\n' }
          : lasting(signal, 60_000, { code: 0, output: '' })
      )
      const onCacheRescued = vi.fn()

      const decision = await settle(
        installAgentRequirements(
          plan,
          vi.fn(),
          undefined,
          OVERRIDE,
          null,
          undefined,
          undefined,
          onCacheRescued
        )
      )

      expect(late, 'a check that writes nothing, then the install').toEqual([
        ['--offline', '--dry-run'],
        ['--offline']
      ])
      expect(
        decision,
        'a 60 s install from the cache is never cut short at the 30 s a check gets'
      ).toMatchObject({ decision: 'applied' })
      expect(onCacheRescued, 'the cache retry saved this launch').toHaveBeenCalledExactlyOnceWith(
        'override'
      )
    })

    it('reports a rescue of the core install on a launch with no override', async () => {
      let stopped = false
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const signal = rest[5] as AbortSignal
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--offline')) return { code: stopped ? 0 : 1, output: '' }
        if (!extraArgs.includes('--target')) return { code: 0, output: ' + comfy-agent==0.2.3\n' }
        waiting++
        return new Promise((resolve) =>
          signal.addEventListener('abort', () => {
            waiting--
            stopped = true
            resolve({ code: 1, output: '' })
          })
        )
      })
      const onCacheRescued = vi.fn()

      await settle(
        installAgentRequirements(
          plan,
          vi.fn(),
          undefined,
          undefined,
          null,
          undefined,
          undefined,
          onCacheRescued
        )
      )

      expect(onCacheRescued).toHaveBeenCalledExactlyOnceWith('core')
    })

    it('reports no rescue when the install from the cache fails after the check passed', async () => {
      downloadRunsOut((extraArgs) =>
        extraArgs.includes('--dry-run')
          ? { code: 0, output: '' }
          : { code: 1, output: 'error: Failed to install\n' }
      )
      const onCacheRescued = vi.fn()

      await settle(
        installAgentRequirements(
          plan,
          vi.fn(),
          undefined,
          OVERRIDE,
          null,
          undefined,
          undefined,
          onCacheRescued
        )
      )

      expect(onCacheRescued).not.toHaveBeenCalled()
    })

    it("stops a cache check held up behind another install's download at 30 s, and installs nothing", async () => {
      const checkStopped: number[] = []
      const late = downloadRunsOut((extraArgs, signal) =>
        extraArgs.includes('--dry-run')
          ? lasting(signal, Infinity, { code: 0, output: '' }, checkStopped)
          : { code: 0, output: '' }
      )
      const onDeferred = vi.fn()

      const decision = await settle(
        installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, null, onDeferred)
      )

      expect(checkStopped).toEqual([30_000])
      expect(late, 'nothing went into the environment').toEqual([['--offline', '--dry-run']])
      expect(decision, "deferred like a cache miss, with the download's own timeout").toMatchObject(
        { decision: 'deferred', install: { outcome: 'timed_out', budgetMs: 20_000 } }
      )
      expect(onDeferred).toHaveBeenCalledTimes(1)
    })

    it.each([
      [
        'would still download a wheel',
        { code: 0, output: 'Would download 1 package\n + comfy-agent==0.2.3\n' }
      ],
      ['misses the cache', { code: 1, output: '' }]
    ])(
      'installs nothing when the check after a download ran out %s, and defers',
      async (_label, check) => {
        const late = downloadRunsOut((extraArgs) =>
          extraArgs.includes('--dry-run') ? check : { code: 0, output: '' }
        )
        const onDeferred = vi.fn()
        const onCacheRescued = vi.fn()

        const decision = await settle(
          installAgentRequirements(
            plan,
            vi.fn(),
            undefined,
            OVERRIDE,
            null,
            onDeferred,
            undefined,
            onCacheRescued
          )
        )

        expect(late).toEqual([['--offline', '--dry-run']])
        expect(decision).toMatchObject({ decision: 'deferred', install: { outcome: 'timed_out' } })
        expect(onDeferred).toHaveBeenCalledTimes(1)
        expect(onCacheRescued).not.toHaveBeenCalled()
      }
    )

    it('tries the cache no more after a resolve that ran out, which fetched nothing', async () => {
      const retries = fetchTimesOut('--dry-run', true)

      const decision = await settle(installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE))

      expect(retries, 'a resolve stopped at the budget fetched nothing to install').toEqual([])
      expect(decision).toMatchObject({ decision: 'deferred', install: { outcome: 'timed_out' } })
    })

    it('gives up on a package listing that never answers, and refuses', async () => {
      const startedAt = Date.now()
      hangUntilAborted(startedAt)
      let listingStoppedAt = 0
      mockUvPip.mockImplementation((...args) => {
        waiting++
        args[4]!.addEventListener('abort', () => (listingStoppedAt = Date.now() - startedAt))
        return new Promise(() => {})
      })

      const decision = await settle(installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE))

      expect(decision).toMatchObject({ decision: 'refused', reason: 'check_failed' })
      expect(listingStoppedAt, 'a stuck listing is stopped at its own 30 s bound').toBe(30_000)
      expect(
        calls.map((c) => [c.constraints, c.timeoutAt]),
        "the listing is local, so the network budget is all core file's"
      ).toEqual([[null, 50_000]])
    })

    it("clears the override's files when uv ignores the stop and is abandoned", async () => {
      mockInstall.mockImplementation(async (_file, ...rest) => {
        const extraArgs = rest[7] as string[]
        if (extraArgs.includes('--offline')) return { code: 1, output: '' }
        calls.push({ content: '', constraints: extraArgs.includes('--constraint') ? 'yes' : null })
        fs.writeFileSync(path.join(installDir, rest[3] as string), '')
        waiting++
        return new Promise(() => {})
      })

      const sendOutput = vi.fn()
      const decision = await settle(installAgentRequirements(plan, sendOutput, undefined, OVERRIDE))
      expect(sendOutput.mock.calls.join('')).toContain(
        'uv did not stop; hard-stopped it and continuing without it'
      )
      expect(decision).toMatchObject({ decision: 'deferred', install: { outcome: 'abandoned' } })
      expect(
        calls.map((c) => c.constraints),
        'the budget is spent, so core file gets no network try'
      ).toEqual(['yes'])
      vi.useRealTimers()
      await vi.waitFor(
        () =>
          expect(
            fs.readdirSync(installDir),
            'the abandoned attempt still cleans up, after the launch has moved on'
          ).toEqual(['ComfyUI']),
        { timeout: 5_000 }
      )
    })
  })
  describe("keeping a working agent over core's placeholder", () => {
    const PLACEHOLDER_FILE = 'comfy-agent==0.0.0.dev0\ncomfy-cli==1.21.0\n'
    const PLACEHOLDER_WITH_GO = 'comfy-agent[go-nonfree]==0.0.0.dev0\ncomfy-cli==1.21.0\n'
    const KEPT = 'comfy-agent==0.1.0rc5'
    const installedAgent = (version: string): void => {
      mockUvPip.mockResolvedValue({
        code: 0,
        output: JSON.stringify([
          { name: 'comfy-agent', version },
          { name: 'comfy-cli', version: '1.21.0' },
          { name: 'requests', version: '2.32.0' }
        ])
      })
    }
    const failing = (output: string): typeof respond => {
      return ({ constraints }) => (constraints ? { code: 1, output } : { code: 0, output: '' })
    }
    const placeholderRuns = (): number =>
      calls.filter((call) => call.content === PLACEHOLDER_WITH_GO).length

    beforeEach(() => {
      fs.writeFileSync(plan.reqPath, PLACEHOLDER_FILE)
      installedAgent('0.1.0rc5')
    })

    it('keeps it when the payload is refused, installing nothing', async () => {
      const sendOutput = vi.fn()
      const decision = await installAgentRequirements(plan, sendOutput, undefined, {
        'comfy-agent': 'latest'
      })

      expect(decision).toEqual({ decision: 'refused', reason: 'bad_version', kept: KEPT })
      expect(calls).toEqual([])
      expect(sendOutput.mock.calls.join('')).toContain(`Keeping the installed agent ${KEPT}`)
    })

    it('keeps it when the override fails to install', async () => {
      respond = failing('error: failed to remove file `x.pyd`: Access is denied. (os error 5)\n')

      const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

      expect(decision).toMatchObject({ decision: 'reverted', reason: 'install_failed', kept: KEPT })
      expect(placeholderRuns(), "core's file never ran").toBe(0)
    })

    it('keeps it when the pinned version is not on the index', async () => {
      respond = failing(
        'error: No solution found when resolving dependencies\n  cause: Because there is no version of comfy-agent==0.2.3 and you require comfy-agent==0.2.3, we can conclude that your requirements are unsatisfiable.\n'
      )

      const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

      expect(decision).toMatchObject({ decision: 'reverted', reason: 'resolve_failed', kept: KEPT })
      expect(placeholderRuns()).toBe(0)
    })

    async function overColdCacheUv(
      online: (pypiFirst: boolean, args: string[]) => { code: number; output: string }
    ): Promise<void> {
      const real = await vi.importActual<typeof pip>('./pip')
      let fetched = false
      vi.mocked(spawn).mockImplementation(((_cmd: string, args: string[]) => {
        const proc = Object.assign(new EventEmitter(), {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          pid: undefined,
          kill: () => true
        })
        const answer = args.includes('--offline')
          ? fetched
            ? { code: 0, output: '' }
            : { code: 1, output: 'error: No solution found when resolving dependencies\n' }
          : online(pypiFirstArgs(args), args)
        if (answer.code === 0 && args.includes('--target')) fetched = true
        setImmediate(() => {
          proc.stdout.emit('data', Buffer.from(answer.output))
          proc.emit('close', answer.code)
        })
        return proc
      }) as never)
      mockInstall.mockImplementation(real.installFilteredRequirementsDetailed)
    }
    const pypiFirstArgs = (args: string[]): boolean =>
      args[args.indexOf('--extra-index-url') + 1] === PYPI_INDEX_URL
    const UNREACHABLE = {
      code: 2,
      output: 'error: Request failed after 3 retries\n  Caused by: error sending request\n'
    }
    const NO_SOLUTION_OUT = {
      code: 1,
      output: 'error: No solution found when resolving dependencies\n'
    }

    it('applies it, counting no failure, when pypi.org is unreachable and the mirror-first retry installs it', async () => {
      await overColdCacheUv((pypiFirst, args) =>
        pypiFirst
          ? UNREACHABLE
          : { code: 0, output: args.includes('--dry-run') ? ' + comfy-agent==0.2.3\n' : '' }
      )

      try {
        const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

        expect(decision).toMatchObject({ decision: 'applied' })
        const online = vi
          .mocked(spawn)
          .mock.calls.map(([, args]) => args as string[])
          .filter((args) => !args.includes('--offline'))
        expect(
          online.map((args) => [args.includes('--dry-run'), pypiFirstArgs(args)]),
          'the online resolve and the fetch each ran pypi.org first, then retried mirror first'
        ).toEqual([
          [true, true],
          [true, false],
          [false, true],
          [false, false]
        ])
      } finally {
        vi.mocked(spawn).mockReset()
      }
    })

    it.each([
      ['pypi.org is unreachable and the mirror lags', UNREACHABLE, NO_SOLUTION_OUT, 'deferred'],
      [
        'pypi.org finds no solution and the mirror is dead',
        NO_SOLUTION_OUT,
        UNREACHABLE,
        'reverted'
      ]
    ])(
      "decides on pypi.org's error when both orders fail: %s",
      async (_label, pypiAnswer, mirrorAnswer, expected) => {
        await overColdCacheUv((pypiFirst) => (pypiFirst ? pypiAnswer : mirrorAnswer))

        try {
          const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

          expect(decision).toMatchObject(
            expected === 'deferred'
              ? { decision: 'deferred', reason: 'not_cached' }
              : { decision: 'reverted', reason: 'resolve_failed' }
          )
        } finally {
          vi.mocked(spawn).mockReset()
        }
      }
    )

    it('keeps it while a not-yet-downloaded override fetches for the next launch', async () => {
      respond = ({ constraints }) =>
        constraints ? { code: 2, output: '' } : { code: 0, output: '' }
      const onDeferred = vi.fn()

      const decision = await installAgentRequirements(
        plan,
        vi.fn(),
        undefined,
        OVERRIDE,
        null,
        onDeferred
      )

      expect(decision).toMatchObject({ decision: 'deferred', reason: 'not_cached', kept: KEPT })
      expect(placeholderRuns()).toBe(0)
      expect(onDeferred.mock.calls[0]![1], 'the agent runs now; the newer one applies next').toBe(
        'update'
      )
    })

    it('keeps an older agent when the override was retired after failing', async () => {
      const state = { signature: 'comfy-agent==0.2.3', failures: 2 }

      const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, state)

      expect(decision).toMatchObject({
        decision: 'reverted',
        reason: 'previously_failed',
        kept: KEPT
      })
      expect(calls).toEqual([])
    })

    it('does not keep the very version that was retired for failing to start', async () => {
      installedAgent('0.2.3')
      const state = { signature: 'comfy-agent==0.2.3', failures: 2 }

      const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE, state)

      expect(decision).not.toHaveProperty('kept')
      expect(placeholderRuns()).toBe(1)
    })

    it("lets core's file in first when it lists a package that isn't installed yet", async () => {
      mockUvPip.mockResolvedValue({
        code: 0,
        output: JSON.stringify([{ name: 'comfy-agent', version: '0.1.0rc5' }])
      })

      const decision = await installAgentRequirements(plan, vi.fn(), undefined, OVERRIDE)

      expect(decision).not.toHaveProperty('kept')
      expect(placeholderRuns(), "core's file installs what it is missing").toBeGreaterThan(0)
    })

    it('falls back to core when nothing but the placeholder is installed', async () => {
      installedAgent('0.0.0.dev0')

      const decision = await installAgentRequirements(plan, vi.fn(), undefined, {
        'comfy-agent': 'latest'
      })

      expect(decision).toEqual({ decision: 'refused', reason: 'bad_version' })
      expect(calls).toEqual([{ content: PLACEHOLDER_WITH_GO, constraints: null }])
    })

    it("falls back to core when core's file pins a real release", async () => {
      fs.writeFileSync(plan.reqPath, CORE_FILE)

      const decision = await installAgentRequirements(plan, vi.fn(), undefined, {
        'comfy-agent': 'latest'
      })

      expect(decision).toEqual({ decision: 'refused', reason: 'bad_version' })
      expect(calls).toEqual([{ content: CORE_WITH_GO, constraints: null }])
    })

    it("follows core's file when a valid answer carries no override (a dropped override)", async () => {
      const decision = await installAgentRequirements(plan, vi.fn(), undefined, undefined)

      expect(decision).toBeUndefined()
      expect(calls).toEqual([{ content: PLACEHOLDER_WITH_GO, constraints: null }])
    })
  })

  describe("replacing the placeholder under core's unpinned agent line", () => {
    const UNPINNED_FILE = 'comfy-agent\ncomfy-cli==1.21.0\n'
    const UNPINNED_WITH_GO = 'comfy-agent[go-nonfree]\ncomfy-cli==1.21.0\n'
    const FLOOR = 'comfy-agent>0.0.0\n'
    const installedAgent = (version: string): void => {
      mockUvPip.mockResolvedValue({
        code: 0,
        output: JSON.stringify([
          { name: 'comfy-agent', version },
          { name: 'comfy-cli', version: '1.21.0' }
        ])
      })
    }

    beforeEach(() => {
      fs.writeFileSync(plan.reqPath, UNPINNED_FILE)
      installedAgent('0.0.0.dev0')
    })

    it('moves an installed placeholder up to a released agent when no campaign answers', async () => {
      const sendOutput = vi.fn()

      const decision = await installAgentRequirements(plan, sendOutput, undefined, undefined)

      expect(decision).toBeUndefined()
      expect(calls.length, "core's file ran").toBeGreaterThan(0)
      expect(
        calls.every((call) => call.content === UNPINNED_WITH_GO && call.constraints === FLOOR)
      ).toBe(true)
      expect(sendOutput.mock.calls.join('')).toContain(
        'Replacing the placeholder comfy-agent==0.0.0.dev0'
      )
    })

    it('moves it up when the unpinned line asks for extras', async () => {
      const withExtras = 'comfy-agent[go-nonfree]\n'
      fs.writeFileSync(plan.reqPath, withExtras)

      await installAgentRequirements(plan, vi.fn(), undefined, undefined)

      expect(calls[0]).toEqual({ content: withExtras, constraints: FLOOR })
    })

    it('moves an installed pre-release up to its release when no campaign answers', async () => {
      installedAgent('0.1.0rc3')
      const sendOutput = vi.fn()

      const decision = await installAgentRequirements(plan, sendOutput, undefined, undefined)

      expect(decision).toBeUndefined()
      expect(calls[0]).toEqual({
        content: UNPINNED_WITH_GO,
        constraints: 'comfy-agent>=0.1.0\n'
      })
      expect(sendOutput.mock.calls.join('')).toContain(
        'Replacing the pre-release comfy-agent==0.1.0rc3 with a released agent'
      )
    })

    it('leaves a released agent where it is', async () => {
      installedAgent('0.1.0')

      await installAgentRequirements(plan, vi.fn(), undefined, undefined)

      expect(calls).toEqual([{ content: UNPINNED_WITH_GO, constraints: null }])
    })

    it("leaves core's own placeholder pin to the existing keep step", async () => {
      fs.writeFileSync(plan.reqPath, 'comfy-agent==0.0.0.dev0\n')

      await installAgentRequirements(plan, vi.fn(), undefined, undefined)

      expect(calls).toEqual([
        { content: 'comfy-agent[go-nonfree]==0.0.0.dev0\n', constraints: null }
      ])
    })

    it('leaves a campaign decision to the campaign', async () => {
      const decision = await installAgentRequirements(plan, vi.fn(), undefined, {
        'comfy-agent': 'latest'
      })

      expect(decision).toEqual({ decision: 'refused', reason: 'bad_version' })
      expect(calls).toEqual([{ content: UNPINNED_WITH_GO, constraints: null }])
    })

    it("installs core's file as listed when no released agent can be resolved", async () => {
      cached = true
      respond = ({ constraints }) =>
        constraints === FLOOR
          ? { code: 1, output: 'error: No solution found when resolving dependencies\n' }
          : { code: 0, output: '' }
      const onCoreFailed = vi.fn()
      const onDeferred = vi.fn()
      const sendOutput = vi.fn()

      await installAgentRequirements(
        plan,
        sendOutput,
        undefined,
        undefined,
        null,
        onDeferred,
        onCoreFailed
      )

      expect(offlineTries, "core's file went in from the cache without the floor").toBe(1)
      expect(onCoreFailed).not.toHaveBeenCalled()
      expect(onDeferred, 'nothing to download when no release resolves').not.toHaveBeenCalled()
      expect(sendOutput.mock.calls.join('')).toContain("Couldn't install a released agent")
    })

    it('hands the background download no floor that uv already rejected', async () => {
      respond = ({ constraints }) =>
        constraints === FLOOR
          ? { code: 1, output: 'error: No solution found when resolving dependencies\n' }
          : { code: 2, output: '' }
      const onDeferred = vi.fn()

      await installAgentRequirements(plan, vi.fn(), undefined, undefined, null, onDeferred)

      expect(calls.map((call) => call.constraints)).toEqual([FLOOR, null])
      expect(onDeferred).toHaveBeenCalledWith(
        { plan, steps: [{ text: UNPINNED_WITH_GO }], signature: 'core' },
        'agent'
      )
    })

    it('queues no background floor when uv cannot start for the floored install', async () => {
      cached = true
      respond = ({ constraints }) => {
        if (constraints === FLOOR) throw new Error('spawn /uv ENOENT')
        return { code: 0, output: '' }
      }
      const onCoreFailed = vi.fn()
      const onDeferred = vi.fn()
      const sendOutput = vi.fn()

      await installAgentRequirements(
        plan,
        sendOutput,
        undefined,
        undefined,
        null,
        onDeferred,
        onCoreFailed
      )

      expect(sendOutput.mock.calls.join('')).toContain("Couldn't install a released agent")
      expect(onCoreFailed).not.toHaveBeenCalled()
      expect(onDeferred, 'a local start failure is not a download to retry').not.toHaveBeenCalled()
    })

    it('starts no fallback install for a launch cancelled during the floored install', async () => {
      const abort = new AbortController()
      respond = () => {
        abort.abort()
        return { code: 2, output: '' }
      }
      const sendOutput = vi.fn()

      await installAgentRequirements(plan, sendOutput, abort.signal, undefined)

      expect(abort.signal.aborted).toBe(true)
      expect(calls).toEqual([{ content: UNPINNED_WITH_GO, constraints: FLOOR }])
      expect(sendOutput.mock.calls.join('')).not.toContain("Couldn't install a released agent")
    })

    it('installs core as listed now and downloads the released agent for the next launch when the network fails', async () => {
      cached = true
      respond = ({ constraints }) =>
        constraints === FLOOR ? { code: 2, output: '' } : { code: 0, output: '' }
      const onDeferred = vi.fn()

      await installAgentRequirements(plan, vi.fn(), undefined, undefined, null, onDeferred)

      expect(offlineTries).toBe(1)
      expect(onDeferred).toHaveBeenCalledWith(
        { plan, steps: [{ text: UNPINNED_WITH_GO, constraints: FLOOR }], signature: 'core' },
        'agent'
      )
    })

    it('hands the floor to the background download when the released agent is not cached', async () => {
      respond = () => ({ code: 2, output: '' })
      const onDeferred = vi.fn()

      await installAgentRequirements(plan, vi.fn(), undefined, undefined, null, onDeferred)

      expect(onDeferred).toHaveBeenCalledWith(
        { plan, steps: [{ text: UNPINNED_WITH_GO, constraints: FLOOR }], signature: 'core' },
        'agent'
      )
    })
  })
})

describe('restoreCoreFrontend', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontend-restore-'))
    fs.mkdirSync(path.join(installDir, 'ComfyUI'), { recursive: true })
    mockInstall.mockResolvedValue({ code: 0, output: '' })
  })

  afterEach(() => {
    fs.rmSync(installDir, { recursive: true, force: true })
  })

  const writeCore = (text: string): void =>
    fs.writeFileSync(path.join(installDir, 'ComfyUI', 'requirements.txt'), text)

  it("installs ComfyUI's exact frontend pin alone, without dependencies", async () => {
    const inst = managedInstall()
    writeCore('torch\ncomfyui-frontend-package==1.55.18\n')
    let content = ''
    mockInstall.mockImplementationOnce(async (file) => {
      content = fs.readFileSync(file, 'utf-8')
      return { code: 0, output: '' }
    })

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(true)
    expect(content).toBe('comfyui-frontend-package==1.55.18\n')
    expect(mockInstall.mock.calls[0]![8]).toEqual(['--no-deps'])
    await vi.waitFor(() =>
      expect(fs.readdirSync(installDir).filter((name) => name.startsWith('.launch'))).toEqual([])
    )
  })

  it('keeps the record for the next launch when the install fails', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.55.18\n')
    mockInstall.mockResolvedValueOnce({ code: 1, output: '' })

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(false)
  })

  it('drops the record without installing when there is no exact pin to put back', async () => {
    const inst = managedInstall()
    expect(await restoreCoreFrontend(inst, vi.fn()), 'no requirements.txt').toBe(true)
    writeCore('comfyui-frontend-package>=1.0\n')
    expect(await restoreCoreFrontend(inst, vi.fn()), 'a range').toBe(true)
    expect(mockInstall).not.toHaveBeenCalled()
  })

  const installedFrontend = (envRoot = getVenvDir(installDir)): string => {
    fs.mkdirSync(path.join(envRoot, 'lib', 'python3.12'), { recursive: true })
    const sitePackages = findSitePackages(envRoot)!
    for (const [file, text] of Object.entries({
      'comfyui_frontend_package/__init__.py': 'old init',
      'comfyui_frontend_package/static/index.html': 'old index',
      'comfyui_frontend_package/static/locked.js': 'old locked',
      'comfyui_frontend_package-1.28.8.dist-info/METADATA': 'Version: 1.28.8',
      'comfyui_frontend_package_extra/__init__.py': 'not the frontend',
      'torch/__init__.py': 'not the frontend'
    })) {
      fs.mkdirSync(path.dirname(path.join(sitePackages, file)), { recursive: true })
      fs.writeFileSync(path.join(sitePackages, file), text)
    }
    return sitePackages
  }

  const removeHalfTheFrontend = (sitePackages: string) => async () => {
    fs.rmSync(path.join(sitePackages, 'comfyui_frontend_package/__init__.py'))
    fs.rmSync(path.join(sitePackages, 'comfyui_frontend_package/static/index.html'))
    fs.rmSync(path.join(sitePackages, 'comfyui_frontend_package-1.28.8.dist-info/METADATA'))
    fs.writeFileSync(path.join(sitePackages, 'comfyui_frontend_package/static/locked.js'), 'kept')
    return { code: 2, output: 'error: failed to remove file: Access is denied. (os error 5)' }
  }

  const backupEntriesLeft = (): string[] =>
    fs.readdirSync(installDir).filter((name) => name.startsWith('.launch'))

  const read = (sitePackages: string, file: string): string | null =>
    fs.existsSync(path.join(sitePackages, file))
      ? fs.readFileSync(path.join(sitePackages, file), 'utf-8')
      : null

  it('puts back the frontend files a failed restore removed, leaving the ones it could not', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend()
    mockInstall.mockImplementationOnce(removeHalfTheFrontend(sitePackages))

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(false)
    expect(read(sitePackages, 'comfyui_frontend_package/__init__.py')).toBe('old init')
    expect(read(sitePackages, 'comfyui_frontend_package/static/index.html')).toBe('old index')
    expect(read(sitePackages, 'comfyui_frontend_package-1.28.8.dist-info/METADATA')).toBe(
      'Version: 1.28.8'
    )
    expect(
      read(sitePackages, 'comfyui_frontend_package/static/locked.js'),
      'a file uv could not remove is left as it is'
    ).toBe('kept')
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('puts back the frontend of a legacy envs/default install', async () => {
    touch(getUvPath(installDir))
    const legacyEnv = path.join(installDir, 'envs', 'default')
    touch(
      process.platform === 'win32'
        ? path.join(legacyEnv, 'Scripts', 'python.exe')
        : path.join(legacyEnv, 'bin', 'python3')
    )
    const inst = { installPath: installDir } as unknown as InstallationRecord
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend(legacyEnv)
    mockInstall.mockImplementationOnce(removeHalfTheFrontend(sitePackages))

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(false)
    expect(read(sitePackages, 'comfyui_frontend_package/__init__.py')).toBe('old init')
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('keeps the installed frontend without running uv when it cannot be copied aside', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend()
    const cp = vi.spyOn(fs.promises, 'cp').mockRejectedValueOnce(new Error('EBUSY'))
    try {
      expect(await restoreCoreFrontend(inst, vi.fn())).toBe(false)
    } finally {
      cp.mockRestore()
    }
    expect(mockInstall).not.toHaveBeenCalled()
    expect(read(sitePackages, 'comfyui_frontend_package/__init__.py')).toBe('old init')
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('removes a backup a crashed restore left behind before backing up again', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend()
    const orphan = path.join(installDir, '.launch-frontend-backup-999-1')
    fs.mkdirSync(path.join(orphan, 'comfyui_frontend_package'), { recursive: true })
    fs.writeFileSync(path.join(orphan, 'comfyui_frontend_package', '__init__.py'), 'orphan')
    let leftDuringRestore: string[] = []
    mockInstall.mockImplementationOnce(async () => {
      leftDuringRestore = backupEntriesLeft().filter((name) =>
        name.startsWith('.launch-frontend-backup-')
      )
      return { code: 0, output: '' }
    })

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(true)
    expect(leftDuringRestore, "only this attempt's backup is present while uv runs").toHaveLength(1)
    expect(leftDuringRestore).not.toContain('.launch-frontend-backup-999-1')
    expect(fs.existsSync(path.join(sitePackages, 'comfyui_frontend_package/__init__.py'))).toBe(
      true
    )
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('makes a second restore of the same install wait for the first and share its result', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend()
    let finishFirst: () => void = () => {}
    let firstStarted = false
    mockInstall.mockImplementationOnce(async () => {
      firstStarted = true
      await new Promise<void>((resolve) => {
        finishFirst = resolve
      })
      fs.rmSync(path.join(sitePackages, 'comfyui_frontend_package/__init__.py'))
      return { code: 2, output: '' }
    })
    const first = restoreCoreFrontend(inst, vi.fn())
    await vi.waitFor(() => expect(firstStarted).toBe(true))

    let secondSettled = false
    const second = restoreCoreFrontend(inst, vi.fn()).finally(() => {
      secondSettled = true
    })
    await new Promise((resolve) => setImmediate(resolve))
    expect(secondSettled, 'the second launch waits while uv is still running').toBe(false)
    finishFirst()

    expect(await second).toBe(false)
    expect(await first).toBe(false)
    expect(mockInstall).toHaveBeenCalledTimes(1)
    expect(read(sitePackages, 'comfyui_frontend_package/__init__.py')).toBe('old init')
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('runs uv once for two restores of the same install started together', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    installedFrontend()

    expect(
      await Promise.all([restoreCoreFrontend(inst, vi.fn()), restoreCoreFrontend(inst, vi.fn())])
    ).toEqual([true, true])
    expect(mockInstall).toHaveBeenCalledTimes(1)
  })

  it('runs the restore again once the earlier restore of the install has finished', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    installedFrontend()
    mockInstall.mockResolvedValueOnce({ code: 2, output: '' })

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(false)
    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(true)
    expect(mockInstall).toHaveBeenCalledTimes(2)
  })

  it('puts the old files back when the restore fails after writing part of the new version', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend()
    mockInstall.mockImplementationOnce(async () => {
      fs.rmSync(path.join(sitePackages, 'comfyui_frontend_package-1.28.8.dist-info'), {
        recursive: true
      })
      fs.rmSync(path.join(sitePackages, 'comfyui_frontend_package/static/index.html'))
      fs.mkdirSync(path.join(sitePackages, 'comfyui_frontend_package-1.28.7.dist-info'))
      return { code: 2, output: '' }
    })

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(false)
    expect(read(sitePackages, 'comfyui_frontend_package/static/index.html')).toBe('old index')
    expect(read(sitePackages, 'comfyui_frontend_package-1.28.8.dist-info/METADATA')).toBe(
      'Version: 1.28.8'
    )
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('puts back the frontend files a cancelled restore removed', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend()
    const abort = new AbortController()
    mockInstall.mockImplementationOnce(async () => {
      await removeHalfTheFrontend(sitePackages)()
      abort.abort()
      return { code: 0, output: '' }
    })

    expect(await restoreCoreFrontend(inst, vi.fn(), abort.signal)).toBe(false)
    expect(read(sitePackages, 'comfyui_frontend_package/__init__.py')).toBe('old init')
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('keeps putting entries back after one of them fails', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend()
    mockInstall.mockImplementationOnce(removeHalfTheFrontend(sitePackages))
    const copy = fs.promises.cp.bind(fs.promises)
    let failedPutBack: string | null = null
    const cp = vi.spyOn(fs.promises, 'cp').mockImplementation(((
      from: string,
      to: string,
      options: fs.CopyOptions
    ) => {
      if (path.dirname(to) === sitePackages && failedPutBack === null) {
        failedPutBack = path.basename(to)
        return Promise.reject(new Error('EBUSY'))
      }
      return copy(from, to, options)
    }) as typeof fs.promises.cp)
    try {
      expect(await restoreCoreFrontend(inst, vi.fn())).toBe(false)
    } finally {
      cp.mockRestore()
    }
    const other =
      failedPutBack === 'comfyui_frontend_package'
        ? 'comfyui_frontend_package-1.28.8.dist-info/METADATA'
        : 'comfyui_frontend_package/__init__.py'
    expect(read(sitePackages, other), `put back after ${failedPutBack} failed`).not.toBeNull()
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('leaves the new frontend alone when the restore succeeds', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend()
    mockInstall.mockImplementationOnce(async () => {
      fs.rmSync(path.join(sitePackages, 'comfyui_frontend_package-1.28.8.dist-info'), {
        recursive: true
      })
      return { code: 0, output: '' }
    })

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(true)
    expect(
      fs.existsSync(path.join(sitePackages, 'comfyui_frontend_package-1.28.8.dist-info'))
    ).toBe(false)
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('copies aside only the frontend package and its dist-info', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    installedFrontend()
    const cp = vi.spyOn(fs.promises, 'cp')
    try {
      await restoreCoreFrontend(inst, vi.fn())
      expect(cp.mock.calls.map(([from]) => path.basename(String(from))).sort()).toEqual([
        'comfyui_frontend_package',
        'comfyui_frontend_package-1.28.8.dist-info'
      ])
    } finally {
      cp.mockRestore()
    }
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('keeps the installed frontend without running uv when site-packages cannot be listed', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const sitePackages = installedFrontend()
    const listDir = fs.promises.readdir.bind(fs.promises) as (dir: string) => Promise<string[]>
    const readdir = vi
      .spyOn(fs.promises, 'readdir')
      .mockImplementation(((dir: string) =>
        dir === sitePackages
          ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }))
          : listDir(dir)) as unknown as typeof fs.promises.readdir)
    try {
      expect(await restoreCoreFrontend(inst, vi.fn())).toBe(false)
    } finally {
      readdir.mockRestore()
    }
    expect(mockInstall).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(backupEntriesLeft()).toEqual([]))
  })

  it('runs the restore when the env has no site-packages directory yet', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    fs.mkdirSync(path.join(getVenvDir(installDir), 'lib', 'python3.12'), { recursive: true })

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(true)
    expect(mockInstall).toHaveBeenCalledTimes(1)
  })

  it('runs the restore when site-packages holds no frontend', async () => {
    const inst = managedInstall()
    writeCore('comfyui-frontend-package==1.28.7\n')
    const venv = getVenvDir(installDir)
    fs.mkdirSync(path.join(venv, 'lib', 'python3.12'), { recursive: true })
    fs.mkdirSync(findSitePackages(venv)!, { recursive: true })

    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(true)
    expect(mockInstall).toHaveBeenCalledTimes(1)
  })

  it('drops the record for an install with no uv', async () => {
    writeCore('comfyui-frontend-package==1.55.18\n')
    const inst = { installPath: installDir } as unknown as InstallationRecord
    expect(await restoreCoreFrontend(inst, vi.fn())).toBe(true)
    expect(mockInstall).not.toHaveBeenCalled()
  })
})

describe('uvErrorTail', () => {
  it("keeps uv's error from its first error line on, without local paths", () => {
    const home = os.homedir()
    const output = [
      `Using Python 3.12 environment at: ${home}/installs/a/ComfyUI/.venv`,
      'Resolved 3 packages in 20ms',
      '  × No solution found when resolving dependencies:',
      `  ╰─▶ Because ${home}/installs/a/wheels/x.whl is missing and ${home}/cache is empty`
    ].join('\n')

    expect(uvErrorTail(output, `${home}/installs/a`)).toBe(
      '× No solution found when resolving dependencies:\n  ╰─▶ Because <install>/wheels/x.whl is missing and ~/cache is empty'
    )
  })

  it('scrubs a Windows path written with either separator', () => {
    const output = 'error: failed to read C:\\Users\\me\\I\\x.txt and C:/Users/me/I/y.txt'

    expect(uvErrorTail(output, 'C:\\Users\\me\\I')).toBe(
      'error: failed to read <install>\\x.txt and <install>/y.txt'
    )
  })

  it('caps the text at 500 characters', () => {
    expect(uvErrorTail(`error: ${'x'.repeat(900)}`, '/inst')).toHaveLength(500)
  })

  it('is null when uv printed no error', () => {
    expect(uvErrorTail('Resolved 3 packages in 20ms\nInstalled 3 packages', '/inst')).toBeNull()
  })
})

describe('prefetchAgentRequirements', () => {
  let dir = ''
  let plan: PrefetchRequest['plan']
  type Call = {
    content: string
    extraArgs: string[]
    env: Record<string, string> | undefined
    subcommand: string
    seed?: string
    constraints?: string
  }
  type CompileAnswer = { code: number; output: string; compiled: string }
  let calls: Call[] = []
  let probes: Call[] = []
  let probeAnswer: { code: number; output: string } = { code: 0, output: '' }
  let unserved = new Set<string>()
  let compileAnswer: CompileAnswer
  let cacheCheckAnswer: { code: number; output: string } = { code: 0, output: '' }
  let fetchAnswer: { code: number; output: string } = { code: 0, output: '' }
  let installedAnswer: { code: number; output: string }
  let stagePlans: Call[] = []
  let stagePlanAnswer: { code: number; output: string } = { code: 0, output: '' }

  const INSTALLED = JSON.stringify([
    { name: 'comfy-agent', version: '0.0.0.dev0' },
    { name: 'requests', version: '2.32.0' }
  ])
  const COMPILED = 'comfy-agent==0.1.0rc3\ncomfy-agent-go==0.1.0rc3\nrequests==2.32.0\n'

  const finish = (request: PrefetchRequest): Promise<PrefetchReport | null> =>
    new Promise((resolve, reject) => {
      if (!prefetchAgentRequirements(request, resolve)) reject(new Error('not started'))
    })

  beforeEach(() => {
    vi.clearAllMocks()
    calls = []
    probes = []
    stagePlans = []
    stagePlanAnswer = { code: 0, output: '' }
    probeAnswer = { code: 0, output: '' }
    unserved = new Set()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-prefetch-'))
    plan = {
      reqPath: path.join(dir, 'ComfyUI', 'agent_requirements.txt'),
      uvPath: '/uv',
      pythonPath: '/py',
      installPath: dir
    }
    compileAnswer = { code: 0, output: 'Resolved 3 packages in 400ms\n', compiled: COMPILED }
    cacheCheckAnswer = { code: 0, output: 'Would install 2 packages\n' }
    installedAnswer = { code: 0, output: INSTALLED }
    fetchAnswer = {
      code: 0,
      output:
        'Downloading comfy-agent (49.4MiB)\nDownloading comfy-agent-go (49.3MiB)\n Downloaded comfy-agent\n Downloaded comfy-agent-go\n'
    }
    mockUvPip.mockImplementation(async (_uv, args) =>
      args[0] === '--version'
        ? { code: 0, output: 'uv 0.13.4 (7456b60bc 2026-10-20)\n' }
        : installedAnswer
    )
    mockInstall.mockImplementation(async (file, ...rest) => {
      const extraArgs = rest[7] as string[]
      const output = extraArgs.includes('-o')
        ? path.join(dir, extraArgs[extraArgs.indexOf('-o') + 1]!)
        : null
      const call = {
        content: fs.readFileSync(file, 'utf-8'),
        extraArgs,
        env: rest[9] as Call['env'],
        subcommand: (rest[10] as string | undefined) ?? 'install',
        ...(output ? { seed: fs.readFileSync(output, 'utf-8') } : {}),
        ...(extraArgs.includes('--constraint')
          ? {
              constraints: fs.readFileSync(
                path.join(dir, extraArgs[extraArgs.indexOf('--constraint') + 1]!),
                'utf-8'
              )
            }
          : {})
      }
      if (call.subcommand === 'compile' && !output) {
        probes.push(call)
        const asked = call.content.trim()
        return unserved.has(asked)
          ? {
              code: 1,
              output: `error: No solution found when resolving dependencies\n  cause: Because there is no version of ${asked}\n`
            }
          : probeAnswer
      }
      if (extraArgs.includes('--dry-run') && extraArgs.includes('-v')) {
        stagePlans.push(call)
        return stagePlanAnswer
      }
      calls.push(call)
      if (call.subcommand === 'compile') {
        if (compileAnswer.code === 0) fs.writeFileSync(output!, compileAnswer.compiled)
        return { code: compileAnswer.code, output: compileAnswer.output }
      }
      if (extraArgs.includes('--dry-run')) return cacheCheckAnswer
      if (extraArgs.includes('--target')) {
        fs.mkdirSync(path.join(dir, extraArgs[extraArgs.indexOf('--target') + 1]!, 'comfy_agent'), {
          recursive: true
        })
        return fetchAnswer
      }
      return { code: 0, output: '' }
    })
  })

  afterEach(() => {
    stopAgentPrefetches()
    _resetAgentPrefetchesForTest()
    mockInstall.mockReset()
    mockInstall.mockResolvedValue({ code: 0, output: '' })
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const request = (): PrefetchRequest => ({
    plan,
    steps: [{ text: 'comfy-agent[go-nonfree]==0.1.0rc3\n', constraints: 'requests>=2.32.0\n' }],
    signature: 'comfy-agent[go-nonfree]==0.1.0rc3'
  })

  it('resolves with a compile seeded with what is installed, then fetches exactly the missing pins one at a time', async () => {
    const report = await finish(request())

    expect(calls).toHaveLength(2)
    const [resolved, fetched] = calls
    expect(resolved!.content).toBe('comfy-agent[go-nonfree]==0.1.0rc3\n')
    expect(resolved!.subcommand, "a dry-run takes the environment's lock").toBe('compile')
    expect(resolved!.extraArgs).not.toContain('--dry-run')
    expect(resolved!.seed, 'uv prefers the versions already in its output file').toBe(
      'comfy-agent==0.0.0.dev0\nrequests==2.32.0\n'
    )
    const compiledTo = resolved!.extraArgs[resolved!.extraArgs.indexOf('-o') + 1]!
    expect(path.isAbsolute(compiledTo), 'relative to the install, as every path here').toBe(false)
    const constraint = resolved!.extraArgs[resolved!.extraArgs.indexOf('--constraint') + 1]!
    expect(path.isAbsolute(constraint), 'uv splits an absolute --constraint on spaces').toBe(false)
    expect(
      fetched!.content,
      'requests is installed at the compiled version, so only the agent is fetched'
    ).toBe('comfy-agent==0.1.0rc3\ncomfy-agent-go==0.1.0rc3\n')
    expect(fetched!.subcommand).toBe('install')
    expect(fetched!.extraArgs.slice(0, 2)).toEqual(['--no-deps', '--target'])
    expect(path.isAbsolute(fetched!.extraArgs[2]!)).toBe(false)
    expect(
      fetched!.env,
      'finished wheels outlive a stopped run only when fetched one by one'
    ).toEqual({
      UV_CONCURRENT_DOWNLOADS: '1'
    })
    expect(report).toMatchObject({
      outcome: 'completed',
      exitCode: 0,
      downloadsStarted: 2,
      downloadsFinished: 2,
      downloadedBytes: Math.round(98.7 * 1024 ** 2),
      errorTail: null,
      uvVersion: '0.13.4'
    })
  })

  describe('wheels Desktop downloads itself', () => {
    const WHEEL = 'comfy_agent-0.1.0rc3-py3-none-any.whl'
    const BODY = Buffer.from('agent-wheel')
    const SHA = crypto.createHash('sha256').update(BODY).digest('hex')
    const selecting = `DEBUG Selecting: comfy-agent==0.1.0rc3 [compatible] (${WHEEL})\n`
    let fetchedPages: string[] = []
    let downloads: string[] = []

    beforeEach(() => {
      fetchedPages = []
      downloads = []
      _setStageDepsForTest({
        fetchText: async (url) => {
          fetchedPages.push(url)
          return url === 'https://mirror.example/simple/comfy-agent/'
            ? `<a href="../../packages/${WHEEL}#sha256=${SHA}">${WHEEL}</a>`
            : null
        },
        downloadFile: async (url, dest) => {
          downloads.push(url)
          fs.writeFileSync(dest, BODY)
        },
        sleep: async () => {}
      })
    })

    afterEach(() => {
      _setStageDepsForTest(null)
    })

    it('asks uv which wheels it would fetch, downloads them resumably, then has uv read them', async () => {
      stagePlanAnswer = { code: 0, output: selecting }

      const report = await finish(request())

      expect(stagePlans).toHaveLength(1)
      expect(stagePlans[0]!.content).toBe('comfy-agent==0.1.0rc3\ncomfy-agent-go==0.1.0rc3\n')
      expect(stagePlans[0]!.extraArgs.slice(0, 4)).toEqual([
        '--no-deps',
        '--dry-run',
        '-v',
        '--target'
      ])
      expect(fetchedPages[0], 'the index uv is pointed at first').toBe(
        'https://mirror.example/simple/comfy-agent/'
      )
      expect(downloads).toEqual([`https://mirror.example/packages/${WHEEL}`])
      expect(fs.readFileSync(path.join(dir, '.agent-wheels', WHEEL))).toEqual(BODY)
      const fetched = calls.at(-1)!
      expect(fetched.extraArgs.slice(0, 2)).toEqual(['--no-deps', '--target'])
      expect(fetched.extraArgs.slice(-2)).toEqual(['--find-links', '.agent-wheels'])
      expect(report).toMatchObject({ outcome: 'completed', wheelsStaged: 1, wheelsNotStaged: 0 })
    })

    it('leaves the download to uv when uv cannot plan it', async () => {
      stagePlanAnswer = { code: 1, output: 'error: Failed to fetch\n' }

      await finish(request())

      expect(downloads).toEqual([])
      expect(calls.at(-1)!.extraArgs).not.toContain('--find-links')
    })

    it('points every uv run at wheels staged by an earlier run', async () => {
      fs.mkdirSync(path.join(dir, '.agent-wheels'))
      fs.writeFileSync(path.join(dir, '.agent-wheels', WHEEL), BODY)

      await finish(request())

      expect(calls.map((c) => c.extraArgs.slice(-2))).toEqual([
        ['--find-links', '.agent-wheels'],
        ['--find-links', '.agent-wheels']
      ])
    })

    it('removes the staged wheels once everything is installed', async () => {
      fs.mkdirSync(path.join(dir, '.agent-wheels'))
      fs.writeFileSync(path.join(dir, '.agent-wheels', WHEEL), BODY)
      compileAnswer = {
        code: 0,
        output: '',
        compiled: 'comfy-agent==0.0.0.dev0\nrequests==2.32.0\n'
      }

      await finish(request())

      expect(fs.existsSync(path.join(dir, '.agent-wheels'))).toBe(false)
    })
  })

  it('adds up the size of every download, in each unit uv prints', async () => {
    fetchAnswer = {
      code: 0,
      output: [
        'Downloading comfy-agent (1.5GiB)',
        'Downloading comfy-agent-go (49.3MiB)',
        'Downloading tiny (512.0KiB)',
        'Downloading odd (12B)',
        ' Downloaded comfy-agent',
        ' Downloaded tiny',
        ' Downloaded odd',
        ''
      ].join('\n')
    }

    const report = await finish(request())

    expect(report?.downloadedBytes).toBe(
      Math.round(1.5 * 1024 ** 3 + 49.3 * 1024 ** 2 + 512 * 1024 + 12)
    )
  })

  it('times the download runs, not the resolve before them', async () => {
    const respond = mockInstall.getMockImplementation()!
    mockInstall.mockImplementation(async (...args) => {
      const extraArgs = args[8] as string[]
      const wait = extraArgs.includes('--target') ? 200 : extraArgs.includes('-o') ? 300 : 0
      await new Promise((resolve) => setTimeout(resolve, wait))
      return respond(...args)
    })

    const report = await finish(request())

    expect(report!.fetchMs).toBeGreaterThanOrEqual(190)
    expect(
      report!.elapsedMs - report!.fetchMs,
      'the 300 ms resolve is left out'
    ).toBeGreaterThanOrEqual(290)
  })

  it('leaves installed entries uv could misread out of the seed', async () => {
    installedAnswer = {
      code: 0,
      output: JSON.stringify([
        { name: 'requests', version: '2.32.0' },
        { name: '-r evil.txt', version: '1.0' },
        { name: 'six', version: '1.16.0\nurllib3==1.0' }
      ])
    }
    await finish(request())

    expect(
      calls[0]!.seed,
      'an option-shaped name or a version with a newline would be read as a uv directive'
    ).toBe('requests==2.32.0\n')
  })

  it('fetches a pin installed at another version, matching names the way uv does', async () => {
    installedAnswer = {
      code: 0,
      output: JSON.stringify([
        { name: 'Comfy_Agent.Go', version: '0.1.0rc3' },
        { name: 'requests', version: '2.31.0' }
      ])
    }

    await finish(request())

    expect(calls.at(-1)!.content).toBe('comfy-agent==0.1.0rc3\nrequests==2.32.0\n')
  })

  it('asks the index for every installed version the compile moves, and fetches when all are served', async () => {
    installedAnswer = {
      code: 0,
      output: JSON.stringify([
        { name: 'Comfy_Agent', version: '0.0.0.dev0' },
        { name: 'comfy-agent-go', version: '0.1.0rc3' },
        { name: 'requests', version: '2.31.0' }
      ])
    }

    const report = await finish(request())

    expect(
      probes.map((probe) => [probe.content, probe.extraArgs[0]]),
      'one probe per moved package; comfy-agent-go stays where it is installed, so it is not asked'
    ).toEqual([
      ['comfy-agent==0.0.0.dev0\n', '--no-deps'],
      ['requests==2.31.0\n', '--no-deps']
    ])
    expect(report).toMatchObject({ outcome: 'completed' })
    expect(calls.at(-1)!.content).toBe('comfy-agent==0.1.0rc3\nrequests==2.32.0\n')
  })

  it('fetches everything but the replacement for an installed version no index serves', async () => {
    installedAnswer = {
      code: 0,
      output: JSON.stringify([
        { name: 'comfy-agent', version: '0.0.0.dev0' },
        { name: 'requests', version: '2.30.0+local' }
      ])
    }
    unserved.add('requests==2.30.0+local')

    const report = await finish(request())

    expect(probes.map((probe) => probe.content)).toEqual([
      'comfy-agent==0.0.0.dev0\n',
      'requests==2.30.0+local\n'
    ])
    expect(
      calls.at(-1)!.content,
      'a local build the launch keeps must not be replaced from what is fetched here'
    ).toBe('comfy-agent==0.1.0rc3\ncomfy-agent-go==0.1.0rc3\n')
    expect(report).toMatchObject({ outcome: 'completed' })
  })

  it('fetches nothing, and reports why, when every pin replaces an installed version no index serves', async () => {
    installedAnswer = {
      code: 0,
      output: JSON.stringify([{ name: 'requests', version: '2.30.0+local' }])
    }
    unserved.add('requests==2.30.0+local')
    compileAnswer = { ...compileAnswer, compiled: 'requests==2.32.0\n' }

    const report = await finish(request())

    expect(
      calls.filter((call) => call.extraArgs.includes('--target')),
      'a local build the launch keeps must not be replaced from what is fetched here'
    ).toEqual([])
    expect(report, 'a deliberate decline, told apart from a resolve that failed').toMatchObject({
      outcome: 'not_served',
      exitCode: null,
      errorTail: null
    })
    expect(JSON.stringify(report), 'no private local version label is reported').not.toContain(
      '+local'
    )
  })

  it('goes on past a declined step, and reports what the next one fetched', async () => {
    installedAnswer = {
      code: 0,
      output: JSON.stringify([{ name: 'requests', version: '2.30.0+local' }])
    }
    unserved.add('requests==2.30.0+local')
    const original = mockInstall.getMockImplementation()!
    let compiles = 0
    mockInstall.mockImplementation(async (file, ...rest) => {
      if (rest[10] === 'compile' && (rest[7] as string[]).includes('-o')) {
        compileAnswer = {
          ...compileAnswer,
          compiled: compiles++ === 0 ? 'requests==2.32.0\n' : COMPILED
        }
      }
      return original(file, ...rest)
    })

    const report = await finish({
      plan,
      steps: [{ text: 'comfy-agent==0.0.0.dev0\n' }, request().steps[0]!],
      signature: 'comfy-agent[go-nonfree]==0.1.0rc3'
    })

    expect(report, "core's step declined; the override's still ran").toMatchObject({
      outcome: 'completed'
    })
    expect(calls.at(-1)!.content).toBe('comfy-agent==0.1.0rc3\ncomfy-agent-go==0.1.0rc3\n')
  })

  it('leaves a local build out of the constraints, keeps it installed, and fetches the rest', async () => {
    installedAnswer = {
      code: 0,
      output: JSON.stringify([
        { name: 'requests', version: '2.32.0' },
        { name: 'idna', version: '3.20+qa316' }
      ])
    }
    unserved.add('idna==3.20+qa316')
    compileAnswer = { ...compileAnswer, compiled: COMPILED + 'idna==3.20\n' }

    const report = await finish({
      ...request(),
      steps: [{ ...request().steps[0]!, constraints: 'requests>=2.32.0\nidna==3.20+qa316\n' }]
    })

    expect(
      calls[0]!.constraints,
      'no index serves it, so pinning it leaves the compile no solution'
    ).toBe('requests>=2.32.0\n')
    expect(report).toMatchObject({ outcome: 'completed' })
    expect(calls.at(-1)!.content, 'its replacement is not fetched').toBe(
      'comfy-agent==0.1.0rc3\ncomfy-agent-go==0.1.0rc3\n'
    )
  })

  it('reports a probe that fails for another reason as resolve_failed, and fetches nothing', async () => {
    installedAnswer = {
      code: 0,
      output: JSON.stringify([{ name: 'requests', version: '2.31.0' }])
    }
    probeAnswer = { code: 2, output: 'error: Failed to fetch: `requests`\n' }

    const report = await finish(request())

    expect(calls.filter((call) => call.extraArgs.includes('--target'))).toEqual([])
    expect(report).toMatchObject({
      outcome: 'resolve_failed',
      errorTail: 'error: Failed to fetch: `requests`'
    })
  })

  it('fetches nothing for a compiled line that is not a name==version pin, and goes on', async () => {
    compileAnswer = {
      ...compileAnswer,
      compiled: COMPILED + 'pkg @ https://example.invalid/pkg-1.0-py3-none-any.whl\n'
    }

    const report = await finish(request())

    expect(report).toMatchObject({ outcome: 'completed' })
    expect(calls.at(-1)!.content, 'the URL line is left to the launch').toBe(
      'comfy-agent==0.1.0rc3\ncomfy-agent-go==0.1.0rc3\n'
    )
  })

  it('asks the index nothing when the compile moves no installed version', async () => {
    installedAnswer = { code: 0, output: JSON.stringify([{ name: 'six', version: '1.15.0' }]) }

    expect(await finish(request())).toMatchObject({ outcome: 'completed' })
    expect(probes).toEqual([])
  })

  it('fetches nothing, and reports it, when the environment cannot be listed', async () => {
    installedAnswer = { code: 1, output: 'error: broken environment\n' }

    const report = await finish(request())

    expect(calls, 'unseeded, the compile would move every installed version').toEqual([])
    expect(report).toMatchObject({ outcome: 'list_failed', exitCode: null, errorTail: null })
  })

  it("waits for the environment's listing to exit, for removing the install", async () => {
    let exit = (): void => {}
    let stopAsked = false
    let listing = (): void => {}
    mockUvPip.mockImplementation(async (_uv, args, _cwd, _out, uvSignal) => {
      if (args[0] === '--version') return { code: 0, output: 'uv 0.13.4\n' }
      uvSignal!.addEventListener('abort', () => (stopAsked = true), { once: true })
      listing()
      return new Promise((resolve) => (exit = () => resolve({ code: 1, output: '' })))
    })
    const listed = new Promise<void>((resolve) => (listing = resolve))
    const pending = finish(request())
    await listed

    let held = false
    const hold = holdAgentPrefetch(dir).then((release) => {
      held = true
      return release
    })
    await vi.waitFor(() => expect(stopAsked).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(held, 'a hold must not return with uv still running in the install').toBe(false)
    expect(mockInstall, 'nothing runs after a listing that has not exited').not.toHaveBeenCalled()
    exit()
    ;(await hold)()
    await expect(pending).resolves.toMatchObject({ outcome: 'cancelled' })
  })

  it('never touches the environment, and leaves no scratch target or files behind', async () => {
    await finish(request())

    for (const call of calls) expect(call.extraArgs).not.toContain('--offline')
    for (const call of calls)
      expect(
        call.subcommand === 'compile' || call.extraArgs.includes('--target'),
        'every uv call compiles or installs into the scratch target, never the venv'
      ).toBe(true)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('ends a run only once every scratch removal has settled, even when one of them fails', async () => {
    const failing = path.join(dir, '.agent-prefetch-left-1')
    const slow = path.join(dir, '.agent-prefetch-left-2')
    mockInstall.mockImplementationOnce(async () => {
      fs.writeFileSync(failing, '')
      fs.writeFileSync(slow, '')
      return { code: 0, output: '' }
    })
    const rm = fs.promises.rm
    let releaseSlow = (): void => {}
    const spy = vi.spyOn(fs.promises, 'rm').mockImplementation((async (
      ...args: Parameters<typeof rm>
    ) => {
      if (args[0] === failing) throw new Error('EBUSY')
      if (args[0] === slow) await new Promise<void>((resolve) => (releaseSlow = resolve))
      return rm(...args)
    }) as typeof rm)
    try {
      const done = vi.fn()
      expect(prefetchAgentRequirements(request(), done)).toBe(true)
      await vi.waitFor(() => expect(spy.mock.calls.map(([at]) => at)).toContain(slow))

      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(done, 'a removal still running holds the run open').not.toHaveBeenCalled()
      releaseSlow()
      await vi.waitFor(() => expect(done).toHaveBeenCalled())
      expect(fs.existsSync(slow)).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })

  it('clears what a run cut short by an exit left behind', async () => {
    fs.mkdirSync(path.join(dir, '.agent-prefetch-1-1', 'comfy_agent'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.agent-prefetch-1-1-pins.txt'), 'x\n')
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'x\n')

    await finish(request())

    expect(fs.readdirSync(dir)).toEqual(['keep.txt'])
  })

  it("passes no constraints for core file's own text", async () => {
    await finish({ plan, steps: [{ text: 'comfy-agent==0.2.0\n' }], signature: 'core' })

    expect(calls[0]!.extraArgs).not.toContain('--constraint')
  })

  it('reports a resolve that fails as resolve_failed, with the error, and fetches nothing', async () => {
    compileAnswer = { code: 2, output: 'error: Failed to fetch: `comfy-agent`\n', compiled: '' }

    const report = await finish(request())

    expect(calls, 'nothing runs after a failed resolve').toHaveLength(1)
    expect(report).toMatchObject({
      outcome: 'resolve_failed',
      exitCode: 2,
      errorTail: 'error: Failed to fetch: `comfy-agent`'
    })
  })

  it('reports a compile that finds no solution as resolve_failed, and touches nothing else', async () => {
    compileAnswer = {
      code: 1,
      output: 'error: No solution found when resolving dependencies\n',
      compiled: ''
    }

    const report = await finish(request())

    expect(report).toMatchObject({
      outcome: 'resolve_failed',
      exitCode: 1,
      errorTail: 'error: No solution found when resolving dependencies'
    })
    expect(
      calls.map((call) => call.subcommand),
      'a download a launch hands back never resolves against the environment'
    ).toEqual(['compile'])
  })

  it('reports a fetch that fails as download_failed, with how far it got', async () => {
    fetchAnswer = {
      code: 2,
      output:
        'Downloading comfy-agent (49.4MiB)\nDownloading comfy-agent-go (49.3MiB)\n Downloaded comfy-agent\nerror: Failed to download comfy-agent-go\n'
    }

    const report = await finish(request())

    expect(report).toMatchObject({
      outcome: 'download_failed',
      exitCode: 2,
      downloadsStarted: 2,
      downloadsFinished: 1,
      downloadedBytes: Math.round(98.7 * 1024 ** 2),
      errorTail: 'error: Failed to download comfy-agent-go'
    })
  })

  it('reports nothing_missing when the resolve finds everything installed', async () => {
    compileAnswer = { ...compileAnswer, compiled: 'comfy-agent==0.0.0.dev0\nrequests==2.32.0\n' }

    const report = await finish(request())

    expect(calls).toHaveLength(1)
    expect(report?.outcome).toBe('nothing_missing')
  })

  it('fetches each step in order, and reports the counts across them', async () => {
    const report = await finish({
      plan,
      steps: [{ text: 'comfy-agent==0.0.0.dev0\n' }, request().steps[0]!],
      signature: 'comfy-agent[go-nonfree]==0.1.0rc3'
    })

    expect(
      calls.map((call) => [
        call.subcommand === 'compile' ? 'compile' : call.extraArgs[0],
        call.content.split('\n')[0]
      ])
    ).toEqual([
      ['compile', 'comfy-agent==0.0.0.dev0'],
      ['--no-deps', 'comfy-agent==0.1.0rc3'],
      ['compile', 'comfy-agent[go-nonfree]==0.1.0rc3'],
      ['--no-deps', 'comfy-agent==0.1.0rc3']
    ])
    expect(report).toMatchObject({
      outcome: 'completed',
      downloadsStarted: 4,
      downloadsFinished: 4,
      downloadedBytes: Math.round(2 * 98.7 * 1024 ** 2)
    })
  })

  it('stops at the first step that fails, reporting it', async () => {
    compileAnswer = { code: 2, output: 'error: Failed to fetch\n', compiled: '' }

    const report = await finish({
      plan,
      steps: [{ text: 'comfy-agent==0.0.0.dev0\n' }, request().steps[0]!],
      signature: 'comfy-agent[go-nonfree]==0.1.0rc3'
    })

    expect(calls).toHaveLength(1)
    expect(report).toMatchObject({ outcome: 'resolve_failed' })
  })

  it('waits for a uv that ignores the stop to be hard-stopped, for removing the install, through a slow Windows taskkill', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { value: 'win32' })
    slowTaskkill.ms = 1_000
    try {
      execCalls.length = 0
      execAnswered.length = 0
      mockInstall.mockImplementation(
        (...args: Parameters<typeof installFilteredRequirementsDetailed>) => {
          args[9]?.(Object.assign(new EventEmitter(), { pid: 4545 }) as never)
          return new Promise<never>(() => {})
        }
      )
      prefetchAgentRequirements(request(), vi.fn())
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalled())

      let heldBeforeTaskkillReturned: boolean | undefined
      const hold = holdAgentPrefetch(dir).then((release) => {
        heldBeforeTaskkillReturned = !execAnswered.includes('taskkill')
        return release
      })
      await vi.advanceTimersByTimeAsync(10_000)
      await vi.waitFor(() =>
        expect(execCalls, 'the grace ran out, so uv is hard-stopped').toContainEqual({
          cmd: 'taskkill',
          args: ['/F', '/T', '/PID', '4545']
        })
      )
      await vi.advanceTimersByTimeAsync(1_000)
      ;(await hold)()
      expect(heldBeforeTaskkillReturned, 'the removal waits until the hard stop has returned').toBe(
        false
      )
    } finally {
      slowTaskkill.ms = 0
      Object.defineProperty(process, 'platform', platform)
      vi.useRealTimers()
    }
  })

  it("waits for an install's download to stop, for removing the install", async () => {
    let uvSignal: AbortSignal | undefined
    let exited = false
    mockInstall.mockImplementationOnce(async (...args) => {
      uvSignal = args[6] as AbortSignal
      return new Promise((resolve) =>
        uvSignal!.addEventListener(
          'abort',
          () =>
            setTimeout(() => {
              exited = true
              resolve({ code: 1, output: '' })
            }, 20),
          { once: true }
        )
      )
    })
    const pending = finish(request())
    await vi.waitFor(() => expect(uvSignal).toBeDefined())

    const release = await holdAgentPrefetch(dir)

    expect(exited, 'resolves only once uv has exited').toBe(true)
    await expect(pending).resolves.toMatchObject({ outcome: 'cancelled' })
    expect(prefetchAgentRequirements(request(), vi.fn()), 'none starts while held').toBe(false)
    release()
    release()
    const after = vi.fn()
    expect(prefetchAgentRequirements(request(), after), 'released, once').toBe(true)
    await vi.waitFor(() => expect(after).toHaveBeenCalled())
  })

  it('starts nothing after quit', () => {
    stopAgentPrefetches()

    expect(prefetchAgentRequirements(request(), vi.fn())).toBe(false)
  })

  it('refuses a different request while one runs, and settles it at once so no caller waits', async () => {
    mockInstall.mockImplementationOnce(async (...args) => {
      const uvSignal = args[6] as AbortSignal
      return new Promise((resolve) =>
        uvSignal.addEventListener('abort', () => resolve({ code: 1, output: '' }), { once: true })
      )
    })
    const running = vi.fn()
    expect(prefetchAgentRequirements(request(), running)).toBe(true)
    await vi.waitFor(() => expect(mockInstall).toHaveBeenCalled())
    const refused = vi.fn()

    expect(prefetchAgentRequirements({ ...request(), signature: 'core' }, refused)).toBe(false)

    expect(
      refused,
      'settled at once: the startup pass waits on it before the next install'
    ).toHaveBeenCalledWith(null)
    const again = vi.fn()
    expect(
      prefetchAgentRequirements(request(), again),
      'the same request joins the running one'
    ).toBe(false)
    expect(again).not.toHaveBeenCalled()
    expect(running, 'the running download is left alone').not.toHaveBeenCalled()
    stopAgentPrefetches()
    await vi.waitFor(() => expect(running).toHaveBeenCalled())
  })

  it('reports, rather than hangs, when uv cannot even say its version', async () => {
    mockUvPip.mockRejectedValue(new Error('spawn EINVAL'))

    expect(await finish(request())).toMatchObject({ outcome: 'spawn_error', uvVersion: null })
  })

  it('runs one download per install at a time', async () => {
    let release = (): void => {}
    mockInstall.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve({ code: 0, output: '' })))
    )
    const first = vi.fn()

    expect(prefetchAgentRequirements(request(), first)).toBe(true)
    expect(prefetchAgentRequirements(request(), vi.fn()), 'a relaunch while it runs').toBe(false)
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-prefetch-other-'))
    const second = vi.fn()
    try {
      expect(
        prefetchAgentRequirements({ ...request(), plan: { ...plan, installPath: other } }, second),
        'another install has its own'
      ).toBe(true)
      await vi.waitFor(() => expect(mockInstall).toHaveBeenCalled())
      release()
      await vi.waitFor(() => expect(first).toHaveBeenCalled())
      await vi.waitFor(() => expect(second).toHaveBeenCalled())
      const third = vi.fn()
      expect(prefetchAgentRequirements(request(), third), 'free again once it ended').toBe(true)
      await vi.waitFor(() => expect(third).toHaveBeenCalled())
    } finally {
      fs.rmSync(other, { recursive: true, force: true })
    }
  })

  it('stops the uv it runs when Desktop quits', async () => {
    let uvSignal: AbortSignal | undefined
    mockInstall.mockImplementationOnce(async (...args) => {
      uvSignal = args[6] as AbortSignal
      return new Promise((resolve) =>
        uvSignal!.addEventListener('abort', () => resolve({ code: 1, output: '' }), { once: true })
      )
    })
    const pending = finish(request())
    await vi.waitFor(() => expect(uvSignal).toBeDefined())

    stopAgentPrefetches()

    expect(uvSignal!.aborted).toBe(true)
    await expect(pending).resolves.toMatchObject({ outcome: 'cancelled' })
  })

  it('reports no uv version when uv cannot say', async () => {
    mockUvPip.mockResolvedValue({ code: 1, output: '' })

    expect((await finish(request()))!.uvVersion).toBeNull()
  })

  describe('ahead of a launch', () => {
    const eager = (): PrefetchRequest => ({ ...request(), eager: true })
    const lockFree = (call: Call): boolean =>
      call.subcommand === 'compile' || call.extraArgs.includes('--target')

    it('does nothing, and reports nothing, when the cache holds every wheel', async () => {
      expect(await finish(eager())).toBeNull()
      const [compiled, check, ...rest] = calls
      expect(compiled!.subcommand).toBe('compile')
      expect(
        compiled!.extraArgs,
        'an offline compile reads a cache miss as no solution'
      ).not.toContain('--offline')
      expect(
        check!.extraArgs.slice(0, 5),
        "checked against a scratch target, which takes no lock on the environment's"
      ).toEqual(['--offline', '--dry-run', '--no-deps', '--target', expect.any(String)])
      expect(check!.content).toBe('comfy-agent==0.1.0rc3\ncomfy-agent-go==0.1.0rc3\n')
      expect(rest, 'nothing is fetched').toEqual([])
    })

    it('checks no wheels when the compile finds nothing missing', async () => {
      compileAnswer = { ...compileAnswer, compiled: 'requests==2.32.0\n' }

      expect(await finish(eager())).toBeNull()
      expect(calls, 'only the compile ran').toHaveLength(1)
    })

    it('fetches exactly the missing pins when the cache holds no wheels for them', async () => {
      cacheCheckAnswer = {
        code: 0,
        output: 'Would download 2 packages\nWould install 2 packages\n'
      }

      expect(await finish(eager())).toMatchObject({ outcome: 'completed' })
      const [compiled, check, fetched] = calls
      expect([compiled, check].map((call) => call!.subcommand)).toEqual(['compile', 'install'])
      expect(check!.extraArgs).toContain('--offline')
      expect(fetched!.extraArgs).not.toContain('--offline')
      expect(fetched!.content).toBe('comfy-agent==0.1.0rc3\ncomfy-agent-go==0.1.0rc3\n')
    })

    it('reports a compile that finds no solution as resolve_failed, and touches nothing else', async () => {
      compileAnswer = {
        code: 1,
        output: 'error: No solution found when resolving dependencies\n',
        compiled: ''
      }

      const report = await finish(eager())

      expect(report).toMatchObject({
        outcome: 'resolve_failed',
        errorTail: 'error: No solution found when resolving dependencies'
      })
      expect(calls.map((call) => call.subcommand)).toEqual(['compile'])
    })

    it('reports an index it cannot reach as unreachable, even when the cache holds it all', async () => {
      compileAnswer = { code: 2, output: 'error: Failed to fetch: `comfy-agent`\n', compiled: '' }

      expect(await finish(eager()), 'told apart from a resolve that failed').toMatchObject({
        outcome: 'unreachable',
        errorTail: 'error: Failed to fetch: `comfy-agent`'
      })
      expect(
        calls.map((call) => call.subcommand),
        'the cache is not asked'
      ).toEqual(['compile'])
    })

    it('keeps a no-solution resolve_failed when its text names a network word', async () => {
      compileAnswer = {
        code: 1,
        output:
          'error: No solution found when resolving dependencies\n  cause: Because databricks-connect was not found in the package registry\n',
        compiled: ''
      }

      expect(await finish(eager())).toMatchObject({ outcome: 'resolve_failed' })
    })

    it('never touches the environment on the way to a fetch', async () => {
      cacheCheckAnswer = { code: 0, output: 'Would download 2 packages\n' }

      await finish(eager())

      expect(calls).toHaveLength(3)
      for (const call of calls)
        expect(lockFree(call), `compiles or uses the scratch target: ${call.extraArgs}`).toBe(true)
      expect(
        mockUvPip.mock.calls.map(([, args]) => args[0] === '--version' || args[1] === 'list'),
        'the rest only asks uv its version or lists the environment'
      ).not.toContain(false)
    })

    it('counts wheels staged on disk as cached even though uv would still unpack them', async () => {
      fs.mkdirSync(path.join(dir, '.agent-wheels'))
      fs.writeFileSync(path.join(dir, '.agent-wheels', 'comfy_agent-0.1.0rc3-py3-none-any.whl'), '')
      fs.writeFileSync(
        path.join(dir, '.agent-wheels', 'comfy_agent_go-0.1.0rc3-py3-none-any.whl'),
        ''
      )
      cacheCheckAnswer = {
        code: 0,
        output:
          'Would download 2 packages\nWould install 2 packages\n + comfy-agent==0.1.0rc3\n + comfy-agent-go==0.1.0rc3\n'
      }

      expect(await finish(eager())).toBeNull()
      expect(calls.filter((call) => !call.extraArgs.includes('--offline'))).toHaveLength(1)
    })

    it('still fetches when a wheel that is not staged would be downloaded', async () => {
      fs.mkdirSync(path.join(dir, '.agent-wheels'))
      fs.writeFileSync(path.join(dir, '.agent-wheels', 'comfy_agent-0.1.0rc3-py3-none-any.whl'), '')
      cacheCheckAnswer = {
        code: 0,
        output:
          'Would download 2 packages\nWould install 2 packages\n + comfy-agent==0.1.0rc3\n + comfy-agent-go==0.1.0rc3\n'
      }

      expect(await finish(eager())).toMatchObject({ outcome: 'completed' })
      const unstaged = calls.find((call) => call.content === 'comfy-agent-go==0.1.0rc3\n')
      expect(unstaged?.extraArgs).toEqual(expect.arrayContaining(['--offline', '--dry-run']))
      expect(unstaged?.extraArgs.filter((arg) => arg === '--no-deps')).toHaveLength(1)
    })

    it('fetches when the check of the cached wheels fails', async () => {
      cacheCheckAnswer = { code: 2, output: 'error: Failed to read the cache\n' }

      expect(await finish(eager())).toMatchObject({ outcome: 'completed' })
      expect(
        calls.filter((call) => !call.extraArgs.includes('--offline')).map((call) => call.subcommand)
      ).toEqual(['compile', 'install'])
    })

    it('reports a run whose first step was cached and whose second was fetched', async () => {
      let checks = 0
      const original = mockInstall.getMockImplementation()!
      mockInstall.mockImplementation(async (file, ...rest) => {
        const extraArgs = rest[7] as string[]
        if (!(extraArgs.includes('--offline') && extraArgs.includes('--target')))
          return original(file, ...rest)
        return checks++ === 0
          ? { code: 0, output: 'Would install 1 package\n' }
          : { code: 0, output: 'Would download 2 packages\n' }
      })

      const report = await finish({
        plan,
        steps: [{ text: 'comfy-agent==0.0.0.dev0\n' }, request().steps[0]!],
        signature: 'comfy-agent[go-nonfree]==0.1.0rc3',
        eager: true
      })

      expect(report).toMatchObject({ outcome: 'completed' })
      expect(
        calls.filter(
          (call) => call.extraArgs.includes('--target') && !call.extraArgs.includes('--offline')
        )
      ).toHaveLength(1)
    })

    it('gives a later step only what the earlier ones left of the 30 minutes', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      try {
        const budgets: number[] = []
        mockInstall.mockImplementation(async (_file, ...rest) => {
          const extraArgs = rest[7] as string[]
          const signal = rest[5] as AbortSignal
          if (extraArgs.includes('-v')) return { code: 0, output: '' }
          if (extraArgs.includes('--target')) {
            return new Promise((resolve) =>
              setTimeout(() => resolve({ code: 0, output: '' }), 10 * 60_000)
            )
          }
          if (rest[10] === 'compile' && !extraArgs.includes('-o')) return { code: 0, output: '' }
          const startedAt = Date.now()
          if (budgets.length === 0) {
            budgets.push(-1)
            const output = extraArgs[extraArgs.indexOf('-o') + 1]!
            fs.writeFileSync(path.join(dir, output), COMPILED)
            return { code: 0, output: '' }
          }
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => {
              budgets.push(Date.now() - startedAt)
              resolve({ code: 1, output: '' })
            })
          )
        })

        const pending = finish({
          plan,
          steps: [{ text: 'comfy-agent==0.0.0.dev0\n' }, request().steps[0]!],
          signature: 'comfy-agent[go-nonfree]==0.1.0rc3'
        })
        let done = false
        void pending.then(() => (done = true))
        while (!done) {
          await new Promise((resolve) => setImmediate(resolve))
          await vi.advanceTimersToNextTimerAsync()
        }

        expect(budgets.at(-1), "step 2's resolve gets 20 of the 30 minutes").toBe(20 * 60_000)
      } finally {
        vi.useRealTimers()
      }
    })
  })
})

describe('prepareAgentPrefetch', () => {
  let dir = ''
  let plan: PrefetchRequest['plan']

  beforeEach(() => {
    vi.clearAllMocks()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-prepare-'))
    plan = {
      reqPath: path.join(dir, 'ComfyUI', 'agent_requirements.txt'),
      uvPath: '/uv',
      pythonPath: '/py',
      installPath: dir
    }
    fs.mkdirSync(path.dirname(plan.reqPath), { recursive: true })
    fs.writeFileSync(plan.reqPath, 'comfy-agent==0.0.0.dev0\n')
    mockUvPip.mockResolvedValue({
      code: 0,
      output: JSON.stringify([
        { name: 'comfy-agent', version: '0.0.0.dev0' },
        { name: 'requests', version: '2.32.0' }
      ])
    })
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it("prepares the override's text and constraints, as the launch would install them", async () => {
    expect(await prepareAgentPrefetch(plan, { 'comfy-agent': '0.1.0rc3' }, null)).toEqual({
      plan,
      steps: [{ text: 'comfy-agent==0.1.0rc3\n', constraints: 'requests>=2.32.0\n' }],
      signature: 'comfy-agent==0.1.0rc3',
      eager: true
    })
  })

  it("holds a removal until a preparation's uv listing has exited, and prepares nothing then", async () => {
    let exited = false
    mockUvPip.mockImplementationOnce(
      (...args) =>
        new Promise((resolve) =>
          args[4]!.addEventListener(
            'abort',
            () =>
              setTimeout(() => {
                exited = true
                resolve({ code: 1, output: '' })
              }, 20),
            { once: true }
          )
        )
    )
    const prepared = prepareAgentPrefetch(plan, { 'comfy-agent': '0.1.0rc3' }, null)
    await vi.waitFor(() => expect(mockUvPip).toHaveBeenCalled())

    const release = await holdAgentPrefetch(dir)

    expect(exited, 'a delete must not go on with uv still running from inside the install').toBe(
      true
    )
    expect(await prepared, 'what was cut short is not downloaded').toBeNull()
    release()
  })

  it('prepares core file first when its packages are not in yet, as a launch installs them', async () => {
    mockUvPip.mockResolvedValue({
      code: 0,
      output: JSON.stringify([{ name: 'requests', version: '2.32.0' }])
    })

    expect(await prepareAgentPrefetch(plan, { 'comfy-agent': '0.1.0rc3' }, null)).toMatchObject({
      steps: [
        { text: 'comfy-agent[go-nonfree]==0.0.0.dev0\n' },
        { text: 'comfy-agent==0.1.0rc3\n' }
      ]
    })
  })

  it("falls back to core file's text for an override this install gave up on", async () => {
    const state = { signature: 'comfy-agent==0.1.0rc3', failures: 2 }

    expect(await prepareAgentPrefetch(plan, { 'comfy-agent': '0.1.0rc3' }, state)).toEqual({
      plan,
      steps: [{ text: 'comfy-agent[go-nonfree]==0.0.0.dev0\n' }],
      signature: 'core',
      eager: true
    })
  })

  it('prepares an agent-only override under its own signature when the frontend pin is not newer', async () => {
    fs.writeFileSync(
      path.join(dir, 'ComfyUI', 'requirements.txt'),
      'comfyui-frontend-package==1.59.6\n'
    )
    const payload = { 'comfy-agent': '0.1.0rc3', 'comfyui-frontend-package': '1.59.2' }

    expect(await prepareAgentPrefetch(plan, payload, null)).toMatchObject({
      steps: [{ text: 'comfy-agent==0.1.0rc3\n' }],
      signature: 'comfy-agent==0.1.0rc3'
    })
    expect(
      await prepareAgentPrefetch(plan, payload, {
        signature: 'comfy-agent==0.1.0rc3',
        failures: 2
      }),
      'a latch on the agent-only signature retires the agent-only prefetch'
    ).toMatchObject({ signature: 'core' })
  })

  it("falls back to core file's text for no override, or one that is refused", async () => {
    for (const raw of [undefined, { 'comfy-agent': 'latest' }, { 'comfy-agent': '0.0.0.dev0' }]) {
      expect(await prepareAgentPrefetch(plan, raw, null)).toMatchObject({ signature: 'core' })
    }
  })

  it("prepares nothing when core file can't be read", async () => {
    fs.rmSync(plan.reqPath)

    expect(await prepareAgentPrefetch(plan, undefined, null)).toBeNull()
  })
})

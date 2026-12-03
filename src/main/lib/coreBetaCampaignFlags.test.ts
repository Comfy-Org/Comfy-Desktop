import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import * as safeFile from './safe-file'

const getOpsFlagResult = vi.fn()
vi.mock('./telemetry', () => ({
  getOpsFlagResult: (...args: unknown[]) => getOpsFlagResult(...args)
}))

let idClass = 'machine_derived'
vi.mock('./deviceId', () => ({ getIdClass: () => idClass }))

let testConfigDir = ''
vi.mock('./paths', () => ({
  configDir: () => testConfigDir
}))

import {
  _resetForTest,
  getCoreBetaCampaigns,
  initCoreBetaCampaigns,
  initCoreBetaFlags,
  readCampaignRecords,
  refreshCoreBetaFlags,
  setCoreBetaScope,
  writeCampaignRecord
} from './coreBetaCampaignFlags'
import {
  NO_CORE_COMMITS,
  _resetForTest as resetCoreBetaGrants,
  getCoreBetaGrantsAsync
} from './coreBetaGrants'
import { parseCampaignAnswer, planCampaignArgs } from './coreBetaCampaigns'

const KEY = 'desktop_core_beta_agent'
const NOW = Date.UTC(2026, 9, 7)
const DAY_MS = 24 * 60 * 60 * 1000
const REGISTRY = [{ key: KEY, args: ['--enable-agent'] }]
const AGENT = {
  grants: [
    {
      arg: '--enable-agent',
      min_core_version: '0.3.60',
      requires_args: ['--enable-assets'],
      enrolment: { epoch: 1, epochs: [1] }
    }
  ]
}
const OTHER = 'desktop_core_beta_other'
const MIXED = [
  { key: KEY, args: ['--enable-agent', '--enable-asset-hashing'] },
  { key: OTHER, args: ['--enable-asset-hashing'] }
]
const OTHER_GRANT = {
  grants: [
    {
      arg: '--enable-asset-hashing',
      min_core_version: '0.3.0',
      enrolment: { epoch: 1, epochs: [1] }
    }
  ]
}
const BETA_ON = { betaEnabled: true }
const BETA_OFF = { betaEnabled: false }
const HASHING = { flags: [{ arg: '--enable-asset-hashing', min_core_version: '0.3.0' }] }

type Answer = { kind: 'value'; value: unknown; payload?: unknown } | { kind: 'unreachable' }
const value = (v: unknown, payload?: unknown): Answer => ({ kind: 'value', value: v, payload })
const UNREACHABLE: Answer = { kind: 'unreachable' }

function serve(answers: Record<string, Answer>): void {
  getOpsFlagResult.mockImplementation((key: string) => Promise.resolve(answers[key] ?? UNREACHABLE))
}

const file = (name: string): string => path.join(testConfigDir, name)
const readJson = (name: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(file(name), 'utf-8'))
function seed(name: string, entries: object): void {
  fs.writeFileSync(file(name), JSON.stringify(entries))
}
const deadlines = (): Record<string, unknown> =>
  Object.fromEntries(getOpsFlagResult.mock.calls.map((call) => [call[0], call[2]]))
const fetchedKeys = (): string[] => getOpsFlagResult.mock.calls.map((call) => call[0] as string)

function reset(): void {
  _resetForTest()
  resetCoreBetaGrants()
  getOpsFlagResult.mockReset()
  idClass = 'machine_derived'
}

beforeEach(() => {
  reset()
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  testConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-campaign-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(testConfigDir, { recursive: true, force: true })
})

describe('initCoreBetaFlags', () => {
  it('fetches slot #0 and every campaign flag under the RESOLVED id, never before it', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW }
    })
    serve({})
    let resolveId!: (id: string) => void
    const id = new Promise<string>((resolve) => (resolveId = resolve))
    const done = initCoreBetaFlags({ distinctId: id, betaEnabled: true })
    await Promise.resolve()
    expect(
      getOpsFlagResult,
      'nothing is drawn on an id that may still change'
    ).not.toHaveBeenCalled()
    resolveId('machine-hash')
    await done
    expect(fetchedKeys().sort()).toEqual(
      ['desktop_campaigns', 'desktop_core_beta_features', KEY].sort()
    )
    for (const call of getOpsFlagResult.mock.calls) expect(call[1]).toBe('machine-hash')
  })

  it('starts the beta-only campaigns on first use when beta was turned on after a beta-off boot', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: MIXED, fetchedAt: NOW }
    })
    serve({
      desktop_campaigns: value(true, MIXED),
      [KEY]: value('hold', AGENT),
      [OTHER]: value('enrol', OTHER_GRANT)
    })
    await initCoreBetaFlags({ distinctId: 'machine-hash', ...BETA_OFF })
    expect(fetchedKeys(), 'no beta-only campaign before beta is on').not.toContain(OTHER)
    const { registry, answers } = await getCoreBetaCampaigns(BETA_ON)
    expect(registry).toEqual(MIXED)
    expect(answers.get(OTHER)?.grants).toHaveLength(1)
    for (const call of getOpsFlagResult.mock.calls)
      expect(call[1], 'the boot id').toBe('machine-hash')
  })

  it('a user with no saved registry gets beta-only campaigns in the same session after turning beta on', async () => {
    serve({
      desktop_campaigns: value(true, MIXED),
      [KEY]: value('enrol', AGENT),
      [OTHER]: value('enrol', OTHER_GRANT)
    })
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_OFF })
    expect(fetchedKeys()).not.toContain(OTHER)
    const { registry, answers } = await getCoreBetaCampaigns(BETA_ON)
    expect(registry).toEqual(MIXED)
    expect(answers.get(OTHER)).toMatchObject({ enrol: true, fetchedAt: NOW })
  })

  it.each([
    ['provisional', true],
    ['random_fallback', true],
    ['placeholder_fallback', true],
    ['provisional', false],
    ['random_fallback', false]
  ])(
    'reads the saved campaign answers under a %s id (beta on at boot: %s), but neither fetches nor saves any',
    async (cls, betaEnabled) => {
      seed('campaign-flags.json', {
        desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW },
        [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW - DAY_MS }
      })
      const before = fs.readFileSync(file('campaign-flags.json'))
      serve({ desktop_campaigns: value(true, REGISTRY), [KEY]: value('enrol', AGENT) })
      idClass = cls
      await initCoreBetaFlags({ distinctId: 'other-id', betaEnabled })
      const { registry, answers } = await getCoreBetaCampaigns(BETA_ON)
      expect(registry).toEqual(REGISTRY)
      expect(answers.get(KEY), 'a member still holds on the saved answer').toMatchObject({
        enrol: false,
        fetchedAt: NOW - DAY_MS
      })
      expect(fetchedKeys(), 'slot #0 still fetches').toEqual(['desktop_core_beta_features'])
      expect(fs.readFileSync(file('campaign-flags.json'))).toEqual(before)
    }
  )

  it('fetches the registry and only the agent campaign on a beta-off boot', async () => {
    serve({
      desktop_campaigns: value(true, MIXED),
      [KEY]: value('enrol', AGENT),
      [OTHER]: value('enrol', OTHER_GRANT)
    })
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_OFF })
    expect(fetchedKeys().sort()).toEqual(
      ['desktop_campaigns', 'desktop_core_beta_features', KEY].sort()
    )
    const { registry, answers } = await getCoreBetaCampaigns(BETA_OFF)
    expect(registry, 'only the agent arg is in scope').toEqual([
      { key: KEY, args: ['--enable-agent'] }
    ])
    expect([...answers.keys()]).toEqual([KEY])
    expect(fetchedKeys()).not.toContain(OTHER)
  })

  it('reads only the agent campaign from the saved answers under an id that cannot enrol, beta off', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: MIXED, fetchedAt: NOW },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW },
      [OTHER]: { value: 'hold', payload: OTHER_GRANT, fetchedAt: NOW }
    })
    serve({})
    idClass = 'provisional'
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_OFF })
    const { registry, answers } = await getCoreBetaCampaigns(BETA_OFF)
    expect(registry).toEqual([{ key: KEY, args: ['--enable-agent'] }])
    expect([...answers.keys()]).toEqual([KEY])
  })
})

describe('initCoreBetaCampaigns', () => {
  it('starts the registry and the saved registry keys together, so the launch waits one budget', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW }
    })
    getOpsFlagResult.mockImplementation(() => new Promise(() => {}))
    void initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    await Promise.resolve()
    expect(fetchedKeys().sort()).toEqual(['desktop_campaigns', KEY].sort())
  })

  it('applies saved answers at once and refreshes them in the background', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW - DAY_MS }
    })
    getOpsFlagResult.mockImplementation(() => new Promise(() => {}))
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    const { answers } = await getCoreBetaCampaigns(BETA_ON)
    expect(answers.get(KEY), 'no wait on the fetch').toMatchObject({ fetchedAt: NOW - DAY_MS })
    expect(deadlines()).toEqual({ desktop_campaigns: 5000, [KEY]: 5000 })
  })

  it('a live read waits for this boot to answer instead of serving the saved answer', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW },
      [KEY]: { value: 'enrol', payload: AGENT, fetchedAt: NOW - DAY_MS }
    })
    let answerNow: (answer: Answer) => void = () => {}
    getOpsFlagResult.mockImplementation((key: string) =>
      key === KEY
        ? new Promise((resolve) => {
            answerNow = resolve
          })
        : Promise.resolve(value(true, REGISTRY))
    )
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    expect((await getCoreBetaCampaigns(BETA_ON)).answers.get(KEY)).toMatchObject({ enrol: true })
    let answered = false
    const live = getCoreBetaCampaigns({ ...BETA_ON, live: true }).finally(() => {
      answered = true
    })
    await new Promise((resolve) => setImmediate(resolve))
    expect(answered, 'still waiting for this boot to answer').toBe(false)
    answerNow(value('hold', AGENT))
    expect((await live).answers.get(KEY)).toMatchObject({ enrol: false, fetchedAt: NOW })
  })

  it('a live read sees a campaign this boot lists for the first time', async () => {
    const LATER = 'desktop_core_beta_later'
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW },
      [KEY]: { value: 'enrol', payload: AGENT, fetchedAt: NOW }
    })
    let listNow: (answer: Answer) => void = () => {}
    getOpsFlagResult.mockImplementation((key: string) =>
      key === 'desktop_campaigns'
        ? new Promise((resolve) => {
            listNow = resolve
          })
        : Promise.resolve(value('enrol', AGENT))
    )
    await initCoreBetaFlags({ distinctId: 'id', betaEnabled: true })
    const live = getCoreBetaCampaigns({ ...BETA_ON, live: true })
    await new Promise((resolve) => setImmediate(resolve))
    listNow(value(true, [...REGISTRY, { key: LATER, args: ['--enable-agent'] }]))
    const { registry, answers } = await live
    expect(registry.map(({ key }) => key)).toEqual([KEY, LATER])
    expect(answers.get(LATER)).toMatchObject({ enrol: true, fetchedAt: NOW })
  })

  it('fetches a key the fresh registry lists for the first time on the same boot', async () => {
    serve({ desktop_campaigns: value(true, REGISTRY), [KEY]: value('enrol', AGENT) })
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    expect(fetchedKeys()).toEqual(['desktop_campaigns', KEY])
    expect(deadlines()).toEqual({ desktop_campaigns: 5000, [KEY]: 5000 })
    const { registry, answers } = await getCoreBetaCampaigns(BETA_ON)
    expect(registry).toEqual(REGISTRY)
    expect(answers.get(KEY)).toMatchObject({ enrol: true, fetchedAt: NOW })
  })

  it('a key named by a registry refreshed over a saved one is fetched at the next read', async () => {
    const NEW_KEY = 'desktop_core_beta_new'
    const FRESH = [...REGISTRY, { key: NEW_KEY, args: ['--enable-agent'] }]
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW }
    })
    serve({
      desktop_campaigns: value(true, FRESH),
      [KEY]: value('hold', AGENT),
      [NEW_KEY]: value('enrol', AGENT)
    })
    await initCoreBetaFlags({ distinctId: 'id', betaEnabled: true })
    await new Promise((resolve) => setImmediate(resolve))
    const { registry, answers } = await getCoreBetaCampaigns(BETA_ON)
    expect(registry).toEqual(FRESH)
    expect(answers.get(NEW_KEY)).toMatchObject({ enrol: true, fetchedAt: NOW })
    expect(
      fetchedKeys().filter((key) => key === NEW_KEY),
      'started once'
    ).toHaveLength(1)
  })

  it('holds the saved answers on an offline launch, with their saved fetch time', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW - DAY_MS },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW - 2 * DAY_MS }
    })
    serve({})
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    const { answers } = await getCoreBetaCampaigns(BETA_ON)
    expect(answers.get(KEY)).toMatchObject({ enrol: false, fetchedAt: NOW - 2 * DAY_MS })
  })

  it('serves an answer saved more than 7 days ago with its age, which the planner drops (decision 2)', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW - DAY_MS },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW - 8 * DAY_MS }
    })
    writeCampaignRecord(KEY, '--enable-agent', 1, NOW - 9 * DAY_MS)
    serve({})
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    const { registry, answers } = await getCoreBetaCampaigns(BETA_ON)
    const plan = planCampaignArgs({
      registry,
      answers,
      records: readCampaignRecords(),
      betaEnabled: true,
      presentArgs: ['--enable-assets'],
      core: { semver: '0.3.61', exact: true, verified: true, current: true },
      commits: NO_CORE_COMMITS,
      schema: { args: [], knownFlags: new Set(['enable-agent', 'enable-assets']) },
      idClass: 'machine_derived',
      now: NOW
    })
    expect(plan.applied, 'an 8-day-old answer no longer holds the arg').toEqual([])
    expect(plan.misses).toMatchObject([{ member: true, reason: 'stale_answer' }])
  })

  it.each([[0], [false], ['x'], [null]])(
    'a saved registry entry of %j discovers nothing and does not throw',
    async (entry) => {
      seed('campaign-flags.json', { desktop_campaigns: entry })
      serve({})
      await expect(initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })).resolves.toBeUndefined()
      expect(fetchedKeys()).toEqual(['desktop_campaigns'])
    }
  )

  it('a member back after more than 7 days idles on a launch that beats the refresh, then holds', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW - 8 * DAY_MS },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW - 8 * DAY_MS }
    })
    writeCampaignRecord(KEY, '--enable-agent', 1, NOW - 9 * DAY_MS)
    getOpsFlagResult.mockImplementation(() => new Promise(() => {}))
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    const plan = async () => {
      const { registry, answers } = await getCoreBetaCampaigns(BETA_ON)
      return planCampaignArgs({
        registry,
        answers,
        records: readCampaignRecords(),
        betaEnabled: true,
        presentArgs: ['--enable-assets'],
        core: { semver: '0.3.61', exact: true, verified: true, current: true },
        commits: NO_CORE_COMMITS,
        schema: { args: [], knownFlags: new Set(['enable-agent', 'enable-assets']) },
        idClass: 'machine_derived',
        now: NOW
      })
    }
    expect((await plan()).misses, 'the first launch reads the 8-day-old answer').toMatchObject([
      { member: true, reason: 'stale_answer' }
    ])
    const late = getOpsFlagResult.mock.calls.find((call) => call[0] === KEY)?.[3] as (
      result: unknown
    ) => void
    late(value('hold', AGENT))
    expect((await plan()).applied, 'the next launch holds on the refreshed answer').toMatchObject([
      { key: KEY, enrolledNow: false }
    ])
  })

  it('lists and discovers a saved registry of any age, offline', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW - 30 * DAY_MS },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW - 30 * DAY_MS }
    })
    serve({})
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    expect(fetchedKeys().sort()).toEqual(['desktop_campaigns', KEY].sort())
    const { registry, answers } = await getCoreBetaCampaigns(BETA_ON)
    expect(registry).toEqual(REGISTRY)
    expect(answers.get(KEY), 'its age is for the planner to judge').toMatchObject({
      fetchedAt: NOW - 30 * DAY_MS
    })
  })

  it('a machine back after more than 7 days gets its campaign answer on the first boot online', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW - 30 * DAY_MS },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW - 30 * DAY_MS }
    })
    serve({ desktop_campaigns: value(true, REGISTRY), [KEY]: value('hold', AGENT) })
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    expect((await getCoreBetaCampaigns(BETA_ON)).answers.get(KEY)).toMatchObject({ fetchedAt: NOW })
  })

  it('writes a campaign answer that arrives after the deadline to campaign-flags.json only', async () => {
    seed('ops-flags.json', {
      desktop_core_beta_features: { value: true, payload: HASHING, fetchedAt: NOW }
    })
    fs.writeFileSync(file('ops-flags.json.bak'), fs.readFileSync(file('ops-flags.json')))
    const before = fs.readFileSync(file('ops-flags.json'))
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW }
    })
    serve({})
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    const late = getOpsFlagResult.mock.calls.find((call) => call[0] === KEY)?.[3] as (
      result: unknown
    ) => void
    late(value('enrol', AGENT))
    expect(readJson('campaign-flags.json')[KEY]).toMatchObject({ value: 'enrol', fetchedAt: NOW })
    expect(fs.readFileSync(file('ops-flags.json'))).toEqual(before)
    expect(fs.readFileSync(file('ops-flags.json.bak'))).toEqual(before)
  })

  it('a key absent from the response (a disabled flag) holds the saved answer', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW }
    })
    serve({ desktop_campaigns: value(true, REGISTRY) })
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    expect((await getCoreBetaCampaigns(BETA_ON)).answers.get(KEY)?.grants).toHaveLength(1)
  })

  it('a registry served false (flag still enabled) lists no campaign', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW },
      [KEY]: { value: 'hold', payload: AGENT, fetchedAt: NOW }
    })
    serve({ desktop_campaigns: value(false), [KEY]: value('hold', AGENT) })
    await initCoreBetaCampaigns({ distinctId: 'id', ...BETA_ON })
    expect((await getCoreBetaCampaigns(BETA_ON)).registry).toEqual([])
  })
})

describe('two cache files', () => {
  it('writes campaign answers to campaign-flags.json and leaves ops-flags.json byte-identical', async () => {
    seed('ops-flags.json', {
      desktop_core_beta_features: { value: true, payload: HASHING, fetchedAt: NOW }
    })
    fs.writeFileSync(file('ops-flags.json.bak'), fs.readFileSync(file('ops-flags.json')))
    const before = fs.readFileSync(file('ops-flags.json'))
    const beforeBak = fs.readFileSync(file('ops-flags.json.bak'))
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW }
    })
    serve({
      desktop_core_beta_features: UNREACHABLE,
      desktop_campaigns: value(true, REGISTRY),
      [KEY]: value('enrol', AGENT)
    })
    await initCoreBetaFlags({ distinctId: 'id', betaEnabled: true })
    expect(fs.readFileSync(file('ops-flags.json'))).toEqual(before)
    expect(fs.readFileSync(file('ops-flags.json.bak'))).toEqual(beforeBak)
    expect(Object.keys(readJson('campaign-flags.json')).sort()).toEqual(
      ['desktop_campaigns', KEY].sort()
    )
    expect(await getCoreBetaGrantsAsync()).toEqual([
      { arg: '--enable-asset-hashing', minCoreVersion: '0.3.0' }
    ])
  })

  it('a failing campaign write leaves ops-flags.json to slot #0 alone', async () => {
    seed('ops-flags.json', {
      desktop_core_beta_features: { value: true, payload: HASHING, fetchedAt: NOW }
    })
    const before = fs.readFileSync(file('ops-flags.json'))
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW }
    })
    const write = safeFile.writeFileSafe
    vi.spyOn(safeFile, 'writeFileSafe').mockImplementation((target, ...rest) => {
      if (String(target).includes('campaign-flags.json')) throw new Error('EIO')
      return write(target, ...rest)
    })
    serve({
      desktop_core_beta_features: value(true, HASHING),
      desktop_campaigns: value(true, REGISTRY),
      [KEY]: value('enrol', AGENT)
    })
    await initCoreBetaFlags({ distinctId: 'id', betaEnabled: true })
    const after = JSON.parse(fs.readFileSync(file('ops-flags.json'), 'utf-8'))
    expect(after).toEqual(JSON.parse(before.toString()))
    expect(fs.existsSync(file('campaign-flags.json.bak'))).toBe(false)
    expect(
      (await getCoreBetaCampaigns(BETA_ON)).answers.get(KEY)?.enrol,
      'this launch keeps the live answer'
    ).toBe(true)
  })

  it('a missing ops-flags.json is never rebuilt from campaign state', async () => {
    seed('campaign-flags.json', {
      desktop_campaigns: { value: true, payload: REGISTRY, fetchedAt: NOW }
    })
    serve({ desktop_campaigns: value(true, REGISTRY), [KEY]: value('enrol', AGENT) })
    await initCoreBetaFlags({ distinctId: 'id', betaEnabled: true })
    expect(fs.existsSync(file('ops-flags.json'))).toBe(false)
  })
})

describe('enrolment records', () => {
  it('treats __proto__ and constructor in the file as plain keys', () => {
    fs.writeFileSync(
      file('campaign-enrolments.json'),
      '{"__proto__":{"__proto__":{"epoch":1,"enrolledAt":1},"--enable-agent":{"epoch":1,"enrolledAt":1}},' +
        '"constructor":{"--enable-agent":{"epoch":2,"enrolledAt":2}}}'
    )
    const records = readCampaignRecords()
    expect(({} as Record<string, unknown>)['--enable-agent']).toBeUndefined()
    expect(Object.keys(records['__proto__']!)).toEqual(['__proto__', '--enable-agent'])
    expect(records['constructor']).toEqual({ '--enable-agent': { epoch: 2, enrolledAt: 2 } })
    expect(records[KEY]).toBeUndefined()
  })

  it('does not rewrite a record that already exists for the epoch', () => {
    expect(writeCampaignRecord(KEY, '--enable-agent', 1, NOW)).toBe(true)
    expect(writeCampaignRecord(KEY, '--enable-agent', 1, NOW + 5)).toBe(false)
    expect(readCampaignRecords()[KEY]).toEqual({ '--enable-agent': { epoch: 1, enrolledAt: NOW } })
    expect(writeCampaignRecord(KEY, '--enable-agent', 2, NOW + 6), 'a new epoch writes').toBe(true)
  })

  it('round-trips a record and keeps the other campaigns', () => {
    writeCampaignRecord(KEY, '--enable-agent', 1, NOW)
    writeCampaignRecord('desktop_core_beta_other', '--enable-agent', 3, NOW + 1)
    expect(readCampaignRecords()).toEqual({
      [KEY]: { '--enable-agent': { epoch: 1, enrolledAt: NOW } },
      desktop_core_beta_other: { '--enable-agent': { epoch: 3, enrolledAt: NOW + 1 } }
    })
    expect(fs.existsSync(file('campaign-enrolments.json.bak'))).toBe(true)
    writeCampaignRecord(KEY, '--enable-asset-hashing', 2, NOW + 2)
    expect(readCampaignRecords()[KEY]).toEqual({
      '--enable-agent': { epoch: 1, enrolledAt: NOW },
      '--enable-asset-hashing': { epoch: 2, enrolledAt: NOW + 2 }
    })
  })

  it('a first enrolment whose primary write fails is still saved, via the backup', () => {
    const write = safeFile.writeFileSafe
    vi.spyOn(safeFile, 'writeFileSafe').mockImplementation((target, ...rest) => {
      if (String(target).endsWith('campaign-enrolments.json')) throw new Error('ENOSPC')
      return write(target, ...rest)
    })
    expect(() => writeCampaignRecord(KEY, '--enable-agent', 1, NOW)).toThrow('ENOSPC')
    vi.mocked(safeFile.writeFileSafe).mockRestore()
    expect(readCampaignRecords()[KEY]?.['--enable-agent']?.epoch).toBe(1)
  })

  it('a failed write over an intact older primary is not saved', () => {
    writeCampaignRecord(KEY, '--enable-agent', 1, NOW)
    const write = safeFile.writeFileSafe
    vi.spyOn(safeFile, 'writeFileSafe').mockImplementation((target, ...rest) => {
      if (String(target).endsWith('campaign-enrolments.json')) throw new Error('EPERM')
      return write(target, ...rest)
    })
    expect(() => writeCampaignRecord(KEY, '--enable-agent', 2, NOW)).toThrow('EPERM')
    vi.mocked(safeFile.writeFileSafe).mockRestore()
    expect(readCampaignRecords()[KEY]?.['--enable-agent']?.epoch, 'the old epoch stays').toBe(1)
  })

  describe('an unparseable primary next to a valid backup', () => {
    beforeEach(() => {
      writeCampaignRecord(KEY, '--enable-agent', 1, NOW)
      fs.writeFileSync(file('campaign-enrolments.json'), 'not json{')
    })

    it('hold: the backup record still makes the machine a member', () => {
      const plan = planCampaignArgs({
        registry: REGISTRY,
        answers: new Map([[KEY, parseCampaignAnswer('hold', AGENT, NOW)!]]),
        records: readCampaignRecords(),
        betaEnabled: true,
        presentArgs: ['--enable-assets'],
        core: { semver: '0.3.61', exact: true, verified: true, current: true },
        commits: NO_CORE_COMMITS,
        schema: { args: [], knownFlags: new Set(['enable-agent', 'enable-assets']) },
        idClass: 'machine_derived',
        now: NOW
      })
      expect(plan.applied, 'garbage must not read as "no enrolments"').toMatchObject([
        { key: KEY, epoch: 1, enrolledNow: false }
      ])
    })

    it('the read restores the backup over the garbage, so later writes keep the record', () => {
      expect(readCampaignRecords()[KEY], 'a member, so no re-enrol').toEqual({
        '--enable-agent': { epoch: 1, enrolledAt: NOW }
      })
      expect(readJson('campaign-enrolments.json')[KEY]).toEqual({
        '--enable-agent': { epoch: 1, enrolledAt: NOW }
      })
      writeCampaignRecord(KEY, '--enable-asset-hashing', 1, NOW + 1)
      expect(readCampaignRecords()[KEY]).toEqual({
        '--enable-agent': { epoch: 1, enrolledAt: NOW },
        '--enable-asset-hashing': { epoch: 1, enrolledAt: NOW + 1 }
      })
    })

    it('a restore that fails still reads the backup, and later writes refuse', () => {
      const copy = vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
        throw new Error('EBUSY')
      })
      onTestFinished(() => copy.mockRestore())
      expect(readCampaignRecords()[KEY]).toEqual({
        '--enable-agent': { epoch: 1, enrolledAt: NOW }
      })
      expect(() => writeCampaignRecord(KEY, '--enable-asset-hashing', 1, NOW + 1)).toThrow(
        /refusing to modify/
      )
      expect(fs.readFileSync(file('campaign-enrolments.json'), 'utf-8')).toBe('not json{')
    })
  })

  it('refuses to write over an unparseable primary with no usable backup', () => {
    fs.writeFileSync(file('campaign-enrolments.json'), 'not json{')
    fs.writeFileSync(file('campaign-enrolments.json.bak'), 'also not json')
    expect(() => writeCampaignRecord(KEY, '--enable-agent', 1, NOW)).toThrow(/refusing to modify/)
    expect(readCampaignRecords()).toEqual({})
    expect(fs.readFileSync(file('campaign-enrolments.json'), 'utf-8')).toBe('not json{')
  })

  it('a corrupt ops-flags.json still reads as an empty cache and is repaired by the next answer', async () => {
    fs.writeFileSync(file('ops-flags.json'), 'not json{')
    serve({ desktop_core_beta_features: value(true, HASHING) })
    await initCoreBetaFlags({ distinctId: 'id', betaEnabled: false })
    expect(readJson('ops-flags.json')['desktop_core_beta_features']).toMatchObject({ value: true })
  })

  it('reads nothing from a missing or corrupt file', () => {
    expect(readCampaignRecords()).toEqual({})
    fs.writeFileSync(file('campaign-enrolments.json'), '{not json')
    expect(readCampaignRecords()).toEqual({})
  })
})

describe('refreshCoreBetaFlags', () => {
  it('re-evaluates slot #0 and the campaigns under the boot id, and the next launch reads it', async () => {
    serve({ desktop_campaigns: value(true, REGISTRY), [KEY]: value(false) })
    await initCoreBetaFlags({ distinctId: 'machine-hash', betaEnabled: true })
    expect((await getCoreBetaCampaigns(BETA_ON)).answers.get(KEY)).toMatchObject({ enrol: false })
    getOpsFlagResult.mockClear()
    serve({ desktop_campaigns: value(true, REGISTRY), [KEY]: value('enrol', AGENT) })

    await refreshCoreBetaFlags()

    expect(fetchedKeys().sort()).toEqual(
      ['desktop_campaigns', 'desktop_core_beta_features', KEY].sort()
    )
    for (const call of getOpsFlagResult.mock.calls) expect(call[1]).toBe('machine-hash')
    expect((await getCoreBetaCampaigns(BETA_ON)).answers.get(KEY)).toMatchObject({ enrol: true })
    expect(readJson('campaign-flags.json')[KEY]).toMatchObject({ value: 'enrol' })
  })

  it('keeps every current answer when the server is unreachable', async () => {
    serve({ desktop_campaigns: value(true, REGISTRY), [KEY]: value('enrol', AGENT) })
    await initCoreBetaFlags({ distinctId: 'id', betaEnabled: true })
    const before = readJson('campaign-flags.json')
    serve({})

    await refreshCoreBetaFlags()

    expect((await getCoreBetaCampaigns(BETA_ON)).answers.get(KEY)).toMatchObject({ enrol: true })
    expect(readJson('campaign-flags.json')).toEqual(before)
  })

  it('fetches nothing before boot', async () => {
    await refreshCoreBetaFlags()
    expect(getOpsFlagResult).not.toHaveBeenCalled()
  })

  it('refreshes only slot #0 under an id that cannot enrol, as boot does', async () => {
    serve({})
    idClass = 'provisional'
    await initCoreBetaFlags({ distinctId: 'id', betaEnabled: true })
    getOpsFlagResult.mockClear()

    await refreshCoreBetaFlags()

    expect(fetchedKeys()).toEqual(['desktop_core_beta_features'])
  })

  it('keeps slot #0 grants when the refresh is unreachable', async () => {
    serve({ desktop_core_beta_features: value(true, HASHING) })
    await initCoreBetaFlags({ distinctId: 'id', betaEnabled: false })
    const before = await getCoreBetaGrantsAsync()
    expect(before).toHaveLength(1)
    serve({})

    await refreshCoreBetaFlags()

    expect(await getCoreBetaGrantsAsync(), 'parseCoreBetaGrants(undefined) is [], a cut').toEqual(
      before
    )
  })

  it('refreshes the registry and the agent campaign, not a beta-only one, after a beta-off boot', async () => {
    serve({
      desktop_campaigns: value(true, MIXED),
      [KEY]: value('enrol', AGENT),
      [OTHER]: value('enrol', OTHER_GRANT)
    })
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_OFF })
    getOpsFlagResult.mockClear()

    await refreshCoreBetaFlags()

    expect(fetchedKeys().sort()).toEqual(
      ['desktop_campaigns', 'desktop_core_beta_features', KEY].sort()
    )
  })
})

describe('setCoreBetaScope', () => {
  const everyone = {
    desktop_campaigns: value(true, MIXED),
    [KEY]: value('enrol', AGENT),
    [OTHER]: value('enrol', OTHER_GRANT)
  }

  it('re-evaluates the campaigns in scope when beta is turned on, so the next launch reads the new answers', async () => {
    serve({ desktop_campaigns: value(true, MIXED), [KEY]: value('hold', AGENT) })
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_OFF })
    serve(everyone)
    getOpsFlagResult.mockClear()

    await setCoreBetaScope(true)

    expect(fetchedKeys().sort()).toEqual(
      ['desktop_campaigns', 'desktop_core_beta_features', KEY, OTHER].sort()
    )
    const { answers } = await getCoreBetaCampaigns(BETA_ON)
    expect(answers.get(KEY)).toMatchObject({ enrol: true })
    expect(answers.get(OTHER)).toMatchObject({ enrol: true })
  })

  it('fetches the registry again when beta is turned on after a boot whose registry fetch failed', async () => {
    serve({})
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_OFF })
    serve(everyone)

    await setCoreBetaScope(true)

    expect((await getCoreBetaCampaigns(BETA_ON)).registry).toEqual(MIXED)
  })

  it('stops refreshing a beta-only campaign once beta is turned off', async () => {
    serve(everyone)
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_ON })
    getOpsFlagResult.mockClear()

    await setCoreBetaScope(false)
    await refreshCoreBetaFlags()

    expect(fetchedKeys()).not.toContain(OTHER)
    expect(fetchedKeys()).toContain(KEY)
  })

  it('keeps refreshing beta-only campaigns after a beta-on boot', async () => {
    serve(everyone)
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_ON })
    getOpsFlagResult.mockClear()

    await refreshCoreBetaFlags()

    expect(fetchedKeys()).toContain(OTHER)
  })

  it('requests no beta-only campaign when beta is turned off while boot is still discovering campaigns', async () => {
    let releaseRegistry!: () => void
    const registryHeld = new Promise<void>((resolve) => (releaseRegistry = resolve))
    getOpsFlagResult.mockImplementation(async (key: string) => {
      if (key === 'desktop_campaigns') await registryHeld
      return everyone[key as keyof typeof everyone] ?? UNREACHABLE
    })
    const boot = initCoreBetaFlags({ distinctId: 'id', ...BETA_ON })
    await vi.waitFor(() => expect(fetchedKeys()).toContain('desktop_campaigns'))

    const turnedOff = setCoreBetaScope(false)
    releaseRegistry()
    await Promise.all([boot, turnedOff])

    expect(fetchedKeys()).not.toContain(OTHER)
    expect(fetchedKeys()).toContain(KEY)
  })

  it('gives a launch that reads during a refresh the refreshed answer, not the previous one', async () => {
    serve({ desktop_campaigns: value(true, MIXED), [KEY]: value('hold', AGENT) })
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_ON })
    let releaseRegistry!: () => void
    const registryHeld = new Promise<void>((resolve) => (releaseRegistry = resolve))
    getOpsFlagResult.mockImplementation(async (key: string) => {
      if (key === 'desktop_campaigns') await registryHeld
      return everyone[key as keyof typeof everyone] ?? UNREACHABLE
    })

    const refreshed = refreshCoreBetaFlags()
    const launchRead = getCoreBetaCampaigns(BETA_ON)
    releaseRegistry()
    const [{ answers }] = await Promise.all([launchRead, refreshed])

    expect(answers.get(KEY)).toMatchObject({ enrol: true })
  })

  it.each([
    ['with no saved registry', false],
    ['with a saved registry', true]
  ])('fetches beta-only campaigns at a beta-on boot %s', async (_label, saved) => {
    if (saved) {
      seed('campaign-flags.json', {
        desktop_campaigns: { value: true, payload: MIXED, fetchedAt: NOW }
      })
    }
    serve(everyone)

    await initCoreBetaFlags({ distinctId: 'id', ...BETA_ON })

    expect(fetchedKeys()).toContain(OTHER)
  })

  it('fetches nothing when the beta setting is unchanged', async () => {
    serve(everyone)
    await initCoreBetaFlags({ distinctId: 'id', ...BETA_OFF })
    getOpsFlagResult.mockClear()

    await setCoreBetaScope(false)

    expect(getOpsFlagResult).not.toHaveBeenCalled()
  })

  it('fetches nothing before boot has resolved the id', async () => {
    serve(everyone)

    await setCoreBetaScope(true)

    expect(getOpsFlagResult).not.toHaveBeenCalled()
  })
})

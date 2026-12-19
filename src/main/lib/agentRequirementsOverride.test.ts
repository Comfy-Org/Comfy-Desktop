import { describe, expect, it, vi } from 'vitest'
import * as telemetry from './telemetry'
import {
  START_FAILURES_TO_REVERT,
  agentGoBehindAgent,
  classifyAgentEvent,
  coreFileInstalled,
  coreFrontendVersion,
  createAgentStartWatcher,
  effectiveAgentRequirements,
  installedConstraints,
  isRevertedFor,
  corePinsPlaceholderAgent,
  coreLeavesAgentUnpinned,
  keepableAgent,
  nextOverrideState,
  overrideSignature,
  parseAgentRequirementsOverride,
  pinsOverBareLines,
  placeholderAgentFloor,
  compareVersions,
  indexKind,
  readFrontendPin,
  readOverrideState,
  reportAgentCoreFailure,
  reportCacheRescued,
  reportOverrideDecision,
  resolveOverride,
  withAgentGoExtra
} from './agentRequirementsOverride'
import type { AgentStartOutcome, OverridePins } from './agentRequirementsOverride'
import type { InstallationRecord } from '../installations'

const pins = (entries: Record<string, string>): OverridePins => new Map(Object.entries(entries))

describe('parseAgentRequirementsOverride', () => {
  it('reads exact versions for the overridable packages', () => {
    const parsed = parseAgentRequirementsOverride({ 'comfy-agent': '0.2.3', Comfy_CLI: '1.22.0' })
    expect(parsed).toEqual({
      kind: 'pins',
      pins: pins({ 'comfy-agent': '0.2.3', 'comfy-cli': '1.22.0' })
    })
  })

  it('accepts pre-release, post and dev segments', () => {
    for (const version of ['1.0.0rc1', '1.0.0a2', '1.0.0.post1', '1.0.0.dev3', '2'])
      expect(parseAgentRequirementsOverride({ 'comfy-agent': version }).kind).toBe('pins')
  })

  it('accepts an epoch', () => {
    for (const version of ['1!2.3.4', '0!1.0', '12!0', '1!2.3.4rc1.post2.dev3'])
      expect(parseAgentRequirementsOverride({ 'comfy-agent': version }), version).toEqual({
        kind: 'pins',
        pins: pins({ 'comfy-agent': version })
      })
  })

  it('refuses a malformed epoch', () => {
    for (const version of ['!1.0', '1!', '1!!2', 'a!1.0', '1!2!3', '-1!1.0', '1.0!2', '1 !2.0'])
      expect(parseAgentRequirementsOverride({ 'comfy-agent': version }), version).toEqual({
        kind: 'refused',
        reason: 'bad_version'
      })
  })

  it('treats an absent or empty field as no override', () => {
    expect(parseAgentRequirementsOverride(undefined)).toEqual({ kind: 'none' })
    expect(parseAgentRequirementsOverride(null)).toEqual({ kind: 'none' })
    expect(parseAgentRequirementsOverride({})).toEqual({ kind: 'none' })
  })

  it('refuses anything that is not a plain object', () => {
    for (const raw of ['comfy-agent==1.0', 3, true, [['comfy-agent', '1.0']]])
      expect(parseAgentRequirementsOverride(raw)).toEqual({ kind: 'refused', reason: 'not_object' })
  })

  it('refuses a package outside the allowlist', () => {
    expect(parseAgentRequirementsOverride({ requests: '2.0.0' })).toEqual({
      kind: 'refused',
      reason: 'unknown_package'
    })
  })

  it('refuses one package named twice under two spellings', () => {
    expect(parseAgentRequirementsOverride({ 'comfy-cli': '1.0', comfy_cli: '1.1' })).toEqual({
      kind: 'refused',
      reason: 'unknown_package'
    })
  })

  it('refuses a fourth entry, which can only be a package outside the allowlist', () => {
    const raw = { 'comfy-agent': '1', 'comfy-cli': '1', 'nodejs-wheel-binaries': '1', x: '1' }
    expect(parseAgentRequirementsOverride(raw)).toEqual({
      kind: 'refused',
      reason: 'unknown_package'
    })
  })

  it('refuses anything but an exact public version, including smuggled options', () => {
    for (const version of [
      '>=1.0',
      '==1.0',
      '1.0 --index-url https://evil.example/simple',
      '1.0\n--find-links /tmp',
      '1.0; sys_platform=="win32"',
      '1.0+local',
      ' 1.0',
      '1.0 ',
      'latest',
      '',
      1.0
    ]) {
      expect(parseAgentRequirementsOverride({ 'comfy-agent': version })).toEqual({
        kind: 'refused',
        reason: 'bad_version'
      })
    }
  })

  it('refuses the whole payload when only one entry is bad', () => {
    expect(
      parseAgentRequirementsOverride({ 'comfy-agent': '0.2.3', 'comfy-cli': '>=1' }).kind
    ).toBe('refused')
  })
})

describe('effectiveAgentRequirements', () => {
  it('honours the newer-than rule across epochs', () => {
    expect(
      effectiveAgentRequirements('comfy-agent==9.9\n', pins({ 'comfy-agent': '1!0.1' }))
    ).toEqual({ kind: 'text', text: 'comfy-agent==1!0.1\n' })
    for (const version of ['9.9', '99.0', '1!2.0'])
      expect(
        effectiveAgentRequirements('comfy-agent==1!2.0\n', pins({ 'comfy-agent': version })),
        version
      ).toEqual({ kind: 'refused', reason: 'not_newer' })
    expect(
      effectiveAgentRequirements('comfy-agent==1!2.0\n', pins({ 'comfy-agent': '1!2.0.1' }))
    ).toEqual({ kind: 'text', text: 'comfy-agent==1!2.0.1\n' })
  })

  it('replaces the pinned lines and leaves every other line as core wrote it', () => {
    const core = '# agent\ncomfy-agent==0.2.0\n-r extra.txt\ncomfy-cli==1.21.0  # cli\n'
    expect(effectiveAgentRequirements(core, pins({ 'comfy-agent': '0.2.3' }))).toEqual({
      kind: 'text',
      text: '# agent\ncomfy-agent==0.2.3\n-r extra.txt\ncomfy-cli==1.21.0  # cli\n'
    })
  })

  it('matches core lines by normalised name', () => {
    const result = effectiveAgentRequirements(
      'Comfy_CLI == 1.21.0\n',
      pins({ 'comfy-cli': '1.22.0' })
    )
    expect(result).toEqual({ kind: 'text', text: 'Comfy_CLI==1.22.0\n' })
  })

  it('refuses an override for a line core did not pin exactly', () => {
    for (const core of [
      'comfy-agent>=0.2\n',
      'comfy-agent[extra]==0.2\n',
      'comfy-agent==0.2.*\n',
      'comfy-agent; sys_platform == "win32"\n',
      'comfy-agent[extra]\n'
    ])
      expect(
        effectiveAgentRequirements(core, pins({ 'comfy-agent': '0.2.3' })),
        `going back to "${core.trim()}" would not undo the override`
      ).toEqual({ kind: 'refused', reason: 'unsupported_line' })
  })

  it('lets any exact pin replace a line core left unpinned, older or newer', () => {
    const core = 'comfy-agent\ncomfy-cli==1.21.0\n'
    for (const version of ['0.2.3', '0.0.1'])
      expect(effectiveAgentRequirements(core, pins({ 'comfy-agent': version }))).toEqual({
        kind: 'text',
        text: `comfy-agent==${version}\ncomfy-cli==1.21.0\n`
      })
  })

  it('refuses an override that is not newer than core pins', () => {
    for (const version of ['0.2.0', '0.2', '0.1.9', '0.2.0rc1', '0.2.0.dev1'])
      expect(
        effectiveAgentRequirements('comfy-agent==0.2.0\n', pins({ 'comfy-agent': version })),
        `${version} would not be an upgrade over core's 0.2.0`
      ).toEqual({ kind: 'refused', reason: 'not_newer' })
    expect(
      effectiveAgentRequirements('comfy-agent==0.2.0\n', pins({ 'comfy-agent': '0.2.0.post1' }))
        .kind
    ).toBe('text')
  })

  it('refuses a line with an environment marker', () => {
    const core = 'comfy-agent==0.2.0; sys_platform == "win32"\n'
    expect(effectiveAgentRequirements(core, pins({ 'comfy-agent': '0.2.3' }))).toEqual({
      kind: 'refused',
      reason: 'unsupported_line'
    })
  })

  it('refuses a package core lists twice', () => {
    const core = 'comfy-cli==1.21.0\ncomfy-cli==1.21.0\n'
    expect(effectiveAgentRequirements(core, pins({ 'comfy-cli': '1.22.0' }))).toEqual({
      kind: 'refused',
      reason: 'unsupported_line'
    })
  })

  it('never adds a comfy-cli line core does not list', () => {
    expect(
      effectiveAgentRequirements('comfy-agent==0.2.0\n', pins({ 'comfy-cli': '1.0' }))
    ).toEqual({ kind: 'refused', reason: 'not_in_core_file' })
  })
})

describe('installedConstraints', () => {
  const LIST =
    'Using Python 3.12.4 environment at: .venv\n' +
    JSON.stringify([
      { name: 'comfy-cli', version: '1.21.0' },
      { name: 'requests', version: '2.32.0' },
      { name: 'my-node-dep', version: '0.1.0', editable_project_location: '/x' },
      { name: 'Nodejs_Wheel_Binaries', version: '24.19.0' }
    ])

  it("keeps every installed package but the agent's own from moving below its installed version", () => {
    expect(installedConstraints(LIST)).toBe('requests>=2.32.0\nmy-node-dep>=0.1.0\n')
  })

  it('floors an editable install like any other, so an index release may replace it', () => {
    expect(
      installedConstraints(LIST),
      'only a local version label keeps a package exact'
    ).toContain('my-node-dep>=0.1.0')
  })

  it('lets a package the agent needs newer move up, and holds a local build exactly', () => {
    const list = JSON.stringify([
      { name: 'blake3', version: '1.0.8' },
      { name: 'torch', version: '2.8.0+cpu' }
    ])
    expect(
      installedConstraints(list),
      'comfy-cli 1.23.0 needs blake3>=1.0.9; uv refuses >= on a local version'
    ).toBe('blake3>=1.0.8\ntorch==2.8.0+cpu\n')
  })

  it('finds the list among the lines uv prints on stderr, before or after it', () => {
    const after = `${JSON.stringify([{ name: 'requests', version: '2.32.0' }])}\nwarning: cache is stale\n`
    expect(installedConstraints(LIST)).toContain('requests>=2.32.0')
    expect(installedConstraints(after)).toBe('requests>=2.32.0\n')
  })

  it("never floors the agent's runtime package, so an older pinned agent still resolves", () => {
    const list = JSON.stringify([
      { name: 'comfy-agent', version: '0.1.10' },
      { name: 'comfy_agent_node', version: '22.23.2.post2' },
      { name: 'requests', version: '2.32.0' }
    ])
    expect(
      installedConstraints(list, pins({ 'comfy-agent': '0.1.7' }), 'comfy-agent\n'),
      'comfy-agent 0.1.7 needs comfy-agent-node<=22.23.2.post1'
    ).toBe('requests>=2.32.0\n')
  })

  it('lets the pinned agent select an older comfy-cli-slim without accepting direct slim pins', () => {
    const list = JSON.stringify([
      { name: 'comfy-agent', version: '0.2.0' },
      { name: 'comfy_cli_slim', version: '1.29.0.post6' },
      { name: 'requests', version: '2.32.0' }
    ])
    expect(
      installedConstraints(list, pins({ 'comfy-agent': '0.1.7' }), 'comfy-agent\n'),
      'comfy-agent-go 0.1.7 needs comfy-cli-slim<=1.27.0.post2'
    ).toBe('requests>=2.32.0\n')
    expect(parseAgentRequirementsOverride({ 'comfy-cli-slim': '1.27.0.post2' })).toEqual({
      kind: 'refused',
      reason: 'unknown_package'
    })
  })

  it('cannot be read from anything but a list of named, versioned packages', () => {
    expect(installedConstraints('error: no virtual environment found')).toBeNull()
    expect(installedConstraints('[{"name": "requests"}]')).toBeNull()
    expect(installedConstraints('{"name": "requests", "version": "1"}')).toBeNull()
  })
})

describe('coreFileInstalled', () => {
  const CORE = '# agent\ncomfy-agent\ncomfy-cli==1.21.0\nnodejs-wheel-binaries==24.19.0\n'
  const list = (...names: string[]): string =>
    JSON.stringify(names.map((name) => ({ name, version: '1.0' })))

  it('holds once every package core names is installed, whatever its version or spelling', () => {
    expect(coreFileInstalled(CORE, list('Comfy_Agent', 'comfy-cli', 'Nodejs.Wheel-Binaries'))).toBe(
      true
    )
  })

  it("does not hold while any one of core's packages is missing", () => {
    expect(coreFileInstalled(CORE, list('comfy-cli', 'nodejs-wheel-binaries', 'requests'))).toBe(
      false
    )
    expect(coreFileInstalled(CORE, list())).toBe(false)
  })

  it('does not wait on a line uv may never install here: a marker, a URL or a path', () => {
    const extra =
      'pywin32==306 ; sys_platform == "win32"\n' +
      'https://example.com/pkg-1.0-py3-none-any.whl\n' +
      'git+https://github.com/org/pkg\n' +
      'wheels/pkg-1.0-py3-none-any.whl\n' +
      'C:\\vendor\\pkg-1.0-py3-none-any.whl\n'
    const installed = list('comfy-agent', 'comfy-cli', 'nodejs-wheel-binaries')

    expect(coreFileInstalled(CORE + extra, installed)).toBe(true)
  })

  it("still waits on a pinned line whose comment mentions a URL or a ';'", () => {
    const commented = 'comfy-agent==0.0.1  # see https://example.com; pinned by core\n'
    const installed = list('comfy-cli', 'nodejs-wheel-binaries')

    expect(coreFileInstalled(commented, installed)).toBe(false)
  })
})

describe('agent start classification', () => {
  const outcome = (line: string): AgentStartOutcome | null => classifyAgentEvent(line)

  it('reads a start, with or without the log-level prefix', () => {
    expect(outcome('[agent-event] agent_started duration_ms=4300 agent_version=0.2.3')).toBe(
      'started'
    )
    expect(outcome('[INFO] [agent-event] agent_started duration_ms=1')).toBe('started')
    expect(outcome('\u001b[32m[INFO] [agent-event] agent_started\u001b[0m')).toBe('started')
  })

  it('counts an error, a failed health check and a missing package as failures', () => {
    expect(outcome('[agent-event] agent_error reason=spawn_failed')).toBe('failed')
    expect(outcome('[agent-event] health_check_failed reason=crashed')).toBe('failed')
    expect(
      outcome('[agent-event] package_missing'),
      'an override that broke comfy-cli or node leaves the agent off'
    ).toBe('failed')
  })

  it('does not count a declined permission prompt', () => {
    expect(outcome('[agent-event] agent_error reason=permission_denied')).toBe('inconclusive')
  })

  it('ignores an exit and a slow start', () => {
    for (const line of [
      '[agent-event] agent_exited code=0',
      '[agent-event] agent_exited code=3',
      '[agent-event] agent_waiting duration_ms=60000'
    ])
      expect(classifyAgentEvent(line)).toBeNull()
  })

  it('reads a record logged behind a progress-bar redraw', () => {
    expect(
      outcome(' 45%|####      | 9/20 [INFO] [agent-event] health_check_failed reason=crashed')
    ).toBe('failed')
  })

  it("ignores the agent's own output relayed by core, and malformed records", () => {
    expect(classifyAgentEvent('[comfy-agent] [agent-event] agent_started')).toBeNull()
    expect(classifyAgentEvent('[agent-event] agent_started  extra')).toBeNull()
  })
})

describe('createAgentStartWatcher', () => {
  it('settles once, on the first verdict, across chunk boundaries', () => {
    const outcomes: AgentStartOutcome[] = []
    const watch = createAgentStartWatcher((o) => outcomes.push(o))
    watch.ingest(
      '[agent-event] agent_starting agent_version=0.2.3\n[agent-event] health_che',
      'stderr'
    )
    expect(outcomes).toEqual([])
    watch.ingest('ck_failed reason=crashed\n[agent-event] agent_started\n', 'stderr')
    watch.ingest('[agent-event] agent_error reason=crashed\n', 'stdout')
    expect(outcomes).toEqual(['failed'])
  })

  it('decides nothing for a session that ends before a verdict', () => {
    const outcomes: AgentStartOutcome[] = []
    const watch = createAgentStartWatcher((o) => outcomes.push(o))
    watch.ingest('[agent-event] agent_starting\n[agent-event] agent_exited code=0\n', 'stderr')
    expect(outcomes).toEqual([])
  })
})

describe('the start-failure latch', () => {
  const p = pins({ 'comfy-agent': '0.2.3' })

  it(`reverts on the ${START_FAILURES_TO_REVERT}nd consecutive failure, and reports it once`, () => {
    const first = nextOverrideState(null, p, 'failed')!
    expect(first).toEqual({
      state: { signature: 'comfy-agent==0.2.3', failures: 1, startFailures: 1 },
      reverted: false
    })
    const second = nextOverrideState(first.state, p, 'failed')!
    expect(second.reverted).toBe(true)
    expect(isRevertedFor(second.state, p)).toBe(true)
    const third = nextOverrideState(second.state, p, 'failed')!
    expect(third.reverted, 'only the tipping failure reports the revert').toBe(false)
    expect(isRevertedFor(third.state, p)).toBe(true)
  })

  it('resets the count on a successful start', () => {
    const first = nextOverrideState(null, p, 'failed')!
    const started = nextOverrideState(first.state, p, 'started')!
    expect(started.state.failures).toBe(0)
    expect(nextOverrideState(started.state, p, 'failed')!.reverted).toBe(false)
  })

  it("counts an install failure toward retiring the override, not as the agent's start failure", () => {
    const installFailed = nextOverrideState(null, p, 'failed', false)!
    expect(installFailed.state).toEqual({
      signature: 'comfy-agent==0.2.3',
      failures: 1,
      startFailures: 0
    })
    const twice = nextOverrideState(installFailed.state, p, 'failed', false)!
    expect(twice.reverted, 'install failures still retire it').toBe(true)
    expect(nextOverrideState(twice.state, p, 'failed')!.state.startFailures).toBe(1)
  })

  it('leaves the state alone for an inconclusive start', () => {
    expect(nextOverrideState(null, p, 'inconclusive')).toBeNull()
  })

  it('gives a new version a fresh count and a fresh try', () => {
    const reverted = nextOverrideState(nextOverrideState(null, p, 'failed')!.state, p, 'failed')!
    const next = pins({ 'comfy-agent': '0.2.4' })
    expect(isRevertedFor(reverted.state, next)).toBe(false)
    expect(nextOverrideState(reverted.state, next, 'failed')!.state.failures).toBe(1)
  })

  it('gives the same pin a fresh try after a Desktop upgrade', () => {
    const reverted = nextOverrideState(
      nextOverrideState(null, p, 'failed', true, '1.2.4')!.state,
      p,
      'failed',
      true,
      '1.2.4'
    )!
    expect(reverted.state.desktopVersion).toBe('1.2.4')
    const record = {
      id: 'i',
      agentRequirementsOverride: reverted.state
    } as unknown as InstallationRecord
    expect(isRevertedFor(readOverrideState(record, '1.2.4'), p)).toBe(true)
    const upgraded = readOverrideState(record, '1.2.5')
    expect(isRevertedFor(upgraded, p)).toBe(false)
    const retried = nextOverrideState(upgraded, p, 'failed', true, '1.2.5')!
    expect(retried.state).toEqual({
      signature: 'comfy-agent==0.2.3',
      failures: 1,
      startFailures: 1,
      desktopVersion: '1.2.5'
    })
    expect(nextOverrideState(retried.state, p, 'failed', true, '1.2.5')!.reverted).toBe(true)
  })

  it('treats a state saved before Desktop recorded its version as from an older Desktop', () => {
    const legacy = { signature: overrideSignature(p), failures: 2, startFailures: 2 }
    const record = { id: 'i', agentRequirementsOverride: legacy } as unknown as InstallationRecord
    expect(readOverrideState(record)).toEqual(legacy)
    expect(readOverrideState(record, '1.2.5')).toBeNull()
  })

  it('reads its state back off the install record, ignoring anything malformed', () => {
    const state = { signature: overrideSignature(p), failures: 1 }
    const record = (value: unknown): InstallationRecord =>
      ({ id: 'i', agentRequirementsOverride: value }) as unknown as InstallationRecord
    expect(readOverrideState(record(state))).toEqual(state)
    const counted = { ...state, startFailures: 0 }
    expect(readOverrideState(record(counted))).toEqual(counted)
    expect(readOverrideState(record(undefined))).toBeNull()
    expect(readOverrideState(record({ signature: 'x', failures: '1' }))).toBeNull()
  })
})

describe('overrideSignature', () => {
  it('names one override the same whatever order the payload listed it in', () => {
    const a = overrideSignature(pins({ 'comfy-cli': '1.22.0', 'comfy-agent': '0.2.3' }))
    const b = overrideSignature(pins({ 'comfy-agent': '0.2.3', 'comfy-cli': '1.22.0' }))
    expect(a).toBe('comfy-agent==0.2.3,comfy-cli==1.22.0')
    expect(b).toBe(a)
  })
})

describe('compareVersions', () => {
  it('orders versions the way pip does', () => {
    const ascending = [
      '0.9.9',
      '1.0.dev1',
      '1.0a1.dev1',
      '1.0a1',
      '1.0a2',
      '1.0b1',
      '1.0rc1',
      '1.0rc1.post1',
      '1.0',
      '1.0.post1.dev1',
      '1.0.post1',
      '1.0.1',
      '1.10',
      '2'
    ]
    for (let i = 1; i < ascending.length; i++) {
      expect(
        compareVersions(ascending[i - 1]!, ascending[i]!),
        `${ascending[i - 1]} < ${ascending[i]}`
      ).toBe(-1)
      expect(compareVersions(ascending[i]!, ascending[i - 1]!)).toBe(1)
    }
  })

  it('treats trailing zero release segments as equal', () => {
    expect(compareVersions('1.0', '1.0.0.0')).toBe(0)
    expect(compareVersions('2', '2.0')).toBe(0)
  })

  it('compares the epoch before anything else, and reads a missing one as 0', () => {
    expect(compareVersions('1!0.1', '0.9')).toBe(1)
    expect(compareVersions('1!0.1', '999.0.post9')).toBe(1)
    expect(compareVersions('2!0', '1!999')).toBe(1)
    expect(compareVersions('1!0.1.dev1', '0!9.9')).toBe(1)
    expect(compareVersions('0!1.0', '1.0')).toBe(0)
    expect(compareVersions('1!1.0', '1!1.0.1')).toBe(-1)
  })
})

describe('withAgentGoExtra', () => {
  it.each([
    ['comfy-agent\n', 'comfy-agent[go-nonfree]\n'],
    ['comfy-agent==0.1.7\n', 'comfy-agent[go-nonfree]==0.1.7\n'],
    [
      'comfy-agent >= 0.1\ncomfy-cli==1.21.0\n',
      'comfy-agent[go-nonfree] >= 0.1\ncomfy-cli==1.21.0\n'
    ],
    ['Comfy_Agent==0.1.7\n', 'Comfy_Agent[go-nonfree]==0.1.7\n'],
    ['comfy-agent[extra]==0.1.7\n', 'comfy-agent[extra,go-nonfree]==0.1.7\n'],
    [
      'comfy-agent; sys_platform != "win32"\n',
      'comfy-agent[go-nonfree]; sys_platform != "win32"\n'
    ],
    ['comfy-agent\r\ncomfy-cli\r\n', 'comfy-agent[go-nonfree]\r\ncomfy-cli\r\n']
  ])("asks for the Go agent with ComfyUI's agent line %j", (coreText, expected) => {
    expect(withAgentGoExtra(coreText)).toBe(expected)
  })

  it.each([
    'comfy-agent[go-nonfree]\n',
    'comfy-agent[Go_NonFree]==0.1.7\n',
    'comfy-agent\ncomfy-agent-go==0.1.7\n',
    'comfy-agent-node==22.23.2\n',
    'comfyui-agent==1.0.0\n',
    '# comfy-agent\n',
    ''
  ])('leaves %j as ComfyUI wrote it', (coreText) => {
    expect(withAgentGoExtra(coreText)).toBe(coreText)
  })
})

describe('pinsOverBareLines', () => {
  it('names only the pins over lines core left unversioned', () => {
    const core = 'Comfy_Agent\ncomfy-cli==1.21.0\nnodejs-wheel-binaries\n'
    expect(
      pinsOverBareLines(core, pins({ 'comfy-agent': '0.2.3', 'comfy-cli': '1.22.0' }))
    ).toEqual(new Map([['comfy-agent', '0.2.3']]))
  })
})

describe('keepableAgent', () => {
  const CORE = 'comfy-agent==0.0.0.dev0\ncomfy-cli==1.21.0\n'
  const listed = (version: string): string =>
    JSON.stringify([
      { name: 'comfy_agent', version },
      { name: 'comfy-cli', version: '1.21.0' }
    ])

  it('keeps a real installed agent, named as core names it', () => {
    expect(keepableAgent(CORE, listed('0.1.0rc5'), null)).toBe('comfy-agent==0.1.0rc5')
  })

  it('keeps nothing when only the placeholder, or no agent, is installed', () => {
    expect(keepableAgent(CORE, listed('0.0.0.dev0'), null)).toBeNull()
    expect(keepableAgent(CORE, JSON.stringify([]), null)).toBeNull()
    expect(keepableAgent(CORE, 'not json', null)).toBeNull()
  })

  it('keeps nothing when core names no agent package', () => {
    expect(keepableAgent('comfy-cli==1.21.0\n', listed('0.1.0rc5'), null)).toBeNull()
  })

  it('keeps nothing at the version a recorded override saw fail, extras and all', () => {
    const failed = { signature: 'comfy-agent[go,x]==0.1.0rc5,comfy-cli==1.22.0', failures: 1 }
    expect(keepableAgent(CORE, listed('0.1.0rc5'), failed)).toBeNull()
    expect(keepableAgent(CORE, listed('0.1.0rc4'), failed)).toBe('comfy-agent==0.1.0rc4')
  })

  it('compares the failed version as a version, not as a string', () => {
    const failed = { signature: 'comfy-agent==0.1rc1', failures: 1 }
    expect(keepableAgent(CORE, listed('0.1.0rc1'), failed)).toBeNull()
  })

  it('keeps the agent when its override failed only to install another pin', () => {
    const companion = {
      signature: 'comfy-agent==0.1.0rc5,comfy-cli==9.9.9',
      failures: 1,
      startFailures: 0
    }
    expect(keepableAgent(CORE, listed('0.1.0rc5'), companion)).toBe('comfy-agent==0.1.0rc5')
    expect(
      keepableAgent(CORE, listed('0.1.0rc5'), { ...companion, startFailures: 1 }),
      'but not once the agent itself failed to start'
    ).toBeNull()
  })

  it('keeps nothing that would run under a Go carrier that failed to start', () => {
    const withGo = (go: string): string =>
      JSON.stringify([
        { name: 'comfy-agent', version: '0.1.0rc5' },
        { name: 'comfy_agent_go', version: go }
      ])
    const goFailed = { signature: 'comfy-agent-go==0.1.0rc6', failures: 2, startFailures: 2 }
    expect(keepableAgent(CORE, withGo('0.1.0rc6'), goFailed)).toBeNull()
    expect(keepableAgent(CORE, withGo('0.1.0rc5'), goFailed), 'another carrier since').toBe(
      'comfy-agent==0.1.0rc5'
    )
    expect(
      keepableAgent(CORE, withGo('0.1.0rc6'), { ...goFailed, startFailures: 0 }),
      'it only failed to install'
    ).toBe('comfy-agent==0.1.0rc5')
    expect(
      keepableAgent(CORE, withGo('0.1.0rc6+local'), goFailed),
      'a local carrier build is not the failed pin, and must not throw'
    ).toBe('comfy-agent==0.1.0rc5')
    const olderFailed = { signature: 'comfy-agent-go==0.1.0rc4', failures: 2, startFailures: 2 }
    expect(
      keepableAgent(CORE, withGo('0.1.0rc4'), olderFailed),
      'an agent newer than the carrier runs its bundled one'
    ).toBe('comfy-agent==0.1.0rc5')
  })

  it('treats a record from before start failures were kept apart as a start failure', () => {
    const legacy = { signature: 'comfy-agent==0.1.0rc5', failures: 1 }
    expect(keepableAgent(CORE, listed('0.1.0rc5'), legacy)).toBeNull()
  })

  it('keeps the version a recorded override last started cleanly', () => {
    const started = { signature: 'comfy-agent==0.1.0rc5', failures: 0 }
    expect(keepableAgent(CORE, listed('0.1.0rc5'), started)).toBe('comfy-agent==0.1.0rc5')
  })
})

describe('corePinsPlaceholderAgent', () => {
  it.each([
    ['comfy-agent==0.0.0.dev0\n', true],
    ['comfy_agent==0.0.0\n', true],
    ['comfy-agent[go]==0.0.0.dev0\n', true],
    ['comfy-agent-oss==0.0.0.dev0\ncomfy-cli==1.21.0\n', true],
    ['comfy-agent==0.1.0rc5\n', false],
    ['comfy-agent==0.0.01\n', false],
    ['comfy-agent\n', false],
    ['comfy-cli==0.0.0\n', false]
  ])('%j → %s', (coreText, expected) => {
    expect(corePinsPlaceholderAgent(coreText)).toBe(expected)
  })
})

describe('coreLeavesAgentUnpinned', () => {
  it.each([
    ['comfy-agent\n', true],
    ['comfy_agent  # any release\n', true],
    ['comfy-agent[go-nonfree]\ncomfy-cli==1.21.0\n', true],
    ['comfy-agent [ui]\n', true],
    ['comfy-agent [ui]==0.0.0.dev0\n', false],
    ['comfy-agent==0.0.0.dev0\n', false],
    ['comfy-agent>=0.1.0rc5\n', false],
    ['comfy-agent; python_version >= "3.10"\n', false],
    ['comfy-agent\ncomfy_agent==0.0.0.dev0\n', false],
    ['comfy-cli\n', false]
  ])('%j → %s', (coreText, expected) => {
    expect(coreLeavesAgentUnpinned(coreText)).toBe(expected)
  })
})

describe('placeholderAgentFloor', () => {
  const listed = (version: string): string => JSON.stringify([{ name: 'comfy_agent', version }])

  it('floors the agent above the placeholder it found installed', () => {
    expect(placeholderAgentFloor('comfy-agent\n', listed('0.0.0.dev0'))).toEqual({
      coreText: 'comfy-agent\n',
      placeholder: 'comfy-agent==0.0.0.dev0',
      constraints: 'comfy-agent>0.0.0\n',
      agentFloor: 'comfy-agent>0.0.0\n'
    })
  })

  it('holds every other installed package where it is while the agent moves', () => {
    const pipList = JSON.stringify([
      { name: 'comfy-agent', version: '0.0.0.dev0' },
      { name: 'torch', version: '2.9.0+cu130' },
      { name: 'requests', version: '2.32.0' }
    ])

    expect(placeholderAgentFloor('comfy-agent\n', pipList)?.constraints).toBe(
      'torch==2.9.0+cu130\nrequests>=2.32.0\ncomfy-agent>0.0.0\n'
    )
  })

  it('floors an installed pre-release at its own release', () => {
    expect(placeholderAgentFloor('comfy-agent\n', listed('0.1.0rc3'))).toEqual({
      coreText: 'comfy-agent\n',
      placeholder: 'comfy-agent==0.1.0rc3',
      prerelease: true,
      constraints: 'comfy-agent>=0.1.0\n',
      agentFloor: 'comfy-agent>=0.1.0\n'
    })
  })

  it.each([
    ['0.2.0rc3', 'comfy-agent>=0.2.0\n'],
    ['0.1.1.dev4', 'comfy-agent>=0.1.1\n'],
    ['0.3.0b1.dev2', 'comfy-agent>=0.3.0\n'],
    ['1!2.0a1', 'comfy-agent>=1!2.0\n']
  ])('floors the installed pre-release %s at %s', (version, agentFloor) => {
    expect(placeholderAgentFloor('comfy-agent\n', listed(version))?.agentFloor).toBe(agentFloor)
  })

  it.each([
    ['a released agent is installed', 'comfy-agent\n', listed('0.1.0')],
    ['a post-release agent is installed', 'comfy-agent\n', listed('0.1.0.post1')],
    ["core's file pins a pre-release", 'comfy-agent==0.1.0rc3\n', listed('0.1.0rc3')],
    [
      'a 0.0.0 post-release already above the floor is installed',
      'comfy-agent\n',
      listed('0.0.0.1')
    ],
    ['no agent is installed', 'comfy-agent\n', '[]'],
    ["core's file pins the version", 'comfy-agent==0.0.0.dev0\n', listed('0.0.0.dev0')],
    ['the package list is unreadable', 'comfy-agent\n', 'not json']
  ])('sets no floor when %s', (_label, coreText, pipList) => {
    expect(placeholderAgentFloor(coreText, pipList)).toBeNull()
  })
})

describe('reportOverrideDecision', () => {
  it('reports the reverted pins core cannot take back, and null without them', () => {
    const emit = vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
    try {
      const reverted = { decision: 'reverted', reason: 'previously_failed' } as const
      const both = pins({ 'comfy-agent': '0.2.3', 'comfy-cli': '1.22.0' })

      reportOverrideDecision('i', {
        ...reverted,
        pins: both,
        staysInstalled: pins({ 'comfy-agent': '0.2.3' })
      })
      reportOverrideDecision('i', { ...reverted, pins: both })

      expect(
        emit.mock.calls.map(([, props]) => (props as Record<string, unknown>).stays_installed)
      ).toEqual(['comfy-agent==0.2.3', null])
    } finally {
      emit.mockRestore()
    }
  })

  it("carries how the launch's install went, and which kind of index it used", () => {
    const emit = vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
    try {
      reportOverrideDecision(
        'i',
        {
          decision: 'deferred',
          reason: 'not_cached',
          pins: pins({ 'comfy-agent': '0.2.3' }),
          install: {
            outcome: 'timed_out',
            exitCode: 1,
            elapsedMs: 20_004,
            budgetMs: 20_000,
            errorTail: null
          }
        },
        'cn_mirror'
      )
      reportOverrideDecision('i', { decision: 'refused', reason: 'bad_version' })

      expect(emit.mock.calls.map(([, props]) => props)).toEqual([
        expect.objectContaining({
          decision: 'deferred',
          reason: 'not_cached',
          install_outcome: 'timed_out',
          exit_code: 1,
          elapsed_ms: 20_004,
          budget_ms: 20_000,
          error_tail: null,
          index: 'cn_mirror'
        }),
        expect.objectContaining({
          install_outcome: null,
          exit_code: null,
          elapsed_ms: null,
          budget_ms: null,
          index: null
        })
      ])
    } finally {
      emit.mockRestore()
    }
  })

  it('never lets a failing telemetry sink reach the launch', () => {
    vi.spyOn(telemetry, 'emit').mockImplementation(() => {
      throw new Error('sink down')
    })

    expect(() =>
      reportOverrideDecision('i', { decision: 'refused', reason: 'bad_version' })
    ).not.toThrow()
  })

  it('reports an agent-only apply as applied with reason frontend_not_newer, a plain one with none', () => {
    const emit = vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
    emit.mockClear()
    try {
      const agent = pins({ 'comfy-agent': '0.2.3' })
      reportOverrideDecision('i', {
        decision: 'applied',
        pins: agent,
        reason: 'frontend_not_newer'
      })
      reportOverrideDecision('i', { decision: 'applied', pins: agent })

      expect(
        emit.mock.calls.map(([, props]) => {
          const { decision, reason, pins } = props as Record<string, unknown>
          return { decision, reason, pins }
        })
      ).toEqual([
        { decision: 'applied', reason: 'frontend_not_newer', pins: 'comfy-agent==0.2.3' },
        { decision: 'applied', reason: null, pins: 'comfy-agent==0.2.3' }
      ])
    } finally {
      emit.mockRestore()
    }
  })
})

describe('reportAgentCoreFailure', () => {
  const report = {
    outcome: 'exited',
    exitCode: 1,
    elapsedMs: 900,
    budgetMs: 20_000,
    errorTail: 'error: No solution found when resolving dependencies'
  } as const

  it('reports how core file failed, and which kind of index it used', () => {
    const emit = vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
    try {
      reportAgentCoreFailure('i', report, 'custom')

      expect(
        emit.mock.calls.filter(([event]) => event === 'comfy.platform.agent_requirements_core')
      ).toEqual([
        [
          'comfy.platform.agent_requirements_core',
          {
            installation_id: 'i',
            install_outcome: 'exited',
            exit_code: 1,
            elapsed_ms: 900,
            budget_ms: 20_000,
            error_tail: 'error: No solution found when resolving dependencies',
            index: 'custom'
          }
        ]
      ])
    } finally {
      emit.mockRestore()
    }
  })

  it('never lets a failing telemetry sink reach the launch', () => {
    const emit = vi.spyOn(telemetry, 'emit').mockImplementation(() => {
      throw new Error('sink down')
    })
    try {
      expect(() => reportAgentCoreFailure('i', report, 'pypi')).not.toThrow()
    } finally {
      emit.mockRestore()
    }
  })
})

describe('the frontend package', () => {
  const AGENT = 'comfy-agent==0.2.0\ncomfy-cli==1.21.0\n'
  const MAIN = 'torch\ncomfyui-frontend-package==1.55.18\ncomfyui-workflow-templates==0.1.2\n'

  it('takes an exact version, and never a URL list', () => {
    expect(parseAgentRequirementsOverride({ 'comfyui-frontend-package': '1.55.19' })).toEqual({
      kind: 'pins',
      pins: pins({ 'comfyui-frontend-package': '1.55.19' })
    })
    expect(
      parseAgentRequirementsOverride({
        comfyui_frontend_package: ['https://github.com/Comfy-Org/x/releases/download/v1/f.whl']
      })
    ).toEqual({ kind: 'refused', reason: 'bad_version' })
  })

  it("is pinned from ComfyUI's requirements.txt and added to the agent's file", () => {
    expect(
      effectiveAgentRequirements(AGENT, pins({ 'comfyui-frontend-package': '1.55.19' }), MAIN)
    ).toEqual({
      kind: 'text',
      text: 'comfy-agent==0.2.0\ncomfy-cli==1.21.0\ncomfyui-frontend-package==1.55.19\n'
    })
  })

  it('goes in beside an agent pin', () => {
    const both = pins({ 'comfy-agent': '0.2.3', 'comfyui-frontend-package': '1.55.19' })
    expect(effectiveAgentRequirements(AGENT, both, MAIN)).toEqual({
      kind: 'text',
      text: 'comfy-agent==0.2.3\ncomfy-cli==1.21.0\ncomfyui-frontend-package==1.55.19\n'
    })
  })

  it("must be newer than ComfyUI's pin, so it retires once ComfyUI catches up", () => {
    for (const version of ['1.55.18', '1.55.17'])
      expect(
        effectiveAgentRequirements(AGENT, pins({ 'comfyui-frontend-package': version }), MAIN)
      ).toEqual({ kind: 'refused', reason: 'not_newer' })
  })

  it("is refused when ComfyUI's requirements.txt doesn't name it", () => {
    const frontend = pins({ 'comfyui-frontend-package': '1.55.19' })
    expect(effectiveAgentRequirements(AGENT, frontend)).toEqual({
      kind: 'refused',
      reason: 'not_in_core_file'
    })
    expect(effectiveAgentRequirements(AGENT, frontend, 'torch\n')).toEqual({
      kind: 'refused',
      reason: 'not_in_core_file'
    })
  })

  it("leaves the agent's file alone when only the agent is pinned", () => {
    expect(effectiveAgentRequirements(AGENT, pins({ 'comfy-agent': '0.2.3' }), MAIN)).toEqual({
      kind: 'text',
      text: 'comfy-agent==0.2.3\ncomfy-cli==1.21.0\n'
    })
  })

  it('cannot move below where it is unless this override pins it', () => {
    const list = JSON.stringify([
      { name: 'comfyui-frontend-package', version: '1.55.18' },
      { name: 'requests', version: '2.32.0' }
    ])
    expect(installedConstraints(list)).toBe('comfyui-frontend-package>=1.55.18\nrequests>=2.32.0\n')
    expect(installedConstraints(list, pins({ 'comfyui-frontend-package': '1.55.19' }))).toBe(
      'requests>=2.32.0\n'
    )
  })

  it("reads ComfyUI's exact pin, or none", () => {
    expect(coreFrontendVersion(MAIN)).toBe('1.55.18')
    expect(coreFrontendVersion('comfyui_frontend_package == 1.2.3  # pinned\n')).toBe('1.2.3')
    expect(coreFrontendVersion('comfyui-frontend-package>=1.0\n')).toBeNull()
    expect(coreFrontendVersion('comfyui-frontend-package\n')).toBeNull()
    expect(coreFrontendVersion('torch\n')).toBeNull()
  })

  it('reads back the recorded version, or none', () => {
    const record = (frontendVersionOverride: unknown): InstallationRecord =>
      ({ frontendVersionOverride }) as unknown as InstallationRecord
    expect(readFrontendPin(record({ version: '1.55.19' }))).toBe('1.55.19')
    for (const bad of [undefined, null, 'x', { version: 3 }])
      expect(readFrontendPin(record(bad))).toBeNull()
  })
})

describe("resolveOverride: a frontend pin no newer than ComfyUI's", () => {
  const AGENT = 'comfy-agent==0.2.0\ncomfy-cli==1.21.0\n'
  const MAIN = 'torch\ncomfyui-frontend-package==1.55.18\n'
  const AGENT_ONLY = 'comfy-agent==0.2.3\ncomfy-cli==1.21.0\n'

  it.each(['1.55.18', '1.55.17'])(
    'drops a frontend pin at %s and applies the agent pin beside it',
    (frontend) => {
      const both = pins({ 'comfy-agent': '0.2.3', 'comfyui-frontend-package': frontend })
      expect(resolveOverride(AGENT, both, MAIN)).toEqual({
        kind: 'text',
        text: AGENT_ONLY,
        pins: pins({ 'comfy-agent': '0.2.3' })
      })
    }
  )

  it('applies a newer frontend pin with the agent pin, as before', () => {
    const both = pins({ 'comfy-agent': '0.2.3', 'comfyui-frontend-package': '1.55.19' })
    expect(resolveOverride(AGENT, both, MAIN)).toEqual({
      kind: 'text',
      text: `${AGENT_ONLY}comfyui-frontend-package==1.55.19\n`,
      pins: both
    })
  })

  it('refuses a frontend-only pin that is not newer, leaving nothing to apply', () => {
    for (const frontend of ['1.55.18', '1.55.17'])
      expect(
        resolveOverride(AGENT, pins({ 'comfyui-frontend-package': frontend }), MAIN),
        frontend
      ).toEqual({ kind: 'refused', reason: 'not_newer' })
  })

  it('refuses the whole override when the agent pin is not newer, whatever the frontend', () => {
    for (const frontend of ['1.55.17', '1.55.19'])
      expect(
        resolveOverride(
          AGENT,
          pins({ 'comfy-agent': '0.2.0', 'comfyui-frontend-package': frontend }),
          MAIN
        ),
        frontend
      ).toEqual({ kind: 'refused', reason: 'not_newer' })
  })

  it("keeps every other refusal when the frontend isn't newer either", () => {
    const old = { 'comfyui-frontend-package': '1.55.17' }
    expect(
      resolveOverride(
        AGENT,
        pins({ 'comfy-agent': '0.2.3', ...old }),
        'comfyui-frontend-package>=1.55\n'
      ),
      "a frontend line ComfyUI doesn't pin exactly is refused, not dropped"
    ).toEqual({ kind: 'refused', reason: 'unsupported_line' })
    expect(
      resolveOverride('comfy-agent>=0.2\n', pins({ 'comfy-agent': '0.2.3', ...old }), MAIN)
    ).toEqual({ kind: 'refused', reason: 'unsupported_line' })
    expect(
      resolveOverride('comfy-agent==0.2.0\n', pins({ 'comfy-cli': '1.22.0', ...old }), MAIN),
      'comfy-cli is not in the file, so the agent pins cannot apply alone either'
    ).toEqual({ kind: 'refused', reason: 'not_newer' })
  })

  it("still refuses a frontend pin ComfyUI's requirements.txt doesn't name", () => {
    expect(
      resolveOverride(
        AGENT,
        pins({ 'comfy-agent': '0.2.3', 'comfyui-frontend-package': '1.55.17' }),
        'torch\n'
      )
    ).toEqual({ kind: 'refused', reason: 'not_in_core_file' })
  })

  it("applies the campaign's go-nonfree agent and Go carrier over ComfyUI v0.46.0's frontend", () => {
    const campaign = parseAgentRequirementsOverride({
      'comfy-agent[go-nonfree]': '0.1.1',
      'comfy-agent-go': '0.1.1',
      'comfyui-frontend-package': '1.59.2'
    })
    if (campaign.kind !== 'pins') throw new Error('the campaign payload must parse')
    const result = resolveOverride(
      'comfy-agent\n',
      campaign.pins,
      'comfyui-frontend-package==1.59.6\n'
    )
    expect(result).toMatchObject({
      kind: 'text',
      text: 'comfy-agent[go-nonfree]==0.1.1\ncomfy-agent-go==0.1.1\n'
    })
    expect(result.kind === 'text' && overrideSignature(result.pins)).toBe(
      'comfy-agent-go==0.1.1,comfy-agent[go-nonfree]==0.1.1'
    )
  })
})

describe('the agent package name and extras', () => {
  it("decorates the first comfy-agent* line, keeping core's name", () => {
    const core = 'comfy-agent-oss==0.2.0\ncomfy-agent-sdk==1.0\ncomfy-cli==1.21.0\n'
    expect(effectiveAgentRequirements(core, pins({ 'comfy-agent': '0.2.3' }))).toEqual({
      kind: 'text',
      text: 'comfy-agent-oss==0.2.3\ncomfy-agent-sdk==1.0\ncomfy-cli==1.21.0\n'
    })
    expect(
      effectiveAgentRequirements('Comfy_Agent_Python\n', pins({ 'comfy-agent': '1!2.0' }))
    ).toEqual({ kind: 'text', text: 'Comfy_Agent_Python==1!2.0\n' })
  })

  it('still refuses the same agent package named twice', () => {
    expect(
      effectiveAgentRequirements(
        'comfy-agent-oss==0.1\ncomfy-agent-oss==0.2\n',
        pins({ 'comfy-agent': '0.3' })
      )
    ).toEqual({ kind: 'refused', reason: 'unsupported_line' })
  })

  it('does not claim a package whose name only runs on from comfy-agent', () => {
    expect(
      effectiveAgentRequirements(
        'comfy-agentx==1.0\ncomfy-agent-oss==0.2.0\n',
        pins({ 'comfy-agent': '0.2.3' })
      )
    ).toEqual({ kind: 'text', text: 'comfy-agentx==1.0\ncomfy-agent-oss==0.2.3\n' })
    expect(
      effectiveAgentRequirements('comfy-agentx==1.0\n', pins({ 'comfy-agent': '0.2.3' }))
    ).toEqual({ kind: 'refused', reason: 'not_in_core_file' })
    const list = JSON.stringify([
      { name: 'comfy-agentx', version: '1.0' },
      { name: 'comfy-agent-oss', version: '0.2.0' }
    ])
    expect(
      installedConstraints(list, pins({ 'comfy-agent': '0.2.3' }), 'comfy-agent-oss==0.2.0\n'),
      'comfy-agentx is held; the agent is not'
    ).toBe('comfy-agentx>=1.0\n')
  })

  it('refuses a version or extras with a trailing newline, without relying on a trim', () => {
    for (const raw of [{ 'comfy-agent': '1.0\n' }, { 'comfy-agent[go\n]': '1.0' }])
      expect(parseAgentRequirementsOverride(raw).kind, JSON.stringify(raw)).toBe('refused')
  })

  it('cannot name the package: only the comfy-agent key selects the agent line', () => {
    for (const key of ['comfy-agent-oss', 'comfy-agentx', 'comfy-agent-oss[go]'])
      expect(parseAgentRequirementsOverride({ [key]: '1.0' }), key).toEqual({
        kind: 'refused',
        reason: 'unknown_package'
      })
  })

  it('keeps comfy-cli and nodejs-wheel-binaries to their exact names', () => {
    expect(
      effectiveAgentRequirements('comfy-cli-extra==1.0\n', pins({ 'comfy-cli': '1.22.0' }))
    ).toEqual({ kind: 'refused', reason: 'not_in_core_file' })
    expect(
      effectiveAgentRequirements(
        'nodejs-wheel-binaries-x==1.0\n',
        pins({ 'nodejs-wheel-binaries': '24.0.0' })
      )
    ).toEqual({ kind: 'refused', reason: 'not_in_core_file' })
  })

  it('lets a renamed agent package move, flooring everything else', () => {
    const list = JSON.stringify([
      { name: 'comfy-agent-oss', version: '0.2.0' },
      { name: 'requests', version: '2.32.0' }
    ])
    expect(installedConstraints(list, pins({ 'comfy-cli': '1.22.0' }), 'comfy-agent-oss\n')).toBe(
      'requests>=2.32.0\n'
    )
  })

  it("frees only the comfy-agent* package core's file lists, not every installed one", () => {
    const list = JSON.stringify([
      { name: 'comfy-agent-oss', version: '0.2.0' },
      { name: 'comfy-agent-sdk', version: '1.0' }
    ])
    const core = 'comfy-agent-oss==0.2.0\ncomfy-agent-sdk==1.0\n'
    expect(installedConstraints(list, pins({ 'comfy-agent': '0.2.3' }), core)).toBe(
      'comfy-agent-sdk>=1.0\n'
    )
    expect(installedConstraints(list), 'no agent file, no comfy-agent* freed').toBe(
      'comfy-agent-oss>=0.2.0\ncomfy-agent-sdk>=1.0\n'
    )
  })

  it("frees the agent's comfy-agent-go, so an agent upgrade can move it", () => {
    const list = JSON.stringify([
      { name: 'comfy-agent', version: '0.1.0rc2' },
      { name: 'comfy_agent_go', version: '0.1.0rc2' },
      { name: 'comfy-agent-sdk', version: '1.0' },
      { name: 'comfy-agent-gox', version: '1.0' },
      { name: 'requests', version: '2.32.0' }
    ])
    const held = 'comfy-agent-sdk>=1.0\ncomfy-agent-gox>=1.0\nrequests>=2.32.0\n'
    const parsed = parseAgentRequirementsOverride({ 'comfy-agent[go-nonfree]': '0.1.0rc3' })
    if (parsed.kind !== 'pins') throw new Error(parsed.kind)
    expect(installedConstraints(list, parsed.pins, 'comfy-agent==0.0.0.dev0\n')).toBe(held)
    expect(installedConstraints(list, new Map(), 'comfy-agent==0.0.0.dev0\n'), 'unpinned').toBe(
      held
    )
  })

  it('refuses an over-long extra name, or too many extras', () => {
    expect(parseAgentRequirementsOverride({ [`comfy-agent[${'a'.repeat(64)}]`]: '1.0' }).kind).toBe(
      'pins'
    )
    const nine = Array.from({ length: 9 }, (_, i) => `e${i}`).join(',')
    for (const key of [`comfy-agent[${'a'.repeat(65)}]`, `comfy-agent[${nine}]`])
      expect(parseAgentRequirementsOverride({ [key]: '1.0' }), key).toEqual({
        kind: 'refused',
        reason: 'bad_extra'
      })
  })

  it('reads extras from the key, canonicalised and sorted, beside an epoch', () => {
    expect(
      parseAgentRequirementsOverride({
        'comfy-agent[go]': '1!2.0',
        'Comfy_CLI[NonFree, b]': '1.22.0'
      })
    ).toEqual({
      kind: 'pins',
      pins: new Map([
        ['comfy-agent', { version: '1!2.0', extras: ['go'] }],
        ['comfy-cli', { version: '1.22.0', extras: ['b', 'nonfree'] }]
      ])
    })
  })

  it("installs the extras with the version, under core's name", () => {
    const parsed = parseAgentRequirementsOverride({
      'comfy-agent[go]': '1!2.0',
      'comfy-cli[nonfree]': '1.22.0'
    })
    if (parsed.kind !== 'pins') throw new Error('expected pins')
    expect(
      effectiveAgentRequirements('comfy-agent-oss==0.2.0\ncomfy-cli==1.21.0\n', parsed.pins)
    ).toEqual({
      kind: 'text',
      text: 'comfy-agent-oss[go]==1!2.0\ncomfy-cli[nonfree]==1.22.0\n'
    })
    expect(overrideSignature(parsed.pins)).toBe('comfy-agent[go]==1!2.0,comfy-cli[nonfree]==1.22.0')
  })

  it('refuses extras that are not PEP 508 extra names', () => {
    for (const key of [
      'comfy-agent[]',
      'comfy-agent[go;x]',
      'comfy-agent[-go]',
      'comfy-agent[go-]',
      'comfy-agent[go,]',
      'comfy-agent[g o]',
      'comfy-agent[go==1]',
      'comfy-agent[go@https://x]',
      'comfy-agent[$X]'
    ])
      expect(parseAgentRequirementsOverride({ [key]: '1.0' }), key).toEqual({
        kind: 'refused',
        reason: 'bad_extra'
      })
    for (const key of ['comfy-agent[go]]', 'comfy-agent [go]', 'comfy-agent[go'])
      expect(parseAgentRequirementsOverride({ [key]: '1.0' }), key).toEqual({
        kind: 'refused',
        reason: 'unknown_package'
      })
  })

  it('still refuses a bad version when the extras are fine', () => {
    expect(parseAgentRequirementsOverride({ 'comfy-agent[go]': '>=1.0' })).toEqual({
      kind: 'refused',
      reason: 'bad_version'
    })
  })
})

describe('a comfy-agent-go pin', () => {
  const CORE = 'comfy-agent==0.1.0rc3\ncomfy-cli==1.23.0\n'

  it('is accepted on its own key, not taken for the agent', () => {
    expect(parseAgentRequirementsOverride({ comfy_agent_go: '0.1.0rc4' })).toEqual({
      kind: 'pins',
      pins: new Map([['comfy-agent-go', '0.1.0rc4']])
    })
  })

  it("goes in as a line of its own, leaving core's agent line out", () => {
    expect(effectiveAgentRequirements(CORE, pins({ 'comfy-agent-go': '0.1.0rc4' }))).toEqual({
      kind: 'text',
      text: 'comfy-cli==1.23.0\ncomfy-agent-go==0.1.0rc4\n'
    })
  })

  it("alone, never takes the agent to core's line, a placeholder or a renamed package", () => {
    const go = pins({ 'comfy-agent-go': '0.1.0rc3' })
    expect(effectiveAgentRequirements('comfy-agent==0.0.0.dev0\n', go)).toEqual({
      kind: 'text',
      text: 'comfy-agent-go==0.1.0rc3\n'
    })
    expect(effectiveAgentRequirements('comfy-agent-oss==0.2.0\ncomfy-cli==1.23.0\n', go)).toEqual({
      kind: 'text',
      text: 'comfy-cli==1.23.0\ncomfy-agent-go==0.1.0rc3\n'
    })
  })

  it("sits beside an agent pin, which still decorates core's agent line", () => {
    const both = pins({ 'comfy-agent': '0.1.0rc4', 'comfy-agent-go': '0.1.0rc4' })
    expect(effectiveAgentRequirements(CORE, both)).toEqual({
      kind: 'text',
      text: 'comfy-agent==0.1.0rc4\ncomfy-cli==1.23.0\ncomfy-agent-go==0.1.0rc4\n'
    })
  })

  it("never takes a comfy-agent-go line in core's file for the agent's", () => {
    const listed = 'comfy-agent-go==0.1.0rc3\ncomfy-agent==0.1.0rc3\n'
    expect(effectiveAgentRequirements(listed, pins({ 'comfy-agent': '0.1.0rc4' }))).toEqual({
      kind: 'text',
      text: 'comfy-agent-go==0.1.0rc3\ncomfy-agent==0.1.0rc4\n'
    })
    expect(
      effectiveAgentRequirements(listed, pins({ 'comfy-agent-go': '0.1.0rc4' })),
      'a core file naming the carrier is not supported yet, and refuses rather than doubling it'
    ).toEqual({ kind: 'refused', reason: 'unsupported_line' })
  })

  it('frees a renamed agent package listed after comfy-agent-go', () => {
    const list = JSON.stringify([
      { name: 'comfy-agent-oss', version: '0.2.0' },
      { name: 'requests', version: '2.32.0' }
    ])
    const core = 'comfy-agent-go==0.1.0\ncomfy-agent-oss==0.2.0\n'
    expect(installedConstraints(list, new Map(), core)).toBe('requests>=2.32.0\n')
  })

  it('still floors every unrelated installed package', () => {
    const list = JSON.stringify([
      { name: 'comfy-agent', version: '0.1.0rc3' },
      { name: 'comfy-agent-go', version: '0.1.0rc3' },
      { name: 'comfyui-frontend-package', version: '1.55.18' },
      { name: 'requests', version: '2.32.0' }
    ])
    expect(installedConstraints(list, pins({ 'comfy-agent-go': '0.1.0rc4' }), CORE)).toBe(
      'comfyui-frontend-package>=1.55.18\nrequests>=2.32.0\n'
    )
  })

  it("is one core's file can't take back, unlike a frontend pin", () => {
    const both = pins({ 'comfy-agent-go': '0.1.0rc4', 'comfyui-frontend-package': '1.55.19' })
    expect(pinsOverBareLines(CORE, both)).toEqual(new Map([['comfy-agent-go', '0.1.0rc4']]))
  })

  describe('older than the agent', () => {
    const installed = (version: string): string =>
      JSON.stringify([{ name: 'comfy_agent', version }])
    const go = (version: string): OverridePins => pins({ 'comfy-agent-go': version })

    it("is flagged against the installed agent, which it holds, not core's version", () => {
      expect(agentGoBehindAgent(go('0.1.0rc4'), CORE, installed('0.1.0rc5'))).toEqual({
        name: 'comfy-agent',
        go: '0.1.0rc4',
        agent: '0.1.0rc5'
      })
      expect(agentGoBehindAgent(go('0.1.0rc2'), CORE, installed('0.1.0rc1'))).toBeNull()
    })

    it('is flagged against the agent pin, over core and what is installed', () => {
      const both = pins({ 'comfy-agent': '0.1.0rc5', 'comfy-agent-go': '0.1.0rc4' })
      expect(agentGoBehindAgent(both, CORE, installed('0.1.0rc3'))).toEqual({
        name: 'comfy-agent',
        go: '0.1.0rc4',
        agent: '0.1.0rc5'
      })
    })

    it('names a renamed agent package', () => {
      const oss = JSON.stringify([{ name: 'comfy-agent-oss', version: '0.2.0' }])
      expect(agentGoBehindAgent(go('0.1.0'), 'comfy-agent-oss\n', oss)).toEqual({
        name: 'comfy-agent-oss',
        go: '0.1.0',
        agent: '0.2.0'
      })
    })

    it('is not flagged at or above the agent, or with no agent to compare', () => {
      for (const version of ['0.1.0rc3', '0.1.0'])
        expect(agentGoBehindAgent(go(version), CORE, installed('0.1.0rc3')), version).toBeNull()
      expect(agentGoBehindAgent(go('0.1.0rc2'), 'comfy-agent\n', '[]')).toBeNull()
      expect(
        agentGoBehindAgent(go('0.1.0rc2'), 'comfy-agent\n', installed('0.1.0rc3+local'))
      ).toBeNull()
      expect(
        agentGoBehindAgent(pins({ 'comfy-agent': '0.1.0rc3' }), CORE, installed('0.1.0rc3'))
      ).toBeNull()
    })
  })
})

describe('indexKind', () => {
  it('names the kind of index, never its URL', () => {
    expect(indexKind({})).toBe('pypi')
    expect(indexKind({ useChineseMirrors: true })).toBe('cn_mirror')
    expect(
      indexKind({ pypiMirror: 'https://mirror.example/simple/', useChineseMirrors: true })
    ).toBe('custom')
    expect(indexKind({ pypiMirror: '  ' }), 'a blank mirror setting is no mirror').toBe('pypi')
  })
})

describe('reportCacheRescued', () => {
  it('reports which install the cache retry saved', () => {
    const emit = vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
    try {
      reportCacheRescued('i', 'core', 'cn_mirror')

      expect(emit.mock.calls).toEqual([
        [
          'comfy.platform.agent_requirements_cache_rescued',
          { installation_id: 'i', step: 'core', index: 'cn_mirror' }
        ]
      ])
    } finally {
      emit.mockRestore()
    }
  })
})

describe('reportOverrideDecision: a kept agent', () => {
  it('reports one event per decision, the kept agent on the original one', () => {
    const emit = vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
    try {
      reportOverrideDecision('i', {
        decision: 'reverted',
        reason: 'install_failed',
        pins: pins({ 'comfy-agent': '0.2.3' }),
        install: {
          outcome: 'exited',
          exitCode: 2,
          elapsedMs: 900,
          budgetMs: 20_000,
          errorTail: 'x'
        },
        kept: 'comfy-agent==0.1.0rc5'
      })
      reportOverrideDecision('i', {
        decision: 'kept_installed',
        reason: 'no_answer',
        kept: 'comfy-agent==0.1.0rc5'
      })
      reportOverrideDecision('i', { decision: 'refused', reason: 'bad_version' })

      expect(
        emit.mock.calls.map(([, props]) => {
          const { decision, reason, pins, kept_agent } = props as Record<string, unknown>
          return { decision, reason, pins, kept_agent }
        })
      ).toEqual([
        {
          decision: 'reverted',
          reason: 'install_failed',
          pins: 'comfy-agent==0.2.3',
          kept_agent: 'comfy-agent==0.1.0rc5'
        },
        {
          decision: 'kept_installed',
          reason: 'no_answer',
          pins: null,
          kept_agent: 'comfy-agent==0.1.0rc5'
        },
        { decision: 'refused', reason: 'bad_version', pins: null, kept_agent: null }
      ])
      expect(
        emit.mock.calls.map(([, props]) => (props as Record<string, unknown>).exit_code)
      ).toEqual([2, null, null])
      expect(new Set(emit.mock.calls.map(([name]) => name))).toEqual(
        new Set(['comfy.platform.agent_requirements_override'])
      )
    } finally {
      emit.mockRestore()
    }
  })
})

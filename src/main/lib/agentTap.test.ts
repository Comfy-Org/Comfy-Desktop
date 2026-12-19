import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

vi.mock('electron', () => ({
  app: {
    getPath: () => path.join(os.tmpdir(), 'launcher-test'),
    isPackaged: true,
    on: () => {}
  },
  BrowserWindow: { getAllWindows: () => [] }
}))

const sdkCaptures = vi.hoisted(() => [] as Array<{ event: string }>)

vi.mock('posthog-node', () => ({
  PostHog: class {
    on(): () => void {
      return () => {}
    }
    capture(call: { event: string }): void {
      sdkCaptures.push(call)
    }
    identify(): void {}
    flush(): Promise<void> {
      return Promise.resolve()
    }
    shutdown(): Promise<void> {
      return Promise.resolve()
    }
  }
}))

const {
  createAgentTap,
  parseAgentEventLine,
  AGENT_EVENT_LINE,
  ALLOWED_EVENTS,
  ALLOWED_FIELD_NAMES,
  REASONS,
  STARTUP_STEPS,
  STARTUP_OPERATIONS,
  STARTUP_FILES,
  PRODUCT_EVENTS,
  PRODUCT_FIELDS,
  AUTHORING_EVENTS,
  AUTHORING_PRODUCER_SCHEMA,
  _resetProductEventBudgetForTest
} = await import('./agentTap')
const telemetry = await import('./telemetry')

const AGENT_EVENTS = [
  'flag_enabled',
  'package_missing',
  'install_hint',
  'agent_starting',
  'agent_waiting',
  'agent_started',
  'node_found',
  'node_fetch_started',
  'node_fetched',
  'node_fetch_failed',
  'health_check_failed',
  'agent_exited',
  'agent_error',
  'startup_step',
  'startup_stalled',
  'startup_failed',
  'document_host_degraded',
  'agent_orphans_stopped'
]

describe('agentTap', () => {
  let captured: Array<{ event: string; ctx: Record<string, unknown> }>

  const baseOpts = {
    installationId: 'inst-1',
    variant: 'desktop',
    release: '1.0.47-rc.1',
    coreBetaFlags: ['--enable-agent']
  }

  beforeEach(() => {
    captured = []
    vi.spyOn(telemetry, 'emit').mockImplementation((event, ctx) => {
      captured.push({ event, ctx: ctx as Record<string, unknown> })
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function ingestLine(line: string): void {
    createAgentTap(baseOpts).ingest(`${line}\n`, 'stdout')
  }

  describe('vocabulary', () => {
    it('exposes exactly the agent event allowlist', () => {
      expect([...ALLOWED_EVENTS].sort()).toEqual([...AGENT_EVENTS].sort())
    })

    it('names no field that telemetry sets on every event itself', () => {
      for (const name of ALLOWED_FIELD_NAMES) {
        expect(
          telemetry.DEFAULT_EVENT_PROPERTY_NAMES.has(name),
          `${name} would override telemetry's own default`
        ).toBe(false)
      }
    })

    it('names no field the tap attaches to every event itself', () => {
      const tap = createAgentTap(baseOpts)
      tap.ingest('[agent-event] agent_started\n', 'stdout')
      expect(captured).toHaveLength(1)
      for (const key of Object.keys(captured[0]?.ctx ?? {})) {
        expect(ALLOWED_FIELD_NAMES.has(key), `${key} would let a line spoof the base context`).toBe(
          false
        )
      }
    })

    it('exposes exactly the agent field allowlist', () => {
      expect([...ALLOWED_FIELD_NAMES].sort()).toEqual(
        [
          'agent_version',
          'code',
          'duration_ms',
          'node_version',
          'reason',
          'step',
          'outcome',
          'attempt',
          'count',
          'uptime_ms',
          'startup_ms',
          'ready',
          'crash',
          'missing',
          'python_arch',
          'python_version',
          'crdt',
          'cli',
          'comfyui',
          'comfyui_found_by',
          'comfyui_match',
          'shell',
          'sandbox',
          'assets',
          'op',
          'file',
          'win_error'
        ].sort()
      )
    })

    it('matches the event and logfmt tail as separate parts', () => {
      const m = '[agent-event] agent_started duration_ms=12'.match(AGENT_EVENT_LINE)
      expect(m?.[1]).toBe('agent_started')
      expect(m?.[2]).toBe(' duration_ms=12')
    })
  })

  describe('accepted lines', () => {
    it('emits one namespaced event merging the trusted base context', () => {
      ingestLine('[agent-event] agent_started agent_version=0.4.2 duration_ms=812')
      expect(captured).toEqual([
        {
          event: 'comfy.platform.comfyui.agent.agent_started',
          ctx: {
            duration_ms: 812,
            agent_version: '0.4.2',
            installation_id: 'inst-1',
            variant: 'desktop',
            release: '1.0.47-rc.1',
            core_beta_flags: ['--enable-agent']
          }
        }
      ])
    })

    it('forwards agent_waiting with its elapsed duration', () => {
      ingestLine('[agent-event] agent_waiting duration_ms=60000')
      expect(captured).toEqual([
        {
          event: 'comfy.platform.comfyui.agent.agent_waiting',
          ctx: expect.objectContaining({ duration_ms: 60000, installation_id: 'inst-1' })
        }
      ])
    })

    it('coerces integer fields to numbers, including a negative exit code', () => {
      ingestLine('[agent-event] agent_exited code=-1073741819 duration_ms=0')
      expect(captured[0]?.ctx).toMatchObject({ code: -1073741819, duration_ms: 0 })
    })

    it.each([
      '0.4.2',
      'v22.11.0',
      '1.2.0-rc.1',
      '1.2.3+build.7',
      '1.2.0-rc.1+build.5',
      '22.11',
      '1.2.3rc1',
      'v23.0.0-nightly20240814a4b1ad2b68',
      `1.0.0-${'a'.repeat(40)}`
    ])('accepts the version string %s', (version) => {
      ingestLine(`[agent-event] node_found node_version=${version}`)
      expect(captured[0]?.ctx['node_version']).toBe(version)
    })

    it('exposes exactly the agent reason set', () => {
      expect([...REASONS].sort()).toEqual(
        [
          'timeout',
          'not_found',
          'not_executable',
          'unsupported_platform',
          'spawn_failed',
          'crashed',
          'signal',
          'connection_refused',
          'http_error',
          'network_error',
          'checksum_mismatch',
          'permission_denied',
          'disabled',
          'unknown',
          'data_dir_locked',
          'address_in_use',
          'not_set_up',
          'config_invalid',
          'outdated',
          'unreadable_link'
        ].sort()
      )
    })

    it.each([...REASONS])('accepts the reason %s', (reason) => {
      ingestLine(`[agent-event] agent_error reason=${reason}`)
      expect(captured[0]?.ctx['reason']).toBe(reason)
    })

    it.each([
      ['a reason outside the closed set', 'model_said_hi'],
      ['a path-bearing reason', '/home/user/x'],
      ['a quoted reason', '"timeout"'],
      ['a boolean reason', 'true'],
      ['an integer reason', '137']
    ])('forwards %s as unknown, keeping the line and never the raw value', (_label, raw) => {
      ingestLine(`[agent-event] node_fetch_failed duration_ms=10 reason=${raw}`)
      expect(captured).toHaveLength(1)
      expect(captured[0]?.ctx).toMatchObject({ reason: 'unknown', duration_ms: 10 })
      expect(JSON.stringify(captured[0]?.ctx)).not.toContain(raw.replace(/"/g, ''))
    })

    it('accepts an event carrying no fields at all', () => {
      ingestLine('[agent-event] flag_enabled')
      expect(captured.map((c) => c.event)).toEqual(['comfy.platform.comfyui.agent.flag_enabled'])
    })

    it('strips the bundled build\u2019s [INFO] prefix and ANSI colour', () => {
      ingestLine('\u001b[32m[INFO] [agent-event] node_fetched duration_ms=40\u001b[0m')
      expect(captured.map((c) => c.event)).toEqual(['comfy.platform.comfyui.agent.node_fetched'])
    })

    it('forwards a record logged while a tqdm bar is mid-line on stderr', () => {
      const tap = createAgentTap(baseOpts)
      tap.ingest('\r 50%|#####| 3/6 [00:01<00:01,  2.95it/s]', 'stderr')
      tap.ingest('[INFO] [agent-event] agent_started duration_ms=5\n', 'stderr')
      expect(
        captured.map((c) => [c.event, c.ctx['duration_ms']]),
        'a progress bar must not hide the record behind it'
      ).toEqual([['comfy.platform.comfyui.agent.agent_started', 5]])
    })

    it('forwards the complete record after a cut-off one on the same line', () => {
      ingestLine('[agent-event] agent_exi[INFO] [agent-event] agent_started duration_ms=5')
      expect(
        captured.map((c) => c.event),
        'only the last tag starts a whole record'
      ).toEqual(['comfy.platform.comfyui.agent.agent_started'])
    })

    it('loses a record behind a progress bar that has redrawn past the 16 KiB line buffer', () => {
      const tap = createAgentTap(baseOpts)
      const redraw = '\r 50%|#####| 3/6 [00:01<00:01,  2.95it/s]'
      tap.ingest(redraw.repeat(Math.ceil(16_384 / redraw.length) + 1), 'stderr')
      tap.ingest('[INFO] [agent-event] agent_started duration_ms=5\n', 'stderr')
      tap.ingest('[agent-event] agent_exited code=0\n', 'stderr')
      expect(
        captured.map((c) => c.event),
        'accepted limitation: an overflowing line is discarded through its newline'
      ).toEqual(['comfy.platform.comfyui.agent.agent_exited'])
    })

    it('forwards a record redrawn after a carriage return', () => {
      ingestLine('tqdm 50%|#####|\r[agent-event] agent_exited code=108')
      expect(captured.map((c) => c.ctx['code'])).toEqual([108])
    })

    it("never forwards a record inside the agent's relayed output", () => {
      ingestLine('[INFO] [comfy-agent] {"msg":"x"} [agent-event] agent_started duration_ms=5')
      ingestLine('[comfy-agent] [INFO] [agent-event] agent_exited code=1')
      expect(captured, "core's relay prefix must keep the agent from forging a record").toEqual([])
    })

    it('ignores whitespace around the record', () => {
      ingestLine('  [agent-event] node_fetched duration_ms=40  ')
      expect(captured.map((c) => c.ctx['duration_ms'])).toEqual([40])
    })

    it('defaults the optional base context fields', () => {
      createAgentTap({ installationId: 'inst-2' }).ingest(
        '[agent-event] agent_starting\n',
        'stdout'
      )
      expect(captured[0]?.ctx).toEqual({
        installation_id: 'inst-2',
        variant: null,
        release: null,
        core_beta_flags: []
      })
    })
  })

  describe('rejected lines', () => {
    it('drops an event outside the allowlist and reports only a bare count', () => {
      const tap = createAgentTap(baseOpts)
      tap.ingest('[agent-event] prompt_submitted\n', 'stdout')
      tap.ingest('[agent-event] agent_secret_leak code=1\n', 'stdout')
      expect(captured.map((c) => c.event)).toEqual([
        'comfy.platform.comfyui.agent.unknown_events_dropped',
        'comfy.platform.comfyui.agent.unknown_events_dropped'
      ])
      expect(captured[0]?.ctx).toEqual({
        count: 1,
        installation_id: 'inst-1',
        variant: 'desktop',
        release: '1.0.47-rc.1',
        core_beta_flags: ['--enable-agent']
      })
      expect(JSON.stringify(captured)).not.toContain('prompt_submitted')
    })

    it('cannot have its dropped-event counter forged by a crafted line', () => {
      ingestLine('[agent-event] unknown_events_dropped count=999')
      expect(
        captured.map((c) => c.ctx['count']),
        'a line naming the report is itself an unknown event'
      ).toEqual([1])
    })

    it('ignores assets lines and untagged agent output', () => {
      const tap = createAgentTap(baseOpts)
      tap.ingest('[assets-event] assets.enabled hashing_enabled=true\n', 'stdout')
      tap.ingest('agent: loaded /home/user/models/secret.safetensors\n', 'stdout')
      tap.ingest('[comfy-agent] [agent-event] agent_started\n', 'stdout')
      expect(captured).toEqual([])
    })

    it('drops an unknown field but keeps the event and its known fields', () => {
      ingestLine('[agent-event] agent_exited code=0 prompt=hello')
      expect(captured).toHaveLength(1)
      expect(captured[0]?.ctx).not.toHaveProperty('prompt')
      expect(captured[0]?.ctx['code']).toBe(0)
    })

    it('treats a bare version field as unknown and omits it', () => {
      ingestLine('[agent-event] agent_started version=0.4.2')
      expect(captured).toHaveLength(1)
      expect(captured[0]?.ctx).not.toHaveProperty('version')
    })

    it.each([
      ['a path-bearing version', 'agent_started agent_version=../../etc/passwd'],
      ['a Windows path as a version', 'agent_started agent_version=C:\\Users\\me'],
      ['a version with free text', 'agent_started agent_version=latest'],
      ['an oversized version suffix', `agent_started agent_version=1.0.0-${'a'.repeat(41)}`],
      ['a bare integer version', 'agent_started agent_version=1'],
      ['a non-integer code', 'agent_exited code=1.5'],
      ['a string code', 'agent_exited code=segfault'],
      ['a negative duration', 'node_fetched duration_ms=-5'],
      ['an unsafe integer duration', 'node_fetched duration_ms=9007199254740993'],
      ['an unsafe integer code', 'agent_exited code=9007199254740993'],
      ['a quoted version', 'agent_started agent_version="1.0.0"'],
      ['a duplicate field', 'agent_exited code=0 code=1'],
      ['an uppercase key', 'agent_exited Code=1']
    ])('rejects the whole line for %s', (_label, body) => {
      ingestLine(`[agent-event] ${body}`)
      expect(captured).toEqual([])
    })

    it('omits a base-context or prototype key and keeps the event', () => {
      ingestLine('[agent-event] agent_exited code=1 variant=spoofed constructor=1 __proto__=x')
      expect(captured).toHaveLength(1)
      expect(captured[0]?.ctx, 'only the allowlist reaches the payload').toEqual({
        code: 1,
        installation_id: 'inst-1',
        variant: 'desktop',
        release: '1.0.47-rc.1',
        core_beta_flags: ['--enable-agent']
      })
    })

    it('rejects the whole line when only one of several fields is bad', () => {
      ingestLine('[agent-event] node_fetch_failed duration_ms=-10 reason=timeout')
      expect(captured).toEqual([])
    })
  })

  describe('parseAgentEventLine', () => {
    it('returns the event and validated fields without emitting', () => {
      expect(
        parseAgentEventLine(
          '\u001b[32m[INFO] [agent-event] agent_started duration_ms=4081 agent_version=0.4.2\u001b[0m'
        )
      ).toEqual({ event: 'agent_started', fields: { duration_ms: 4081, agent_version: '0.4.2' } })
      expect(captured).toEqual([])
    })

    it('applies the tap\u2019s reason rule and field omission', () => {
      expect(parseAgentEventLine('[agent-event] agent_error reason=brand_new extra=1')).toEqual({
        event: 'agent_error',
        fields: { reason: 'unknown' }
      })
    })

    it('returns null for every line the tap would not forward', () => {
      for (const line of [
        '[agent-event] mystery_event',
        '[agent-event] unknown_events_dropped count=3',
        '[agent-event] agent_exited code=1.5',
        '[assets-event] assets.enabled',
        '[comfy-agent] [agent-event] agent_started',
        ''
      ]) {
        expect(parseAgentEventLine(line)).toBeNull()
      }
    })
  })

  describe('rate cap', () => {
    it('caps one event at 60 per hour and resets the window after an hour', () => {
      vi.useFakeTimers()
      vi.setSystemTime(0)
      const tap = createAgentTap(baseOpts)
      tap.ingest('[agent-event] health_check_failed\n'.repeat(61), 'stdout')
      expect(captured).toHaveLength(60)
      vi.setSystemTime(60 * 60_000)
      tap.ingest('[agent-event] health_check_failed\n', 'stdout')
      expect(captured).toHaveLength(61)
    })
  })

  describe('startup step cap', () => {
    it('holds four full launches an hour', () => {
      vi.useFakeTimers()
      vi.setSystemTime(0)
      const tap = createAgentTap(baseOpts)
      const line = '[agent-event] startup_step step=listen outcome=ok duration_ms=1\n'
      tap.ingest(line.repeat(241), 'stdout')
      expect(captured).toHaveLength(240)
    })
  })

  describe('rate window', () => {
    it('keeps the cap until a full hour has passed', () => {
      vi.useFakeTimers()
      vi.setSystemTime(0)
      const tap = createAgentTap(baseOpts)
      tap.ingest('[agent-event] health_check_failed\n'.repeat(60), 'stdout')
      vi.setSystemTime(60 * 60_000 - 1)
      tap.ingest('[agent-event] health_check_failed\n', 'stdout')
      expect(captured).toHaveLength(60)
    })

    it('caps the dropped-event report like any other event', () => {
      vi.useFakeTimers()
      vi.setSystemTime(0)
      const tap = createAgentTap(baseOpts)
      tap.ingest(
        Array.from({ length: 61 }, (_, i) => `[agent-event] mystery_${i}\n`).join(''),
        'stdout'
      )
      expect(captured, 'every unknown name shares one budget').toHaveLength(60)
      vi.setSystemTime(60 * 60_000)
      tap.ingest('[agent-event] mystery\n', 'stdout')
      expect(captured).toHaveLength(61)
    })
  })

  describe('rate cap buckets', () => {
    it('caps each event separately, and keeps the cap across beginBoot', () => {
      vi.useFakeTimers()
      vi.setSystemTime(0)
      const tap = createAgentTap(baseOpts)
      tap.ingest('[agent-event] health_check_failed\n'.repeat(60), 'stdout')
      tap.ingest('[agent-event] agent_starting\n', 'stdout')
      expect(captured).toHaveLength(61)
      tap.beginBoot()
      tap.ingest('[agent-event] health_check_failed\n', 'stdout')
      expect(captured).toHaveLength(61)
    })
  })

  describe('stream buffering', () => {
    it('handles a line split across chunk boundaries', () => {
      const tap = createAgentTap(baseOpts)
      tap.ingest('[agent-event] agent_ex', 'stdout')
      tap.ingest('ited code=3\n', 'stdout')
      expect(captured[0]?.ctx['code']).toBe(3)
    })

    it('never forwards an unterminated line', () => {
      const tap = createAgentTap(baseOpts)
      tap.ingest('[agent-event] agent_exited code=0', 'stderr')
      tap.ingest('[agent-event] agent_exited code=1', 'stdout')
      expect(captured).toEqual([])
    })

    it('buffers stdout and stderr separately', () => {
      const tap = createAgentTap(baseOpts)
      tap.ingest('[agent-event] agent_exited code=1', 'stdout')
      tap.ingest('[agent-event] agent_started\n', 'stderr')
      tap.ingest('2\n', 'stdout')
      expect(captured.map((c) => [c.event, c.ctx['code']])).toEqual([
        ['comfy.platform.comfyui.agent.agent_started', undefined],
        ['comfy.platform.comfyui.agent.agent_exited', 12]
      ])
    })

    it('drops a partial line from a dead process on beginBoot', () => {
      const tap = createAgentTap(baseOpts)
      tap.ingest('[agent-event] agent_exited code=0', 'stdout')
      tap.beginBoot()
      tap.ingest('\n', 'stdout')
      expect(captured, "the dead process's partial line must not complete after beginBoot").toEqual(
        []
      )
    })
  })

  describe('no-throw contract', () => {
    it('contains a telemetry.emit failure and keeps parsing later lines', () => {
      let calls = 0
      vi.spyOn(telemetry, 'emit').mockImplementation(() => {
        calls++
        if (calls === 1) throw new Error('emit exploded')
      })
      const tap = createAgentTap(baseOpts)
      expect(() =>
        tap.ingest('[agent-event] agent_started\n[agent-event] agent_exited code=0\n', 'stdout')
      ).not.toThrow()
      expect(calls).toBe(2)
    })
  })
})

const PRODUCT_FIXTURE = fs
  .readFileSync(path.join(__dirname, 'fixtures', 'agent-product-events.txt'), 'utf8')
  .trimEnd()
  .split('\n')

const THREAD = '0b6f2a8e-2f4c-4c55-9a43-6a1d2f0e7c11'
const TURN = '5e1d9c3a-8b7f-4e2d-a1c6-3f9b0d4e8a72'
const WORKFLOW = 'd3a8f1c6-7e2b-4a9d-8c5f-2b1e9a0d6c34'
const JOB = '7c9e6679-7425-40de-944b-e07fc1f90ae7'

function relayed(agentLine: string): string {
  return `\u001b[32m[INFO]\u001b[0m ${agentLine} agent_version=0.0.1\r\n`
}

describe('agentTap product events', () => {
  let captured: Array<{ event: string; ctx: Record<string, unknown> }>
  let emitted: string[]

  const baseOpts = {
    installationId: 'inst-1',
    variant: 'desktop',
    release: '1.0.47',
    coreBetaFlags: []
  }
  const context = {
    installation_id: 'inst-1',
    variant: 'desktop',
    release: '1.0.47',
    core_beta_flags: [],
    distribution: 'local',
    deployment: 'local'
  }

  beforeEach(() => {
    captured = []
    emitted = []
    _resetProductEventBudgetForTest()
    vi.spyOn(telemetry, 'capture').mockImplementation((event, ctx) => {
      captured.push({ event, ctx: ctx as Record<string, unknown> })
      return true
    })
    vi.spyOn(telemetry, 'emit').mockImplementation((event) => {
      emitted.push(event)
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function ingest(text: string): void {
    createAgentTap(baseOpts).ingest(text, 'stderr')
  }

  function turnStarted(tail: string): string {
    return relayed(
      `[agent-event] agent_turn_started thread_id=${THREAD} turn_id=${TURN} workflow_id=${WORKFLOW}${tail}`
    )
  }

  it('captures the eight fixture events from ComfyUI’s relay under their Cloud names', () => {
    ingest(PRODUCT_FIXTURE.map(relayed).join(''))
    expect(captured.map((c) => c.event)).toEqual([...PRODUCT_EVENTS.keys()])
    expect(emitted, 'product events are captured, not emitted with a Datadog mirror').toEqual([])
    expect(captured[1]?.ctx).toEqual({
      accepted_at: '2026-10-09T12:00:01Z',
      engine: 'inline',
      model: 'claude-opus-4-8',
      occurred_at: '2026-10-09T12:00:01Z',
      thread_id: THREAD,
      turn_id: TURN,
      workflow_id: WORKFLOW,
      agent_version: '0.0.1',
      ...context
    })
    expect(captured[3]?.ctx).toMatchObject({
      event_schema_version: '1',
      mutation_id: '3f7a9c1e5b2d8f4a6c0e9b7d1a3f5c8e2b4d6f8a0c1e3b5d7f9a2c4e6b8d0f1a',
      op_count: 3,
      timestamp: '2026-10-09T12:00:02.123456789Z'
    })
    expect(captured[4]?.ctx).toMatchObject({
      is_blank_canvas_start: true,
      canvas_node_count_before: 0
    })
    expect(captured[5]?.ctx).toMatchObject({
      error_class: 'internal',
      retryable: true,
      duration_ms: 800,
      billed_units: 912,
      input_tokens: 40,
      output_tokens: 7,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 12,
      priced_rounds: 1,
      unpriced_rounds: 0
    })
    expect(captured[5]?.ctx, 'charge_micro_usd duplicates billed_units').not.toHaveProperty(
      'charge_micro_usd'
    )
    expect(captured[6]?.ctx).toEqual({
      event_schema_version: '1',
      llm_alias_set: 'none',
      llm_effort: 'high',
      llm_slug: 'claude-sonnet-5-5.v1',
      llm_thinking: 'adaptive',
      occurred_at: '2026-10-09T12:00:02Z',
      thread_id: THREAD,
      turn_id: TURN,
      workflow_id: WORKFLOW,
      agent_version: '0.0.1',
      ...context
    })
    expect(captured[7]?.ctx).toEqual({
      api_node_class_count: 1,
      api_node_count: 2,
      approval: 'approved',
      event_schema_version: '1',
      has_api_nodes: true,
      job_id: JOB,
      job_kind: 'workflow_submit',
      occurred_at: '2026-10-09T12:00:04Z',
      run_mode: 'auto',
      session_id: THREAD,
      target: 'local',
      thread_id: THREAD,
      timestamp: '2026-10-09T12:00:04Z',
      turn_id: TURN,
      workflow_id: WORKFLOW,
      agent_version: '0.0.1',
      ...context
    })
    expect(captured[8]?.ctx).toEqual({
      duration_ms: 1500,
      event_schema_version: '1',
      job_id: JOB,
      occurred_at: '2026-10-09T12:00:05Z',
      session_id: THREAD,
      status: 'completed',
      target: 'local',
      thread_id: THREAD,
      timestamp: '2026-10-09T12:00:05Z',
      turn_id: TURN,
      workflow_id: WORKFLOW,
      agent_version: '0.0.1',
      ...context
    })
  })

  it('uses one stable PostHog UUID for duplicate deliveries of a product event', () => {
    const tap = createAgentTap(baseOpts)
    tap.ingest(relayed(PRODUCT_FIXTURE[1]!), 'stdout')
    tap.ingest(relayed(PRODUCT_FIXTURE[1]!), 'stderr')
    tap.ingest(relayed(PRODUCT_FIXTURE[2]!), 'stderr')

    const uuids = vi.mocked(telemetry.capture).mock.calls.map((call) => call[2])
    expect(uuids).toHaveLength(3)
    expect(uuids[0]).toMatch(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/)
    expect(uuids[1]).toBe(uuids[0])
    expect(uuids[2]).not.toBe(uuids[0])
  })

  it('distinguishes original and resumed session starts without splitting duplicate delivery', () => {
    const tap = createAgentTap(baseOpts)
    const original = relayed(
      `[agent-event] agent_session_started thread_id=${THREAD} is_resume=false occurred_at=2026-10-09T12:00:00Z`
    )
    const resumed = relayed(
      `[agent-event] agent_session_started thread_id=${THREAD} is_resume=true occurred_at=2026-10-10T12:00:00Z`
    )
    tap.ingest(original, 'stdout')
    tap.ingest(resumed, 'stdout')
    tap.ingest(resumed, 'stderr')

    const calls = vi.mocked(telemetry.capture).mock.calls
    expect(calls[0]?.[2]).not.toBe(calls[1]?.[2])
    expect(calls[1]?.[2]).toBe(calls[2]?.[2])
  })

  it('passes the product event source time to telemetry delivery', () => {
    ingest(turnStarted(' occurred_at=2026-10-09T23:59:59Z'))

    expect(vi.mocked(telemetry.capture).mock.calls[0]?.[3]).toEqual(
      new Date('2026-10-09T23:59:59Z')
    )
  })

  it('forwards the send id on agent_turn_started so a message joins its turn', () => {
    const clientMessageId = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
    ingest(turnStarted(` client_message_id=${clientMessageId}`))
    expect(captured.map((c) => c.event)).toEqual(['agent_turn_started'])
    expect(captured[0]?.ctx).toMatchObject({ client_message_id: clientMessageId })
  })

  it('never reads a product event inside the agent’s relayed output', () => {
    ingest(`\u001b[32m[INFO]\u001b[0m [comfy-agent] ${PRODUCT_FIXTURE[1]}\r\n`)
    ingest(`\u001b[32m[INFO]\u001b[0m [comfy-agent] x\r${PRODUCT_FIXTURE[1]}\r\n`)
    expect(captured, 'a carriage return in the agent output must not start a new record').toEqual(
      []
    )
  })

  it.each([
    ['nothing', '', true],
    ['the level tag', '[INFO] ', true],
    ['a progress-bar redraw', '\r 50%|#####| 3/6 [00:01<00:01,  2.95it/s][INFO] ', true],
    ['other text on the line (accepted limitation)', '[ERROR] could not be started: x ', true],
    ['the agent relay tag', '[INFO] [comfy-agent] ', false],
    ['the agent relay tag before a redraw', '[INFO] [comfy-agent] x\r', false]
  ])('reads product and lifecycle records alike behind %s', (_label, ahead, read) => {
    createAgentTap(baseOpts).ingest(`${ahead}${PRODUCT_FIXTURE[1]} agent_version=0.0.1\n`, 'stderr')
    createAgentTap(baseOpts).ingest(`${ahead}[agent-event] agent_started\n`, 'stderr')
    expect(
      captured.map((c) => c.event),
      'product records follow the lifecycle relay rule'
    ).toEqual(read ? ['agent_turn_started'] : [])
    expect(emitted, 'product records follow the lifecycle relay rule').toEqual(
      read ? ['comfy.platform.comfyui.agent.agent_started'] : []
    )
  })

  it.each([
    ['agent_session_started', ['thread_id']],
    ['agent_turn_started', ['thread_id', 'turn_id', 'workflow_id']],
    ['agent_first_response', ['thread_id', 'turn_id']],
    [
      'agent_mutation_applied',
      ['session_id', 'thread_id', 'turn_id', 'workflow_id', 'mutation_id']
    ],
    ['agent_turn_completed', ['session_id', 'thread_id', 'turn_id', 'workflow_id']],
    ['agent_turn_failed', ['thread_id', 'turn_id', 'workflow_id']],
    ['agent_run_submitted', ['session_id', 'thread_id', 'turn_id', 'job_id']],
    ['agent_run_completed', ['session_id', 'thread_id', 'turn_id', 'job_id']]
  ])('drops %s missing any of its ids', (event, ids) => {
    const line = PRODUCT_FIXTURE.find((l) => l.startsWith(`[agent-event] ${event} `))!
    for (const id of ids) ingest(relayed(line.replace(new RegExp(` ${id}=[^ ]+`), '')))
    expect(captured).toEqual([])
    ingest(relayed(line))
    expect(captured.map((c) => c.event)).toEqual([event])
  })

  it.each([
    ['a path', 'C:private_workflow.json'],
    ['prose-like token', 'private-prompt'],
    ['upper-case UUID', WORKFLOW.toUpperCase()]
  ])('drops an event whose id is %s', (_label, id) => {
    ingest(
      relayed(
        `[agent-event] agent_turn_started thread_id=${THREAD} turn_id=${TURN} workflow_id=${id}`
      )
    )
    expect(captured).toEqual([])
  })

  const runSubmitted = (tail: string): string =>
    relayed(
      `[agent-event] agent_run_submitted job_id=${JOB} session_id=${THREAD} thread_id=${THREAD} turn_id=${TURN} workflow_id=${WORKFLOW}${tail}`
    )
  const runCompleted = (tail: string): string =>
    relayed(
      `[agent-event] agent_run_completed job_id=${JOB} session_id=${THREAD} thread_id=${THREAD} turn_id=${TURN} workflow_id=${WORKFLOW}${tail}`
    )

  it.each([
    ['submitted', runSubmitted],
    ['completed', runCompleted]
  ])('drops a run %s event whose job id is not a lowercase UUID', (_label, line) => {
    ingest(line('').replace(JOB, JOB.toUpperCase()))
    ingest(line('').replace(JOB, '0123456789'))
    expect(captured).toEqual([])
  })

  it.each([
    ['submitted', runSubmitted],
    ['completed', runCompleted]
  ])('keeps a run %s event without a valid workflow_id, omitting the field', (_label, line) => {
    ingest(line('').replace(` workflow_id=${WORKFLOW}`, ''))
    ingest(line('').replace(WORKFLOW, 'workflow-1'))
    ingest(line('').replace(WORKFLOW, WORKFLOW.toUpperCase()))
    expect(captured.map((c) => c.event)).toEqual([
      `agent_run_${_label}`,
      `agent_run_${_label}`,
      `agent_run_${_label}`
    ])
    for (const { ctx } of captured) {
      expect(Object.hasOwn(ctx, 'workflow_id'), 'workflow_id must be omitted').toBe(false)
      expect(ctx).toMatchObject({ job_id: JOB, turn_id: TURN })
    }
  })

  it('keeps a run event without its optional fields, carrying deployment=local', () => {
    ingest(runSubmitted('') + runCompleted(''))
    const ids = { job_id: JOB, session_id: THREAD, thread_id: THREAD, turn_id: TURN }
    const ctx = { ...ids, workflow_id: WORKFLOW, agent_version: '0.0.1', ...context }
    expect(captured).toEqual([
      { event: 'agent_run_submitted', ctx },
      { event: 'agent_run_completed', ctx }
    ])
  })

  it.each(['ask_approval', 'auto', 'auto_limited'])('forwards run_mode=%s as itself', (mode) => {
    ingest(runSubmitted(` run_mode=${mode}`))
    expect(captured[0]?.ctx['run_mode']).toBe(mode)
  })

  it.each([
    'completed',
    'failed',
    'cancelled',
    'timed_out',
    'interrupted',
    'not_found',
    'unreachable',
    'unknown'
  ])('forwards status=%s as itself', (status) => {
    ingest(runCompleted(` status=${status}`))
    expect(captured[0]?.ctx['status']).toBe(status)
  })

  it('forwards a run enum value it doesn’t know as unknown, keeping the event', () => {
    ingest(
      runSubmitted(' job_kind=node_test target=remote run_mode=yolo approval=denied') +
        runCompleted(' status=exploded target=edge')
    )
    expect(captured.map((c) => c.event)).toEqual(['agent_run_submitted', 'agent_run_completed'])
    expect(captured[0]?.ctx).toMatchObject({
      job_kind: 'unknown',
      target: 'unknown',
      run_mode: 'unknown',
      approval: 'unknown'
    })
    expect(captured[1]?.ctx).toMatchObject({ status: 'unknown', target: 'unknown' })
  })

  it('omits api_node_names and the other event’s fields, keeping the run event', () => {
    ingest(runSubmitted(' api_node_names=OpenAIDalle3 status=completed duration_ms=5'))
    ingest(runCompleted(' has_api_nodes=true approval=auto api_node_count=1'))
    expect(captured).toHaveLength(2)
    for (const { ctx } of captured) {
      for (const name of [
        'api_node_names',
        'status',
        'duration_ms',
        'has_api_nodes',
        'approval',
        'api_node_count'
      ])
        expect(Object.hasOwn(ctx, name), name).toBe(false)
    }
  })

  it('accepts the edges of each run count', () => {
    ingest(runSubmitted(' api_node_count=0 api_node_class_count=9007199254740991'))
    ingest(runCompleted(' duration_ms=0'))
    expect(captured[0]?.ctx).toMatchObject({ api_node_count: 0, api_node_class_count: 2 ** 53 - 1 })
    expect(captured[1]?.ctx).toMatchObject({ duration_ms: 0 })
  })

  const firstResponse = (tail: string): string =>
    relayed(`[agent-event] agent_first_response thread_id=${THREAD} turn_id=${TURN}${tail}`)
  const sessionStarted = (tail: string): string =>
    relayed(`[agent-event] agent_session_started thread_id=${THREAD}${tail}`)

  it.each([
    ['a fractional count', firstResponse(' time_to_first_response_ms=1.0')],
    ['a negative count', firstResponse(' time_to_first_response_ms=-1')],
    ['a count past 2^53-1', firstResponse(' time_to_first_response_ms=9007199254740992')],
    ['a non-boolean', sessionStarted(' is_resume=yes')],
    ['an offset timestamp', turnStarted(' accepted_at=2026-10-09T14:00:01+02:00')],
    ['an impossible date and time', turnStarted(' accepted_at=2026-13-45T25:61:61Z')],
    ['month 00', turnStarted(' accepted_at=2026-00-09T12:00:00Z')],
    ['hour 24', turnStarted(' accepted_at=2026-10-09T24:00:00Z')],
    ['month 13', turnStarted(' accepted_at=2026-13-09T12:00:00Z')],
    ['day 00', turnStarted(' accepted_at=2026-10-00T12:00:00Z')],
    ['day 32', turnStarted(' accepted_at=2026-10-32T12:00:00Z')],
    ['minute 60', turnStarted(' accepted_at=2026-10-09T12:60:00Z')],
    ['second 60', turnStarted(' accepted_at=2026-10-09T12:00:60Z')],
    ['a duplicate key', turnStarted(` thread_id=${THREAD}`)],
    ['a send id that is not a UUID', turnStarted(' client_message_id=alice.smith:message-42')],
    ['a model with a slash', turnStarted(' model=a/b')],
    ['a model with a backslash', turnStarted(' model=C:\\x')],
    ['a non-ASCII model', turnStarted(' model=caf\u00e9')],
    ['a model past 128 characters', turnStarted(` model=${'m'.repeat(129)}`)],
    ['a cohort holding an email', sessionStarted(' feature_flag_cohort=a@b.com')],
    ['a run with a non-boolean has_api_nodes', runSubmitted(' has_api_nodes=True')],
    ['a negative api_node_count', runSubmitted(' api_node_count=-1')],
    ['an api_node_class_count past 2^53-1', runSubmitted(' api_node_class_count=9007199254740992')],
    ['a fractional run duration', runCompleted(' duration_ms=1.5')],
    [
      'a malformed agent_version',
      sessionStarted(' agent_version=latest').replace(' agent_version=0.0.1', '')
    ]
  ])('drops the line for %s', (_label, line) => {
    ingest(line)
    expect(captured).toEqual([])
  })

  it('omits a field it doesn’t know, another event’s field and prototype keys, keeping the event', () => {
    ingest(
      turnStarted(
        ` cost_usd=3 mutation_id=${'a'.repeat(64)} __proto__=x constructor=y distribution=cloud`
      )
    )
    expect(captured).toHaveLength(1)
    expect(captured[0]?.ctx).toEqual({
      thread_id: THREAD,
      turn_id: TURN,
      workflow_id: WORKFLOW,
      agent_version: '0.0.1',
      ...context
    })
  })

  it.each([
    ['agent_turn_failed', 'error_class', 'interrupted'],
    ['agent_turn_failed', 'error_class', 'model_refused'],
    ['agent_turn_failed', 'failure_stage', 'shutdown'],
    ['agent_turn_failed', 'failure_stage', 'interrupted'],
    ['agent_turn_failed', 'failure_stage', 'credit'],
    ['agent_turn_failed', 'failure_stage', 'rate_limit'],
    ['agent_first_response', 'response_kind', 'refusal']
  ])('forwards the rc5 value %s %s=%s as itself', (event, field, value) => {
    const ids =
      event === 'agent_turn_failed'
        ? `thread_id=${THREAD} turn_id=${TURN} workflow_id=${WORKFLOW}`
        : `thread_id=${THREAD} turn_id=${TURN}`
    ingest(relayed(`[agent-event] ${event} ${ids} ${field}=${value}`))
    expect(captured).toHaveLength(1)
    expect(captured[0]?.ctx[field]).toBe(value)
  })

  it.each([
    [
      'agent_turn_completed',
      `session_id=${THREAD} thread_id=${THREAD} turn_id=${TURN} workflow_id=${WORKFLOW}`
    ],
    [
      'agent_turn_failed',
      `thread_id=${THREAD} turn_id=${TURN} workflow_id=${WORKFLOW} error_class=internal`
    ]
  ])('forwards the local turn guard counters on %s', (event, ids) => {
    ingest(
      relayed(
        `[agent-event] ${event} ${ids} tool_idle_stop_count=2 tool_idle_stop_tools=bash+install_custom_node repeat_guard_stopped=true repeat_guard_stop_tool=bash`
      )
    )
    expect(captured).toHaveLength(1)
    expect(captured[0]?.ctx).toMatchObject({
      tool_idle_stop_count: 2,
      tool_idle_stop_tools: 'bash+install_custom_node',
      repeat_guard_stopped: true,
      repeat_guard_stop_tool: 'bash'
    })
  })

  it('forwards an enum value it doesn’t know as unknown', () => {
    ingest(turnStarted(' engine=warp run_mode=auto'))
    expect(captured[0]?.ctx).toMatchObject({ engine: 'unknown', run_mode: 'auto' })
  })

  it('forwards the sign-in failure credential diagnostics on agent_turn_failed', () => {
    ingest(
      relayed(
        `[agent-event] agent_turn_failed thread_id=${THREAD} turn_id=${TURN} workflow_id=${WORKFLOW} error_class=model_failed failure_stage=auth auth_credential_age_s=1805 auth_credential_expired=true`
      )
    )
    expect(captured).toHaveLength(1)
    expect(captured[0]?.ctx).toMatchObject({
      auth_credential_age_s: 1805,
      auth_credential_expired: true
    })
  })

  it('keeps all-digit ids and the schema version as strings', () => {
    ingest(
      relayed(
        `[agent-event] agent_mutation_applied session_id=${THREAD} thread_id=${THREAD} turn_id=${TURN} workflow_id=${WORKFLOW} mutation_id=${'1'.repeat(64)} event_schema_version=2`
      )
    )
    expect(captured[0]?.ctx).toMatchObject({
      mutation_id: '1'.repeat(64),
      event_schema_version: '2'
    })
  })

  it('drops a mutation whose id is not a 64-character lowercase hex digest', () => {
    const line = PRODUCT_FIXTURE[3]!
    const id = line.match(/ mutation_id=([0-9a-f]+)/)![1]!
    ingest(relayed(line.replace(id, id.slice(1))))
    ingest(relayed(line.replace(id, id.toUpperCase())))
    expect(captured).toEqual([])
  })

  it('accepts the edges of each timestamp field', () => {
    ingest(turnStarted(' accepted_at=2026-12-31T23:59:59.123456789Z'))
    ingest(turnStarted(' accepted_at=2026-01-01T00:00:00Z'))
    expect(captured.map((c) => c.ctx['accepted_at'])).toEqual([
      '2026-12-31T23:59:59.123456789Z',
      '2026-01-01T00:00:00Z'
    ])
  })

  it('accepts a 128-character model and a ComfyUI dev-build agent_version', () => {
    ingest(
      relayed(
        PRODUCT_FIXTURE[1]!.replace('model=claude-opus-4-8', `model=${'m'.repeat(128)}`)
      ).replace('agent_version=0.0.1', 'agent_version=0.0.0.dev9503+lifecycle')
    )
    expect(captured[0]?.ctx).toMatchObject({
      model: 'm'.repeat(128),
      agent_version: '0.0.0.dev9503+lifecycle'
    })
  })

  it('forwards a schema version it can\u2019t read as unknown', () => {
    ingest(
      relayed(PRODUCT_FIXTURE[4]!.replace('event_schema_version=1', 'event_schema_version=v2'))
    )
    expect(captured[0]?.ctx).toMatchObject({ event_schema_version: 'unknown' })
  })

  it('counts only delivered events against the hourly cap', () => {
    const tap = createAgentTap(baseOpts)
    vi.mocked(telemetry.capture).mockReturnValue(false)
    tap.ingest(relayed(PRODUCT_FIXTURE[1]!).repeat(130), 'stderr')
    vi.mocked(telemetry.capture).mockImplementation((event, ctx) => {
      captured.push({ event, ctx: ctx as Record<string, unknown> })
      return true
    })
    tap.ingest(relayed(PRODUCT_FIXTURE[1]!), 'stderr')
    expect(captured.map((c) => c.event)).toEqual(['agent_turn_started'])
  })

  it('keeps parsing the chunk when capture throws', () => {
    vi.mocked(telemetry.capture).mockImplementationOnce(() => {
      throw new Error('boom')
    })
    ingest(relayed(PRODUCT_FIXTURE[0]!) + relayed(PRODUCT_FIXTURE[1]!))
    expect(captured.map((c) => c.event)).toEqual(['agent_turn_started'])
  })

  it('counts only delivered events against the process budget', () => {
    vi.mocked(telemetry.capture).mockReturnValue(false)
    for (const _launch of [1, 2, 3]) {
      const tap = createAgentTap(baseOpts)
      for (const line of PRODUCT_FIXTURE) tap.ingest(relayed(line).repeat(100), 'stderr')
    }
    vi.mocked(telemetry.capture).mockImplementation((event, ctx) => {
      captured.push({ event, ctx: ctx as Record<string, unknown> })
      return true
    })
    ingest(PRODUCT_FIXTURE.map(relayed).join(''))
    expect(captured, 'undelivered events (no consent yet) must not use up the budget').toHaveLength(
      PRODUCT_FIXTURE.length
    )
  })

  it('leaves product events out of parseAgentEventLine', () => {
    expect(parseAgentEventLine(relayed(PRODUCT_FIXTURE[1]!).trimEnd())).toBeNull()
    expect(parseAgentEventLine('[INFO] [agent-event] agent_started')).not.toBeNull()
  })

  it('caps agent_mutation_applied at 600 and the other events at 120 per hour', () => {
    const tap = createAgentTap(baseOpts)
    const mutation = relayed(PRODUCT_FIXTURE[3]!)
    tap.ingest(mutation.repeat(601) + relayed(PRODUCT_FIXTURE[1]!).repeat(121), 'stderr')
    expect(captured.filter((c) => c.event === 'agent_mutation_applied')).toHaveLength(600)
    expect(captured.filter((c) => c.event === 'agent_turn_started')).toHaveLength(120)
  })

  it('caps each run event at 1200 per hour: 120 turns at the agent’s 10-runs-a-turn limit', () => {
    const tap = createAgentTap(baseOpts)
    tap.ingest(runSubmitted('').repeat(1201), 'stderr')
    expect(captured.filter((c) => c.event === 'agent_run_submitted')).toHaveLength(1200)
    _resetProductEventBudgetForTest()
    tap.ingest(runCompleted('').repeat(1201), 'stderr')
    expect(captured.filter((c) => c.event === 'agent_run_completed')).toHaveLength(1200)
    vi.useFakeTimers({ now: Date.now() + 60 * 60_000 })
    _resetProductEventBudgetForTest()
    tap.ingest(runSubmitted(''), 'stderr')
    expect(
      captured.filter((c) => c.event === 'agent_run_submitted'),
      'the window resets after an hour'
    ).toHaveLength(1201)
  })

  it('caps product events at 1500 per Desktop process, across launches', () => {
    for (const _launch of [1, 2, 3]) {
      const tap = createAgentTap(baseOpts)
      for (const line of PRODUCT_FIXTURE) tap.ingest(relayed(line).repeat(100), 'stderr')
    }
    expect(captured.filter((c) => c.event !== 'agent_model_round')).toHaveLength(1500)
    expect(
      captured.filter((c) => c.event === 'agent_model_round'),
      'served-model rounds count against their own budget, not the shared one'
    ).toHaveLength(300)
    ingest('[INFO] [agent-event] agent_started\n')
    expect(emitted, 'lifecycle events keep their own budget').toEqual([
      'comfy.platform.comfyui.agent.agent_started'
    ])
  })

  it('gives served-model rounds their own budget so they never starve turn events', () => {
    const round = PRODUCT_FIXTURE.find((line) => line.includes('agent_model_round'))!
    const failed = PRODUCT_FIXTURE.find((line) => line.includes('agent_turn_failed'))!
    const tap = createAgentTap(baseOpts)
    tap.ingest(relayed(round).repeat(120), 'stderr')
    vi.useFakeTimers({ now: Date.now() + 60 * 60_000 })
    tap.ingest(relayed(round).repeat(120), 'stderr')
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000)
    tap.ingest(relayed(round).repeat(120), 'stderr')
    expect(captured.filter((c) => c.event === 'agent_model_round')).toHaveLength(300)
    tap.ingest(relayed(failed), 'stderr')
    expect(captured.filter((c) => c.event === 'agent_turn_failed')).toHaveLength(1)
  })

  it('names no product field that telemetry or the tap sets itself', () => {
    for (const name of PRODUCT_FIELDS.keys()) {
      expect(telemetry.DEFAULT_EVENT_PROPERTY_NAMES.has(name), name).toBe(false)
      expect(name.startsWith('$'), name).toBe(false)
      expect(Object.hasOwn(context, name), name).toBe(false)
    }
    for (const event of PRODUCT_EVENTS.values()) {
      for (const name of [...event.required, ...event.optional])
        expect(PRODUCT_FIELDS.has(name), name).toBe(true)
    }
    for (const name of PRODUCT_EVENTS.keys()) expect(ALLOWED_EVENTS.has(name), name).toBe(false)
  })
})

describe('agentTap consent gating', () => {
  beforeEach(() => {
    process.env['POSTHOG_API_KEY'] = 'test-key'
    process.env['POSTHOG_ENABLED'] = '1'
    telemetry._resetForTest()
    telemetry.initTelemetry({ appVersion: '0.0.0', appEnv: 'test', isPackaged: true })
  })

  afterEach(() => {
    telemetry._resetForTest()
    sdkCaptures.length = 0
    delete process.env['POSTHOG_API_KEY']
    delete process.env['POSTHOG_ENABLED']
  })

  function agentCaptures(): string[] {
    return sdkCaptures
      .map((c) => c.event)
      .filter((e) => e.startsWith('comfy.platform.comfyui.agent.'))
  }

  it('reaches the SDK when consent is granted', () => {
    telemetry.setConsentState('granted')
    telemetry.bindAnonymousId('anon-1', 'anon-1', {})
    createAgentTap({ installationId: 'inst-1' }).ingest('[agent-event] agent_started\n', 'stdout')
    expect(agentCaptures()).toEqual(['comfy.platform.comfyui.agent.agent_started'])
  })

  it('never reaches the SDK when consent is denied', () => {
    telemetry.setConsentState('denied')
    telemetry.bindAnonymousId('anon-1', 'anon-1', {})
    const tap = createAgentTap({ installationId: 'inst-1' })
    tap.ingest('[agent-event] agent_started\n[agent-event] mystery\n', 'stdout')
    expect(agentCaptures()).toEqual([])
  })

  it.each(['denied', 'undecided'] as const)(
    'delivers a product event only once consent is granted, and nothing seen while %s',
    (before) => {
      _resetProductEventBudgetForTest()
      telemetry.setConsentState(before)
      telemetry.bindAnonymousId('anon-1', 'anon-1', {})
      const tap = createAgentTap({ installationId: 'inst-1' })
      tap.ingest(relayed(PRODUCT_FIXTURE[1]!), 'stderr')
      expect(sdkCaptures.filter((c) => c.event === 'agent_turn_started')).toHaveLength(0)
      telemetry.setConsentState('granted')
      tap.ingest(relayed(PRODUCT_FIXTURE[2]!), 'stderr')
      expect(
        sdkCaptures.map((c) => c.event).filter((e) => e.startsWith('agent_')),
        'the line seen before consent is never sent later'
      ).toEqual(['agent_first_response'])
    }
  )

  it('delivers at most 60 of one product event a minute, through telemetry\u2019s own limit', () => {
    _resetProductEventBudgetForTest()
    telemetry._test_resetVolumeGuards()
    telemetry.setConsentState('granted')
    telemetry.bindAnonymousId('anon-1', 'anon-1', {})
    createAgentTap({ installationId: 'inst-1' }).ingest(
      relayed(PRODUCT_FIXTURE[3]!).repeat(100),
      'stderr'
    )
    expect(
      sdkCaptures.filter((c) => c.event === 'agent_mutation_applied'),
      'accepted limitation: a turn landing more than 60 mutations in a minute loses the rest'
    ).toHaveLength(60)
  })

  it('ships the dropped-event report when consent is granted', () => {
    telemetry.setConsentState('granted')
    telemetry.bindAnonymousId('anon-1', 'anon-1', {})
    const tap = createAgentTap({ installationId: 'inst-1' })
    tap.ingest('[agent-event] mystery\n', 'stdout')
    expect(agentCaptures(), 'the denied case is only meaningful if this arrives').toEqual([
      'comfy.platform.comfyui.agent.unknown_events_dropped'
    ])
  })
})

const AUTHORING_FIXTURE = fs
  .readFileSync(path.join(__dirname, 'fixtures', 'agent-authoring-events.txt'), 'utf8')
  .trimEnd()
  .split('\n')
const [AUTHORING_INSTALL, AUTHORING_LIFECYCLE, AUTHORING_CONSENT] = AUTHORING_FIXTURE as [
  string,
  string,
  string
]
const AUTHORING_KEY = '3f7a9c1e5b2d8f4a6c0e9b7d1a3f5c8e2b4d6f8a0c1e3b5d7f9a2c4e6b8d0f1a'
const AUTHORING_ROUTEGUARD_INSTALL = `[agent-event] agent_authoring_install agent_version=1.2.3 attempt_key=${AUTHORING_KEY} cloud_check=routeguard cloud_compatibility=failed compatibility_schema=envelope/1 duration_ms=12 event_schema_version=1 local_validation=passed occurred_at=2026-10-09T12:00:00Z outcome=installed pack_session_key=${AUTHORING_KEY}`
const PRODUCER_AUTHORING_LINES = [
  `[agent-event] agent_authoring_install agent_version=1.2.3 attempt_key=${AUTHORING_KEY} cloud_compatibility=unknown duration_ms=12 event_schema_version=1 failure_class=validation_failed local_validation=failed occurred_at=2026-10-09T12:00:00Z outcome=failed pack_session_key=${AUTHORING_KEY}`,
  AUTHORING_ROUTEGUARD_INSTALL,
  `[agent-event] agent_authoring_install agent_version=1.2.3 attempt_key=${AUTHORING_KEY} cloud_check=routeguard cloud_compatibility=passed compatibility_schema=envelope/1 duration_ms=0 event_schema_version=1 local_validation=passed occurred_at=2026-10-09T12:00:00.123456789Z outcome=replaced pack_session_key=${AUTHORING_KEY}`,
  `[agent-event] agent_authoring_install agent_version=1.0.0 attempt_key=${AUTHORING_KEY} cloud_compatibility=unknown duration_ms=3 event_schema_version=1 failure_class=node_id_conflict local_validation=unknown occurred_at=2026-10-09T12:00:00.5Z outcome=failed pack_session_key=${AUTHORING_KEY}`,
  `[agent-event] agent_authoring_lifecycle agent_version=1.2.3 event_schema_version=1 failure_class=execution_error occurred_at=2026-10-09T12:00:00Z outcome=failed pack_session_key=${AUTHORING_KEY} stage=invoked`,
  `[agent-event] agent_authoring_consent agent_version=1.2.3 event_schema_version=1 occurred_at=2026-10-09T12:00:00Z offer_key=${AUTHORING_KEY} outcome=refused reason=route_changed route=capability_gap stage=mutation`,
  `[agent-event] agent_authoring_consent agent_version=1.2.3 duration_ms=1500 event_schema_version=1 occurred_at=2026-10-09T12:00:00Z offer_key=${AUTHORING_KEY} outcome=allowed pack_session_key=${AUTHORING_KEY} route=capability_gap stage=terminal turn_outcome=cancelled`
]

function hostRelayed(producerLine: string): string {
  return relayed(producerLine.replace(/ agent_version=[^ ]+/, ''))
}

function producerFields(producerLine: string): Record<string, string | number> {
  const [, , ...pairs] = producerLine.replace(/ agent_version=[^ ]+/, '').split(' ')
  return Object.fromEntries(
    pairs.map((pair) => {
      const [key = '', value = ''] = pair.split('=')
      return [key, key === 'duration_ms' ? Number(value) : value]
    })
  )
}

describe('agentTap Local authoring events', () => {
  let captured: Array<{ event: string; ctx: Record<string, unknown> }>
  const context = {
    installation_id: 'inst-1',
    variant: 'desktop',
    release: '1.0.47',
    core_beta_flags: [],
    distribution: 'local',
    deployment: 'local'
  }

  beforeEach(() => {
    captured = []
    _resetProductEventBudgetForTest()
    vi.spyOn(telemetry, 'capture').mockImplementation((event, ctx) => {
      captured.push({ event, ctx: ctx as Record<string, unknown> })
      return true
    })
    vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function ingest(text: string): void {
    createAgentTap({ installationId: 'inst-1', variant: 'desktop', release: '1.0.47' }).ingest(
      text,
      'stderr'
    )
  }

  it('forwards the three producer records with exactly their schema fields', () => {
    ingest(AUTHORING_FIXTURE.map(relayed).join(''))
    expect(captured.map((c) => c.event)).toEqual([...AUTHORING_EVENTS.keys()])
    expect(captured[0]?.ctx).toEqual({
      agent_version: '0.0.1',
      attempt_key: AUTHORING_KEY,
      cloud_compatibility: 'unknown',
      duration_ms: 12,
      event_schema_version: '1',
      failure_class: 'validation_failed',
      local_validation: 'failed',
      occurred_at: '2026-10-09T12:00:00Z',
      outcome: 'failed',
      pack_session_key: AUTHORING_KEY,
      ...context
    })
    expect(captured[1]?.ctx).toEqual({
      agent_version: '0.0.1',
      event_schema_version: '1',
      failure_class: 'execution_error',
      occurred_at: '2026-10-09T12:00:00Z',
      outcome: 'failed',
      pack_session_key: AUTHORING_KEY,
      stage: 'invoked',
      ...context
    })
    expect(captured[2]?.ctx).toEqual({
      agent_version: '0.0.1',
      event_schema_version: '1',
      occurred_at: '2026-10-09T12:00:00Z',
      offer_key: AUTHORING_KEY,
      outcome: 'refused',
      pack_session_key: AUTHORING_KEY,
      reason: 'route_changed',
      route: 'capability_gap',
      stage: 'mutation',
      ...context
    })
  })

  it.each(PRODUCER_AUTHORING_LINES)('forwards the producer line %s', (line) => {
    ingest(hostRelayed(line))
    expect(captured.map((c) => c.event)).toEqual([line.split(' ')[1]])
    expect(captured[0]?.ctx).toEqual({
      ...producerFields(line),
      agent_version: '0.0.1',
      ...context
    })
  })

  it.each(['passed', 'failed', 'unknown'])(
    'forwards an install whose Cloud compatibility verdict is %s',
    (verdict) => {
      ingest(
        hostRelayed(
          AUTHORING_ROUTEGUARD_INSTALL.replace(
            'cloud_compatibility=failed',
            `cloud_compatibility=${verdict}`
          )
        )
      )
      expect(captured[0]?.ctx).toMatchObject({
        cloud_compatibility: verdict,
        cloud_check: 'routeguard',
        compatibility_schema: 'envelope/1'
      })
    }
  )

  it('forwards an install refused for reusing an installed node id', () => {
    ingest(
      relayed(
        AUTHORING_INSTALL.replace(
          'failure_class=validation_failed',
          'failure_class=node_id_conflict'
        )
      )
    )
    expect(captured[0]?.ctx).toMatchObject({ outcome: 'failed', failure_class: 'node_id_conflict' })
  })

  it('forwards the record that closes an offer at turn end', () => {
    ingest(
      relayed(
        AUTHORING_CONSENT.replace(' reason=route_changed', '')
          .replace('stage=mutation', 'stage=terminal turn_outcome=cancelled duration_ms=1500')
          .replace('outcome=refused', 'outcome=allowed')
      )
    )

    expect(captured[0]?.ctx).toMatchObject({
      stage: 'terminal',
      outcome: 'allowed',
      turn_outcome: 'cancelled',
      duration_ms: 1500
    })
  })

  it('forwards a consent refusal that names no offer, without either key', () => {
    ingest(
      relayed(
        AUTHORING_CONSENT.replace(` offer_key=${AUTHORING_KEY}`, '')
          .replace(` pack_session_key=${AUTHORING_KEY}`, '')
          .replace('reason=route_changed', 'reason=no_offer')
      )
    )
    expect(captured.map((c) => c.event)).toEqual(['agent_authoring_consent'])
    expect(captured[0]?.ctx).toMatchObject({ reason: 'no_offer', stage: 'mutation' })
    expect(captured[0]?.ctx).not.toHaveProperty('offer_key')
    expect(captured[0]?.ctx).not.toHaveProperty('pack_session_key')
  })

  it.each([
    ['pack_session_key', THREAD],
    ['pack_session_key', AUTHORING_KEY.toUpperCase()],
    ['pack_session_key', AUTHORING_KEY.slice(1)],
    ['offer_key', 'g'.repeat(64)]
  ])('drops a consent record whose %s is %s', (key, value) => {
    ingest(relayed(AUTHORING_CONSENT.replace(`${key}=${AUTHORING_KEY}`, `${key}=${value}`)))
    expect(captured).toEqual([])
  })

  it('forwards a successful install without the optional failure class', () => {
    ingest(
      relayed(
        AUTHORING_INSTALL.replace(' failure_class=validation_failed', '')
          .replace('outcome=failed', 'outcome=installed')
          .replace('local_validation=failed', 'local_validation=passed')
      )
    )
    expect(captured[0]?.ctx).toMatchObject({ outcome: 'installed', local_validation: 'passed' })
    expect(captured[0]?.ctx).not.toHaveProperty('failure_class')
  })

  it.each([
    ['prompt', 'private'],
    ['path', 'private'],
    ['source', 'private'],
    ['raw_arguments', 'private'],
    ['user_id', 'private'],
    ['thread_id', THREAD],
    ['pack', 'private_pack']
  ])('rejects a well-formed record carrying an extra %s field', (key, value) => {
    for (const line of AUTHORING_FIXTURE) ingest(relayed(`${line} ${key}=${value}`))
    expect(captured).toEqual([])
  })

  it.each([
    ['attempt_key', AUTHORING_KEY.toUpperCase()],
    ['attempt_key', AUTHORING_KEY.slice(1)],
    ['attempt_key', `${AUTHORING_KEY}0`],
    ['pack_session_key', THREAD],
    ['pack_session_key', 'g'.repeat(64)]
  ])('drops an install record whose %s is %s', (key, value) => {
    ingest(relayed(AUTHORING_INSTALL.replace(`${key}=${AUTHORING_KEY}`, `${key}=${value}`)))
    expect(captured).toEqual([])
  })

  it.each([
    [AUTHORING_INSTALL, 'outcome=failed', 'outcome=ok'],
    [AUTHORING_INSTALL, 'local_validation=failed', 'local_validation=maybe'],
    [
      AUTHORING_INSTALL,
      'cloud_compatibility=unknown',
      'cloud_compatibility=diagnostic-that-must-not-be-relayed'
    ],
    [AUTHORING_INSTALL, 'failure_class=validation_failed', 'failure_class=execution_error'],
    [AUTHORING_INSTALL, 'failure_class=validation_failed', 'failure_class=node_conflict'],
    [AUTHORING_ROUTEGUARD_INSTALL, 'cloud_check=routeguard', 'cloud_check=other'],
    [
      AUTHORING_ROUTEGUARD_INSTALL,
      'compatibility_schema=envelope/1',
      'compatibility_schema=envelope/2'
    ],
    [AUTHORING_ROUTEGUARD_INSTALL, 'cloud_compatibility=failed', 'cloud_compatibility=maybe'],
    [AUTHORING_INSTALL, 'duration_ms=12', 'duration_ms=-1'],
    [AUTHORING_INSTALL, 'event_schema_version=1', 'event_schema_version=2'],
    [AUTHORING_INSTALL, 'occurred_at=2026-10-09T12:00:00Z', 'occurred_at=yesterday'],
    [AUTHORING_LIFECYCLE, 'stage=invoked', 'stage=raw_stage'],
    [AUTHORING_LIFECYCLE, 'outcome=failed', 'outcome=installed'],
    [AUTHORING_CONSENT, 'stage=mutation', 'stage=authoring_skill_loaded_somehow'],
    [AUTHORING_CONSENT, 'reason=route_changed', 'reason=unknown'],
    [AUTHORING_CONSENT, 'route=capability_gap', 'route=other']
  ])('drops a record with an invalid verdict: %#', (line, from, to) => {
    ingest(hostRelayed(line.replace(from, to)))
    expect(captured).toEqual([])
  })

  it.each([
    [AUTHORING_INSTALL, 'attempt_key'],
    [AUTHORING_INSTALL, 'pack_session_key'],
    [AUTHORING_INSTALL, 'duration_ms'],
    [AUTHORING_INSTALL, 'cloud_compatibility'],
    [AUTHORING_INSTALL, 'occurred_at'],
    [AUTHORING_LIFECYCLE, 'stage'],
    [AUTHORING_CONSENT, 'outcome']
  ])('drops a record missing a required field: %#', (line, key) => {
    ingest(relayed(line.replace(new RegExp(` ${key}=[^ ]+`), '')))
    expect(captured).toEqual([])
  })

  it('requires the host version stamp on install and lifecycle records, not consent', () => {
    for (const line of AUTHORING_FIXTURE) ingest(`[INFO] ${line}\n`)
    expect(captured.map((c) => c.event)).toEqual(['agent_authoring_consent'])
  })

  it('never reads an authoring record inside the agent’s relayed output', () => {
    ingest(`[INFO] [comfy-agent] ${relayed(AUTHORING_INSTALL)}`)
    expect(captured).toEqual([])
    expect(parseAgentEventLine(relayed(AUTHORING_INSTALL).trimEnd())).toBeNull()
  })

  it('caps install records at 120 and the other authoring records at 600 per hour', () => {
    const tap = createAgentTap({ installationId: 'inst-1' })
    tap.ingest(relayed(AUTHORING_INSTALL).repeat(121), 'stderr')
    tap.ingest(relayed(AUTHORING_CONSENT).repeat(601), 'stderr')
    expect(captured.filter((c) => c.event === 'agent_authoring_install')).toHaveLength(120)
    expect(captured.filter((c) => c.event === 'agent_authoring_consent')).toHaveLength(600)
  })

  it('pins the producer schema to an exact Cloud commit', () => {
    expect(AUTHORING_PRODUCER_SCHEMA).toMatch(
      /^Comfy-Org\/cloud@[0-9a-f]{40}:services\/agent\/internal\/productevents\/stdout\.go$/
    )
  })

  it('keeps authoring events out of the lifecycle vocabulary', () => {
    for (const name of AUTHORING_EVENTS.keys()) {
      expect(ALLOWED_EVENTS.has(name), name).toBe(false)
      expect(PRODUCT_EVENTS.has(name), name).toBe(false)
    }
  })
})

describe('agentTap Local authoring events through telemetry', () => {
  beforeEach(() => {
    process.env['POSTHOG_API_KEY'] = 'test-key'
    process.env['POSTHOG_ENABLED'] = '1'
    telemetry._resetForTest()
    telemetry.initTelemetry({ appVersion: '0.0.0', appEnv: 'test', isPackaged: true })
    _resetProductEventBudgetForTest()
  })

  afterEach(() => {
    telemetry._resetForTest()
    sdkCaptures.length = 0
    delete process.env['POSTHOG_API_KEY']
    delete process.env['POSTHOG_ENABLED']
  })

  const deliveredInstalls = () =>
    (sdkCaptures as Array<{ event: string; properties?: Record<string, unknown> }>).filter(
      (c) => c.event === 'agent_authoring_install'
    )

  it('delivers a host-relayed install record to the collector once consent is granted', () => {
    telemetry.setConsentState('granted')
    telemetry.bindAnonymousId('anon-1', 'anon-1', {})
    createAgentTap({ installationId: 'inst-1' }).ingest(relayed(AUTHORING_INSTALL), 'stderr')
    const [delivered] = deliveredInstalls()
    expect(delivered?.properties).toMatchObject({
      attempt_key: AUTHORING_KEY,
      outcome: 'failed',
      local_validation: 'failed',
      cloud_compatibility: 'unknown',
      deployment: 'local'
    })
    for (const key of ['prompt', 'path', 'source', 'thread_id', 'user_id'])
      expect(delivered?.properties, key).not.toHaveProperty(key)
  })

  it('does not give separate authoring install attempts the same deduplication UUID', () => {
    telemetry.setConsentState('granted')
    telemetry.bindAnonymousId('anon-1', 'anon-1', {})
    const tap = createAgentTap({ installationId: 'inst-1' })
    const secondAttempt = 'b'.repeat(64)
    tap.ingest(relayed(AUTHORING_INSTALL), 'stderr')
    tap.ingest(
      relayed(
        AUTHORING_INSTALL.replace(`attempt_key=${AUTHORING_KEY}`, `attempt_key=${secondAttempt}`)
      ),
      'stderr'
    )

    const delivered = deliveredInstalls()
    expect(delivered.map((call) => call.properties?.['attempt_key'])).toEqual([
      AUTHORING_KEY,
      secondAttempt
    ])
    expect(delivered).toHaveLength(2)
    for (const call of delivered) expect(call).not.toHaveProperty('uuid')
  })

  it.each(['denied', 'undecided'] as const)('delivers nothing while consent is %s', (state) => {
    telemetry.setConsentState(state)
    telemetry.bindAnonymousId('anon-1', 'anon-1', {})
    createAgentTap({ installationId: 'inst-1' }).ingest(
      AUTHORING_FIXTURE.map(relayed).join(''),
      'stderr'
    )
    expect(sdkCaptures.filter((c) => c.event.startsWith('agent_authoring_'))).toEqual([])
  })
})

const STARTUP_FIXTURE = fs
  .readFileSync(path.join(__dirname, 'fixtures', 'agent-startup-events.txt'), 'utf8')
  .trimEnd()
  .split('\n')
const STARTUP_OPERATIONS_FIXTURE = fs
  .readFileSync(path.join(__dirname, 'fixtures', 'agent-startup-operations.txt'), 'utf8')
  .trim()
  .split('\n')
const STARTUP_FILES_FIXTURE = fs
  .readFileSync(path.join(__dirname, 'fixtures', 'agent-startup-files.txt'), 'utf8')
  .trim()
  .split('\n')
const STARTUP_STEP_IDS = fs
  .readFileSync(path.join(__dirname, 'fixtures', 'agent-startup-step-ids.txt'), 'utf8')
  .trim()
  .split('\n')

describe('agentTap startup records', () => {
  let captured: Array<{ event: string; ctx: Record<string, unknown> }>

  beforeEach(() => {
    captured = []
    vi.spyOn(telemetry, 'emit').mockImplementation((event, ctx) => {
      captured.push({ event, ctx: ctx as Record<string, unknown> })
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function ingest(lines: string[]): void {
    createAgentTap({ installationId: 'inst-1' }).ingest(
      lines.map((line) => `\u001b[32m[INFO]\u001b[0m ${line}\r\n`).join(''),
      'stderr'
    )
  }

  function fields(line: string): Record<string, unknown> {
    ingest([line])
    expect(captured, line).toHaveLength(1)
    const ctx = { ...captured[0]?.ctx }
    for (const key of ['installation_id', 'variant', 'release', 'core_beta_flags']) delete ctx[key]
    captured = []
    return ctx
  }

  it('knows every step id the agent reports, plus init and other', () => {
    expect([...STARTUP_STEPS].sort()).toEqual([...STARTUP_STEP_IDS, 'init', 'other'].sort())
  })

  it('forwards every fixture record with its typed fields', () => {
    ingest(STARTUP_FIXTURE)
    expect(captured.map((c) => c.event)).toEqual(
      STARTUP_FIXTURE.map((line) => `comfy.platform.comfyui.agent.${line.split(' ')[1]}`)
    )
    expect(captured[1]?.ctx).toMatchObject({
      step: 'cli_provision',
      outcome: 'degraded',
      duration_ms: 30500,
      reason: 'network_error'
    })
    expect(captured[4]?.ctx).toMatchObject({ step: 'object_info', reason: 'timeout' })
    expect(captured[6]?.ctx).toMatchObject({
      step: 'sandbox_config',
      reason: 'permission_denied',
      op: 'resolve_open',
      win_error: 5
    })
    expect(captured[7]?.ctx).toMatchObject({
      step: 'sandbox_config',
      reason: 'unreadable_link',
      op: 'resolve_open',
      win_error: 5
    })
    expect(captured[9]?.ctx).toMatchObject({
      step: 'open_data_dir',
      reason: 'permission_denied',
      op: 'open',
      file: 'agent.lock',
      win_error: 5
    })
    expect(captured[11]?.ctx).toMatchObject({ duration_ms: 41000, node_version: 'v22.11.0' })
  })

  it('knows every diagnostic operation and agent file the host forwards', () => {
    expect([...STARTUP_OPERATIONS].sort()).toEqual([...STARTUP_OPERATIONS_FIXTURE].sort())
    expect([...STARTUP_FILES].sort()).toEqual([...STARTUP_FILES_FIXTURE].sort())
  })

  it('reports a diagnostic value it does not know as unknown, and drops a bad error number', () => {
    expect(
      fields('[agent-event] startup_failed step=listen reason=unknown op=CreateProcessW file=x.txt')
    ).toEqual({ step: 'listen', reason: 'unknown', op: 'unknown', file: 'unknown' })
    ingest(['[agent-event] startup_failed step=listen reason=unknown win_error=-5'])
    expect(captured, 'a negative error number is not one').toEqual([])
    ingest(['[agent-event] startup_failed step=listen reason=unknown win_error=4294967296'])
    expect(captured, 'a Win32 error number fits in 32 bits').toEqual([])
    ingest(['[agent-event] startup_failed step=listen reason=unknown win_error=4294967295'])
    expect(captured[0]?.ctx).toMatchObject({ win_error: 0xffffffff })
  })

  it('types the host lifecycle fields', () => {
    expect(
      fields(
        '[agent-event] agent_starting agent_version=0.1.0 attempt=2 python_arch=amd64 python_version=3.12.4'
      )
    ).toEqual({
      agent_version: '0.1.0',
      attempt: 2,
      python_arch: 'amd64',
      python_version: '3.12.4'
    })
    expect(
      fields(
        '[agent-event] agent_started duration_ms=4100 agent_version=0.1.0 startup_ms=3900 crdt=on cli=provisioned comfyui=found comfyui_found_by=explicit comfyui_match=mismatch shell=off sandbox=appcontainer assets=enabled'
      )
    ).toEqual({
      duration_ms: 4100,
      agent_version: '0.1.0',
      startup_ms: 3900,
      crdt: 'on',
      cli: 'provisioned',
      comfyui: 'found',
      comfyui_found_by: 'explicit',
      comfyui_match: 'mismatch',
      shell: 'off',
      sandbox: 'appcontainer',
      assets: 'enabled'
    })
    expect(
      fields('[agent-event] agent_exited code=2 uptime_ms=812 ready=false crash=panic')
    ).toEqual({
      code: 2,
      uptime_ms: 812,
      ready: false,
      crash: 'panic'
    })
    expect(fields('[agent-event] agent_orphans_stopped count=2')).toEqual({ count: 2 })
    expect(fields('[agent-event] package_missing missing=comfy_cli_and_node')).toEqual({
      missing: 'comfy_cli_and_node'
    })
    expect(fields('[agent-event] startup_failed step=init reason=config_invalid')).toEqual({
      step: 'init',
      reason: 'config_invalid'
    })
  })

  it('reports a state value it does not know as unknown, keeping the event', () => {
    expect(fields('[agent-event] startup_step step=new_step outcome=great duration_ms=5')).toEqual({
      step: 'unknown',
      outcome: 'unknown',
      duration_ms: 5
    })
  })

  it('drops an event whose count is negative or whose version is not one', () => {
    ingest([
      '[agent-event] agent_exited uptime_ms=-1',
      '[agent-event] agent_orphans_stopped count=-3',
      '[agent-event] agent_starting python_version=three'
    ])
    expect(captured).toEqual([])
  })

  it('never lets a line set the platform or arch Desktop attaches itself', () => {
    expect(fields('[agent-event] agent_starting attempt=1 platform=x arch=y')).toEqual({
      attempt: 1
    })
  })
})

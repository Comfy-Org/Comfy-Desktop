import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import os from 'os'
import path from 'path'

vi.mock('electron', () => ({
  app: {
    getPath: () => path.join(os.tmpdir(), 'launcher-test'),
    isPackaged: false,
    on: () => {}
  },
  BrowserWindow: { getAllWindows: () => [] }
}))

const { createExecutionTap } = await import('./executionTap')
const telemetry = await import('./telemetry')
const installations = await import('../installations')

describe('executionTap', () => {
  let captured: Array<{ event: string; ctx: Record<string, unknown> }>

  beforeEach(() => {
    captured = []
    vi.spyOn(telemetry, 'getConsentState').mockReturnValue('granted')
    vi.spyOn(telemetry, 'emit').mockImplementation((event, ctx) => {
      captured.push({ event, ctx: ctx as Record<string, unknown> })
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('first generation', () => {
    const installationId = 'inst-1'
    const installation = {
      id: installationId,
      name: 'Local',
      sourceId: 'standalone',
      installPath: 'build',
      createdAt: '2026-12-01T00:00:00Z'
    }
    const finished = '[INFO] got prompt\n[INFO] Prompt executed in 0.25 seconds\n'
    const first = 'comfy.platform.execution.first_completed'
    const settled = () => new Promise<void>((resolve) => setImmediate(resolve))

    beforeEach(() => {
      vi.spyOn(installations, 'get').mockResolvedValue(installation)
      vi.spyOn(installations, 'update').mockResolvedValue(installation)
      vi.spyOn(telemetry, 'registerPersonPropertiesOnce').mockImplementation(() => {})
    })

    it('accepts the first confirmed success after errors, a cancellation and an unavailable server', async () => {
      const checkCompletedJob = vi
        .fn<() => Promise<boolean>>()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockRejectedValueOnce(new Error('unavailable'))
        .mockResolvedValue(true)
      const tap = createExecutionTap({
        installationId,
        checkCompletedJob,
        variant: 'cpu',
        release: 'stable'
      })
      tap.ingest(
        'got prompt\nFailed to validate prompt for output 3:\n* LoadImage 2:\ninvalid prompt\n',
        'stderr'
      )
      await settled()
      expect(checkCompletedJob).not.toHaveBeenCalled()
      for (const detail of [
        '[ERROR] Traceback (most recent call last):\nNotADirectoryError: blocked\n\n',
        '[INFO] Processing interrupted\n',
        ''
      ]) {
        tap.ingest(`[INFO] got prompt\n${detail}[INFO] Prompt executed in 0.25 seconds\n`, 'stderr')
        await settled()
        expect(installations.update).not.toHaveBeenCalled()
        expect(telemetry.registerPersonPropertiesOnce).not.toHaveBeenCalled()
        expect(captured.map(({ event }) => event)).not.toContain(first)
      }

      tap.ingest(finished, 'stdout')
      await settled()
      tap.ingest(finished, 'stderr')
      await settled()
      tap.flushSummary()
      expect(checkCompletedJob).toHaveBeenCalledTimes(4)
      expect(installations.update).toHaveBeenCalledOnce()
      const { ctx } = captured.find(({ event }) => event === first)!
      expect(ctx).toMatchObject({
        installation_id: installationId,
        variant: 'cpu',
        release: 'stable',
        deployment: 'local',
        session_kind: 'normal',
        first_run_at: expect.any(String)
      })
      expect(installations.update).toHaveBeenCalledWith(installationId, {
        firstRunAt: ctx.first_run_at
      })
      expect(telemetry.registerPersonPropertiesOnce).toHaveBeenCalledExactlyOnceWith({
        first_generation_at: ctx.first_run_at
      })
      expect(captured.filter(({ event }) => event === first)).toHaveLength(1)
      expect(captured.at(-1)?.ctx).toMatchObject({
        started_count: 6,
        completed_count: 5,
        error_count: 2
      })
    })

    it('recognizes long jobs without changing the legacy seconds counter or trusting the log', async () => {
      const checkCompletedJob = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
      const tap = createExecutionTap({ installationId, checkCompletedJob })
      tap.ingest('[INFO] Prompt executed in 00:10:01\n', 'stderr')
      await settled()
      expect(installations.update).not.toHaveBeenCalled()
      tap.ingest('\u001b[32m[INFO]\u001b[0m \u001b[32mPrompt executed in 01:', 'stderr')
      tap.ingest('12:23\u001b[0m\n', 'stderr')
      await settled()
      tap.flushSummary()
      expect(captured.map(({ event }) => event)).toEqual([
        first,
        'comfy.platform.execution.session_summary'
      ])
      expect(captured.at(-1)?.ctx.completed_count).toBe(0)
    })

    it('coalesces overlapping wakeups and rechecks when the first snapshot missed the success', async () => {
      const snapshot = Promise.withResolvers<boolean>()
      const checkCompletedJob = vi
        .fn()
        .mockReturnValueOnce(snapshot.promise)
        .mockResolvedValue(true)
      const tap = createExecutionTap({ installationId, checkCompletedJob })
      tap.ingest(finished, 'stdout')
      await settled()
      tap.ingest(finished.repeat(100), 'stderr')
      await settled()
      expect(checkCompletedJob).toHaveBeenCalledOnce()
      snapshot.resolve(false)
      await settled()
      expect(checkCompletedJob).toHaveBeenCalledTimes(2)
      expect(captured.map(({ event }) => event)).toEqual([first])
    })

    it('ignores a late result after shutdown and allows the next session to confirm a job', async () => {
      const snapshot = Promise.withResolvers<boolean>()
      const tap = createExecutionTap({ installationId, checkCompletedJob: () => snapshot.promise })
      tap.ingest(finished, 'stdout')
      await settled()
      tap.flushSummary()
      snapshot.resolve(true)
      await settled()
      expect(installations.update).not.toHaveBeenCalled()
      createExecutionTap({ installationId, checkCompletedJob: async () => true }).ingest(
        finished,
        'stdout'
      )
      await settled()
      expect(captured.map(({ event }) => event)).toEqual([
        'comfy.platform.execution.session_summary',
        first
      ])
    })

    it('does no checks for performance tests, unmanaged sessions or builds with a prior stamp', async () => {
      const checkCompletedJob = vi.fn().mockResolvedValue(true)
      createExecutionTap({
        installationId,
        sessionKind: 'performance_test',
        checkCompletedJob
      }).ingest(finished, 'stdout')
      createExecutionTap({ installationId }).ingest(finished, 'stdout')
      await settled()
      expect(installations.get).not.toHaveBeenCalled()
      vi.mocked(installations.get).mockResolvedValue({
        ...installation,
        firstRunAt: '2026-12-01T00:00:00Z'
      })
      const tap = createExecutionTap({ installationId, checkCompletedJob })
      tap.ingest(finished, 'stdout')
      await settled()
      tap.ingest(finished, 'stdout')
      await settled()
      expect(installations.get).toHaveBeenCalledOnce()
      expect(checkCompletedJob).not.toHaveBeenCalled()
      expect(installations.update).not.toHaveBeenCalled()
      expect(captured).toEqual([])
    })
  })

  it('aggregates starts and completions into the session summary', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest('got prompt\ngot prompt\nPrompt executed in 12.5 seconds\n', 'stdout')
    tap.flushSummary()

    expect(captured.map((c) => c.event)).not.toContain('comfy.platform.execution.started')
    expect(captured.map((c) => c.event)).not.toContain('comfy.platform.execution.completed')
    const summary = captured.find((c) => c.event === 'comfy.platform.execution.session_summary')
    expect(summary!.ctx).toMatchObject({
      installation_id: 'inst-1',
      started_count: 2,
      completed_count: 1
    })
  })

  it('tags every event with the session kind it was given, normal by default', () => {
    createExecutionTap({ installationId: 'inst-1', sessionKind: 'performance_test' }).flushSummary()
    createExecutionTap({ installationId: 'inst-2' }).flushSummary()

    expect(captured.map((c) => [c.ctx.installation_id, c.ctx.session_kind])).toEqual([
      ['inst-1', 'performance_test'],
      ['inst-2', 'normal']
    ])
  })

  it('emits validation_failed errors with the reason lines as the message', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Failed to validate prompt for output 42:',
        '* CheckpointLoaderSimple 4:',
        "  - Value not in list: ckpt_name: 'missing.ckpt' not in ['real.safetensors']",
        'Something else entirely'
      ].join('\n') + '\n',
      'stdout'
    )
    const err = captured.find((c) => c.event === 'comfy.platform.execution.error')
    expect(err).toBeDefined()
    expect(err!.ctx).toMatchObject({
      error_class: 'validation_failed',
      error_bucket: 'validation',
      node_id: '42'
    })
    expect(String(err!.ctx.error_message)).toContain('Value not in list')
    expect(String(err!.ctx.error_signature)).toContain('validation_failed|')
  })

  it('defers the validation error until the block ends and flushes on exit', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest('Failed to validate prompt for output 7:\n', 'stdout')
    expect(captured.filter((c) => c.event === 'comfy.platform.execution.error')).toHaveLength(0)
    tap.flushSummary()
    const err = captured.find((c) => c.event === 'comfy.platform.execution.error')
    expect(err!.ctx).toMatchObject({ error_class: 'validation_failed', node_id: '7' })
  })

  it('parses current ComfyUI log lines carrying a colored [LEVEL] prefix', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest('\u001b[32m[INFO]\u001b[0m got prompt\n', 'stdout')
    tap.ingest('\u001b[32m[INFO]\u001b[0m Prompt executed in 7.78 seconds\n', 'stdout')
    tap.ingest(
      '\u001b[1m\u001b[31m[ERROR]\u001b[0m Failed to validate prompt for output 9:\n',
      'stdout'
    )
    tap.flushSummary()

    const summary = captured.find((c) => c.event === 'comfy.platform.execution.session_summary')
    expect(summary!.ctx).toMatchObject({ started_count: 1, completed_count: 1, error_count: 1 })
    const err = captured.find((c) => c.event === 'comfy.platform.execution.error')
    expect(err!.ctx).toMatchObject({ error_class: 'validation_failed', node_id: '9' })
  })

  it('stops reporting a repeating error after 10, but still counts it and reports new ones', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    const raise = (line: string) =>
      tap.ingest(`Traceback (most recent call last):\n${line}\n\n`, 'stderr')
    for (let i = 0; i < 25; i++) raise('RuntimeError: boom')
    raise('KeyError: other')
    tap.flushSummary()

    const errors = captured.filter((c) => c.event === 'comfy.platform.execution.error')
    expect(errors.map((c) => c.ctx.error_class)).toEqual([
      ...Array<string>(10).fill('RuntimeError'),
      'KeyError'
    ])
    expect(errors.at(-1)!.ctx.error_count).toBe(26)
    const summary = captured.find((c) => c.event === 'comfy.platform.execution.session_summary')
    expect(summary!.ctx).toMatchObject({ error_count: 26, suppressed_error_count: 15 })
  })

  it('keeps the full repeat cap for errors raised before consent is granted', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    const raise = (times: number) => {
      for (let i = 0; i < times; i++) {
        tap.ingest('Traceback (most recent call last):\nRuntimeError: boom\n\n', 'stderr')
      }
    }
    vi.mocked(telemetry.getConsentState).mockReturnValue('denied')
    raise(20)
    captured.length = 0
    vi.mocked(telemetry.getConsentState).mockReturnValue('granted')
    raise(20)

    expect(captured).toHaveLength(10)
  })

  it('captures Python tracebacks from stderr and emits a single error', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        '  File "main.py", line 10, in <module>',
        '    raise RuntimeError("boom")',
        'RuntimeError: boom',
        '',
        'next-line'
      ].join('\n'),
      'stderr'
    )
    const errs = captured.filter((c) => c.event === 'comfy.platform.execution.error')
    expect(errs.length).toBe(1)
    expect(errs[0]!.ctx).toMatchObject({ error_class: 'RuntimeError' })
  })

  it('recognizes exceptions from uppercase module packages like PIL', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        '  File "nodes.py", line 5, in load_image',
        '    img = Image.open(path)',
        "PIL.UnidentifiedImageError: cannot identify image file 'x.png'",
        '',
        'next-line'
      ].join('\n'),
      'stderr'
    )
    const errs = captured.filter((c) => c.event === 'comfy.platform.execution.error')
    expect(errs.length).toBe(1)
    expect(errs[0]!.ctx).toMatchObject({ error_class: 'PIL.UnidentifiedImageError' })
  })

  it('emits one error using the outer exception in chained Python tracebacks', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        '  File "a.py", line 1, in <module>',
        '    raise ValueError("inner")',
        'ValueError: inner',
        '',
        'During handling of the above exception, another exception occurred:',
        '',
        'Traceback (most recent call last):',
        '  File "b.py", line 2, in <module>',
        '    raise RuntimeError("outer")',
        'RuntimeError: outer',
        '',
        'next-line'
      ].join('\n'),
      'stderr'
    )
    const errs = captured.filter((c) => c.event === 'comfy.platform.execution.error')
    const classes = errs.map((e) => e.ctx['error_class'])
    expect(classes).toEqual(['RuntimeError'])
    expect(String(errs[0]!.ctx.error_traceback)).toContain('ValueError: inner')
  })

  it('does not emit an inner exception when a chain marker is split across chunks', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        '  File "a.py", line 1, in <module>',
        'ValueError: inner',
        ''
      ].join('\n'),
      'stderr'
    )
    tap.ingest('During handling of the above excep', 'stderr')
    tap.ingest(
      [
        'tion, another exception occurred:',
        '',
        'Traceback (most recent call last):',
        '  File "b.py", line 2, in <module>',
        'RuntimeError: outer'
      ].join('\n'),
      'stderr'
    )
    tap.flushSummary()

    const errors = captured.filter((entry) => entry.event === 'comfy.platform.execution.error')
    expect(errors).toHaveLength(1)
    expect(errors[0]!.ctx.error_class).toBe('RuntimeError')
  })

  it('emits separate errors for independent tracebacks', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        '  File "a.py", line 1, in <module>',
        'ValueError: first',
        '',
        'Traceback (most recent call last):',
        '  File "b.py", line 2, in <module>',
        'RuntimeError: second'
      ].join('\n'),
      'stderr'
    )
    tap.flushSummary()

    const errors = captured.filter((entry) => entry.event === 'comfy.platform.execution.error')
    expect(errors.map((entry) => entry.ctx.error_class)).toEqual(['ValueError', 'RuntimeError'])
  })

  it('separates adjacent independent tracebacks without a blank line', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        'ValueError: first',
        'Traceback (most recent call last):',
        'RuntimeError: second'
      ].join('\n'),
      'stderr'
    )
    tap.flushSummary()

    const errors = captured.filter((entry) => entry.event === 'comfy.platform.execution.error')
    expect(errors.map((entry) => entry.ctx.error_class)).toEqual(['ValueError', 'RuntimeError'])
  })

  it('ends a chain before a later independent traceback', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        'ValueError: inner',
        '',
        'During handling of the above exception, another exception occurred:',
        '',
        'Traceback (most recent call last):',
        'RuntimeError: outer',
        '',
        'Traceback (most recent call last):',
        'OSError: independent'
      ].join('\n'),
      'stderr'
    )
    tap.flushSummary()

    const errors = captured.filter((entry) => entry.event === 'comfy.platform.execution.error')
    expect(errors.map((entry) => entry.ctx.error_class)).toEqual(['RuntimeError', 'OSError'])
  })

  it('scrubs PII (Windows user paths) from traceback error messages', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        '  File "C:\\Users\\alice\\stuff.py", line 10, in foo',
        '    open("bad")',
        "FileNotFoundError: [Errno 2] No such file: 'C:\\Users\\alice\\bad'",
        '',
        'next-line'
      ].join('\n'),
      'stderr'
    )
    const errs = captured.filter((c) => c.event === 'comfy.platform.execution.error')
    expect(errs.length).toBe(1)
    const message = String(errs[0]!.ctx.error_message)
    expect(message).not.toContain('alice')
    expect(message).toContain('[REDACTED]')
  })

  it('flushSummary drains a pending traceback so errors are not lost on exit', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        '  File "x.py", line 9, in y',
        'KeyError: missing'
      ].join('\n') + '\n',
      'stderr'
    )
    expect(captured.filter((c) => c.event === 'comfy.platform.execution.error')).toHaveLength(0)
    tap.flushSummary()
    expect(captured.filter((c) => c.event === 'comfy.platform.execution.error')).toHaveLength(1)
    expect(
      captured.filter((c) => c.event === 'comfy.platform.execution.session_summary')
    ).toHaveLength(1)
  })

  it('recognizes SystemExit and keeps a bounded traceback suffix', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    const frames = Array.from({ length: 300 }, (_, i) => `  File "frame${i}.py", line ${i}`)
    tap.ingest(
      ['Traceback (most recent call last):', ...frames, 'SystemExit: 2'].join('\n'),
      'stderr'
    )
    tap.flushSummary()
    const error = captured.find((entry) => entry.event === 'comfy.platform.execution.error')
    expect(error?.ctx.error_class).toBe('SystemExit')
    expect(String(error?.ctx.error_traceback).length).toBeLessThanOrEqual(16 * 1024)
    expect(String(error?.ctx.error_traceback)).toContain('SystemExit: 2')
  })

  it('recognizes traceback exceptions without a conventional class suffix', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      ['Traceback (most recent call last):', '  File "node.py", line 1', 'Boom: failed'].join('\n'),
      'stderr'
    )
    tap.flushSummary()

    const error = captured.find((entry) => entry.event === 'comfy.platform.execution.error')
    expect(error?.ctx.error_message).toBe('Boom: failed')
  })

  it('flushSummary parses a final line written without a trailing newline', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest(
      [
        'Traceback (most recent call last):',
        '  File "z.py", line 3, in run',
        '    raise KeyError("gone")',
        'KeyError: gone'
      ].join('\n'),
      'stderr'
    )
    expect(captured.filter((c) => c.event === 'comfy.platform.execution.error')).toHaveLength(0)
    tap.flushSummary()
    const errs = captured.filter((c) => c.event === 'comfy.platform.execution.error')
    expect(errs).toHaveLength(1)
    expect(errs[0]!.ctx).toMatchObject({ error_class: 'KeyError' })
  })

  it('flushSummary captures a validation reason line written without a trailing newline', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest('Failed to validate prompt for output 3:\n', 'stdout')
    tap.ingest("  - Value not in list: ckpt_name: 'x' not in ['y']", 'stdout')
    tap.flushSummary()
    const err = captured.find((c) => c.event === 'comfy.platform.execution.error')
    expect(err!.ctx).toMatchObject({ error_class: 'validation_failed', node_id: '3' })
    expect(String(err!.ctx.error_message)).toContain('Value not in list')
  })

  it('retains error wall-clock tracking after many unpaired starts', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    for (let i = 0; i < 1000; i++) tap.ingest('got prompt\n', 'stdout')
    tap.ingest(
      ['Traceback (most recent call last):', 'RuntimeError: boom', '', 'next-line'].join('\n'),
      'stderr'
    )
    const error = captured.find((c) => c.event === 'comfy.platform.execution.error')
    expect(typeof error!.ctx.wall_clock_ms).toBe('number')
  })

  it('emits a session_summary on flush even when nothing was captured', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.flushSummary()
    const summary = captured.find((c) => c.event === 'comfy.platform.execution.session_summary')
    expect(summary).toBeDefined()
    expect(summary!.ctx).toMatchObject({
      installation_id: 'inst-1',
      started_count: 0,
      completed_count: 0,
      error_count: 0
    })
  })

  it('handles split chunks at line boundaries', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest('got pro', 'stdout')
    tap.ingest('mpt\nPrompt executed in 2 seconds\n', 'stdout')
    tap.flushSummary()
    const summary = captured.find((c) => c.event === 'comfy.platform.execution.session_summary')
    expect(summary!.ctx).toMatchObject({ started_count: 1, completed_count: 1 })
  })

  it('redacts Bearer tokens and api keys from traceback messages (secret scrub)', () => {
    const bearer = 'Bearer ' + 'a'.repeat(30)
    const apiKey = 's' + 'k-' + 'a'.repeat(24)
    const tap = createExecutionTap({ installationId: 'inst-1' })
    const tracebackLines = [
      'Traceback (most recent call last):',
      '  File ' + JSON.stringify('x.py') + ', line 1, in <module>',
      '    raise RuntimeError(' +
        JSON.stringify(bearer + ' was rejected, ' + apiKey + ' also bad') +
        ')',
      'RuntimeError: ' + bearer + ' was rejected, ' + apiKey + ' also bad',
      '',
      'next-line'
    ]
    tap.ingest(tracebackLines.join('\n'), 'stderr')
    const err = captured.find((c) => c.event === 'comfy.platform.execution.error')
    expect(err).toBeDefined()
    const msg = String(err!.ctx['error_message'])
    expect(msg).toContain('Bearer ' + '[' + 'REDACTED' + ']')
    expect(msg).not.toContain('a'.repeat(30))
    expect(msg).not.toContain(apiKey)
    expect(msg).toContain('[' + 'REDACTED' + ']')
  })

  it('stamps the launch-injected core beta flags onto every emitted event', () => {
    const tap = createExecutionTap({
      installationId: 'inst-1',
      coreBetaFlags: ['--enable-assets']
    })
    tap.ingest('got prompt\nPrompt executed in 1.0 seconds\n', 'stdout')
    tap.flushSummary()

    expect(captured.length).toBeGreaterThan(0)
    for (const { ctx } of captured) {
      expect(ctx['core_beta_flags']).toEqual(['--enable-assets'])
    }
  })

  it('reports an empty core beta list when the launch injected nothing', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest('got prompt\nPrompt executed in 1.0 seconds\n', 'stdout')
    tap.flushSummary()

    const summary = captured.find((c) => c.event === 'comfy.platform.execution.session_summary')
    expect(summary!.ctx['core_beta_flags']).toEqual([])
  })
  it('stamps the Core commit and version label onto every emitted event', () => {
    const tap = createExecutionTap({
      installationId: 'inst-1',
      coreCommit: '61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
      coreVersionLabel: 'v0.37.0+15'
    })
    tap.ingest('got prompt\nPrompt executed in 1.0 seconds\n', 'stdout')
    tap.flushSummary()

    expect(captured.length).toBeGreaterThan(0)
    for (const { ctx } of captured) {
      expect(ctx['core_commit']).toBe('61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4')
      expect(ctx['core_version_label']).toBe('v0.37.0+15')
    }
  })

  it('reports a null Core commit and label when the launch could not name them', () => {
    const tap = createExecutionTap({ installationId: 'inst-1' })
    tap.ingest('got prompt\nPrompt executed in 1.0 seconds\n', 'stdout')
    tap.flushSummary()

    const summary = captured.find((c) => c.event === 'comfy.platform.execution.session_summary')
    expect(summary!.ctx).toMatchObject({ core_commit: null, core_version_label: null })
  })
})

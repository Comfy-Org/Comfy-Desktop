import { describe, expect, it } from 'vitest'

import {
  isDatadogMirroredEvent,
  stripDatadogDroppedKeys,
  DATADOG_DROPPED_CONTEXT_KEYS
} from './datadogMirroredEvents'

describe('isDatadogMirroredEvent', () => {
  it('keeps the same mirror policy for the pinned renderer', () => {
    expect(isDatadogMirroredEvent('comfy.desktop.auth.session_sign_in')).toBe(true)
    expect(isDatadogMirroredEvent('comfy.desktop.auth.sign_in_started')).toBe(false)
  })

  it('mirrors boot_failed and boot_completed but not boot_started', () => {
    expect(isDatadogMirroredEvent('comfy.platform.comfyui.boot_failed')).toBe(true)
    expect(isDatadogMirroredEvent('comfy.platform.comfyui.asset_scan_error')).toBe(true)
    expect(isDatadogMirroredEvent('comfy.platform.comfyui.boot_completed')).toBe(true)
    expect(isDatadogMirroredEvent('comfy.platform.comfyui.boot_started')).toBe(false)
  })

  it.each([
    ['comfy.platform.session.started', true],
    ['comfy.platform.app.unclean_exit', true],
    ['comfy.platform.app.crash_dumps_found', true],
    ['comfy.platform.install.completed', true],
    ['comfy.platform.app_update.install_outcome', true],
    ['comfy.platform.telemetry.relay_dropped', true],
    ['comfy.platform.session.ended', false],
    ['comfy.platform.app_update.install_triggered', false]
  ])('mirrors the health denominator %s: %s', (name, mirrored) => {
    expect(isDatadogMirroredEvent(name)).toBe(mirrored)
  })

  it('mirrors view_token_mint_failed but not view_token_minted', () => {
    expect(isDatadogMirroredEvent('comfy.platform.auth.view_token_mint_failed')).toBe(true)
    expect(isDatadogMirroredEvent('comfy.platform.auth.view_token_minted')).toBe(false)
  })

  it('mirrors workspace_switch_browser but not workspace_switch', () => {
    expect(isDatadogMirroredEvent('comfy.platform.auth.workspace_switch_browser')).toBe(true)
    expect(isDatadogMirroredEvent('comfy.platform.auth.workspace_returned_to_anchor')).toBe(true)
    expect(isDatadogMirroredEvent('comfy.platform.auth.mint_scope_not_granted')).toBe(true)
    expect(isDatadogMirroredEvent('comfy.platform.auth.workspace_switch')).toBe(false)
  })

  it('mirrors install.not_started but not install.dispatched', () => {
    expect(isDatadogMirroredEvent('comfy.platform.install.not_started')).toBe(true)
    expect(isDatadogMirroredEvent('comfy.platform.install.dispatched')).toBe(false)
  })

  it.each([
    ['comfy.platform.auth.host_sign_in', true],
    ['comfy.platform.auth.sign_in_failed', true],
    ['comfy.platform.auth.signed_out', true],
    ['comfy.platform.auth.expired_grant_rejected', true],
    ['comfy.platform.auth.grant_revocation', true],
    ['comfy.platform.auth.partner_node_token_failed', true],
    ['comfy.platform.auth.partner_node_token_issued', false],
    ['comfy.platform.auth.session_sign_in', true],
    ['comfy.platform.auth.grant_refresh_failed', true],
    ['comfy.platform.auth.grant_refresh_recovered', true],
    ['comfy.platform.auth.workspace_token_mint_failed', true],
    ['comfy.platform.auth.stored_session_failed', true],
    ['comfy.platform.auth.stored_session_restored', false],
    ['comfy.platform.auth.view_token_refused', true],
    ['comfy.platform.auth.view_sign_in_required', true],
    ['comfy.platform.auth.sign_in_started', false]
  ])('mirrors %s: %s', (name, mirrored) => {
    expect(isDatadogMirroredEvent(name)).toBe(mirrored)
  })

  it.each([
    ['comfy.platform.comfyui.agent.startup_failed', true],
    ['comfy.platform.comfyui.agent.startup_stalled', true],
    ['comfy.platform.comfyui.agent.health_check_failed', true],
    ['comfy.platform.comfyui.agent.agent_error', true],
    ['comfy.platform.comfyui.agent.document_host_degraded', true],
    ['comfy.platform.comfyui.agent.startup_step', false],
    ['comfy.platform.comfyui.agent.agent_started', false]
  ])('mirrors %s: %s', (name, mirrored) => {
    expect(isDatadogMirroredEvent(name)).toBe(mirrored)
  })

  it('returns false for unknown event names', () => {
    expect(isDatadogMirroredEvent('comfy.platform.not.a.real.event')).toBe(false)
  })

  const ASSETS_ERROR_EVENTS = [
    'comfy.platform.comfyui.assets.scanner.hash_failed',
    'comfy.platform.comfyui.assets.scanner.enrich_failed',
    'comfy.platform.comfyui.assets.scanner.fast_scan_failed',
    'comfy.platform.comfyui.assets.scanner.temp_sync_failed',
    'comfy.platform.comfyui.assets.scanner.mark_missing_failed',
    'comfy.platform.comfyui.assets.scanner.stat_failed',
    'comfy.platform.comfyui.assets.scanner.watch_stat_failed',
    'comfy.platform.comfyui.assets.scanner.watch_spec_failed',
    'comfy.platform.comfyui.assets.scanner.watch_seed_failed',
    'comfy.platform.comfyui.assets.scanner.root_unreachable',
    'comfy.platform.comfyui.assets.scanner.walk_failed',
    'comfy.platform.comfyui.assets.scanner.metadata_failed',
    'comfy.platform.comfyui.assets.seeder.batch_insert_failed',
    'comfy.platform.comfyui.assets.seeder.scan_failed'
  ]

  it('defines exactly fourteen assets error events', () => {
    expect(ASSETS_ERROR_EVENTS).toHaveLength(14)
  })

  it.each(ASSETS_ERROR_EVENTS)('mirrors the assets error event %s', (name) => {
    expect(isDatadogMirroredEvent(name)).toBe(true)
  })

  it('does not mirror seeder.scan_started (volume guard)', () => {
    expect(isDatadogMirroredEvent('comfy.platform.comfyui.assets.seeder.scan_started')).toBe(false)
  })

  it('does not mirror scanner.failure_bucket', () => {
    expect(isDatadogMirroredEvent('comfy.platform.comfyui.assets.scanner.failure_bucket')).toBe(
      false
    )
  })

  it('does not mirror scanner.invalid_mtime', () => {
    expect(isDatadogMirroredEvent('comfy.platform.comfyui.assets.scanner.invalid_mtime')).toBe(
      false
    )
  })
})

describe('stripDatadogDroppedKeys', () => {
  it('drops the large / high-cardinality diagnostic fields', () => {
    const context = {
      installation_id: 'abc',
      error_class: 'RuntimeError',
      error_bucket: 'unknown',
      exit_code: 1,
      signal: null,
      error_message: 'boom',
      error_signature: 'RuntimeError|boom',
      error_tail: 'line1\nline2',
      error_traceback: 'traceback',
      error_stack: 'stack',
      last_stderr: 'noise'
    }
    const out = stripDatadogDroppedKeys(context)
    expect(out).toEqual({
      installation_id: 'abc',
      error_class: 'RuntimeError',
      error_bucket: 'unknown',
      exit_code: 1,
      signal: null
    })
    expect(context.error_message).toBe('boom')
  })

  it('returns the same reference when no dropped keys are present', () => {
    const context = { error_class: 'RuntimeError', error_bucket: 'unknown' }
    expect(stripDatadogDroppedKeys(context)).toBe(context)
  })

  it('drop-list covers exactly the intended free-text / large fields', () => {
    expect([...DATADOG_DROPPED_CONTEXT_KEYS].sort()).toEqual([
      'error_message',
      'error_signature',
      'error_stack',
      'error_tail',
      'error_traceback',
      'last_stderr',
      'shipit_error_tail'
    ])
  })

  it('drops the ShipIt error tail from a mirrored update install outcome', () => {
    const out = stripDatadogDroppedKeys({ outcome: 'failed', shipit_error_tail: 'tail text' })
    expect(out).toEqual({ outcome: 'failed' })
  })
})

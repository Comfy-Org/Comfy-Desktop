import { shellUiEventName } from './shellUiEventName'

export const DATADOG_MIRRORED_EVENT_NAMES: ReadonlySet<string> = new Set([
  'comfy.platform.auth.view_token_mint_failed',
  'comfy.platform.auth.workspace_switch_browser',
  'comfy.platform.auth.workspace_returned_to_anchor',
  'comfy.platform.auth.mint_scope_not_granted',
  'comfy.platform.auth.signed_out',
  'comfy.platform.auth.expired_grant_rejected',
  'comfy.platform.auth.grant_revocation',
  'comfy.platform.auth.partner_node_token_failed',
  'comfy.platform.auth.session_sign_in',
  'comfy.platform.auth.grant_refresh_failed',
  'comfy.platform.auth.grant_refresh_recovered',
  'comfy.platform.auth.workspace_token_mint_failed',
  'comfy.platform.auth.stored_session_failed',
  'comfy.platform.auth.view_token_refused',
  'comfy.platform.auth.view_sign_in_required',

  'comfy.platform.session.started',
  'comfy.platform.workspace.built_in_offline',
  'comfy.platform.workspace.fallback_shown',
  'comfy.platform.workspace.bridge_allowed',
  'comfy.platform.workspace.bridge_refused',
  'comfy.platform.app.unclean_exit',
  'comfy.platform.app.crash_dumps_found',
  'comfy.platform.comfyui.boot_completed',
  'comfy.platform.install.completed',
  'comfy.platform.app_update.install_outcome',
  'comfy.platform.telemetry.relay_dropped',

  'comfy.platform.execution.error',
  'comfy.platform.comfyui.exited',
  'comfy.platform.app_update.error',
  'comfy.platform.install.standalone.error',
  'comfy.platform.install.post_install.error',
  'comfy.platform.install.phase',
  'comfy.platform.install.not_started',
  'comfy.platform.comfyui.boot_failed',
  'comfy.platform.comfyui.asset_scan_error',
  'comfy.platform.migrate.flow.error',
  'comfy.platform.migrate.user_files.error',
  'comfy.platform.migrate.input.error',
  'comfy.platform.migrate.output.error',
  'comfy.platform.migrate.models.error',
  'comfy.platform.snapshot.restore_comfyui_version.error',
  'comfy.platform.snapshot.restore_custom_nodes.error',
  'comfy.platform.snapshot.restore_pip_packages.error',
  'comfy.platform.recovery.failed',
  'comfy.platform.torch_repair.failed',
  'comfy.platform.identity.migrated',
  'comfy.platform.auth.sign_in_failed',
  'comfy.platform.auth.host_sign_in',
  'comfy.platform.telemetry.rate_limited',
  'comfy.platform.telemetry.session_cap_hit',
  'comfy.platform.telemetry.exception_repeats_capped',
  'comfy.platform.pygit2.probe_failed',
  'comfy.platform.pygit2.circuit_broken',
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
  'comfy.platform.comfyui.assets.seeder.scan_failed',
  'comfy.platform.comfyui.agent.startup_failed',
  'comfy.platform.comfyui.agent.startup_stalled',
  'comfy.platform.comfyui.agent.health_check_failed',
  'comfy.platform.comfyui.agent.agent_error',
  'comfy.platform.comfyui.agent.document_host_degraded'
])

export function isDatadogMirroredEvent(eventName: string): boolean {
  return DATADOG_MIRRORED_EVENT_NAMES.has(shellUiEventName(eventName))
}

export const DATADOG_DROPPED_CONTEXT_KEYS: ReadonlySet<string> = new Set([
  'error_message',
  'error_signature',
  'error_tail',
  'error_traceback',
  'error_stack',
  'last_stderr',
  'shipit_error_tail'
])

export function stripDatadogDroppedKeys<T extends Record<string, unknown>>(context: T): T {
  let out: T | null = null
  for (const key of DATADOG_DROPPED_CONTEXT_KEYS) {
    if (key in context) {
      if (!out) out = { ...context }
      delete out[key]
    }
  }
  return out ?? context
}

export const RENDERER_COHORT_CONTEXT_KEYS = [
  'app_version',
  'app_channel',
  'locale',
  'theme',
  'telemetry_enabled',
  'first_use_completed',
  'local_installation_count',
  'has_launched_cloud',
  'has_legacy_install'
] as const

export type RendererCohortContextKey = (typeof RENDERER_COHORT_CONTEXT_KEYS)[number]

export const DATADOG_GLOBAL_CONTEXT_KEYS: ReadonlySet<string> = new Set([
  ...RENDERER_COHORT_CONTEXT_KEYS,
  'renderer_role'
])

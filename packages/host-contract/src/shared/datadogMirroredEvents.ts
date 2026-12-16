const mirroredEvents = [
  'auth.view_token_mint_failed',
  'auth.workspace_switch_browser',
  'auth.workspace_returned_to_anchor',
  'auth.mint_scope_not_granted',
  'auth.signed_out',
  'auth.expired_grant_rejected',
  'auth.grant_revocation',
  'auth.partner_node_token_failed',
  'auth.session_sign_in',
  'auth.grant_refresh_failed',
  'auth.grant_refresh_recovered',
  'auth.workspace_token_mint_failed',
  'auth.stored_session_failed',
  'auth.view_token_refused',
  'auth.view_sign_in_required',

  'session.started',
  'workspace.built_in_offline',
  'workspace.fallback_shown',
  'workspace.bridge_allowed',
  'workspace.bridge_refused',
  'app.unclean_exit',
  'app.crash_dumps_found',
  'comfyui.boot_completed',
  'install.completed',
  'app_update.install_outcome',
  'telemetry.relay_dropped',

  'execution.error',
  'comfyui.exited',
  'app_update.error',
  'install.standalone.error',
  'install.post_install.error',
  'install.phase',
  'install.not_started',
  'comfyui.boot_failed',
  'comfyui.asset_scan_error',
  'migrate.flow.error',
  'migrate.user_files.error',
  'migrate.input.error',
  'migrate.output.error',
  'migrate.models.error',
  'snapshot.restore_comfyui_version.error',
  'snapshot.restore_custom_nodes.error',
  'snapshot.restore_pip_packages.error',
  'recovery.failed',
  'torch_repair.failed',
  'identity.migrated',
  'auth.sign_in_failed',
  'auth.host_sign_in',
  'telemetry.rate_limited',
  'telemetry.session_cap_hit',
  'telemetry.exception_repeats_capped',
  'pygit2.probe_failed',
  'pygit2.circuit_broken',
  'comfyui.assets.scanner.hash_failed',
  'comfyui.assets.scanner.enrich_failed',
  'comfyui.assets.scanner.fast_scan_failed',
  'comfyui.assets.scanner.temp_sync_failed',
  'comfyui.assets.scanner.mark_missing_failed',
  'comfyui.assets.scanner.stat_failed',
  'comfyui.assets.scanner.watch_stat_failed',
  'comfyui.assets.scanner.watch_spec_failed',
  'comfyui.assets.scanner.watch_seed_failed',
  'comfyui.assets.scanner.root_unreachable',
  'comfyui.assets.scanner.walk_failed',
  'comfyui.assets.scanner.metadata_failed',
  'comfyui.assets.seeder.batch_insert_failed',
  'comfyui.assets.seeder.scan_failed',
  'comfyui.agent.startup_failed',
  'comfyui.agent.startup_stalled',
  'comfyui.agent.health_check_failed',
  'comfyui.agent.agent_error',
  'comfyui.agent.document_host_degraded'
]

export const DATADOG_MIRRORED_EVENT_NAMES: ReadonlySet<string> = new Set(
  mirroredEvents.flatMap((name) => [`comfy.desktop.${name}`, `comfy.platform.${name}`])
)

export function isDatadogMirroredEvent(eventName: string): boolean {
  return DATADOG_MIRRORED_EVENT_NAMES.has(eventName)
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

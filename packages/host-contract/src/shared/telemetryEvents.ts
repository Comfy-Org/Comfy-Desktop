export const EVENTS = {
  ACTION: {
    INVOKED: 'comfy.platform.action.invoked',
    RESULT: 'comfy.platform.action.result'
  },
  ADOPT: {
    ALLOCATE: 'comfy.platform.adopt.allocate',
    BACKUP: 'comfy.platform.adopt.backup',
    CARRY_SETTINGS: 'comfy.platform.adopt.carry_settings',
    DETECT: 'comfy.platform.adopt.detect',
    FIND_EXISTING: 'comfy.platform.adopt.find_existing',
    REGISTER: 'comfy.platform.adopt.register',
    REQUIREMENTS: 'comfy.platform.adopt.requirements',
    REQUIREMENTS_RECONCILE: 'comfy.platform.adopt.requirements_reconcile',
    SNAPSHOT: 'comfy.platform.adopt.snapshot',
    SOURCE: 'comfy.platform.adopt.source',
    STARTED: 'comfy.platform.adopt.started',
    SUCCEEDED: 'comfy.platform.adopt.succeeded',
    TCC: 'comfy.platform.adopt.tcc',
    VALIDATE_VENV: 'comfy.platform.adopt.validate_venv'
  },
  AGENT_REQUIREMENTS: {
    CACHE_PURGED: 'comfy.platform.agent_requirements_cache_purged',
    CACHE_RESCUED: 'comfy.platform.agent_requirements_cache_rescued',
    CORE: 'comfy.platform.agent_requirements_core',
    ENV_REPAIRED: 'comfy.platform.agent_requirements_env_repaired',
    ORPHAN_REAPED: 'comfy.platform.agent_requirements_orphan_reaped',
    OVERRIDE: 'comfy.platform.agent_requirements_override',
    PREFETCH: 'comfy.platform.agent_requirements_prefetch'
  },
  APP: {
    FIRST_LAUNCH: 'comfy.platform.app.first_launch',
    LANGUAGE_RESOLVED: 'comfy.platform.app.language_resolved'
  },
  APP_UPDATE: {
    AVAILABLE: 'comfy.platform.app_update.available',
    CHECKED: 'comfy.platform.app_update.checked',
    DOWNLOAD_COMPLETE: 'comfy.platform.app_update.download_complete',
    DOWNLOAD_STARTED: 'comfy.platform.app_update.download_started',
    ERROR: 'comfy.platform.app_update.error',
    IGNORED_NOT_NEWER: 'comfy.platform.app_update.ignored_not_newer',
    INSTALL_OUTCOME: 'comfy.platform.app_update.install_outcome',
    INSTALL_TRIGGERED: 'comfy.platform.app_update.install_triggered',
    PREVIOUS_ATTEMPT_OUTCOME: 'comfy.platform.app_update.previous_attempt_outcome',
    PROCESS_EXIT: 'comfy.platform.app_update.process_exit',
    STARTUP_DECISION: 'comfy.platform.app_update.startup_decision',
    STARTUP_INSTALL: 'comfy.platform.app_update.startup_install',
    STARTUP_INSTALL_BACKSTOP_RECOVERED:
      'comfy.platform.app_update.startup_install_backstop_recovered',
    STARTUP_INSTALL_SKIPPED: 'comfy.platform.app_update.startup_install_skipped'
  },
  APPS: {
    APP_OPENED: 'comfy.platform.apps.app_opened',
    APP_PAGE_FAILED: 'comfy.platform.apps.app_page_failed',
    DRAFT_OPENED: 'comfy.platform.apps.draft_opened',
    DRAFT_REFUSED: 'comfy.platform.apps.draft_refused',
    RUN_FINISHED: 'comfy.platform.apps.run_finished',
    RUN_STARTED: 'comfy.platform.apps.run_started',
    SETUP: 'comfy.platform.apps.setup'
  },
  ARGS: {
    BUILDER_OPENED: 'comfy.platform.args.builder.opened',
    CHANGED: 'comfy.platform.args.changed'
  },
  AUTH: {
    CLOUD_VIEW_SESSION: 'comfy.platform.auth.cloud_view_session',
    EXPIRED_GRANT_REJECTED: 'comfy.platform.auth.expired_grant_rejected',
    GRANT_REFRESH_FAILED: 'comfy.platform.auth.grant_refresh_failed',
    GRANT_REFRESH_RECOVERED: 'comfy.platform.auth.grant_refresh_recovered',
    GRANT_REVOCATION: 'comfy.platform.auth.grant_revocation',
    HOST_SIGN_IN: 'comfy.platform.auth.host_sign_in',
    MINT_SCOPE_NOT_GRANTED: 'comfy.platform.auth.mint_scope_not_granted',
    PARTNER_NODE_TOKEN_FAILED: 'comfy.platform.auth.partner_node_token_failed',
    PARTNER_NODE_TOKEN_ISSUED: 'comfy.platform.auth.partner_node_token_issued',
    SESSION_SIGN_IN: 'comfy.platform.auth.session_sign_in',
    SIGN_IN_FAILED: 'comfy.platform.auth.sign_in_failed',
    SIGN_IN_STARTED: 'comfy.platform.auth.sign_in_started',
    SIGNED_OUT: 'comfy.platform.auth.signed_out',
    STORED_SESSION_FAILED: 'comfy.platform.auth.stored_session_failed',
    STORED_SESSION_RESTORED: 'comfy.platform.auth.stored_session_restored',
    VIEW_SIGN_IN_REQUIRED: 'comfy.platform.auth.view_sign_in_required',
    VIEW_TOKEN_MINT_FAILED: 'comfy.platform.auth.view_token_mint_failed',
    VIEW_TOKEN_MINTED: 'comfy.platform.auth.view_token_minted',
    VIEW_TOKEN_REFUSED: 'comfy.platform.auth.view_token_refused',
    WORKSPACE_RETURNED_TO_ANCHOR: 'comfy.platform.auth.workspace_returned_to_anchor',
    WORKSPACE_SWITCH: 'comfy.platform.auth.workspace_switch',
    WORKSPACE_SWITCH_BROWSER: 'comfy.platform.auth.workspace_switch_browser',
    WORKSPACE_TOKEN_MINT_FAILED: 'comfy.platform.auth.workspace_token_mint_failed'
  },
  BILLING: {
    CHECKOUT_OPENED: 'comfy.platform.billing.checkout_opened',
    TIER_CHANGED: 'comfy.platform.billing.tier_changed'
  },
  CATALOG: {
    HOME_PLACEMENT_FALLBACK_USED: 'comfy.platform.catalog.home_placement_fallback_used'
  },
  CLOUD: {
    ENTERED: 'comfy.platform.cloud.entered'
  },
  COMFYUI: {
    ACCELERATOR_DETECTED: 'comfy.platform.comfyui.accelerator_detected',
    AGENT_AGENT_ERROR: 'comfy.platform.comfyui.agent.agent_error',
    AGENT_AGENT_EXITED: 'comfy.platform.comfyui.agent.agent_exited',
    AGENT_AGENT_ORPHANS_STOPPED: 'comfy.platform.comfyui.agent.agent_orphans_stopped',
    AGENT_AGENT_STARTED: 'comfy.platform.comfyui.agent.agent_started',
    AGENT_AGENT_STARTING: 'comfy.platform.comfyui.agent.agent_starting',
    AGENT_AGENT_WAITING: 'comfy.platform.comfyui.agent.agent_waiting',
    AGENT_DOCUMENT_HOST_DEGRADED: 'comfy.platform.comfyui.agent.document_host_degraded',
    AGENT_FLAG_ENABLED: 'comfy.platform.comfyui.agent.flag_enabled',
    AGENT_HEALTH_CHECK_FAILED: 'comfy.platform.comfyui.agent.health_check_failed',
    AGENT_INSTALL_HINT: 'comfy.platform.comfyui.agent.install_hint',
    AGENT_NODE_FETCH_FAILED: 'comfy.platform.comfyui.agent.node_fetch_failed',
    AGENT_NODE_FETCH_STARTED: 'comfy.platform.comfyui.agent.node_fetch_started',
    AGENT_NODE_FETCHED: 'comfy.platform.comfyui.agent.node_fetched',
    AGENT_NODE_FOUND: 'comfy.platform.comfyui.agent.node_found',
    AGENT_PACKAGE_MISSING: 'comfy.platform.comfyui.agent.package_missing',
    AGENT_STARTUP_FAILED: 'comfy.platform.comfyui.agent.startup_failed',
    AGENT_STARTUP_STALLED: 'comfy.platform.comfyui.agent.startup_stalled',
    AGENT_STARTUP_STEP: 'comfy.platform.comfyui.agent.startup_step',
    AGENT_UNKNOWN_EVENTS_DROPPED: 'comfy.platform.comfyui.agent.unknown_events_dropped',
    ASSET_SCAN_ERROR: 'comfy.platform.comfyui.asset_scan_error',
    ASSETS_ASSETS_ENABLED: 'comfy.platform.comfyui.assets.assets.enabled',
    ASSETS_SCANNER_ENRICH_FAILED: 'comfy.platform.comfyui.assets.scanner.enrich_failed',
    ASSETS_SCANNER_FAILURE_BUCKET: 'comfy.platform.comfyui.assets.scanner.failure_bucket',
    ASSETS_SCANNER_FAST_SCAN_FAILED: 'comfy.platform.comfyui.assets.scanner.fast_scan_failed',
    ASSETS_SCANNER_HASH_DISCARDED_MODIFIED:
      'comfy.platform.comfyui.assets.scanner.hash_discarded_modified',
    ASSETS_SCANNER_HASH_FAILED: 'comfy.platform.comfyui.assets.scanner.hash_failed',
    ASSETS_SCANNER_INVALID_MTIME: 'comfy.platform.comfyui.assets.scanner.invalid_mtime',
    ASSETS_SCANNER_MARK_MISSING_FAILED: 'comfy.platform.comfyui.assets.scanner.mark_missing_failed',
    ASSETS_SCANNER_METADATA_FAILED: 'comfy.platform.comfyui.assets.scanner.metadata_failed',
    ASSETS_SCANNER_ROOT_UNREACHABLE: 'comfy.platform.comfyui.assets.scanner.root_unreachable',
    ASSETS_SCANNER_STAT_FAILED: 'comfy.platform.comfyui.assets.scanner.stat_failed',
    ASSETS_SCANNER_TEMP_SYNC_FAILED: 'comfy.platform.comfyui.assets.scanner.temp_sync_failed',
    ASSETS_SCANNER_WALK_FAILED: 'comfy.platform.comfyui.assets.scanner.walk_failed',
    ASSETS_SCANNER_WATCH_SEED_FAILED: 'comfy.platform.comfyui.assets.scanner.watch_seed_failed',
    ASSETS_SCANNER_WATCH_SPEC_FAILED: 'comfy.platform.comfyui.assets.scanner.watch_spec_failed',
    ASSETS_SCANNER_WATCH_STAT_FAILED: 'comfy.platform.comfyui.assets.scanner.watch_stat_failed',
    ASSETS_SEEDER_BATCH_INSERT_FAILED: 'comfy.platform.comfyui.assets.seeder.batch_insert_failed',
    ASSETS_SEEDER_MARKED_MISSING: 'comfy.platform.comfyui.assets.seeder.marked_missing',
    ASSETS_SEEDER_SCAN_CANCELLED: 'comfy.platform.comfyui.assets.seeder.scan_cancelled',
    ASSETS_SEEDER_SCAN_COMPLETED: 'comfy.platform.comfyui.assets.seeder.scan_completed',
    ASSETS_SEEDER_SCAN_FAILED: 'comfy.platform.comfyui.assets.seeder.scan_failed',
    ASSETS_SEEDER_SCAN_STARTED: 'comfy.platform.comfyui.assets.seeder.scan_started',
    ASSETS_UNKNOWN_ENUM_VALUES_OMITTED: 'comfy.platform.comfyui.assets.unknown_enum_values_omitted',
    ASSETS_UNKNOWN_EVENTS_DROPPED: 'comfy.platform.comfyui.assets.unknown_events_dropped',
    BOOT_COMPLETED: 'comfy.platform.comfyui.boot_completed',
    BOOT_FAILED: 'comfy.platform.comfyui.boot_failed',
    BOOT_LOG: 'comfy.platform.comfyui.boot_log',
    BOOT_PHASE: 'comfy.platform.comfyui.boot_phase',
    BOOT_STARTED: 'comfy.platform.comfyui.boot_started',
    CANVAS_RENDERED: 'comfy.platform.comfyui.canvas_rendered',
    EXITED: 'comfy.platform.comfyui.exited',
    MODEL_USAGE_SUMMARY: 'comfy.platform.comfyui.model_usage_summary',
    PRIOR_PROCESS_FOUND: 'comfy.platform.comfyui.prior_process_found',
    UPDATE_APPLIED: 'comfy.platform.comfyui.update.applied'
  },
  CORE_BETA: {
    APPLIED: 'comfy.platform.core_beta.applied',
    CAMPAIGN_MISSED: 'comfy.platform.core_beta.campaign_missed',
    ENROLLED: 'comfy.platform.core_beta.enrolled',
    OPT_STATE: 'comfy.platform.core_beta.opt_state'
  },
  DASHBOARD: {
    WHY_CLOUD_ACTION: 'comfy.platform.dashboard.why_cloud_action',
    WHY_CLOUD_OPENED: 'comfy.platform.dashboard.why_cloud_opened'
  },
  DEPLOY_TO_CLOUD: {
    DISMISSED: 'comfy.platform.deploy_to_cloud.dismissed',
    DRAFT_CREATED: 'comfy.platform.deploy_to_cloud.draft_created',
    FINISHED: 'comfy.platform.deploy_to_cloud.finished',
    OPENED: 'comfy.platform.deploy_to_cloud.opened',
    PATH_CHOSEN: 'comfy.platform.deploy_to_cloud.path_chosen'
  },
  EXCEPTION: {
    ERROR: 'comfy.platform.exception.error'
  },
  EXECUTION: {
    ERROR: 'comfy.platform.execution.error',
    FIRST_COMPLETED: 'comfy.platform.execution.first_completed',
    SESSION_SUMMARY: 'comfy.platform.execution.session_summary'
  },
  EXPERIMENT: {
    EXPOSED: 'comfy.platform.experiment.exposed'
  },
  FEEDBACK: {
    OPENED: 'comfy.platform.feedback.opened',
    SUBMITTED: 'comfy.platform.feedback.submitted'
  },
  FIRST_USE: {
    ABANDONED: 'comfy.platform.first_use.abandoned',
    COMPLETED: 'comfy.platform.first_use.completed',
    CONSENT_DECISION: 'comfy.platform.first_use.consent_decision',
    MIRRORS_CHOSEN: 'comfy.platform.first_use.mirrors_chosen',
    SETUP_ACTION: 'comfy.platform.first_use.setup_action',
    STEP_VIEWED: 'comfy.platform.first_use.step_viewed'
  },
  GIT: {
    SYSTEM_FALLBACK: 'comfy.platform.git.system_fallback'
  },
  HOME_TOUR: {
    CARD_MISSING: 'comfy.platform.home_tour.card_missing',
    COMPLETED: 'comfy.platform.home_tour.completed',
    SHOWN: 'comfy.platform.home_tour.shown',
    SKIPPED: 'comfy.platform.home_tour.skipped',
    TARGET_OPENED: 'comfy.platform.home_tour.target_opened'
  },
  IDENTITY: {
    LOGIN_ATTRIBUTED: 'comfy.platform.identity.login_attributed',
    MIGRATED: 'comfy.platform.identity.migrated',
    PENDING_CONSENSUS_EXPIRED: 'comfy.platform.identity.pending_consensus_expired'
  },
  INSTALL: {
    COMPLETED: 'comfy.platform.install.completed',
    DISK_WARNING_RESPONSE: 'comfy.platform.install.disk_warning.response',
    DISPATCHED: 'comfy.platform.install.dispatched',
    FLOW_OPENED: 'comfy.platform.install.flow.opened',
    GUARDRAIL_BLOCKED: 'comfy.platform.install.guardrail.blocked',
    METHOD_SELECTED: 'comfy.platform.install.method.selected',
    NOT_STARTED: 'comfy.platform.install.not_started',
    PHASE: 'comfy.platform.install.phase',
    POST_INSTALL: 'comfy.platform.install.post_install',
    POST_INSTALL_ERROR: 'comfy.platform.install.post_install.error',
    SHOWCASE_CLOUD_OPEN: 'comfy.platform.install.showcase.cloud_open',
    STANDALONE: 'comfy.platform.install.standalone',
    STANDALONE_ERROR: 'comfy.platform.install.standalone.error',
    VALIDATION: 'comfy.platform.install.validation',
    VARIANT_SELECTED: 'comfy.platform.install.variant.selected'
  },
  INSTANCE: {
    OPENED_NEW_WINDOW: 'comfy.platform.instance.opened_new_window',
    RELAUNCHED_AFTER_CRASH: 'comfy.platform.instance.relaunched_after_crash',
    RETURN_TO_DASHBOARD: 'comfy.platform.instance.return_to_dashboard'
  },
  MANAGED_BUILDS: {
    CLOUD_ACTION: 'comfy.platform.managed_builds.cloud_action',
    INSTALL_CLICKED: 'comfy.platform.managed_builds.install_clicked',
    RUN_ON_CLOUD: 'comfy.platform.managed_builds.run_on_cloud'
  },
  MANAGER: {
    CONFIG_SEED_FAILED: 'comfy.platform.manager.config_seed_failed'
  },
  MIGRATE: {
    ALLOCATE: 'comfy.platform.migrate.allocate',
    FINALIZE: 'comfy.platform.migrate.finalize',
    FLOW: 'comfy.platform.migrate.flow',
    FLOW_ERROR: 'comfy.platform.migrate.flow.error',
    INPUT: 'comfy.platform.migrate.input',
    INPUT_ERROR: 'comfy.platform.migrate.input.error',
    MODELS: 'comfy.platform.migrate.models',
    MODELS_ERROR: 'comfy.platform.migrate.models.error',
    OUTPUT: 'comfy.platform.migrate.output',
    OUTPUT_ERROR: 'comfy.platform.migrate.output.error',
    PREPARE_TARGET: 'comfy.platform.migrate.prepare_target',
    RESOLVE_TARGET: 'comfy.platform.migrate.resolve_target',
    RESTORE_SNAPSHOT: 'comfy.platform.migrate.restore_snapshot',
    RESTORE_SNAPSHOT_ERROR: 'comfy.platform.migrate.restore_snapshot.error',
    SOURCE_PREFLIGHT: 'comfy.platform.migrate.source_preflight',
    USER_FILES: 'comfy.platform.migrate.user_files',
    USER_FILES_ERROR: 'comfy.platform.migrate.user_files.error'
  },
  MODEL_DOWNLOAD: {
    RESULT: 'comfy.platform.model_download.result',
    STARTED: 'comfy.platform.model_download.started'
  },
  NODE: {
    INSTALLED: 'comfy.platform.node.installed'
  },
  OP: {
    RESULT: 'comfy.platform.op.result'
  },
  OPS_FLAG: {
    LATE_RESULT: 'comfy.platform.ops_flag.late_result'
  },
  PERFORMANCE_TEST: {
    COMPLETED: 'comfy.platform.performance_test.completed',
    REFUSED: 'comfy.platform.performance_test.refused',
    STARTED: 'comfy.platform.performance_test.started',
    STOPPED: 'comfy.platform.performance_test.stopped'
  },
  PERSON: {
    SET: 'comfy.platform.person.set'
  },
  PYGIT2: {
    CIRCUIT_BROKEN: 'comfy.platform.pygit2.circuit_broken',
    PROBE_FAILED: 'comfy.platform.pygit2.probe_failed',
    REPAIR_ATTEMPTED: 'comfy.platform.pygit2.repair_attempted'
  },
  RECOVERY: {
    FAILED: 'comfy.platform.recovery.failed',
    ROLLED_BACK: 'comfy.platform.recovery.rolled_back'
  },
  SEARCH: {
    OFFER_ACCEPTED: 'comfy.platform.search.offer_accepted',
    SESSION_ENDED: 'comfy.platform.search.session_ended'
  },
  SESSION: {
    ENDED: 'comfy.platform.session.ended',
    INSTALLATION_STARTED: 'comfy.platform.session.installation_started',
    INSTALLS_INVENTORY: 'comfy.platform.session.installs_inventory',
    INSTANCE_STARTED: 'comfy.platform.session.instance_started',
    SNAPSHOT_HISTORY: 'comfy.platform.session.snapshot_history',
    STARTED: 'comfy.platform.session.started',
    STORAGE_DETECTED: 'comfy.platform.session.storage_detected',
    SYSTEM_INFO: 'comfy.platform.session.system_info'
  },
  SETTINGS: {
    CHANGED: 'comfy.platform.settings.changed'
  },
  SIDEBAR: {
    PAGE_OPENED: 'comfy.platform.sidebar.page_opened',
    SETTINGS_OPENED: 'comfy.platform.sidebar.settings_opened'
  },
  SNAPSHOT: {
    CREATED: 'comfy.platform.snapshot.created',
    FLOW: 'comfy.platform.snapshot.flow',
    IMPORTED: 'comfy.platform.snapshot.imported',
    RESTORE_COMFYUI_VERSION: 'comfy.platform.snapshot.restore_comfyui_version',
    RESTORE_COMFYUI_VERSION_ERROR: 'comfy.platform.snapshot.restore_comfyui_version.error',
    RESTORE_CUSTOM_NODES: 'comfy.platform.snapshot.restore_custom_nodes',
    RESTORE_CUSTOM_NODES_ERROR: 'comfy.platform.snapshot.restore_custom_nodes.error',
    RESTORE_PIP_PACKAGES: 'comfy.platform.snapshot.restore_pip_packages',
    RESTORE_PIP_PACKAGES_ERROR: 'comfy.platform.snapshot.restore_pip_packages.error',
    SHARED: 'comfy.platform.snapshot.shared'
  },
  TELEMETRY: {
    EXCEPTION_REPEATS_CAPPED: 'comfy.platform.telemetry.exception_repeats_capped',
    RATE_LIMITED: 'comfy.platform.telemetry.rate_limited',
    RELAY_DROPPED: 'comfy.platform.telemetry.relay_dropped',
    SESSION_CAP_HIT: 'comfy.platform.telemetry.session_cap_hit'
  },
  TEMPLATES: {
    OPEN: 'comfy.platform.templates.open',
    SEARCH: 'comfy.platform.templates.search',
    SEARCH_ABANDONED: 'comfy.platform.templates.search_abandoned',
    VIEW: 'comfy.platform.templates.view'
  },
  TEMPLATE_SEARCH: {
    BUNDLE_DOWNLOADED: 'comfy.platform.template_search.bundle_downloaded',
    BUNDLE_DOWNLOAD_FAILED: 'comfy.platform.template_search.bundle_download_failed',
    PROCESS_STARTED: 'comfy.platform.template_search.process_started',
    PROCESS_START_FAILED: 'comfy.platform.template_search.process_start_failed'
  },
  TITLE_MENU: {
    ITEM_CLICKED: 'comfy.platform.title_menu.item_clicked'
  },
  TORCH_REPAIR: {
    DETECTED: 'comfy.platform.torch_repair.detected',
    FAILED: 'comfy.platform.torch_repair.failed',
    RECOVERY_FAILED: 'comfy.platform.torch_repair.recovery_failed',
    SUCCEEDED: 'comfy.platform.torch_repair.succeeded'
  },
  TRACK_EXISTING: {
    SAVED: 'comfy.platform.track_existing.saved'
  },
  VIEW: {
    OPENED: 'comfy.platform.view.opened'
  },
  WORKSPACE: {
    BRIDGE_ALLOWED: 'comfy.platform.workspace.bridge_allowed',
    BRIDGE_REFUSED: 'comfy.platform.workspace.bridge_refused',
    BUILT_IN_OFFLINE: 'comfy.platform.workspace.built_in_offline',
    FALLBACK_SHOWN: 'comfy.platform.workspace.fallback_shown',
    REFRESH: 'comfy.platform.workspace.refresh'
  },
  ZOOM: {
    RESET: 'comfy.platform.zoom.reset'
  }
} as const

type Domains = typeof EVENTS
export type PlatformEvent = {
  [Domain in keyof Domains]: Domains[Domain][keyof Domains[Domain]]
}[keyof Domains]

export const TELEMETRY_DIAGNOSTIC_PREFIX = 'comfy.platform.telemetry.'

const hostOnly = new Set(['app_opened', 'app_page_failed', 'setup', 'error'])

const appPrefix = 'comfy.platform.apps.'
export type AppPageEventName = `${typeof appPrefix}${string}`

function isAppAction(name: unknown): name is string {
  return typeof name === 'string' && /^[a-z][a-z0-9_]{0,47}$/.test(name) && !hostOnly.has(name)
}

export function appPageEventName(name: unknown): AppPageEventName | null {
  return isAppAction(name) ? `${appPrefix}${name}` : null
}

const registered: ReadonlySet<string> = new Set(
  Object.values(EVENTS).flatMap((group) => Object.values(group))
)

export function isPlatformEvent(name: string): name is PlatformEvent | AppPageEventName {
  return (
    registered.has(name) ||
    (name.startsWith(appPrefix) && isAppAction(name.slice(appPrefix.length)))
  )
}

const LEGACY_SHELL_PREFIX = 'comfy.desktop.'

export function shellUiEventName(name: string): string {
  return name.startsWith(LEGACY_SHELL_PREFIX)
    ? `comfy.platform.${name.slice(LEGACY_SHELL_PREFIX.length)}`
    : name
}

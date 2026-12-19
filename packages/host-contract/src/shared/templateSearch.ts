import { EVENTS } from './telemetryEvents'

export const TEMPLATE_SEARCH_FLAG_KEY = 'desktop_template_search_v1'

export const TEMPLATE_SEARCH_MAX_QUERY = 2000

export const TEMPLATE_SEARCH_EVENTS = {
  view: EVENTS.TEMPLATES.VIEW,
  search: EVENTS.TEMPLATES.SEARCH,
  open: EVENTS.TEMPLATES.OPEN,
  abandoned: EVENTS.TEMPLATES.SEARCH_ABANDONED,
  appOpened: EVENTS.APPS.APP_OPENED,
  offerAccepted: EVENTS.SEARCH.OFFER_ACCEPTED,
  sessionEnd: EVENTS.SEARCH.SESSION_END,
  processStarted: EVENTS.TEMPLATE_SEARCH.PROCESS_STARTED,
  bundleDownloaded: EVENTS.TEMPLATE_SEARCH.BUNDLE_DOWNLOADED
} as const

export type TemplateSearchEventName =
  (typeof TEMPLATE_SEARCH_EVENTS)[keyof typeof TEMPLATE_SEARCH_EVENTS]

export type TemplateSearchHardwareProvenance = 'measured' | 'estimated' | 'unknown'

export type TemplateSearchHardwareBadge =
  'ok' | 'below_rec_vram' | 'below_min_vram' | 'below_min_ram' | 'unsupported_backend'

export type TemplateSearchSpeedTier = 'fast' | 'normal' | 'slow'

export interface CatalogWorkflowHardware {
  minVramGb: number | null
  recVramGb: number | null
  minRamGb?: number | null
  minTotalMemGb?: number | null
  provenance: TemplateSearchHardwareProvenance
  supportedBackends?: string[]
}

export type CatalogSearchVisibility = 'generic' | 'name_only' | 'hidden'

export type CatalogTemplateKind = 'workflow' | 'app' | 'tutorial' | 'node_demo'

export type TemplateSearchLaunchKind = 'graph_workflow' | 'app_workflow' | 'hosted_app'

export type TemplateSearchLegalAction = 'open_workflow' | 'open_app' | 'handoff_to_agent'

export type TemplateSearchFilterMode = 'all' | 'apps' | 'workflows'

export type TemplateSearchSurface = 'desktop_home' | 'desktop_explore'

export type TemplateSearchMode = 'off' | 'lexical' | 'semantic'

export const DEFAULT_TEMPLATE_SEARCH_MODE: TemplateSearchMode = 'off'

export type TemplateSearchOpenMode =
  'direct_no_download' | 'confirm_download_size' | 'options_sidebar'

export const DEFAULT_TEMPLATE_SEARCH_OPEN_MODE: TemplateSearchOpenMode = 'direct_no_download'

export type TemplateSearchShowMoreRelated = 'visible' | 'collapsed' | 'hidden'

export const DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED: TemplateSearchShowMoreRelated = 'visible'

export interface TemplateSearchConfig {
  enabled: boolean
  mode: TemplateSearchMode
  templateOpenMode: TemplateSearchOpenMode
  showMoreRelated: TemplateSearchShowMoreRelated
}

export type TemplateSearchArm = 'treatment' | 'control'

export type TemplateSearchEngine = 'semantic_v1' | 'lexical_fallback' | 'legacy_client'

export type TemplateSearchSessionOutcome =
  'selected' | 'retried_then_selected' | 'zero_result_abandoned' | 'results_no_pick' | 'ask_agent'

export type TemplateSearchOfferReason = 'zero_results' | 'results_no_pick'

export type TemplateSearchBadgeId =
  | 'partner'
  | 'needs_hf_login'
  | 'cloud_account_required'
  | 'reliability_demoted'
  | TemplateSearchHardwareBadge

export type TemplateSearchInput = 'image' | 'video' | 'audio' | '3d'

export type TemplateSearchAnswer = 'templates' | 'agent' | 'not_a_request' | 'nothing_fits'

export type TemplateSearchUnavailableReason =
  | 'runtime_unsupported'
  | 'update_desktop'
  | 'offline'
  | 'download_failed'
  | 'bundle_corrupt'
  | 'failed'

export type TemplateSearchFallbackReason =
  | TemplateSearchUnavailableReason
  | 'flag_off'
  | 'downloading'
  | 'no_local_build'
  | 'waiting_for_build'

export type TemplateSearchAvailability =
  | { kind: 'off' }
  | { kind: 'idle' }
  | { kind: 'ready'; snapshotId?: string | null; modelVersion?: string | null }
  | { kind: 'starting' }
  | { kind: 'no_local_build' }
  | { kind: 'waiting_for_build' }
  | { kind: 'downloading'; received: number; total: number }
  | { kind: 'lexical_fallback'; reason: TemplateSearchFallbackReason }
  | { kind: 'unavailable'; reason: TemplateSearchUnavailableReason }

interface TemplateSearchBaseItemHit {
  id: string
  title: string
  description: string
  thumbnailUrl: string | null
  category: string | null
  supportedSurfaces: string[]
  partner: boolean
  openSource: boolean
  needsDownload: boolean
  needsAgreement: boolean
  needsHfLogin: boolean
  cloudAccountRequired: boolean
  requiresHfAuth: boolean
  reliabilityDemoted: boolean
  hardwareBadge: TemplateSearchHardwareBadge
  hardwareProvenance: TemplateSearchHardwareProvenance
  minVramGb: number | null
  recVramGb: number | null
  minRamGb: number | null
  minTotalMemGb?: number | null
  requiredRamGb?: number | null
  speedTier?: TemplateSearchSpeedTier | null
  downloadBytes: number | null
  downloadSizeEstimated?: boolean
  needs: TemplateSearchInput[]
  badges: TemplateSearchBadgeId[]
  fit: number | null
  rawFit?: number | null
  namedMatch?: boolean
  best: boolean
  nearMatch: boolean
  editorialPinSlot: number | null
}

export interface TemplateSearchSubgraphPromptTarget {
  subgraphId?: string
  nodeId: number
  nodeType?: string
  widgetName: string
  widgetIndex: number
}

export interface TemplateSearchPromptTarget {
  nodeId: number
  nodeType: string
  widgetName: string
  widgetIndex: number
  subgraphTarget?: TemplateSearchSubgraphPromptTarget
}

export interface TemplateSearchPromptPrefill {
  text: string
  target: TemplateSearchPromptTarget
}

export interface TemplateSearchWorkflowHit extends TemplateSearchBaseItemHit {
  kind: 'workflow'
  legalAction: 'open_workflow'
  resourceUid: string
  templateName: string | null
  templateId: string
  minComfyUIVersion?: string | null
  worksOffline?: boolean
  requiresUpdate?: boolean
  autoSwappedForVram?: boolean
  promptTarget?: TemplateSearchPromptTarget
  isAppModeTemplate: boolean
  launchKind: 'graph_workflow' | 'app_workflow'
  appId?: never
}

export interface TemplateSearchAppHit extends TemplateSearchBaseItemHit {
  kind: 'app'
  legalAction: 'open_app'
  appId: string
  resourceUid: string | null
  linkedWorkflowUid: string | null
  launchKind: 'hosted_app'
  templateName?: never
}

export interface TemplateSearchAgentCreateHit {
  kind: 'agent_create'
  legalAction: 'handoff_to_agent'
  id: 'agent_create'
  offerReason: TemplateSearchOfferReason
  title: string
  description: string
  appId?: never
  resourceUid?: never
}

export type TemplateSearchItemHit = TemplateSearchWorkflowHit | TemplateSearchAppHit

export type TemplateSearchHit = TemplateSearchItemHit | TemplateSearchAgentCreateHit

export type TemplateSearchCandidate = TemplateSearchItemHit

export interface TemplateSearchResult {
  answer: TemplateSearchAnswer
  results: TemplateSearchItemHit[]
  alsoTry: TemplateSearchItemHit[]
  agentCreate: TemplateSearchAgentCreateHit | null
  handoffToAgent: boolean
  offerReason: TemplateSearchOfferReason | null
  lookup: boolean
  dataVersion: string | null
  cccSnapshotId: string | null
  searchBankRevision: string | null
  surface: TemplateSearchSurface
  filterMode: TemplateSearchFilterMode
  searchArm: TemplateSearchArm
  searchEngine: TemplateSearchEngine
  degradedReason: TemplateSearchFallbackReason | null
  availability: TemplateSearchAvailability
  matchedRegion: string | null
  shownIds: string[]
  partnerSwitch: boolean
  partnersShown: boolean
  templateOpenMode?: TemplateSearchOpenMode
  showMoreRelated?: TemplateSearchShowMoreRelated
}

export interface TemplateSearchMetrics {
  processMs: number
  coldStart: boolean
}

export type TemplateSearchResponse =
  | { kind: 'result'; result: TemplateSearchResult; metrics?: TemplateSearchMetrics }
  | { kind: 'unavailable'; availability: TemplateSearchAvailability }
  | { kind: 'failed' }

export interface TemplateSearchQueryOptions {
  installationId?: string | null
  filterMode?: TemplateSearchFilterMode
  surface?: TemplateSearchSurface
  partnersShown?: boolean
  browseDefault?: boolean
}

export interface OpenTemplateOptions {
  searchId?: string | null
  searchSessionId?: string | null
}

export type OpenTemplateOutcome = 'opened' | 'launch' | 'refused'

export function opensInAWindow(launchMode: unknown): boolean {
  return (launchMode ?? 'window') === 'window'
}

export function parseTemplateSearchMode(raw: unknown): TemplateSearchMode | null {
  if (typeof raw !== 'string') return null
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'off' || normalized === 'lexical' || normalized === 'semantic') {
    return normalized
  }
  return null
}

export function parseTemplateSearchOpenMode(raw: unknown): TemplateSearchOpenMode | null {
  if (typeof raw !== 'string') return null
  const normalized = raw.trim().toLowerCase()
  if (
    normalized === 'direct_no_download' ||
    normalized === 'confirm_download_size' ||
    normalized === 'options_sidebar'
  ) {
    return normalized
  }
  return null
}

export function parseTemplateSearchShowMoreRelated(
  raw: unknown
): TemplateSearchShowMoreRelated | null {
  if (typeof raw !== 'string') return null
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'visible' || normalized === 'collapsed' || normalized === 'hidden') {
    return normalized
  }
  return null
}

export function isWorkflowSearchHit(hit: TemplateSearchHit): hit is TemplateSearchWorkflowHit {
  return hit.kind === 'workflow' && hit.legalAction === 'open_workflow'
}

export function isAppSearchHit(hit: TemplateSearchHit): hit is TemplateSearchAppHit {
  return hit.kind === 'app' && hit.legalAction === 'open_app'
}

export function isAgentCreateSearchHit(
  hit: TemplateSearchHit
): hit is TemplateSearchAgentCreateHit {
  return hit.kind === 'agent_create' && hit.legalAction === 'handoff_to_agent'
}

export function shownIdForSearchHit(hit: TemplateSearchItemHit): string {
  if (hit.kind === 'app') {
    return `app:${hit.resourceUid ?? hit.appId}`
  }
  return `wf:${hit.resourceUid}`
}

export function buildShownIds(hits: readonly TemplateSearchItemHit[], limit = 12): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const hit of hits) {
    if (out.length >= limit) break
    const id = shownIdForSearchHit(hit)
    if (!seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out
}

export function parseCatalogHardware(raw: unknown): CatalogWorkflowHardware | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const num = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
  const bytesToGb = (value: unknown): number | null => {
    const bytes = num(value)
    return bytes !== null && bytes > 0 ? Math.round((bytes / 1024 ** 3) * 100) / 100 : null
  }
  const minVramGb = num(record.min_vram_gb ?? record.minVramGb) ?? bytesToGb(record.vram_min_bytes)
  const recVramGb = num(record.rec_vram_gb ?? record.recVramGb) ?? bytesToGb(record.vram_rec_bytes)
  const minRamGb = num(record.min_ram_gb ?? record.minRamGb) ?? bytesToGb(record.ram_min_bytes)
  const minTotalMemGb =
    num(record.min_total_mem_gb ?? record.minTotalMemGb) ?? bytesToGb(record.total_mem_min_bytes)
  const rawProv =
    typeof record.provenance === 'string' ? record.provenance.trim().toLowerCase() : ''
  const provenance: TemplateSearchHardwareProvenance =
    rawProv === 'measured' || rawProv === 'estimated' || rawProv === 'unknown' ? rawProv : 'unknown'
  const rawBackends = record.supported_backends ?? record.supportedBackends
  const supportedBackends = Array.isArray(rawBackends)
    ? [
        ...new Set(
          rawBackends
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim().toLowerCase())
            .filter(Boolean)
        )
      ]
    : []
  if (
    minVramGb === null &&
    recVramGb === null &&
    minRamGb === null &&
    minTotalMemGb === null &&
    rawProv === '' &&
    supportedBackends.length === 0
  ) {
    return null
  }
  return {
    minVramGb,
    recVramGb,
    ...(minRamGb !== null && { minRamGb }),
    ...(minTotalMemGb !== null && { minTotalMemGb }),
    provenance,
    ...(supportedBackends.length > 0 && { supportedBackends })
  }
}

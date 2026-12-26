import semver from 'semver'
import {
  buildShownIds,
  type TemplateSearchAgentCreateHit,
  type TemplateSearchAnswer,
  type TemplateSearchAppHit,
  type TemplateSearchAvailability,
  type TemplateSearchBadgeId,
  type TemplateSearchFilterMode,
  type TemplateSearchHardwareBadge,
  type TemplateSearchHardwareProvenance,
  type TemplateSearchInput,
  type TemplateSearchItemHit,
  type TemplateSearchOfferReason,
  type TemplateSearchPromptTarget,
  type TemplateSearchResult,
  type TemplateSearchSpeedTier,
  type TemplateSearchSubgraphPromptTarget,
  type TemplateSearchSurface,
  type TemplateSearchWorkflowHit
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { CATALOG_SURFACES } from '@comfyorg/desktop-host-contract/src/shared/catalogCloud'
import type { AppCard, CatalogWorkflow } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { BuildTemplates } from './buildTemplates'
import {
  INCOMPATIBLE_HARDWARE_BADGES,
  bucketRamGb,
  bucketVramGb,
  computeSpeedTier,
  evaluateHardwareFit,
  type SearchHostEnvironment
} from './hostEnvironment'
import { asRecord } from './json'

export const RESULT_LIMIT = 24
export const DISPLAY_RESULT_LIMIT = 12
export const ALSO_TRY_LIMIT = 4
const MAX_MODEL_LOOKUP_TOKENS = 4

export function isBadLocalHardwareFit(hit: TemplateSearchItemHit): boolean {
  if (hit.partner || hit.kind === 'app') return false
  if (!hit.supportedSurfaces.includes(CATALOG_SURFACES.local)) return false
  return hit.speedTier === 'slow' || INCOMPATIBLE_HARDWARE_BADGES.has(hit.hardwareBadge)
}

const ANSWERS = new Set<TemplateSearchAnswer>([
  'templates',
  'agent',
  'not_a_request',
  'nothing_fits'
])

const HARDWARE_BADGES = new Set<TemplateSearchHardwareBadge>([
  'ok',
  'below_rec_vram',
  'below_min_vram',
  'below_min_ram',
  'unsupported_backend'
])

export { INCOMPATIBLE_HARDWARE_BADGES }

const HARDWARE_PROVENANCES = new Set<TemplateSearchHardwareProvenance>([
  'measured',
  'estimated',
  'unknown'
])

const SPEED_TIERS = new Set<TemplateSearchSpeedTier>(['fast', 'normal', 'slow'])

export interface CatalogResolutionContext {
  workflowsByUid: ReadonlyMap<string, CatalogWorkflow>
  workflowsByTemplateName: ReadonlyMap<string, CatalogWorkflow>
  appsById: ReadonlyMap<string, AppCard>
  appsByUid: ReadonlyMap<string, AppCard>
  buildTemplates?: BuildTemplates | null
  hostEnv: SearchHostEnvironment
  cccSnapshotId: string | null
}

export interface SearchRequestParams {
  query: string
  hostEnv: SearchHostEnvironment
  buildTemplates?: BuildTemplates | null
  readyIds?: readonly string[]
  comfyuiVersion?: string | null
  filterMode?: TemplateSearchFilterMode
  surface?: TemplateSearchSurface
  partnersOff?: boolean
  browseDefault?: boolean
  limit?: number
}

const WIRE_SURFACE = CATALOG_SURFACES.local

function collectReadyIds(
  readyIds: readonly string[] | undefined,
  buildTemplates: BuildTemplates | null | undefined
): string[] {
  const out = new Set<string>()
  if (readyIds) {
    for (const id of readyIds) {
      const trimmed = id.trim()
      if (trimmed) out.add(trimmed)
    }
  }
  if (buildTemplates) {
    for (const [templateName, missing] of buildTemplates.missingModelsByTemplate) {
      if (missing === 0 && templateName.trim()) out.add(templateName.trim())
    }
  }
  return [...out]
}

export function searchRequest({
  query,
  hostEnv,
  buildTemplates,
  readyIds,
  comfyuiVersion,
  filterMode = 'all',
  partnersOff = false,
  browseDefault = false,
  limit = RESULT_LIMIT
}: SearchRequestParams): object {
  const readyIdsList = collectReadyIds(readyIds, buildTemplates)
  const trimmedVersion = typeof comfyuiVersion === 'string' ? comfyuiVersion.trim() : ''
  const unresolvedGpuProbe =
    !hostEnv.hardware.unified_memory &&
    !hostEnv.hardware.backend?.trim() &&
    hostEnv.hardware.vram_gb === null
  const baseHardware = unresolvedGpuProbe
    ? {
        backend: null,
        vram_gb: null,
        ram_gb: null,
        unified_ram_gb: null,
        unified_memory: false
      }
    : hostEnv.hardware
  const hardware = trimmedVersion
    ? { ...baseHardware, comfyui_version: trimmedVersion }
    : baseHardware
  const effectiveLimit = Math.max(RESULT_LIMIT, Math.trunc(limit))
  return {
    query,
    top_k: effectiveLimit,
    limit: effectiveLimit,
    surface: WIRE_SURFACE,
    filter_mode: filterMode,
    hf_authenticated: hostEnv.hfAuthenticated,
    cloud_signed_in: hostEnv.cloudSignedIn,
    hardware,
    ...(browseDefault ? { browse_default: true } : {}),
    ...(readyIdsList.length > 0 ? { ready_ids: readyIdsList } : {}),
    ...(partnersOff ? { exclude: ['partner'] } : {})
  }
}

function texts(value: unknown): Set<string> {
  return new Set(
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  )
}

function optString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function fitOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value < 0) return 0
  if (value > 1) return 1
  return Math.round(value * 10_000) / 10_000
}

function rawFitOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value < 0) return 0
  return Math.round(value * 10_000) / 10_000
}

const STATIC_SCHEMA_VERSION_RE = /^\d+\.\d+\.\d+$/
const REJECTED_INVENTED_VERSION = '2.0.0'

function isStaticSchemaVersion(value: string | null): boolean {
  return value !== null && STATIC_SCHEMA_VERSION_RE.test(value)
}

export function resolveBundleRevision(
  bundleVersion: string | null,
  replyVersion: string | null,
  snapshotId: string | null
): string | null {
  const cleanBundle = bundleVersion === REJECTED_INVENTED_VERSION ? null : bundleVersion
  const cleanReply = replyVersion === REJECTED_INVENTED_VERSION ? null : replyVersion
  if (cleanBundle && !isStaticSchemaVersion(cleanBundle)) return cleanBundle
  if (cleanReply && !isStaticSchemaVersion(cleanReply)) return cleanReply
  if (snapshotId) return snapshotId
  return cleanBundle ?? cleanReply ?? null
}

function finiteNumOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value * 10_000) / 10_000
    : null
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function isComfyUIBelowMin(
  currentVersion: string | null | undefined,
  minVersion: string | null | undefined
): boolean {
  if (!currentVersion || !minVersion) return false
  const current = semver.coerce(currentVersion)
  const minimum = semver.coerce(minVersion)
  if (!current || !minimum) return false
  return semver.lt(current, minimum)
}

function intOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
}

function parseSubgraphPromptTarget(raw: unknown): TemplateSearchSubgraphPromptTarget | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const nodeId = intOrNull(rec.node_id ?? rec.nodeId)
  const widgetName = optString(rec.widget_name ?? rec.widgetName)
  const widgetIndex = intOrNull(rec.widget_index ?? rec.widgetIndex)
  if (nodeId === null || nodeId < 0 || !widgetName || widgetIndex === null || widgetIndex < 0) {
    return undefined
  }
  const rawSubgraphId = rec.subgraph_id ?? rec.subgraphId
  let subgraphId: string | undefined
  if (rawSubgraphId !== undefined && rawSubgraphId !== null) {
    const parsedSubgraphId = optString(rawSubgraphId)
    if (!parsedSubgraphId) return undefined
    subgraphId = parsedSubgraphId
  }
  const rawNodeType = rec.node_type ?? rec.nodeType
  let nodeType: string | undefined
  if (rawNodeType !== undefined && rawNodeType !== null) {
    const parsedNodeType = optString(rawNodeType)
    if (!parsedNodeType) return undefined
    nodeType = parsedNodeType
  }
  return {
    ...(subgraphId ? { subgraphId } : {}),
    nodeId,
    ...(nodeType ? { nodeType } : {}),
    widgetName,
    widgetIndex
  }
}

function parsePromptTarget(raw: unknown): TemplateSearchPromptTarget | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const nodeId = intOrNull(rec.node_id ?? rec.nodeId)
  const nodeType = optString(rec.node_type ?? rec.nodeType)
  const widgetName = optString(rec.widget_name ?? rec.widgetName)
  const widgetIndex = intOrNull(rec.widget_index ?? rec.widgetIndex)
  if (
    nodeId === null ||
    nodeId < 0 ||
    !nodeType ||
    !widgetName ||
    widgetIndex === null ||
    widgetIndex < 0
  ) {
    return undefined
  }
  const rawSubgraph = rec.subgraph_target ?? rec.subgraphTarget
  let subgraphTarget: TemplateSearchSubgraphPromptTarget | undefined
  if (rawSubgraph !== undefined && rawSubgraph !== null) {
    subgraphTarget = parseSubgraphPromptTarget(rawSubgraph)
    if (!subgraphTarget) return undefined
  }
  return {
    nodeId,
    nodeType,
    widgetName,
    widgetIndex,
    ...(subgraphTarget ? { subgraphTarget } : {})
  }
}

function bytesOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function hardwareBadgeOf(value: unknown): TemplateSearchHardwareBadge {
  return typeof value === 'string' && HARDWARE_BADGES.has(value as TemplateSearchHardwareBadge)
    ? (value as TemplateSearchHardwareBadge)
    : 'ok'
}

function hardwareProvenanceOf(value: unknown): TemplateSearchHardwareProvenance {
  return typeof value === 'string' &&
    HARDWARE_PROVENANCES.has(value as TemplateSearchHardwareProvenance)
    ? (value as TemplateSearchHardwareProvenance)
    : 'unknown'
}

function speedTierOf(value: unknown): TemplateSearchSpeedTier | null {
  return typeof value === 'string' && SPEED_TIERS.has(value as TemplateSearchSpeedTier)
    ? (value as TemplateSearchSpeedTier)
    : null
}

function resolveHitHardware(
  raw: Record<string, unknown>,
  hardwareSpec: CatalogWorkflow['hardware'] | null | undefined,
  runsOnlyOnCloud: boolean,
  hostEnv: SearchHostEnvironment,
  speedContext?: {
    outputModality?: string | null
    itemId?: string | null
    title?: string | null
  }
): {
  hardwareBadge: TemplateSearchHardwareBadge
  hardwareProvenance: TemplateSearchHardwareProvenance
  residentGb: number | null
  vramBound: boolean | undefined
  speedTier: TemplateSearchSpeedTier | null
} {
  const rawProv = hardwareProvenanceOf(raw.hardware_provenance)
  const rawResidentGb = numOrNull(raw.resident_gb)
  const rawVramBound = typeof raw.vram_bound === 'boolean' ? raw.vram_bound : undefined
  const rawSpeedTier = speedTierOf(raw.speed_tier)
  const sidecarCalibrated = rawProv !== 'unknown' || rawResidentGb !== null || rawSpeedTier !== null

  if (sidecarCalibrated) {
    const hardwareBadge: TemplateSearchHardwareBadge = runsOnlyOnCloud
      ? 'ok'
      : hardwareBadgeOf(raw.hardware_badge)
    const hardwareProvenance =
      rawProv !== 'unknown' ? rawProv : (hardwareSpec?.provenance ?? 'unknown')
    const effectiveSpec: CatalogWorkflow['hardware'] | null =
      rawResidentGb !== null
        ? {
            residentGb: rawResidentGb,
            ...(rawVramBound !== undefined && { vramBound: rawVramBound }),
            provenance: hardwareProvenance
          }
        : (hardwareSpec ?? null)
    const speedTier = runsOnlyOnCloud
      ? null
      : (rawSpeedTier ??
        computeSpeedTier({
          spec: effectiveSpec,
          hardware: hostEnv.hardware,
          badge: hardwareBadge,
          openSource: true,
          outputModality: speedContext?.outputModality,
          itemId: speedContext?.itemId ?? '',
          title: speedContext?.title ?? undefined
        }))
    return {
      hardwareBadge,
      hardwareProvenance,
      residentGb: rawResidentGb,
      vramBound: rawVramBound,
      speedTier
    }
  }

  const hardwareBadge: TemplateSearchHardwareBadge = runsOnlyOnCloud
    ? 'ok'
    : hardwareSpec
      ? evaluateHardwareFit(hardwareSpec, hostEnv.hardware)
      : hardwareBadgeOf(raw.hardware_badge)
  const speedTier = runsOnlyOnCloud
    ? null
    : (rawSpeedTier ??
      computeSpeedTier({
        spec: hardwareSpec ?? null,
        hardware: hostEnv.hardware,
        badge: hardwareBadge,
        openSource: true,
        outputModality: speedContext?.outputModality,
        itemId: speedContext?.itemId ?? '',
        title: speedContext?.title ?? undefined
      }))
  return {
    hardwareBadge,
    hardwareProvenance: hardwareSpec?.provenance ?? rawProv,
    residentGb: hardwareSpec?.residentGb ?? rawResidentGb,
    vramBound: hardwareSpec?.vramBound ?? rawVramBound,
    speedTier
  }
}

function inputsFromHit(
  rawInputs: unknown,
  _tags: ReadonlySet<string>,
  workflowInputs?: CatalogWorkflow['inputKinds'],
  appModalities?: readonly string[]
): TemplateSearchInput[] {
  const found = new Set<TemplateSearchInput>()
  if (typeof rawInputs === 'string') {
    const lower = rawInputs.toLowerCase()
    for (const kind of ['image', 'video', 'audio', '3d'] as const) {
      if (lower.includes(kind)) found.add(kind)
    }
  }
  if (workflowInputs) {
    for (const kind of ['image', 'video', 'audio', '3d'] as const) {
      if ((workflowInputs[kind] ?? 0) > 0) found.add(kind)
    }
  }
  if (appModalities) {
    for (const mod of appModalities) {
      const lower = mod.toLowerCase()
      if (lower === 'image' || lower === 'video' || lower === 'audio' || lower === '3d') {
        found.add(lower)
      }
    }
  }
  return [...found]
}

function collectBadges(params: {
  partner: boolean
  needsHfLogin: boolean
  cloudAccountRequired: boolean
  reliabilityDemoted: boolean
  hardwareBadge: TemplateSearchHardwareBadge
}): TemplateSearchBadgeId[] {
  const out: TemplateSearchBadgeId[] = []
  if (params.partner) out.push('partner')
  if (params.needsHfLogin) out.push('needs_hf_login')
  if (params.cloudAccountRequired) out.push('cloud_account_required')
  if (params.reliabilityDemoted) out.push('reliability_demoted')
  if (params.hardwareBadge !== 'ok') out.push(params.hardwareBadge)
  return out
}

interface RankedHit {
  hit: TemplateSearchItemHit
  why: ReadonlySet<string>
}

function isHostedAppWireHit(raw: Record<string, unknown>, rawId: string): boolean {
  return (
    raw.launch_kind === 'hosted_app' ||
    raw.template_kind === 'hosted_app' ||
    raw.template_kind === 'app' ||
    rawId.startsWith('app:')
  )
}

type WireResolution =
  { kind: 'unresolved' } | { kind: 'filtered' } | { kind: 'matched'; item: RankedHit }

function resolveAppHit(
  raw: Record<string, unknown>,
  rawId: string,
  why: ReadonlySet<string>,
  tags: ReadonlySet<string>,
  rawBadges: ReadonlySet<string>,
  ctx: CatalogResolutionContext
): WireResolution {
  const rawUid = optString(raw.resource_uid)
  const slugCandidate = rawId.startsWith('app:') ? rawId.slice(4).trim() : rawId.trim()
  const appByUid = rawUid ? ctx.appsByUid.get(rawUid) : undefined
  const appBySlug = slugCandidate ? ctx.appsById.get(slugCandidate) : undefined
  let app = appByUid
  if (!app && appBySlug) {
    const rawUidIsCanonical = Boolean(
      rawUid && rawUid !== slugCandidate && rawUid !== `app:${slugCandidate}`
    )
    const slugHasCanonicalUid = Boolean(
      appBySlug.resourceUid &&
      appBySlug.resourceUid !== appBySlug.id &&
      appBySlug.resourceUid !== `app:${appBySlug.id}`
    )
    if (!rawUidIsCanonical || !slugHasCanonicalUid || appBySlug.resourceUid === rawUid) {
      app = appBySlug
    }
  }
  if (!app) return { kind: 'unresolved' }

  const openSource = app.openSource ?? raw.open_source !== false
  const partner = !openSource || tags.has('partner') || rawBadges.has('partner')
  const requiresHfAuth = app.requiresHfAuth ?? raw.requires_hf_auth === true
  const needsHfLogin =
    (requiresHfAuth && !ctx.hostEnv.hfAuthenticated) || rawBadges.has('needs_hf_login')
  const cloudAccountRequired =
    (partner && !ctx.hostEnv.cloudSignedIn) || rawBadges.has('cloud_account_required')
  const reliabilityDemoted = rawBadges.has('reliability_demoted')
  const hardware = resolveHitHardware(raw, app.hardware, partner, ctx.hostEnv)
  const { hardwareBadge, hardwareProvenance } = hardware

  const coverThumb = app.covers[0]?.stillUrl ?? app.covers[0]?.url ?? null
  const pinSlot =
    typeof raw.editorial_pin_slot === 'number' && Number.isInteger(raw.editorial_pin_slot)
      ? raw.editorial_pin_slot
      : null
  const rawSizeGb = numOrNull(raw.size_gb) ?? numOrNull(raw.disk_gb)
  const sizeGb = rawSizeGb !== null ? Math.round(rawSizeGb * 100) / 100 : null
  const versionIncompatible =
    typeof raw.version_incompatible === 'boolean' ? raw.version_incompatible : false

  const hit: TemplateSearchAppHit = {
    kind: 'app',
    legalAction: 'open_app',
    id: `app:${app.id}`,
    appId: app.id,
    resourceUid: app.resourceUid ?? rawUid,
    linkedWorkflowUid: app.workflowUid ?? optString(raw.workflow_uid),
    launchKind: 'hosted_app',
    title: app.title,
    description: app.description,
    thumbnailUrl: coverThumb,
    category: 'Apps',
    supportedSurfaces: [CATALOG_SURFACES.desktop],
    partner,
    openSource,
    needsDownload: false,
    needsAgreement: needsHfLogin,
    needsHfLogin,
    cloudAccountRequired,
    requiresHfAuth,
    reliabilityDemoted,
    hardwareBadge,
    hardwareProvenance,
    residentGb: hardware.residentGb,
    ...(hardware.vramBound !== undefined && { vramBound: hardware.vramBound }),
    speedTier: hardware.speedTier,
    downloadBytes: null,
    needs: inputsFromHit(raw.inputs, tags, undefined, app.inputModalities),
    badges: collectBadges({
      partner,
      needsHfLogin,
      cloudAccountRequired,
      reliabilityDemoted,
      hardwareBadge
    }),
    fit: fitOf(raw.fit ?? raw.score ?? raw.relevance_score),
    rawFit: rawFitOf(raw.fit ?? raw.score ?? raw.relevance_score),
    namedMatch: why.has('named_model'),
    best: why.has('best_match'),
    nearMatch: why.has('near_match'),
    editorialPinSlot: pinSlot,
    rankPath: optString(raw.rank_path),
    rankTier: optString(raw.rank_tier),
    semScore: finiteNumOrNull(raw.sem_score),
    lexScore: finiteNumOrNull(raw.lex_score),
    qualityScore: finiteNumOrNull(raw.quality_score),
    sizeGb,
    versionIncompatible
  }
  return { kind: 'matched', item: { hit, why } }
}

function hasCanonicalWorkflowUid(workflow: CatalogWorkflow): boolean {
  return Boolean(workflow.id) && workflow.id !== workflow.templateName
}

function resolveWorkflowHit(
  raw: Record<string, unknown>,
  rawId: string,
  why: ReadonlySet<string>,
  tags: ReadonlySet<string>,
  rawBadges: ReadonlySet<string>,
  nameOverride: boolean,
  filterMode: TemplateSearchFilterMode,
  comfyuiVersion: string | null,
  ctx: CatalogResolutionContext
): WireResolution {
  const rawUid =
    optString(raw.resource_uid) ?? (rawId.startsWith('wf:') ? optString(rawId.slice(3)) : null)
  const rawTname =
    optString(raw.template_name) ?? (!rawId.startsWith('wf:') ? optString(rawId) : null)

  let workflow = rawUid ? ctx.workflowsByUid.get(rawUid) : undefined
  if (!workflow && rawTname) {
    const candidate = ctx.workflowsByTemplateName.get(rawTname)
    const rawUidIsCanonical = Boolean(rawUid && rawUid !== rawTname)
    if (candidate && (!rawUidIsCanonical || !hasCanonicalWorkflowUid(candidate))) {
      workflow = candidate
    }
  }
  if (!workflow) return { kind: 'unresolved' }
  if (workflow.searchVisibility === 'hidden') return { kind: 'filtered' }
  const templateName = workflow.templateName ?? rawTname
  const isAppMode =
    raw.launch_kind === 'app_workflow' ||
    raw.template_kind === 'app_workflow' ||
    raw.template_kind === 'app' ||
    raw.is_app === true ||
    workflow.isApp === true ||
    workflow.templateKind === 'app' ||
    templateName?.endsWith('.app') === true
  if (
    workflow.searchVisibility === 'name_only' &&
    !why.has('named_model') &&
    !nameOverride &&
    !(filterMode === 'apps' && isAppMode)
  ) {
    return { kind: 'filtered' }
  }
  const partner =
    workflow.license === 'partner' ||
    raw.open_source === false ||
    tags.has('partner') ||
    rawBadges.has('partner')
  const openSource = !partner
  const cloudOnly = !workflow.canOpenLocal && workflow.canOpenCloud
  const runsOnlyOnCloud = partner || cloudOnly
  const requiresHfAuth = workflow.requiresHfAuth ?? raw.requires_hf_auth === true
  const needsHfLogin =
    (requiresHfAuth && !ctx.hostEnv.hfAuthenticated) || rawBadges.has('needs_hf_login')
  const cloudAccountRequired =
    (runsOnlyOnCloud && !ctx.hostEnv.cloudSignedIn) || rawBadges.has('cloud_account_required')
  const reliabilityDemoted =
    workflow.reliabilityDemoted === true || rawBadges.has('reliability_demoted')

  const hardware = resolveHitHardware(raw, workflow.hardware, runsOnlyOnCloud, ctx.hostEnv, {
    outputModality: workflow.generationType,
    itemId: templateName ?? workflow.id,
    title: workflow.title
  })
  const { hardwareBadge, hardwareProvenance } = hardware

  const missingCount = templateName
    ? ctx.buildTemplates?.missingModelsByTemplate.get(templateName)
    : undefined
  const needsDownload =
    !runsOnlyOnCloud && (missingCount !== undefined ? missingCount > 0 : tags.has('needs_download'))
  const wireDownloadBytes = bytesOf(raw.download_bytes)
  const diskGb = numOrNull(raw.disk_gb)
  const catalogDownloadBytes =
    workflow.downloadBytes ?? (diskGb !== null && diskGb > 0 ? Math.round(diskGb * 1e9) : null)
  const downloadBytes =
    !runsOnlyOnCloud && missingCount !== 0 ? (wireDownloadBytes ?? catalogDownloadBytes) : null
  const downloadSizeEstimated =
    downloadBytes !== null && (wireDownloadBytes === null || !needsDownload)

  const buildLabel = templateName ? ctx.buildTemplates?.labels.get(templateName) : undefined
  const canonicalId = templateName ?? `wf:${workflow.id}`
  const pinSlot =
    typeof raw.editorial_pin_slot === 'number' && Number.isInteger(raw.editorial_pin_slot)
      ? raw.editorial_pin_slot
      : null

  const supportedSurfaces: string[] = [CATALOG_SURFACES.desktop]
  if (workflow.canOpenLocal) supportedSurfaces.push(CATALOG_SURFACES.local)
  if (workflow.canOpenCloud) supportedSurfaces.push(CATALOG_SURFACES.cloud)

  const requiresUpdate = !runsOnlyOnCloud && raw.requires_update === true
  const worksOffline =
    !runsOnlyOnCloud &&
    !requiresUpdate &&
    !requiresHfAuth &&
    !needsHfLogin &&
    !INCOMPATIBLE_HARDWARE_BADGES.has(hardwareBadge) &&
    (raw.works_offline === true || missingCount === 0)
  const autoSwappedForVram = raw.auto_swapped_for_vram === true
  const promptTarget = parsePromptTarget(raw.prompt_target)
  const minComfyUIVersion = optString(raw.min_comfyui_version) ?? workflow.minComfyUIVersion ?? null
  const rawSizeGb = numOrNull(raw.size_gb) ?? diskGb
  const sizeGb =
    rawSizeGb !== null
      ? Math.round(rawSizeGb * 100) / 100
      : workflow.downloadBytes !== undefined && workflow.downloadBytes !== null
        ? Math.round((workflow.downloadBytes / 1e9) * 100) / 100
        : null
  const versionIncompatible = runsOnlyOnCloud
    ? false
    : typeof raw.version_incompatible === 'boolean'
      ? raw.version_incompatible
      : requiresUpdate || isComfyUIBelowMin(comfyuiVersion, minComfyUIVersion)

  const hit: TemplateSearchWorkflowHit = {
    kind: 'workflow',
    legalAction: 'open_workflow',
    id: canonicalId,
    resourceUid: workflow.id,
    templateName,
    templateId: templateName ?? workflow.id,
    minComfyUIVersion,
    ...(worksOffline ? { worksOffline: true } : {}),
    ...(requiresUpdate ? { requiresUpdate: true } : {}),
    ...(autoSwappedForVram ? { autoSwappedForVram: true } : {}),
    ...(promptTarget ? { promptTarget } : {}),
    isAppModeTemplate: isAppMode,
    launchKind: isAppMode ? 'app_workflow' : 'graph_workflow',
    title: workflow.title || buildLabel?.title || canonicalId,
    description: workflow.description,
    thumbnailUrl: workflow.thumbnailUrl ?? buildLabel?.thumbnailUrl ?? null,
    category: workflow.collection?.title ?? workflow.generationType ?? buildLabel?.category ?? null,
    supportedSurfaces,
    partner,
    openSource,
    needsDownload,
    needsAgreement: (needsDownload && tags.has('needs_agreement')) || needsHfLogin,
    needsHfLogin,
    cloudAccountRequired,
    requiresHfAuth,
    reliabilityDemoted,
    hardwareBadge,
    hardwareProvenance,
    residentGb: hardware.residentGb,
    ...(hardware.vramBound !== undefined && { vramBound: hardware.vramBound }),
    speedTier: hardware.speedTier,
    downloadBytes,
    ...(downloadBytes !== null && { downloadSizeEstimated }),
    needs: inputsFromHit(raw.inputs, tags, workflow.inputKinds),
    badges: collectBadges({
      partner,
      needsHfLogin,
      cloudAccountRequired,
      reliabilityDemoted,
      hardwareBadge
    }),
    fit: fitOf(raw.fit ?? raw.score ?? raw.relevance_score),
    rawFit: rawFitOf(raw.fit ?? raw.score ?? raw.relevance_score),
    namedMatch: why.has('named_model'),
    best: why.has('best_match'),
    nearMatch: why.has('near_match'),
    editorialPinSlot: pinSlot,
    rankPath: optString(raw.rank_path),
    rankTier: optString(raw.rank_tier),
    semScore: finiteNumOrNull(raw.sem_score),
    lexScore: finiteNumOrNull(raw.lex_score),
    qualityScore: finiteNumOrNull(raw.quality_score),
    sizeGb,
    versionIncompatible
  }
  return { kind: 'matched', item: { hit, why } }
}

function rankedFromWire(
  value: unknown,
  nameOverride: boolean,
  filterMode: TemplateSearchFilterMode,
  partnersOff: boolean,
  comfyuiVersion: string | null,
  ctx: CatalogResolutionContext
): WireResolution {
  const raw = asRecord(value)
  const rawId = optString(raw?.id)
  if (!raw || !rawId) return { kind: 'unresolved' }
  const tags = texts(raw.tags)
  const rawBadges = texts(raw.badges)
  const why = texts(raw.why)

  const resolved = isHostedAppWireHit(raw, rawId)
    ? resolveAppHit(raw, rawId, why, tags, rawBadges, ctx)
    : resolveWorkflowHit(
        raw,
        rawId,
        why,
        tags,
        rawBadges,
        nameOverride,
        filterMode,
        comfyuiVersion,
        ctx
      )
  if (resolved.kind !== 'matched') return resolved
  if (partnersOff && resolved.item.hit.partner) return { kind: 'filtered' }
  const isAppHit = resolved.item.hit.kind === 'app' || resolved.item.hit.isAppModeTemplate
  if (filterMode === 'apps' && !isAppHit) return { kind: 'filtered' }
  if (filterMode === 'workflows' && isAppHit) return { kind: 'filtered' }
  return resolved
}

function answerOf(value: unknown): TemplateSearchAnswer {
  return typeof value === 'string' && ANSWERS.has(value as TemplateSearchAnswer)
    ? (value as TemplateSearchAnswer)
    : 'nothing_fits'
}

function isShortModelLookupQuery(query: string | null | undefined): boolean {
  if (typeof query !== 'string') return false
  const trimmed = query.trim()
  if (!trimmed) return false
  const tokens = trimmed.split(/\s+/u).filter(Boolean)
  return tokens.length > 0 && tokens.length <= MAX_MODEL_LOOKUP_TOKENS
}

function isModelLookup(
  answer: TemplateSearchAnswer,
  ranked: RankedHit[],
  query: string | null | undefined
): boolean {
  if (!isShortModelLookupQuery(query)) return false
  const scored = ranked.filter(({ why }) => !why.has('name_match'))
  if (answer !== 'templates' || scored.length === 0) return false
  if (scored.some(({ why }) => why.has('near_match'))) return false
  return scored.every(({ why }) => why.has('named_model'))
}

function asLookupCard<T extends TemplateSearchItemHit>(hit: T): T {
  return { ...hit, fit: null, best: false }
}

function isStronger({ why }: RankedHit): boolean {
  return !why.has('near_match') && !why.has('name_match')
}

function splitAlsoTry(ranked: RankedHit[]): {
  results: TemplateSearchItemHit[]
  alsoTry: TemplateSearchItemHit[]
} {
  const results: TemplateSearchItemHit[] = []
  const alsoTry: TemplateSearchItemHit[] = []
  let strongerSeen = false
  for (const item of ranked) {
    if (strongerSeen && item.why.has('near_match')) {
      if (alsoTry.length < ALSO_TRY_LIMIT) alsoTry.push(item.hit)
      continue
    }
    strongerSeen ||= isStronger(item)
    results.push(item.hit)
  }
  return { results, alsoTry }
}

export function buildAgentCreateHit(
  offerReason: TemplateSearchOfferReason
): TemplateSearchAgentCreateHit {
  return {
    kind: 'agent_create',
    legalAction: 'handoff_to_agent',
    id: 'agent_create',
    offerReason,
    title: 'Ask the agent',
    description: 'No template fits that exactly — ask Comfy Agent to help build one.'
  }
}

export function parseSearchReply(
  body: unknown,
  ctx: CatalogResolutionContext,
  options?: {
    query?: string
    surface?: TemplateSearchSurface
    filterMode?: TemplateSearchFilterMode
    partnersShown?: boolean
    partnerSwitch?: boolean
    availability?: TemplateSearchAvailability
    bundleVersion?: string | null
    comfyuiVersion?: string | null
    hideBadHwFit?: boolean
  }
): TemplateSearchResult | null {
  const reply = asRecord(body)
  if (!reply || !Array.isArray(reply.results)) return null
  const surface = options?.surface ?? 'desktop_home'
  const filterMode = options?.filterMode ?? 'all'
  const partnersShown = options?.partnersShown ?? true
  const partnersOff = !partnersShown
  const hideBadHwFit = options?.hideBadHwFit === true
  const nameOverride = reply.name_override === true
  const comfyuiVersion =
    optString(options?.comfyuiVersion) ?? optString(ctx.hostEnv.hardware.comfyui_version) ?? null

  const dedupeKey = (hit: TemplateSearchItemHit): string =>
    hit.kind === 'app' ? `app:${hit.appId}` : `wf:${hit.resourceUid}`

  const seen = new Set<string>()
  let resolvedInCatalogCount = 0
  const allRanked: RankedHit[] = []
  for (const value of reply.results) {
    const outcome = rankedFromWire(
      value,
      nameOverride,
      filterMode,
      partnersOff,
      comfyuiVersion,
      ctx
    )
    if (outcome.kind !== 'unresolved') resolvedInCatalogCount++
    if (outcome.kind !== 'matched') continue
    const key = dedupeKey(outcome.item.hit)
    if (seen.has(key)) continue
    seen.add(key)
    allRanked.push(outcome.item)
  }

  const allFallbackRanked = Array.isArray(reply.fallback_templates)
    ? reply.fallback_templates.flatMap((value) => {
        const outcome = rankedFromWire(value, false, filterMode, partnersOff, comfyuiVersion, ctx)
        if (outcome.kind !== 'matched') return []
        const key = dedupeKey(outcome.item.hit)
        if (seen.has(key)) return []
        seen.add(key)
        return [outcome.item]
      })
    : []

  const rawAnswer = answerOf(reply.answer)
  if (rawAnswer === 'templates' && reply.results.length > 0 && resolvedInCatalogCount === 0) {
    return null
  }

  const queryForLookup = options?.query ?? optString(reply.query)
  let hiddenBadHwCount = 0
  if (hideBadHwFit) {
    const unfilteredAnswer: TemplateSearchAnswer =
      rawAnswer === 'templates' && allRanked.length === 0 ? 'nothing_fits' : rawAnswer
    const unfilteredLookup = isModelLookup(unfilteredAnswer, allRanked, queryForLookup)
    const unfilteredSplit = unfilteredLookup
      ? {
          results: allRanked.slice(0, DISPLAY_RESULT_LIMIT).map(({ hit }) => hit),
          alsoTry: [] as TemplateSearchItemHit[]
        }
      : splitAlsoTry(allRanked)
    const unfilteredPrimary = unfilteredSplit.results.slice(0, DISPLAY_RESULT_LIMIT)
    const remainingDisplaySlots = Math.max(0, DISPLAY_RESULT_LIMIT - unfilteredPrimary.length)
    const unfilteredAlsoTry = (
      unfilteredSplit.alsoTry.length > 0
        ? unfilteredSplit.alsoTry
        : allFallbackRanked.slice(0, ALSO_TRY_LIMIT).map(({ hit }) => hit)
    ).slice(0, remainingDisplaySlots)
    for (const hit of [...unfilteredPrimary, ...unfilteredAlsoTry]) {
      if (isBadLocalHardwareFit(hit)) hiddenBadHwCount++
    }
  }

  const ranked = hideBadHwFit
    ? allRanked.filter(({ hit }) => !isBadLocalHardwareFit(hit))
    : allRanked
  const fallbackRanked = hideBadHwFit
    ? allFallbackRanked.filter(({ hit }) => !isBadLocalHardwareFit(hit))
    : allFallbackRanked

  const answer: TemplateSearchAnswer =
    rawAnswer === 'templates' && ranked.length === 0 ? 'nothing_fits' : rawAnswer

  const lookup = isModelLookup(answer, ranked, queryForLookup)
  const split = lookup
    ? {
        results: ranked.slice(0, RESULT_LIMIT).map(({ hit }) => ({ ...hit, best: false })),
        alsoTry: []
      }
    : splitAlsoTry(ranked)
  const cappedResults = split.results.slice(0, RESULT_LIMIT)

  const rawAlsoTry =
    split.alsoTry.length > 0
      ? split.alsoTry
      : fallbackRanked.slice(0, ALSO_TRY_LIMIT).map(({ hit }) => hit)

  const stripFallbackScores =
    answer === 'agent' || answer !== 'templates' || cappedResults.length === 0
  const alsoTry = rawAlsoTry.map((hit) =>
    stripFallbackScores ? asLookupCard(hit) : { ...hit, best: false }
  )

  const offerAgent =
    reply.offer_agent === true ||
    answer === 'agent' ||
    (answer === 'nothing_fits' && cappedResults.length === 0)
  const offerReason: TemplateSearchOfferReason | null = offerAgent
    ? cappedResults.length === 0
      ? 'zero_results'
      : 'results_no_pick'
    : null
  const agentCreate = offerReason ? buildAgentCreateHit(offerReason) : null

  const dataObj = asRecord(reply.data)
  const replyCatalog = optString(dataObj?.catalog)
  const cccSnapshotId = replyCatalog ?? ctx.cccSnapshotId
  const dataVersion = resolveBundleRevision(
    optString(options?.bundleVersion),
    optString(dataObj?.version),
    cccSnapshotId
  )
  const matchedRegion = optString(reply.matched_region)
  const runnerUpRegion = optString(reply.runner_up_region)
  const regionMargin = finiteNumOrNull(reply.region_margin)
  const routingPath = optString(reply.routing_path)
  const effectiveQuery = options?.query ?? optString(reply.query) ?? ''
  const isStarterSlate =
    typeof reply.is_starter_slate === 'boolean'
      ? reply.is_starter_slate
      : effectiveQuery.trim().length === 0
  const vramBucket = bucketVramGb(ctx.hostEnv.hardware)
  const ramBucket = bucketRamGb(ctx.hostEnv.hardware)
  const backend = optString(ctx.hostEnv.hardware.backend)

  return {
    answer,
    results: cappedResults,
    alsoTry,
    agentCreate,
    handoffToAgent: agentCreate !== null,
    offerReason,
    lookup,
    dataVersion,
    cccSnapshotId,
    searchBankRevision: dataVersion,
    surface,
    filterMode,
    searchArm: 'treatment',
    searchEngine: 'semantic_v1',
    degradedReason: null,
    availability: options?.availability ?? {
      kind: 'ready',
      snapshotId: cccSnapshotId,
      modelVersion: dataVersion
    },
    matchedRegion,
    runnerUpRegion,
    regionMargin,
    routingPath,
    isStarterSlate,
    os: process.platform,
    comfyuiVersion,
    vramBucket,
    ramBucket,
    backend,
    partnerEnabled: partnersShown,
    signedIn: ctx.hostEnv.cloudSignedIn,
    shownIds: buildShownIds([...cappedResults, ...alsoTry]),
    partnerSwitch: options?.partnerSwitch ?? false,
    partnersShown,
    ...(hiddenBadHwCount > 0 && { hiddenBadHwCount })
  }
}

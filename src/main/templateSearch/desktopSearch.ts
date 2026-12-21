import semver from 'semver'
import type {
  AppCard,
  CatalogWorkflow,
  TemplateSearchAvailability,
  TemplateSearchBadHwFitMode,
  TemplateSearchFallbackReason,
  TemplateSearchFilterMode,
  TemplateSearchMode,
  TemplateSearchQueryOptions,
  TemplateSearchResponse,
  TemplateSearchShowMoreRelated,
  TemplateSearchSurface
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { listSearchableApps, resetSearchableAppsCooldown } from '../apps/appsCatalog'
import {
  currentCatalogSnapshotId,
  listCatalogWorkflows,
  mergeSearchableCatalogWorkflows,
  readCloudTemplatesOverlay,
  readLocalTemplatesOverlay,
  resetCatalogOverlayCooldowns,
  savedCatalogWorkflows
} from '../catalog/workflows'
import { list as listInstallations, type InstallationRecord } from '../installations'
import { getLocale } from '../lib/i18n'
import { modelOnDisk, resolveDownloadContext } from '../lib/modelDownloadPaths'
import { coreSemver } from '../lib/version'
import type { TerminalEnv } from '../types/sources'
import { buildRuntime } from './buildRuntime'
import { readBuildTemplates, type BuildTemplates } from './buildTemplates'
import { readSearchHostEnvironment, type SearchHostEnvironment } from './hostEnvironment'
import { runLexicalFallbackSearch } from './lexicalFallback'
import {
  RESULT_LIMIT,
  parseSearchReply,
  searchRequest,
  type CatalogResolutionContext
} from './searchApi'
import type { SearchProcess } from './searchProcess'
import { getTemplateSearchConfig } from './templateSearchFlag'

const TEMPLATES_TTL_MS = 60_000

export interface DesktopSearchCatalogSource {
  loadWorkflows: (
    locale: string,
    options?: { force?: boolean }
  ) => Promise<{
    workflows: CatalogWorkflow[]
    snapshotId: string | null
  }>
  loadApps: (options?: { force?: boolean }) => Promise<AppCard[]>
  loadHostEnv: () => Promise<SearchHostEnvironment>
  getLocale: () => string
}

export interface DesktopSearchOptions {
  process: Pick<SearchProcess, 'search' | 'availability'>
  isLocalInstallation: (installation: InstallationRecord) => boolean
  terminalEnvOf: (installation: InstallationRecord) => TerminalEnv | null
  isFlagEnabled: () => Promise<boolean>
  getSearchMode?: () => Promise<TemplateSearchMode>
  getBadHwFitMode?: () => Promise<TemplateSearchBadHwFitMode>
  getShowMoreRelated?: () => Promise<TemplateSearchShowMoreRelated>
  partnersOn: () => boolean
  catalog?: Partial<DesktopSearchCatalogSource>
  readTemplates?: typeof readBuildTemplates
  now?: () => number
}

function modelLookup(installation: InstallationRecord) {
  const context = resolveDownloadContext(installation)
  return (directory: string, filename: string): Promise<boolean> =>
    modelOnDisk(context, context.downloadBaseDir, directory, filename)
}

function normalizeQueryOptions(
  raw: TemplateSearchQueryOptions | string | null | undefined,
  defaultPartnersShown: boolean
): {
  installationId: string | null
  filterMode: TemplateSearchFilterMode
  surface: TemplateSearchSurface
  partnersShown: boolean
  browseDefault: boolean
  includeBadHwFit: boolean
} {
  if (typeof raw === 'string' || raw === null || raw === undefined) {
    return {
      installationId: typeof raw === 'string' && raw ? raw : null,
      filterMode: 'all',
      surface: 'desktop_home',
      partnersShown: defaultPartnersShown,
      browseDefault: false,
      includeBadHwFit: false
    }
  }
  const filterMode: TemplateSearchFilterMode =
    raw.filterMode === 'apps' || raw.filterMode === 'workflows' ? raw.filterMode : 'all'
  const surface: TemplateSearchSurface =
    raw.surface === 'desktop_explore' ? 'desktop_explore' : 'desktop_home'
  return {
    installationId:
      typeof raw.installationId === 'string' && raw.installationId ? raw.installationId : null,
    filterMode,
    surface,
    partnersShown: raw.partnersShown ?? defaultPartnersShown,
    browseDefault: raw.browseDefault === true,
    includeBadHwFit: raw.includeBadHwFit === true
  }
}

function fallbackReasonOf(availability: TemplateSearchAvailability): TemplateSearchFallbackReason {
  switch (availability.kind) {
    case 'off':
      return 'flag_off'
    case 'downloading':
      return 'downloading'
    case 'no_local_build':
      return 'no_local_build'
    case 'waiting_for_build':
      return 'waiting_for_build'
    case 'lexical_fallback':
      return availability.reason
    case 'unavailable':
      return availability.reason
    default:
      return 'failed'
  }
}

async function defaultLoadWorkflows(
  locale: string,
  options?: { force?: boolean }
): Promise<{ workflows: CatalogWorkflow[]; snapshotId: string | null }> {
  if (options?.force) resetCatalogOverlayCooldowns()
  const overlayOpts = options?.force ? { force: true } : undefined
  const [baseWorkflows, localOverlay, cloudOverlay] = await Promise.all([
    listCatalogWorkflows(locale).catch(async () => (await savedCatalogWorkflows(locale)) ?? []),
    readLocalTemplatesOverlay(overlayOpts).catch(() => null),
    readCloudTemplatesOverlay(overlayOpts).catch(() => null)
  ])
  return {
    workflows: mergeSearchableCatalogWorkflows(baseWorkflows, localOverlay, cloudOverlay),
    snapshotId: localOverlay?.snapshotId ?? cloudOverlay?.snapshotId ?? currentCatalogSnapshotId()
  }
}

export function effectiveComfyUIVersion(localBuilds: readonly InstallationRecord[]): string | null {
  let highest: string | null = null
  for (const build of localBuilds) {
    const version = coreSemver(build)
    if (version === null) {
      if (build.status === 'installing' || build.status === 'updating') {
        return null
      }
      continue
    }
    if (highest === null || semver.gt(version, highest)) {
      highest = version
    }
  }
  return highest
}

export function createDesktopSearch({
  process,
  isLocalInstallation,
  terminalEnvOf,
  isFlagEnabled,
  getSearchMode,
  getBadHwFitMode = async () => (await getTemplateSearchConfig()).badHwFitMode,
  getShowMoreRelated = async () => (await getTemplateSearchConfig()).showMoreRelated,
  partnersOn,
  catalog,
  readTemplates = readBuildTemplates,
  now = Date.now
}: DesktopSearchOptions) {
  const templates = new Map<string, { at: number; value: Promise<BuildTemplates | null> }>()
  const loadWorkflows = catalog?.loadWorkflows ?? defaultLoadWorkflows
  const loadApps =
    catalog?.loadApps ??
    ((options?: { force?: boolean }) => listSearchableApps(options).catch(() => []))
  const loadHostEnv = catalog?.loadHostEnv ?? readSearchHostEnvironment
  const currentLocale = catalog?.getLocale ?? getLocale

  function templatesFor(installation: InstallationRecord): Promise<BuildTemplates | null> {
    const cached = templates.get(installation.id)
    if (cached && now() - cached.at < TEMPLATES_TTL_MS) return cached.value
    const sitePackages = buildRuntime(installation, terminalEnvOf(installation))?.sitePackages
    const value = sitePackages
      ? readTemplates(sitePackages, modelLookup(installation)).catch(() => null)
      : Promise.resolve(null)
    templates.set(installation.id, { at: now(), value })
    return value
  }

  async function resolveBuildContext(
    installationId: string | null
  ): Promise<{ buildTemplates: BuildTemplates | null; comfyuiVersion: string | null }> {
    const builds = await listInstallations().catch(() => [] as InstallationRecord[])
    const localBuilds = builds.filter((b) => isLocalInstallation(b))
    const comfyuiVersion = effectiveComfyUIVersion(localBuilds)
    if (installationId) {
      const selected = localBuilds.find((b) => b.id === installationId)
      return {
        buildTemplates: selected ? await templatesFor(selected) : null,
        comfyuiVersion
      }
    }
    return {
      buildTemplates: null,
      comfyuiVersion
    }
  }

  function buildResolutionContext(
    workflows: readonly CatalogWorkflow[],
    apps: readonly AppCard[],
    hostEnv: SearchHostEnvironment,
    buildTemplates: BuildTemplates | null,
    cccSnapshotId: string | null
  ): CatalogResolutionContext {
    const workflowsByUid = new Map<string, CatalogWorkflow>()
    const workflowsByTemplateName = new Map<string, CatalogWorkflow>()
    for (const wf of workflows) {
      if (!workflowsByUid.has(wf.id)) workflowsByUid.set(wf.id, wf)
      if (wf.templateName && !workflowsByTemplateName.has(wf.templateName)) {
        workflowsByTemplateName.set(wf.templateName, wf)
      }
    }
    const appsById = new Map<string, AppCard>()
    const appsByUid = new Map<string, AppCard>()
    for (const app of apps) {
      if (!appsById.has(app.id)) appsById.set(app.id, app)
      if (app.resourceUid && !appsByUid.has(app.resourceUid)) appsByUid.set(app.resourceUid, app)
    }
    return {
      workflowsByUid,
      workflowsByTemplateName,
      appsById,
      appsByUid,
      buildTemplates,
      hostEnv,
      cccSnapshotId
    }
  }

  async function search(
    query: string,
    rawOptions?: TemplateSearchQueryOptions | string | null
  ): Promise<TemplateSearchResponse> {
    const startedAt = now()
    const opts = normalizeQueryOptions(rawOptions, partnersOn())
    const resolveMode = async (): Promise<TemplateSearchMode> => {
      if (getSearchMode) return getSearchMode()
      return (await isFlagEnabled()) ? 'semantic' : 'lexical'
    }
    const locale = currentLocale()
    const [
      searchMode,
      badHwFitMode,
      showMoreRelated,
      workflowPayload,
      apps,
      hostEnv,
      buildContext
    ] = await Promise.all([
      resolveMode(),
      getBadHwFitMode().catch((): TemplateSearchBadHwFitMode => 'badge'),
      getShowMoreRelated().catch((): TemplateSearchShowMoreRelated => 'visible'),
      loadWorkflows(locale),
      loadApps(),
      loadHostEnv(),
      resolveBuildContext(opts.installationId)
    ])
    const { buildTemplates, comfyuiVersion } = buildContext
    const hideBadHwFit = badHwFitMode === 'hide' && !opts.includeBadHwFit

    if (searchMode === 'off') {
      return {
        kind: 'unavailable',
        availability: { kind: 'off' }
      }
    }

    if (searchMode === 'lexical') {
      if (opts.browseDefault) {
        return {
          kind: 'unavailable',
          availability: { kind: 'off' }
        }
      }
      const result = runLexicalFallbackSearch({
        query,
        workflows: workflowPayload.workflows,
        apps,
        hostEnv,
        buildTemplates,
        comfyuiVersion,
        cccSnapshotId: workflowPayload.snapshotId,
        filterMode: opts.filterMode,
        surface: opts.surface,
        partnersShown: opts.partnersShown,
        searchArm: 'control',
        searchEngine: 'legacy_client',
        degradedReason: 'flag_off',
        availability: { kind: 'off' },
        hideBadHwFit,
        showMoreRelated
      })
      return {
        kind: 'result',
        result,
        metrics: { processMs: Math.max(0, Math.round(now() - startedAt)), coldStart: false }
      }
    }

    const partnersOff = !opts.partnersShown
    const sidecarOutcome = await process
      .search((ready) =>
        searchRequest({
          query: opts.browseDefault ? '' : query,
          hostEnv,
          buildTemplates,
          comfyuiVersion,
          filterMode: opts.filterMode,
          surface: opts.surface,
          partnersOff: partnersOff && ready.partner,
          browseDefault: opts.browseDefault,
          limit: badHwFitMode === 'hide' ? RESULT_LIMIT * 2 : RESULT_LIMIT
        })
      )
      .catch(async (): Promise<Awaited<ReturnType<SearchProcess['search']>>> => ({
        kind: 'unavailable',
        availability: { kind: 'unavailable', reason: 'failed' }
      }))

    if (sidecarOutcome.kind === 'unavailable') {
      if (opts.browseDefault) {
        return {
          kind: 'unavailable',
          availability: sidecarOutcome.availability
        }
      }
      const degradedReason = fallbackReasonOf(sidecarOutcome.availability)
      const fallbackAvailability: TemplateSearchAvailability =
        sidecarOutcome.availability.kind === 'downloading'
          ? sidecarOutcome.availability
          : { kind: 'lexical_fallback', reason: degradedReason }
      const result = runLexicalFallbackSearch({
        query,
        workflows: workflowPayload.workflows,
        apps,
        hostEnv,
        buildTemplates,
        comfyuiVersion,
        cccSnapshotId: workflowPayload.snapshotId,
        filterMode: opts.filterMode,
        surface: opts.surface,
        partnersShown: opts.partnersShown,
        searchArm: 'treatment',
        searchEngine: 'lexical_fallback',
        degradedReason,
        availability: fallbackAvailability,
        hideBadHwFit,
        showMoreRelated
      })
      return {
        kind: 'result',
        result,
        metrics: { processMs: Math.max(0, Math.round(now() - startedAt)), coldStart: false }
      }
    }

    const replyOptions = {
      query,
      surface: opts.surface,
      filterMode: opts.filterMode,
      partnersShown: opts.partnersShown,
      partnerSwitch: sidecarOutcome.partnerSwitch,
      bundleVersion: sidecarOutcome.bundleVersion,
      comfyuiVersion,
      hideBadHwFit,
      showMoreRelated,
      availability: {
        kind: 'ready' as const,
        snapshotId: sidecarOutcome.snapshotId ?? workflowPayload.snapshotId,
        modelVersion: sidecarOutcome.bundleVersion
      }
    }
    const ctx = buildResolutionContext(
      workflowPayload.workflows,
      apps,
      hostEnv,
      buildTemplates,
      sidecarOutcome.snapshotId ?? workflowPayload.snapshotId
    )
    let parsed = parseSearchReply(sidecarOutcome.body, ctx, replyOptions)
    let effectiveWorkflows = workflowPayload.workflows
    let effectiveApps = apps
    let effectiveSnapshotId = workflowPayload.snapshotId
    if (!parsed) {
      resetCatalogOverlayCooldowns()
      resetSearchableAppsCooldown()
      const [refreshedWorkflows, refreshedApps] = await Promise.all([
        loadWorkflows(locale, { force: true }).catch(() => workflowPayload),
        loadApps({ force: true }).catch(() => apps)
      ])
      effectiveWorkflows = refreshedWorkflows.workflows
      effectiveApps = refreshedApps
      effectiveSnapshotId = refreshedWorkflows.snapshotId
      const refreshedCtx = buildResolutionContext(
        effectiveWorkflows,
        effectiveApps,
        hostEnv,
        buildTemplates,
        sidecarOutcome.snapshotId ?? effectiveSnapshotId
      )
      parsed = parseSearchReply(sidecarOutcome.body, refreshedCtx, {
        ...replyOptions,
        availability: {
          kind: 'ready',
          snapshotId: sidecarOutcome.snapshotId ?? effectiveSnapshotId,
          modelVersion: sidecarOutcome.bundleVersion
        }
      })
    }
    if (!parsed) {
      if (opts.browseDefault) {
        return {
          kind: 'unavailable',
          availability: { kind: 'unavailable', reason: 'failed' }
        }
      }
      const fallbackResult = runLexicalFallbackSearch({
        query,
        workflows: effectiveWorkflows,
        apps: effectiveApps,
        hostEnv,
        buildTemplates,
        comfyuiVersion,
        cccSnapshotId: effectiveSnapshotId,
        filterMode: opts.filterMode,
        surface: opts.surface,
        partnersShown: opts.partnersShown,
        searchArm: 'treatment',
        searchEngine: 'lexical_fallback',
        degradedReason: 'failed',
        availability: { kind: 'lexical_fallback', reason: 'failed' },
        hideBadHwFit,
        showMoreRelated
      })
      return {
        kind: 'result',
        result: fallbackResult,
        metrics: { processMs: sidecarOutcome.roundTripMs, coldStart: sidecarOutcome.coldStart }
      }
    }

    return {
      kind: 'result',
      result: parsed,
      metrics: { processMs: sidecarOutcome.roundTripMs, coldStart: sidecarOutcome.coldStart }
    }
  }

  return {
    search,
    forget: (installationId: string): void => void templates.delete(installationId)
  }
}

export type DesktopSearch = ReturnType<typeof createDesktopSearch>

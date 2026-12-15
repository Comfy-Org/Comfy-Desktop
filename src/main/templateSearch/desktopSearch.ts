import type {
  AppCard,
  CatalogWorkflow,
  TemplateSearchAvailability,
  TemplateSearchFallbackReason,
  TemplateSearchFilterMode,
  TemplateSearchInput,
  TemplateSearchMode,
  TemplateSearchOpenMode,
  TemplateSearchQueryOptions,
  TemplateSearchResponse,
  TemplateSearchShowMoreRelated,
  TemplateSearchSuggestion,
  TemplateSearchSurface
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { listSearchableApps } from '../apps/appsCatalog'
import {
  currentCatalogSnapshotId,
  listCatalogWorkflows,
  mergeSearchableCatalogWorkflows,
  readCloudTemplatesOverlay,
  readLocalTemplatesOverlay,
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
import { parseSearchReply, searchRequest, type CatalogResolutionContext } from './searchApi'
import type { SearchProcess } from './searchProcess'
import { getTemplateSearchConfig } from './templateSearchFlag'

const TEMPLATES_TTL_MS = 60_000
const DEFAULT_SUGGEST_LIMIT = 8
const MAX_SUGGEST_LIMIT = 20
const MAX_SUGGEST_PREFIX = 64

interface IndexedSuggestionEntry {
  suggestion: TemplateSearchSuggestion
  titleLower: string
  terms: { raw: string; lower: string }[]
  popularity: number
}

function buildSuggestionEntries(
  workflows: readonly CatalogWorkflow[],
  apps: readonly AppCard[]
): IndexedSuggestionEntry[] {
  const entries: IndexedSuggestionEntry[] = []
  for (const app of apps) {
    const title = app.title.trim()
    if (!title) continue
    const terms: { raw: string; lower: string }[] = [{ raw: title, lower: title.toLowerCase() }]
    if (app.id) terms.push({ raw: app.id, lower: app.id.toLowerCase() })
    entries.push({
      suggestion: {
        id: `app:${app.id}`,
        kind: 'app',
        title,
        subtitle: 'Comfy App',
        matchedText: title,
        templateName: null,
        resourceUid: app.resourceUid ?? null,
        appId: app.id,
        partner: app.openSource === false
      },
      titleLower: title.toLowerCase(),
      terms,
      popularity: 100_000
    })
  }
  for (const wf of workflows) {
    if (wf.searchVisibility === 'hidden') continue
    const title = wf.title.trim()
    if (!title) continue
    const terms: { raw: string; lower: string }[] = [{ raw: title, lower: title.toLowerCase() }]
    if (wf.templateName) {
      terms.push({ raw: wf.templateName, lower: wf.templateName.toLowerCase() })
    }
    for (const model of wf.models ?? []) {
      const m = model.trim()
      if (m) terms.push({ raw: m, lower: m.toLowerCase() })
    }
    for (const alias of wf.aliases ?? []) {
      const a = alias.trim()
      if (a) terms.push({ raw: a, lower: a.toLowerCase() })
    }
    const id = wf.templateName ?? `wf:${wf.id}`
    entries.push({
      suggestion: {
        id,
        kind: 'workflow',
        title,
        subtitle: wf.models?.[0] ?? wf.collection?.title ?? wf.generationType ?? null,
        matchedText: title,
        templateName: wf.templateName ?? null,
        resourceUid: wf.id,
        appId: null,
        partner: wf.license === 'partner'
      },
      titleLower: title.toLowerCase(),
      terms,
      popularity: wf.uses ?? 0
    })
  }
  return entries
}

function scorePrefixMatch(
  entry: IndexedSuggestionEntry,
  needle: string
): { tier: number; matchedText: string } | null {
  if (entry.titleLower.startsWith(needle)) {
    return { tier: 3, matchedText: entry.suggestion.title }
  }
  for (const term of entry.terms) {
    if (term.lower.startsWith(needle)) {
      return { tier: 2, matchedText: term.raw }
    }
  }
  for (const term of entry.terms) {
    const words = term.lower.split(/[\s\-_/:()]+/)
    if (words.some((w) => w.startsWith(needle))) {
      return { tier: 1, matchedText: term.raw }
    }
  }
  return null
}

export interface DesktopSearchCatalogSource {
  loadWorkflows: (locale: string) => Promise<{
    workflows: CatalogWorkflow[]
    snapshotId: string | null
  }>
  loadApps: () => Promise<AppCard[]>
  loadHostEnv: () => Promise<SearchHostEnvironment>
  getLocale: () => string
}

export interface DesktopSearchOptions {
  process: Pick<SearchProcess, 'search' | 'availability'>
  isLocalInstallation: (installation: InstallationRecord) => boolean
  terminalEnvOf: (installation: InstallationRecord) => TerminalEnv | null
  isFlagEnabled: () => Promise<boolean>
  getSearchMode?: () => Promise<TemplateSearchMode>
  getOpenMode?: () => Promise<TemplateSearchOpenMode>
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
  files: TemplateSearchInput[]
  partnersShown: boolean
} {
  if (typeof raw === 'string' || raw === null || raw === undefined) {
    return {
      installationId: typeof raw === 'string' && raw ? raw : null,
      filterMode: 'all',
      surface: 'desktop_home',
      files: [],
      partnersShown: defaultPartnersShown
    }
  }
  const filterMode: TemplateSearchFilterMode =
    raw.filterMode === 'apps' || raw.filterMode === 'workflows' ? raw.filterMode : 'all'
  const surface: TemplateSearchSurface =
    raw.surface === 'desktop_explore' ? 'desktop_explore' : 'desktop_home'
  const files: TemplateSearchInput[] = Array.isArray(raw.files)
    ? raw.files.filter(
        (kind): kind is TemplateSearchInput =>
          kind === 'image' || kind === 'video' || kind === 'audio' || kind === '3d'
      )
    : []
  return {
    installationId:
      typeof raw.installationId === 'string' && raw.installationId ? raw.installationId : null,
    filterMode,
    surface,
    files,
    partnersShown: raw.partnersShown ?? defaultPartnersShown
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
  locale: string
): Promise<{ workflows: CatalogWorkflow[]; snapshotId: string | null }> {
  const [baseWorkflows, localOverlay, cloudOverlay] = await Promise.all([
    listCatalogWorkflows(locale).catch(async () => (await savedCatalogWorkflows(locale)) ?? []),
    readLocalTemplatesOverlay().catch(() => null),
    readCloudTemplatesOverlay().catch(() => null)
  ])
  return {
    workflows: mergeSearchableCatalogWorkflows(baseWorkflows, localOverlay, cloudOverlay),
    snapshotId: localOverlay?.snapshotId ?? cloudOverlay?.snapshotId ?? currentCatalogSnapshotId()
  }
}

export function createDesktopSearch({
  process,
  isLocalInstallation,
  terminalEnvOf,
  isFlagEnabled,
  getSearchMode,
  getOpenMode = async () => (await getTemplateSearchConfig()).templateOpenMode,
  getShowMoreRelated = async () => (await getTemplateSearchConfig()).showMoreRelated,
  partnersOn,
  catalog,
  readTemplates = readBuildTemplates,
  now = Date.now
}: DesktopSearchOptions) {
  const templates = new Map<string, { at: number; value: Promise<BuildTemplates | null> }>()
  let suggestionCache: {
    locale: string
    at: number
    entries: IndexedSuggestionEntry[]
  } | null = null
  const loadWorkflows = catalog?.loadWorkflows ?? defaultLoadWorkflows
  const loadApps = catalog?.loadApps ?? (() => listSearchableApps().catch(() => []))
  const loadHostEnv = catalog?.loadHostEnv ?? readSearchHostEnvironment
  const currentLocale = catalog?.getLocale ?? getLocale

  function updateSuggestionCache(
    locale: string,
    workflows: readonly CatalogWorkflow[],
    apps: readonly AppCard[]
  ): IndexedSuggestionEntry[] {
    const entries = buildSuggestionEntries(workflows, apps)
    suggestionCache = { locale, at: now(), entries }
    return entries
  }

  async function ensureSuggestionEntries(): Promise<IndexedSuggestionEntry[]> {
    const locale = currentLocale()
    if (
      suggestionCache &&
      suggestionCache.locale === locale &&
      now() - suggestionCache.at < TEMPLATES_TTL_MS
    ) {
      return suggestionCache.entries
    }
    const [workflowPayload, apps] = await Promise.all([loadWorkflows(locale), loadApps()])
    return updateSuggestionCache(locale, workflowPayload.workflows, apps)
  }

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
    if (installationId) {
      const selected = localBuilds.find((b) => b.id === installationId)
      if (!selected) return { buildTemplates: null, comfyuiVersion: null }
      return {
        buildTemplates: await templatesFor(selected),
        comfyuiVersion: coreSemver(selected)
      }
    }
    const recent = [...localBuilds].sort(
      (a, b) => (b.lastLaunchedAt ?? 0) - (a.lastLaunchedAt ?? 0)
    )[0]
    return {
      buildTemplates: null,
      comfyuiVersion: recent ? coreSemver(recent) : null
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
      templateOpenMode,
      showMoreRelated,
      workflowPayload,
      apps,
      hostEnv,
      buildContext
    ] = await Promise.all([
      resolveMode(),
      getOpenMode().catch((): TemplateSearchOpenMode => 'direct_no_download'),
      getShowMoreRelated().catch((): TemplateSearchShowMoreRelated => 'collapsed'),
      loadWorkflows(locale),
      loadApps(),
      loadHostEnv(),
      resolveBuildContext(opts.installationId)
    ])
    const { buildTemplates, comfyuiVersion } = buildContext
    updateSuggestionCache(locale, workflowPayload.workflows, apps)

    if (searchMode === 'off') {
      return {
        kind: 'unavailable',
        availability: { kind: 'off' }
      }
    }

    if (searchMode === 'lexical') {
      const result = runLexicalFallbackSearch({
        query,
        workflows: workflowPayload.workflows,
        apps,
        hostEnv,
        buildTemplates,
        cccSnapshotId: workflowPayload.snapshotId,
        filterMode: opts.filterMode,
        surface: opts.surface,
        partnersShown: opts.partnersShown,
        searchArm: 'control',
        searchEngine: 'legacy_client',
        degradedReason: 'flag_off',
        availability: { kind: 'off' },
        templateOpenMode,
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
          query,
          hostEnv,
          buildTemplates,
          comfyuiVersion,
          filterMode: opts.filterMode,
          surface: opts.surface,
          files: opts.files,
          partnersOff: partnersOff && ready.partner
        })
      )
      .catch(async (): Promise<Awaited<ReturnType<SearchProcess['search']>>> => ({
        kind: 'unavailable',
        availability: { kind: 'unavailable', reason: 'failed' }
      }))

    if (sidecarOutcome.kind === 'unavailable') {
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
        cccSnapshotId: workflowPayload.snapshotId,
        filterMode: opts.filterMode,
        surface: opts.surface,
        partnersShown: opts.partnersShown,
        searchArm: 'treatment',
        searchEngine: 'lexical_fallback',
        degradedReason,
        availability: fallbackAvailability,
        templateOpenMode,
        showMoreRelated
      })
      return {
        kind: 'result',
        result,
        metrics: { processMs: Math.max(0, Math.round(now() - startedAt)), coldStart: false }
      }
    }

    const ctx = buildResolutionContext(
      workflowPayload.workflows,
      apps,
      hostEnv,
      buildTemplates,
      sidecarOutcome.snapshotId ?? workflowPayload.snapshotId
    )
    const parsed = parseSearchReply(sidecarOutcome.body, ctx, {
      query,
      surface: opts.surface,
      filterMode: opts.filterMode,
      partnersShown: opts.partnersShown,
      partnerSwitch: sidecarOutcome.partnerSwitch,
      bundleVersion: sidecarOutcome.bundleVersion,
      templateOpenMode,
      showMoreRelated,
      availability: {
        kind: 'ready',
        snapshotId: sidecarOutcome.snapshotId ?? workflowPayload.snapshotId,
        modelVersion: sidecarOutcome.bundleVersion
      }
    })
    if (!parsed) {
      const fallbackResult = runLexicalFallbackSearch({
        query,
        workflows: workflowPayload.workflows,
        apps,
        hostEnv,
        buildTemplates,
        cccSnapshotId: workflowPayload.snapshotId,
        filterMode: opts.filterMode,
        surface: opts.surface,
        partnersShown: opts.partnersShown,
        searchArm: 'treatment',
        searchEngine: 'lexical_fallback',
        degradedReason: 'failed',
        availability: { kind: 'lexical_fallback', reason: 'failed' },
        templateOpenMode,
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

  async function suggest(
    rawPrefix: string,
    rawLimit = DEFAULT_SUGGEST_LIMIT
  ): Promise<TemplateSearchSuggestion[]> {
    const trimmed = rawPrefix.trim()
    if (!trimmed || trimmed.length > MAX_SUGGEST_PREFIX) return []
    const limit = Math.max(
      1,
      Math.min(
        MAX_SUGGEST_LIMIT,
        Number.isFinite(rawLimit) ? Math.floor(rawLimit) : DEFAULT_SUGGEST_LIMIT
      )
    )
    const needle = trimmed.toLowerCase()
    const entries = await ensureSuggestionEntries()
    const matches: { tier: number; popularity: number; suggestion: TemplateSearchSuggestion }[] = []
    for (const entry of entries) {
      const hit = scorePrefixMatch(entry, needle)
      if (!hit) continue
      matches.push({
        tier: hit.tier,
        popularity: entry.popularity,
        suggestion: {
          ...entry.suggestion,
          matchedText: hit.matchedText
        }
      })
    }
    matches.sort(
      (a, b) =>
        b.tier - a.tier ||
        b.popularity - a.popularity ||
        a.suggestion.title.localeCompare(b.suggestion.title)
    )
    return matches.slice(0, limit).map((item) => item.suggestion)
  }

  return {
    search,
    suggest,
    forget: (installationId: string): void => void templates.delete(installationId)
  }
}

export type DesktopSearch = ReturnType<typeof createDesktopSearch>

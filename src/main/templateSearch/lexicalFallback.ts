import semver from 'semver'
import {
  buildShownIds,
  type TemplateSearchAnswer,
  type TemplateSearchAppHit,
  type TemplateSearchArm,
  type TemplateSearchAvailability,
  type TemplateSearchBadgeId,
  type TemplateSearchEngine,
  type TemplateSearchFallbackReason,
  type TemplateSearchFilterMode,
  type TemplateSearchHardwareBadge,
  type TemplateSearchInput,
  type TemplateSearchItemHit,
  type TemplateSearchOpenMode,
  type TemplateSearchResult,
  type TemplateSearchShowMoreRelated,
  type TemplateSearchSurface,
  type TemplateSearchWorkflowHit
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import type { AppCard, CatalogWorkflow } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { BuildTemplates } from './buildTemplates'
import { evaluateHardwareFit, type SearchHostEnvironment } from './hostEnvironment'
import {
  ALSO_TRY_LIMIT,
  INCOMPATIBLE_HARDWARE_BADGES,
  RESULT_LIMIT,
  buildAgentCreateHit
} from './searchApi'

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const ALPHA_OR_CJK_RE =
  /[a-z\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const PURE_DIGITS_RE = /^\d+$/
const NON_MEDIA_CODE_RE =
  /\b(?:python|javascript|typescript|golang|rust|java|sql|bash|fastapi|django|nextjs|kubernetes|graphql|postgresql|sqlite|tax\s+return|spreadsheet|excel\s+macro)\b/i

function extractSearchTokens(text: string): string[] {
  const lower = text.trim().toLowerCase()
  if (!lower) return []
  const tokens = new Set<string>()
  for (const part of lower.split(/[\s/_:;,+|()[\]{}"'`~!?-]+/u)) {
    if (!part) continue
    tokens.add(part)
    for (const sub of part.split(/(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/u)) {
      if (sub.length >= 2 && !PURE_DIGITS_RE.test(sub)) tokens.add(sub)
    }
  }
  const cjkChars = [...lower].filter((ch) => CJK_RE.test(ch))
  for (let i = 0; i < cjkChars.length; i++) {
    tokens.add(cjkChars[i]!)
    if (i + 1 < cjkChars.length) {
      tokens.add(`${cjkChars[i]!}${cjkChars[i + 1]!}`)
    }
  }
  return [...tokens]
}

interface FieldWeights {
  exactIds: string[]
  exactName: string[]
  title: string
  aliases: string[]
  models: string[]
  samples: string[]
  description: string
}

function corpusContainsToken(
  corpus: string,
  corpusTokens: ReadonlySet<string>,
  tok: string
): boolean {
  if (PURE_DIGITS_RE.test(tok)) return corpusTokens.has(tok)
  return corpus.includes(tok)
}

function tokenizeCorpusWords(text: string): Set<string> {
  const words = new Set<string>()
  for (const part of text.split(/[\s/_:;,+|()[\]{}"'`~!?.-]+/u)) {
    if (part) words.add(part)
  }
  return words
}

function scoreFields(
  needle: string,
  queryTokens: readonly string[],
  fields: FieldWeights
): { score: number; namedMatch: boolean } {
  const titleLower = fields.title.toLowerCase()
  const descLower = fields.description.toLowerCase()
  const exactIds = fields.exactIds.map((s) => s.toLowerCase())
  const exactNames = fields.exactName.map((s) => s.toLowerCase())
  const aliases = fields.aliases.map((s) => s.toLowerCase())
  const models = fields.models.map((s) => s.toLowerCase())
  const samples = fields.samples.map((s) => s.toLowerCase())

  let score = 0
  let namedMatch = false

  if (exactIds.some((n) => n === needle) || exactNames.some((n) => n === needle)) {
    score += 1.0
    namedMatch = true
  } else if (exactNames.some((n) => n.includes(needle))) {
    score += 0.85
    namedMatch = true
  }

  if (titleLower === needle) {
    score += 0.98
    namedMatch = true
  } else if (titleLower.startsWith(needle)) {
    score += 0.88
  } else if (titleLower.includes(needle)) {
    score += 0.78
  }

  if (aliases.some((a) => a === needle || a.includes(needle))) {
    score += 0.86
    namedMatch = true
  }
  if (models.some((m) => m.includes(needle))) {
    score += 0.82
    namedMatch = true
  }
  if (samples.some((s) => s.includes(needle))) {
    score += 0.76
  }
  if (descLower.includes(needle)) {
    score += 0.52
  }

  if (queryTokens.length > 0) {
    const corpus = [titleLower, ...exactNames, ...aliases, ...models, ...samples, descLower].join(
      '\n'
    )
    const nameCorpus = [titleLower, ...exactNames, ...aliases, ...models].join('\n')
    const corpusWords = tokenizeCorpusWords(corpus)
    const nameWords = tokenizeCorpusWords(nameCorpus)

    const hasAlphaOrCjkToken = queryTokens.some((tok) => ALPHA_OR_CJK_RE.test(tok))
    let matched = 0
    let nameMatched = 0
    let alphaMatched = 0
    for (const tok of queryTokens) {
      if (corpusContainsToken(corpus, corpusWords, tok)) {
        matched++
        if (ALPHA_OR_CJK_RE.test(tok)) alphaMatched++
      }
      if (corpusContainsToken(nameCorpus, nameWords, tok)) nameMatched++
    }
    if (matched > 0 && (!hasAlphaOrCjkToken || alphaMatched > 0)) {
      const coverage = matched / queryTokens.length
      const nameCoverage = nameMatched / queryTokens.length
      score = Math.max(score, 0.35 * coverage + 0.45 * nameCoverage)
      if (nameCoverage >= 0.75) namedMatch = true
    }
  }

  return { score: Math.min(1, score), namedMatch }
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

function applyPolicyMultiplier(params: {
  baseScore: number
  namedMatch: boolean
  partner: boolean
  needsHfLogin: boolean
  cloudAccountRequired: boolean
  reliabilityDemoted: boolean
  requiresUpdate: boolean
  hardwareBadge: TemplateSearchHardwareBadge
}): number {
  let score = params.baseScore
  if (params.needsHfLogin && !params.namedMatch) {
    score *= 0.94
  }
  if (params.cloudAccountRequired && !params.namedMatch) {
    score *= 0.92
  }
  if (params.reliabilityDemoted && !params.namedMatch) {
    score *= 0.85
  }
  if (params.requiresUpdate && !params.namedMatch) {
    score *= 0.9
  }
  if (!params.partner && params.hardwareBadge !== 'ok' && !params.namedMatch) {
    score *= params.hardwareBadge === 'below_rec_vram' ? 0.95 : 0.88
  }
  return Math.round(Math.min(1, Math.max(0, score)) * 10_000) / 10_000
}

export interface LexicalFallbackParams {
  query: string
  workflows: readonly CatalogWorkflow[]
  apps: readonly AppCard[]
  hostEnv: SearchHostEnvironment
  buildTemplates?: BuildTemplates | null
  comfyuiVersion?: string | null
  cccSnapshotId: string | null
  filterMode: TemplateSearchFilterMode
  surface: TemplateSearchSurface
  partnersShown: boolean
  searchArm: TemplateSearchArm
  searchEngine: TemplateSearchEngine
  degradedReason: TemplateSearchFallbackReason
  availability: TemplateSearchAvailability
  templateOpenMode?: TemplateSearchOpenMode
  showMoreRelated?: TemplateSearchShowMoreRelated
}

export function runLexicalFallbackSearch(params: LexicalFallbackParams): TemplateSearchResult {
  const needle = params.query.trim().toLowerCase()
  const queryTokens = extractSearchTokens(params.query)
  const partnersOff = !params.partnersShown

  const scored: { hit: TemplateSearchItemHit; score: number }[] = []

  if (params.filterMode !== 'workflows') {
    for (const app of params.apps) {
      const openSource = app.openSource ?? true
      const partner = !openSource
      if (partnersOff && partner) continue

      const { score: rawScore, namedMatch } = scoreFields(needle, queryTokens, {
        exactIds: [app.id, `app:${app.id}`],
        exactName: [app.id],
        title: app.title,
        aliases: app.aliases ?? [],
        models: [],
        samples: app.sampleSearches ?? [],
        description: app.description
      })
      if (rawScore < 0.25) continue

      const requiresHfAuth = app.requiresHfAuth === true
      const needsHfLogin = requiresHfAuth && !params.hostEnv.hfAuthenticated
      const cloudAccountRequired = partner && !params.hostEnv.cloudSignedIn
      const hardwareSpec = app.hardware ?? null
      const hardwareProvenance = hardwareSpec?.provenance ?? 'unknown'
      const hardwareBadge: TemplateSearchHardwareBadge = partner
        ? 'ok'
        : evaluateHardwareFit(hardwareSpec, params.hostEnv.hardware)

      const finalScore = applyPolicyMultiplier({
        baseScore: rawScore,
        namedMatch,
        partner,
        needsHfLogin,
        cloudAccountRequired,
        reliabilityDemoted: false,
        requiresUpdate: false,
        hardwareBadge
      })
      if (finalScore < 0.15) continue

      const needs: TemplateSearchInput[] = (app.inputModalities ?? []).flatMap((mod) => {
        const lower = mod.toLowerCase()
        return lower === 'image' || lower === 'video' || lower === 'audio' || lower === '3d'
          ? [lower]
          : []
      })

      const hit: TemplateSearchAppHit = {
        kind: 'app',
        legalAction: 'open_app',
        id: `app:${app.id}`,
        appId: app.id,
        resourceUid: app.resourceUid ?? null,
        linkedWorkflowUid: app.workflowUid ?? null,
        launchKind: 'hosted_app',
        title: app.title,
        description: app.description,
        thumbnailUrl: app.covers[0]?.stillUrl ?? app.covers[0]?.url ?? null,
        category: 'Apps',
        supportedSurfaces: ['desktop_starters'],
        partner,
        openSource,
        needsDownload: false,
        needsAgreement: needsHfLogin,
        needsHfLogin,
        cloudAccountRequired,
        requiresHfAuth,
        reliabilityDemoted: false,
        hardwareBadge,
        hardwareProvenance,
        minVramGb: hardwareSpec?.minVramGb ?? null,
        recVramGb: hardwareSpec?.recVramGb ?? null,
        minRamGb: hardwareSpec?.minRamGb ?? null,
        downloadBytes: null,
        needs,
        badges: collectBadges({
          partner,
          needsHfLogin,
          cloudAccountRequired,
          reliabilityDemoted: false,
          hardwareBadge
        }),
        fit: finalScore,
        rawFit: finalScore,
        namedMatch,
        best: false,
        nearMatch: finalScore < 0.45,
        editorialPinSlot: null
      }
      scored.push({ hit, score: finalScore })
    }
  }

  for (const wf of params.workflows) {
    if (wf.searchVisibility === 'hidden') continue
    const isAppMode =
      wf.isApp === true || wf.templateKind === 'app' || wf.templateName?.endsWith('.app') === true
    if (params.filterMode === 'apps' && !isAppMode) continue
    if (params.filterMode === 'workflows' && isAppMode) continue
    const partner = wf.license === 'partner'
    if (partnersOff && partner) continue

    const { score: rawScore, namedMatch } = scoreFields(needle, queryTokens, {
      exactIds: [wf.id],
      exactName: wf.templateName ? [wf.templateName] : [],
      title: wf.title,
      aliases: wf.aliases ?? [],
      models: wf.models,
      samples: [...(wf.sampleSearches ?? []), ...wf.useCases],
      description: [wf.description, wf.longDescription ?? '', wf.collection?.title ?? ''].join('\n')
    })
    if (rawScore < 0.25) continue
    if (
      wf.searchVisibility === 'name_only' &&
      !namedMatch &&
      !(params.filterMode === 'apps' && isAppMode)
    ) {
      continue
    }

    const requiresHfAuth = wf.requiresHfAuth === true
    const needsHfLogin = requiresHfAuth && !params.hostEnv.hfAuthenticated
    const cloudAccountRequired = partner && !params.hostEnv.cloudSignedIn
    const reliabilityDemoted = wf.reliabilityDemoted === true
    const hardwareSpec = wf.hardware ?? null
    const hardwareProvenance = hardwareSpec?.provenance ?? 'unknown'
    const hardwareBadge: TemplateSearchHardwareBadge = partner
      ? 'ok'
      : evaluateHardwareFit(hardwareSpec, params.hostEnv.hardware)

    const requiresUpdate =
      !partner && isComfyUIBelowMin(params.comfyuiVersion, wf.minComfyUIVersion)
    const popularityBoost =
      wf.uses && wf.uses > 0 ? Math.min(0.05, Math.log10(wf.uses + 1) * 0.012) : 0
    const finalScore = applyPolicyMultiplier({
      baseScore: Math.min(1, rawScore + popularityBoost),
      namedMatch,
      partner,
      needsHfLogin,
      cloudAccountRequired,
      reliabilityDemoted,
      requiresUpdate,
      hardwareBadge
    })
    if (finalScore < 0.15) continue

    const missingCount = wf.templateName
      ? params.buildTemplates?.missingModelsByTemplate.get(wf.templateName)
      : undefined
    const needsDownload = !partner && (missingCount !== undefined ? missingCount > 0 : false)
    const downloadBytes = !partner && missingCount !== 0 ? (wf.downloadBytes ?? null) : null
    const downloadSizeEstimated = downloadBytes !== null && !needsDownload
    const canonicalId = wf.templateName ?? `wf:${wf.id}`

    const needs: TemplateSearchInput[] = []
    for (const kind of ['image', 'video', 'audio', '3d'] as const) {
      if ((wf.inputKinds?.[kind] ?? 0) > 0) needs.push(kind)
    }

    const supportedSurfaces = ['desktop_starters']
    if (wf.canOpenLocal) supportedSurfaces.push('local_templates')
    if (wf.canOpenCloud) supportedSurfaces.push('cloud_templates')

    const worksOffline =
      !partner &&
      !requiresUpdate &&
      !requiresHfAuth &&
      !needsHfLogin &&
      !INCOMPATIBLE_HARDWARE_BADGES.has(hardwareBadge) &&
      missingCount === 0
    const hit: TemplateSearchWorkflowHit = {
      kind: 'workflow',
      legalAction: 'open_workflow',
      id: canonicalId,
      resourceUid: wf.id,
      templateName: wf.templateName ?? null,
      templateId: wf.templateName ?? wf.id,
      minComfyUIVersion: wf.minComfyUIVersion ?? null,
      ...(worksOffline ? { worksOffline: true } : {}),
      ...(requiresUpdate ? { requiresUpdate: true } : {}),
      isAppModeTemplate: isAppMode,
      launchKind: isAppMode ? 'app_workflow' : 'graph_workflow',
      title: wf.title,
      description: wf.description,
      thumbnailUrl: wf.thumbnailUrl,
      category: wf.collection?.title ?? wf.generationType ?? null,
      supportedSurfaces,
      partner,
      openSource: !partner,
      needsDownload,
      needsAgreement: needsHfLogin,
      needsHfLogin,
      cloudAccountRequired,
      requiresHfAuth,
      reliabilityDemoted,
      hardwareBadge,
      hardwareProvenance,
      minVramGb: hardwareSpec?.minVramGb ?? null,
      recVramGb: hardwareSpec?.recVramGb ?? null,
      minRamGb: hardwareSpec?.minRamGb ?? null,
      downloadBytes,
      ...(downloadBytes !== null && { downloadSizeEstimated }),
      needs,
      badges: collectBadges({
        partner,
        needsHfLogin,
        cloudAccountRequired,
        reliabilityDemoted,
        hardwareBadge
      }),
      fit: finalScore,
      rawFit: finalScore,
      namedMatch,
      best: false,
      nearMatch: finalScore < 0.45,
      editorialPinSlot: null
    }
    scored.push({ hit, score: finalScore })
  }

  scored.sort((a, b) => b.score - a.score)
  const limited = scored
    .slice(0, RESULT_LIMIT)
    .map((entry, idx) =>
      idx === 0 && entry.score >= 0.7 ? { ...entry.hit, best: true } : entry.hit
    )

  const results = limited.filter((hit) => !hit.nearMatch)
  const alsoTry = limited.filter((hit) => hit.nearMatch).slice(0, ALSO_TRY_LIMIT)
  const effectiveResults = results.length > 0 ? results : alsoTry
  const effectiveAlsoTry = results.length > 0 ? alsoTry : []

  const nonMedia = effectiveResults.length === 0 && NON_MEDIA_CODE_RE.test(params.query)
  const answer: TemplateSearchAnswer = nonMedia
    ? 'not_a_request'
    : effectiveResults.length > 0
      ? 'templates'
      : 'nothing_fits'

  const shouldOfferAgent = !nonMedia && effectiveResults.length === 0
  const agentCreate = shouldOfferAgent ? buildAgentCreateHit('zero_results') : null

  return {
    answer,
    results: effectiveResults,
    alsoTry: effectiveAlsoTry,
    agentCreate,
    handoffToAgent: agentCreate !== null,
    offerReason: agentCreate ? 'zero_results' : null,
    lookup: false,
    dataVersion: null,
    cccSnapshotId: params.cccSnapshotId,
    searchBankRevision: null,
    surface: params.surface,
    filterMode: params.filterMode,
    searchArm: params.searchArm,
    searchEngine: params.searchEngine,
    degradedReason: params.degradedReason,
    availability: params.availability,
    matchedRegion: null,
    shownIds: buildShownIds([...effectiveResults, ...effectiveAlsoTry]),
    partnerSwitch: false,
    partnersShown: params.partnersShown,
    ...(params.templateOpenMode && { templateOpenMode: params.templateOpenMode }),
    ...(params.showMoreRelated && { showMoreRelated: params.showMoreRelated })
  }
}

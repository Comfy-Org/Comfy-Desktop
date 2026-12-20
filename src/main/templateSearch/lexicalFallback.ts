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
  type TemplateSearchResult,
  type TemplateSearchShowMoreRelated,
  type TemplateSearchSpeedTier,
  type TemplateSearchSurface,
  type TemplateSearchWorkflowHit
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import type { AppCard, CatalogWorkflow } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { BuildTemplates } from './buildTemplates'
import {
  bucketRamGb,
  bucketVramGb,
  computeSpeedTier,
  evaluateHardwareFit,
  type SearchHostEnvironment
} from './hostEnvironment'
import {
  ALSO_TRY_LIMIT,
  DISPLAY_RESULT_LIMIT,
  INCOMPATIBLE_HARDWARE_BADGES,
  RESULT_LIMIT,
  buildAgentCreateHit,
  isBadLocalHardwareFit
} from './searchApi'

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const ALPHA_OR_CJK_RE =
  /[a-z\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const PURE_DIGITS_RE = /^\d+$/
const NON_MEDIA_CODE_RE =
  /\b(?:python|javascript|typescript|golang|rust|java|sql|bash|fastapi|django|nextjs|kubernetes|graphql|postgresql|sqlite|tax\s+return|spreadsheet|excel\s+macro)\b/i

const JARGON_EXPANSIONS: Readonly<Record<string, readonly string[]>> = {
  t2i: ['text to image', 'text-to-image'],
  i2i: ['image to image', 'image-to-image'],
  i2v: ['image to video', 'image-to-video'],
  t2v: ['text to video', 'text-to-video'],
  v2v: ['video to video', 'video-to-video'],
  flf2v: ['first last frame to video', 'first-last-frame', 'first and last frame'],
  tts: ['text to speech', 'text-to-speech', 'voice generation'],
  stt: ['speech to text', 'speech-to-text', 'transcription', 'transcribe'],
  vto: ['virtual try on', 'virtual try-on', 'try on'],
  rmbg: ['remove background', 'background removal'],
  'nb2.1': ['nano banana 2.1', 'nano banana'],
  ltx25: ['ltx 2.5', 'ltx-2.5', 'ltx2.5'],
  wan22: ['wan 2.2', 'wan2.2']
}

const ASCII_LETTER_RE = /^[a-z]$/
const ASCII_DIGIT_RE = /^[0-9]$/
const REGEX_META_RE = /[.*+?^${}()|[\]\\]/g

function escapeRegex(value: string): string {
  return value.replace(REGEX_META_RE, '\\$&')
}

function buildBoundaryPattern(term: string): RegExp | null {
  if (!term || CJK_RE.test(term)) return null
  const first = term[0]!
  const last = term[term.length - 1]!
  const prefix = ASCII_LETTER_RE.test(first)
    ? '(?<![a-z])'
    : ASCII_DIGIT_RE.test(first)
      ? '(?<![0-9])'
      : ''
  const suffix = ASCII_LETTER_RE.test(last)
    ? '(?![a-z])'
    : ASCII_DIGIT_RE.test(last)
      ? '(?![0-9])'
      : ''
  return new RegExp(`${prefix}${escapeRegex(term)}${suffix}`, 'u')
}

interface CompiledTerm {
  raw: string
  pattern: RegExp | null
}

function compileTerm(raw: string): CompiledTerm {
  return { raw, pattern: buildBoundaryPattern(raw) }
}

function containsTerm(text: string, term: CompiledTerm): boolean {
  if (!term.raw) return false
  return term.pattern ? term.pattern.test(text) : text.includes(term.raw)
}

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

interface QueryVariant {
  needle: CompiledTerm
  tokens: readonly CompiledTerm[]
}

function expandQueryVariants(query: string): QueryVariant[] {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) return []
  const phrases: string[] = [trimmed]
  const seen = new Set<string>(phrases)
  const addPhrase = (phrase: string): void => {
    const norm = phrase.trim().toLowerCase()
    if (norm && !seen.has(norm)) {
      seen.add(norm)
      phrases.push(norm)
    }
  }
  const direct = JARGON_EXPANSIONS[trimmed]
  if (direct) {
    for (const alias of direct) addPhrase(alias)
  }
  const words = trimmed.split(/\s+/u).filter(Boolean)
  for (let i = 0; i < words.length; i++) {
    const aliases = JARGON_EXPANSIONS[words[i]!]
    if (!aliases) continue
    for (const alias of aliases) {
      const replaced = [...words.slice(0, i), alias, ...words.slice(i + 1)].join(' ')
      addPhrase(replaced)
    }
  }
  return phrases.map((phrase) => ({
    needle: compileTerm(phrase),
    tokens: extractSearchTokens(phrase).map(compileTerm)
  }))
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

function scoreVariant(
  variant: QueryVariant,
  fields: {
    titleLower: string
    descLower: string
    exactIds: readonly string[]
    exactNames: readonly string[]
    aliases: readonly string[]
    models: readonly string[]
    samples: readonly string[]
    corpus: string
    nameCorpus: string
  }
): { score: number; namedMatch: boolean } {
  const { needle, tokens } = variant
  let score = 0
  let namedMatch = false

  if (
    fields.exactIds.some((n) => n === needle.raw) ||
    fields.exactNames.some((n) => n === needle.raw)
  ) {
    score += 1.0
    namedMatch = true
  } else if (fields.exactNames.some((n) => containsTerm(n, needle))) {
    score += 0.85
    namedMatch = true
  }

  if (fields.titleLower === needle.raw) {
    score += 0.98
    namedMatch = true
  } else if (fields.titleLower.startsWith(needle.raw) && containsTerm(fields.titleLower, needle)) {
    score += 0.88
  } else if (containsTerm(fields.titleLower, needle)) {
    score += 0.78
  }

  if (fields.aliases.some((a) => a === needle.raw || containsTerm(a, needle))) {
    score += 0.86
    namedMatch = true
  }
  if (fields.models.some((m) => containsTerm(m, needle))) {
    score += 0.82
    namedMatch = true
  }
  if (fields.samples.some((s) => containsTerm(s, needle))) {
    score += 0.76
  }
  if (containsTerm(fields.descLower, needle)) {
    score += 0.52
  }

  if (tokens.length > 0) {
    const hasAlphaOrCjkToken = tokens.some((tok) => ALPHA_OR_CJK_RE.test(tok.raw))
    let matched = 0
    let nameMatched = 0
    let alphaMatched = 0
    for (const tok of tokens) {
      if (containsTerm(fields.corpus, tok)) {
        matched++
        if (ALPHA_OR_CJK_RE.test(tok.raw)) alphaMatched++
      }
      if (containsTerm(fields.nameCorpus, tok)) nameMatched++
    }
    if (matched > 0 && (!hasAlphaOrCjkToken || alphaMatched > 0)) {
      const coverage = matched / tokens.length
      const nameCoverage = nameMatched / tokens.length
      score = Math.max(score, 0.35 * coverage + 0.45 * nameCoverage)
      if (nameCoverage >= 0.75) namedMatch = true
    }
  }

  return { score: Math.min(1, score), namedMatch }
}

function scoreFields(
  variants: readonly QueryVariant[],
  fields: FieldWeights
): { score: number; namedMatch: boolean } {
  const titleLower = fields.title.toLowerCase()
  const descLower = fields.description.toLowerCase()
  const exactIds = fields.exactIds.map((s) => s.toLowerCase())
  const exactNames = fields.exactName.map((s) => s.toLowerCase())
  const aliases = fields.aliases.map((s) => s.toLowerCase())
  const models = fields.models.map((s) => s.toLowerCase())
  const samples = fields.samples.map((s) => s.toLowerCase())
  const corpus = [titleLower, ...exactNames, ...aliases, ...models, ...samples, descLower].join(
    '\n'
  )
  const nameCorpus = [titleLower, ...exactNames, ...aliases, ...models].join('\n')
  const prepped = {
    titleLower,
    descLower,
    exactIds,
    exactNames,
    aliases,
    models,
    samples,
    corpus,
    nameCorpus
  }
  let bestScore = 0
  let bestNamedMatch = false
  for (const variant of variants) {
    const res = scoreVariant(variant, prepped)
    if (res.score > bestScore || (res.score === bestScore && res.namedMatch && !bestNamedMatch)) {
      bestScore = res.score
      bestNamedMatch = res.namedMatch
    }
  }
  return { score: bestScore, namedMatch: bestNamedMatch }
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

type RunnabilityTier = 0 | 1 | 2

function classifyRunnabilityTier(params: {
  partner: boolean
  needsHfLogin: boolean
  reliabilityDemoted: boolean
  requiresUpdate: boolean
  hardwareBadge: TemplateSearchHardwareBadge
}): RunnabilityTier {
  if (!params.partner && INCOMPATIBLE_HARDWARE_BADGES.has(params.hardwareBadge)) {
    return 2
  }
  if (params.requiresUpdate || params.needsHfLogin || params.reliabilityDemoted) {
    return 1
  }
  return 0
}

function classifyRankTier(params: {
  partner: boolean
  nearMatch: boolean
  hardwareBadge: TemplateSearchHardwareBadge
  speedTier: TemplateSearchSpeedTier | null
}): string {
  if (params.nearMatch) return 'also_try'
  if (params.partner) return 'partner'
  if (INCOMPATIBLE_HARDWARE_BADGES.has(params.hardwareBadge) || params.speedTier === 'slow') {
    return 'slow'
  }
  if (params.hardwareBadge === 'below_rec_vram') return 'offload'
  return 'fits'
}

function normalizeScore(baseScore: number): number {
  return Math.round(Math.min(1, Math.max(0, baseScore)) * 10_000) / 10_000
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
  hideBadHwFit?: boolean
  showMoreRelated?: TemplateSearchShowMoreRelated
}

export function runLexicalFallbackSearch(params: LexicalFallbackParams): TemplateSearchResult {
  const variants = expandQueryVariants(params.query)
  const partnersOff = !params.partnersShown

  const scored: { hit: TemplateSearchItemHit; tier: RunnabilityTier; score: number }[] = []

  if (params.filterMode !== 'workflows') {
    for (const app of params.apps) {
      const openSource = app.openSource ?? true
      const partner = !openSource
      if (partnersOff && partner) continue

      const { score: rawScore, namedMatch } = scoreFields(variants, {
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
      const speedTier = computeSpeedTier({
        spec: hardwareSpec,
        hardware: params.hostEnv.hardware,
        badge: hardwareBadge,
        openSource,
        outputModality: null,
        itemId: app.id,
        title: app.title
      })
      const tier = classifyRunnabilityTier({
        partner,
        needsHfLogin,
        reliabilityDemoted: false,
        requiresUpdate: false,
        hardwareBadge
      })
      const finalScore = normalizeScore(rawScore)
      if (finalScore < 0.15) continue

      const needs: TemplateSearchInput[] = (app.inputModalities ?? []).flatMap((mod) => {
        const lower = mod.toLowerCase()
        return lower === 'image' || lower === 'video' || lower === 'audio' || lower === '3d'
          ? [lower]
          : []
      })

      const nearMatch = finalScore < 0.45
      const lexScore = normalizeScore(rawScore)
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
        residentGb: hardwareSpec?.residentGb ?? null,
        ...(hardwareSpec?.vramBound !== undefined && { vramBound: hardwareSpec.vramBound }),
        speedTier,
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
        nearMatch,
        editorialPinSlot: null,
        rankPath: nearMatch ? 'also_try' : namedMatch ? 'brand' : 'lexical',
        rankTier: classifyRankTier({ partner, nearMatch, hardwareBadge, speedTier }),
        lexScore,
        sizeGb: null,
        versionIncompatible: false
      }
      scored.push({ hit, tier, score: finalScore })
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

    const { score: rawScore, namedMatch } = scoreFields(variants, {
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

    const cloudOnly = !wf.canOpenLocal && wf.canOpenCloud
    const runsOnlyOnCloud = partner || cloudOnly
    const requiresHfAuth = wf.requiresHfAuth === true
    const needsHfLogin = requiresHfAuth && !params.hostEnv.hfAuthenticated
    const cloudAccountRequired = runsOnlyOnCloud && !params.hostEnv.cloudSignedIn
    const reliabilityDemoted = wf.reliabilityDemoted === true
    const hardwareSpec = wf.hardware ?? null
    const hardwareProvenance = hardwareSpec?.provenance ?? 'unknown'
    const hardwareBadge: TemplateSearchHardwareBadge = runsOnlyOnCloud
      ? 'ok'
      : evaluateHardwareFit(hardwareSpec, params.hostEnv.hardware)
    const speedTier = runsOnlyOnCloud
      ? null
      : computeSpeedTier({
          spec: hardwareSpec,
          hardware: params.hostEnv.hardware,
          badge: hardwareBadge,
          openSource: true,
          outputModality: wf.generationType,
          itemId: wf.templateName ?? wf.id,
          title: wf.title
        })

    const requiresUpdate =
      !runsOnlyOnCloud && isComfyUIBelowMin(params.comfyuiVersion, wf.minComfyUIVersion)
    const popularityBoost =
      wf.uses && wf.uses > 0 ? Math.min(0.05, Math.log10(wf.uses + 1) * 0.012) : 0
    const tier = classifyRunnabilityTier({
      partner: runsOnlyOnCloud,
      needsHfLogin,
      reliabilityDemoted,
      requiresUpdate,
      hardwareBadge
    })
    const finalScore = normalizeScore(rawScore + popularityBoost)
    if (finalScore < 0.15) continue

    const missingCount = wf.templateName
      ? params.buildTemplates?.missingModelsByTemplate.get(wf.templateName)
      : undefined
    const needsDownload =
      !runsOnlyOnCloud && (missingCount !== undefined ? missingCount > 0 : false)
    const downloadBytes = !runsOnlyOnCloud && missingCount !== 0 ? (wf.downloadBytes ?? null) : null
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
      !runsOnlyOnCloud &&
      !requiresUpdate &&
      !requiresHfAuth &&
      !needsHfLogin &&
      !INCOMPATIBLE_HARDWARE_BADGES.has(hardwareBadge) &&
      missingCount === 0
    const nearMatch = finalScore < 0.45
    const lexScore = normalizeScore(rawScore)
    const sizeGb =
      wf.downloadBytes !== undefined && wf.downloadBytes !== null
        ? Math.round((wf.downloadBytes / 1e9) * 100) / 100
        : null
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
      residentGb: hardwareSpec?.residentGb ?? null,
      ...(hardwareSpec?.vramBound !== undefined && { vramBound: hardwareSpec.vramBound }),
      speedTier,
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
      nearMatch,
      editorialPinSlot: null,
      rankPath: nearMatch ? 'also_try' : namedMatch ? 'brand' : 'lexical',
      rankTier: classifyRankTier({ partner, nearMatch, hardwareBadge, speedTier }),
      lexScore,
      sizeGb,
      versionIncompatible: requiresUpdate
    }
    scored.push({ hit, tier, score: finalScore })
  }

  scored.sort((a, b) => a.tier - b.tier || b.score - a.score)
  let hiddenBadHwCount = 0
  if (params.hideBadHwFit) {
    const unfilteredLimited = scored.slice(0, DISPLAY_RESULT_LIMIT).map((entry) => entry.hit)
    const unfilteredPrimary = unfilteredLimited.filter((hit) => !hit.nearMatch)
    const unfilteredAlsoTry = unfilteredLimited
      .filter((hit) => hit.nearMatch)
      .slice(0, ALSO_TRY_LIMIT)
    const unfilteredVisible =
      unfilteredPrimary.length > 0
        ? [...unfilteredPrimary, ...unfilteredAlsoTry]
        : unfilteredAlsoTry
    for (const hit of unfilteredVisible) {
      if (isBadLocalHardwareFit(hit)) hiddenBadHwCount++
    }
  }
  const filteredScored = params.hideBadHwFit
    ? scored.filter((entry) => !isBadLocalHardwareFit(entry.hit))
    : scored
  const limited = filteredScored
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

  const isStarterSlate = !params.query.trim()
  const comfyuiVersion =
    params.comfyuiVersion?.trim() || params.hostEnv.hardware.comfyui_version?.trim() || null
  const backend = params.hostEnv.hardware.backend?.trim() || null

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
    runnerUpRegion: null,
    regionMargin: null,
    routingPath: isStarterSlate ? 'starter_slate' : 'lexical',
    isStarterSlate,
    os: process.platform,
    comfyuiVersion,
    vramBucket: bucketVramGb(params.hostEnv.hardware),
    ramBucket: bucketRamGb(params.hostEnv.hardware),
    backend,
    partnerEnabled: params.partnersShown,
    signedIn: params.hostEnv.cloudSignedIn,
    shownIds: buildShownIds([...effectiveResults, ...effectiveAlsoTry]),
    partnerSwitch: false,
    partnersShown: params.partnersShown,
    ...(hiddenBadHwCount > 0 && { hiddenBadHwCount }),
    ...(params.showMoreRelated && { showMoreRelated: params.showMoreRelated })
  }
}

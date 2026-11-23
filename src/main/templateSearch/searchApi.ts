import { isPersistableTemplateId } from '../sources/standalone/curatedTemplates'
import type {
  TemplateSearchAnswer,
  TemplateSearchCandidate,
  TemplateSearchInput,
  TemplateSearchResult
} from '../../types/ipc'
import { asRecord } from './json'

export const RESULT_LIMIT = 24
export const ALSO_TRY_LIMIT = 3
const LOOKUP_FIT_CEILING = 0.05

const ANSWERS: ReadonlySet<string> = new Set<TemplateSearchAnswer>([
  'templates',
  'agent',
  'not_a_request',
  'nothing_fits'
])

const INPUT_TAGS: readonly [string, TemplateSearchInput][] = [
  ['needs_image', 'image'],
  ['needs_video', 'video'],
  ['needs_audio', 'audio']
]

export interface TemplateLabel {
  title: string
  thumbnailUrl: string | null
  category: string | null
}

export type DescribeTemplate = (templateId: string) => TemplateLabel | null

export interface ModelFile {
  tags: string[]
  loader_path: string
}

export interface HostContext {
  templatesDir: string | null
  models: ModelFile[] | null
}

interface Ranked {
  candidate: TemplateSearchCandidate
  why: ReadonlySet<string>
}

export function searchRequest(
  query: string,
  host: HostContext | null,
  { partnersOff = false }: { partnersOff?: boolean } = {}
): object {
  return {
    query,
    limit: RESULT_LIMIT,
    ...(host?.templatesDir ? { templates: { dir: host.templatesDir } } : {}),
    ...(host?.models ? { models: host.models } : {}),
    ...(partnersOff ? { exclude: ['partner'] } : {})
  }
}

function texts(value: unknown): Set<string> {
  return new Set(
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  )
}

function fitOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : null
}

function bytesOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function rankedFrom(value: unknown, describe: DescribeTemplate): Ranked | null {
  const result = asRecord(value)
  const templateId = result?.id
  if (!result || result.kind !== 'template' || !isPersistableTemplateId(templateId)) return null
  const tags = texts(result.tags)
  const why = texts(result.why)
  const label = describe(templateId)
  const needsDownload = tags.has('needs_download')
  return {
    why,
    candidate: {
      templateId,
      title: label?.title ?? templateId,
      thumbnailUrl: label?.thumbnailUrl ?? null,
      category: label?.category ?? null,
      partner: tags.has('partner'),
      needsDownload,
      needsAgreement: needsDownload && tags.has('needs_agreement'),
      needs: INPUT_TAGS.filter(([tag]) => tags.has(tag)).map(([, input]) => input),
      fit: fitOf(result.fit),
      best: why.has('best_match'),
      nearMatch: why.has('near_match'),
      downloadBytes: needsDownload ? bytesOf(result.download_bytes) : null
    }
  }
}

function answerOf(value: unknown): TemplateSearchAnswer {
  return typeof value === 'string' && ANSWERS.has(value)
    ? (value as TemplateSearchAnswer)
    : 'nothing_fits'
}

function isModelLookup(answer: TemplateSearchAnswer, ranked: Ranked[]): boolean {
  const scored = ranked.filter(({ why }) => !why.has('name_match'))
  if (answer !== 'templates' || scored.length === 0) return false
  if (scored.some(({ why }) => why.has('near_match'))) return false
  const lead = scored[0]!.candidate.fit
  return (
    (lead !== null && lead < LOOKUP_FIT_CEILING) ||
    scored.every(({ why }) => why.has('named_model'))
  )
}

function asLookupCard(candidate: TemplateSearchCandidate): TemplateSearchCandidate {
  return { ...candidate, fit: null, best: false }
}

function isStronger({ why }: Ranked): boolean {
  return !why.has('near_match') && !why.has('name_match')
}

function splitAlsoTry(ranked: Ranked[]): Pick<TemplateSearchResult, 'results' | 'alsoTry'> {
  const results: TemplateSearchCandidate[] = []
  const alsoTry: TemplateSearchCandidate[] = []
  let strongerSeen = false
  for (const item of ranked) {
    if (strongerSeen && item.why.has('near_match')) {
      if (alsoTry.length < ALSO_TRY_LIMIT) alsoTry.push(item.candidate)
      continue
    }
    strongerSeen ||= isStronger(item)
    results.push(item.candidate)
  }
  return { results, alsoTry }
}

export function parseSearchReply(
  body: unknown,
  describe: DescribeTemplate = () => null
): TemplateSearchResult | null {
  const reply = asRecord(body)
  if (!reply || !Array.isArray(reply.results)) return null
  const seen = new Set<string>()
  const ranked = reply.results.flatMap((value) => {
    const item = rankedFrom(value, describe)
    if (!item || seen.has(item.candidate.templateId)) return []
    seen.add(item.candidate.templateId)
    return [item]
  })
  const answer = answerOf(reply.answer)
  const lookup = isModelLookup(answer, ranked)
  const version = asRecord(reply.data)?.version
  return {
    answer,
    ...(lookup
      ? { results: ranked.map(({ candidate }) => asLookupCard(candidate)), alsoTry: [] }
      : splitAlsoTry(ranked)),
    lookup,
    dataVersion: typeof version === 'string' ? version : null,
    partnerSwitch: false,
    partnersShown: true
  }
}

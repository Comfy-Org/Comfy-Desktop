import {
  CORE_BETA_FEATURES_FLAG_KEY,
  oppositeArg,
  parseCoreBetaGrants,
  selectCoreBetaGrantArgs
} from './coreBetaGrants'
import type {
  CoreBetaGrant,
  CoreBetaPlan,
  CoreCommitState,
  CoreVersionState
} from './coreBetaGrants'
import { filterUnsupportedArgs } from './comfy-args'
import type { ComfyArgsSchema } from './comfy-args'
import type { IdClass } from './deviceId'
import type { FeatureFlagValue } from './telemetry'

export const CAMPAIGN_REGISTRY_KEY = 'desktop_campaigns'

const ENROL_VARIANT = 'enrol'

const MAX_CAMPAIGNS = 8
const MAX_GRANTS = 32
const MAX_EPOCHS = 16
const CAMPAIGN_KEY_RE = /^[a-z][a-z0-9_]{0,63}$/

export const ENROL_MAX_AGE_MS = 48 * 60 * 60 * 1000
const ENROL_FUTURE_SKEW_MS = 60 * 60 * 1000
export const HOLD_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

const AGENT_PASS_THROUGH_FIELD = 'agent_requirements_override'

const BETA_EXEMPT_ARG = '--enable-agent'

export interface CampaignRegistryEntry {
  readonly key: string
  readonly args: readonly string[]
}

export interface CampaignGrant {
  readonly grant: CoreBetaGrant
  readonly epoch: number
  readonly epochs: readonly number[]
  readonly requiresArgs: readonly string[]
}

export interface CampaignAnswer {
  readonly enrol: boolean
  readonly grants: readonly CampaignGrant[]
  readonly payload: unknown
  readonly fetchedAt?: number
}

export interface CampaignRecord {
  readonly epoch: number
  readonly enrolledAt: number
}

export type CampaignRecords = Readonly<Record<string, Readonly<Record<string, CampaignRecord>>>>

function isEnableArg(arg: unknown): arg is string {
  return typeof arg === 'string' && arg.startsWith('--enable-')
}

function isEpoch(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

export function parseCampaignRegistry(
  value: FeatureFlagValue | undefined,
  payload: unknown
): CampaignRegistryEntry[] | undefined {
  if (value === undefined) return undefined
  if (value === false || !Array.isArray(payload) || payload.length > MAX_CAMPAIGNS) return []
  const entries: CampaignRegistryEntry[] = []
  const seen = new Set<string>([CORE_BETA_FEATURES_FLAG_KEY, CAMPAIGN_REGISTRY_KEY])
  for (const candidate of payload) {
    if (!candidate || typeof candidate !== 'object') continue
    const { key, args } = candidate as { key?: unknown; args?: unknown }
    if (typeof key !== 'string' || !CAMPAIGN_KEY_RE.test(key) || seen.has(key)) continue
    if (!Array.isArray(args) || args.length === 0 || !args.every(isEnableArg)) continue
    seen.add(key)
    entries.push({ key, args: [...args] })
  }
  return entries
}

export function campaignArgInScope(arg: string, betaEnabled: boolean): boolean {
  return betaEnabled || arg === BETA_EXEMPT_ARG
}

export function scopeCampaignRegistry(
  registry: readonly CampaignRegistryEntry[],
  betaEnabled: boolean
): CampaignRegistryEntry[] {
  return registry.flatMap(({ key, args }) => {
    const inScope = args.filter((arg) => campaignArgInScope(arg, betaEnabled))
    return inScope.length > 0 ? [{ key, args: inScope }] : []
  })
}

function parseCampaignGrant(candidate: unknown): CampaignGrant | null {
  const [grant] = parseCoreBetaGrants(true, { flags: [candidate] })
  if (grant === undefined || !isEnableArg(grant.arg)) return null
  const { enrolment, requires_args } = candidate as { enrolment?: unknown; requires_args?: unknown }
  if (!enrolment || typeof enrolment !== 'object') return null
  const { epoch, epochs } = enrolment as { epoch?: unknown; epochs?: unknown }
  if (!isEpoch(epoch) || !Array.isArray(epochs) || epochs.length > MAX_EPOCHS) return null
  if (!epochs.every(isEpoch) || !epochs.includes(epoch)) return null
  let requiresArgs: string[] = []
  if (requires_args !== undefined) {
    if (!Array.isArray(requires_args) || !requires_args.every((arg) => typeof arg === 'string'))
      return null
    requiresArgs = [...requires_args]
  }
  return { grant, epoch, epochs: [...epochs], requiresArgs }
}

export function parseCampaignAnswer(
  value: FeatureFlagValue | undefined,
  payload: unknown,
  fetchedAt?: number
): CampaignAnswer | undefined {
  if (value === undefined) return undefined
  const answer = { enrol: value === ENROL_VARIANT, payload, fetchedAt }
  const requested =
    value !== false && payload && typeof payload === 'object' && 'grants' in payload
      ? payload.grants
      : undefined
  if (!Array.isArray(requested) || requested.length > MAX_GRANTS) return { ...answer, grants: [] }
  const grants: CampaignGrant[] = []
  for (const candidate of requested) {
    const grant = parseCampaignGrant(candidate)
    if (grant !== null) grants.push(grant)
  }
  const args = new Set(grants.map(({ grant }) => grant.arg))
  return { ...answer, grants: args.size === grants.length ? grants : [] }
}

export function parseCampaignRecords(entries: Record<string, unknown>): CampaignRecords {
  const records: Record<string, Record<string, CampaignRecord>> = Object.create(null)
  for (const [key, byArg] of Object.entries(entries)) {
    if (!byArg || typeof byArg !== 'object') continue
    for (const [arg, record] of Object.entries(byArg)) {
      const { epoch, enrolledAt } = (record ?? {}) as { epoch?: unknown; enrolledAt?: unknown }
      if (!isEpoch(epoch) || typeof enrolledAt !== 'number') continue
      ;(records[key] ??= Object.create(null))[arg] = { epoch, enrolledAt }
    }
  }
  return records
}

function heldRecord(
  records: CampaignRecords,
  key: string,
  candidate: CampaignGrant
): CampaignRecord | undefined {
  const record = records[key]?.[candidate.grant.arg]
  return record !== undefined && candidate.epochs.includes(record.epoch) ? record : undefined
}

function candidateEligible(
  answer: CampaignAnswer,
  key: string,
  candidate: CampaignGrant,
  records: CampaignRecords,
  now: number,
  idClass: IdClass
): boolean {
  const member = heldRecord(records, key, candidate) !== undefined
  return (member || answer.enrol) && answerRefusal(answer, member, now, idClass) === null
}

export function campaignCandidateGrants(
  registry: readonly CampaignRegistryEntry[],
  answers: ReadonlyMap<string, CampaignAnswer>,
  records: CampaignRecords,
  now: number,
  idClass: IdClass
): CoreBetaGrant[] {
  return registry.flatMap(({ key, args }) => {
    const answer = answers.get(key)
    if (!answer) return []
    return answer.grants
      .filter(
        (candidate) =>
          args.includes(candidate.grant.arg) &&
          candidateEligible(answer, key, candidate, records, now, idClass)
      )
      .map((candidate) => candidate.grant)
  })
}

export interface CampaignFacts {
  readonly registry: readonly CampaignRegistryEntry[]
  readonly answers: ReadonlyMap<string, CampaignAnswer>
  readonly records: CampaignRecords
  readonly betaEnabled: boolean
  readonly presentArgs: readonly string[]
  readonly core: CoreVersionState
  readonly commits: CoreCommitState
  readonly schema: ComfyArgsSchema
  readonly idClass: IdClass
  readonly now: number
}

export interface CampaignApplied {
  readonly key: string
  readonly grant: CoreBetaGrant
  readonly epoch: number
  readonly enrolledNow: boolean
  readonly payload: unknown
  readonly fetchedAt?: number
}

export type CampaignMissReason =
  | 'present'
  | 'requires_args'
  | 'gates'
  | 'unsupported'
  | 'stale_answer'
  | 'id_class'
  | 'record_failed'
  | 'no_answer'

export interface CampaignMiss {
  readonly key: string
  readonly arg: string
  readonly member: boolean
  readonly reason: CampaignMissReason
}

export interface CampaignPlan {
  readonly applied: readonly CampaignApplied[]
  readonly misses: readonly CampaignMiss[]
  readonly trace: readonly string[]
}

function answerFresh(
  answer: CampaignAnswer,
  now: number,
  maxAgeMs: number,
  skewMs: number
): boolean {
  if (answer.fetchedAt === undefined) return false
  const age = now - answer.fetchedAt
  return age <= maxAgeMs && age >= -skewMs
}

function answerRefusal(
  answer: CampaignAnswer,
  member: boolean,
  now: number,
  idClass: IdClass
): readonly [CampaignMissReason, string] | null {
  if (member)
    return answerFresh(answer, now, HOLD_MAX_AGE_MS, HOLD_MAX_AGE_MS)
      ? null
      : ['stale_answer', 'the answer holding it is older than 7 days']
  if (!answerFresh(answer, now, ENROL_MAX_AGE_MS, ENROL_FUTURE_SKEW_MS))
    return ['stale_answer', 'the enrol answer is missing a fetch time or older than 48 h']
  return idClass === 'machine_derived' ? null : ['id_class', `id class ${idClass}`]
}

export function campaignPresentArgs(
  userArgs: readonly string[],
  slot0: Pick<CoreBetaPlan, 'assetsArgs' | 'applied'>
): string[] {
  return [...userArgs, ...slot0.assetsArgs, ...slot0.applied.map((grant) => grant.arg)]
}

export function planCampaignArgs(facts: CampaignFacts): CampaignPlan {
  const applied: CampaignApplied[] = []
  const misses: CampaignMiss[] = []
  const trace: string[] = []
  const present = new Set(facts.presentArgs)
  const answered = new Set<string>()
  for (const { key, args } of facts.registry) {
    const answer = facts.answers.get(key)
    if (!answer) continue
    for (const candidate of answer.grants) {
      const { arg } = candidate.grant
      if (!campaignArgInScope(arg, facts.betaEnabled)) continue
      if (!args.includes(arg)) {
        trace.push(`[core-campaign] ${key}: ${arg} refused: not listed for this campaign`)
        continue
      }
      answered.add(`${key}:${arg}`)
      const record = heldRecord(facts.records, key, candidate)
      const member = record !== undefined
      if (!member && !answer.enrol) continue

      const miss = (reason: CampaignMissReason, detail: string): void => {
        misses.push({ key, arg, member, reason })
        trace.push(`[core-campaign] ${key}: ${arg} ${member ? 'idle' : 'not enrolled'}: ${detail}`)
      }
      const opposite = oppositeArg(arg)
      if (present.has(arg) || (opposite !== null && present.has(opposite))) {
        miss('present', 'already decided by the launch args or an earlier grant')
        continue
      }
      const missing = candidate.requiresArgs.filter(
        (required) =>
          !present.has(required) || filterUnsupportedArgs([required], facts.schema).length === 0
      )
      if (missing.length > 0) {
        miss('requires_args', `requires ${missing.join(' ')}`)
        continue
      }
      const refusal = answerRefusal(answer, member, facts.now, facts.idClass)
      if (refusal !== null) {
        miss(...refusal)
        continue
      }
      const withheld: string[] = []
      const selected = selectCoreBetaGrantArgs(
        [candidate.grant],
        facts.core,
        true,
        [],
        facts.commits,
        withheld,
        (line) => trace.push(line)
      )
      if (selected.length === 0) {
        miss('gates', withheld.join('; '))
        continue
      }
      if (filterUnsupportedArgs([arg], facts.schema).length === 0) {
        miss('unsupported', 'not supported by this core')
        continue
      }
      const epoch = record?.epoch ?? candidate.epoch
      trace.push(
        `[core-campaign] ${key}: ${arg} ${member ? 'held' : 'would enrol at spawn'}, epoch ${epoch}`
      )
      present.add(arg)
      applied.push({
        key,
        grant: candidate.grant,
        epoch,
        enrolledNow: !member,
        payload: answer.payload,
        fetchedAt: answer.fetchedAt
      })
    }
  }
  for (const [key, byArg] of Object.entries(facts.records)) {
    for (const arg of Object.keys(byArg)) {
      if (answered.has(`${key}:${arg}`) || !campaignArgInScope(arg, facts.betaEnabled)) continue
      misses.push({ key, arg, member: true, reason: 'no_answer' })
      trace.push(`[core-campaign] ${key}: ${arg} idle: no live answer grants it`)
    }
  }
  return { applied, misses, trace }
}

export function enrolledAgentOverride(
  campaigns: {
    registry: readonly CampaignRegistryEntry[]
    answers: ReadonlyMap<string, CampaignAnswer>
  },
  records: CampaignRecords,
  now: number,
  idClass: IdClass
): { override: unknown } | null {
  for (const { key, args } of campaigns.registry) {
    const answer = campaigns.answers.get(key)
    if (!answer || !args.includes('--enable-agent')) continue
    const candidate = answer.grants.find(({ grant }) => grant.arg === '--enable-agent')
    if (!candidate || !candidateEligible(answer, key, candidate, records, now, idClass)) continue
    const payload = answer.payload
    return {
      override:
        payload && typeof payload === 'object'
          ? (payload as Record<string, unknown>)[AGENT_PASS_THROUGH_FIELD]
          : undefined
    }
  }
  return null
}

export function appliedPassThrough(applied: readonly CampaignApplied[], arg: string): unknown {
  const payload = applied.find((entry) => entry.grant.arg === arg)?.payload
  if (!payload || typeof payload !== 'object') return undefined
  return (payload as Record<string, unknown>)[AGENT_PASS_THROUGH_FIELD]
}

export function heldArgUnanswered(
  misses: readonly CampaignMiss[],
  campaigns: {
    registry: readonly CampaignRegistryEntry[]
    answers: ReadonlyMap<string, CampaignAnswer>
  },
  arg: string
): boolean {
  return misses.some(
    (miss) =>
      miss.member &&
      miss.arg === arg &&
      miss.reason === 'no_answer' &&
      !campaigns.answers.has(miss.key) &&
      campaigns.registry.some(({ key, args }) => key === miss.key && args.includes(arg))
  )
}

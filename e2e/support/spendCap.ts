import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export type RealAppsTier = 'free' | 'paid' | 'open'

export const LARGEST_UNDERESTIMATE = 2.5
export const DEFAULT_RESERVE_CENTS = 50

export interface SpendRun {
  id: string
  cents: number | null
  at: string
}

export interface SpendLedger {
  capCents: number
  startCents: number | null
  runs: SpendRun[]
}

export interface SpendCheck {
  ok: boolean
  spentCents: number
  leftCents: number
  reason: string
}

export function realAppsTier(env: NodeJS.ProcessEnv = process.env): RealAppsTier {
  const tier = env['REAL_APPS_TIER']
  if (tier === 'free' || tier === 'paid') return tier
  if (tier === undefined || tier === '') return 'open'
  throw new Error(`REAL_APPS_TIER must be free or paid, not "${tier}"`)
}

export function spendCapCents(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env['REAL_APPS_SPEND_CAP_CENTS']
  if (raw === undefined || raw.trim() === '') return null
  const cap = Number(raw)
  return Number.isFinite(cap) && cap >= 0 ? cap : null
}

export function ledgerPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(
    env['REAL_APPS_SPEND_LEDGER'] ?? path.join('real-evidence', 'spend-ledger.json')
  )
}

export function readLedger(file: string, capCents: number): SpendLedger {
  if (!existsSync(file)) return { capCents, startCents: null, runs: [] }
  const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<SpendLedger>
  return {
    capCents,
    startCents: typeof saved.startCents === 'number' ? saved.startCents : null,
    runs: Array.isArray(saved.runs) ? saved.runs : []
  }
}

export function writeLedger(file: string, ledger: SpendLedger): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(ledger, null, 2))
}

export function spentCents(ledger: SpendLedger, balanceCents: number | null): number {
  const recorded = ledger.runs.reduce((sum, run) => sum + (run.cents ?? 0), 0)
  const byBalance =
    ledger.startCents !== null && balanceCents !== null ? ledger.startCents - balanceCents : 0
  return Math.max(recorded, byBalance, 0)
}

export function estimateCents(shown: string): number | null {
  const dollars = [...shown.matchAll(/\$\s*(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]))
  if (dollars.length) return Math.max(...dollars) * 100
  const credits = [...shown.matchAll(/(\d[\d,]*)\s*credits?/gi)].map((m) =>
    Number(m[1]!.replace(/,/g, ''))
  )
  return credits.length ? (Math.max(...credits) / 211) * 100 : null
}

export function reserveCents(shown: string | null | undefined): number {
  const estimate = shown ? estimateCents(shown) : null
  return estimate === null ? DEFAULT_RESERVE_CENTS : estimate * LARGEST_UNDERESTIMATE
}

export function checkSpend(
  ledger: SpendLedger,
  balanceCents: number | null,
  reserve: number
): SpendCheck {
  const spent = spentCents(ledger, balanceCents)
  const left = ledger.capCents - spent
  if (ledger.startCents === null && balanceCents === null)
    return {
      ok: false,
      spentCents: spent,
      leftCents: left,
      reason: 'the credit balance cannot be read, so spending cannot be capped'
    }
  if (reserve > left)
    return {
      ok: false,
      spentCents: spent,
      leftCents: left,
      reason: `spend cap: ${spent.toFixed(2)} of ${ledger.capCents} cents spent, this run may cost up to ${reserve.toFixed(2)}`
    }
  return { ok: true, spentCents: spent, leftCents: left, reason: '' }
}

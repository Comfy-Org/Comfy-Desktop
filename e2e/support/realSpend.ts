import { test } from '@playwright/test'
import {
  checkSpend,
  ledgerPath,
  readLedger,
  realAppsTier,
  reserveCents,
  spendCapCents,
  writeLedger,
  type RealAppsTier
} from './spendCap'

export const P2I_RESERVE_CENTS = 10

function projectName(): string {
  try {
    return test.info().project.name
  } catch {
    return ''
  }
}

export function currentTier(): RealAppsTier {
  const project = projectName()
  if (project.startsWith('real-apps-free')) return 'free'
  if (project === 'real-apps-paid') return 'paid'
  return realAppsTier()
}

export async function spendGate(
  balance: () => Promise<number | null>,
  reserve: number,
  what: string
): Promise<void> {
  if (currentTier() !== 'paid') return
  const cap = spendCapCents()
  if (cap === null) {
    test.skip(true, 'the paid tier needs REAL_APPS_SPEND_CAP_CENTS')
    return
  }
  const file = ledgerPath()
  const ledger = readLedger(file, cap)
  const now = await balance()
  if (ledger.startCents === null && now !== null) {
    ledger.startCents = now
    writeLedger(file, ledger)
  }
  const check = checkSpend(ledger, now, reserve)
  console.log(
    `[spend] ${what}: ${check.spentCents.toFixed(2)} of ${cap} cents spent, reserve ${reserve.toFixed(2)}`
  )
  test.skip(!check.ok, `${what}: ${check.reason}`)
}

export function reserveForShown(shown: string | null | undefined): number {
  return reserveCents(shown)
}

export function recordSpend(id: string, cents: number | null): void {
  if (currentTier() !== 'paid') return
  const file = ledgerPath()
  const ledger = readLedger(file, spendCapCents() ?? 0)
  ledger.runs.push({ id, cents, at: new Date().toISOString() })
  writeLedger(file, ledger)
}

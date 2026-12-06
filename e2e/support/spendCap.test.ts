import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  checkSpend,
  DEFAULT_RESERVE_CENTS,
  estimateCents,
  LARGEST_UNDERESTIMATE,
  readLedger,
  realAppsTier,
  reserveCents,
  spendCapCents,
  spentCents,
  writeLedger,
  type SpendLedger
} from './spendCap'

const ledger = (over: Partial<SpendLedger> = {}): SpendLedger => ({
  capCents: 100,
  startCents: 1000,
  runs: [],
  ...over
})

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('which real-apps tier runs', () => {
  it('is free or paid when asked for, and open when not set', () => {
    expect(realAppsTier({ REAL_APPS_TIER: 'free' })).toBe('free')
    expect(realAppsTier({ REAL_APPS_TIER: 'paid' })).toBe('paid')
    expect(realAppsTier({})).toBe('open')
  })

  it('refuses a misspelt tier instead of running unguarded', () => {
    expect(() => realAppsTier({ REAL_APPS_TIER: 'Paid' })).toThrow(/free or paid/)
  })

  it('reads a spend cap in cents, and has none when it is missing or not a number', () => {
    expect(spendCapCents({ REAL_APPS_SPEND_CAP_CENTS: '75' })).toBe(75)
    expect(spendCapCents({})).toBeNull()
    expect(spendCapCents({ REAL_APPS_SPEND_CAP_CENTS: 'lots' })).toBeNull()
    expect(spendCapCents({ REAL_APPS_SPEND_CAP_CENTS: '-1' })).toBeNull()
  })
})

describe('what a run may cost before it starts', () => {
  it('takes the upper dollar figure of the estimate the page shows', () => {
    expect(estimateCents('about 13 credits $0.06 for 1.0 s of video')).toBeCloseTo(6)
    expect(estimateCents('about 70 to 185 credits $0.33 to $0.88')).toBeCloseTo(88)
  })

  it('falls back to credits at 211 to the dollar', () => {
    expect(estimateCents('✦ 1,339')).toBeNull()
    expect(estimateCents('about 211 credits')).toBeCloseTo(100)
  })

  it(`reserves ${LARGEST_UNDERESTIMATE} times the estimate, because Bria charged 2.07 times its estimate on 2026-12-04`, () => {
    expect(reserveCents('about 13 credits $0.06')).toBeCloseTo(15)
  })

  it(`reserves ${DEFAULT_RESERVE_CENTS} cents when the page shows no price`, () => {
    expect(reserveCents('')).toBe(DEFAULT_RESERVE_CENTS)
    expect(reserveCents(null)).toBe(DEFAULT_RESERVE_CENTS)
  })
})

describe('what has been spent', () => {
  it('counts the larger of the recorded runs and the drop in the balance', () => {
    const runs = [
      { id: 'a', cents: 12.66, at: '' },
      { id: 'b', cents: null, at: '' }
    ]
    expect(spentCents(ledger({ runs }), 1000)).toBeCloseTo(12.66)
    expect(spentCents(ledger({ runs }), 970)).toBeCloseTo(30)
  })

  it('counts a run that never recorded its cost through the balance, as when Desktop closed mid-run', () => {
    expect(spentCents(ledger(), 998.8)).toBeCloseTo(1.2)
  })

  it('never goes below zero when credits are added during the run', () => {
    expect(spentCents(ledger(), 1500)).toBe(0)
  })
})

describe('whether the next run may start', () => {
  it('lets a run start while its reserve fits in what is left', () => {
    expect(checkSpend(ledger(), 950, 40)).toMatchObject({ ok: true, spentCents: 50, leftCents: 50 })
  })

  it('stops a run whose reserve does not fit', () => {
    const check = checkSpend(ledger(), 950, 60)
    expect(check.ok).toBe(false)
    expect(check.reason).toMatch(/50\.00 of 100 cents spent/)
  })

  it('stops every run when the balance cannot be read, so spending is never uncapped', () => {
    expect(checkSpend(ledger({ startCents: null }), null, 1).ok).toBe(false)
  })
})

describe('the ledger file', () => {
  it('starts empty, keeps runs across test files, and takes the cap of the current run', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'spend-'))
    dirs.push(dir)
    const file = path.join(dir, 'nested', 'ledger.json')
    expect(readLedger(file, 30)).toEqual({ capCents: 30, startCents: null, runs: [] })
    writeLedger(file, ledger({ runs: [{ id: 'run-bria', cents: 12.66, at: 'now' }] }))
    expect(readLedger(file, 30)).toEqual({
      capCents: 30,
      startCents: 1000,
      runs: [{ id: 'run-bria', cents: 12.66, at: 'now' }]
    })
  })
})

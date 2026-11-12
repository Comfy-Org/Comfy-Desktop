import { computed, reactive } from 'vue'
import { creditBalance, creditsOut } from '../../account'

/**
 * Milestone 12 · Add credits, ported from ComfyUI_frontend main (Jaewon's
 * dialog, behind billing_new_ux_enabled):
 *  - amounts and validation: packages/account-core/src/core/billing/
 *    addCredits/addCreditsAmount.ts (presets, $50 default, $5–$10,000,
 *    whole dollars);
 *  - credits per dollar: packages/shared-frontend-utils/src/creditsUtil.ts;
 *  - steps (amount → opening → checkout opened → landed): packages/
 *    account-ui/src/billing/addCredits/useAddCreditsDialog.ts.
 * Mocked: checkout "finishes in the browser" after a beat, the balance goes
 * up and the dialog closes (the app's watchForTopupBalanceUpdate).
 */
export const CREDITS_PER_USD = 211
export const PRESETS_CENTS = [1000, 2500, 5000, 10000] as const
const DEFAULT_CENTS = 5000
const BOUNDS = { minCents: 500, maxCents: 1_000_000 }

type Amount = { kind: 'preset'; cents: number } | { kind: 'custom'; input: string }
type Check =
  | { status: 'empty' }
  | { status: 'valid'; cents: number }
  | { status: 'invalid'; error: 'below_min' | 'above_max' | 'whole_dollars' }

export const addCredits = reactive({
  open: false,
  step: 'amount' as 'amount' | 'opened',
  opening: false,
  amount: { kind: 'preset', cents: DEFAULT_CENTS } as Amount
})

const WHOLE_DOLLARS = /^(\d+)(?:\.0*)?$/
const DECIMAL = /^\d*\.?\d*$/
function checkCents(cents: number): Check {
  if (cents < BOUNDS.minCents) return { status: 'invalid', error: 'below_min' }
  if (cents > BOUNDS.maxCents) return { status: 'invalid', error: 'above_max' }
  return { status: 'valid', cents }
}
/** Whole dollars only: 12, 12. and 12.00 are $12; anything else is an error. */
function check(a: Amount): Check {
  if (a.kind === 'preset') return checkCents(a.cents)
  const input = a.input.trim()
  if (input === '') return { status: 'empty' }
  const whole = WHOLE_DOLLARS.exec(input)
  if (whole) return checkCents(Number(whole[1]) * 100)
  if (!DECIMAL.test(input) || input === '.') return { status: 'invalid', error: 'whole_dollars' }
  return Math.round(Number(input) * 100) < BOUNDS.minCents
    ? { status: 'invalid', error: 'below_min' }
    : { status: 'invalid', error: 'whole_dollars' }
}

export const centsToCredits = (cents: number): number => Math.round((cents * CREDITS_PER_USD) / 100)
export const dollars = (cents: number): string => `$${(cents / 100).toLocaleString('en-US')}`
export const money = (cents: number): string =>
  `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`

export const amountCheck = computed(() => check(addCredits.amount))
export const pickedCents = computed(() =>
  amountCheck.value.status === 'valid' ? amountCheck.value.cents : undefined
)
/** The field's error, in the frontend's words (main.json addCreditsDialog). */
export const amountError = computed(() => {
  const c = amountCheck.value
  if (c.status !== 'invalid') return undefined
  if (c.error === 'below_min') return `Minimum is ${dollars(BOUNDS.minCents)}.`
  if (c.error === 'above_max')
    return `The largest top-up is ${dollars(BOUNDS.maxCents)}. Add more with another top-up.`
  return 'Whole dollars only.'
})

let timers: number[] = []
function clearTimers(): void {
  for (const t of timers) clearTimeout(t)
  timers = []
}

export function openAddCredits(): void {
  clearTimers()
  Object.assign(addCredits, {
    open: true,
    step: 'amount',
    opening: false,
    amount: { kind: 'preset', cents: DEFAULT_CENTS }
  })
}
/** ✕ or Close: nothing lands (mock); the card keeps the held prompt. */
export function closeAddCredits(): void {
  clearTimers()
  addCredits.open = false
}
export function pickPreset(cents: number): void {
  addCredits.amount = { kind: 'preset', cents }
}
export function typeAmount(input: string): void {
  addCredits.amount = { kind: 'custom', input }
}
/** Continue ↗: checkout opens in the browser; after a beat it "lands". */
export function continueToCheckout(): void {
  const cents = pickedCents.value
  if (cents === undefined || addCredits.opening) return
  addCredits.opening = true
  timers.push(
    window.setTimeout(() => {
      addCredits.opening = false
      addCredits.step = 'opened'
    }, 900),
    window.setTimeout(() => {
      creditBalance.value += centsToCredits(cents)
      creditsOut.value = false
      closeAddCredits()
    }, 3400)
  )
}
/** Reopen checkout ↗ (opened step): the browser tab again. */
export function reopenCheckout(): void {
  addCredits.opening = false
}

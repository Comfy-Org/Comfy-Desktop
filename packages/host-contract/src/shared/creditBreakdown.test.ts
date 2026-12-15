import { describe, expect, it } from 'vitest'

import { creditBreakdownOf } from './creditBreakdown'

const planStatus = {
  subscription_tier: 'STANDARD',
  subscription_state: 'active',
  billing_status: 'paid',
  period_credit_grant: { state: 'amount', credits: 4200, period: 'MONTHLY' },
  next_credit_refill_at: '2027-01-07T00:00:00Z'
}

describe('creditBreakdownOf', () => {
  it('splits plan credits from top-up credits on a paid plan', () => {
    expect(
      creditBreakdownOf(
        { amount_micros: 900, prepaid_balance_micros: 300, cloud_credit_balance_micros: 600 },
        planStatus
      )
    ).toEqual({
      plan: { tier: 'STANDARD', cents: 600, poolCredits: 4200, refillsAt: '2027-01-07T00:00:00Z' },
      topUpCents: 300
    })
  })

  it('prefers the display plan balance Cloud rounds for people', () => {
    expect(
      creditBreakdownOf(
        {
          amount_micros: 900,
          cloud_credit_balance_micros: 600,
          cloud_credit_display_balance_cents: 550
        },
        planStatus
      )?.plan?.cents
    ).toBe(550)
  })

  it.each([
    ['the free tier', { ...planStatus, subscription_tier: 'FREE' }],
    ['no tier at all', { subscription_state: 'never_subscribed' }],
    ['an ended plan', { ...planStatus, subscription_state: 'ended' }],
    ['a plan that grants no credits', { ...planStatus, period_credit_grant: { state: 'none' } }]
  ])('has no plan row for %s', (_what, status) => {
    expect(creditBreakdownOf({ amount_micros: 300, prepaid_balance_micros: 300 }, status)).toEqual({
      plan: null,
      topUpCents: 300
    })
  })

  it('counts nothing left when the workspace owes more than it holds', () => {
    expect(
      creditBreakdownOf(
        {
          amount_micros: 100,
          effective_balance_micros: -20,
          prepaid_balance_micros: 50,
          cloud_credit_balance_micros: 50
        },
        planStatus
      )
    ).toEqual({
      plan: { tier: 'STANDARD', cents: 0, poolCredits: 4200, refillsAt: '2027-01-07T00:00:00Z' },
      topUpCents: 0
    })
  })

  it('shows no refill date for a plan that ends or is paused', () => {
    const balance = { amount_micros: 600, cloud_credit_balance_micros: 600 }
    expect(
      creditBreakdownOf(balance, { ...planStatus, subscription_state: 'cancel_scheduled' })?.plan
        ?.refillsAt
    ).toBeNull()
    expect(
      creditBreakdownOf(balance, { ...planStatus, billing_status: 'paused' })?.plan
    ).toMatchObject({ cents: 0, refillsAt: null })
  })

  it.each([
    ['no status', { amount_micros: 1 }, null],
    ['no balance', null, planStatus],
    [
      'a balance Cloud marks unsure',
      { amount_micros: 1, effective_balance_authoritative: false },
      planStatus
    ],
    ['a balance with no amount', { currency: 'usd' }, planStatus]
  ])('gives no split for %s', (_what, balance, status) => {
    expect(creditBreakdownOf(balance, status)).toBeNull()
  })
})

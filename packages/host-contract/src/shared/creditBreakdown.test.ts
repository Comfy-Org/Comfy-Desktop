import { describe, expect, it } from 'vitest'

import { creditBreakdownOf, freeRunsOf } from './creditBreakdown'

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
    ['an ended plan', { ...planStatus, subscription_state: 'ended' }]
  ])('has no plan row for %s', (_what, status) => {
    expect(creditBreakdownOf({ amount_micros: 300, prepaid_balance_micros: 300 }, status)).toEqual({
      plan: null,
      topUpCents: 300
    })
  })

  it('names a paid plan that grants no monthly credits instead of calling it free', () => {
    expect(
      creditBreakdownOf(
        { amount_micros: 300, prepaid_balance_micros: 300 },
        { ...planStatus, period_credit_grant: { state: 'none' } },
        { free_tier_balance: { allowance: 5, remaining: 5 } }
      )
    ).toEqual({ plan: null, topUpCents: 300, planTier: 'STANDARD' })
  })

  it('adds the free runs left on the free plan', () => {
    const features = { free_tier_balance: { allowance: 5, used: 5, remaining: 0 } }
    expect(
      creditBreakdownOf({ amount_micros: 0 }, { subscription_tier: 'FREE' }, features)
    ).toEqual({ plan: null, topUpCents: 0, freeRuns: { left: 0, total: 5 } })
    expect(creditBreakdownOf({ amount_micros: 600 }, planStatus, features)).not.toHaveProperty(
      'freeRuns'
    )
  })

  it.each([
    ['no free runs answer', null],
    ['free runs turned off', { free_tier_balance: { allowance: 0, remaining: 0 } }],
    ['no runs left count', { free_tier_balance: { allowance: 5 } }]
  ])('shows no free runs for %s', (_what, features) => {
    expect(
      creditBreakdownOf({ amount_micros: 0 }, { subscription_tier: 'FREE' }, features)
    ).toEqual({ plan: null, topUpCents: 0 })
  })

  it('keeps the runs left between none and the allowance', () => {
    expect(freeRunsOf({ free_tier_balance: { allowance: 5, remaining: 9 } })).toEqual({
      left: 5,
      total: 5
    })
    expect(freeRunsOf({ free_tier_balance: { allowance: 5, remaining: -1 } })).toEqual({
      left: 0,
      total: 5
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

  it('lists plan credits left after a plan ends, so plan and top-up add up to the total', () => {
    const balance = {
      effective_balance_micros: 45416,
      cloud_credit_balance_micros: 41416,
      prepaid_balance_micros: 4000
    }
    expect(
      creditBreakdownOf(balance, {
        subscription_tier: 'STANDARD',
        subscription_state: 'ended',
        period_credit_grant: { state: 'unknown' }
      })
    ).toEqual({
      plan: { tier: 'STANDARD', cents: 41416, poolCredits: null, refillsAt: null, inactive: true },
      topUpCents: 4000
    })
    expect(
      creditBreakdownOf(balance, { ...planStatus, period_credit_grant: { state: 'none' } })
    ).toEqual({
      plan: {
        tier: 'STANDARD',
        cents: 41416,
        poolCredits: null,
        refillsAt: '2027-01-07T00:00:00Z'
      },
      topUpCents: 4000
    })
  })

  it('leaves the plan unnamed when an ended plan has no tier, and calls a plain free one Free', () => {
    const balance = {
      amount_micros: 500,
      cloud_credit_balance_micros: 400,
      prepaid_balance_micros: 100
    }
    expect(creditBreakdownOf(balance, { subscription_state: 'ended' })?.plan).toMatchObject({
      tier: '',
      cents: 400,
      inactive: true
    })
    expect(
      creditBreakdownOf(balance, { subscription_state: 'never_subscribed' })?.plan
    ).toMatchObject({ tier: 'FREE', cents: 400, inactive: true })
  })

  it('falls back to the renewal date when Cloud sends no refill date', () => {
    const { next_credit_refill_at: _refill, ...annualStatus } = planStatus
    expect(
      creditBreakdownOf(
        { amount_micros: 600, cloud_credit_balance_micros: 0 },
        { ...annualStatus, renewal_date: '2027-01-05T19:11:51Z' }
      )?.plan?.refillsAt
    ).toBe('2027-01-05T19:11:51Z')
  })

  it('shows no refill date for a plan that ends or is paused', () => {
    const balance = { amount_micros: 600, cloud_credit_balance_micros: 600 }
    expect(
      creditBreakdownOf(balance, {
        ...planStatus,
        renewal_date: '2027-01-05T19:11:51Z',
        subscription_state: 'cancel_scheduled'
      })?.plan?.refillsAt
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

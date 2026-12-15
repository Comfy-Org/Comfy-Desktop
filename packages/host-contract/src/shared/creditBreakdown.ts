import type { CreditBreakdown, FreeRuns } from '../types/ipc'

type Fields = Record<string, unknown>

const NO_PLAN_STATES = new Set(['never_subscribed', 'ended'])
const NO_REFILL_STATES = new Set(['cancel_scheduled', 'paused'])

function fieldsOf(body: unknown): Fields | null {
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Fields) : null
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function poolCreditsOf(grant: Fields | null): number | null {
  if (grant?.['state'] !== 'amount') return null
  const credits = finite(grant['credits'])
  return credits !== null && credits > 0 ? credits : null
}

function paidTierOf(status: Fields): string | null {
  const tier = text(status['subscription_tier'])
  if (!tier || tier === 'FREE') return null
  return NO_PLAN_STATES.has(text(status['subscription_state']) ?? '') ? null : tier
}

function endedPlan(status: Fields): boolean {
  return text(status['subscription_state']) === 'ended'
}

function grantsCredits(status: Fields): boolean {
  return fieldsOf(status['period_credit_grant'])?.['state'] !== 'none'
}

function refillsAtOf(status: Fields): string | null {
  if (status['billing_status'] === 'paused') return null
  if (NO_REFILL_STATES.has(text(status['subscription_state']) ?? '')) return null
  return text(status['next_credit_refill_at']) ?? text(status['renewal_date'])
}

export function freeRunsOf(featuresBody: unknown): FreeRuns | null {
  const balance = fieldsOf(fieldsOf(featuresBody)?.['free_tier_balance'])
  const total = finite(balance?.['allowance'])
  const left = finite(balance?.['remaining'])
  if (total === null || total <= 0 || left === null) return null
  return { left: Math.min(Math.max(Math.floor(left), 0), total), total }
}

export function creditBreakdownOf(
  balanceBody: unknown,
  statusBody: unknown,
  featuresBody?: unknown
): CreditBreakdown | null {
  const balance = fieldsOf(balanceBody)
  const status = fieldsOf(statusBody)
  if (!balance || !status || balance['effective_balance_authoritative'] === false) return null
  const available = finite(balance['effective_balance_micros']) ?? finite(balance['amount_micros'])
  if (available === null) return null
  const overdrawn = available < 0
  const topUpCents = overdrawn ? 0 : Math.max(finite(balance['prepaid_balance_micros']) ?? 0, 0)
  const planCents = Math.max(
    overdrawn || status['billing_status'] === 'paused'
      ? 0
      : (finite(balance['cloud_credit_display_balance_cents']) ??
          finite(balance['cloud_credit_balance_micros']) ??
          0),
    0
  )
  const tier = paidTierOf(status)
  if (tier && grantsCredits(status)) {
    return {
      plan: {
        tier,
        cents: planCents,
        poolCredits: poolCreditsOf(fieldsOf(status['period_credit_grant'])),
        refillsAt: refillsAtOf(status)
      },
      topUpCents
    }
  }
  if (tier) {
    return planCents > 0
      ? {
          plan: { tier, cents: planCents, poolCredits: null, refillsAt: refillsAtOf(status) },
          topUpCents
        }
      : { plan: null, topUpCents, planTier: tier }
  }
  const freeRuns = freeRunsOf(featuresBody)
  const plan =
    planCents > 0
      ? {
          tier: text(status['subscription_tier']) ?? (endedPlan(status) ? '' : 'FREE'),
          cents: planCents,
          poolCredits: null,
          refillsAt: null,
          inactive: true
        }
      : null
  return { plan, topUpCents, ...(freeRuns ? { freeRuns } : {}) }
}

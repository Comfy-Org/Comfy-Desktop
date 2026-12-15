import type { CreditBreakdown } from '../types/ipc'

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

function hasPlan(status: Fields, tier: string | null): tier is string {
  if (!tier || tier === 'FREE') return false
  if (NO_PLAN_STATES.has(text(status['subscription_state']) ?? '')) return false
  return fieldsOf(status['period_credit_grant'])?.['state'] !== 'none'
}

function refillsAtOf(status: Fields): string | null {
  if (status['billing_status'] === 'paused') return null
  if (NO_REFILL_STATES.has(text(status['subscription_state']) ?? '')) return null
  return text(status['next_credit_refill_at'])
}

export function creditBreakdownOf(
  balanceBody: unknown,
  statusBody: unknown
): CreditBreakdown | null {
  const balance = fieldsOf(balanceBody)
  const status = fieldsOf(statusBody)
  if (!balance || !status || balance['effective_balance_authoritative'] === false) return null
  const available = finite(balance['effective_balance_micros']) ?? finite(balance['amount_micros'])
  if (available === null) return null
  const overdrawn = available < 0
  const topUpCents = overdrawn ? 0 : Math.max(finite(balance['prepaid_balance_micros']) ?? 0, 0)
  const tier = text(status['subscription_tier'])
  if (!hasPlan(status, tier)) return { plan: null, topUpCents }
  const planCents =
    overdrawn || status['billing_status'] === 'paused'
      ? 0
      : (finite(balance['cloud_credit_display_balance_cents']) ??
        finite(balance['cloud_credit_balance_micros']) ??
        0)
  return {
    plan: {
      tier,
      cents: Math.max(planCents, 0),
      poolCredits: poolCreditsOf(fieldsOf(status['period_credit_grant'])),
      refillsAt: refillsAtOf(status)
    },
    topUpCents
  }
}

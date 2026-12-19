import type {
  CreditBalanceState,
  CreditBreakdown
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { creditBreakdownOf } from '@comfyorg/desktop-host-contract/src/shared/creditBreakdown'
import { CLOUD_CONFIG } from './config'

export const CREDIT_BALANCE_MIN_INTERVAL_MS = 30_000

const SIGNED_OUT: CreditBalanceState = { status: 'signed_out' }

class BalanceRestrictedError extends Error {}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function balanceCentsOf(body: unknown): number | null {
  const fields = (body ?? {}) as Record<string, unknown>
  return finite(fields['effective_balance_micros']) ?? finite(fields['amount_micros'])
}

export class CreditBalance {
  private state: CreditBalanceState = { status: 'loading' }
  private inFlight: Promise<void> | null = null
  private forceQueued = false
  private authVersion = 0
  private lastFetchAt = Number.NEGATIVE_INFINITY

  constructor(
    private readonly session: {
      isSignedIn(): boolean
      getAccessToken(): Promise<string | null>
      rejectAccessToken(accessToken: string): void
    },
    private readonly broadcast: (state: CreditBalanceState) => void
  ) {}

  current(): CreditBalanceState {
    return this.session.isSignedIn() ? this.state : SIGNED_OUT
  }

  authChanged(): void {
    this.authVersion += 1
    this.publish({ status: 'loading' })
    void this.refresh(true)
  }

  async refresh(force = false): Promise<CreditBalanceState> {
    if (this.inFlight) this.forceQueued ||= force
    else if (this.session.isSignedIn() && (force || this.isStale())) {
      this.inFlight = this.fetchOnce()
    }
    await this.inFlight
    return this.current()
  }

  private isStale(): boolean {
    if (this.state.status === 'error') return true
    return Date.now() - this.lastFetchAt >= CREDIT_BALANCE_MIN_INTERVAL_MS
  }

  private async getCloud(path: string, accessToken: string): Promise<Response> {
    const res = await fetch(`${CLOUD_CONFIG.apiBase}/${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000)
    })
    if (res.status === 401) this.session.rejectAccessToken(accessToken)
    return res
  }

  private async readOptional(path: string, accessToken: string): Promise<unknown> {
    const res = await this.getCloud(path, accessToken).catch(() => null)
    return res?.ok ? res.json().catch(() => null) : null
  }

  private async readBalance(accessToken: string): Promise<{ res: Response; body: unknown }> {
    const res = await this.getCloud('billing/balance', accessToken)
    if (res.status === 403) throw new BalanceRestrictedError()
    const body: unknown = res.ok ? await res.json().catch(() => null) : null
    return { res, body }
  }

  private async fetchReady(
    accessToken: string
  ): Promise<{ cents: number; breakdown?: CreditBreakdown }> {
    const [{ res, body }, status, features] = await Promise.all([
      this.readBalance(accessToken),
      this.readOptional('billing/status', accessToken),
      this.readOptional('features', accessToken)
    ])
    const cents = balanceCentsOf(body)
    if (cents === null) throw new Error(`Credit balance unreadable: HTTP ${res.status}`)
    const breakdown = creditBreakdownOf(body, status, features)
    return breakdown ? { cents, breakdown } : { cents }
  }

  private async fetchOnce(): Promise<void> {
    this.lastFetchAt = Date.now()
    const authVersion = this.authVersion
    let next: CreditBalanceState | null
    try {
      const token = await this.session.getAccessToken()
      if (!token) throw new Error('No Cloud access token')
      next = { status: 'ready', ...(await this.fetchReady(token)) }
    } catch (error) {
      if (error instanceof BalanceRestrictedError) next = { status: 'restricted' }
      else
        next =
          this.state.status === 'ready' || this.state.status === 'restricted'
            ? null
            : { status: 'error' }
    }
    const refetch = this.forceQueued
    const sameAuth = authVersion === this.authVersion
    this.inFlight = null
    this.forceQueued = false
    if (next && sameAuth && !(refetch && next.status === 'error')) this.publish(next)
    if (refetch) void this.refresh(true)
  }

  private publish(state: CreditBalanceState): void {
    this.state = state
    this.broadcast(this.current())
  }
}

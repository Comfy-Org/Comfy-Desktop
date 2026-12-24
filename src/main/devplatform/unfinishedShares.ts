import type { WebContents } from 'electron'

type Translate = (key: string, params?: Record<string, string | number>) => string

export interface UnfinishedShare {
  id: string
  name: string
  continuesNextStart: boolean
  stopsWithPanel: WebContents | null
}

export type NamedShare = Pick<UnfinishedShare, 'name' | 'continuesNextStart'>

function shareLine(shares: readonly NamedShare[], key: string, t: Translate): string[] {
  const [first] = shares
  if (!first) return []
  return [
    shares.length === 1
      ? t(`${key}One`, { name: first.name })
      : t(`${key}Many`, { count: shares.length })
  ]
}

export function unfinishedShareLines(
  shares: readonly NamedShare[],
  leaving: 'shareQuit' | 'shareClose',
  t: Translate
): string[] {
  const continuing = shares.filter(({ continuesNextStart }) => continuesNextStart)
  const stopping = shares.filter(({ continuesNextStart }) => !continuesNextStart)
  return [
    ...shareLine(stopping, `${leaving}.detail`, t),
    ...shareLine(continuing, 'shareQuit.continues', t)
  ]
}

let readShares: () => UnfinishedShare[] = () => []
const agreedToStop = new Set<string>()

export function trackUnfinishedShares(read: () => UnfinishedShare[]): void {
  readShares = read
  agreedToStop.clear()
}

export function sharesStoppedByQuitting(): UnfinishedShare[] {
  return readShares().filter(({ id }) => !agreedToStop.has(id))
}

export function sharesStoppedByClosing(
  panel: WebContents | undefined,
  quitsDesktop: boolean
): UnfinishedShare[] {
  const shares = sharesStoppedByQuitting()
  if (quitsDesktop) return shares
  return shares.filter(({ stopsWithPanel }) => stopsWithPanel !== null && stopsWithPanel === panel)
}

export function agreeToStopShares(
  named: readonly UnfinishedShare[],
  panel: WebContents | undefined,
  quitsDesktop: boolean
): void {
  const namedIds = new Set(named.map(({ id }) => id))
  for (const { id } of sharesStoppedByClosing(panel, quitsDesktop)) {
    if (namedIds.has(id)) agreedToStop.add(id)
  }
}

export function forgetAgreedShares(): void {
  agreedToStop.clear()
}

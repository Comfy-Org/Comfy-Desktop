import type { WebContents } from 'electron'

export const PAGE_ANSWER_TIMEOUT_MS = 5_000

const vetoListeners = new Map<WebContents, () => void>()

export function takeUnloadVeto(contents: WebContents): boolean {
  const listener = vetoListeners.get(contents)
  if (!listener) return false
  listener()
  return true
}

export type LeaveOutcome = 'left' | 'vetoed' | 'interrupted' | 'unanswered'

export async function tryToLeave(
  contents: WebContents,
  leave: () => Promise<boolean>,
  answerTimeoutMs = PAGE_ANSWER_TIMEOUT_MS
): Promise<LeaveOutcome> {
  let vetoed!: () => void
  const veto = new Promise<LeaveOutcome>((resolve) => (vetoed = () => resolve('vetoed')))
  const unanswered = new Promise<LeaveOutcome>((resolve) =>
    setTimeout(() => resolve('unanswered'), answerTimeoutMs)
  )
  vetoListeners.set(contents, vetoed)
  try {
    return await Promise.race([
      veto,
      unanswered,
      leave().then((left) => (left ? 'left' : 'interrupted'))
    ])
  } finally {
    if (vetoListeners.get(contents) === vetoed) vetoListeners.delete(contents)
  }
}

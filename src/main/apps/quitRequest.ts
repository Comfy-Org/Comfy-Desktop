import type { QuitQuestion } from './appsQuitPrompt'

export interface QuitRequestSources {
  question: () => QuitQuestion | null
  running: () => readonly unknown[]
  ask: (question: QuitQuestion) => Promise<boolean>
  quit: () => void
}

export type RequestQuit = (readyToExit?: () => void) => Promise<void>

export function createQuitRequest(sources: QuitRequestSources): RequestQuit {
  let pending: Promise<void> | null = null
  let readySteps: (() => void)[] = []

  async function confirmAndQuit(): Promise<void> {
    const agreedToStop = new Set<unknown>()
    let question = sources.question()
    while (question !== null) {
      const named = sources.running()
      if (!(await sources.ask(question))) return
      for (const run of named) agreedToStop.add(run)
      if (sources.running().every((run) => agreedToStop.has(run))) break
      question = sources.question()
    }
    try {
      for (const readyToExit of readySteps) readyToExit()
    } catch (err) {
      console.error('Quit stopped: could not get ready to exit', err)
      return
    }
    sources.quit()
  }

  return (readyToExit) => {
    if (readyToExit) readySteps.push(readyToExit)
    if (pending) return pending
    pending = confirmAndQuit().finally(() => {
      pending = null
      readySteps = []
    })
    return pending
  }
}

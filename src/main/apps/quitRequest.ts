import type { QuitQuestion } from './appsQuitPrompt'

export interface QuitRequestSources {
  question: () => QuitQuestion | null
  ask: (question: QuitQuestion) => Promise<boolean>
  quit: () => void
}

export type RequestQuit = (readyToExit?: () => void) => Promise<void>

function sameQuestion(a: QuitQuestion, b: QuitQuestion): boolean {
  return a.title === b.title && a.message === b.message && a.note === b.note
}

export function createQuitRequest(sources: QuitRequestSources): RequestQuit {
  let pending: Promise<void> | null = null
  let readySteps: (() => void)[] = []

  async function confirmAndQuit(): Promise<void> {
    let question = sources.question()
    while (question !== null) {
      if (!(await sources.ask(question))) return
      const now = sources.question()
      if (now === null || sameQuestion(now, question)) break
      question = now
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

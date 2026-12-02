import { flow } from '../setup/setupFlow'
import { templateDownloads } from '../downloads/templateDownloads'
import { hint, setInspect } from '../inspect/inspectState'
import { tuner } from '../uiTuner'
import { press, setTimeScale, sleep, waitFor, type RunAction } from './runner'
import type { RunName } from './types'

const BUILD_BUTTON = '[aria-label$="Change build"]'

async function pickBuild(name: string | undefined): Promise<void> {
  if (!name) return
  const button = await waitFor(BUILD_BUTTON, 6000)
  if (!button || (button.getAttribute('aria-label') ?? '').includes(name)) return
  press(button)
  const row = await waitFor({ text: name, in: '[role="menu"] [role^="menuitem"]' }, 3000)
  if (row) press(row)
  await sleep(500)
}

function scrollTop(): void {
  for (const el of document.querySelectorAll<HTMLElement>('main, [data-scroll-root]'))
    el.scrollTop = 0
}

export const RUNS: Record<RunName, RunAction> = {
  installAt: (arg) => {
    flow.percent = Math.min(99, Number(arg ?? 0))
  },
  finishInstall: () => {
    if (flow.running) flow.percent = 99
  },
  finishDownloads: () => {
    for (const d of templateDownloads.list)
      if (d.status === 'downloading') d.doneGb = Math.max(d.doneGb, d.totalGb * 0.999)
  },
  pickBuild,
  inspectOn: () => {
    tuner.open = false
    setInspect(true)
  },
  inspectHint: () => {
    hint.seen = false
  },
  scrollTop,
  timeScale: (arg) => setTimeScale(Math.max(1, Number(arg ?? 1)))
}

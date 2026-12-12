import { expect, test } from '@playwright/test'
import { openStudio, type Studio } from './support/realStudio'
import { expectKnownBug } from './support/realKnown'

let s: Studio

test.setTimeout(9 * 60_000)
test.beforeAll(async () => {
  s = await openStudio('real-p2i-queue')
})
test.afterAll(async () => {
  await s?.close()
})

async function cheap(prompt: string): Promise<void> {
  await s.dismissFailures()
  await s.set('model', 'moss-turbo')
  await s.set('ratio', 'small')
  await s.set('lock-seed', false)
  await s.set('seed', '')
  await s.set('prompt', prompt)
}

const jobs = (): Promise<{ title: string; state: string; error: boolean; buttons: string[] }[]> =>
  s.js(`Array.from(document.querySelectorAll('#jobs li')).map((li) => ({
    title: li.querySelector('strong')?.textContent ?? '',
    state: li.querySelector('small')?.textContent ?? '',
    error: li.classList.contains('error'),
    buttons: Array.from(li.querySelectorAll('button')).map((b) => b.textContent.trim() + (b.disabled ? ' (off)' : ''))
  }))`)

async function settle(expectVersions: number, timeoutMs = 240_000): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const failed = await s.failures()
    const running = (await jobs()).filter((job) => !job.error).length
    if ((await s.versions()) >= expectVersions && running === 0) return
    if (failed.length && running === 0) return
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
}

test('Ctrl+Enter twice in a row queues two runs, and both arrive with different seeds @real-apps', async () => {
  await cheap('A blue rubber duck on a wooden floor.')
  const before = await s.versions()
  await s.js(`document.getElementById('prompt').focus()`)
  await s.press('Enter', ['control'])
  const labelWhileBusy = await s.text('run')
  await s.press('Enter', ['control'])
  await new Promise((resolve) => setTimeout(resolve, 600))
  const queued = await jobs()
  await s.shot('double-queued')
  await settle(before + 2)
  const after = await s.versions()
  const failed = await s.failures()
  const seeds = await s.js<string[]>(`(async () => {
    const out = []
    for (const b of Array.from(document.getElementById('versions').children).slice(-2)) {
      b.click()
      await new Promise((r) => setTimeout(r, 250))
      out.push(document.getElementById('recipe-text').textContent)
    }
    return out
  })()`)
  await s.finding(
    'queue-double-submit',
    after === before + 2 && !failed.length ? (new Set(seeds).size === 2 ? 'pass' : 'odd') : 'bug',
    `Two quick Ctrl+Enter presses gave ${after - before} new version(s); the button read "${labelWhileBusy}" while busy`,
    { queued, seeds, failed }
  )
  expect(s.bugs().filter((f) => f.id === 'queue-double-submit')).toEqual([])
})

test('changing the model and prompt right after Generate does not change the run already sent @real-apps', async () => {
  await cheap('A green glass bottle on a windowsill.')
  const before = await s.versions()
  await s.click('run')
  await new Promise((resolve) => setTimeout(resolve, 300))
  await s.set('model', 'zimage')
  await s.set('prompt', 'SOMETHING ELSE ENTIRELY')
  await settle(before + 1)
  const saved = await s.js<{
    text: string
    prompt: string
    modelBox: string
    promptBox: string
  }>(`(async () => {
    document.getElementById('versions').lastElementChild.click()
    await new Promise((r) => setTimeout(r, 300))
    return {
      text: document.getElementById('recipe-text').textContent,
      prompt: document.getElementById('recipe-text').title,
      modelBox: document.getElementById('model').value,
      promptBox: document.getElementById('prompt').value
    }
  })()`)
  const kept =
    saved.text.startsWith('MOSS Turbo') && saved.prompt === 'A green glass bottle on a windowsill.'
  await s.finding(
    'queue-settings-frozen-at-submit',
    (await s.versions()) === before + 1 ? (kept ? 'pass' : 'bug') : 'bug',
    kept
      ? 'The run kept the model and prompt it was sent with'
      : `The saved version says "${saved.text}" / "${saved.prompt}" after the form was changed mid-run`,
    saved
  )
  expect(s.bugs().filter((f) => f.id === 'queue-settings-frozen-at-submit')).toEqual([])
})

test('baseline: what one normal MOSS SFT 1024 x 1024 run costs @real-apps', async () => {
  await cheap('A red kite in a cloudy sky.')
  await s.set('model', 'moss')
  await s.set('ratio', '1:1')
  const balanceBefore = await s.settledCents()
  const run = await s.generate({ timeoutMs: 180_000 })
  await new Promise((resolve) => setTimeout(resolve, 30_000))
  const balanceAfter = await s.settledCents()
  await s.finding(
    'baseline-cost-moss-1024',
    run.ok ? 'info' : 'bug',
    `One finished MOSS SFT 1024 x 1024 run (${run.seconds}s) cost ${balanceBefore !== null && balanceAfter !== null ? (balanceBefore - balanceAfter).toFixed(4) : '?'} cents`,
    { run, balanceBefore, balanceAfter }
  )
})

test('Cancel on a running job stops it, leaves no version, and the form is usable again @real-apps', async () => {
  await cheap('A red kite in a cloudy sky.')
  await s.set('model', 'moss')
  await s.set('ratio', '1:1')
  const before = await s.versions()
  const balanceBefore = await s.settledCents()
  await s.click('run')
  const started = Date.now()
  let stateAtCancel = ''
  while (Date.now() - started < 60_000) {
    const [job] = await jobs()
    stateAtCancel = job?.state ?? ''
    if (
      /Sampling|Connecting|Preparing model|Queued|Waiting/i.test(stateAtCancel) &&
      Date.now() - started > 4000
    )
      break
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  await s.js(
    `(() => { document.getElementById('queue-panel').open = true; document.querySelector('#jobs li button')?.click(); return true })()`
  )
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const justAfter = { jobs: await jobs(), status: await s.status() }
  await new Promise((resolve) => setTimeout(resolve, 20_000))
  const later = {
    jobs: await jobs(),
    status: await s.status(),
    versions: await s.versions(),
    run: await s.text('run')
  }
  await new Promise((resolve) => setTimeout(resolve, 30_000))
  const balanceAfter = await s.settledCents()
  await s.finding(
    'queue-cancel-running',
    later.versions === before && later.jobs.length === 0 ? 'pass' : 'bug',
    later.versions === before && later.jobs.length === 0
      ? `Cancelled while "${stateAtCancel}": no version was added and the queue cleared ("${later.status.text}")`
      : `Cancelled while "${stateAtCancel}" but ${later.versions - before} version(s) arrived / ${later.jobs.length} job row(s) stayed`,
    {
      stateAtCancel,
      justAfter,
      later,
      balanceBefore,
      balanceAfter,
      chargedCents:
        balanceBefore !== null && balanceAfter !== null
          ? +(balanceBefore - balanceAfter).toFixed(4)
          : null
    }
  )
  await cheap('A red kite in a cloudy sky.')
  const again = await s.generate({ timeoutMs: 180_000 })
  await s.finding(
    'queue-run-after-cancel',
    again.ok ? 'pass' : 'bug',
    again.ok
      ? 'A new run right after a cancel works'
      : `A new run right after a cancel failed: "${again.status}"`,
    again
  )
  expect(
    s.bugs().filter((f) => f.id.startsWith('queue-cancel') || f.id === 'queue-run-after-cancel')
  ).toEqual([])
})

test('losing the network mid-run ends in a clear message, not a stuck job, and Retry works once back online @real-apps', async () => {
  expectKnownBug('real-p2i-queue', 'offline-lost-run-charged')
  await cheap('A yellow umbrella on a rainy street.')
  await s.set('model', 'moss')
  await s.set('ratio', '1:1')
  const before = await s.versions()
  const balanceBefore = await s.settledCents()
  await s.click('run')
  await new Promise((resolve) => setTimeout(resolve, 5000))
  const stateAtCut = (await jobs())[0]?.state ?? ''
  await s.offline(true)
  const cutAt = Date.now()
  let seen: Awaited<ReturnType<typeof jobs>> = []
  let failedAfter = -1
  while (Date.now() - cutAt < 120_000) {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    seen = await jobs()
    if (seen.some((job) => job.error)) {
      failedAfter = Math.round((Date.now() - cutAt) / 1000)
      break
    }
    if ((await s.versions()) > before) break
  }
  await s.shot('offline-result')
  const arrivedOffline = (await s.versions()) > before
  await s.offline(false)
  await new Promise((resolve) => setTimeout(resolve, 3000))
  const failure = seen.find((job) => job.error)
  await s.finding(
    'offline-mid-run',
    failure ? 'pass' : arrivedOffline ? 'info' : 'bug',
    failure
      ? `Network cut while "${stateAtCut}": after ${failedAfter}s the job showed "${failure.state}" with buttons ${failure.buttons.join(', ')}`
      : arrivedOffline
        ? `Network cut while "${stateAtCut}" but the picture still arrived`
        : `Network cut while "${stateAtCut}": after 120s the job was still "${seen[0]?.state ?? 'gone'}" with no error`,
    { stateAtCut, seen, failedAfter, network: await s.netProblems(cutAt) }
  )
  if (failure) {
    await new Promise((resolve) => setTimeout(resolve, 45_000))
    const balanceAfter = await s.settledCents()
    const charged =
      balanceBefore !== null && balanceAfter !== null
        ? +(balanceBefore - balanceAfter).toFixed(4)
        : null
    await s.finding(
      'offline-lost-run-charged',
      (charged ?? 0) > 0.2 ? 'bug' : 'pass',
      (charged ?? 0) > 0.2
        ? `The run that failed with "${failure.state}" gave no picture, yet ${charged} cents left the balance (the job kept running on Comfy Cloud)`
        : `The run that failed with "${failure.state}" cost ${charged} cents`,
      { balanceBefore, balanceAfter, charged }
    )
  }
  if (failure) {
    const versionsNow = await s.versions()
    await s.js(
      `(() => { document.getElementById('queue-panel').open = true; document.querySelector('#jobs li.error .retry-job')?.click(); return true })()`
    )
    await settle(versionsNow + 1)
    const ok = (await s.versions()) === versionsNow + 1
    await s.finding(
      'offline-retry',
      ok ? 'pass' : 'bug',
      ok
        ? 'Retry on Cloud after the network came back produced the picture'
        : 'Retry on Cloud after the network came back did not produce a picture',
      { jobs: await jobs(), status: await s.status() }
    )
  }
  await s.dismissFailures()
  await s.waitIdle(180_000).catch(() => {})
  expect(s.bugs().filter((f) => f.id.startsWith('offline'))).toEqual([])
})

test('leaving for All apps mid-run and coming back: the run is not lost silently @real-apps', async () => {
  await cheap('A purple bicycle against a brick wall.')
  const before = await s.versions()
  const balanceBefore = await s.settledCents()
  await s.click('run')
  await new Promise((resolve) => setTimeout(resolve, 4000))
  const stateAtLeave = (await jobs())[0]?.state ?? ''
  await s.js(`(() => { document.querySelector('a.back').click(); return true })()`)
  await new Promise((resolve) => setTimeout(resolve, 2500))
  const whileAway = {
    gridVisible: await s.ctx.panel.isVisible('[data-testid="apps-grid"]'),
    quitPromptOrDialog: await s.ctx.panel.evaluate<string>(
      `Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).map((d) => d.textContent.trim().slice(0, 200)).join(' || ')`
    )
  }
  await s.shot('left-mid-run')
  await new Promise((resolve) => setTimeout(resolve, 35_000))
  if (whileAway.gridVisible) await s.ctx.panel.click('[data-testid="app-card-prompt-to-image"]')
  await new Promise((resolve) => setTimeout(resolve, 4000))
  const back = { versions: await s.versions(), jobs: await jobs(), status: await s.status() }
  await new Promise((resolve) => setTimeout(resolve, 30_000))
  const balanceAfter = await s.settledCents()
  const charged =
    balanceBefore !== null && balanceAfter !== null
      ? +(balanceBefore - balanceAfter).toFixed(4)
      : null
  const lostPaid = back.versions === before && back.jobs.length === 0 && (charged ?? 0) > 0.2
  await s.finding(
    'leave-mid-run',
    lostPaid ? 'bug' : 'info',
    back.versions > before
      ? `Left for All apps while "${stateAtLeave}"; on return the picture was there`
      : back.jobs.length
        ? `Left for All apps while "${stateAtLeave}"; on return the job was still listed as "${back.jobs[0]?.state}"`
        : `Left for All apps while "${stateAtLeave}"; on return there was no picture and no job` +
          (lostPaid ? `, yet ${charged} cents were charged` : ''),
    { stateAtLeave, whileAway, back, balanceBefore, balanceAfter, charged }
  )
  await settle(before + 1, 120_000)
  await s.dismissFailures()
  expect(s.bugs().filter((f) => f.id === 'leave-mid-run')).toEqual([])
})

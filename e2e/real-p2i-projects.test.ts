import { expect, test } from '@playwright/test'
import { findWebContentsId } from './support/cdpPages'
import { APP_PAGE, openStudio, type Studio } from './support/realStudio'

let s: Studio
const STAMP = Date.now().toString(36)

test.setTimeout(9 * 60_000)
test.beforeAll(async () => {
  s = await openStudio('real-p2i-projects')
})
test.afterAll(async () => {
  await s?.close()
})

const projects = (): Promise<{ value: string; label: string; selected: boolean }[]> =>
  s.js(
    `Array.from(document.getElementById('project-switch').options).filter((o) => !['new','rename','delete'].includes(o.value)).map((o) => ({ value: o.value, label: o.textContent, selected: o.selected }))`
  )
const active = async (): Promise<string> => (await projects()).find((p) => p.selected)?.label ?? ''

async function openDialog(action: 'new' | 'rename' | 'delete'): Promise<void> {
  await s.set('project-switch', action)
  await s.page.waitFor(() => s.js<boolean>(`document.getElementById('project-dialog').open`), {
    timeout: 5000
  })
}
async function submitDialog(
  name?: string
): Promise<{ open: boolean; validity: string; error: string }> {
  if (name !== undefined) await s.set('project-name', name)
  await s.js(`(() => { document.getElementById('project-save').click(); return true })()`)
  await new Promise((resolve) => setTimeout(resolve, 900))
  return s.js(`({
    open: document.getElementById('project-dialog').open,
    validity: document.getElementById('project-name').validationMessage,
    error: document.getElementById('project-error').hidden ? '' : document.getElementById('project-error').textContent
  })`)
}
async function cancelDialog(): Promise<void> {
  await s.js(
    `(() => { const d = document.getElementById('project-dialog'); if (d.open) document.getElementById('project-cancel').click(); return true })()`
  )
  await new Promise((resolve) => setTimeout(resolve, 300))
}
async function switchTo(label: string): Promise<void> {
  const target = (await projects()).find((p) => p.label.startsWith(label))
  if (!target) throw new Error(`no project ${label}`)
  await s.set('project-switch', target.value)
  await new Promise((resolve) => setTimeout(resolve, 1200))
}
async function cheap(prompt: string): Promise<void> {
  await s.set('model', 'moss-turbo')
  await s.set('ratio', 'small')
  await s.set('prompt', prompt)
}

test('projects: blank and duplicate names are refused, odd names are kept as text, each project has its own pictures @real-apps', async () => {
  const home = await active()
  const homeVersions = await s.versions()

  await openDialog('new')
  const suggested = await s.value('project-name')
  let got = await submitDialog('   ')
  await s.finding(
    'project-blank-name',
    got.open && got.validity ? 'pass' : 'bug',
    `A blank project name: ${got.open ? `refused with "${got.validity}"` : 'ACCEPTED'}`,
    { got, suggested }
  )
  got = await submitDialog(home.toUpperCase())
  await s.finding(
    'project-duplicate-name',
    got.open && got.validity ? 'pass' : 'bug',
    `"${home.toUpperCase()}" while "${home}" exists: ${got.open ? `refused with "${got.validity}"` : 'ACCEPTED'}`,
    got
  )

  const odd = `E2E ${STAMP} 测试🧪 <b onmouseover="window.__xss=1">x</b> & "q"`
  got = await submitDialog(odd)
  const now = await active()
  const fresh = {
    versions: await s.versions(),
    prompt: await s.value('prompt'),
    board: await s.text('board-count')
  }
  const marks = await s.js<{ bold: number; xss: unknown }>(
    `({ bold: document.querySelectorAll('#project-switch b, .project-field b').length, xss: window.__xss ?? null })`
  )
  await s.shot('project-odd-name')
  await s.finding(
    'project-odd-name',
    !got.open && now === odd && marks.bold === 0 && marks.xss === null ? 'pass' : 'bug',
    !got.open
      ? `A name with Chinese, emoji and markup is created and shown as "${now}"`
      : `A name with Chinese, emoji and markup was refused: "${got.validity}${got.error}"`,
    { got, now, marks }
  )
  await s.finding(
    'project-starts-empty',
    fresh.versions === 0 ? 'pass' : 'bug',
    `The new project opens with ${fresh.versions} versions (the previous one had ${homeVersions})`,
    fresh
  )

  await openDialog('rename')
  got = await submitDialog(`E2E ${STAMP} renamed`)
  await s.finding(
    'project-rename',
    !got.open && (await active()) === `E2E ${STAMP} renamed` ? 'pass' : 'bug',
    `Rename: now "${await active()}"`,
    got
  )
  await cancelDialog()
  expect(s.bugs().filter((f) => f.id.startsWith('project-'))).toEqual([])
})

test('a run started in one project lands in that project after switching away; deleting a project with a run going cancels it @real-apps', async () => {
  const names = await projects()
  const mine = names.find((p) => p.label.startsWith(`E2E ${STAMP}`))
  if (!mine) {
    await openDialog('new')
    await submitDialog(`E2E ${STAMP} renamed`)
  } else await switchTo(mine.label)
  const mineName = await active()
  const other = (await projects()).find((p) => !p.selected)!.label.replace(/ · \d+ runs?$/, '')

  await cheap('A small orange fish in a round glass bowl.')
  const mineBefore = await s.versions()
  await s.click('run')
  await new Promise((resolve) => setTimeout(resolve, 1500))
  await switchTo(other)
  const otherBefore = await s.versions()
  const label = (await projects()).find((p) => p.label.startsWith(mineName))?.label ?? ''
  await s.shot('project-run-elsewhere')
  const started = Date.now()
  while (Date.now() - started < 150_000) {
    const row = (await projects()).find((p) => p.label.startsWith(mineName))?.label ?? ''
    if (!/ run/.test(row) && Date.now() - started > 5000) break
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  const otherAfter = await s.versions()
  await switchTo(mineName)
  const mineAfter = await s.versions()
  await s.finding(
    'project-run-follows-its-project',
    mineAfter === mineBefore + 1 && otherAfter === otherBefore ? 'pass' : 'bug',
    `Run started in "${mineName}", then switched to "${other}" (the list read "${label}"): "${mineName}" gained ${mineAfter - mineBefore}, "${other}" gained ${otherAfter - otherBefore}`,
    {
      label,
      mineBefore,
      mineAfter,
      otherBefore,
      otherAfter,
      status: await s.status(),
      failures: await s.failures()
    }
  )

  await s.set('model', 'moss')
  await s.set('ratio', '1:1')
  await s.set('prompt', 'A paper lantern floating over a dark lake.')
  const balanceBefore = await s.balanceCents()
  await s.click('run')
  await new Promise((resolve) => setTimeout(resolve, 6000))
  await openDialog('delete')
  const note = await s.text('project-delete-note')
  const heading = await s.text('project-heading')
  await s.shot('project-delete-dialog')
  const got = await submitDialog()
  await new Promise((resolve) => setTimeout(resolve, 2500))
  const left = await projects()
  const nowActive = await active()
  const jobs = await s.js<number>(`document.querySelectorAll('#jobs li').length`)
  await new Promise((resolve) => setTimeout(resolve, 30_000))
  const balanceAfter = await s.balanceCents()
  const gone = !left.some((p) => p.label.startsWith(mineName))
  await s.finding(
    'project-delete-with-run',
    gone && !got.open ? 'pass' : 'bug',
    gone
      ? `Deleting "${mineName}" mid-run (dialog: "${heading}" / "${note}"): project removed, now on "${nowActive}", ${jobs} job row(s) showing`
      : `Deleting "${mineName}" mid-run did not remove it: "${got.error}"`,
    {
      got,
      left,
      nowActive,
      jobs,
      balanceBefore,
      balanceAfter,
      chargedCents:
        balanceBefore !== null && balanceAfter !== null
          ? +(balanceBefore - balanceAfter).toFixed(4)
          : null
    }
  )
  expect(s.bugs().filter((f) => f.id.startsWith('project-'))).toEqual([])
})

test('Export PNG and Ctrl+S start a download of the shown picture, with a sensible name and the full size @real-apps', async () => {
  if ((await s.versions()) === 0) {
    await cheap('A small orange fish in a round glass bowl.')
    await s.generate({ timeoutMs: 180_000 })
  }
  await s.click('image-view')
  await s.js(
    `(() => { document.getElementById('versions').lastElementChild.click(); return true })()`
  )
  await new Promise((resolve) => setTimeout(resolve, 500))
  const shown = await s.saveArt('export-shown')
  const id = await findWebContentsId(s.ctx.app, APP_PAGE)
  await s.ctx.app.evaluate(async ({ webContents }, pageId) => {
    const wc = webContents.fromId(pageId!)!
    const seen: { name: string; total: number; received: number }[] = []
    ;(globalThis as unknown as { __downloads: typeof seen }).__downloads = seen
    const byGuid = new Map<string, { name: string; total: number; received: number }>()
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
    wc.debugger.on('message', (_event, method, params) => {
      if (method === 'Page.downloadWillBegin') {
        const entry = { name: params.suggestedFilename as string, total: 0, received: 0 }
        byGuid.set(params.guid, entry)
        seen.push(entry)
      } else if (method === 'Page.downloadProgress') {
        const entry = byGuid.get(params.guid)
        if (entry) {
          entry.total = params.totalBytes
          entry.received = Math.max(entry.received, params.receivedBytes)
        }
      }
    })
    await wc.debugger.sendCommand('Page.enable')
  }, id)
  for (const how of ['button', 'ctrl-s'] as const) {
    await s.ctx.app.evaluate(() => {
      ;(globalThis as unknown as { __downloads: unknown[] }).__downloads.length = 0
    })
    if (how === 'button') await s.click('export')
    else {
      await s.js(`document.getElementById('surface').focus()`)
      await s.press('s', ['control'])
    }
    await new Promise((resolve) => setTimeout(resolve, 4000))
    const downloads = await s.ctx.app.evaluate(() =>
      (
        globalThis as unknown as {
          __downloads: { name: string; total: number; received: number }[]
        }
      ).__downloads.slice()
    )
    const [first] = downloads
    const right =
      downloads.length === 1 &&
      /^prompt-to-image-version-\d+\.png$/.test(first!.name) &&
      first!.received === shown?.bytes
    await s.finding(
      `export-${how}`,
      right ? 'pass' : 'bug',
      first
        ? `Export by ${how}: ${downloads.length} download started, named "${first.name}", ${first.received} of ${first.total} bytes received (the shown picture is ${shown?.bytes} bytes, ${shown?.width} x ${shown?.height})`
        : `Export by ${how}: no download started`,
      { downloads, shown }
    )
  }
  expect(s.bugs().filter((f) => f.id.startsWith('export-'))).toEqual([])
})
test('after closing and reopening Desktop, the project, its pictures and the half-written form are all still there @real-apps', async () => {
  await s.click('image-view')
  await s.set('create', true)
  await new Promise((resolve) => setTimeout(resolve, 400))
  await s.set('model', 'anima')
  await s.set('ratio', '16:9')
  const draftPrompt = `restart probe ${STAMP} 半写的提示词`
  await s.set('prompt', draftPrompt)
  await s.set('seed', 424242)
  await s.set('lock-seed', true)
  await new Promise((resolve) => setTimeout(resolve, 3000))
  const before = {
    project: await active(),
    versions: await s.versions(),
    current: await s.text('art-name'),
    model: await s.value('model'),
    ratio: await s.value('ratio'),
    prompt: await s.value('prompt'),
    seed: await s.value('seed'),
    locked: await s.js<boolean>(`document.getElementById('lock-seed').checked`)
  }
  await s.close()
  s = await openStudio('real-p2i-projects')
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const after = {
    project: await active(),
    versions: await s.versions(),
    current: await s.text('art-name'),
    model: await s.value('model'),
    ratio: await s.value('ratio'),
    prompt: await s.value('prompt'),
    seed: await s.value('seed'),
    locked: await s.js<boolean>(`document.getElementById('lock-seed').checked`)
  }
  await s.shot('after-restart')
  const lost = Object.keys(before).filter(
    (key) =>
      JSON.stringify(before[key as keyof typeof before]) !==
      JSON.stringify(after[key as keyof typeof after])
  )
  await s.finding(
    'restart-keeps-state',
    lost.length === 0
      ? 'pass'
      : lost.includes('versions') || lost.includes('project')
        ? 'bug'
        : 'odd',
    lost.length === 0
      ? 'Everything survived a restart'
      : `After a restart these changed: ${lost.join(', ')}`,
    { before, after }
  )
  await s.set('lock-seed', false)
  await s.set('seed', '')
  expect(s.bugs().filter((f) => f.id === 'restart-keeps-state')).toEqual([])
})

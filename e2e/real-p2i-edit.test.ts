import { expect, test } from '@playwright/test'
import { openStudio, type Studio } from './support/realStudio'

let s: Studio

test.setTimeout(9 * 60_000)
test.beforeAll(async () => {
  s = await openStudio('real-p2i-edit')
})
test.afterAll(async () => {
  await s?.close()
})

const FILES = `
  const drawn = async (name, w, h, type, draw) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const g = c.getContext('2d'); draw(g, w, h)
    const blob = await new Promise((r) => c.toBlob(r, type, 0.92))
    return new File([blob], name, { type })
  }
  const scene = (g, w, h) => {
    g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, w, h)
    g.fillStyle = '#2f6fb3'; g.fillRect(0, h * 0.62, w, h * 0.38)
    g.fillStyle = '#d93a2b'; g.beginPath(); g.arc(w * 0.28, h * 0.42, Math.min(w, h) * 0.18, 0, 7); g.fill()
    g.fillStyle = '#2e8b57'; g.fillRect(w * 0.62, h * 0.25, w * 0.2, h * 0.37)
  }
`
const make = (body: string): string => `async () => { ${FILES}; ${body} }`

interface Seen {
  status: string
  error: boolean
  versions: number
  mode: string
  name: string
  dims: string
  view: string
}
async function seen(): Promise<Seen> {
  const status = await s.status()
  return {
    status: status.text,
    error: status.error,
    versions: await s.versions(),
    mode: await s.js<string>(`document.getElementById('edit').checked ? 'edit' : 'create'`),
    name: await s.text('art-name'),
    dims: await s.text('dimensions'),
    view: await s.js<string>(`document.getElementById('image-panel').hidden ? 'board' : 'image'`)
  }
}
async function importing(body: string, waitMs = 20_000): Promise<Seen> {
  await s.click('image-view')
  await s.js(
    `(() => { const st = document.getElementById('status'); st.textContent = ''; st.title = ''; st.classList.remove('error'); return true })()`
  )
  await s.chooseFiles('file', make(body))
  const started = Date.now()
  while (Date.now() - started < waitMs) {
    await new Promise((resolve) => setTimeout(resolve, 300))
    if ((await s.status()).text) break
  }
  await new Promise((resolve) => setTimeout(resolve, 500))
  return seen()
}

test('free: importing good, broken, wrong-type, tiny, too-large and oddly named files @real-apps', async () => {
  const start = await s.versions()

  let got = await importing(`return [await drawn('scene.png', 768, 512, 'image/png', scene)]`)
  await s.finding(
    'import-png',
    got.versions === start + 1 && got.mode === 'edit' && got.dims.replace(/\s/g, '') === '768×512'
      ? 'pass'
      : 'bug',
    `A 768 x 512 PNG: "${got.status}", ${got.versions - start} version added, mode ${got.mode}, shown as ${got.dims}`,
    got
  )
  let count = got.versions

  got = await importing(
    `return [await drawn('photo.jpg', 640, 480, 'image/jpeg', scene), await drawn('pic.webp', 500, 500, 'image/webp', scene)]`
  )
  await s.finding(
    'import-jpeg-webp-pair',
    got.versions === count + 2 && !got.error ? 'pass' : 'bug',
    `A JPEG and a WebP together: "${got.status}", ${got.versions - count} added, view ${got.view}`,
    got
  )
  count = got.versions

  const refused: [string, string, string][] = [
    [
      'import-gif',
      `return [new File([new Uint8Array([71,73,70,56,57,97,1,0,1,0,0,0,0,59])], 'anim.gif', { type: 'image/gif' })]`,
      'a GIF'
    ],
    [
      'import-broken-png',
      `return [new File(['this is not a picture'], 'broken.png', { type: 'image/png' })]`,
      'a text file named .png'
    ],
    [
      'import-empty-png',
      `return [new File([], 'empty.png', { type: 'image/png' })]`,
      'a zero-byte PNG'
    ],
    [
      'import-no-type',
      `const f = await drawn('untyped.png', 64, 64, 'image/png', scene); return [new File([f], 'untyped.png', { type: '' })]`,
      'a real PNG whose type the system did not report'
    ],
    [
      'import-svg',
      `return [new File(['<svg xmlns="http://www.w3.org/2000/svg" onload="window.__xss=1"><rect width="9" height="9"/></svg>'], 'vector.svg', { type: 'image/svg+xml' })]`,
      'an SVG'
    ],
    [
      'import-41mp',
      `return [await drawn('huge.jpg', 8000, 5200, 'image/jpeg', (g, w, h) => { g.fillStyle = '#888'; g.fillRect(0, 0, w, h) })]`,
      'a 41.6-megapixel JPEG'
    ]
  ]
  for (const [id, body, what] of refused) {
    got = await importing(body)
    const kept = got.versions === count
    await s.finding(
      id,
      kept ? (got.error && got.status ? 'pass' : 'bug') : id === 'import-no-type' ? 'info' : 'bug',
      kept
        ? got.error && got.status
          ? `${what} is refused with "${got.status}"`
          : `${what} is dropped with NO message (status "${got.status}")`
        : `${what} was accepted as a version`,
      got
    )
    count = got.versions
  }

  got = await importing(`return [await drawn('dot.png', 1, 1, 'image/png', scene)]`)
  await s.finding(
    'import-1x1',
    got.versions === count + 1 ? 'info' : 'info',
    got.versions === count + 1
      ? `A 1 x 1 pixel PNG is accepted (shown as ${got.dims})`
      : `A 1 x 1 pixel PNG is refused: "${got.status}"`,
    got
  )
  count = got.versions

  const nastyName = `<img src=x onerror="window.__xss='name'">'"&amp;${'long'.repeat(60)}.png`
  got = await importing(
    `return [await drawn(${JSON.stringify(nastyName)}, 320, 240, 'image/png', scene)]`
  )
  const marks = await s.js<{ xss: unknown; injected: number; thumbTitle: string }>(`({
    xss: window.__xss ?? null,
    injected: document.querySelectorAll('img[src="x"]').length,
    thumbTitle: document.getElementById('versions').lastElementChild?.title ?? ''
  })`)
  await s.shot('import-nasty-name')
  await s.finding(
    'import-markup-filename',
    marks.xss === null && marks.injected === 0
      ? got.versions === count + 1
        ? 'pass'
        : 'odd'
      : 'bug',
    `A file name made of markup and 240 extra characters: ${got.versions - count} added, markup ${marks.xss === null && !marks.injected ? 'stayed text' : 'WAS EXECUTED'}`,
    { got, marks, nameLength: nastyName.length }
  )
  count = got.versions

  got = await importing(
    `return [await drawn('ok.png', 200, 200, 'image/png', scene), new File(['nope'], 'bad.png', { type: 'image/png' }), new File(['x'], 'notes.txt', { type: 'text/plain' })]`
  )
  await s.finding(
    'import-mixed',
    got.versions === count + 1 &&
      got.error &&
      /bad\.png/.test(got.status) &&
      /notes\.txt/.test(got.status)
      ? 'pass'
      : 'odd',
    `One good file with two bad ones: "${got.status}"`,
    got
  )
  expect(s.bugs().filter((f) => f.id.startsWith('import-'))).toEqual([])
})

test('Edit image: an empty instruction is refused; a whole-image edit keeps the source size and links back to it @real-apps', async () => {
  await importing(`return [await drawn('edit-source.png', 768, 512, 'image/png', scene)]`)
  const source = await seen()
  await s.saveArt('edit-source')
  await s.set('model', 'qwen')
  await s.set('ratio', 'source')
  const model = await s.value('model')
  const ratio = await s.value('ratio')

  await s.set('prompt', '   ')
  const blank = await s.tryRun()
  await s.finding(
    'edit-empty-instruction',
    !blank.queued && (await s.versions()) === source.versions ? 'pass' : 'bug',
    `Apply edit with a blank instruction: ${blank.queued ? 'A RUN STARTED' : `refused, message "${blank.status}"`}`,
    blank
  )
  if (blank.queued) await s.waitIdle()

  await s.set('prompt', 'Make the red circle bright yellow. Keep everything else exactly the same.')
  const run = await s.generate({ timeoutMs: 300_000 })
  const after = await seen()
  const art = run.ok ? await s.saveArt('edit-whole') : null
  const relation = await s.text('relation')
  const compareOff = await s.js<boolean>(`document.getElementById('compare').disabled`)
  await s.finding(
    'edit-whole-image',
    !run.ok ? 'bug' : art?.width === 768 && art?.height === 512 ? 'pass' : 'odd',
    run.ok
      ? `Whole-image edit with ${model} at "${ratio}" (${run.seconds}s): source 768 x 512, result ${art?.width} x ${art?.height}, "${relation}"`
      : `Whole-image edit failed: "${run.status}"`,
    { run, after, art, relation, compareDisabled: compareOff }
  )
  if (run.ok) {
    const spot = await s.js<{ x: number; y: number; src: string }>(`(() => {
      const r = document.getElementById('compare').getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, src: document.getElementById('art').src }
    })()`)
    await s.mouse('mouseDown', spot.x, spot.y)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const held = await s.js<{ src: string; label: string }>(
      `({ src: document.getElementById('art').src, label: document.getElementById('relation').textContent })`
    )
    await s.mouse('mouseUp', spot.x, spot.y)
    const released = await s.js<string>(`document.getElementById('art').src`)
    const during = { src: held.src !== spot.src && released === spot.src, label: held.label }
    await s.finding(
      'edit-compare',
      during.src ? 'pass' : 'odd',
      during.src
        ? `Holding Compare shows the source ("${during.label}")`
        : 'Holding Compare did not swap the picture',
      during
    )
  }
  expect(s.bugs().filter((f) => f.id.startsWith('edit-'))).toEqual([])
})

test('Edit image: painting an area limits the change to that area @real-apps', async () => {
  await importing(`return [await drawn('mask-source.png', 768, 512, 'image/png', scene)]`)
  await s.set('model', 'qwen')
  await s.set('ratio', 'source')
  await new Promise((resolve) => setTimeout(resolve, 500))
  const box = await s.js<{ x: number; y: number; w: number; h: number }>(`(() => {
    const r = document.getElementById('art').getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height }
  })()`)
  await s.js(`(async () => {
    const art = document.getElementById('art')
    const c = document.createElement('canvas'); c.width = 192; c.height = 128
    c.getContext('2d').drawImage(art, 0, 0, 192, 128)
    window.__before = c.getContext('2d').getImageData(0, 0, 192, 128).data
    return true
  })()`)
  const points: [number, number][] = []
  for (let row = 0; row <= 6; row++) {
    const y = box.y + box.h * (0.27 + row * 0.055)
    const left = box.x + box.w * 0.63
    const right = box.x + box.w * 0.81
    points.push(row % 2 ? [right, y] : [left, y], row % 2 ? [left, y] : [right, y])
  }
  const scopeBefore = await s.text('scope')
  await s.drag(points)
  const scopePainted = await s.text('scope')
  await s.shot('mask-painted')
  await s.click('undo')
  const scopeUndone = await s.text('scope')
  await s.click('redo')
  const scopeRedone = await s.text('scope')
  await s.finding(
    'mask-paint-undo-redo',
    scopeBefore === 'Whole image' &&
      scopePainted === 'Painted area only' &&
      scopeUndone === 'Whole image' &&
      scopeRedone === 'Painted area only'
      ? 'pass'
      : 'bug',
    `Brush: before "${scopeBefore}", painted "${scopePainted}", undo "${scopeUndone}", redo "${scopeRedone}"`,
    { box, points: points.length }
  )

  await s.set('prompt', 'Replace the painted area with a bright orange block.')
  const run = await s.generate({ timeoutMs: 300_000 })
  const art = run.ok ? await s.saveArt('mask-result') : null
  const diff = run.ok
    ? await s.js<{ outside: number; inside: number; farLeft: number }>(`(() => {
        const art = document.getElementById('art')
        const c = document.createElement('canvas'); c.width = 192; c.height = 128
        c.getContext('2d').drawImage(art, 0, 0, 192, 128)
        const after = c.getContext('2d').getImageData(0, 0, 192, 128).data
        const before = window.__before
        const mean = (x0, x1, y0, y1) => {
          let sum = 0, n = 0
          for (let y = Math.floor(y0 * 128); y < y1 * 128; y++) for (let x = Math.floor(x0 * 192); x < x1 * 192; x++) {
            const i = (y * 192 + x) * 4
            sum += Math.abs(after[i] - before[i]) + Math.abs(after[i + 1] - before[i + 1]) + Math.abs(after[i + 2] - before[i + 2]); n += 3
          }
          return +(sum / n).toFixed(2)
        }
        return { inside: mean(0.66, 0.78, 0.3, 0.57), outside: mean(0, 0.5, 0, 1), farLeft: mean(0, 0.2, 0, 1) }
      })()`)
    : null
  await s.finding(
    'mask-edit-stays-inside',
    !run.ok ? 'bug' : diff && diff.outside < 6 && diff.inside > 20 ? 'pass' : 'odd',
    run.ok
      ? `Masked edit (${run.seconds}s): average colour change inside the painted block ${diff?.inside}/255, in the untouched left half ${diff?.outside}/255; result ${art?.width} x ${art?.height}`
      : `Masked edit failed: "${run.status}"`,
    { run, diff, art }
  )
  expect(s.bugs().filter((f) => f.id.startsWith('mask-'))).toEqual([])
})

test('Edit image: a different output shape warns about cropping and is honoured; MiniMax edit; 1 x 1 source @real-apps', async () => {
  await importing(`return [await drawn('shape-source.png', 768, 512, 'image/png', scene)]`)
  await s.set('ratio', '1:1')
  const note = await s.js<boolean>(`!document.getElementById('crop-note').hidden`)
  const want = `${await s.value('width')}x${await s.value('height')}`
  await s.set('prompt', 'Turn the scene into a paper cut-out collage.')
  let run = await s.generate({ timeoutMs: 300_000 })
  let art = run.ok ? await s.saveArt('edit-square') : null
  await s.finding(
    'edit-change-shape',
    !run.ok ? 'bug' : note && art && `${art.width}x${art.height}` === want ? 'pass' : 'odd',
    run.ok
      ? `3:2 source edited to 1:1: crop note ${note ? 'shown' : 'NOT shown'}, asked ${want}, got ${art?.width}x${art?.height}`
      : `Edit to a new shape failed: "${run.status}"`,
    { run, note, want, art }
  )

  await importing(`return [await drawn('minimax-source.png', 768, 512, 'image/png', scene)]`)
  await s.set('model', 'minimax')
  await s.set('ratio', 'source')
  await s.set('prompt', 'Make it night time with a full moon in the sky. Keep the shapes.')
  run = await s.generate({ timeoutMs: 300_000 })
  art = run.ok ? await s.saveArt('edit-minimax') : null
  await s.finding(
    'edit-minimax',
    run.ok ? 'pass' : 'bug',
    run.ok
      ? `MiniMax edit (${run.seconds}s): result ${art?.width} x ${art?.height} from a 768 x 512 source`
      : `MiniMax edit failed: "${run.status}"`,
    { run, art, size: await s.value('ratio') }
  )

  await importing(`return [await drawn('dot.png', 1, 1, 'image/png', scene)]`)
  await s.set('model', 'qwen')
  await s.set('ratio', 'source')
  await s.set('prompt', 'Make it blue.')
  const asked = `${await s.value('width')}x${await s.value('height')}`
  run = await s.generate({ timeoutMs: 240_000 })
  art = run.ok ? await s.saveArt('edit-1x1') : null
  await s.finding(
    'edit-1x1-source',
    run.ok ? 'info' : run.statusIsError && run.status ? 'info' : 'bug',
    run.ok
      ? `Editing a 1 x 1 picture at "Match source image" (form said ${asked}) gave ${art?.width} x ${art?.height}`
      : `Editing a 1 x 1 picture at "Match source image" (form said ${asked}): "${run.status}"`,
    { run, art, asked }
  )
  await s.dismissFailures()
  expect(s.bugs().filter((f) => f.id.startsWith('edit-'))).toEqual([])
})

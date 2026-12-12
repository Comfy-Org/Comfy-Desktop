import { expect, test } from '@playwright/test'
import { openStudio, type Studio } from './support/realStudio'

let s: Studio

test.setTimeout(6 * 60_000)
test.beforeAll(async () => {
  s = await openStudio('real-p2i-smoke')
})
test.afterAll(async () => {
  await s?.close()
})

test('the real page opens inside Desktop with its sign-in bridge and a Generate button @real-apps', async () => {
  const seen = await s.js<{ auth: boolean; run: string; models: number }>(`({
    auth: typeof window.comfyDesktopAuth === 'object',
    run: document.getElementById('run').textContent.trim(),
    models: document.getElementById('model').options.length
  })`)
  await s.shot('opened')
  expect(seen.auth).toBe(true)
  expect(seen.run).toContain('Generate image')
  expect(seen.models).toBeGreaterThan(0)
})

test('signed in, one cheap Comfy Cloud run adds one version with a 512 x 512 picture @real-apps', async () => {
  const state = await s.js<{ status: string }>(`window.comfyDesktopAuth.getState()`)
  test.skip(
    state.status !== 'signed_in',
    `Desktop is ${state.status} in this profile; run the sign-in test first`
  )
  await s.set('model', 'moss-turbo')
  await s.set('ratio', 'small')
  await s.set('lock-seed', false)
  await s.set('seed', '')
  await s.set('prompt', 'A small red paper boat on a calm pond at sunrise, soft watercolor.')
  const run = await s.generate({ timeoutMs: 240_000 })
  const art = run.ok ? await s.saveArt('smoke') : null
  await s.note('smoke', { run, art })
  expect(run.ok, JSON.stringify(run)).toBe(true)
  expect(art?.width).toBe(512)
  expect(art?.height).toBe(512)
})

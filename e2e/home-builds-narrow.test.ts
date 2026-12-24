import os from 'node:os'
import path from 'node:path'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'

const MARKER_FILENAME = '.comfyui-desktop-2'
const LOCAL_BUILDS = [
  { id: 'inst-home-narrow-a', name: 'Narrow One' },
  { id: 'inst-home-narrow-b', name: 'Narrow Two' }
]

const TWO_PAINTED_FRAMES =
  'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))'
const FIRST_PAINT_TIMEOUT_MS = 30_000

let ctx: AppContext
const installPaths: string[] = []

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  for (const build of LOCAL_BUILDS) {
    const installPath = await mkdtemp(path.join(os.tmpdir(), 'comfyui-launcher-home-narrow-e2e-'))
    await writeFile(path.join(installPath, MARKER_FILENAME), build.id)
    installPaths.push(installPath)
  }
  ctx = await launchApp(
    {
      settings: { firstUseCompleted: true, telemetryEnabled: false },
      installations: LOCAL_BUILDS.map((build, index) => ({
        ...build,
        installPath: installPaths[index]!,
        sourceId: 'standalone',
        status: 'installed'
      }))
    },
    { stayOnHome: true }
  )
  await ctx.panel.waitForVisible('[data-testid="home-builds"]')
  await waitForPaintedFrames()
})

test.afterAll(async () => {
  await ctx?.cleanup()
  for (const installPath of installPaths) await rm(installPath, { recursive: true, force: true })
})

async function waitForPaintedFrames(): Promise<void> {
  await expect
    .poll(() => ctx.panel.evaluate<boolean>(TWO_PAINTED_FRAMES), {
      message: 'the Home window never started painting',
      timeout: FIRST_PAINT_TIMEOUT_MS
    })
    .toBe(true)
}

interface BuildsLayout {
  firstBuild: string
  visibleBuilds: string[]
}

function readBuildsLayout(width?: '700px' | '1000px'): Promise<BuildsLayout> {
  return ctx.panel.evaluate<BuildsLayout>(`(async () => {
    const section = document.querySelector('[data-testid="home-builds"]')
    const row = section.querySelector('ul')
    const requestedWidth = ${JSON.stringify(width)}
    if (requestedWidth) {
      section.style.width = requestedWidth
      row.scrollTo({ left: 0, behavior: 'instant' })
    }
    await ${TWO_PAINTED_FRAMES}
    const viewport = row.getBoundingClientRect()
    const builds = [...row.children]
    const visibleBuilds = builds.filter((build) => {
      const { left, right, width } = build.getBoundingClientRect()
      return width > 0 && left >= viewport.left - 1 && right <= viewport.right + 1
    })
    return {
      firstBuild: builds[0].innerText,
      visibleBuilds: visibleBuilds.map((build) => build.innerText)
    }
  })()`)
}

async function settleBuildsLayout(
  width: '700px' | '1000px',
  isSettled: (layout: BuildsLayout) => boolean
): Promise<BuildsLayout> {
  let layout!: BuildsLayout
  await expect
    .poll(async () => {
      layout = await readBuildsLayout(width)
      return isSettled(layout)
    })
    .toBe(true)
  return layout
}

test('A narrow Home shows two builds and keeps Cloud accessible @windows @macos @linux', async () => {
  const layout = await settleBuildsLayout(
    '700px',
    ({ firstBuild, visibleBuilds }) =>
      visibleBuilds.length === 2 && visibleBuilds.includes(firstBuild)
  )

  expect(layout.visibleBuilds).toHaveLength(2)
  expect(layout.visibleBuilds).toContain(layout.firstBuild)
  await expectCloudReachable(layout)
})

function includesCloud(layout: BuildsLayout): boolean {
  return layout.visibleBuilds.some((build) => build.includes('Comfy Cloud'))
}

async function expectCloudReachable(layout: BuildsLayout): Promise<void> {
  if (includesCloud(layout)) return

  const next = '[data-testid="home-builds-next"]:not(:disabled)'
  await ctx.panel.hover('[data-testid="home-builds-row"]')
  await ctx.panel.waitForVisible(next)
  expect(await ctx.panel.click(next)).toBe(true)
  await expect.poll(async () => includesCloud(await readBuildsLayout())).toBe(true)
}

test('A wide Home shows three builds, including Cloud @windows @macos @linux', async () => {
  const layout = await settleBuildsLayout(
    '1000px',
    ({ visibleBuilds }) =>
      visibleBuilds.length === 3 &&
      LOCAL_BUILDS.every((build) => visibleBuilds.some((card) => card.includes(build.name))) &&
      visibleBuilds.some((card) => card.includes('Comfy Cloud'))
  )

  expect(layout.visibleBuilds).toHaveLength(3)
  expect(layout.visibleBuilds).toEqual(
    expect.arrayContaining(LOCAL_BUILDS.map((build) => expect.stringContaining(build.name)))
  )
  expect(includesCloud(layout)).toBe(true)
})

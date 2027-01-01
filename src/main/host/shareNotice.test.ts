import { beforeEach, expect, it, vi } from 'vitest'
import type { LocalShareJob } from '@comfyorg/desktop-host-contract/src/types/localSharing'

const mocks = vi.hoisted(() => ({
  focusedWindow: null as object | null,
  focusedInstallation: null as string | null,
  supported: true,
  openHome: vi.fn(),
  shown: [] as { title: string; body: string; click: () => void }[]
}))

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: { getFocusedWindow: () => mocks.focusedWindow },
  Notification: class {
    static isSupported = () => mocks.supported
    private readonly listeners = new Map<string, () => void>()
    constructor(private readonly words: { title: string; body: string }) {}
    on(event: string, listener: () => void) {
      this.listeners.set(event, listener)
    }
    show() {
      mocks.shown.push({ ...this.words, click: () => this.listeners.get('click')?.() })
    }
  }
}))
vi.mock('./registry', () => ({
  findEntryByHostWindow: () => ({ installationId: mocks.focusedInstallation }),
  openOrFocusHomeHostWindow: mocks.openHome
}))

import * as i18n from '../lib/i18n'
import { notifyShareCloudReady, notifyShareEnded } from './shareNotice'

const building = {
  id: 'build',
  state: 'failed',
  progress: 0,
  done: 0,
  total: 1,
  lines: []
} as const

function ended(job: Partial<LocalShareJob>): LocalShareJob {
  return {
    id: 'job',
    name: 'Portrait studio',
    installationId: 'local-1',
    sizeBytes: 1,
    createdAt: '2026-12-23T00:00:00.000Z',
    phase: 'done',
    steps: [],
    missingModels: [],
    searchingOnline: false,
    uploadsMissingModels: false,
    buildId: 'build',
    publication: { kind: 'share', windows: false, gpuClass: 'h100' },
    ...job
  }
}

beforeEach(() => {
  i18n.init('en')
  Object.assign(mocks, {
    focusedWindow: null,
    focusedInstallation: null,
    supported: true,
    shown: []
  })
  mocks.openHome.mockClear()
})

it.each([
  ['a finished share', {}, 'Portrait studio is shared'],
  [
    'a finished run',
    { publication: { kind: 'run', windows: false, gpuClass: 'h100' } },
    'Portrait studio is ready'
  ],
  [
    'a failed build',
    { phase: 'failed', failure: { kind: 'build' }, steps: [building] },
    "Couldn't share Portrait studio"
  ],
  ['a share that failed before its build', { phase: 'failed' }, "Couldn't share Portrait studio"],
  [
    'a failed deployment',
    { phase: 'failed', failure: { kind: 'deployment' }, steps: [building] },
    "Couldn't run Portrait studio on Comfy Cloud"
  ],
  [
    'a share whose result is unknown',
    { phase: 'failed', steps: [building] },
    "Couldn't confirm Portrait studio was shared"
  ],
  [
    'a run whose result is unknown',
    {
      phase: 'failed',
      steps: [building],
      publication: { kind: 'run', windows: false, gpuClass: 'h100' }
    },
    "Couldn't confirm Portrait studio is ready"
  ]
] as [string, Partial<LocalShareJob>, string][])('names %s', (_, job, title) => {
  notifyShareEnded(ended(job))
  expect(mocks.shown.map((notice) => notice.title)).toEqual([title])
})

it.each([
  [
    'only the Windows build failed',
    { windows: 'failed', cloud: 'ready' },
    { kind: 'build' },
    ['The Windows build of Portrait studio failed', "It's still running on Comfy Cloud."]
  ],
  [
    'only Comfy Cloud failed',
    { windows: 'ready', cloud: 'failed' },
    { kind: 'deployment' },
    ["Couldn't run Portrait studio on Comfy Cloud", 'The Windows build is ready.']
  ],
  [
    'it is not known if Comfy Cloud failed',
    { windows: 'ready', cloud: 'failed' },
    undefined,
    ["Couldn't confirm Portrait studio was shared", 'Check Builds before you try again.']
  ],
  [
    'both failed',
    { windows: 'failed', cloud: 'failed' },
    { kind: 'deployment' },
    ["Couldn't share Portrait studio", 'Open Comfy to see why.']
  ]
] as [string, LocalShareJob['destinations'], LocalShareJob['failure'], string[]][])(
  'says what still works when %s',
  (_, destinations, failure, words) => {
    notifyShareEnded(
      ended({ phase: 'failed', destinations, failure, steps: [{ ...building, lines: [] }] })
    )
    expect(mocks.shown.map(({ title, body }) => [title, body])).toEqual([words])
  }
)

it('says Cloud is ready while Windows is still building', () => {
  notifyShareCloudReady(ended({ phase: 'after' }))
  expect(mocks.shown).toMatchObject([
    { title: 'Portrait studio is ready on Comfy Cloud', body: 'Still building for Windows.' }
  ])
})

it('opens Home when it is clicked', () => {
  notifyShareEnded(ended({}))
  expect(mocks.openHome).not.toHaveBeenCalled()
  mocks.shown[0]!.click()
  expect(mocks.openHome).toHaveBeenCalledOnce()
})

it('stays quiet while Home has focus, but not while a ComfyUI window does', () => {
  mocks.focusedWindow = {}
  notifyShareEnded(ended({}))
  expect(mocks.shown).toEqual([])
  mocks.focusedInstallation = 'local-2'
  notifyShareEnded(ended({}))
  expect(mocks.shown).toHaveLength(1)
})

it('stays quiet where the system has no notifications', () => {
  mocks.supported = false
  notifyShareEnded(ended({}))
  expect(mocks.shown).toEqual([])
})

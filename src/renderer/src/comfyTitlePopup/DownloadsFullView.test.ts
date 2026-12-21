import sharedZh from '@locales/zh.json'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { setChromeTestLocale } from '../chromeTestLocale'
import chromeZh from '../locales/zh.json'
import type {
  PopupDownloadAction,
  PopupDownloadsState
} from '@comfyorg/desktop-host-contract/src/types/comfyTitlePopup'

let wrapper: VueWrapper | undefined
const originalBridge = Object.getOwnPropertyDescriptor(window, '__comfyTitlePopup')
const actions: PopupDownloadAction[] = []
const state: PopupDownloadsState = {
  active: [
    {
      id: 'active',
      url: 'https://example.com/active',
      filename: 'active.bin',
      progress: 0.5,
      status: 'downloading'
    }
  ],
  recent: [
    {
      id: 'done',
      url: 'https://example.com/done',
      filename: 'done.bin',
      savePath: '/models/done.bin',
      progress: 1,
      status: 'completed'
    },
    {
      id: 'failed',
      url: 'https://example.com/failed',
      filename: 'failed.bin',
      progress: 0.2,
      status: 'error'
    }
  ]
}

beforeEach(() => {
  actions.length = 0
  vi.resetModules()
  Object.defineProperty(window, '__comfyTitlePopup', {
    configurable: true,
    value: {
      platform: 'darwin',
      downloadsAction: (action: PopupDownloadAction) => actions.push(action),
      getDownloadThumbnail: async () => null,
      close: vi.fn()
    }
  })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  if (originalBridge) Object.defineProperty(window, '__comfyTitlePopup', originalBridge)
  else delete (window as unknown as { __comfyTitlePopup?: unknown }).__comfyTitlePopup
})
async function mountView(viewState: PopupDownloadsState = state) {
  const { default: DownloadsFullView } = await import('./DownloadsFullView.vue')
  wrapper = mount(DownloadsFullView, { props: { state: viewState }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

describe('DownloadsFullView shared controls', () => {
  it('filters downloads through the shared keyboard-accessible filter group', async () => {
    const view = await mountView()
    const tabs = view.findAll('.dlm-filter-chip')
    expect(tabs).toHaveLength(4)
    expect(view.findAll('.dlm-row')).toHaveLength(3)
    ;(tabs[0]!.element as HTMLElement).focus()
    await tabs[0]!.trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    await tabs[1]!.trigger('click')
    await flushPromises()
    expect(tabs[1]!.attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(tabs[1]!.element)
    expect(view.findAll('.dlm-row')).toHaveLength(1)
    expect(view.get('.dlm-row').text()).toContain('active.bin')
    await tabs[1]!.trigger('keydown', { key: 'End' })
    await flushPromises()
    await tabs[3]!.trigger('click')
    await flushPromises()
    expect(tabs[3]!.attributes('aria-pressed')).toBe('true')
    expect(view.get('.dlm-row').text()).toContain('failed.bin')
  })

  it('says which folder a running model download saves to', async () => {
    const view = await mountView({
      active: [
        {
          id: 'model',
          url: 'https://example.com/model',
          filename: 'flux.safetensors',
          directory: 'checkpoints',
          savePath: '/Volumes/Media/models/checkpoints/flux.safetensors',
          progress: 0.5,
          status: 'downloading'
        }
      ],
      recent: state.recent
    })
    expect(view.findAll('.dlm-folder').map((line) => line.text())).toEqual([
      'Saving to /Volumes/Media/models/checkpoints'
    ])
  })

  it('keeps per-download actions addressed by their stable job id', async () => {
    const view = await mountView()
    const rows = view.findAll('.dlm-row')
    const active = rows.find((row) => row.text().includes('active.bin'))!
    const failed = rows.find((row) => row.text().includes('failed.bin'))!
    const completed = rows.find((row) => row.text().includes('done.bin'))!
    await active.get('.dlm-btn').trigger('click')
    await failed.get('.dlm-btn').trigger('click')
    await completed.get('.dlm-btn').trigger('click')
    expect(actions).toEqual([
      { action: 'pause', ref: 'active', url: 'https://example.com/active' },
      { action: 'retry', ref: 'failed', url: 'https://example.com/failed' },
      {
        action: 'show-in-folder',
        ref: 'done',
        url: 'https://example.com/done',
        savePath: '/models/done.bin'
      }
    ])
    await view.get('.dlm-clear-btn').trigger('click')
    expect(actions.at(-1)).toEqual({ action: 'clear-finished' })
  })

  it('ends every row with an always-visible × that cancels an active download and removes a finished one', async () => {
    const view = await mountView()
    const rows = view.findAll('.dlm-row')
    for (const row of rows)
      expect(row.get('.dlm-trailing .dlm-x').classes()).toContain('opacity-50')
    const active = rows.find((row) => row.text().includes('active.bin'))!
    const failed = rows.find((row) => row.text().includes('failed.bin'))!
    expect(active.get('.dlm-x').attributes('aria-label')).toBe('Cancel')
    await active.get('.dlm-x').trigger('click')
    await failed.get('.dlm-x').trigger('click')
    expect(actions).toEqual([
      { action: 'cancel', ref: 'active', url: 'https://example.com/active' },
      { action: 'dismiss', ref: 'failed', url: 'https://example.com/failed' }
    ])
  })
})

describe('DownloadsFullView reveal action', () => {
  afterEach(() => setChromeTestLocale('en'))

  const revealButton = (view: VueWrapper) =>
    view
      .findAll('.dlm-row')
      .find((row) => row.text().includes('done.bin'))!
      .get('.dlm-btn')

  it('names the completed-download action Show in Finder on mac', async () => {
    const view = await mountView()
    expect(revealButton(view).text()).toBe('Show in Finder')
  })

  it('translates the reveal action with the app locale', async () => {
    setChromeTestLocale('zh')
    const view = await mountView()
    expect(revealButton(view).text()).toBe(sharedZh.assets.showInFinder)
  })
})

describe('DownloadsFullView status lines', () => {
  afterEach(() => setChromeTestLocale('en'))

  it('offers Resume and Cancel with just the low-space instruction', async () => {
    const entry = {
      ...state.active[0]!,
      status: 'paused' as const,
      receivedBytes: 2 * 1024 ** 3,
      needsDiskSpace: true
    }
    const view = await mountView({ active: [entry], recent: [] })
    const row = view.get('.is-paused')
    expect(row.find('.dlm-ring .lucide-triangle-alert').exists()).toBe(true)
    expect(row.get('.dlm-sub').text()).toBe('Free up disk space to resume')
    expect(row.text()).not.toContain('GB')
    await row.get('.dlm-btn').trigger('click')
    await row.get('.dlm-x').trigger('click')
    expect(actions.map(({ action }) => action)).toEqual(['resume', 'cancel'])
  })

  it('writes a paused download in the app language', async () => {
    setChromeTestLocale('zh')
    const view = await mountView({
      active: [
        {
          id: 'paused',
          url: 'https://example.com/paused.bin',
          filename: 'paused.bin',
          progress: 0.25,
          status: 'paused'
        }
      ],
      recent: []
    })

    const row = view.findAll('.dlm-row').find((r) => r.text().includes('paused.bin'))!
    expect(row.get('.dlm-sub').text()).toBe(
      chromeZh.downloadsPopup.statusPaused.replace('{progress}', '25%')
    )
  })

  const timedState = (): PopupDownloadsState => ({
    active: [
      { etaSeconds: 45, id: 'secs' },
      { etaSeconds: 90, id: 'mins' },
      { etaSeconds: 3720, id: 'hours' }
    ].map(({ etaSeconds, id }) => ({
      id,
      url: `https://example.com/${id}.bin`,
      filename: `${id}.bin`,
      progress: 0.5,
      status: 'downloading' as const,
      etaSeconds
    })),
    recent: [
      {
        id: 'finished',
        url: 'https://example.com/finished.bin',
        filename: 'finished.bin',
        progress: 1,
        status: 'completed',
        createdAt: Date.now() - 5 * 60_000 - 1_000
      }
    ]
  })
  const subtitles = (view: VueWrapper) =>
    Object.fromEntries(
      ['secs', 'mins', 'hours', 'finished'].map((id) => [
        id,
        view
          .findAll('.dlm-row')
          .find((r) => r.text().includes(`${id}.bin`))!
          .get('.dlm-sub')
          .text()
      ])
    )

  it('writes time left and how long ago a download finished in English', async () => {
    const view = await mountView(timedState())
    expect(subtitles(view)).toEqual({
      secs: '50% · ~45s left',
      mins: '50% · ~1m 30s left',
      hours: '50% · ~1h 2m left',
      finished: '5m ago'
    })
  })

  it('writes time left and how long ago a download finished in the app language', async () => {
    setChromeTestLocale('zh')
    const view = await mountView(timedState())
    expect(subtitles(view)).toEqual({
      secs: '50% · 剩余约 45 秒',
      mins: '50% · 剩余约 1 分 30 秒',
      hours: '50% · 剩余约 1 小时 2 分',
      finished: '5 分钟前'
    })
  })
})

describe('DownloadsFullView close', () => {
  it('puts the round close button outside the card and closes the window', async () => {
    const view = await mountView()
    const close = view.get('[aria-label="Close"]')
    expect(view.get('.dlm-card').find('[aria-label="Close"]').exists()).toBe(false)
    expect(close.classes()).toContain('rounded-full')
    await close.trigger('click')
    const bridge = (window as unknown as { __comfyTitlePopup: { close: () => void } })
      .__comfyTitlePopup
    expect(bridge.close).toHaveBeenCalledOnce()
  })
})

describe('DownloadsFullView progress ring', () => {
  const live = (entry: Partial<PopupDownloadsState['active'][number]>): PopupDownloadsState => ({
    active: [
      {
        id: 'live',
        url: 'https://example.com/live',
        filename: 'live.bin',
        progress: 0,
        status: 'downloading',
        ...entry
      }
    ],
    recent: []
  })
  const arcOffset = (view: VueWrapper) =>
    Number(view.get('.dlm-ring-arc').attributes('stroke-dashoffset'))

  it('draws the arc to the downloaded share and moves it when progress changes', async () => {
    const view = await mountView(live({ progress: 0.5, totalBytes: 100, receivedBytes: 50 }))
    const ring = view.get('.dlm-ring')
    expect(ring.attributes('role')).toBe('progressbar')
    expect(ring.attributes('aria-valuenow')).toBe('50')
    expect(arcOffset(view)).toBe(50)
    expect(view.get('.dlm-ring-svg').classes()).not.toContain('animate-spin')
    expect(view.find('.lucide-download').exists()).toBe(true)
    await view.setProps({
      state: live({ progress: 0.73, totalBytes: 100, receivedBytes: 73 })
    })
    expect(ring.attributes('aria-valuenow')).toBe('73')
    expect(arcOffset(view)).toBe(27)
  })

  it('spins a partial arc with no value while the size is unknown', async () => {
    for (const entry of [
      { status: 'pending' as const },
      { status: 'downloading' as const, totalBytes: undefined }
    ]) {
      const view = await mountView(live(entry))
      const ring = view.get('.dlm-ring')
      expect(ring.attributes('aria-valuenow')).toBeUndefined()
      expect(ring.attributes('aria-valuemin')).toBe('0')
      expect(ring.attributes('aria-valuemax')).toBe('100')
      expect(view.get('.dlm-ring-svg').classes()).toEqual(
        expect.arrayContaining(['animate-spin', 'motion-reduce:animate-none'])
      )
      expect(arcOffset(view)).toBe(75)
      view.unmount()
    }
    wrapper = undefined
  })

  it('holds the value when paused and swaps the arrow for a pause mark', async () => {
    const view = await mountView(live({ status: 'paused', progress: 0.3, totalBytes: 100 }))
    const ring = view.get('.dlm-ring')
    expect(ring.attributes('aria-valuenow')).toBe('30')
    expect(arcOffset(view)).toBe(70)
    expect(view.get('.dlm-ring-svg').classes()).not.toContain('animate-spin')
    expect(ring.find('.lucide-pause').exists()).toBe(true)
    expect(ring.find('.lucide-download').exists()).toBe(false)
  })

  it('labels the live row actions Pause and Resume, and sends the matching action', async () => {
    const view = await mountView(live({ progress: 0.5, totalBytes: 100 }))
    const pause = view.get('.dlm-primary .dlm-btn')
    expect(pause.text()).toBe('Pause')
    expect(pause.attributes('aria-label')).toBe('Pause')
    await pause.trigger('click')
    await view.setProps({ state: live({ status: 'paused', progress: 0.5, totalBytes: 100 }) })
    const resume = view.get('.dlm-primary .dlm-btn')
    expect(resume.text()).toBe('Resume')
    expect(resume.attributes('aria-label')).toBe('Resume')
    expect(resume.find('.lucide-play').exists()).toBe(true)
    await resume.trigger('click')
    expect(actions).toEqual([
      { action: 'pause', ref: 'live', url: 'https://example.com/live' },
      { action: 'resume', ref: 'live', url: 'https://example.com/live' }
    ])
  })

  it('keeps the arc transition off for reduced motion', async () => {
    const view = await mountView(live({ progress: 0.5, totalBytes: 100 }))
    expect(view.get('.dlm-ring-arc').classes()).toEqual(
      expect.arrayContaining(['transition-[stroke-dashoffset]', 'motion-reduce:transition-none'])
    )
  })
})

describe('DownloadsFullView close', () => {
  it('puts the round close button outside the card and closes the window', async () => {
    const view = await mountView()
    const close = view.get('[aria-label="Close"]')
    expect(view.get('.dlm-card').find('[aria-label="Close"]').exists()).toBe(false)
    expect(close.classes()).toContain('rounded-full')
    await close.trigger('click')
    const bridge = (window as unknown as { __comfyTitlePopup: { close: () => void } })
      .__comfyTitlePopup
    expect(bridge.close).toHaveBeenCalledOnce()
  })
})

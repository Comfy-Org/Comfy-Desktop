import sharedZh from '@locales/zh.json'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { setChromeTestLocale } from '../chromeTestLocale'
import chromeZh from '../locales/zh.json'

interface MockDownloadEntry {
  url: string
  filename: string
  directory?: string
  savePath?: string
  progress: number
  receivedBytes?: number
  totalBytes?: number
  speedBytesPerSec?: number
  etaSeconds?: number
  status: 'pending' | 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled'
  error?: string
}

interface MockDownloadsState {
  active: MockDownloadEntry[]
  recent: MockDownloadEntry[]
}

interface MockBridgeState {
  downloadsActions: { action: string; url?: string; savePath?: string }[]
  openSettingsTabCalls: string[]
  openDownloadsModalCalls: number
}

function installMockBridge(platform: string = 'darwin'): MockBridgeState {
  const state: MockBridgeState = {
    downloadsActions: [],
    openSettingsTabCalls: [],
    openDownloadsModalCalls: 0
  }
  const bridge = {
    platform,
    downloadsAction: (a: { action: string; url?: string; savePath?: string }) => {
      state.downloadsActions.push(a)
    },
    openSettingsTab: (tab: string) => {
      state.openSettingsTabCalls.push(tab)
    },
    openDownloadsModal: () => {
      state.openDownloadsModalCalls += 1
    }
  }
  ;(window as unknown as { __comfyTitlePopup: typeof bridge }).__comfyTitlePopup = bridge
  return state
}

const EMPTY_STATE: MockDownloadsState = { active: [], recent: [] }

describe('comfyTitlePopup/DownloadsView', () => {
  let bridgeState: MockBridgeState

  beforeEach(() => {
    bridgeState = installMockBridge()
    vi.resetModules()
  })

  it('shows the "Downloads" title and the empty placeholder when state has no entries', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const wrapper = mount(DownloadsView, { props: { state: EMPTY_STATE } })
    await flushPromises()
    expect(wrapper.find('.downloads-title').text()).toBe('Downloads')
    expect(wrapper.find('.downloads-empty').text()).toBe('No downloads yet')
    expect(wrapper.findAll('.downloads-item').length).toBe(0)
    expect(wrapper.find('.downloads-clear').exists()).toBe(false)
  })

  it('renders an active downloading entry with its percent, speed and time left and an inline progress gradient', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [
        {
          url: 'https://example.com/a.bin',
          filename: 'a.bin',
          directory: 'models/checkpoints',
          progress: 0.42,
          receivedBytes: 4_200_000,
          totalBytes: 10_000_000,
          speedBytesPerSec: 1_048_576,
          etaSeconds: 30,
          status: 'downloading'
        }
      ],
      recent: []
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()
    const item = wrapper.find('.downloads-item.is-active')
    expect(item.exists()).toBe(true)
    expect(item.find('.downloads-item-name').text()).toBe('models/checkpoints / a.bin')
    const sub = item.find('.downloads-item-sub').text()
    expect(sub).toBe('42% · 1.0 MB/s · Less than a minute left')
    const style = item.attributes('style') ?? ''
    expect(style).toContain('linear-gradient')
    expect(style).toContain('42%')
  })

  it.each([
    ['checkpoints', '/Volumes/Media/models/checkpoints/a.bin', '/Volumes/Media/models'],
    ['vae', 'D:\\ComfyUI-Shared\\models\\vae\\a.bin', 'D:\\ComfyUI-Shared\\models'],
    ['loras/flux', 'D:\\models\\loras\\flux\\a.bin', 'D:\\models'],
    ['clip', '/models/text_encoders/a.bin', '/models/text_encoders']
  ])(
    'says which models folder a running %s download saves to: %s',
    async (directory, savePath, folder) => {
      const { default: DownloadsView } = await import('./DownloadsView.vue')
      const model = { url: 'https://example.com/a.bin', filename: 'a.bin', directory, savePath }
      const wrapper = mount(DownloadsView, {
        props: {
          state: {
            active: [{ ...model, progress: 0.4, status: 'downloading' }],
            recent: [
              { ...model, url: 'https://example.com/b.bin', progress: 1, status: 'completed' }
            ]
          } satisfies MockDownloadsState
        }
      })
      await flushPromises()
      const lines = wrapper.findAll('.downloads-item-folder')
      expect(lines).toHaveLength(1)
      expect(lines[0]!.findAll(':scope > span').map((part) => part.text())).toEqual([
        'Saving to',
        folder
      ])
      expect(lines[0]!.attributes('title')).toBe(savePath)
    }
  )

  it.each([
    ['D:\\', 'Studio projects\\Shared library\\ComfyUI-Shared\\models'],
    ['\\\\nas\\media\\', 'Studio projects\\Shared library\\ComfyUI-Shared\\models'],
    ['/Volumes/Media/', 'Studio projects/Shared library/ComfyUI-Shared/models'],
    ['/media/ada/Disk/', 'Studio projects/Shared library/ComfyUI-Shared/models'],
    ['/home/', 'ada/Studio projects/Shared library/ComfyUI-Shared/models']
  ])('keeps %s and the end of a path that does not fit in the tray', async (drive, rest) => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const separator = rest.includes('\\') ? '\\' : '/'
    const wrapper = mount(DownloadsView, {
      props: {
        state: {
          active: [
            {
              url: 'https://example.com/a.bin',
              filename: 'a.bin',
              directory: 'vae',
              savePath: [drive + rest, 'vae', 'a.bin'].join(separator),
              progress: 0.4,
              status: 'downloading'
            }
          ],
          recent: []
        } satisfies MockDownloadsState
      }
    })
    await flushPromises()
    const [start, end] = wrapper.findAll('.downloads-item-folder-path > span')
    expect(start!.element.textContent).toBe(drive)
    expect(start!.classes()).toContain('shrink-0')
    expect(end!.text()).toBe(rest)
    expect(end!.classes(), 'the cut falls at the start of the rest').toContain('[direction:rtl]')
  })

  it('renders a paused entry with a paused subtitle showing the percentage', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [
        {
          url: 'https://example.com/p.bin',
          filename: 'p.bin',
          progress: 0.1,
          status: 'paused'
        }
      ],
      recent: []
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()
    const item = wrapper.find('.downloads-item.is-paused')
    expect(item.exists()).toBe(true)
    expect(item.find('.downloads-item-icon .lucide-triangle-alert').exists()).toBe(false)
    const sub = item.find('.downloads-item-sub').text()
    expect(sub).toContain('Pause')
    expect(sub).toContain('10%')
  })

  describe('status lines in the app language', () => {
    afterEach(() => setChromeTestLocale('en'))

    it('writes the percent, the time left and the finished state in Chinese', async () => {
      setChromeTestLocale('zh')
      const { default: DownloadsView } = await import('./DownloadsView.vue')
      const state: MockDownloadsState = {
        active: [
          {
            url: 'https://example.com/a.bin',
            filename: 'a.bin',
            progress: 0.42,
            receivedBytes: 4_200_000,
            totalBytes: 10_000_000,
            etaSeconds: 30,
            status: 'downloading'
          },
          { url: 'https://example.com/w.bin', filename: 'w.bin', progress: 0, status: 'pending' }
        ],
        recent: [
          {
            url: 'https://example.com/done.bin',
            filename: 'done.bin',
            savePath: '/tmp/done.bin',
            progress: 1,
            status: 'completed'
          }
        ]
      }
      const wrapper = mount(DownloadsView, { props: { state } })
      await flushPromises()

      const subtitles = wrapper.findAll('.downloads-item-sub').map((sub) => sub.text())
      expect(subtitles).toContain(`42% · ${chromeZh.downloadsPopup.timeLeftUnderMinute}`)
      expect(subtitles).toContain(chromeZh.downloadsPopup.statusWaiting)
      expect(subtitles).toContain(chromeZh.downloadsPopup.statusDownloaded)
    })
  })

  it('renders a completed entry as a clickable row with a Downloaded subtitle, a Show in Finder action and a dismiss X', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [],
      recent: [
        {
          url: 'https://example.com/done.bin',
          filename: 'done.bin',
          progress: 1,
          status: 'completed',
          savePath: '/tmp/done.bin'
        }
      ]
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()
    const item = wrapper.find('.downloads-item.is-finished')
    expect(item.exists()).toBe(true)
    expect(item.classes()).toContain('is-completed')
    expect(item.classes()).toContain('is-clickable')
    expect(item.find('.downloads-item-sub').text()).toBe('Downloaded')
    const reveal = item.get('.downloads-item-reveal')
    expect(reveal.text()).toBe('')
    expect(reveal.attributes('aria-label')).toBe('Show in Finder')
    expect(reveal.attributes('title')).toBe('Show in Finder')
    expect(reveal.find('svg').exists()).toBe(true)
    expect(item.find('.downloads-item-retry').exists()).toBe(false)
    const close = item.find('.downloads-item-close')
    expect(close.exists()).toBe(true)
    expect(close.attributes('aria-label')).toBe('Remove from list')
  })

  it('renders an errored entry without a save path using the status line as subtitle and keeps the X', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [],
      recent: [
        {
          url: 'https://example.com/x.bin',
          filename: 'x.bin',
          progress: 0,
          status: 'error',
          error: 'oops'
        }
      ]
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()
    const item = wrapper.find('.downloads-item.is-error')
    expect(item.exists()).toBe(true)
    expect(item.find('.downloads-item-sub').text()).toBe('oops')
    expect(item.classes()).not.toContain('is-clickable')
    expect(item.find('.downloads-item-close').exists()).toBe(true)
  })

  it('routes the close X to cancel for active rows and dismiss for terminal rows', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [
        {
          url: 'https://example.com/dl.bin',
          filename: 'dl.bin',
          progress: 0.5,
          status: 'downloading'
        }
      ],
      recent: [
        {
          url: 'https://example.com/done.bin',
          filename: 'done.bin',
          progress: 1,
          status: 'completed',
          savePath: '/tmp/done.bin'
        }
      ]
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()
    const items = wrapper.findAll('.downloads-item')
    await items[0]!.find('.downloads-item-close').trigger('click')
    await items[1]!.find('.downloads-item-close').trigger('click')
    expect(bridgeState.downloadsActions).toEqual([
      { action: 'cancel', url: 'https://example.com/dl.bin' },
      { action: 'dismiss', url: 'https://example.com/done.bin' }
    ])
  })

  it('offers Pause on a running download and Resume on a paused one, apart from the cancel X', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [
        {
          url: 'https://example.com/run.bin',
          filename: 'run.bin',
          progress: 0.2,
          status: 'downloading'
        },
        {
          url: 'https://example.com/held.bin',
          filename: 'held.bin',
          progress: 0.6,
          status: 'paused'
        }
      ],
      recent: []
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()

    const pause = wrapper.get('.is-active .downloads-item-pause')
    const resume = wrapper.get('.is-paused .downloads-item-resume')
    expect(pause.attributes('aria-label')).toBe('Pause')
    expect(resume.attributes('aria-label')).toBe('Resume')
    expect(wrapper.find('.is-active .downloads-item-resume').exists()).toBe(false)
    expect(wrapper.find('.is-paused .downloads-item-pause').exists()).toBe(false)

    await pause.trigger('click')
    await resume.trigger('click')

    expect(bridgeState.downloadsActions).toEqual([
      { action: 'pause', url: 'https://example.com/run.bin' },
      { action: 'resume', url: 'https://example.com/held.bin' }
    ])
  })

  it('shows Pause and Resume without hover, and keeps the same button when a download pauses', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const running: MockDownloadsState = {
      active: [
        {
          url: 'https://example.com/run.bin',
          filename: 'run.bin',
          progress: 0.2,
          status: 'downloading'
        }
      ],
      recent: []
    }
    const wrapper = mount(DownloadsView, { props: { state: running } })
    await flushPromises()

    const action = wrapper.get('.is-active .downloads-item-action')
    expect(action.classes()).toContain('flex')
    expect(action.classes()).not.toContain('hidden')
    const button = wrapper.get('.downloads-item-pause').element

    await wrapper.setProps({
      state: { active: [{ ...running.active[0]!, status: 'paused' as const }], recent: [] }
    })

    const resume = wrapper.get('.is-paused .downloads-item-resume')
    expect(resume.element).toBe(button)
    expect(resume.attributes('aria-label')).toBe('Resume')
    expect(wrapper.get('.is-paused .downloads-item-action').classes()).not.toContain('hidden')
  })

  it('keeps Try again in view on a failed row and says how much a paused download has', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state = {
      active: [
        {
          url: 'https://example.com/held.bin',
          filename: 'held.bin',
          progress: 0.41,
          receivedBytes: 7_800_000_000,
          totalBytes: 19_000_000_000,
          status: 'paused' as const
        }
      ],
      recent: [
        {
          url: 'https://example.com/full.bin',
          filename: 'full.bin',
          progress: 0.1,
          status: 'error' as const,
          error: 'Free up 9.1 GB of space, then try again'
        },
        {
          url: 'https://example.com/stopped.bin',
          filename: 'stopped.bin',
          progress: 0.1,
          status: 'cancelled' as const
        }
      ]
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()

    expect(wrapper.get('.is-paused .downloads-item-sub').text()).toBe(
      'Paused · 7.26 GB of 17.70 GB'
    )
    expect(wrapper.get('.is-error .downloads-item-action').classes()).toContain('flex')
    expect(wrapper.get('.is-cancelled .downloads-item-action').classes()).toContain('hidden')
  })

  it('shows active downloads, failures and history in the same order in both views', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const model = {
      id: 'model',
      url: 'https://example.com/model.safetensors',
      filename: 'model.safetensors',
      directory: 'embeddings',
      progress: 0.3,
      status: 'error' as const,
      createdAt: 1
    }
    const videos = Array.from({ length: 10 }, (_, i) => ({
      url: `https://example.com/${i}.mp4`,
      filename: `${i}.mp4`,
      progress: 1,
      status: 'completed' as const,
      createdAt: i + 2
    }))
    const other = { ...model, id: 'other', status: 'downloading' as const, createdAt: 0 }
    const failed = { ...videos[0]!, status: 'error' as const }
    const cancelled = { ...videos[9]!, status: 'cancelled' as const }
    const history = [...videos.slice(1, 9), cancelled]
    const state = { active: [other], recent: [failed, model, ...history] }
    const wrapper = mount(DownloadsView, { props: { state } })
    const names = wrapper.findAll('.downloads-item-name').map((row) => row.text())
    expect(names).toEqual([
      'embeddings / model.safetensors',
      '0.mp4',
      'embeddings / model.safetensors',
      ...history.map((video) => video.filename).reverse()
    ])
    const rows = wrapper.findAll('.downloads-item')
    expect(rows[0]!.classes()).toContain('is-active')
    await rows[2]!.get('.downloads-item-retry').trigger('click')
    expect(bridgeState.downloadsActions).toEqual([
      { action: 'retry', ref: model.id, url: model.url }
    ])

    const { default: DownloadsFullView } = await import('./DownloadsFullView.vue')
    const full = mount(DownloadsFullView, { props: { state } })
    expect(full.findAll('.dlm-name').map((row) => row.text())).toEqual(names)
    full.unmount()
  })

  it('leaves Pause off a download the manager cannot pause', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state = {
      active: [
        {
          url: 'https://example.com/fixed.bin',
          filename: 'fixed.bin',
          progress: 0.2,
          status: 'downloading' as const,
          canPause: false
        }
      ],
      recent: []
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()

    expect(wrapper.find('.downloads-item-pause').exists()).toBe(false)
    expect(wrapper.find('.downloads-item-close').exists()).toBe(true)
  })

  it('clicking a completed row body opens the file location via the bridge', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [],
      recent: [
        {
          url: 'https://example.com/ok.bin',
          filename: 'ok.bin',
          progress: 1,
          status: 'completed',
          savePath: '/tmp/ok.bin'
        }
      ]
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()
    await wrapper.find('.downloads-item.is-finished').trigger('click')
    expect(bridgeState.downloadsActions).toEqual([
      {
        action: 'show-in-folder',
        url: 'https://example.com/ok.bin',
        savePath: '/tmp/ok.bin'
      }
    ])
  })

  it('clicking the X on a completed row dismisses without triggering show-in-folder', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [],
      recent: [
        {
          url: 'https://example.com/ok.bin',
          filename: 'ok.bin',
          progress: 1,
          status: 'completed',
          savePath: '/tmp/ok.bin'
        }
      ]
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()
    await wrapper.find('.downloads-item-close').trigger('click')
    expect(bridgeState.downloadsActions).toEqual([
      { action: 'dismiss', url: 'https://example.com/ok.bin' }
    ])
  })

  it('draws a cancelled download grey, like the full list, and a failed one red', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [],
      recent: [
        { url: 'https://example.com/c.bin', filename: 'c.bin', progress: 0.3, status: 'cancelled' },
        { url: 'https://example.com/e.bin', filename: 'e.bin', progress: 0.3, status: 'error' }
      ]
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()
    const cancelledIcon = wrapper.get('.downloads-item.is-cancelled .downloads-item-icon svg')
    const failedIcon = wrapper.get('.downloads-item.is-error .downloads-item-icon svg')

    expect(cancelledIcon.classes()).toContain('text-text-muted')
    expect(cancelledIcon.classes()).not.toContain('text-[#ff5454]')
    expect(failedIcon.classes()).toContain('text-[#ff5454]')
  })

  it('says Download failed for a failed download with no message, like the full list', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const state: MockDownloadsState = {
      active: [],
      recent: [
        { url: 'https://example.com/e.bin', filename: 'e.bin', progress: 0.3, status: 'error' },
        {
          url: 'https://example.com/m.bin',
          filename: 'm.bin',
          progress: 0.3,
          status: 'error',
          error: 'Disk full'
        }
      ]
    }
    const wrapper = mount(DownloadsView, { props: { state } })
    await flushPromises()

    const subtitles = wrapper.findAll('.is-error .downloads-item-sub').map((sub) => sub.text())
    expect(subtitles).toEqual(['Download failed', 'Disk full'])
  })

  describe('keyboard', () => {
    const state: MockDownloadsState = {
      active: [],
      recent: [
        {
          url: 'https://example.com/ok.bin',
          filename: 'ok.bin',
          progress: 1,
          status: 'completed',
          savePath: '/tmp/ok.bin'
        },
        { url: 'https://example.com/c.bin', filename: 'c.bin', progress: 0.3, status: 'cancelled' }
      ]
    }

    async function mountRows() {
      const { default: DownloadsView } = await import('./DownloadsView.vue')
      const wrapper = mount(DownloadsView, { props: { state }, attachTo: document.body })
      await flushPromises()
      return { wrapper, rows: wrapper.findAll('.downloads-item') }
    }

    it('lets Tab reach every row', async () => {
      const { rows } = await mountRows()

      expect(rows.map((row) => row.attributes('tabindex'))).toEqual(['0', '0'])
    })

    it.each(['Enter', ' '])("opens a finished file's folder with %j on its row", async (key) => {
      const { rows } = await mountRows()

      await rows[0]!.trigger('keydown', { key })

      expect(bridgeState.downloadsActions).toEqual([
        { action: 'show-in-folder', url: 'https://example.com/ok.bin', savePath: '/tmp/ok.bin' }
      ])
    })

    it("tells assistive tech what Enter does on a finished file's row", async () => {
      const { rows } = await mountRows()

      expect(rows[0]!.attributes('aria-description')).toBe('Show in Finder')
      expect(rows[0]!.attributes('aria-keyshortcuts')).toBe('Enter Space')
      expect(rows[1]!.attributes('aria-description')).toBeUndefined()
      expect(rows[1]!.attributes('aria-keyshortcuts')).toBeUndefined()
    })

    it('leaves Enter on a row button to that button', async () => {
      const { rows } = await mountRows()

      await rows[0]!.get('.downloads-item-close').trigger('keydown', { key: 'Enter' })

      expect(bridgeState.downloadsActions).toEqual([])
    })

    it('moves between rows with the arrow keys', async () => {
      const { rows } = await mountRows()
      const first = rows[0]!.element as HTMLElement
      const second = rows[1]!.element as HTMLElement
      first.focus()

      await rows[0]!.trigger('keydown', { key: 'ArrowDown' })
      expect(document.activeElement).toBe(second)

      await rows[1]!.trigger('keydown', { key: 'ArrowDown' })
      expect(document.activeElement).toBe(second)

      await rows[1]!.trigger('keydown', { key: 'ArrowUp' })
      expect(document.activeElement).toBe(first)
    })
  })

  it('puts View all in the header, beside the title, and opens the full downloads popup', async () => {
    const { default: DownloadsView } = await import('./DownloadsView.vue')
    const wrapper = mount(DownloadsView, { props: { state: EMPTY_STATE } })
    await flushPromises()
    const link = wrapper.get('.downloads-head .downloads-link')
    expect(link.text()).toBe('View all')
    expect(link.attributes('aria-label')).toBe('View all downloads')
    expect(wrapper.find('.downloads-foot').exists()).toBe(false)
    await link.trigger('click')
    expect(bridgeState.openDownloadsModalCalls).toBe(1)
    expect(bridgeState.openSettingsTabCalls).toEqual([])
  })

  describe('row actions', () => {
    const state: MockDownloadsState = {
      active: [],
      recent: [
        {
          url: 'https://example.com/ok.bin',
          filename: 'ok.bin',
          progress: 1,
          status: 'completed',
          savePath: '/tmp/ok.bin'
        },
        { url: 'https://example.com/c.bin', filename: 'c.bin', progress: 0.3, status: 'cancelled' },
        { url: 'https://example.com/e.bin', filename: 'e.bin', progress: 0.3, status: 'error' }
      ]
    }

    async function mountRows() {
      const { default: DownloadsView } = await import('./DownloadsView.vue')
      const wrapper = mount(DownloadsView, { props: { state } })
      await flushPromises()
      return wrapper
    }

    it('names the actions like the full Downloads list', async () => {
      const wrapper = await mountRows()

      expect(wrapper.get('.is-completed .downloads-item-reveal').attributes('aria-label')).toBe(
        'Show in Finder'
      )
      expect(wrapper.get('.is-cancelled .downloads-item-retry').attributes('aria-label')).toBe(
        'Try again'
      )
      expect(wrapper.get('.is-error .downloads-item-retry').attributes('aria-label')).toBe(
        'Try again'
      )
    })

    it.each([
      ['win32', 'Show in Explorer'],
      ['linux', 'Show in folder']
    ])('names the icon-only reveal action for %s', async (platform, label) => {
      installMockBridge(platform)
      const wrapper = await mountRows()

      const reveal = wrapper.get('.is-completed .downloads-item-reveal')
      expect(reveal.text()).toBe('')
      expect(reveal.attributes('aria-label')).toBe(label)
      expect(reveal.attributes('title')).toBe(label)
    })

    describe('in the app language', () => {
      afterEach(() => setChromeTestLocale('en'))

      it('renames the reveal action in Chinese when the app switches to Chinese while open', async () => {
        const wrapper = await mountRows()
        const reveal = wrapper.get('.is-completed .downloads-item-reveal')
        expect(reveal.attributes('aria-label')).toBe('Show in Finder')

        setChromeTestLocale('zh')
        await nextTick()

        expect(reveal.attributes('aria-label')).toBe(sharedZh.assets.showInFinder)
        expect(reveal.attributes('title')).toBe(sharedZh.assets.showInFinder)
      })
    })

    it('runs the action without also opening the row', async () => {
      const wrapper = await mountRows()

      await wrapper.get('.is-completed .downloads-item-reveal').trigger('click')
      await wrapper.get('.is-cancelled .downloads-item-retry').trigger('click')

      expect(bridgeState.downloadsActions).toEqual([
        { action: 'show-in-folder', url: 'https://example.com/ok.bin', savePath: '/tmp/ok.bin' },
        { action: 'retry', url: 'https://example.com/c.bin' }
      ])
    })
  })
})

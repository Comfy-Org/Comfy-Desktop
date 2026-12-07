import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import '../assets/main.css'
import type { CatalogWorkflowMedia } from '../types/ipc'
import WorkflowResultPreview from './WorkflowResultPreview.vue'

function picture(fill: string, width: number, height: number): string {
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${fill}"/></svg>`
  )}`
}

const CARD = picture('red', 40, 40)
const EXAMPLE = { url: picture('blue', 192, 108), kind: 'image' as const, width: 192, height: 108 }

function mountPreview(media: CatalogWorkflowMedia = EXAMPLE) {
  const host = document.createElement('div')
  host.style.cssText = 'width: 400px; height: 300px; display: flex'
  document.body.append(host)
  return mount(WorkflowResultPreview, {
    attachTo: host,
    props: { media, zoom: 'fit' as const, poster: CARD }
  })
}

describe('the result of a catalog workflow', () => {
  it('shows the card picture at once, in the result’s own frame, until the result has loaded', async () => {
    const preview = mountPreview()

    const placeholder = preview.get('[data-testid="workflow-result-placeholder"]')
    expect(placeholder.attributes('src')).toBe(CARD)
    const frame = placeholder.element.parentElement!.getBoundingClientRect()
    expect(Math.round((frame.width / frame.height) * 100)).toBe(Math.round((192 / 108) * 100))

    await vi.waitFor(() =>
      expect(preview.find('[data-testid="workflow-result-placeholder"]').exists()).toBe(false)
    )
    expect(preview.get('[data-testid="workflow-result-media"]').classes()).toContain('opacity-100')
    preview.unmount()
  })

  it('says the example is unavailable instead of showing the card picture when it cannot load', async () => {
    const host = document.createElement('div')
    host.style.cssText = 'width: 400px; height: 300px; display: flex'
    document.body.append(host)
    const preview = mount(WorkflowResultPreview, {
      attachTo: host,
      props: {
        media: { ...EXAMPLE, url: 'data:image/png;base64,broken' },
        zoom: 'fit' as const,
        poster: CARD
      },
      slots: { unavailable: "This example couldn't load." }
    })

    await vi.waitFor(() =>
      expect(preview.find('[data-testid="workflow-result-media"]').exists()).toBe(false)
    )
    await flushPromises()
    expect(preview.find('[data-testid="workflow-result-placeholder"]').exists()).toBe(false)
    expect(preview.get('[data-testid="workflow-result-unavailable"]').text()).toBe(
      "This example couldn't load."
    )
    expect(preview.emitted('scale')?.at(-1)).toEqual([null])
    preview.unmount()
  })

  it('keeps showing a newly picked example when the one picked before it fails to load late', async () => {
    const preview = mountPreview({
      url: 'data:video/mp4;base64,AAAA',
      kind: 'video',
      width: 64,
      height: 64
    })
    const earlier = preview.get('video').element

    await preview.setProps({ media: EXAMPLE })
    expect(earlier.isConnected).toBe(false)
    earlier.dispatchEvent(new Event('error'))
    await flushPromises()

    expect(preview.find('[data-testid="workflow-result-unavailable"]').exists()).toBe(false)
    await vi.waitFor(() =>
      expect(preview.get('[data-testid="workflow-result-media"]').classes()).toContain(
        'opacity-100'
      )
    )
    preview.unmount()
  })

  it('ignores a late error from the video picked before when the same video is picked again', async () => {
    const video = {
      url: 'data:video/mp4;base64,AAAA',
      kind: 'video' as const,
      width: 64,
      height: 64
    }
    const preview = mountPreview(video)
    const earlier = preview.get('video').element

    await preview.setProps({ media: EXAMPLE })
    await preview.setProps({ media: video })
    expect(preview.get('video').element).not.toBe(earlier)
    earlier.dispatchEvent(new Event('error'))
    await flushPromises()

    expect(preview.find('[data-testid="workflow-result-unavailable"]').exists()).toBe(false)
    expect(preview.find('video').exists()).toBe(true)
    preview.unmount()
  })

  it('fits a tall card picture inside the frame when there is no result to show', async () => {
    const host = document.createElement('div')
    host.style.cssText = 'width: 400px; height: 300px; display: flex'
    document.body.append(host)
    const preview = mount(WorkflowResultPreview, {
      attachTo: host,
      props: {
        media: null,
        zoom: 'fit' as const,
        poster: picture('green', 400, 800)
      }
    })

    await vi.waitFor(() =>
      expect(
        preview.get('[data-testid="workflow-result-placeholder"]').element.getBoundingClientRect()
          .height
      ).toBeLessThanOrEqual(300)
    )
    preview.unmount()
  })

  it('shows a small result at its own size instead of stretching it to the frame', async () => {
    const preview = mountPreview()

    const media = () => preview.get('[data-testid="workflow-result-media"]')
    await vi.waitFor(() => expect(media().classes()).toContain('opacity-100'))
    const shown = media().element.getBoundingClientRect()
    expect(Math.round(shown.width)).toBe(192)
    expect(Math.round(shown.height)).toBe(108)
    expect(preview.emitted('scale')?.at(-1)).toEqual([100])
    preview.unmount()
  })

  it('shows the card picture itself straight away, with nothing to swap in', () => {
    const host = document.createElement('div')
    host.style.cssText = 'width: 400px; height: 300px; display: flex'
    document.body.append(host)
    const preview = mount(WorkflowResultPreview, {
      attachTo: host,
      props: {
        media: { url: CARD, kind: 'image' as const, width: null, height: null },
        zoom: 'fit' as const,
        poster: CARD
      }
    })

    expect(preview.find('[data-testid="workflow-result-placeholder"]').exists()).toBe(false)
    const media = preview.get('[data-testid="workflow-result-media"]')
    expect(media.attributes('src')).toBe(CARD)
    expect(media.classes()).toContain('opacity-100')
    preview.unmount()
  })

  it('still says the example is unavailable when the card picture standing in for it cannot load either', async () => {
    const broken = 'data:image/png;base64,broken'
    for (const poster of [broken, 'data:image/png;base64,alsobroken']) {
      const host = document.createElement('div')
      host.style.cssText = 'width: 400px; height: 300px; display: flex'
      document.body.append(host)
      const preview = mount(WorkflowResultPreview, {
        attachTo: host,
        props: {
          media: { ...EXAMPLE, url: broken },
          zoom: 'fit' as const,
          poster,
          posterWhenBroken: true
        },
        slots: { unavailable: "This example couldn't load." }
      })

      await vi.waitFor(() =>
        expect(preview.get('[data-testid="workflow-result-unavailable"]').text()).toBe(
          "This example couldn't load."
        )
      )
      preview.unmount()
    }
  })

  it('tries a new card picture after the one before it failed, even for the same example', async () => {
    const host = document.createElement('div')
    host.style.cssText = 'width: 400px; height: 300px; display: flex'
    document.body.append(host)
    const media = { ...EXAMPLE, url: 'data:image/png;base64,broken' }
    const preview = mount(WorkflowResultPreview, {
      attachTo: host,
      props: {
        media,
        zoom: 'fit' as const,
        poster: 'data:image/png;base64,alsobroken',
        posterWhenBroken: true
      },
      slots: { unavailable: "This example couldn't load." }
    })
    await vi.waitFor(() =>
      expect(preview.find('[data-testid="workflow-result-unavailable"]').exists()).toBe(true)
    )

    await preview.setProps({ poster: CARD })

    expect(preview.find('[data-testid="workflow-result-unavailable"]').exists()).toBe(false)
    expect(preview.get('[data-testid="workflow-result-placeholder"]').attributes('src')).toBe(CARD)
    preview.unmount()
  })
})

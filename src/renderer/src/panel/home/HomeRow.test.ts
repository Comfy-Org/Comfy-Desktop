import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, type VueWrapper } from '@vue/test-utils'

import '../../assets/main.css'
import HomeRow from './HomeRow.vue'
import CoverRotation from '../../components/CoverRotation.vue'
import type { AppBadge, AppCover, CatalogWorkflow } from '../../types/ipc'

interface RowCard {
  id: string
  title: string
  description: string
  badges?: AppBadge[]
}

const PRODUCT_SWAP: RowCard = {
  id: 'product-swap',
  title: 'Product Swap',
  description: 'Put your product in a clip.',
  badges: [
    {
      id: 'uses-credits',
      style: 'crown',
      text: { en: 'Uses credits' },
      description: { en: 'Runs a paid partner model' }
    },
    { id: 'new', style: 'chip', text: { en: 'New' } }
  ]
}
const HDR: RowCard = { id: 'sdr-to-hdr', title: 'SDR to HDR', description: '' }
const EXTEND: RowCard = { id: 'extend-picture', title: 'Extend Picture', description: '' }
const EIGHT_CARDS: RowCard[] = Array.from({ length: 8 }, (_, index) => ({
  id: `card-${index}`,
  title: `Card ${index}`,
  description: ''
}))

const ROW_WIDTH = 1000
const mounted: VueWrapper[] = []
const hosts: HTMLElement[] = []

beforeAll(() => page.viewport(1200, 1000))

afterEach(() => {
  while (mounted.length) mounted.pop()?.unmount()
  while (hosts.length) hosts.pop()?.remove()
})

function mountRow(
  cards: RowCard[] = [PRODUCT_SWAP, HDR, EXTEND],
  options: {
    picturesOf?: (card: RowCard) => AppCover[]
    sizeOf?: (card: RowCard) => string | null
  } = {}
) {
  const host = document.createElement('div')
  host.style.cssText = `position: fixed; left: 0; top: 0; width: ${ROW_WIDTH}px`
  document.body.append(host)
  hosts.push(host)
  const wrapper = mount(HomeRow<RowCard>, {
    attachTo: host,
    props: {
      cards,
      kind: 'apps',
      label: 'Apps',
      picturesOf: options.picturesOf ?? (() => []),
      ...(options.sizeOf ? { sizeOf: options.sizeOf } : {})
    }
  })
  mounted.push(wrapper)
  return wrapper
}

function cardsOf(wrapper: VueWrapper) {
  return wrapper.findAll('[data-testid="home-row-card"]')
}

function cardAt(wrapper: VueWrapper, index: number) {
  return cardsOf(wrapper)[index]!
}

function track(wrapper: VueWrapper): HTMLElement {
  return wrapper.get('[data-testid="home-row"]').element as HTMLElement
}

describe('HomeRow layout', () => {
  it('lines every card up in one row at the same portrait size, about four wide to five tall', () => {
    const wrapper = mountRow(EIGHT_CARDS)

    const boxes = cardsOf(wrapper).map((card) => card.element.getBoundingClientRect())
    expect(new Set(boxes.map((box) => box.top)).size).toBe(1)
    expect(new Set(boxes.map((box) => Math.round(box.width))).size).toBe(1)
    expect(new Set(boxes.map((box) => Math.round(box.height))).size).toBe(1)
    expect(boxes[0]!.width / boxes[0]!.height).toBeCloseTo(0.8, 2)
    expect(Math.round(boxes[1]!.left - boxes[0]!.right)).toBe(10)
  })

  it('lets the cards that do not fit run past the edge, to be scrolled to', () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)

    expect(row.scrollWidth).toBeGreaterThan(row.clientWidth)
    expect(row.clientWidth).toBe(ROW_WIDTH)
    expect(getComputedStyle(row).overflowX).toBe('auto')
  })

  it('names the row and each card for screen readers', () => {
    const wrapper = mountRow()

    expect(wrapper.get('[data-testid="home-row"]').attributes('aria-label')).toBe('Apps')
    expect(cardsOf(wrapper).map((card) => card.attributes('aria-label'))).toEqual([
      'Open Product Swap',
      'Open SDR to HDR',
      'Open Extend Picture'
    ])
  })
})

describe('HomeRow badges', () => {
  it('puts the badges in the top left corner and the open arrow in the top right, apart', () => {
    const wrapper = mountRow()

    const card = cardAt(wrapper, 0).element as HTMLElement
    const badges = cardAt(wrapper, 0).get('[data-testid="app-badges"]').element as HTMLElement
    const arrow = cardAt(wrapper, 0).get('[data-testid="home-row-cta"]').element as HTMLElement

    expect(badges.offsetParent).toBe(card)
    expect(arrow.offsetParent).toBe(card)
    expect([badges.offsetLeft, badges.offsetTop]).toEqual([12, 12])
    expect([card.offsetWidth - arrow.offsetLeft - arrow.offsetWidth, arrow.offsetTop]).toEqual([
      12, 12
    ])
    const drawn = [...badges.querySelectorAll<HTMLElement>('[data-badge-style]')]
    expect(drawn.map((badge) => badge.dataset.badgeStyle)).toEqual(['crown', 'chip'])
    expect(badges.offsetLeft + badges.offsetWidth).toBeLessThan(arrow.offsetLeft)
  })

  it('describes a card with each of its badges and leaves a card without badges undescribed', () => {
    const wrapper = mountRow()

    const ids = cardAt(wrapper, 0).attributes('aria-describedby')?.split(' ') ?? []
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual([
      'Uses credits: Runs a paid partner model',
      'New'
    ])
    expect(cardAt(wrapper, 1).attributes('aria-describedby')).toBe(undefined)
  })

  it("shows the first badge's description when the card gets keyboard focus, and Escape closes it with focus kept on the card", async () => {
    const wrapper = mountRow()

    await userEvent.tab()

    expect(document.activeElement).toBe(cardAt(wrapper, 0).element)
    await expect
      .poll(() => document.querySelector('.tooltip-bubble')?.textContent ?? '')
      .toContain('Runs a paid partner model')

    await userEvent.keyboard('{Escape}')

    await expect.poll(() => document.querySelector('.tooltip-bubble')).toBe(null)
    expect(document.activeElement).toBe(cardAt(wrapper, 0).element)
  })

  it('draws the badges the catalog set on a workflow and none on a workflow without', () => {
    const workflow = (id: string, title: string, badges?: AppBadge[]): CatalogWorkflow => ({
      id,
      title,
      description: '',
      thumbnailUrl: null,
      canOpenLocal: true,
      canOpenCloud: true,
      minComfyUIVersion: null,
      hubUrl: `https://comfy.org/hub/workflows/${id}`,
      longDescription: null,
      author: null,
      generationType: null,
      useCases: [],
      models: [],
      uses: null,
      license: null,
      publishedAt: null,
      media: [],
      tutorialUrl: null,
      ...(badges ? { badges } : {})
    })
    const wrapper = mount(HomeRow<CatalogWorkflow>, {
      attachTo: document.body,
      props: {
        cards: [
          workflow('upscale', 'Upscale detail', PRODUCT_SWAP.badges),
          workflow('plain', 'Plain')
        ],
        kind: 'workflows',
        label: 'Example workflows',
        picturesOf: () => []
      }
    })
    mounted.push(wrapper)

    expect(cardAt(wrapper, 0).attributes('aria-label')).toBe('Open Upscale detail')
    expect(cardAt(wrapper, 0).find('[data-testid="app-badges"]').exists()).toBe(true)
    expect(cardAt(wrapper, 1).find('[data-testid="app-badges"]').exists()).toBe(false)
  })
})

describe('HomeRow names and sizes', () => {
  it('puts the download size in the bottom right corner and keeps the title clear of it', () => {
    const wrapper = mountRow([PRODUCT_SWAP, HDR], {
      sizeOf: (card) => (card.id === 'product-swap' ? '22.2 GB' : null)
    })

    const card = cardAt(wrapper, 0).element.getBoundingClientRect()
    const size = cardAt(wrapper, 0).get('[data-testid="home-row-size"]')
    const box = size.element.getBoundingClientRect()
    const name = cardAt(wrapper, 0).get('[data-testid="home-row-name"]').element
    expect(size.text()).toBe('22.2 GB')
    expect(Math.round(card.right - box.right)).toBe(14)
    expect(Math.round(card.bottom - box.bottom)).toBe(16)
    expect(name.getBoundingClientRect().right).toBeLessThan(box.left)
    expect(cardAt(wrapper, 1).find('[data-testid="home-row-size"]').exists()).toBe(false)
  })

  it('shows only the title until a card is hovered, then lifts it and brings in what it does', async () => {
    const wrapper = mountRow()
    const card = cardAt(wrapper, 0).element as HTMLElement
    const title = cardAt(wrapper, 0).get('[data-testid="home-row-title"]').element as HTMLElement
    const description = cardAt(wrapper, 0).get('[data-testid="home-row-description"]')
      .element as HTMLElement
    const bottomOf = (element: HTMLElement) =>
      Math.round(card.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom)

    expect(getComputedStyle(description).opacity).toBe('0')
    expect(bottomOf(title)).toBe(16)

    await userEvent.hover(card)
    await expect.poll(() => getComputedStyle(description).opacity).toBe('1')
    await expect.poll(() => bottomOf(title)).toBe(34)

    await userEvent.unhover(card)
    await expect.poll(() => getComputedStyle(description).opacity).toBe('0')
    await expect.poll(() => bottomOf(title)).toBe(16)
  })
})

describe('HomeRow covers', () => {
  const picture = (fill: string) =>
    `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="5"><rect width="4" height="5" fill="${fill}"/></svg>`
    )}`
  const coverOf = () => [{ url: picture('red'), stillUrl: picture('blue') }]

  function playingCards(wrapper: VueWrapper) {
    return wrapper
      .findAllComponents(CoverRotation)
      .filter((cover) => !cover.props('paused'))
      .map((cover) => cover.element.closest('[data-testid="home-row-card"]')?.ariaLabel)
  }

  it('keeps every card still until the pointer rests on one, and plays only that one', async () => {
    const wrapper = mountRow([PRODUCT_SWAP, HDR, EXTEND], { picturesOf: coverOf })

    expect(wrapper.findAllComponents(CoverRotation)).toHaveLength(3)
    expect(playingCards(wrapper)).toEqual([])

    await userEvent.hover(cardAt(wrapper, 1).element)
    await expect.poll(() => playingCards(wrapper)).toEqual(['Open SDR to HDR'])

    await userEvent.unhover(cardAt(wrapper, 1).element)
    await expect.poll(() => playingCards(wrapper)).toEqual([])
  })

  it('plays the card that has keyboard focus', async () => {
    const wrapper = mountRow([PRODUCT_SWAP, HDR], { picturesOf: coverOf })

    ;(cardAt(wrapper, 1).element as HTMLElement).focus()
    await wrapper.vm.$nextTick()

    expect(playingCards(wrapper)).toEqual(['Open SDR to HDR'])
  })

  it('shows a plain card when a picture fails to load', async () => {
    const wrapper = mountRow([HDR], {
      picturesOf: (card) => [{ url: `/covers/${card.id}.webp`, stillUrl: null }]
    })

    await cardAt(wrapper, 0).get('img').trigger('error')

    expect(cardAt(wrapper, 0).find('img').exists()).toBe(false)
    expect(cardAt(wrapper, 0).text()).toContain('SDR to HDR')
  })
})

describe('HomeRow keyboard and pointer', () => {
  it('moves focus to the next and previous card with the arrow keys and stops at the ends', async () => {
    const wrapper = mountRow()
    const first = cardAt(wrapper, 0).element as HTMLElement
    first.focus()

    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(cardAt(wrapper, 1).element)

    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    expect(document.activeElement).toBe(cardAt(wrapper, 2).element)

    await userEvent.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(cardAt(wrapper, 1).element)
  })

  it('scrolls a card that the arrow keys reach into view', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    ;(cardAt(wrapper, 0).element as HTMLElement).focus()

    for (let step = 0; step < 7; step++) await userEvent.keyboard('{ArrowRight}')

    expect(document.activeElement).toBe(cardAt(wrapper, 7).element)
    await expect
      .poll(() => cardAt(wrapper, 7).element.getBoundingClientRect().right)
      .toBeLessThanOrEqual(row.getBoundingClientRect().right + 1)
  })

  it('opens a card when it is clicked', async () => {
    const wrapper = mountRow()

    await cardAt(wrapper, 1).trigger('click')

    expect(wrapper.emitted('open')).toEqual([[HDR]])
  })

  it('scrolls the row when it is dragged with the mouse, and does not open the card the drag ends on', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    const press = (type: string, clientX: number, target: EventTarget) =>
      target.dispatchEvent(
        new PointerEvent(type, { pointerType: 'mouse', button: 0, clientX, bubbles: true })
      )

    press('pointerdown', 600, cardAt(wrapper, 2).element)
    press('pointermove', 300, window)
    expect(row.scrollLeft).toBeGreaterThan(200)
    press('pointerup', 300, window)
    await cardAt(wrapper, 2).trigger('click')

    expect(wrapper.emitted('open')).toBeUndefined()

    await new Promise((resolve) => setTimeout(resolve, 0))
    await cardAt(wrapper, 3).trigger('click')
    expect(wrapper.emitted('open')).toEqual([[EIGHT_CARDS[3]]])
  })

  it('stays at the end of the row when a drag reaches it', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    const end = row.scrollWidth - row.clientWidth
    const press = (type: string, clientX: number, target: EventTarget) =>
      target.dispatchEvent(
        new PointerEvent(type, { pointerType: 'mouse', button: 0, clientX, bubbles: true })
      )

    press('pointerdown', 900, cardAt(wrapper, 3).element)
    press('pointermove', 900 - end - 400, window)
    expect(row.scrollLeft, 'dragged to the end').toBe(end)
    press('pointerup', 900 - end - 400, window)

    await new Promise((resolve) => setTimeout(resolve, 800))
    expect(row.scrollLeft, 'still at the end after letting go').toBe(end)
  })

  it('still opens the card after a press that does not move', async () => {
    const wrapper = mountRow()
    const card = cardAt(wrapper, 0).element

    card.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        clientX: 100,
        bubbles: true
      })
    )
    window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', clientX: 101 }))
    await cardAt(wrapper, 0).trigger('click')

    expect(wrapper.emitted('open')).toEqual([[PRODUCT_SWAP]])
  })
})

describe('HomeRow scrollbar', () => {
  const thumbColor = (row: HTMLElement) =>
    getComputedStyle(row).getPropertyValue('--row-thumb').replaceAll(' ', '')
  const TRANSPARENT = 'transparent'
  const SHOWN = 'rgb(255255255/0.25)'

  it('keeps room for a thin scrollbar under the cards of a row that does not fit', () => {
    const row = track(mountRow(EIGHT_CARDS))
    const card = row.querySelector('[data-testid="home-row-card"]')!.getBoundingClientRect()

    expect(getComputedStyle(row, '::-webkit-scrollbar').height, 'scrollbar height').toBe('6px')
    expect(getComputedStyle(row, '::-webkit-scrollbar-thumb').borderRadius).not.toBe('0px')
    expect(Math.round(row.clientHeight - card.height), 'gap above the scrollbar').toBe(6)
  })

  it('hides the scrollbar thumb until the pointer is over the row', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)

    expect(thumbColor(row)).toBe(TRANSPARENT)

    await userEvent.hover(cardAt(wrapper, 1).element)
    await expect.poll(() => thumbColor(row)).toBe(SHOWN)

    await userEvent.unhover(cardAt(wrapper, 1).element)
    await expect.poll(() => thumbColor(row)).toBe(TRANSPARENT)
  })

  it('shows the scrollbar thumb while keyboard focus is inside the row', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)

    ;(cardAt(wrapper, 0).element as HTMLElement).focus()

    await expect.poll(() => thumbColor(row)).toBe(SHOWN)
  })
})

describe('HomeRow mouse wheel', () => {
  function wheel(target: Element, init: WheelEventInit): WheelEvent {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
    target.dispatchEvent(event)
    return event
  }

  function nextFrame(): Promise<number> {
    return new Promise((resolve) => requestAnimationFrame(resolve))
  }

  async function settledScrollLeft(el: HTMLElement, stillFrames = 20): Promise<number> {
    let last = el.scrollLeft
    let still = 0
    while (still < stillFrames) {
      await nextFrame()
      still = el.scrollLeft === last ? still + 1 : 0
      last = el.scrollLeft
    }
    return last
  }

  function cardStarts(wrapper: VueWrapper): number[] {
    const origin = track(wrapper).getBoundingClientRect().left
    return cardsOf(wrapper).map((card) =>
      Math.round(card.element.getBoundingClientRect().left - origin)
    )
  }

  it('turns a vertical wheel over the row into a sideways scroll to the next card and keeps the page still', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    const [, second] = cardStarts(wrapper)

    const event = wheel(cardAt(wrapper, 1).element, { deltaY: 100 })

    expect(event.defaultPrevented).toBe(true)
    await expect.poll(() => Math.round(row.scrollLeft)).toBe(second)
  })

  it('adds up quick wheel ticks instead of starting over on each one', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    const starts = cardStarts(wrapper)

    for (let tick = 0; tick < 5; tick++) wheel(cardAt(wrapper, 1).element, { deltaY: 100 })

    await expect.poll(() => Math.round(row.scrollLeft)).toBe(starts[3])
  })

  it('adds up small trackpad ticks at a card start until they reach the next card, and keeps the page still', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    const [, second] = cardStarts(wrapper)

    const ticks = Array.from({ length: 20 }, () => wheel(row, { deltaY: 1 }))

    expect(ticks.every((tick) => tick.defaultPrevented)).toBe(true)
    await expect.poll(() => Math.round(row.scrollLeft)).toBe(second)
  })

  it('keeps every quick wheel tick in the row with reduced motion, while more cards are left', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {}
    }))
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    const [, second] = cardStarts(wrapper)

    const ticks = [wheel(row, { deltaY: 100 }), wheel(row, { deltaY: 100 })]

    expect(ticks.map((tick) => tick.defaultPrevented)).toEqual([true, true])
    await expect.poll(() => Math.round(row.scrollLeft)).toBeGreaterThanOrEqual(second)
    vi.unstubAllGlobals()
  })

  it('stays put when the wheel turns back before the row has moved', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    const [, second] = cardStarts(wrapper)

    wheel(row, { deltaY: 100 })
    wheel(row, { deltaY: -100 })

    expect(second, 'a second card to scroll to').toBeGreaterThan(0)
    expect(Math.round(await settledScrollLeft(row))).toBe(0)
  })

  it('reads a wheel that counts in lines', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    const [, second] = cardStarts(wrapper)

    const event = wheel(row, { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE })

    expect(event.defaultPrevented).toBe(true)
    await expect.poll(() => Math.round(row.scrollLeft)).toBe(second)
  })

  it('lets the wheel scroll the page once the row is at its end, and still takes it back the other way', async () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)
    const end = row.scrollWidth - row.clientWidth

    expect(wheel(row, { deltaY: -100 }).defaultPrevented, 'up at the start').toBe(false)

    row.scrollTo({ left: end, behavior: 'instant' })
    await expect.poll(() => row.scrollLeft).toBe(end)

    expect(wheel(row, { deltaY: 100 }).defaultPrevented, 'down at the end').toBe(false)
    expect(wheel(row, { deltaY: -100 }).defaultPrevented, 'up at the end').toBe(true)
    await expect.poll(() => row.scrollLeft).toBeLessThan(end)
  })

  it('takes a vertical wheel but leaves a sideways wheel or trackpad swipe to the browser', () => {
    const wrapper = mountRow(EIGHT_CARDS)
    const row = track(wrapper)

    expect(wheel(row, { deltaY: 100 }).defaultPrevented, 'vertical').toBe(true)
    expect(wheel(row, { deltaX: 60, deltaY: 10 }).defaultPrevented, 'sideways').toBe(false)
  })

  it('leaves the wheel to the page when every card fits, and takes it when some do not', () => {
    const fits = mountRow()
    const overflows = mountRow(EIGHT_CARDS)

    expect(wheel(track(fits), { deltaY: 100 }).defaultPrevented, 'all fit').toBe(false)
    expect(wheel(track(overflows), { deltaY: 100 }).defaultPrevented, 'overflowing').toBe(true)
  })
})

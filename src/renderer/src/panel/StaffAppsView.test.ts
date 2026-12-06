import { describe, expect, it, vi } from 'vitest'
import { mount, type DOMWrapper } from '@vue/test-utils'

import '../assets/main.css'
import StaffAppsView from './StaffAppsView.vue'
import type { HiddenAppCard } from '../types/ipc'

const COVER =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>'

const NO_TAGS: HiddenAppCard['tags'] = { makes: [], industries: [], runsOn: [], paid: false }

const WORLDS: HiddenAppCard = {
  id: 'explore-worlds',
  title: 'Explore Worlds',
  description: 'Walk through a world made from one picture.',
  covers: [{ url: COVER, stillUrl: COVER }],
  reasons: ['hub_only'],
  page: 'live',
  stage: 'staging',
  tags: { makes: ['3d'], industries: ['architecture'], runsOn: ['cloud'], paid: false }
}

const RELIGHT: HiddenAppCard = {
  id: 'relight',
  title: 'Relight',
  description: 'Change the light in a photo.',
  covers: [],
  reasons: ['off', 'draft', 'unpublished'],
  page: 'missing',
  stage: 'off',
  tags: NO_TAGS
}

const STYLE: HiddenAppCard = {
  id: 'style-transfer',
  title: 'Style Transfer',
  description: '',
  covers: [],
  reasons: ['draft'],
  page: 'unchecked',
  stage: 'off',
  tags: NO_TAGS
}

const COMPOSE: HiddenAppCard = {
  id: 'compose-scene',
  title: 'Compose Scene',
  description: 'Place things in a scene.',
  covers: [],
  reasons: ['off', 'draft'],
  page: 'missing',
  stage: 'test',
  tags: { makes: ['picture', 'video'], industries: ['marketing'], runsOn: ['cloud'], paid: true },
  opens: 'draft'
}

const UPSCALE: HiddenAppCard = {
  id: 'upscale',
  title: 'Upscale',
  description: 'Make a picture bigger.',
  covers: [],
  reasons: [],
  page: 'live',
  stage: 'production',
  tags: { makes: ['picture'], industries: ['photography'], runsOn: ['cloud', 'local'], paid: false }
}

const RESHOOT: HiddenAppCard = {
  id: 'reshoot',
  title: 'Reshoot',
  description: 'Shoot a video again from a new angle.',
  covers: [],
  reasons: ['hub_only'],
  page: 'missing',
  stage: 'off',
  tags: NO_TAGS,
  opens: 'hub'
}

const EVERY_STAGE = [RELIGHT, UPSCALE, WORLDS, COMPOSE]

const CARDS = '[data-testid="staff-apps-grid"] [data-testid^="staff-app-card-"]'

function mountPage(apps: HiddenAppCard[] = [WORLDS, RELIGHT]) {
  return mount(StaffAppsView, { props: { apps }, attachTo: document.body })
}

type Page = ReturnType<typeof mountPage>

function chipsOf(wrapper: Page, id: string): string[] {
  return wrapper
    .get(`[data-testid="staff-app-card-${id}"]`)
    .findAll('[data-badge-style="chip"]')
    .map((chip) => chip.get('[aria-hidden="true"]').text())
}

function cardIds(wrapper: Page): (string | undefined)[] {
  return wrapper.findAll(CARDS).map((card) => card.attributes('data-testid'))
}

function sectionsOf(wrapper: Page): { stage: string; count: string; note: string }[] {
  return wrapper.findAll('section[data-testid^="staff-apps-section-"]').map((section) => ({
    stage: section.get('h2').text(),
    count: section.get('[data-testid="staff-apps-section-count"]').text(),
    note: section.get('[data-testid="staff-apps-section-note"]').text()
  }))
}

function chipText(chip: DOMWrapper<Element>): string {
  const words = chip.text().replace(/\s+/g, ' ')
  return chip.attributes('aria-pressed') === 'true' ? `${words} *` : words
}

function stageChips(wrapper: Page): string[] {
  return wrapper.get('[data-testid="staff-apps-stages"]').findAll('button').map(chipText)
}

function tagChips(wrapper: Page, group: string): string[] {
  const row = wrapper.find(`[data-testid="staff-apps-filter-${group}"]`)
  return row.exists() ? row.findAll('button').map(chipText) : []
}

describe('StaffAppsView', () => {
  it('is titled Development and lists every staff app with a chip for its stage', () => {
    const wrapper = mountPage()

    expect(wrapper.get('h1').text()).toBe('Development')
    expect(wrapper.text()).toContain('Only Comfy staff see this page.')
    expect(cardIds(wrapper)).toEqual(['staff-app-card-explore-worlds', 'staff-app-card-relight'])
    expect(chipsOf(wrapper, 'explore-worlds')).toEqual(['Staging', 'Hub only'])
    expect(chipsOf(wrapper, 'relight')).toEqual(['Off', 'Unpublished edits'])
    const worlds = wrapper.get('[data-testid="staff-app-card-explore-worlds"]')
    expect(worlds.text()).toContain('Walk through a world made from one picture.')
    expect(worlds.get('img').attributes('src')).toBe(COVER)
    wrapper.unmount()
  })

  it('shows one section per stage, in order, with its count and what the stage means', () => {
    const wrapper = mountPage([...EVERY_STAGE, RESHOOT])

    expect(sectionsOf(wrapper)).toEqual([
      { stage: 'Test', count: '1', note: 'Open pull request. Opens the preview.' },
      { stage: 'Staging', count: '1', note: 'Merged. Not on the Apps tab yet.' },
      { stage: 'Production', count: '1', note: 'On the Apps tab.' },
      {
        stage: 'Off',
        count: '2',
        note: "No page on comfy.org and no preview, or the page couldn't be checked."
      }
    ])
    expect(cardIds(wrapper)).toEqual([
      'staff-app-card-compose-scene',
      'staff-app-card-explore-worlds',
      'staff-app-card-upscale',
      'staff-app-card-relight',
      'staff-app-card-reshoot'
    ])
    wrapper.unmount()
  })

  it('leaves out a section with no apps', () => {
    const wrapper = mountPage([WORLDS])

    expect(sectionsOf(wrapper).map((section) => section.stage)).toEqual(['Staging'])
    wrapper.unmount()
  })

  it('shows a stage chip for All and each stage with its count, and shows one stage when picked', async () => {
    const wrapper = mountPage([...EVERY_STAGE, RESHOOT])

    expect(stageChips(wrapper)).toEqual(['All 5 *', 'Test 1', 'Staging 1', 'Production 1', 'Off 2'])

    await wrapper.get('[data-testid="staff-apps-stage-off"]').trigger('click')

    expect(stageChips(wrapper)).toContain('Off 2 *')
    expect(sectionsOf(wrapper).map((section) => section.stage)).toEqual(['Off'])
    expect(cardIds(wrapper)).toEqual(['staff-app-card-relight', 'staff-app-card-reshoot'])

    await wrapper.get('[data-testid="staff-apps-stage-all"]').trigger('click')

    expect(cardIds(wrapper)).toHaveLength(5)
    wrapper.unmount()
  })

  it('shows a chip row per tag group with only the values the apps have', () => {
    const wrapper = mountPage(EVERY_STAGE)

    expect(tagChips(wrapper, 'makes')).toEqual(['Picture 2', 'Video 1', '3D 1'])
    expect(tagChips(wrapper, 'industries')).toEqual([
      'Architecture 1',
      'Marketing 1',
      'Photography 1'
    ])
    expect(tagChips(wrapper, 'runsOn')).toEqual(['Comfy Cloud 3', 'This computer 1'])
    expect(wrapper.get('[data-testid="staff-apps-filter-industries"]').text()).toContain('Industry')
    wrapper.unmount()
  })

  it('shows no tag rows when no app has tags', () => {
    const wrapper = mountPage([RELIGHT, STYLE])

    expect(wrapper.find('[data-testid="staff-apps-tag-filters"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps apps with any picked value in a row, and needs every row to match', async () => {
    const wrapper = mountPage(EVERY_STAGE)

    await wrapper.get('[data-testid="staff-apps-tag-makes-video"]').trigger('click')
    await wrapper.get('[data-testid="staff-apps-tag-makes-3d"]').trigger('click')

    expect(cardIds(wrapper)).toEqual([
      'staff-app-card-compose-scene',
      'staff-app-card-explore-worlds'
    ])
    expect(tagChips(wrapper, 'makes')).toEqual(['Picture 2', 'Video 1 *', '3D 1 *'])

    await wrapper.get('[data-testid="staff-apps-tag-industries-marketing"]').trigger('click')

    expect(cardIds(wrapper)).toEqual(['staff-app-card-compose-scene'])

    await wrapper.get('[data-testid="staff-apps-clear-filters"]').trigger('click')

    expect(cardIds(wrapper)).toHaveLength(4)
    expect(wrapper.find('[data-testid="staff-apps-clear-filters"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the tags under the description, and a crown on a paid app', () => {
    const wrapper = mountPage(EVERY_STAGE)

    const compose = wrapper.get('[data-testid="staff-app-card-compose-scene"]')
    expect(compose.get('[data-testid="app-card-tags"]').text()).toBe(
      'Picture · Video · Marketing · Comfy Cloud'
    )
    expect(compose.find('[data-badge-style="crown"]').exists()).toBe(true)
    const relight = wrapper.get('[data-testid="staff-app-card-relight"]')
    expect(relight.find('[data-testid="app-card-tags"]').exists()).toBe(false)
    const upscale = wrapper.get('[data-testid="staff-app-card-upscale"]')
    expect(upscale.find('[data-badge-style="crown"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('asks to open an app that has a page', async () => {
    const wrapper = mountPage()

    await wrapper.get('[data-testid="staff-app-card-explore-worlds"]').trigger('click')

    expect(wrapper.emitted('open-app')?.[0]?.[0]).toMatchObject({ id: 'explore-worlds' })
    wrapper.unmount()
  })

  it('shows an app with no page as a card that does not open and says it has no page yet', async () => {
    const wrapper = mountPage()

    const card = wrapper.get('[data-testid="staff-app-card-relight"]')
    expect(card.element.tagName).toBe('DIV')
    expect(card.get('[data-testid="app-card-note"]').text()).toBe('No page on comfy.org yet')
    expect(card.find('[data-testid="app-card-go"]').exists()).toBe(false)

    await card.trigger('click')

    expect(wrapper.emitted('open-app')).toBeUndefined()
    wrapper.unmount()
  })

  it('opens the preview of a Test app, with one Test chip and no no-page note', async () => {
    const wrapper = mountPage([COMPOSE])

    const card = wrapper.get('[data-testid="staff-app-card-compose-scene"]')
    expect(card.element.tagName).toBe('BUTTON')
    expect(chipsOf(wrapper, 'compose-scene')).toEqual(['Test'])
    expect(card.find('[data-testid="app-card-note"]').exists()).toBe(false)
    expect(card.text()).not.toContain('No page on comfy.org yet')

    await card.trigger('click')

    expect(wrapper.emitted('open-draft')?.[0]?.[0]).toMatchObject({ id: 'compose-scene' })
    expect(wrapper.emitted('open-app')).toBeUndefined()
    expect(wrapper.emitted('open-hub-page')).toBeUndefined()
    wrapper.unmount()
  })

  it('opens the Hub page of a Hub-only app with no page on comfy.org', async () => {
    const wrapper = mountPage([RESHOOT])

    const card = wrapper.get('[data-testid="staff-app-card-reshoot"]')
    expect(card.element.tagName).toBe('BUTTON')
    expect(chipsOf(wrapper, 'reshoot')).toEqual(['Off', 'Hub only'])
    expect(card.text()).not.toContain('No page on comfy.org yet')

    await card.trigger('click')

    expect(wrapper.emitted('open-hub-page')?.[0]?.[0]).toMatchObject({ id: 'reshoot' })
    expect(wrapper.emitted('open-app')).toBeUndefined()
    expect(wrapper.emitted('open-draft')).toBeUndefined()
    wrapper.unmount()
  })

  it('shows an app whose page could not be checked as a card that does not open and says so', async () => {
    const wrapper = mountPage([WORLDS, STYLE])

    const card = wrapper.get('[data-testid="staff-app-card-style-transfer"]')
    expect(card.element.tagName).toBe('DIV')
    expect(card.get('[data-testid="app-card-note"]').text()).toBe(
      "Couldn't check the page on comfy.org"
    )
    expect(card.text()).not.toContain('No page on comfy.org yet')

    await card.trigger('click')

    expect(wrapper.emitted('open-app')).toBeUndefined()
    wrapper.unmount()
  })

  it('says the stage of an Off app whose page could not be checked may be wrong, not that it has no preview', () => {
    const wrapper = mountPage([RELIGHT, STYLE])

    const offNote = (id: string) =>
      wrapper
        .get(`[data-testid="staff-app-card-${id}"] [data-testid="app-badge-hidden-stage-off"]`)
        .get('span[hidden]')
        .text()
    expect(offNote('style-transfer')).toBe(
      "Off: Couldn't check the page on comfy.org, so the stage may be wrong."
    )
    expect(offNote('relight')).toBe('Off: No page on comfy.org and no preview.')
    expect(sectionsOf(wrapper)).toEqual([
      {
        stage: 'Off',
        count: '2',
        note: "No page on comfy.org and no preview, or the page couldn't be checked."
      }
    ])
    wrapper.unmount()
  })

  it('narrows the list with its search, and clears it from the no-match state', async () => {
    const wrapper = mountPage()

    await wrapper.get('input').setValue('light')
    expect(cardIds(wrapper)).toEqual(['staff-app-card-relight'])

    await wrapper.get('input').setValue('nothing like this')
    expect(wrapper.find('[data-testid="staff-apps-grid"]').exists()).toBe(false)
    const empty = wrapper.get('[data-testid="staff-apps-no-matches"]')
    expect(empty.find('[data-testid="staff-apps-no-matches-clear-filters"]').exists()).toBe(false)
    await wrapper.get('[data-testid="staff-apps-clear-search"]').trigger('click')

    expect(cardIds(wrapper)).toHaveLength(2)
    wrapper.unmount()
  })

  it.each([
    { width: 532, search: 'icon', shown: 'an icon' },
    { width: 900, search: 'field', shown: 'a field' }
  ])(
    'keeps the stage chips and search on one line in a $width px panel, with the search as $shown',
    async ({ width, search }) => {
      const panel = document.createElement('div')
      panel.style.width = `${width}px`
      document.body.append(panel)
      const wrapper = mount(StaffAppsView, {
        props: { apps: [...EVERY_STAGE, RESHOOT] },
        attachTo: panel
      })

      const toolbar = wrapper.get('[data-testid="staff-apps-toolbar"]')
      await vi.waitFor(() =>
        expect(toolbar.find('[data-testid="staff-apps-search-toggle"]').exists()).toBe(
          search === 'icon'
        )
      )
      expect(toolbar.find('input').exists()).toBe(search === 'field')
      expect(toolbar.element.scrollWidth, 'nothing spills past the panel').toBeLessThanOrEqual(
        toolbar.element.clientWidth
      )
      const top = toolbar
        .get('[data-testid="staff-apps-stages"]')
        .element.getBoundingClientRect().top
      const searchControl = toolbar.get(
        search === 'icon' ? '[data-testid="staff-apps-search-toggle"]' : 'input'
      ).element
      expect(
        Math.abs(searchControl.getBoundingClientRect().top - top),
        'the search sits on the chips line'
      ).toBeLessThan(8)
      wrapper.unmount()
      panel.remove()
    }
  )

  it.each(['Enter', 'Escape'])(
    'gives focus back to the search icon when %s closes the compact search',
    async (key) => {
      const panel = document.createElement('div')
      panel.style.width = '532px'
      document.body.append(panel)
      const wrapper = mount(StaffAppsView, {
        props: { apps: [...EVERY_STAGE, RESHOOT] },
        attachTo: panel
      })
      const toggleSelector = '[data-testid="staff-apps-search-toggle"]'
      await vi.waitFor(() => expect(document.querySelector(toggleSelector)).not.toBeNull())
      const toggle = document.querySelector<HTMLElement>(toggleSelector)!
      toggle.focus()
      toggle.click()
      const input = await vi.waitFor(() => {
        const found = document.querySelector<HTMLInputElement>(
          '[data-testid="staff-apps-search-compact"] input, input[data-testid="staff-apps-search-compact"]'
        )
        expect(found).not.toBeNull()
        return found!
      })
      input.focus()
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))

      await vi.waitFor(() =>
        expect(document.querySelector('[data-testid="staff-apps-search-compact"]')).toBeNull()
      )
      await vi.waitFor(() => {
        expect(document.querySelector(toggleSelector), 'the same icon stays').toBe(toggle)
        expect(document.activeElement).toBe(toggle)
      })
      wrapper.unmount()
      panel.remove()
    }
  )

  it.each(['staging', 'test', 'production', 'off'])(
    'keeps the toolbar on one line in a 532 px panel with the %s stage picked, and still clears it',
    async (stage) => {
      const panel = document.createElement('div')
      panel.style.width = '532px'
      document.body.append(panel)
      const wrapper = mount(StaffAppsView, {
        props: { apps: [...EVERY_STAGE, RESHOOT] },
        attachTo: panel
      })
      const toolbar = wrapper.get('[data-testid="staff-apps-toolbar"]')
      await wrapper.get(`[data-testid="staff-apps-stage-${stage}"]`).trigger('click')

      const clear = await vi.waitFor(() => {
        expect(toolbar.element.scrollWidth, 'nothing spills past the panel').toBeLessThanOrEqual(
          toolbar.element.clientWidth
        )
        return toolbar.get('[data-testid="staff-apps-clear-filters"]')
      })
      expect(clear.attributes('aria-label')).toBe('Clear filters')
      const top = toolbar
        .get('[data-testid="staff-apps-stages"]')
        .element.getBoundingClientRect().top
      expect(
        Math.abs(clear.element.getBoundingClientRect().top - top),
        'Clear filters sits on the chips line'
      ).toBeLessThan(8)

      await clear.trigger('click')
      expect(wrapper.get('[data-testid="staff-apps-stage-all"]').attributes('aria-pressed')).toBe(
        'true'
      )
      wrapper.unmount()
      panel.remove()
    }
  )

  it('says nothing matches the filters, and clears them from there', async () => {
    const wrapper = mountPage(EVERY_STAGE)

    await wrapper.get('[data-testid="staff-apps-stage-off"]').trigger('click')
    await wrapper.get('[data-testid="staff-apps-tag-makes-picture"]').trigger('click')

    const empty = wrapper.get('[data-testid="staff-apps-no-matches"]')
    expect(empty.text()).toContain('Nothing matches')
    expect(empty.text()).toContain('Try another word, or clear the filters.')
    expect(empty.find('[data-testid="staff-apps-clear-search"]').exists()).toBe(false)

    await wrapper.get('[data-testid="staff-apps-no-matches-clear-filters"]').trigger('click')

    expect(cardIds(wrapper)).toHaveLength(4)
    expect(stageChips(wrapper)[0]).toBe('All 4 *')
    wrapper.unmount()
  })
})

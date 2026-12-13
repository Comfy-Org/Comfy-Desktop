import { describe, expect, it } from 'vitest'

import { appCardEntries } from './appCards'
import { resolveAppsLocation } from './appsLocation'

const location = resolveAppsLocation()

const BETA = { id: 'beta', style: 'chip', text: { en: 'BETA' } }

function listedApp(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'remove-background',
    title: 'Remove Background',
    blurb: 'Cut the subject out of a picture.',
    page: '/apps/remove-background/desktop.html',
    covers: [{ cover: '/catalog-media/a.webm', still: '/catalog-media/a.webp' }],
    ...over
  }
}

describe('the Apps cards built from the comfy.org apps list', () => {
  it('carry the badges, covers and page the list gives', () => {
    expect(
      appCardEntries([listedApp({ badges: [BETA], cover_playback: 'always' })], location)
    ).toEqual([
      {
        pageUrl: 'https://comfy.org/apps/remove-background/desktop.html',
        card: {
          id: 'remove-background',
          title: 'Remove Background',
          description: 'Cut the subject out of a picture.',
          covers: [
            {
              url: 'https://comfy.org/catalog-media/a.webm',
              stillUrl: 'https://comfy.org/catalog-media/a.webp'
            }
          ],
          badges: [BETA],
          coverPlayback: 'always'
        }
      }
    ])
  })

  it("open an app without a page at the list's own route for it", () => {
    const [entry] = appCardEntries([listedApp({ page: undefined })], location)

    expect(entry?.pageUrl).toBe('https://comfy.org/apps/#/remove-background')
  })

  it('leave out an app whose page is on another site, and the second of two apps with the same id', () => {
    const entries = appCardEntries(
      [
        listedApp({ id: 'elsewhere', page: 'https://example.com/app' }),
        listedApp(),
        listedApp({ title: 'Second copy' })
      ],
      location
    )

    expect(entries.map((entry) => entry.card.title)).toEqual(['Remove Background'])
  })

  it('give no cards when the list is not a list', () => {
    expect(appCardEntries({ apps: [listedApp()] }, location)).toEqual([])
  })

  it('projects additive CCC search and hardware metadata when present on an app entry', () => {
    const [entry] = appCardEntries(
      [
        listedApp({
          uid: 'bc34aa12-781e-41d1-8c21-5505e78f046e',
          workflow_uid: '03c30594-582e-5231-a26a-8dee1e43d57c',
          open_source: true,
          output_type: 'image',
          input_modalities: ['image'],
          task_category: 'image_remove_background',
          aliases: ['rmbg app', '去掉背景'],
          sample_searches: ['remove background', '抠图'],
          requires_hf_auth: false,
          hardware: { min_vram_gb: 6, rec_vram_gb: 8, provenance: 'measured' }
        })
      ],
      location
    )

    expect(entry?.card).toMatchObject({
      id: 'remove-background',
      resourceUid: 'bc34aa12-781e-41d1-8c21-5505e78f046e',
      workflowUid: '03c30594-582e-5231-a26a-8dee1e43d57c',
      openSource: true,
      outputType: 'image',
      inputModalities: ['image'],
      taskCategory: 'image_remove_background',
      aliases: ['rmbg app', '去掉背景'],
      sampleSearches: ['remove background', '抠图'],
      requiresHfAuth: false,
      hardware: { minVramGb: 6, recVramGb: 8, provenance: 'measured' }
    })
  })
})

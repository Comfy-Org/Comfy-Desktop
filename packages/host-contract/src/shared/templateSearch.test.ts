import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE,
  DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT,
  DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED,
  TEMPLATE_SEARCH_EVENTS,
  TEMPLATE_SEARCH_FLAG_KEY,
  TEMPLATE_SEARCH_PROMPT_PREFILL_FLAG_KEY,
  buildShownIds,
  isAgentCreateSearchHit,
  isAppSearchHit,
  isWorkflowSearchHit,
  opensInAWindow,
  parseCatalogHardware,
  parseTemplateSearchBadHwFitMode,
  parseTemplateSearchPopoverLayout,
  parseTemplateSearchShowMoreRelated,
  shownIdForSearchHit,
  type TemplateSearchAgentCreateHit,
  type TemplateSearchAppHit,
  type TemplateSearchWorkflowHit
} from './templateSearch'

function workflowHit(over: Partial<TemplateSearchWorkflowHit> = {}): TemplateSearchWorkflowHit {
  return {
    kind: 'workflow',
    legalAction: 'open_workflow',
    id: 'image_z_image_turbo',
    resourceUid: '11111111-2222-4333-8444-555555555555',
    templateName: 'image_z_image_turbo',
    templateId: 'image_z_image_turbo',
    isAppModeTemplate: false,
    launchKind: 'graph_workflow',
    title: 'Z-Image Turbo',
    description: 'Fast text to image workflow',
    thumbnailUrl: null,
    category: 'Image',
    supportedSurfaces: ['desktop_starters', 'local_templates'],
    partner: false,
    openSource: true,
    needsDownload: false,
    needsAgreement: false,
    needsHfLogin: false,
    cloudAccountRequired: false,
    requiresHfAuth: false,
    reliabilityDemoted: false,
    hardwareBadge: 'ok',
    hardwareProvenance: 'measured',
    residentGb: 8,
    downloadBytes: null,
    needs: [],
    badges: [],
    fit: 0.94,
    best: true,
    nearMatch: false,
    editorialPinSlot: null,
    ...over
  }
}

function appHit(over: Partial<TemplateSearchAppHit> = {}): TemplateSearchAppHit {
  return {
    kind: 'app',
    legalAction: 'open_app',
    id: 'app:remove-background',
    appId: 'remove-background',
    resourceUid: 'bc34aa12-781e-41d1-8c21-5505e78f046e',
    linkedWorkflowUid: '03c30594-582e-5231-a26a-8dee1e43d57c',
    launchKind: 'hosted_app',
    title: 'Remove Background',
    description: 'Cut out subjects cleanly',
    thumbnailUrl: null,
    category: 'Apps',
    supportedSurfaces: ['desktop_starters'],
    partner: false,
    openSource: true,
    needsDownload: false,
    needsAgreement: false,
    needsHfLogin: false,
    cloudAccountRequired: false,
    requiresHfAuth: false,
    reliabilityDemoted: false,
    hardwareBadge: 'ok',
    hardwareProvenance: 'measured',
    residentGb: 8,
    downloadBytes: null,
    needs: ['image'],
    badges: [],
    fit: 0.97,
    best: true,
    nearMatch: false,
    editorialPinSlot: null,
    ...over
  }
}

describe('templateSearch shared host contract', () => {
  it('exposes the canonical PostHog flag key and dashboard event names', () => {
    expect(TEMPLATE_SEARCH_FLAG_KEY).toBe('desktop_template_search_v1')
    expect(TEMPLATE_SEARCH_EVENTS.view).toBe('comfy.platform.templates.view')
    expect(TEMPLATE_SEARCH_EVENTS.search).toBe('comfy.platform.templates.search')
    expect(TEMPLATE_SEARCH_EVENTS.open).toBe('comfy.platform.templates.open')
    expect(TEMPLATE_SEARCH_EVENTS.abandoned).toBe('comfy.platform.templates.search_abandoned')
    expect(TEMPLATE_SEARCH_EVENTS.appOpened).toBe('comfy.platform.apps.app_opened')
  })

  it('discriminates BE-27512 workflow, app, and agent_create legal actions cleanly', () => {
    const wf = workflowHit()
    const app = appHit()
    const agent: TemplateSearchAgentCreateHit = {
      kind: 'agent_create',
      legalAction: 'handoff_to_agent',
      id: 'agent_create',
      offerReason: 'zero_results',
      title: 'Ask the agent',
      description: 'Build a custom workflow with Comfy Agent'
    }

    expect(isWorkflowSearchHit(wf)).toBe(true)
    expect(isAppSearchHit(wf)).toBe(false)
    expect('appId' in wf).toBe(false)

    expect(isAppSearchHit(app)).toBe(true)
    expect(isWorkflowSearchHit(app)).toBe(false)
    expect('templateName' in app).toBe(false)

    expect(isAgentCreateSearchHit(agent)).toBe(true)
  })

  it('formats deduplicated shown_ids across workflows and apps', () => {
    const wf = workflowHit()
    const app = appHit()
    const appWithoutUid = appHit({ appId: 'video-generator', resourceUid: null })

    expect(shownIdForSearchHit(wf)).toBe('wf:11111111-2222-4333-8444-555555555555')
    expect(shownIdForSearchHit(app)).toBe('app:bc34aa12-781e-41d1-8c21-5505e78f046e')
    expect(shownIdForSearchHit(appWithoutUid)).toBe('app:video-generator')
    expect(buildShownIds([app, wf, app, appWithoutUid])).toEqual([
      'app:bc34aa12-781e-41d1-8c21-5505e78f046e',
      'wf:11111111-2222-4333-8444-555555555555',
      'app:video-generator'
    ])
  })

  it('parses catalog hardware records with provenance normalization and legacy fallback', () => {
    expect(
      parseCatalogHardware({
        resident_gb: 12,
        vram_bound: true,
        provenance: 'measured',
        supported_backends: ['CUDA', 'mps']
      })
    ).toEqual({
      residentGb: 12,
      vramBound: true,
      provenance: 'measured',
      supportedBackends: ['cuda', 'mps']
    })

    expect(
      parseCatalogHardware({
        min_total_mem_gb: 24,
        min_vram_gb: 8,
        provenance: 'estimated'
      })
    ).toEqual({
      residentGb: 24,
      provenance: 'estimated'
    })

    expect(parseCatalogHardware({ min_vram_gb: 6, provenance: 'unrecognized' })).toEqual({
      residentGb: 6,
      provenance: 'unknown'
    })

    expect(parseCatalogHardware(null)).toBeNull()
    expect(parseCatalogHardware({})).toBeNull()
  })

  it('checks whether an installation launches inside a Desktop window', () => {
    expect(opensInAWindow(undefined)).toBe(true)
    expect(opensInAWindow('window')).toBe(true)
    expect(opensInAWindow('browser')).toBe(false)
    expect(opensInAWindow('headless')).toBe(false)
  })

  it('validates PostHog popoverLayout, badHwFitMode, and showMoreRelated variants and defaults', () => {
    expect(TEMPLATE_SEARCH_PROMPT_PREFILL_FLAG_KEY).toBe(
      'desktop_template_search_prompt_prefill_v1'
    )
    expect(DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT).toBe('off')
    expect(parseTemplateSearchPopoverLayout('off')).toBe('off')
    expect(parseTemplateSearchPopoverLayout('list_expand')).toBe('list_expand')
    expect(parseTemplateSearchPopoverLayout('grid_cards')).toBe('grid_cards')
    expect(parseTemplateSearchPopoverLayout('split_preview')).toBe('split_preview')
    expect(parseTemplateSearchPopoverLayout('  GRID_CARDS ')).toBe('grid_cards')
    expect(parseTemplateSearchPopoverLayout('unknown_layout')).toBeNull()
    expect(parseTemplateSearchPopoverLayout(123)).toBeNull()

    expect(DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE).toBe('badge')
    expect(parseTemplateSearchBadHwFitMode('badge')).toBe('badge')
    expect(parseTemplateSearchBadHwFitMode('hide')).toBe('hide')
    expect(parseTemplateSearchBadHwFitMode(' HIDE ')).toBe('hide')
    expect(parseTemplateSearchBadHwFitMode('drop')).toBeNull()

    expect(DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED).toBe('visible')
    expect(parseTemplateSearchShowMoreRelated('visible')).toBe('visible')
    expect(parseTemplateSearchShowMoreRelated('collapsed')).toBe('collapsed')
    expect(parseTemplateSearchShowMoreRelated('hidden')).toBe('hidden')
    expect(parseTemplateSearchShowMoreRelated(' HIDDEN ')).toBe('hidden')
    expect(parseTemplateSearchShowMoreRelated('invalid')).toBeNull()
  })
})

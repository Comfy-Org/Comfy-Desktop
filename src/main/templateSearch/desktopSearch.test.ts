import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp/d1-desktop-search-test',
    getLocale: () => 'en'
  },
  net: { fetch: vi.fn(), isOnline: () => true },
  session: {
    fromPartition: () => ({
      cookies: { get: vi.fn(async () => []) }
    })
  }
}))

import {
  isAppSearchHit,
  isWorkflowSearchHit
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import type { AppCard, CatalogWorkflow } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { createDesktopSearch } from './desktopSearch'
import type { SearchHostEnvironment } from './hostEnvironment'
import {
  _resetPendingTemplateOpensForTest,
  buildTemplateDeeplink,
  claimTemplateOpen,
  isWorkflowTemplateOpenTarget,
  queueTemplateOpen,
  takeLaunchUrl
} from './openTemplate'

function makeWorkflow(over: Partial<CatalogWorkflow> = {}): CatalogWorkflow {
  return {
    id: '03c30594-582e-5231-a26a-8dee1e43d57c',
    templateName: 'image_rmbg_birefnet',
    title: 'BiRefNet Remove Background',
    description: 'Remove photo backgrounds locally with BiRefNet.',
    thumbnailUrl: 'https://comfy.org/catalog-media/03c30594/thumb',
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: null,
    hubUrl: 'https://comfy.org/hub/workflows/birefnet',
    longDescription: null,
    author: 'Comfy Org',
    generationType: 'image',
    useCases: ['background removal'],
    models: ['BiRefNet'],
    uses: 5000,
    license: 'open-source',
    publishedAt: '2026-10-01',
    media: [],
    tutorialUrl: null,
    aliases: ['去掉背景', '抠图'],
    hardware: { minVramGb: 6, recVramGb: 8, provenance: 'measured' },
    ...over
  }
}

function makeApp(over: Partial<AppCard> = {}): AppCard {
  return {
    id: 'remove-background',
    resourceUid: 'bc34aa12-781e-41d1-8c21-5505e78f046e',
    workflowUid: '03c30594-582e-5231-a26a-8dee1e43d57c',
    title: 'Remove Background',
    description: 'Cleanly cut out subjects from photos with one click.',
    covers: [{ url: 'https://comfy.org/apps/rmbg.webp', stillUrl: null }],
    openSource: true,
    inputModalities: ['image'],
    aliases: ['rmbg app', '去掉背景'],
    sampleSearches: ['remove background', '抠图'],
    hardware: { minVramGb: 6, recVramGb: 8, provenance: 'measured' },
    ...over
  }
}

const SIGNED_OUT_8GB_ENV: SearchHostEnvironment = {
  hfAuthenticated: false,
  cloudSignedIn: false,
  hardware: {
    backend: 'cuda',
    vram_gb: 8,
    ram_gb: 32,
    unified_ram_gb: null,
    unified_memory: false
  }
}

describe('desktopSearch BE-27512 contract, zero-install catalog authority, and DSA-12 fallback', () => {
  it('resolves sidecar workflow and app hits with dual IDs, 5A badges, and 0 appIds on workflow hits', async () => {
    const gatedWf = makeWorkflow({
      id: '11111111-1111-4111-8111-111111111111',
      templateName: 'video_wan2_2_14b_i2v',
      title: 'Wan 2.2 14B Image to Video',
      models: ['Wan 2.2 14B'],
      requiresHfAuth: true,
      hardware: { minVramGb: 16, recVramGb: 24, provenance: 'measured' }
    })
    const partnerWf = makeWorkflow({
      id: '22222222-2222-4222-8222-222222222222',
      templateName: 'api_kling_i2v',
      title: 'Kling Image to Video',
      license: 'partner'
    })
    const app = makeApp()

    const sidecarSearch = vi.fn(async () => ({
      kind: 'answer' as const,
      coldStart: false,
      roundTripMs: 18,
      partnerSwitch: true,
      snapshotId: '3b201711f123b9f1',
      bundleVersion: '2.0.0',
      body: {
        protocol: 2,
        answer: 'templates',
        matched_region: 'image_remove_background',
        data: { version: '2.0.0', catalog: '3b201711f123b9f1' },
        results: [
          {
            kind: 'template',
            id: 'app:remove-background',
            resource_uid: 'bc34aa12-781e-41d1-8c21-5505e78f046e',
            template_name: null,
            template_kind: 'hosted_app',
            launch_kind: 'hosted_app',
            workflow_uid: '03c30594-582e-5231-a26a-8dee1e43d57c',
            open_source: true,
            fit: 0.96,
            why: ['best_match'],
            badges: [],
            tags: ['needs_image']
          },
          {
            kind: 'template',
            id: 'video_wan2_2_14b_i2v',
            resource_uid: '11111111-1111-4111-8111-111111111111',
            template_name: 'video_wan2_2_14b_i2v',
            template_kind: 'workflow',
            launch_kind: 'graph_workflow',
            open_source: true,
            requires_hf_auth: true,
            fit: 0.88,
            why: [],
            badges: ['needs_hf_login', 'below_min_vram'],
            tags: []
          },
          {
            kind: 'template',
            id: 'api_kling_i2v',
            resource_uid: '22222222-2222-4222-8222-222222222222',
            template_name: 'api_kling_i2v',
            template_kind: 'workflow',
            launch_kind: 'graph_workflow',
            open_source: false,
            fit: 0.62,
            why: [],
            badges: ['partner', 'cloud_account_required'],
            tags: ['partner']
          },
          {
            kind: 'template',
            id: 'deleted_from_ccc',
            resource_uid: '99999999-9999-4999-8999-999999999999',
            template_name: 'deleted_from_ccc',
            template_kind: 'workflow',
            launch_kind: 'graph_workflow',
            open_source: true,
            fit: 0.5,
            why: [],
            badges: [],
            tags: []
          }
        ]
      }
    }))

    const desktopSearch = createDesktopSearch({
      process: {
        search: sidecarSearch,
        availability: async () => ({ kind: 'ready' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({
          workflows: [gatedWf, partnerWf],
          snapshotId: '3b201711f123b9f1'
        }),
        loadApps: async () => [app],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const response = await desktopSearch.search('去掉背景', null)
    expect(response.kind).toBe('result')
    if (response.kind !== 'result') return

    expect(response.result.searchEngine).toBe('semantic_v1')
    expect(response.result.results).toHaveLength(3)

    const first = response.result.results[0]!
    expect(isAppSearchHit(first)).toBe(true)
    if (isAppSearchHit(first)) {
      expect(first.appId).toBe('remove-background')
      expect(first.id).toBe('app:remove-background')
      expect(first.resourceUid).toBe('bc34aa12-781e-41d1-8c21-5505e78f046e')
      expect(first.launchKind).toBe('hosted_app')
    }

    const second = response.result.results[1]!
    expect(isWorkflowSearchHit(second)).toBe(true)
    if (isWorkflowSearchHit(second)) {
      expect(second.resourceUid).toBe('11111111-1111-4111-8111-111111111111')
      expect(second.templateName).toBe('video_wan2_2_14b_i2v')
      expect('appId' in second).toBe(false)
      expect(second.needsHfLogin).toBe(true)
      expect(second.hardwareBadge).toBe('below_min_vram')
      expect(second.hardwareProvenance).toBe('measured')
    }

    const third = response.result.results[2]!
    expect(third.cloudAccountRequired).toBe(true)
    expect(response.result.shownIds).toEqual([
      'app:bc34aa12-781e-41d1-8c21-5505e78f046e',
      'wf:11111111-1111-4111-8111-111111111111',
      'wf:22222222-2222-4222-8222-222222222222'
    ])
  })

  it('serves usable lexical fallback over cached workflows + apps on cold first-offline, zero-install, and control arm', async () => {
    const rmbgWf = makeWorkflow()
    const wanWf = makeWorkflow({
      id: '11111111-1111-4111-8111-111111111111',
      templateName: 'video_wan2_2_14b_i2v',
      title: 'Wan 2.2 14B Image to Video',
      description: 'Animate an image with Wan 2.2 14B.',
      models: ['Wan 2.2 14B'],
      aliases: ['wan 2.2'],
      requiresHfAuth: true,
      hardware: { minVramGb: 16, recVramGb: 24, provenance: 'estimated' }
    })
    const app = makeApp()

    let flagOn = true
    const sidecarSearch = vi.fn(async () => ({
      kind: 'unavailable' as const,
      availability: { kind: 'unavailable' as const, reason: 'offline' as const }
    }))

    const desktopSearch = createDesktopSearch({
      process: {
        search: sidecarSearch,
        availability: async () => ({ kind: 'unavailable', reason: 'offline' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => flagOn,
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows: [rmbgWf, wanWf], snapshotId: 'snap-offline' }),
        loadApps: async () => [app],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const cjkOffline = await desktopSearch.search('去掉背景', { filterMode: 'all' })
    expect(cjkOffline.kind).toBe('result')
    if (cjkOffline.kind === 'result') {
      expect(cjkOffline.result.searchEngine).toBe('lexical_fallback')
      expect(cjkOffline.result.degradedReason).toBe('offline')
      expect(cjkOffline.result.results.map((r) => r.id)).toContain('app:remove-background')
      expect(cjkOffline.result.results.map((r) => r.id)).toContain('image_rmbg_birefnet')
    }

    const appsOnly = await desktopSearch.search('去掉背景', { filterMode: 'apps' })
    if (appsOnly.kind === 'result') {
      expect(appsOnly.result.results.every((r) => r.kind === 'app')).toBe(true)
    }

    const refusal = await desktopSearch.search('write a python fastapi sql endpoint')
    if (refusal.kind === 'result') {
      expect(refusal.result.answer).toBe('not_a_request')
      expect(refusal.result.results).toEqual([])
      expect(refusal.result.handoffToAgent).toBe(false)
    }

    flagOn = false
    sidecarSearch.mockClear()
    const controlResp = await desktopSearch.search('wan 2.2 14b')
    expect(sidecarSearch).not.toHaveBeenCalled()
    if (controlResp.kind === 'result') {
      expect(controlResp.result.searchArm).toBe('control')
      expect(controlResp.result.searchEngine).toBe('legacy_client')
      expect(controlResp.result.results[0]?.id).toBe('video_wan2_2_14b_i2v')
    }
  })

  it('prevents app:* IDs from ever entering openTemplate workflow deeplinks (BE-27512)', () => {
    _resetPendingTemplateOpensForTest()
    expect(isWorkflowTemplateOpenTarget('image_rmbg_birefnet')).toBe(true)
    expect(isWorkflowTemplateOpenTarget('app:remove-background')).toBe(false)
    expect(isWorkflowTemplateOpenTarget('agent_create')).toBe(false)

    expect(queueTemplateOpen('inst-1', 'app:remove-background')).toBe(false)
    expect(
      buildTemplateDeeplink('http://127.0.0.1:8188', 'app:remove-background', {
        searchId: 's-1'
      })
    ).toBe('http://127.0.0.1:8188')

    expect(
      queueTemplateOpen('inst-1', 'image_rmbg_birefnet', {
        searchId: 'search-123',
        searchSessionId: 'sess-456'
      })
    ).toBe(true)
    claimTemplateOpen('inst-1')
    expect(takeLaunchUrl('inst-1', 'http://127.0.0.1:8188')).toBe(
      'http://127.0.0.1:8188/?template=image_rmbg_birefnet&source=default&open_source=launcher_search&search_id=search-123&search_session_id=sess-456'
    )
  })
})

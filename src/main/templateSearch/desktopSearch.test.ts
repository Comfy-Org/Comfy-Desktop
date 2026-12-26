import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => path.join(os.tmpdir(), 'd1-desktop-search-test'),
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
import type {
  AppCard,
  CatalogWorkflow,
  TemplateSearchAvailability
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { Unreachable, createBundleStore } from './bundles'
import { createDesktopSearch, effectiveComfyUIVersion } from './desktopSearch'
import { runLexicalFallbackSearch } from './lexicalFallback'
import { createSearchService } from './service'
import type { SearchHostEnvironment } from './hostEnvironment'
import type { SidecarReady } from './sidecar'
import {
  parseSearchReply,
  resolveBundleRevision,
  searchRequest,
  type CatalogResolutionContext
} from './searchApi'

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
    hardware: { residentGb: 8, provenance: 'measured' },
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
    hardware: { residentGb: 8, provenance: 'measured' },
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
      hardware: { residentGb: 16, vramBound: true, provenance: 'measured' }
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
      bundleVersion: '0.1.0',
      body: {
        protocol: 2,
        answer: 'templates',
        matched_region: 'image_remove_background',
        data: { version: '0.1.0', catalog: '3b201711f123b9f1' },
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
      hardware: { residentGb: 24, provenance: 'estimated' }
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
      expect(controlResp.result.degradedReason).toBeNull()
      expect(controlResp.result.results[0]?.id).toBe('video_wan2_2_14b_i2v')
    }
  })

  it('enforces strict short model-name lookup, catalog downloadBytes before local scan, and badge-free handoff_to_agent fallback cards', () => {
    const wanWf = makeWorkflow({
      id: '11111111-1111-4111-8111-111111111111',
      templateName: 'video_wan2_2_14B_t2v',
      title: 'Wan 2.2 14B Text to Video',
      downloadBytes: 28_000_000_000
    })
    const fluxWf = makeWorkflow({
      id: '22222222-2222-4222-8222-222222222222',
      templateName: 'image_flux2',
      title: 'FLUX.2 Dev Text to Image',
      downloadBytes: 12_000_000_000
    })
    const upscaleWf = makeWorkflow({
      id: '33333333-3333-4333-8333-333333333333',
      templateName: 'utility_video_upscale',
      title: 'Video Upscale: Wan 2.2 Creative',
      canOpenLocal: false,
      canOpenCloud: true,
      downloadBytes: 14_000_000_000
    })

    const ctx: CatalogResolutionContext = {
      workflowsByUid: new Map([
        [wanWf.id, wanWf],
        [fluxWf.id, fluxWf],
        [upscaleWf.id, upscaleWf]
      ]),
      workflowsByTemplateName: new Map([
        [wanWf.templateName!, wanWf],
        [fluxWf.templateName!, fluxWf],
        [upscaleWf.templateName!, upscaleWf]
      ]),
      appsById: new Map(),
      appsByUid: new Map(),
      buildTemplates: null,
      hostEnv: SIGNED_OUT_8GB_ENV,
      cccSnapshotId: 'snap-1'
    }

    const weather = parseSearchReply(
      {
        answer: 'templates',
        results: [
          {
            id: 'image_flux2',
            resource_uid: fluxWf.id,
            template_name: 'image_flux2',
            fit: 0.4032,
            why: ['best_match']
          }
        ]
      },
      ctx,
      { query: "what's the weather" }
    )
    expect(weather?.lookup).toBe(false)
    expect(weather?.results[0]?.downloadBytes).toBe(12_000_000_000)
    expect(weather?.results[0]?.downloadSizeEstimated).toBe(true)
    expect(weather?.results[0]?.needsDownload).toBe(false)

    const upscale = parseSearchReply(
      {
        answer: 'templates',
        results: [
          {
            id: 'utility_video_upscale',
            resource_uid: upscaleWf.id,
            template_name: 'utility_video_upscale',
            fit: 0.5841,
            why: ['best_match']
          }
        ]
      },
      ctx,
      { query: 'upscale a video to 4k' }
    )
    expect(upscale?.lookup).toBe(false)

    const longProseModel = parseSearchReply(
      {
        answer: 'templates',
        results: [
          {
            id: 'image_flux2',
            resource_uid: fluxWf.id,
            template_name: 'image_flux2',
            fit: 0.89,
            why: ['named_model', 'best_match']
          }
        ]
      },
      ctx,
      { query: 'i want to generate a picture using flux 2 dev model on my mac' }
    )
    expect(longProseModel?.lookup).toBe(false)

    const shortModel = parseSearchReply(
      {
        answer: 'templates',
        results: [
          {
            id: 'video_wan2_2_14B_t2v',
            resource_uid: wanWf.id,
            template_name: 'video_wan2_2_14B_t2v',
            fit: 3.126,
            why: ['named_model', 'best_match']
          }
        ]
      },
      ctx,
      { query: 'wan 2.2 14b' }
    )
    expect(shortModel?.lookup).toBe(true)
    expect(shortModel?.results[0]?.best).toBe(false)
    expect(shortModel?.results[0]?.fit).toBe(1)
    expect(shortModel?.results[0]?.rawFit).toBe(3.126)
    expect(shortModel?.results[0]?.namedMatch).toBe(true)

    const mixedModelAndScrap = parseSearchReply(
      {
        answer: 'templates',
        results: [
          {
            id: 'video_wan2_2_14B_t2v',
            resource_uid: wanWf.id,
            template_name: 'video_wan2_2_14B_t2v',
            fit: 3.004,
            why: ['named_model', 'best_match']
          },
          {
            id: 'image_flux2',
            resource_uid: fluxWf.id,
            template_name: 'image_flux2',
            fit: 0.52,
            why: []
          }
        ]
      },
      ctx,
      { query: 'wan 2.2' }
    )
    expect(mixedModelAndScrap?.results[0]?.namedMatch).toBe(true)
    expect(mixedModelAndScrap?.results[0]?.rawFit).toBe(3.004)
    expect(mixedModelAndScrap?.results[1]?.namedMatch).toBe(false)
    expect(mixedModelAndScrap?.results[1]?.rawFit).toBe(0.52)

    const agentRefusal = parseSearchReply(
      {
        answer: 'agent',
        offer_agent: true,
        results: [],
        fallback_templates: [
          {
            id: 'image_flux2',
            resource_uid: fluxWf.id,
            template_name: 'image_flux2',
            fit: 0.5333,
            why: ['best_match']
          }
        ]
      },
      ctx,
      { query: 'write a python script to sort a list' }
    )
    expect(agentRefusal?.answer).toBe('agent')
    expect(agentRefusal?.handoffToAgent).toBe(true)
    expect(agentRefusal?.alsoTry).toHaveLength(1)
    expect(agentRefusal?.alsoTry[0]?.best).toBe(false)
    expect(agentRefusal?.alsoTry[0]?.fit).toBeNull()

    const scannedZeroMissingCtx: CatalogResolutionContext = {
      ...ctx,
      buildTemplates: {
        missingModelsByTemplate: new Map([['image_flux2', 0]]),
        labels: new Map()
      }
    }
    const alreadyOnDisk = parseSearchReply(
      {
        answer: 'templates',
        results: [
          {
            id: 'image_flux2',
            resource_uid: fluxWf.id,
            template_name: 'image_flux2',
            fit: 0.91,
            why: ['best_match']
          }
        ]
      },
      scannedZeroMissingCtx,
      { query: 'generate a portrait photo' }
    )
    expect(alreadyOnDisk?.results[0]?.needsDownload).toBe(false)
    expect(alreadyOnDisk?.results[0]?.downloadBytes).toBeNull()
  })

  it('propagates minComfyUIVersion on both semantic and lexical workflow hits', async () => {
    const versionGatedWf = makeWorkflow({
      id: 'wf-moss-044',
      templateName: 'image_moss_t2i',
      title: 'MOSS-Image: Text to Image',
      minComfyUIVersion: '0.44.0',
      downloadBytes: 12_100_000_000
    })
    const ctx: CatalogResolutionContext = {
      workflowsByUid: new Map([[versionGatedWf.id, versionGatedWf]]),
      workflowsByTemplateName: new Map([['image_moss_t2i', versionGatedWf]]),
      appsById: new Map(),
      appsByUid: new Map(),
      cccSnapshotId: 'snap-vgate',
      hostEnv: SIGNED_OUT_8GB_ENV
    }

    const semantic = parseSearchReply(
      {
        answer: 'templates',
        results: [
          {
            id: 'image_moss_t2i',
            resource_uid: versionGatedWf.id,
            template_name: 'image_moss_t2i',
            fit: 0.92,
            why: ['best_match']
          }
        ]
      },
      ctx,
      { query: 'image of moss' }
    )
    const semHit = semantic?.results[0]
    expect(semHit && isWorkflowSearchHit(semHit) ? semHit.minComfyUIVersion : null).toBe('0.44.0')

    const search = createDesktopSearch({
      process: {
        search: async () => ({
          kind: 'unavailable',
          availability: { kind: 'unavailable', reason: 'offline' }
        }),
        availability: async () => ({ kind: 'unavailable', reason: 'offline' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows: [versionGatedWf], snapshotId: 'snap-vgate' }),
        loadApps: async () => [],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })
    const lexical = await search.search('moss text to image', { filterMode: 'all' })
    expect(lexical.kind).toBe('result')
    if (lexical.kind === 'result') {
      const lexHit = lexical.result.results[0]
      expect(lexHit && isWorkflowSearchHit(lexHit) ? lexHit.minComfyUIVersion : null).toBe('0.44.0')
    }
  })

  it('forwards ready_ids and hardware.comfyui_version and maps Wave C wire fields into workflow hits', () => {
    const fluxWf = makeWorkflow({
      id: 'wf-flux-local',
      templateName: 'image_flux2_fp8',
      title: 'FLUX.2 Dev FP8',
      minComfyUIVersion: null,
      license: 'open-source'
    })
    const partnerWf = makeWorkflow({
      id: 'wf-partner-api',
      templateName: 'api_kling_t2v',
      title: 'Kling Video',
      license: 'partner'
    })

    const req = searchRequest({
      query: 'cinematic portrait',
      hostEnv: SIGNED_OUT_8GB_ENV,
      comfyuiVersion: '0.3.20',
      buildTemplates: {
        missingModelsByTemplate: new Map([
          ['image_flux2_fp8', 0],
          ['image_moss_t2i', 2]
        ]),
        labels: new Map()
      }
    }) as Record<string, unknown>

    expect(req.ready_ids).toEqual(['image_flux2_fp8'])
    expect(req.surface).toBe('local_templates')
    expect(req).not.toHaveProperty('partner_enabled')
    expect(req).not.toHaveProperty('templates')
    expect(req).not.toHaveProperty('models')
    expect(req.hardware).toMatchObject({
      backend: 'cuda',
      vram_gb: 8,
      comfyui_version: '0.3.20'
    })

    const ctx: CatalogResolutionContext = {
      workflowsByUid: new Map([
        [fluxWf.id, fluxWf],
        [partnerWf.id, partnerWf]
      ]),
      workflowsByTemplateName: new Map([
        ['image_flux2_fp8', fluxWf],
        ['api_kling_t2v', partnerWf]
      ]),
      appsById: new Map(),
      appsByUid: new Map(),
      cccSnapshotId: 'snap-wave-c',
      hostEnv: SIGNED_OUT_8GB_ENV
    }

    const parsed = parseSearchReply(
      {
        answer: 'templates',
        results: [
          {
            id: 'image_flux2_fp8',
            resource_uid: fluxWf.id,
            template_name: 'image_flux2_fp8',
            fit: 0.94,
            why: ['best_match'],
            works_offline: true,
            requires_update: true,
            min_comfyui_version: '0.44.0',
            auto_swapped_for_vram: true,
            prompt_target: {
              node_id: 6,
              node_type: 'CLIPTextEncode',
              widget_name: 'text',
              widget_index: 0,
              subgraph_target: {
                node_id: 12,
                widget_name: 'prompt',
                widget_index: 1
              }
            }
          },
          {
            id: 'api_kling_t2v',
            resource_uid: partnerWf.id,
            template_name: 'api_kling_t2v',
            fit: 0.88,
            open_source: false,
            works_offline: true,
            requires_update: true
          }
        ]
      },
      ctx,
      { query: 'cinematic portrait' }
    )

    const localHit = parsed?.results[0]
    expect(localHit && isWorkflowSearchHit(localHit)).toBe(true)
    if (localHit && isWorkflowSearchHit(localHit)) {
      expect(localHit.worksOffline).toBeUndefined()
      expect(localHit.requiresUpdate).toBe(true)
      expect(localHit.minComfyUIVersion).toBe('0.44.0')
      expect(localHit.autoSwappedForVram).toBe(true)
      expect(localHit.promptTarget).toEqual({
        nodeId: 6,
        nodeType: 'CLIPTextEncode',
        widgetName: 'text',
        widgetIndex: 0,
        subgraphTarget: {
          nodeId: 12,
          widgetName: 'prompt',
          widgetIndex: 1
        }
      })
    }

    const partnerHit = parsed?.results[1]
    expect(partnerHit && isWorkflowSearchHit(partnerHit)).toBe(true)
    if (partnerHit && isWorkflowSearchHit(partnerHit)) {
      expect(partnerHit.worksOffline).toBeUndefined()
      expect(partnerHit.requiresUpdate).toBeUndefined()
    }
  })

  it('enforces 3-state TemplateSearchMode across off kill-switch, lexical B arm, and semantic sidecar', async () => {
    const sidecarSearch = vi.fn(async () => ({
      kind: 'unavailable' as const,
      availability: { kind: 'unavailable' as const, reason: 'offline' as const }
    }))
    let mode: 'off' | 'lexical' | 'semantic' = 'off'
    const wf = makeWorkflow({
      id: 'wf-mode-test',
      templateName: 'image_z_image_turbo',
      title: 'Z-Image Turbo'
    })

    const search = createDesktopSearch({
      process: {
        search: sidecarSearch,
        availability: async () => ({ kind: 'off' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => mode === 'semantic',
      getSearchMode: async () => mode,
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows: [wf], snapshotId: 'snap-mode' }),
        loadApps: async () => [],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const offRes = await search.search('z image', { filterMode: 'all' })
    expect(offRes).toEqual({ kind: 'unavailable', availability: { kind: 'off' } })
    expect(sidecarSearch).not.toHaveBeenCalled()

    mode = 'lexical'
    const lexRes = await search.search('z image', { filterMode: 'all' })
    expect(lexRes.kind).toBe('result')
    if (lexRes.kind === 'result') {
      expect(lexRes.result.searchArm).toBe('control')
      expect(lexRes.result.searchEngine).toBe('legacy_client')
      expect(lexRes.result.degradedReason).toBeNull()
      expect(lexRes.result.availability).toEqual({ kind: 'off' })
    }
    expect(sidecarSearch).not.toHaveBeenCalled()

    mode = 'semantic'
    const semRes = await search.search('z image', { filterMode: 'all' })
    expect(sidecarSearch).toHaveBeenCalledOnce()
    expect(semRes.kind).toBe('result')
    if (semRes.kind === 'result') {
      expect(semRes.result.searchArm).toBe('treatment')
      expect(semRes.result.searchEngine).toBe('lexical_fallback')
    }
  })

  it('treats .app / isAppModeTemplate workflow hits as apps under filterMode in both semantic and lexical search', async () => {
    const appWf = makeWorkflow({
      id: 'wf-relight-app',
      templateName: 'templates_rob_portrait_light_migration.app',
      title: 'Portrait Relight',
      description: 'Relight portraits with custom light direction.',
      isApp: true
    })
    const plainWf = makeWorkflow({
      id: 'wf-relight-graph',
      templateName: 'image_relight_graph',
      title: 'Portrait Relight Graph',
      description: 'Relight portraits with a standard workflow.',
      isApp: false
    })
    const ctx: CatalogResolutionContext = {
      workflowsByUid: new Map([
        [appWf.id, appWf],
        [plainWf.id, plainWf]
      ]),
      workflowsByTemplateName: new Map([
        [appWf.templateName!, appWf],
        [plainWf.templateName!, plainWf]
      ]),
      appsById: new Map(),
      appsByUid: new Map(),
      cccSnapshotId: 'snap-app-filter',
      hostEnv: SIGNED_OUT_8GB_ENV
    }
    const rawReply = {
      answer: 'templates',
      results: [
        {
          id: appWf.templateName!,
          resource_uid: appWf.id,
          template_name: appWf.templateName!,
          launch_kind: 'app_workflow',
          fit: 0.95
        },
        {
          id: plainWf.templateName!,
          resource_uid: plainWf.id,
          template_name: plainWf.templateName!,
          fit: 0.9
        }
      ]
    }

    const semApps = parseSearchReply(rawReply, ctx, {
      query: 'relight portrait',
      filterMode: 'apps'
    })
    expect(semApps?.results.map((r) => r.id)).toEqual([appWf.templateName])

    const semWorkflows = parseSearchReply(rawReply, ctx, {
      query: 'relight portrait',
      filterMode: 'workflows'
    })
    expect(semWorkflows?.results.map((r) => r.id)).toEqual([plainWf.templateName])

    const search = createDesktopSearch({
      process: {
        search: async () => ({
          kind: 'unavailable',
          availability: { kind: 'unavailable', reason: 'offline' }
        }),
        availability: async () => ({ kind: 'unavailable', reason: 'offline' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => false,
      getSearchMode: async () => 'lexical',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows: [appWf, plainWf], snapshotId: 'snap-app-filter' }),
        loadApps: async () => [],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const lexApps = await search.search('relight portrait', { filterMode: 'apps' })
    expect(lexApps.kind).toBe('result')
    if (lexApps.kind === 'result') {
      expect(lexApps.result.results.map((r) => r.id)).toEqual([appWf.templateName])
    }

    const lexWorkflows = await search.search('relight portrait', { filterMode: 'workflows' })
    expect(lexWorkflows.kind).toBe('result')
    if (lexWorkflows.kind === 'result') {
      expect(lexWorkflows.result.results.map((r) => r.id)).toEqual([plainWf.templateName])
    }
  })

  it('resolves comfyuiVersion strictly from the selected runnable installed build or first runnable fallback, ignoring installing/updating builds (I2)', () => {
    const base = {
      name: 'Local',
      createdAt: '2026-01-01T00:00:00.000Z',
      installPath: '/builds/local',
      sourceId: 'standalone'
    }

    expect(effectiveComfyUIVersion([])).toBeNull()
    expect(
      effectiveComfyUIVersion([
        {
          ...base,
          id: 'only-installing',
          status: 'installing',
          version: 'v0.49.1'
        }
      ])
    ).toBeNull()

    expect(
      effectiveComfyUIVersion([
        {
          ...base,
          id: 'old-installed',
          status: 'installed',
          comfyVersion: { commit: 'aaaa111', baseTag: 'v0.42.1' }
        },
        {
          ...base,
          id: 'new-installing',
          status: 'installing',
          version: 'v0.49.1'
        }
      ])
    ).toBe('0.42.1')

    expect(
      effectiveComfyUIVersion(
        [
          {
            ...base,
            id: 'build-a',
            status: 'installed',
            comfyVersion: { commit: 'aaaa111', baseTag: 'v0.42.1' }
          },
          {
            ...base,
            id: 'build-b',
            status: 'installed',
            comfyVersion: { commit: 'bbbb222', baseTag: 'v0.49.1' }
          }
        ],
        'build-a'
      )
    ).toBe('0.42.1')

    expect(
      effectiveComfyUIVersion(
        [
          {
            ...base,
            id: 'build-a',
            status: 'installed',
            comfyVersion: { commit: 'aaaa111', baseTag: 'v0.42.1' }
          },
          {
            ...base,
            id: 'build-b',
            status: 'installed',
            comfyVersion: { commit: 'bbbb222', baseTag: 'v0.49.1' }
          }
        ],
        'build-b'
      )
    ).toBe('0.49.1')

    expect(
      effectiveComfyUIVersion(
        [
          {
            ...base,
            id: 'unversioned-updating',
            status: 'updating',
            version: 'v0.50.0'
          },
          {
            ...base,
            id: 'runnable-fallback',
            status: 'installed',
            comfyVersion: { commit: 'aaaa111', baseTag: 'v0.42.1' }
          }
        ],
        'unversioned-updating'
      )
    ).toBe('0.42.1')
  })

  it('suppresses worksOffline when requiresUpdate, requiresHfAuth, or incompatible hardware applies', () => {
    const readyWf = makeWorkflow({
      id: 'wf-ready',
      templateName: 'ready_local',
      title: 'Ready Local'
    })
    const hfWf = makeWorkflow({
      id: 'wf-hf',
      templateName: 'hf_gated',
      title: 'HF Gated',
      requiresHfAuth: true
    })
    const heavyWf = makeWorkflow({
      id: 'wf-heavy',
      templateName: 'heavy_vram',
      title: 'Heavy VRAM',
      hardware: {
        residentGb: 24,
        vramBound: true,
        provenance: 'measured'
      }
    })
    const ctx: CatalogResolutionContext = {
      workflowsByUid: new Map([
        [readyWf.id, readyWf],
        [hfWf.id, hfWf],
        [heavyWf.id, heavyWf]
      ]),
      workflowsByTemplateName: new Map([
        [readyWf.templateName!, readyWf],
        [hfWf.templateName!, hfWf],
        [heavyWf.templateName!, heavyWf]
      ]),
      appsById: new Map(),
      appsByUid: new Map(),
      buildTemplates: {
        labels: new Map(),
        missingModelsByTemplate: new Map([
          ['ready_local', 0],
          ['hf_gated', 0],
          ['heavy_vram', 0]
        ])
      },
      cccSnapshotId: 'snap-offline-guard',
      hostEnv: SIGNED_OUT_8GB_ENV
    }

    const parsed = parseSearchReply(
      {
        answer: 'templates',
        results: [
          { id: 'ready_local', resource_uid: 'wf-ready', fit: 0.95, works_offline: true },
          { id: 'hf_gated', resource_uid: 'wf-hf', fit: 0.92, works_offline: true },
          { id: 'heavy_vram', resource_uid: 'wf-heavy', fit: 0.9, works_offline: true }
        ]
      },
      ctx,
      { query: 'generate image' }
    )

    const hits = parsed?.results.filter(isWorkflowSearchHit) ?? []
    expect(hits.find((h) => h.id === 'ready_local')?.worksOffline).toBe(true)
    expect(hits.find((h) => h.id === 'hf_gated')?.worksOffline).toBeUndefined()
    expect(hits.find((h) => h.id === 'heavy_vram')?.worksOffline).toBeUndefined()
  })

  it('recovers via lexical fallback when sidecar template hits are completely unresolved in catalog, while keeping nothing_fits for filtered hits', async () => {
    const fluxWf = makeWorkflow({
      id: 'wf-flux',
      templateName: 'flux_local',
      title: 'Flux Portrait Generator',
      description: 'Generate portraits with Flux.'
    })
    const partnerWf = makeWorkflow({
      id: 'wf-partner',
      templateName: 'partner_kling',
      title: 'Kling Video',
      license: 'partner'
    })
    const ctx: CatalogResolutionContext = {
      workflowsByUid: new Map([
        [fluxWf.id, fluxWf],
        [partnerWf.id, partnerWf]
      ]),
      workflowsByTemplateName: new Map([
        [fluxWf.templateName!, fluxWf],
        [partnerWf.templateName!, partnerWf]
      ]),
      appsById: new Map(),
      appsByUid: new Map(),
      cccSnapshotId: 'snap-mismatch',
      hostEnv: SIGNED_OUT_8GB_ENV
    }

    expect(
      parseSearchReply(
        {
          answer: 'templates',
          results: [{ id: 'unknown_stale_template', resource_uid: 'wf-unknown', fit: 0.91 }]
        },
        ctx,
        { query: 'flux portrait' }
      )
    ).toBeNull()

    const filteredOut = parseSearchReply(
      {
        answer: 'templates',
        results: [
          { id: 'partner_kling', resource_uid: 'wf-partner', fit: 0.91, open_source: false }
        ]
      },
      ctx,
      { query: 'kling video', partnersShown: false }
    )
    expect(filteredOut?.answer).toBe('nothing_fits')

    const search = createDesktopSearch({
      process: {
        search: async () => ({
          kind: 'answer',
          body: {
            answer: 'templates',
            results: [{ id: 'unknown_stale_template', resource_uid: 'wf-unknown', fit: 0.91 }]
          },
          bundleVersion: 'v1',
          snapshotId: 'snap-sidecar-stale',
          partnerSwitch: true,
          roundTripMs: 8,
          coldStart: false
        }),
        availability: async () => ({
          kind: 'ready',
          snapshotId: 'snap-sidecar-stale',
          modelVersion: 'v1'
        })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      getSearchMode: async () => 'semantic',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows: [fluxWf], snapshotId: 'snap-local-fresh' }),
        loadApps: async () => [],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const res = await search.search('flux portrait')
    expect(res.kind).toBe('result')
    if (res.kind === 'result') {
      expect(res.result.answer).toBe('templates')
      expect(res.result.searchEngine).toBe('lexical_fallback')
      expect(res.result.degradedReason).toBe('failed')
      expect(res.result.results.map((r) => r.id)).toContain('flux_local')
    }
  })

  it('aligns lexical search requiresUpdate and worksOffline with installed comfyuiVersion', () => {
    const newerWf = makeWorkflow({
      id: 'wf-newer',
      templateName: 'flux_newer',
      title: 'Flux Newer Engine',
      description: 'Generate portraits with newer ComfyUI.',
      minComfyUIVersion: '0.49.0'
    })
    const compatWf = makeWorkflow({
      id: 'wf-compat',
      templateName: 'flux_compat',
      title: 'Flux Compatible Engine',
      description: 'Generate portraits with compatible ComfyUI.',
      minComfyUIVersion: '0.40.0'
    })

    const result = runLexicalFallbackSearch({
      query: 'flux engine',
      workflows: [newerWf, compatWf],
      apps: [],
      hostEnv: SIGNED_OUT_8GB_ENV,
      buildTemplates: {
        labels: new Map(),
        missingModelsByTemplate: new Map([
          ['flux_newer', 0],
          ['flux_compat', 0]
        ])
      },
      comfyuiVersion: '0.45.0',
      cccSnapshotId: 'snap-lex-ver',
      filterMode: 'all',
      surface: 'desktop_home',
      partnersShown: true,
      searchArm: 'control',
      searchEngine: 'legacy_client',
      degradedReason: 'flag_off',
      availability: { kind: 'off' }
    })

    const hits = result.results.filter(isWorkflowSearchHit)
    const newerHit = hits.find((h) => h.id === 'flux_newer')
    const compatHit = hits.find((h) => h.id === 'flux_compat')
    expect(newerHit?.requiresUpdate).toBe(true)
    expect(newerHit?.worksOffline).toBeUndefined()
    expect(compatHit?.requiresUpdate).toBeUndefined()
    expect(compatHit?.worksOffline).toBe(true)
  })

  it('invokes sidecar browse_default only in semantic mode and returns unavailable with zero sidecar spawns in lexical/off modes', async () => {
    const starterWf = makeWorkflow({
      id: 'wf-starter-t2i',
      templateName: 'image_z_image_turbo',
      title: 'Z-Image Turbo',
      description: 'Fast local text-to-image.'
    })
    let mode: 'off' | 'lexical' | 'semantic' = 'off'
    let capturedWire: Record<string, unknown> | null = null
    const sidecarSearch = vi.fn(
      async (
        buildReq: (ready: {
          port: number
          token: string
          catalogSnapshotId: string | null
          bundleVersion: string | null
          partner: boolean
        }) => unknown
      ) => {
        capturedWire = buildReq({
          port: 0,
          token: '',
          catalogSnapshotId: 'snap-starter',
          bundleVersion: 'ste-w3-v2',
          partner: true
        }) as Record<string, unknown>
        return {
          kind: 'answer' as const,
          body: {
            answer: 'templates',
            matched_region: 'default_starter_slate',
            results: [
              {
                id: 'image_z_image_turbo',
                resource_uid: starterWf.id,
                template_name: starterWf.templateName,
                fit: 1.0,
                works_offline: true
              }
            ]
          },
          bundleVersion: 'ste-w3-v2',
          snapshotId: 'snap-starter',
          partnerSwitch: true,
          roundTripMs: 2,
          coldStart: false
        }
      }
    )

    const search = createDesktopSearch({
      process: {
        search: sidecarSearch,
        availability: async () => ({
          kind: 'ready',
          snapshotId: 'snap-starter',
          modelVersion: 'ste-w3-v2'
        })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => mode === 'semantic',
      getSearchMode: async () => mode,
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows: [starterWf], snapshotId: 'snap-starter' }),
        loadApps: async () => [],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const offRes = await search.search('', { browseDefault: true })
    expect(offRes).toEqual({ kind: 'unavailable', availability: { kind: 'off' } })
    expect(sidecarSearch).not.toHaveBeenCalled()

    mode = 'lexical'
    const lexRes = await search.search('', { browseDefault: true })
    expect(lexRes).toEqual({ kind: 'unavailable', availability: { kind: 'off' } })
    expect(sidecarSearch).not.toHaveBeenCalled()

    mode = 'semantic'
    const semRes = await search.search('', {
      browseDefault: true,
      filterMode: 'all',
      surface: 'desktop_home'
    })
    expect(sidecarSearch).toHaveBeenCalledOnce()
    expect(capturedWire).toMatchObject({
      query: '',
      browse_default: true,
      surface: 'local_templates',
      filter_mode: 'all'
    })
    expect(capturedWire).not.toHaveProperty('partner_enabled')
    expect(semRes.kind).toBe('result')
    if (semRes.kind === 'result') {
      expect(semRes.result.matchedRegion).toBe('default_starter_slate')
      expect(semRes.result.results).toHaveLength(1)
      const hit = semRes.result.results[0]
      expect(hit && isWorkflowSearchHit(hit)).toBe(true)
      if (hit && isWorkflowSearchHit(hit)) {
        expect(hit.id).toBe('image_z_image_turbo')
        expect(hit.worksOffline).toBe(true)
      }
    }
  })

  it('rejects alphanumeric gibberish like qwertyuiop999 in lexical search even when workflow UUIDs contain 999, and marks templateKind app consistently', () => {
    const marigoldWf = makeWorkflow({
      id: '3f1c-999-marigold-uuid',
      templateName: 'marigold_v2_depth',
      title: 'Marigold V2',
      description: 'Depth estimation workflow with 9999 samples.'
    })
    const fluxWf = makeWorkflow({
      id: 'wf-flux-dev',
      templateName: 'image_flux2_dev',
      title: 'Flux 2 Dev',
      description: 'Generate high-resolution images with Flux.'
    })
    const appWf = makeWorkflow({
      id: 'wf-app-kind',
      templateName: 'portrait_relight_studio',
      title: 'Portrait Relight Studio',
      description: 'Relight portraits interactively.',
      templateKind: 'app'
    })

    const gibberish = runLexicalFallbackSearch({
      query: 'qwertyuiop999',
      workflows: [marigoldWf, fluxWf, appWf],
      apps: [],
      hostEnv: SIGNED_OUT_8GB_ENV,
      cccSnapshotId: 'snap-gibberish',
      filterMode: 'all',
      surface: 'desktop_home',
      partnersShown: true,
      searchArm: 'control',
      searchEngine: 'legacy_client',
      degradedReason: 'flag_off',
      availability: { kind: 'off' }
    })
    expect(gibberish.answer).toBe('nothing_fits')
    expect(gibberish.results).toEqual([])
    expect(gibberish.alsoTry).toEqual([])

    const validFlux = runLexicalFallbackSearch({
      query: 'flux',
      workflows: [marigoldWf, fluxWf, appWf],
      apps: [],
      hostEnv: SIGNED_OUT_8GB_ENV,
      cccSnapshotId: 'snap-gibberish',
      filterMode: 'all',
      surface: 'desktop_home',
      partnersShown: true,
      searchArm: 'control',
      searchEngine: 'legacy_client',
      degradedReason: 'flag_off',
      availability: { kind: 'off' }
    })
    expect(validFlux.results.map((r) => r.id)).toEqual(['image_flux2_dev'])

    const appsOnly = runLexicalFallbackSearch({
      query: 'relight',
      workflows: [marigoldWf, fluxWf, appWf],
      apps: [],
      hostEnv: SIGNED_OUT_8GB_ENV,
      cccSnapshotId: 'snap-gibberish',
      filterMode: 'apps',
      surface: 'desktop_home',
      partnersShown: true,
      searchArm: 'control',
      searchEngine: 'legacy_client',
      degradedReason: 'flag_off',
      availability: { kind: 'off' }
    })
    expect(appsOnly.results).toHaveLength(1)
    const appHit = appsOnly.results[0]
    expect(appHit && isWorkflowSearchHit(appHit)).toBe(true)
    if (appHit && isWorkflowSearchHit(appHit)) {
      expect(appHit.isAppModeTemplate).toBe(true)
      expect(appHit.launchKind).toBe('app_workflow')
    }
  })

  it('trusts calibrated sidecar hardware and speedTier over stale catalog hardware, preserves F06 subgraph identity, and prefers bundleVersion (F11)', () => {
    const staleCatalogWf = makeWorkflow({
      id: 'wf-calibrated-1',
      templateName: 'image_z_image_turbo',
      title: 'Z-Image Turbo',
      hardware: { residentGb: 44, provenance: 'estimated' }
    })
    const badSubgraphWf = makeWorkflow({
      id: 'wf-bad-subgraph',
      templateName: 'image_bad_subgraph',
      title: 'Bad Subgraph Target'
    })
    const ctx: CatalogResolutionContext = {
      workflowsByUid: new Map([
        [staleCatalogWf.id, staleCatalogWf],
        [badSubgraphWf.id, badSubgraphWf]
      ]),
      workflowsByTemplateName: new Map([
        ['image_z_image_turbo', staleCatalogWf],
        ['image_bad_subgraph', badSubgraphWf]
      ]),
      appsById: new Map(),
      appsByUid: new Map(),
      cccSnapshotId: '24b0bcfd1f25fc6c',
      hostEnv: SIGNED_OUT_8GB_ENV
    }

    const parsed = parseSearchReply(
      {
        answer: 'templates',
        data: { version: '0.1.0', catalog: '24b0bcfd1f25fc6c' },
        results: [
          {
            id: 'image_z_image_turbo',
            resource_uid: staleCatalogWf.id,
            template_name: 'image_z_image_turbo',
            open_source: true,
            fit: 0.96,
            why: ['best_match'],
            hardware_provenance: 'measured',
            hardware_badge: 'ok',
            resident_gb: 12,
            vram_bound: false,
            speed_tier: 'fast',
            prompt_target: {
              node_id: 6,
              node_type: 'SubgraphWrapper',
              widget_name: 'text',
              widget_index: 0,
              subgraph_target: {
                subgraph_id: 'sub-uuid-99',
                node_id: 12,
                node_type: 'CLIPTextEncode',
                widget_name: 'prompt',
                widget_index: 1
              }
            }
          },
          {
            id: 'image_bad_subgraph',
            resource_uid: badSubgraphWf.id,
            template_name: 'image_bad_subgraph',
            open_source: true,
            fit: 0.72,
            prompt_target: {
              node_id: 6,
              node_type: 'SubgraphWrapper',
              widget_name: 'text',
              widget_index: 0,
              subgraph_target: {
                subgraph_id: '   ',
                node_id: 12,
                widget_name: 'prompt',
                widget_index: 1
              }
            }
          }
        ]
      },
      ctx,
      {
        query: 'z image',
        bundleVersion: 'ste-w3-v3-24b0bcfd1f25fc6c-90ab12cd'
      }
    )

    expect(parsed?.dataVersion).toBe('ste-w3-v3-24b0bcfd1f25fc6c-90ab12cd')
    expect(parsed?.searchBankRevision).toBe('ste-w3-v3-24b0bcfd1f25fc6c-90ab12cd')
    const first = parsed?.results[0]
    expect(first && isWorkflowSearchHit(first)).toBe(true)
    if (first && isWorkflowSearchHit(first)) {
      expect(first.hardwareBadge).toBe('ok')
      expect(first.hardwareProvenance).toBe('measured')
      expect(first.residentGb).toBe(12)
      expect(first.vramBound).toBe(false)
      expect(first.speedTier).toBe('fast')
      expect(first.badges).not.toContain('below_min_vram')
      expect(first.promptTarget).toEqual({
        nodeId: 6,
        nodeType: 'SubgraphWrapper',
        widgetName: 'text',
        widgetIndex: 0,
        subgraphTarget: {
          subgraphId: 'sub-uuid-99',
          nodeId: 12,
          nodeType: 'CLIPTextEncode',
          widgetName: 'prompt',
          widgetIndex: 1
        }
      })
    }
    const second = parsed?.results[1]
    expect(second && isWorkflowSearchHit(second)).toBe(true)
    if (second && isWorkflowSearchHit(second)) {
      expect(second.promptTarget).toBeUndefined()
    }

    const legacyParsed = parseSearchReply(
      {
        answer: 'templates',
        data: { version: '0.1.0', catalog: '24b0bcfd1f25fc6c' },
        results: [
          {
            id: 'image_z_image_turbo',
            resource_uid: staleCatalogWf.id,
            template_name: 'image_z_image_turbo',
            open_source: true,
            fit: 0.9,
            hardware_provenance: 'measured',
            hardware_badge: 'ok',
            min_total_mem_gb: 18,
            min_vram_gb: 6,
            disk_gb: 2.5,
            speed_tier: 'fast'
          }
        ]
      },
      ctx,
      { query: 'z image' }
    )
    const legacyFirst = legacyParsed?.results[0]
    expect(legacyFirst && isWorkflowSearchHit(legacyFirst)).toBe(true)
    if (legacyFirst && isWorkflowSearchHit(legacyFirst)) {
      expect(legacyFirst.residentGb).toBeNull()
      expect(legacyFirst.speedTier).toBe('fast')
      expect(legacyFirst.downloadBytes).toBe(2_500_000_000)
    }
  })

  it('expands lexical jargon, enforces word-boundary matching, and sorts by Design D monotonic tiers (T0 <= T1 <= T2)', () => {
    const t2iFastWf = makeWorkflow({
      id: 'wf-t2i-fast',
      templateName: 'image_z_image_turbo',
      title: 'Z-Image Turbo Text to Image',
      description: 'Fast text-to-image workflow.',
      models: ['Z-Image'],
      aliases: [],
      hardware: { residentGb: 16, provenance: 'measured' }
    })
    const wantDescWf = makeWorkflow({
      id: 'wf-want-desc',
      templateName: 'image_resolution_tool',
      title: 'High Resolution Enhancer',
      description: 'Use whenever you want higher resolution outputs.',
      models: ['ESRGAN'],
      aliases: []
    })
    const wanFitWf = makeWorkflow({
      id: 'wf-wan-5b',
      templateName: 'video_wan2_2_5b_ti2v',
      title: 'Wan 2.2 5B Image to Video',
      description: 'Generate video with Wan 2.2 5B.',
      models: ['Wan 2.2 5B'],
      aliases: [],
      hardware: { residentGb: 24, provenance: 'measured' }
    })
    const wanHfWf = makeWorkflow({
      id: 'wf-wan-hf',
      templateName: 'video_wan_gated',
      title: 'Wan Gated Edition',
      description: 'Wan workflow requiring HF login.',
      models: ['Wan'],
      aliases: [],
      requiresHfAuth: true,
      hardware: { residentGb: 20, provenance: 'measured' }
    })
    const wanOomWf = makeWorkflow({
      id: 'wf-wan-oom',
      templateName: 'video_wan_ultra',
      title: 'Wan',
      description: 'Exact title Wan requiring 24 GB VRAM.',
      models: ['Wan'],
      aliases: ['wan'],
      hardware: { residentGb: 48, provenance: 'measured' }
    })

    const baseArgs = {
      workflows: [t2iFastWf, wantDescWf, wanFitWf, wanHfWf, wanOomWf],
      apps: [],
      hostEnv: SIGNED_OUT_8GB_ENV,
      cccSnapshotId: 'snap-lex-p1',
      filterMode: 'all' as const,
      surface: 'desktop_home' as const,
      partnersShown: true,
      searchArm: 'control' as const,
      searchEngine: 'legacy_client' as const,
      degradedReason: 'flag_off' as const,
      availability: { kind: 'off' as const }
    }

    const t2iRes = runLexicalFallbackSearch({ ...baseArgs, query: 't2i' })
    expect(t2iRes.results.map((r) => r.id)).toContain('image_z_image_turbo')

    const wan22Res = runLexicalFallbackSearch({ ...baseArgs, query: 'wan22' })
    expect(wan22Res.results.map((r) => r.id)).toContain('video_wan2_2_5b_ti2v')

    const solRes = runLexicalFallbackSearch({ ...baseArgs, query: 'sol' })
    expect(solRes.results).toEqual([])

    const wanRes = runLexicalFallbackSearch({ ...baseArgs, query: 'wan' })
    const wanIds = wanRes.results.map((r) => r.id)
    expect(wanIds).not.toContain('image_resolution_tool')
    expect(wanIds).toEqual(['video_wan2_2_5b_ti2v', 'video_wan_gated', 'video_wan_ultra'])
  })

  it('forwards v0 telemetry diagnostics, per-hit explainability, and real bundle revision over static 0.1.0', () => {
    const turboWf = makeWorkflow({
      id: 'wf-v0-turbo',
      templateName: 'image_z_image_turbo',
      title: 'Z-Image Turbo',
      downloadBytes: 6_500_000_000,
      minComfyUIVersion: '0.5.0',
      hardware: { residentGb: 12, provenance: 'measured' }
    })
    const fallbackWf = makeWorkflow({
      id: 'wf-v0-fallback',
      templateName: 'image_flux2',
      title: 'Flux 2',
      downloadBytes: 14_000_000_000,
      minComfyUIVersion: '0.9.0',
      hardware: { residentGb: 16, provenance: 'measured' }
    })
    const ctx: CatalogResolutionContext = {
      workflowsByUid: new Map([
        [turboWf.id, turboWf],
        [fallbackWf.id, fallbackWf]
      ]),
      workflowsByTemplateName: new Map([
        ['image_z_image_turbo', turboWf],
        ['image_flux2', fallbackWf]
      ]),
      appsById: new Map(),
      appsByUid: new Map(),
      cccSnapshotId: 'snap-v0-ctx',
      hostEnv: SIGNED_OUT_8GB_ENV
    }

    const parsed = parseSearchReply(
      {
        answer: 'templates',
        matched_region: 'image_t2i_general',
        runner_up_region: 'image_portrait',
        region_margin: 0.1425,
        routing_path: 'semantic',
        is_starter_slate: false,
        data: { version: '0.1.0', catalog: 'snap-v0-abc' },
        results: [
          {
            id: 'image_z_image_turbo',
            resource_uid: turboWf.id,
            template_name: 'image_z_image_turbo',
            open_source: true,
            fit: 0.94,
            why: ['best_match'],
            hardware_provenance: 'measured',
            hardware_badge: 'ok',
            resident_gb: 12,
            speed_tier: 'fast',
            rank_path: 'semantic',
            rank_tier: 'fits',
            sem_score: 0.8812,
            lex_score: 0.41,
            quality_score: 0.92,
            size_gb: 6.4,
            version_incompatible: false
          },
          {
            id: 'image_flux2',
            resource_uid: fallbackWf.id,
            template_name: 'image_flux2',
            open_source: true,
            fit: 0.78,
            why: [],
            hardware_provenance: 'measured',
            hardware_badge: 'ok',
            resident_gb: 16,
            speed_tier: 'normal'
          }
        ]
      },
      ctx,
      {
        query: 'fast portrait',
        bundleVersion: '0.1.0',
        comfyuiVersion: '0.6.0',
        partnersShown: true
      }
    )

    expect(parsed?.dataVersion).toBe('snap-v0-abc')
    expect(parsed?.searchBankRevision).toBe('snap-v0-abc')
    expect(parsed?.runnerUpRegion).toBe('image_portrait')
    expect(parsed?.regionMargin).toBe(0.1425)
    expect(parsed?.routingPath).toBe('semantic')
    expect(parsed?.isStarterSlate).toBe(false)
    expect(parsed?.os).toBe(process.platform)
    expect(parsed?.comfyuiVersion).toBe('0.6.0')
    expect(parsed?.vramBucket).toBe('8')
    expect(parsed?.ramBucket).toBe('32')
    expect(parsed?.backend).toBe('cuda')
    expect(parsed?.partnerEnabled).toBe(true)
    expect(parsed?.signedIn).toBe(false)

    const first = parsed?.results[0]
    expect(first?.rankPath).toBe('semantic')
    expect(first?.rankTier).toBe('fits')
    expect(first?.semScore).toBe(0.8812)
    expect(first?.lexScore).toBe(0.41)
    expect(first?.qualityScore).toBe(0.92)
    expect(first?.sizeGb).toBe(6.4)
    expect(first?.versionIncompatible).toBe(false)

    const second = parsed?.results[1]
    expect(second?.sizeGb).toBe(14)
    expect(second?.versionIncompatible).toBe(true)

    const lexRes = runLexicalFallbackSearch({
      query: 'flux',
      workflows: [turboWf, fallbackWf],
      apps: [],
      hostEnv: SIGNED_OUT_8GB_ENV,
      comfyuiVersion: '0.6.0',
      cccSnapshotId: 'snap-v0-abc',
      filterMode: 'all',
      surface: 'desktop_home',
      partnersShown: false,
      searchArm: 'control',
      searchEngine: 'legacy_client',
      degradedReason: 'flag_off',
      availability: { kind: 'off' }
    })
    expect(lexRes.routingPath).toBe('lexical')
    expect(lexRes.isStarterSlate).toBe(false)
    expect(lexRes.os).toBe(process.platform)
    expect(lexRes.comfyuiVersion).toBe('0.6.0')
    expect(lexRes.vramBucket).toBe('8')
    expect(lexRes.ramBucket).toBe('32')
    expect(lexRes.backend).toBe('cuda')
    expect(lexRes.partnerEnabled).toBe(false)
    expect(lexRes.signedIn).toBe(false)
    expect(lexRes.results[0]?.rankPath).toBe('brand')
    expect(lexRes.results[0]?.rankTier).toBe('offload')
    expect(lexRes.results[0]?.lexScore).toBeGreaterThan(0.7)
    expect(lexRes.results[0]?.sizeGb).toBe(14)
    expect(lexRes.results[0]?.versionIncompatible).toBe(true)

    expect(resolveBundleRevision(null, '2.0.0', null)).toBeNull()
    expect(resolveBundleRevision('2.0.0', null, null)).toBeNull()
    expect(resolveBundleRevision('2.0.0', '2.0.0', 'snap-f11')).toBe('snap-f11')
    expect(resolveBundleRevision(null, '0.1.0', null)).toBe('0.1.0')
    expect(resolveBundleRevision('0.1.0-snap-abcd1234', '2.0.0', 'snap-f11')).toBe(
      '0.1.0-snap-abcd1234'
    )
  })

  it('hides bad local HW fit workflows when badHwFitMode is hide, backfills with headroom, keeps partners/apps, and respects includeBadHwFit override', async () => {
    const slowWf = makeWorkflow({
      id: 'wf-hide-slow',
      templateName: 'video_wan2_2_14b_t2v',
      title: 'Wan 2.2 14B Video',
      models: ['Wan'],
      hardware: { residentGb: 44, provenance: 'measured' }
    })
    const oomWf = makeWorkflow({
      id: 'wf-hide-oom',
      templateName: 'image_oom_24g',
      title: 'Wan OOM 24G',
      models: ['Wan'],
      hardware: { residentGb: 24, vramBound: true, provenance: 'measured' }
    })
    const fitWf = makeWorkflow({
      id: 'wf-hide-fit',
      templateName: 'image_wan_fast',
      title: 'Wan Fast Portrait',
      models: ['Wan'],
      hardware: { residentGb: 8, provenance: 'measured' }
    })
    const partnerWf = makeWorkflow({
      id: 'wf-hide-partner',
      templateName: 'api_wan_cloud',
      title: 'Wan Cloud API',
      models: ['Wan'],
      license: 'partner'
    })
    const app = makeApp({
      id: 'wan-app',
      title: 'Wan Studio App',
      aliases: ['wan']
    })

    const capturedRequests: Record<string, unknown>[] = []
    const sidecarSearch = vi.fn(async (buildRequest: (ready: SidecarReady) => unknown) => {
      capturedRequests.push(
        buildRequest({
          partner: true,
          port: 1,
          token: 't',
          catalogSnapshotId: 'snap-hide',
          bundleVersion: '0.1.0-snap-hide-12345678'
        }) as Record<string, unknown>
      )
      return {
        kind: 'answer' as const,
        coldStart: false,
        roundTripMs: 12,
        partnerSwitch: true,
        snapshotId: 'snap-hide',
        bundleVersion: '0.1.0-snap-hide-12345678',
        body: {
          protocol: 2,
          answer: 'templates',
          data: { version: '0.1.0', catalog: 'snap-hide' },
          results: [
            {
              id: 'video_wan2_2_14b_t2v',
              resource_uid: slowWf.id,
              template_name: 'video_wan2_2_14b_t2v',
              open_source: true,
              fit: 0.96,
              hardware_provenance: 'measured',
              hardware_badge: 'below_min_ram',
              resident_gb: 44,
              speed_tier: 'slow'
            },
            {
              id: 'image_oom_24g',
              resource_uid: oomWf.id,
              template_name: 'image_oom_24g',
              open_source: true,
              fit: 0.93,
              hardware_provenance: 'measured',
              hardware_badge: 'below_min_vram',
              resident_gb: 24,
              vram_bound: true,
              speed_tier: 'slow'
            },
            {
              id: 'api_wan_cloud',
              resource_uid: partnerWf.id,
              template_name: 'api_wan_cloud',
              open_source: false,
              fit: 0.91,
              tags: ['partner'],
              badges: ['partner']
            },
            {
              id: 'app:wan-app',
              resource_uid: app.resourceUid,
              template_kind: 'hosted_app',
              launch_kind: 'hosted_app',
              open_source: true,
              fit: 0.9
            },
            {
              id: 'image_wan_fast',
              resource_uid: fitWf.id,
              template_name: 'image_wan_fast',
              open_source: true,
              fit: 0.88,
              hardware_provenance: 'measured',
              hardware_badge: 'ok',
              resident_gb: 8,
              speed_tier: 'fast'
            }
          ]
        }
      }
    })

    const desktopSearch = createDesktopSearch({
      process: {
        search: sidecarSearch,
        availability: async () => ({ kind: 'ready' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      getSearchMode: async () => 'semantic',
      getBadHwFitMode: async () => 'hide',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({
          workflows: [slowWf, oomWf, fitWf, partnerWf],
          snapshotId: 'snap-hide'
        }),
        loadApps: async () => [app],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const hiddenRes = await desktopSearch.search('wan')
    expect(capturedRequests[0]?.limit).toBe(48)
    expect(hiddenRes.kind).toBe('result')
    if (hiddenRes.kind === 'result') {
      expect(hiddenRes.result.hiddenBadHwCount).toBe(2)
      expect(hiddenRes.result.results.map((r) => r.id)).toEqual([
        'api_wan_cloud',
        'app:wan-app',
        'image_wan_fast'
      ])
    }

    const shownAnyway = await desktopSearch.search('wan', { includeBadHwFit: true })
    expect(capturedRequests[1]?.limit).toBe(48)
    expect(shownAnyway.kind).toBe('result')
    if (shownAnyway.kind === 'result') {
      expect(shownAnyway.result.hiddenBadHwCount).toBeUndefined()
      expect(shownAnyway.result.results.map((r) => r.id)).toEqual([
        'video_wan2_2_14b_t2v',
        'image_oom_24g',
        'api_wan_cloud',
        'app:wan-app',
        'image_wan_fast'
      ])
    }

    const lexHidden = runLexicalFallbackSearch({
      query: 'wan',
      workflows: [slowWf, oomWf, fitWf, partnerWf],
      apps: [app],
      hostEnv: SIGNED_OUT_8GB_ENV,
      cccSnapshotId: 'snap-hide',
      filterMode: 'all',
      surface: 'desktop_home',
      partnersShown: true,
      searchArm: 'treatment',
      searchEngine: 'lexical_fallback',
      degradedReason: 'offline',
      availability: { kind: 'lexical_fallback', reason: 'offline' },
      hideBadHwFit: true
    })
    expect(lexHidden.hiddenBadHwCount).toBe(2)
    expect(lexHidden.results.map((r) => r.id)).not.toContain('video_wan2_2_14b_t2v')
    expect(lexHidden.results.map((r) => r.id)).not.toContain('image_oom_24g')
    expect(lexHidden.results.map((r) => r.id)).toContain('image_wan_fast')
    expect(lexHidden.results.map((r) => r.id)).toContain('api_wan_cloud')
    expect(lexHidden.results.map((r) => r.id)).toContain('app:wan-app')
  })

  it('exempts open-source cloud-only workflows from bad-HW hiding and caps hiddenBadHwCount to revealable top-12 hits (P1-8, P2-3)', async () => {
    const cloudOnlySlowWf = makeWorkflow({
      id: 'wf-cloud-only-slow',
      templateName: 'video_cloud_only_14b',
      title: 'Wan Cloud-Only Open Source',
      models: ['Wan'],
      canOpenLocal: false,
      canOpenCloud: true,
      hardware: { residentGb: 44, provenance: 'measured' }
    })

    const workflows = [cloudOnlySlowWf]
    const wireResults: Record<string, unknown>[] = [
      {
        id: 'video_cloud_only_14b',
        resource_uid: cloudOnlySlowWf.id,
        template_name: 'video_cloud_only_14b',
        open_source: true,
        fit: 0.99,
        hardware_provenance: 'measured',
        hardware_badge: 'below_min_ram',
        resident_gb: 44,
        speed_tier: 'slow'
      }
    ]

    for (let i = 1; i <= 29; i++) {
      const isBadTop = i === 1 || i === 2
      const isBadMid = i >= 15 && i <= 17
      const isBadTail = i >= 26 && i <= 28
      const isBad = isBadTop || isBadMid || isBadTail
      const id = `wf-pool-${i}`
      const templateName = `wan_pool_${i}`
      workflows.push(
        makeWorkflow({
          id,
          templateName,
          title: `Wan Pool Template ${i}`,
          models: ['Wan'],
          hardware: { residentGb: isBad ? 44 : 8, provenance: 'measured' }
        })
      )
      wireResults.push({
        id: templateName,
        resource_uid: id,
        template_name: templateName,
        open_source: true,
        fit: Number((0.98 - i * 0.01).toFixed(3)),
        hardware_provenance: 'measured',
        hardware_badge: isBad ? 'below_min_ram' : 'ok',
        resident_gb: isBad ? 44 : 8,
        speed_tier: isBad ? 'slow' : 'fast'
      })
    }

    const desktopSearch = createDesktopSearch({
      process: {
        search: vi.fn(async () => ({
          kind: 'answer' as const,
          coldStart: false,
          roundTripMs: 10,
          partnerSwitch: true,
          snapshotId: 'snap-p2-3',
          bundleVersion: '0.1.0-snap-p2-3-12345678',
          body: {
            protocol: 2,
            answer: 'templates',
            data: { version: '0.1.0', catalog: 'snap-p2-3' },
            results: wireResults
          }
        })),
        availability: async () => ({ kind: 'ready' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      getSearchMode: async () => 'semantic',
      getBadHwFitMode: async () => 'hide',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows, snapshotId: 'snap-p2-3' }),
        loadApps: async () => [],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const hiddenRes = await desktopSearch.search('wan')
    expect(hiddenRes.kind).toBe('result')
    if (hiddenRes.kind === 'result') {
      expect(hiddenRes.result.hiddenBadHwCount).toBe(2)
      expect(hiddenRes.result.results).toHaveLength(22)
      expect(hiddenRes.result.results.map((r) => r.id)).toContain('video_cloud_only_14b')
      expect(hiddenRes.result.results.map((r) => r.id)).not.toContain('wan_pool_1')
      expect(hiddenRes.result.results.map((r) => r.id)).not.toContain('wan_pool_2')
      expect(hiddenRes.result.results.map((r) => r.id)).not.toContain('wan_pool_15')
      expect(hiddenRes.result.results.map((r) => r.id)).toContain('wan_pool_25')
    }

    const shownRes = await desktopSearch.search('wan', { includeBadHwFit: true })
    expect(shownRes.kind).toBe('result')
    if (shownRes.kind === 'result') {
      const top12 = shownRes.result.results.slice(0, 12)
      const revealedBad = top12.filter((r) => r.id === 'wan_pool_1' || r.id === 'wan_pool_2')
      expect(revealedBad).toHaveLength(2)
      expect(top12.map((r) => r.id)).not.toContain('wan_pool_15')
    }

    const lexWorkflows = [cloudOnlySlowWf]
    for (let i = 1; i <= 14; i++) {
      lexWorkflows.push(
        makeWorkflow({
          id: `wf-lex-${i}`,
          templateName: `wan_lex_${i}`,
          title: `Wan Lexical ${i}`,
          models: ['Wan'],
          uses: 10000 - i * 100,
          hardware: { residentGb: i >= 13 ? 44 : 8, provenance: 'measured' }
        })
      )
    }
    const lexHidden = runLexicalFallbackSearch({
      query: 'wan',
      workflows: lexWorkflows,
      apps: [],
      hostEnv: SIGNED_OUT_8GB_ENV,
      cccSnapshotId: 'snap-p2-3',
      filterMode: 'all',
      surface: 'desktop_home',
      partnersShown: true,
      searchArm: 'treatment',
      searchEngine: 'lexical_fallback',
      degradedReason: 'offline',
      availability: { kind: 'lexical_fallback', reason: 'offline' },
      hideBadHwFit: true
    })
    expect(lexHidden.hiddenBadHwCount).toBeUndefined()
    expect(lexHidden.results.map((r) => r.id)).toContain('video_cloud_only_14b')
    expect(lexHidden.results.map((r) => r.id)).not.toContain('wan_lex_13')
  })

  it('caps combined primary + fallback hiddenBadHwCount to the 12-item display budget (P2-3)', async () => {
    const primaryWorkflows = Array.from({ length: 12 }, (_, idx) =>
      makeWorkflow({
        id: `wf-fit-primary-${idx}`,
        templateName: `wan_fit_primary_${idx}`,
        title: `Wan Fit Primary ${idx}`,
        models: ['Wan'],
        hardware: { residentGb: 8, provenance: 'measured' }
      })
    )
    const fallbackSlowWf = makeWorkflow({
      id: 'wf-fallback-slow',
      templateName: 'wan_fallback_slow',
      title: 'Wan Fallback Slow',
      models: ['Wan'],
      hardware: { residentGb: 44, provenance: 'measured' }
    })

    const desktopSearch = createDesktopSearch({
      process: {
        search: vi.fn(async () => ({
          kind: 'answer' as const,
          coldStart: false,
          roundTripMs: 8,
          partnerSwitch: true,
          snapshotId: 'snap-budget-12',
          bundleVersion: '0.1.0-snap-budget-12-12345678',
          body: {
            protocol: 2,
            answer: 'templates',
            data: { version: '0.1.0', catalog: 'snap-budget-12' },
            results: primaryWorkflows.map((wf, idx) => ({
              id: wf.templateName,
              resource_uid: wf.id,
              template_name: wf.templateName,
              open_source: true,
              fit: Number((0.95 - idx * 0.01).toFixed(3)),
              hardware_provenance: 'measured',
              hardware_badge: 'ok',
              resident_gb: 8,
              speed_tier: 'fast'
            })),
            fallback_templates: [
              {
                id: fallbackSlowWf.templateName,
                resource_uid: fallbackSlowWf.id,
                template_name: fallbackSlowWf.templateName,
                open_source: true,
                fit: 0.4,
                hardware_provenance: 'measured',
                hardware_badge: 'below_min_ram',
                resident_gb: 44,
                speed_tier: 'slow'
              }
            ]
          }
        })),
        availability: async () => ({ kind: 'ready' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      getSearchMode: async () => 'semantic',
      getBadHwFitMode: async () => 'hide',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({
          workflows: [...primaryWorkflows, fallbackSlowWf],
          snapshotId: 'snap-budget-12'
        }),
        loadApps: async () => [],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const res = await desktopSearch.search('wan')
    expect(res.kind).toBe('result')
    if (res.kind === 'result') {
      expect(res.result.results).toHaveLength(12)
      expect(res.result.hiddenBadHwCount).toBeUndefined()
    }
  })

  it('hides brand-routed locally-runnable slow templates even with ok hardware badge and clears local slow/hardware badges on cloud-only workflows (BUG-3)', async () => {
    const brandSlowLocalWf = makeWorkflow({
      id: 'wf-wan-brand-slow-local',
      templateName: 'video_wan2_2_14B_t2v',
      title: 'Wan 2.2 14B Text to Video',
      models: ['Wan'],
      generationType: 'video',
      canOpenLocal: true,
      canOpenCloud: true,
      hardware: { residentGb: 22, provenance: 'estimated' }
    })
    const brandSlowUnlabeledWf = makeWorkflow({
      id: 'wf-wan-brand-slow-unlabeled',
      templateName: 'video_wan2_2_14B_i2v',
      title: 'Wan 2.2 14B Image to Video',
      models: ['Wan'],
      generationType: 'video',
      canOpenLocal: true,
      canOpenCloud: true,
      hardware: { residentGb: 22, provenance: 'estimated' }
    })
    const cloudOnlyWanWf = makeWorkflow({
      id: 'wf-wan-cloud-only-animate',
      templateName: 'video_wan2_2_14B_animate',
      title: 'Wan 2.2 14B Animate',
      models: ['Wan'],
      generationType: 'video',
      canOpenLocal: false,
      canOpenCloud: true,
      hardware: { residentGb: 22, provenance: 'estimated' }
    })
    const fastLocalWf = makeWorkflow({
      id: 'wf-wan-fast-local',
      templateName: 'video_wan2_2_5B_t2v',
      title: 'Wan 2.2 5B Fast Video',
      models: ['Wan'],
      generationType: 'video',
      canOpenLocal: true,
      canOpenCloud: true,
      hardware: { residentGb: 8, provenance: 'measured' }
    })

    const desktopSearch = createDesktopSearch({
      process: {
        search: vi.fn(async () => ({
          kind: 'answer' as const,
          coldStart: false,
          roundTripMs: 9,
          partnerSwitch: true,
          snapshotId: 'snap-bug3',
          bundleVersion: '0.1.0-snap-bug3-12345678',
          body: {
            protocol: 2,
            answer: 'templates',
            data: { version: '0.1.0', catalog: 'snap-bug3' },
            results: [
              {
                id: 'video_wan2_2_14B_t2v',
                resource_uid: brandSlowLocalWf.id,
                template_name: 'video_wan2_2_14B_t2v',
                open_source: true,
                fit: 0.99,
                why: ['named_model'],
                rank_path: 'brand',
                hardware_provenance: 'estimated',
                hardware_badge: 'ok',
                resident_gb: 22,
                speed_tier: 'slow'
              },
              {
                id: 'video_wan2_2_14B_i2v',
                resource_uid: brandSlowUnlabeledWf.id,
                template_name: 'video_wan2_2_14B_i2v',
                open_source: true,
                fit: 0.97,
                why: ['named_model'],
                rank_path: 'brand',
                hardware_provenance: 'estimated',
                hardware_badge: 'ok',
                resident_gb: 22
              },
              {
                id: 'video_wan2_2_14B_animate',
                resource_uid: cloudOnlyWanWf.id,
                template_name: 'video_wan2_2_14B_animate',
                open_source: true,
                fit: 0.96,
                why: ['named_model'],
                rank_path: 'brand',
                hardware_provenance: 'estimated',
                hardware_badge: 'ok',
                resident_gb: 22,
                speed_tier: 'slow'
              },
              {
                id: 'video_wan2_2_5B_t2v',
                resource_uid: fastLocalWf.id,
                template_name: 'video_wan2_2_5B_t2v',
                open_source: true,
                fit: 0.91,
                why: ['named_model'],
                rank_path: 'brand',
                hardware_provenance: 'measured',
                hardware_badge: 'ok',
                resident_gb: 8,
                speed_tier: 'normal'
              }
            ]
          }
        })),
        availability: async () => ({ kind: 'ready' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      getSearchMode: async () => 'semantic',
      getBadHwFitMode: async () => 'hide',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({
          workflows: [brandSlowLocalWf, brandSlowUnlabeledWf, cloudOnlyWanWf, fastLocalWf],
          snapshotId: 'snap-bug3'
        }),
        loadApps: async () => [],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const hiddenRes = await desktopSearch.search('WAN 2.2 14B video')
    expect(hiddenRes.kind).toBe('result')
    if (hiddenRes.kind === 'result') {
      expect(hiddenRes.result.hiddenBadHwCount).toBe(2)
      expect(hiddenRes.result.results.map((r) => r.id)).toEqual([
        'video_wan2_2_14B_animate',
        'video_wan2_2_5B_t2v'
      ])
      const cloudAnimate = hiddenRes.result.results[0]!
      expect(cloudAnimate.speedTier).toBeNull()
      expect(cloudAnimate.hardwareBadge).toBe('ok')
      expect(cloudAnimate.needsDownload).toBe(false)
      expect(cloudAnimate.cloudAccountRequired).toBe(true)
    }

    const lexRes = runLexicalFallbackSearch({
      query: 'WAN 2.2 14B video',
      workflows: [brandSlowLocalWf, cloudOnlyWanWf, fastLocalWf],
      apps: [],
      hostEnv: SIGNED_OUT_8GB_ENV,
      cccSnapshotId: 'snap-bug3',
      filterMode: 'all',
      surface: 'desktop_home',
      partnersShown: true,
      searchArm: 'treatment',
      searchEngine: 'lexical_fallback',
      degradedReason: 'offline',
      availability: { kind: 'lexical_fallback', reason: 'offline' },
      hideBadHwFit: true
    })
    expect(lexRes.hiddenBadHwCount).toBe(1)
    expect(lexRes.results.map((r) => r.id)).not.toContain('video_wan2_2_14B_t2v')
    const lexCloudAnimate = lexRes.results.find((r) => r.id === 'video_wan2_2_14B_animate')
    expect(lexCloudAnimate?.speedTier).toBeNull()
    expect(lexCloudAnimate?.hardwareBadge).toBe('ok')
    expect(lexCloudAnimate?.needsDownload).toBe(false)
  })

  it('falls back immediately to lexical_fallback with degradedReason offline on repeated cold-start offline queries without sticking on downloading 0/0 (QA-D5)', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-search-d5-'))
    const availabilities: TemplateSearchAvailability[] = []
    let fetchCalls = 0
    const pythons = vi.fn(async () => [{ installationId: 'local-1', python: '/venv/bin/python' }])

    try {
      let serviceRef: ReturnType<typeof createSearchService> | null = null
      const store = createBundleStore({
        root: tempRoot,
        base: () => 'http://127.0.0.1:18495',
        allowHttp: () => true,
        fetchManifest: async () => {
          fetchCalls++
          throw new Unreachable('Error: connect ECONNREFUSED 127.0.0.1:18495')
        },
        transfer: async () => ({ ok: false, error: 'ECONNREFUSED' }),
        check: async () => 'ok',
        onAvailability: (a) => {
          if (serviceRef) serviceRef.onBundleAvailability(a)
          else availabilities.push(a)
        }
      })

      const service = createSearchService({
        pyz: () => '/lib/fta-sidecar.pyz',
        isFlagEnabled: async () => true,
        cacheDir: path.join(tempRoot, 'cache'),
        pythons,
        isBusy: () => false,
        bundles: store,
        start: vi.fn(),
        post: vi.fn(),
        onAvailability: (a) => availabilities.push(a)
      })
      serviceRef = service

      const wf = makeWorkflow({
        id: 'wf-offline-flux',
        templateName: 'image_flux_schnell',
        title: 'Flux Schnell Fast Image',
        models: ['Flux']
      })

      const desktopSearch = createDesktopSearch({
        process: service,
        isLocalInstallation: () => true,
        terminalEnvOf: () => null,
        isFlagEnabled: async () => true,
        getSearchMode: async () => 'semantic',
        getBadHwFitMode: async () => 'badge',
        partnersOn: () => true,
        catalog: {
          getLocale: () => 'en',
          loadWorkflows: async () => ({ workflows: [wf], snapshotId: null }),
          loadApps: async () => [],
          loadHostEnv: async () => SIGNED_OUT_8GB_ENV
        }
      })

      const first = await desktopSearch.search('flux')
      expect(first.kind).toBe('result')
      if (first.kind === 'result') {
        expect(first.result.searchEngine).toBe('lexical_fallback')
        expect(first.result.degradedReason).toBe('offline')
        expect(first.result.availability).toEqual({ kind: 'lexical_fallback', reason: 'offline' })
        expect(first.result.results.map((r) => r.id)).toContain('image_flux_schnell')
      }
      expect(await service.availability()).toEqual({ kind: 'unavailable', reason: 'offline' })
      expect(fetchCalls).toBe(1)
      expect(pythons).not.toHaveBeenCalled()

      const startedSecond = Date.now()
      const second = await desktopSearch.search('flux schnell')
      const elapsedSecond = Date.now() - startedSecond
      expect(elapsedSecond).toBeLessThan(100)
      expect(second.kind).toBe('result')
      if (second.kind === 'result') {
        expect(second.result.searchEngine).toBe('lexical_fallback')
        expect(second.result.degradedReason).toBe('offline')
        expect(second.result.availability).toEqual({ kind: 'lexical_fallback', reason: 'offline' })
      }
      expect(fetchCalls).toBe(1)
      expect(pythons).not.toHaveBeenCalled()
      expect(availabilities.at(-1)).toEqual({ kind: 'unavailable', reason: 'offline' })
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('force-refreshes overlays when sidecar returns hits absent from stale starter-only catalog after coming back online (QA-OF1)', async () => {
    const starterWf = makeWorkflow({
      id: 'wf-starter-only',
      templateName: 'starter_basic_t2i',
      title: 'Starter Basic Image',
      models: ['SDXL']
    })
    const overlayUpscaleWf = makeWorkflow({
      id: 'wf-overlay-upscale',
      templateName: 'image_upscale_photo_esrgan',
      title: 'Upscale Photo ESRGAN',
      models: ['ESRGAN']
    })

    const loadWorkflows = vi.fn(async (_locale: string, options?: { force?: boolean }) => ({
      workflows: options?.force ? [starterWf, overlayUpscaleWf] : [starterWf],
      snapshotId: options?.force ? 'snap-of1-full' : null
    }))
    const loadApps = vi.fn(async () => [])

    const desktopSearch = createDesktopSearch({
      process: {
        search: vi.fn(async () => ({
          kind: 'answer' as const,
          coldStart: false,
          roundTripMs: 11,
          partnerSwitch: true,
          snapshotId: 'snap-of1-full',
          bundleVersion: '0.1.0-snap-of1-12345678',
          body: {
            protocol: 2,
            answer: 'templates',
            data: { version: '0.1.0', catalog: 'snap-of1-full' },
            results: [
              {
                id: 'image_upscale_photo_esrgan',
                resource_uid: overlayUpscaleWf.id,
                template_name: 'image_upscale_photo_esrgan',
                open_source: true,
                fit: 0.94,
                hardware_provenance: 'measured',
                hardware_badge: 'ok',
                resident_gb: 4,
                speed_tier: 'fast'
              }
            ]
          }
        })),
        availability: async () => ({ kind: 'ready' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      getSearchMode: async () => 'semantic',
      getBadHwFitMode: async () => 'badge',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows,
        loadApps,
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const res = await desktopSearch.search('upscale photo')
    expect(loadWorkflows).toHaveBeenCalledTimes(2)
    expect(loadWorkflows).toHaveBeenNthCalledWith(2, 'en', { force: true })
    expect(loadApps).toHaveBeenCalledWith({ force: true })
    expect(res.kind).toBe('result')
    if (res.kind === 'result') {
      expect(res.result.searchEngine).toBe('semantic_v1')
      expect(res.result.degradedReason).toBeNull()
      expect(res.result.results.map((r) => r.id)).toEqual(['image_upscale_photo_esrgan'])
    }
  })

  it('drops stale semantic app hits when the app has been excluded from searchable apps (G2)', async () => {
    const allowedApp = makeApp({
      id: 'allowed-app',
      title: 'Allowed Studio App',
      aliases: ['studio']
    })

    const desktopSearch = createDesktopSearch({
      process: {
        search: vi.fn(async () => ({
          kind: 'answer' as const,
          coldStart: false,
          roundTripMs: 9,
          partnerSwitch: true,
          snapshotId: 'snap-g2',
          bundleVersion: '0.1.0-snap-g2-12345678',
          body: {
            protocol: 2,
            answer: 'templates',
            data: { version: '0.1.0', catalog: 'snap-g2' },
            results: [
              {
                id: 'app:revoked-hidden-app',
                resource_uid: 'uid-revoked-app',
                template_kind: 'hosted_app',
                launch_kind: 'hosted_app',
                open_source: true,
                fit: 0.99
              },
              {
                id: 'app:allowed-app',
                resource_uid: allowedApp.resourceUid,
                template_kind: 'hosted_app',
                launch_kind: 'hosted_app',
                open_source: true,
                fit: 0.91
              }
            ]
          }
        })),
        availability: async () => ({ kind: 'ready' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      getSearchMode: async () => 'semantic',
      getBadHwFitMode: async () => 'badge',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows: [], snapshotId: 'snap-g2' }),
        loadApps: async () => [allowedApp],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const res = await desktopSearch.search('studio')
    expect(res.kind).toBe('result')
    if (res.kind === 'result') {
      expect(res.result.results.map((r) => r.id)).toEqual(['app:allowed-app'])
    }
  })

  it('maintains 1:1 result parity between lexical control and semantic treatment including badHwFitMode hide and null degradedReason', async () => {
    const fastWf = makeWorkflow({
      id: 'wf-parity-fast',
      templateName: 'image_portrait_fast',
      title: 'Portrait Fast Studio',
      description: 'Fast local portrait generator.',
      thumbnailUrl: 'https://comfy.org/catalog-media/portrait-fast.webp',
      downloadBytes: 6_400_000_000,
      hardware: { residentGb: 6, provenance: 'measured' }
    })
    const heavyWf = makeWorkflow({
      id: 'wf-parity-heavy',
      templateName: 'image_portrait_heavy',
      title: 'Portrait Ultra Heavy',
      description: 'Heavy local portrait generator.',
      thumbnailUrl: 'https://comfy.org/catalog-media/portrait-heavy.webp',
      downloadBytes: 24_000_000_000,
      hardware: { residentGb: 48, vramBound: true, provenance: 'measured' }
    })
    const portraitApp = makeApp({
      id: 'portrait-app',
      title: 'Portrait App',
      description: 'One-click portrait app.',
      aliases: ['portrait']
    })

    const search = createDesktopSearch({
      process: {
        search: vi.fn(async () => ({
          kind: 'unavailable' as const,
          availability: { kind: 'off' as const }
        })),
        availability: async () => ({ kind: 'off' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => false,
      getSearchMode: async () => 'lexical',
      getBadHwFitMode: async () => 'hide',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows: [fastWf, heavyWf], snapshotId: 'snap-parity' }),
        loadApps: async () => [portraitApp],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const res = await search.search('portrait')
    expect(res.kind).toBe('result')
    if (res.kind !== 'result') return

    expect(res.result.searchArm).toBe('control')
    expect(res.result.searchEngine).toBe('legacy_client')
    expect(res.result.degradedReason).toBeNull()
    expect(res.result.availability).toEqual({ kind: 'off' })
    expect(res.result.partnerSwitch).toBe(true)
    expect(res.result.hiddenBadHwCount).toBe(1)
    expect(res.result.results.map((r) => r.id)).toEqual(['app:portrait-app', 'image_portrait_fast'])

    const wfHit = res.result.results[1]
    expect(wfHit?.thumbnailUrl).toBe('https://comfy.org/catalog-media/portrait-fast.webp')
    expect(wfHit?.description).toBe('Fast local portrait generator.')
    expect(wfHit?.downloadBytes).toBe(6_400_000_000)
    expect(wfHit?.hardwareBadge).toBe('ok')
    expect(wfHit?.speedTier).toBe('fast')
    expect(wfHit?.badges).toEqual([])
  })

  it('keeps GPU workflows visible under badHwFitMode=hide and omits RAM-only hardware constraints when GPU probe is unresolved', async () => {
    const unresolvedHostEnv: SearchHostEnvironment = {
      hfAuthenticated: false,
      cloudSignedIn: false,
      hardware: {
        backend: null,
        vram_gb: null,
        ram_gb: 32,
        unified_ram_gb: null,
        unified_memory: false
      }
    }
    const gpuWf = makeWorkflow({
      id: 'wf-gpu-unresolved',
      templateName: 'image_flux_portrait',
      title: 'Flux Portrait Generator',
      description: 'Generate portraits locally on GPU.',
      hardware: { residentGb: 16, vramBound: true, provenance: 'measured' }
    })

    const wireReq = searchRequest({
      query: 'flux portrait',
      hostEnv: unresolvedHostEnv,
      comfyuiVersion: '0.3.20'
    }) as { hardware: Record<string, unknown> }
    expect(wireReq.hardware).toEqual({
      backend: null,
      vram_gb: null,
      ram_gb: null,
      unified_ram_gb: null,
      unified_memory: false,
      comfyui_version: '0.3.20'
    })

    const search = createDesktopSearch({
      process: {
        search: vi.fn(async () => ({
          kind: 'unavailable' as const,
          availability: { kind: 'off' as const }
        })),
        availability: async () => ({ kind: 'off' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => false,
      getSearchMode: async () => 'lexical',
      getBadHwFitMode: async () => 'hide',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => ({ workflows: [gpuWf], snapshotId: 'snap-unresolved' }),
        loadApps: async () => [],
        loadHostEnv: async () => unresolvedHostEnv
      }
    })

    const res = await search.search('flux portrait')
    expect(res.kind).toBe('result')
    if (res.kind !== 'result') return
    expect(res.result.hiddenBadHwCount ?? 0).toBe(0)
    expect(res.result.results.map((r) => r.id)).toEqual(['image_flux_portrait'])
    expect(res.result.results[0]?.hardwareBadge).toBe('ok')
    expect(res.result.results[0]?.speedTier).not.toBe('slow')
  })

  it('fails closed on stale warm-bundle UID hits when the workflow name is reused by a different UID on local or cloud surfaces, while keeping pre-#22692 uid-less catalog entries working', () => {
    const localOnlyReplacement = makeWorkflow({
      id: 'uid-new-local-only',
      templateName: 'shared_workflow_name',
      title: 'Local Only Replacement',
      canOpenLocal: true,
      canOpenCloud: false,
      license: 'open-source'
    })
    const cloudReplacement = makeWorkflow({
      id: 'uid-new-cloud-only',
      templateName: 'shared_cloud_name',
      title: 'Cloud Replacement',
      canOpenLocal: false,
      canOpenCloud: true,
      license: 'partner'
    })
    const uidlessLegacy = makeWorkflow({
      id: 'legacy_uidless_tpl',
      templateName: 'legacy_uidless_tpl',
      title: 'Legacy Pre-22692 View Full Template',
      canOpenLocal: true,
      canOpenCloud: false,
      license: 'open-source'
    })
    const replacementApp = makeApp({
      id: 'shared-app-slug',
      resourceUid: 'app-uid-new',
      title: 'Replacement App'
    })

    const ctx: CatalogResolutionContext = {
      workflowsByUid: new Map([
        [localOnlyReplacement.id, localOnlyReplacement],
        [cloudReplacement.id, cloudReplacement],
        [uidlessLegacy.id, uidlessLegacy]
      ]),
      workflowsByTemplateName: new Map([
        ['shared_workflow_name', localOnlyReplacement],
        ['shared_cloud_name', cloudReplacement],
        ['legacy_uidless_tpl', uidlessLegacy]
      ]),
      appsById: new Map([[replacementApp.id, replacementApp]]),
      appsByUid: new Map([[replacementApp.resourceUid!, replacementApp]]),
      cccSnapshotId: 'snap-rev-2',
      hostEnv: SIGNED_OUT_8GB_ENV
    }

    const staleOnly = parseSearchReply(
      {
        answer: 'templates',
        data: { version: 'rev-1', catalog: 'snap-rev-1' },
        results: [
          {
            id: 'shared_workflow_name',
            resource_uid: 'uid-old-unpublished',
            template_name: 'shared_workflow_name',
            open_source: false,
            fit: 0.95
          },
          {
            id: 'shared_cloud_name',
            resource_uid: 'uid-old-cloud-unpublished',
            template_name: 'shared_cloud_name',
            open_source: true,
            fit: 0.91
          },
          {
            id: 'app:shared-app-slug',
            resource_uid: 'app-uid-old-unpublished',
            launch_kind: 'hosted_app',
            open_source: false,
            fit: 0.9
          }
        ]
      },
      ctx,
      { query: 'shared workflow' }
    )
    expect(staleOnly).toBeNull()

    const mixedWithLegacy = parseSearchReply(
      {
        answer: 'templates',
        data: { version: 'rev-1', catalog: 'snap-rev-1' },
        results: [
          {
            id: 'shared_workflow_name',
            resource_uid: 'uid-old-unpublished',
            template_name: 'shared_workflow_name',
            open_source: false,
            fit: 0.95
          },
          {
            id: 'legacy_uidless_tpl',
            resource_uid: '11111111-1111-4111-8111-111111111111',
            template_name: 'legacy_uidless_tpl',
            open_source: true,
            fit: 0.88
          }
        ]
      },
      ctx,
      { query: 'legacy' }
    )
    expect(mixedWithLegacy?.results.map((r) => r.id)).toEqual(['legacy_uidless_tpl'])
  })

  it('handles warm-bundle unpublish, rename, local-only replacement, and rollback across manifest updates', async () => {
    const rev1OldCloudWf = makeWorkflow({
      id: 'uid-old-cloud',
      templateName: 'shared_portrait_name',
      title: 'Original Portrait Workflow',
      canOpenLocal: true,
      canOpenCloud: true,
      license: 'partner'
    })
    const rev1RenamedWf = makeWorkflow({
      id: 'uid-stable-renamed',
      templateName: 'portrait_v1_slug',
      title: 'Stable Portrait Workflow',
      canOpenLocal: true,
      canOpenCloud: false,
      license: 'open-source'
    })
    const rev2LocalOnlyReplacement = makeWorkflow({
      id: 'uid-new-local-only',
      templateName: 'shared_portrait_name',
      title: 'Local Only Portrait Replacement',
      canOpenLocal: true,
      canOpenCloud: false,
      license: 'open-source'
    })
    const rev2RenamedWf = makeWorkflow({
      id: 'uid-stable-renamed',
      templateName: 'portrait_v2_renamed_slug',
      title: 'Stable Portrait Workflow Renamed',
      canOpenLocal: true,
      canOpenCloud: false,
      license: 'open-source'
    })

    let activeCatalog: { workflows: CatalogWorkflow[]; snapshotId: string } = {
      workflows: [rev2LocalOnlyReplacement, rev2RenamedWf],
      snapshotId: 'snap-rev-2'
    }
    let activeBundleHits: Record<string, unknown>[] = [
      {
        id: 'shared_portrait_name',
        resource_uid: 'uid-old-cloud',
        template_name: 'shared_portrait_name',
        open_source: false,
        fit: 0.96
      },
      {
        id: 'portrait_v1_slug',
        resource_uid: 'uid-stable-renamed',
        template_name: 'portrait_v1_slug',
        open_source: true,
        fit: 0.89
      }
    ]
    let activeBundleRev = 'rev-1'

    const search = createDesktopSearch({
      process: {
        search: vi.fn(async () => ({
          kind: 'answer' as const,
          body: {
            answer: 'templates',
            data: { version: activeBundleRev, catalog: activeCatalog.snapshotId },
            results: activeBundleHits
          },
          coldStart: false,
          roundTripMs: 5,
          partnerSwitch: true,
          snapshotId: activeCatalog.snapshotId,
          bundleVersion: `granite-${activeBundleRev}`
        })),
        availability: async () => ({ kind: 'ready' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => true,
      getSearchMode: async () => 'semantic',
      getBadHwFitMode: async () => 'badge',
      partnersOn: () => true,
      catalog: {
        getLocale: () => 'en',
        loadWorkflows: async () => activeCatalog,
        loadApps: async () => [],
        loadHostEnv: async () => SIGNED_OUT_8GB_ENV
      }
    })

    const warmRev1AgainstRev2 = await search.search('portrait')
    expect(warmRev1AgainstRev2.kind).toBe('result')
    if (warmRev1AgainstRev2.kind !== 'result') return
    expect(warmRev1AgainstRev2.result.results.map((r) => r.id)).toEqual([
      'portrait_v2_renamed_slug'
    ])
    const renamedHit = warmRev1AgainstRev2.result.results[0]
    expect(renamedHit && isWorkflowSearchHit(renamedHit)).toBe(true)
    if (renamedHit && isWorkflowSearchHit(renamedHit)) {
      expect(renamedHit.resourceUid).toBe('uid-stable-renamed')
      expect(renamedHit.templateName).toBe('portrait_v2_renamed_slug')
    }

    activeBundleRev = 'rev-2'
    activeBundleHits = [
      {
        id: 'shared_portrait_name',
        resource_uid: 'uid-new-local-only',
        template_name: 'shared_portrait_name',
        open_source: true,
        fit: 0.95
      },
      {
        id: 'portrait_v2_renamed_slug',
        resource_uid: 'uid-stable-renamed',
        template_name: 'portrait_v2_renamed_slug',
        open_source: true,
        fit: 0.89
      }
    ]
    const updatedRev2 = await search.search('portrait')
    expect(updatedRev2.kind).toBe('result')
    if (updatedRev2.kind !== 'result') return
    const localReplacementHit = updatedRev2.result.results[0]
    expect(localReplacementHit && isWorkflowSearchHit(localReplacementHit)).toBe(true)
    if (localReplacementHit && isWorkflowSearchHit(localReplacementHit)) {
      expect(localReplacementHit.resourceUid).toBe('uid-new-local-only')
      expect(localReplacementHit.partner).toBe(false)
      expect(localReplacementHit.supportedSurfaces).toEqual(['desktop_starters', 'local_templates'])
      expect(localReplacementHit.supportedSurfaces).not.toContain('cloud_templates')
    }

    activeCatalog = {
      workflows: [rev1OldCloudWf, rev1RenamedWf],
      snapshotId: 'snap-rev-1'
    }
    const rev2BundleAfterCatalogRollback = await search.search('portrait')
    expect(rev2BundleAfterCatalogRollback.kind).toBe('result')
    if (rev2BundleAfterCatalogRollback.kind !== 'result') return
    expect(rev2BundleAfterCatalogRollback.result.results.map((r) => r.id)).toEqual([
      'portrait_v1_slug'
    ])

    activeBundleRev = 'rev-1'
    activeBundleHits = [
      {
        id: 'shared_portrait_name',
        resource_uid: 'uid-old-cloud',
        template_name: 'shared_portrait_name',
        open_source: false,
        fit: 0.96
      }
    ]
    const rolledBack = await search.search('portrait')
    expect(rolledBack.kind).toBe('result')
    if (rolledBack.kind !== 'result') return
    const restoredHit = rolledBack.result.results[0]
    expect(restoredHit && isWorkflowSearchHit(restoredHit)).toBe(true)
    if (restoredHit && isWorkflowSearchHit(restoredHit)) {
      expect(restoredHit.resourceUid).toBe('uid-old-cloud')
      expect(restoredHit.supportedSurfaces).toContain('cloud_templates')
    }
  })
})

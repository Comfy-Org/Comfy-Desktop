import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { WebContents } from 'electron'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const seamMocks = vi.hoisted(() => ({
  openCatalogInComfy: vi.fn(),
  refreshModelListsIn: vi.fn(),
  updateRunGateIn: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => path.join(os.tmpdir(), 'd1-search-to-launch-seam-test'),
    getLocale: () => 'en'
  },
  net: {
    fetch: (input: string | URL | Request, init?: RequestInit) => globalThis.fetch(input, init),
    isOnline: () => true
  },
  session: {
    fromPartition: () => ({
      cookies: { get: vi.fn(async () => []) }
    })
  }
}))

vi.mock('../apps/openInComfy', () => ({
  openCatalogInComfy: seamMocks.openCatalogInComfy,
  refreshModelListsIn: seamMocks.refreshModelListsIn,
  updateRunGateIn: seamMocks.updateRunGateIn
}))

vi.mock('../devplatform/session', () => ({
  getCloudSession: () => ({
    status: () => ({ signedIn: false, workspaceId: null }),
    currentSubject: () => null,
    listWorkspaces: async () => []
  })
}))

vi.mock('../lib/i18n', () => ({
  getLocale: () => 'en',
  getAvailableLocales: () => [{ value: 'en' }],
  t: (key: string) => key
}))

vi.mock('../installations', () => ({
  list: async () => [],
  get: async () => null
}))

vi.mock('../apps/appsCatalog', () => ({
  listSearchableApps: async () => []
}))

vi.mock('../lib/agentClientContext', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hardwareWithin: async () => null
}))

import { isWorkflowSearchHit } from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { _forgetEditorGraphsForTest, fetchEditorGraph } from '../catalog/editorGraph'
import { launchCatalogWorkflow } from '../catalog/launchWorkflow'
import { _resetCatalogWorkflowsForTest, listedWorkflow } from '../catalog/workflows'
import { createDesktopSearch } from './desktopSearch'

const UID_OK = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
const UID_404 = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'
const VER_OK = 'ver_ok_01'
const VER_404 = 'ver_404_01'

const REAL_EDITOR_GRAPH = {
  nodes: [
    { id: 1, type: 'CheckpointLoaderSimple', widgets_values: ['z_image_turbo.safetensors'] },
    { id: 6, type: 'CLIPTextEncode', widgets_values: [''] },
    { id: 9, type: 'SaveImage', widgets_values: ['ComfyUI'] }
  ],
  links: []
}

const PAGE = { isDestroyed: () => false } as unknown as WebContents

let server: http.Server
let baseUrl = ''
let prevCatalogUrl: string | undefined

beforeAll(async () => {
  prevCatalogUrl = process.env['COMFY_CATALOG_URL']
  server = http.createServer((req, res) => {
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (
      parsed.pathname === '/api/v1/catalog/templates' &&
      parsed.searchParams.get('surface') === 'local_templates' &&
      parsed.searchParams.get('view') === 'full'
    ) {
      res.writeHead(200, {
        'content-type': 'application/json',
        'x-catalog-snapshot': 'seam-snap-001'
      })
      res.end(
        JSON.stringify({
          categories: [
            {
              title: 'Image Generation',
              type: 'image',
              templates: [
                {
                  uid: UID_OK,
                  name: 'image_z_image_turbo',
                  title: 'Z-Image Turbo',
                  description: 'Fast text to image generation.',
                  openSource: true,
                  workflowUrl: `/api/v1/catalog/media/${UID_OK}/${VER_OK}`,
                  hardware: {
                    min_vram_gb: 6,
                    rec_vram_gb: 12,
                    min_total_mem_gb: 16,
                    provenance: 'measured'
                  }
                },
                {
                  uid: UID_404,
                  name: 'image_missing_media',
                  title: 'Missing Media Workflow',
                  description: 'Workflow whose media download returns 404.',
                  openSource: true,
                  workflowUrl: `/api/v1/catalog/media/${UID_404}/${VER_404}`,
                  hardware: {
                    min_vram_gb: 6,
                    rec_vram_gb: 12,
                    provenance: 'measured'
                  }
                }
              ]
            }
          ]
        })
      )
      return
    }
    if (
      parsed.pathname === '/api/v1/catalog/templates' &&
      parsed.searchParams.get('surface') === 'cloud_templates'
    ) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ categories: [] }))
      return
    }
    if (parsed.pathname === '/api/v1/catalog/items') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ items: [], has_more: false }))
      return
    }
    if (parsed.pathname === `/api/v1/catalog/media/${UID_OK}/${VER_OK}`) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(REAL_EDITOR_GRAPH))
      return
    }
    if (parsed.pathname === `/api/v1/catalog/media/${UID_404}/${VER_404}`) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'not_found' }))
      return
    }
    res.writeHead(404)
    res.end('not found')
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${port}`
  process.env['COMFY_CATALOG_URL'] = baseUrl
})

afterAll(async () => {
  if (prevCatalogUrl === undefined) {
    delete process.env['COMFY_CATALOG_URL']
  } else {
    process.env['COMFY_CATALOG_URL'] = prevCatalogUrl
  }
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(() => {
  _resetCatalogWorkflowsForTest()
  _forgetEditorGraphsForTest()
  seamMocks.openCatalogInComfy.mockReset()
  seamMocks.openCatalogInComfy.mockResolvedValue({ opened: true })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('unmocked search -> listedWorkflow -> fetchEditorGraph -> launchCatalogWorkflow seam', () => {
  it('opens a searched workflow over live HTTP (200) and logs diagnostic warning on HTTP 404', async () => {
    const sidecarSearch = vi.fn(async () => ({
      kind: 'answer' as const,
      coldStart: false,
      roundTripMs: 11,
      partnerSwitch: true,
      snapshotId: 'seam-snap-001',
      bundleVersion: 'ste-w3-v3-seam-snap-001-abcdef12',
      body: {
        protocol: 2,
        answer: 'templates',
        data: { version: '2.0.0', catalog: 'seam-snap-001' },
        results: [
          {
            kind: 'template',
            id: 'image_z_image_turbo',
            resource_uid: UID_OK,
            template_name: 'image_z_image_turbo',
            template_kind: 'workflow',
            launch_kind: 'graph_workflow',
            open_source: true,
            fit: 0.95,
            why: ['best_match'],
            hardware_provenance: 'measured',
            hardware_badge: 'ok',
            min_vram_gb: 6,
            rec_vram_gb: 12,
            min_total_mem_gb: 16,
            speed_tier: 'fast',
            badges: []
          },
          {
            kind: 'template',
            id: 'image_missing_media',
            resource_uid: UID_404,
            template_name: 'image_missing_media',
            template_kind: 'workflow',
            launch_kind: 'graph_workflow',
            open_source: true,
            fit: 0.8,
            why: [],
            hardware_provenance: 'measured',
            hardware_badge: 'ok',
            badges: []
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
      getSearchMode: async () => 'semantic',
      partnersOn: () => true
    })

    const searchResponse = await desktopSearch.search('z image')
    expect(searchResponse.kind).toBe('result')
    if (searchResponse.kind !== 'result') return

    const okHit = searchResponse.result.results.find(
      (hit) => isWorkflowSearchHit(hit) && hit.resourceUid === UID_OK
    )
    const missingHit = searchResponse.result.results.find(
      (hit) => isWorkflowSearchHit(hit) && hit.resourceUid === UID_404
    )
    expect(okHit && isWorkflowSearchHit(okHit)).toBe(true)
    expect(missingHit && isWorkflowSearchHit(missingHit)).toBe(true)
    if (!okHit || !isWorkflowSearchHit(okHit) || !missingHit || !isWorkflowSearchHit(missingHit)) {
      return
    }

    const resolvedOk = listedWorkflow(okHit.resourceUid)
    expect(resolvedOk?.editorGraphUrl).toBe(`${baseUrl}/api/v1/catalog/media/${UID_OK}/${VER_OK}`)
    const downloadedGraph = await fetchEditorGraph(resolvedOk!.editorGraphUrl!)
    expect(downloadedGraph).toEqual(REAL_EDITOR_GRAPH)

    const launchOk = await launchCatalogWorkflow(
      PAGE,
      okHit.resourceUid,
      { where: 'local', build: 'inst-local' },
      'personal',
      { searchId: 'srch-ok-1', openSource: 'home_search' }
    )
    expect(launchOk).toEqual({ opened: true })
    expect(seamMocks.openCatalogInComfy).toHaveBeenCalledTimes(1)
    expect(seamMocks.openCatalogInComfy).toHaveBeenCalledWith(
      PAGE,
      expect.objectContaining({
        where: 'local',
        build: 'inst-local',
        graph: REAL_EDITOR_GRAPH,
        attribution: expect.objectContaining({
          searchId: 'srch-ok-1',
          openSource: 'home_search',
          templateName: 'image_z_image_turbo'
        })
      }),
      expect.objectContaining({ workspaceId: 'personal' })
    )

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const resolvedMissing = listedWorkflow(missingHit.resourceUid)
    expect(resolvedMissing?.editorGraphUrl).toBe(
      `${baseUrl}/api/v1/catalog/media/${UID_404}/${VER_404}`
    )

    const launch404 = await launchCatalogWorkflow(
      PAGE,
      missingHit.resourceUid,
      { where: 'local', build: 'inst-local' },
      'personal',
      { searchId: 'srch-404-1' }
    )
    expect(launch404).toEqual({ opened: false, error: 'workflowLaunch.openFailed' })
    expect(warnSpy).toHaveBeenCalledWith(
      '[catalog-launch] editor_graph_fetch_failed',
      expect.objectContaining({
        id: UID_404,
        editorGraphUrl: `${baseUrl}/api/v1/catalog/media/${UID_404}/${VER_404}`,
        error: expect.stringContaining('HTTP 404')
      })
    )
    expect(warnSpy).toHaveBeenCalledWith(
      '[catalog-launch] no_graph_or_cloud_prompt',
      expect.objectContaining({
        id: UID_404,
        where: 'local'
      })
    )
  })

  it('does not collide concurrent launches of the same workflow with distinct searchId or promptPrefill', async () => {
    const desktopSearch = createDesktopSearch({
      process: {
        search: async () => ({
          kind: 'unavailable',
          availability: { kind: 'off' }
        }),
        availability: async () => ({ kind: 'off' })
      },
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      isFlagEnabled: async () => false,
      getSearchMode: async () => 'lexical',
      partnersOn: () => true
    })
    const res = await desktopSearch.search('z-image')
    expect(res.kind).toBe('result')

    const firstGate = Promise.withResolvers<{ opened: boolean }>()
    seamMocks.openCatalogInComfy
      .mockImplementationOnce(() => firstGate.promise)
      .mockResolvedValueOnce({ opened: true })

    const target = {
      nodeId: 6,
      nodeType: 'CLIPTextEncode',
      widgetName: 'text',
      widgetIndex: 0
    }
    const first = launchCatalogWorkflow(
      PAGE,
      UID_OK,
      { where: 'local', build: 'inst-local' },
      'personal',
      {
        searchId: 'srch-concurrent-1',
        promptPrefill: { text: 'red dragon', target }
      }
    )
    const second = launchCatalogWorkflow(
      PAGE,
      UID_OK,
      { where: 'local', build: 'inst-local' },
      'personal',
      {
        searchId: 'srch-concurrent-2',
        promptPrefill: { text: 'blue whale', target }
      }
    )

    await vi.waitFor(() => expect(seamMocks.openCatalogInComfy).toHaveBeenCalledTimes(2))
    firstGate.resolve({ opened: true })
    expect(await first).toEqual({ opened: true })
    expect(await second).toEqual({ opened: true })

    const attributions = seamMocks.openCatalogInComfy.mock.calls.map((call) => call[1].attribution)
    expect(attributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          searchId: 'srch-concurrent-1',
          promptPrefill: expect.objectContaining({ text: 'red dragon' })
        }),
        expect.objectContaining({
          searchId: 'srch-concurrent-2',
          promptPrefill: expect.objectContaining({ text: 'blue whale' })
        })
      ])
    )
  })
})

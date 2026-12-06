import { i18n } from '../i18n'
import type {
  ActionDef,
  AppBadge,
  AppCard,
  HiddenAppCard,
  AssetSummary,
  CatalogWorkflow,
  ConfirmDef,
  DetailField,
  DetailSection,
  CatalogWorkflowNeeds,
  DraftAppRequest,
  FieldOption,
  GPUInfo,
  Installation,
  ProgressStep,
  Source,
  SystemInfo
} from '@comfyorg/desktop-host-contract/src/types/ipc'

const SAMPLE_MEDIA = import.meta.glob<string>('./sample-media/*', {
  eager: true,
  query: '?url',
  import: 'default'
})

function sampleMedia(name: string): string {
  const url = SAMPLE_MEDIA[`./sample-media/${name}`]
  if (!url)
    throw new Error(`No sample media named ${name} in src/renderer/src/preview/sample-media`)
  return url
}

export const GB = 1024 ** 3

export type PreviewPlatform = 'darwin' | 'win32' | 'linux'

export interface PreviewMachine {
  platform: PreviewPlatform
  systemInfo: SystemInfo
  chassisType: string
  gpu: GPUInfo
  installRoot: string
  diskFreeBytes: number
  diskTotalBytes: number
  variants: FieldOption[]
}

const SHARED_SYSTEM_INFO = {
  gpus: [],
  amd_driver_version: null,
  intel_driver_version: null,
  electron_version: '45.3.2',
  chrome_version: '142.0.7444.59',
  app_version: '1.1.10',
  auto_update: true,
  locale: 'en',
  installation_count: 0,
  installations: []
} satisfies Partial<SystemInfo>

function variantOption(
  variantId: string,
  label: string,
  downloadBytes: number,
  recommended = false
): FieldOption {
  return {
    value: variantId,
    label,
    recommended,
    data: { variantId, downloadFiles: downloadBytes ? [{ size: downloadBytes }] : [] }
  }
}

const MACHINES: Record<PreviewPlatform, PreviewMachine> = {
  darwin: {
    platform: 'darwin',
    chassisType: 'Notebook',
    systemInfo: {
      ...SHARED_SYSTEM_INFO,
      gpu_vendor: 'apple',
      gpu_label: 'Apple M3 Max',
      gpu_model: 'Apple M3 Max',
      gpu_vram_mb: null,
      gpu_vram_gb: null,
      gpu_tier: 'apple',
      nvidia_driver_version: null,
      nvidia_driver_supported: null,
      platform: 'darwin',
      arch: 'arm64',
      os_version: '15.1',
      os_distro: 'macOS',
      os_release: '15.1',
      os_arch: 'arm64',
      total_memory_gb: 36,
      cpu_model: 'Apple M3 Max',
      cpu_cores: 14,
      cpu_physical_cores: 14,
      cpu_speed_ghz: null,
      cpu_manufacturer: 'Apple'
    },
    gpu: { id: 'mps', label: 'Apple Silicon (MPS)', model: 'Apple M3 Max' },
    installRoot: '/Users/ada/ComfyUI-Installs',
    diskFreeBytes: 412 * GB,
    diskTotalBytes: 1000 * GB,
    variants: [
      variantOption('mac-mps', 'Apple Silicon (MPS)', 1.2 * GB, true),
      variantOption('mac-cpu', 'CPU', 0)
    ]
  },
  win32: {
    platform: 'win32',
    chassisType: 'Desktop',
    systemInfo: {
      ...SHARED_SYSTEM_INFO,
      gpu_vendor: 'nvidia',
      gpu_label: 'NVIDIA',
      gpu_model: 'NVIDIA GeForce RTX 4090',
      gpu_vram_mb: 24576,
      gpu_vram_gb: 24,
      gpu_tier: 'high',
      nvidia_driver_version: '580.88',
      nvidia_driver_supported: true,
      platform: 'win32',
      arch: 'x64',
      os_version: '10.0.26200',
      os_distro: 'Microsoft Windows 11 Pro',
      os_release: '10.0.26200',
      os_arch: '64-bit',
      total_memory_gb: 64,
      cpu_model: 'AMD Ryzen 9 7950X',
      cpu_cores: 32,
      cpu_physical_cores: 16,
      cpu_speed_ghz: 4.5,
      cpu_manufacturer: 'AMD'
    },
    gpu: { id: 'nvidia', label: 'NVIDIA', model: 'NVIDIA GeForce RTX 4090' },
    installRoot: 'C:\\Users\\ada\\ComfyUI-Installs',
    diskFreeBytes: 733 * GB,
    diskTotalBytes: 1863 * GB,
    variants: [
      variantOption('win-nvidia', 'NVIDIA', 4.6 * GB, true),
      variantOption('win-amd', 'AMD', 3.1 * GB),
      variantOption('win-intel-xpu', 'Intel Arc', 3.4 * GB),
      variantOption('win-cpu', 'CPU', 0.9 * GB)
    ]
  },
  linux: {
    platform: 'linux',
    chassisType: 'Desktop',
    systemInfo: {
      ...SHARED_SYSTEM_INFO,
      gpu_vendor: 'nvidia',
      gpu_label: 'NVIDIA',
      gpu_model: 'NVIDIA GeForce RTX 3060',
      gpu_vram_mb: 12288,
      gpu_vram_gb: 12,
      gpu_tier: 'mid',
      nvidia_driver_version: '570.133',
      nvidia_driver_supported: true,
      platform: 'linux',
      arch: 'x64',
      os_version: '6.8.0',
      os_distro: 'Ubuntu',
      os_release: '24.04',
      os_arch: 'x64',
      total_memory_gb: 32,
      cpu_model: 'Intel Core i7-12700K',
      cpu_cores: 20,
      cpu_physical_cores: 12,
      cpu_speed_ghz: 3.6,
      cpu_manufacturer: 'Intel'
    },
    gpu: { id: 'nvidia', label: 'NVIDIA', model: 'NVIDIA GeForce RTX 3060' },
    installRoot: '/home/ada/ComfyUI-Installs',
    diskFreeBytes: 188 * GB,
    diskTotalBytes: 512 * GB,
    variants: [
      variantOption('linux-nvidia', 'NVIDIA', 4.4 * GB, true),
      variantOption('linux-amd', 'AMD', 3.0 * GB),
      variantOption('linux-cpu', 'CPU', 0.9 * GB)
    ]
  }
}

export function previewMachine(platform: PreviewPlatform): PreviewMachine {
  return MACHINES[platform]
}

export function isPreviewPlatform(value: string | null): value is PreviewPlatform {
  return value === 'darwin' || value === 'win32' || value === 'linux'
}

export const LATEST_STABLE_TAG = 'v0.42.4'
export const BUNDLED_COMFY_TAG = 'v0.42.1'

export const RELEASE_OPTIONS: FieldOption[] = [
  {
    value: 'stable',
    label: 'Stable',
    recommended: true,
    data: { latestStableTag: LATEST_STABLE_TAG }
  },
  { value: 'latest', label: 'Latest on GitHub', data: {} }
]

export const COMFY_VERSION_OPTIONS: FieldOption[] = [
  { value: LATEST_STABLE_TAG, label: LATEST_STABLE_TAG, recommended: true },
  { value: 'v0.42.3', label: 'v0.42.3' },
  { value: 'v0.42.2', label: 'v0.42.2' }
]

export const SOURCES: Source[] = [
  {
    id: 'standalone',
    label: 'Standalone',
    category: 'local',
    description: 'A self-contained ComfyUI with its own Python.',
    fields: [
      { id: 'release', label: 'Release', type: 'select' },
      { id: 'comfyVersion', label: 'Version', type: 'select' },
      { id: 'variant', label: 'Hardware', type: 'select', renderAs: 'cards' }
    ]
  },
  {
    id: 'remote',
    label: 'Remote server',
    category: 'remote',
    description: 'Connect to a ComfyUI that is already running.',
    skipInstall: true,
    hideInstallPath: true,
    fields: [{ id: 'url', label: 'Address', type: 'text', defaultValue: 'http://127.0.0.1:8188' }]
  }
]

export function fieldOptionsFor(machine: PreviewMachine, fieldId: string): FieldOption[] {
  if (fieldId === 'release') return RELEASE_OPTIONS
  if (fieldId === 'comfyVersion') return COMFY_VERSION_OPTIONS
  if (fieldId === 'variant') return machine.variants
  return []
}

function joinPath(machine: PreviewMachine, name: string): string {
  return `${machine.installRoot}${machine.platform === 'win32' ? '\\' : '/'}${name}`
}

export function localBuild(
  machine: PreviewMachine,
  overrides: Partial<Installation> & { name: string }
): Installation {
  const id = overrides.id ?? `inst-${overrides.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  return {
    id,
    sourceId: 'standalone',
    sourceLabel: 'Standalone',
    sourceCategory: 'local',
    version: LATEST_STABLE_TAG,
    status: 'installed',
    seen: true,
    installPath: joinPath(machine, overrides.name),
    createdAt: '2026-10-02T17:20:00.000Z',
    lastLaunchedAt: Date.parse('2026-11-14T09:30:00.000Z'),
    ...overrides
  }
}

export function cloudBuild(overrides: Partial<Installation> = {}): Installation {
  return {
    id: 'inst-comfy-cloud',
    name: 'Comfy Cloud',
    sourceId: 'cloud',
    sourceLabel: 'Comfy Cloud',
    sourceCategory: 'cloud',
    status: 'installed',
    seen: true,
    listPreview: 'https://cloud.comfy.org',
    createdAt: '2026-09-18T12:00:00.000Z',
    ...overrides
  }
}

export function cloudDetailSections(
  installation: Installation,
  sharedOutputDir: string
): DetailSection[] {
  const autoDownload = installation.autoDownloadOutputs !== false
  const sharedOutput = installation.useSharedOutputDir !== false
  const outputFields: DetailField[] = autoDownload
    ? [
        {
          id: 'useSharedOutputDir',
          label: 'Use shared output directory',
          value: sharedOutput,
          editable: true,
          editType: 'boolean',
          refreshSection: true,
          nested: true,
          tooltip:
            'When enabled, downloaded outputs are saved to the shared output directory. Disable to use a custom output folder for this build.'
        },
        ...(sharedOutput
          ? []
          : [
              {
                id: 'outputDir',
                label: 'Shared output',
                value:
                  typeof installation.outputDir === 'string'
                    ? installation.outputDir
                    : sharedOutputDir,
                editable: true,
                editType: 'path',
                browseOnly: true,
                nested: true,
                tooltip: 'Custom local folder where outputs from this remote build will be saved.'
              } satisfies DetailField
            ])
      ]
    : []
  return [
    {
      tab: 'status',
      title: 'Connection info',
      fields: [
        { id: 'install-method', label: 'Install method', value: installation.sourceLabel },
        { id: 'url', label: 'URL', value: 'https://cloud.comfy.org/' },
        { id: 'added', label: 'Added', value: '9/18/2026' }
      ]
    },
    {
      tab: 'settings',
      title: 'Launch settings',
      fields: [
        {
          id: 'browserPartition',
          label: 'Browser cache',
          value:
            typeof installation.browserPartition === 'string'
              ? installation.browserPartition
              : 'shared',
          editable: true,
          editType: 'select',
          options: [
            { value: 'shared', label: 'Shared' },
            { value: 'unique', label: 'Separate' }
          ],
          tooltip:
            'Controls whether this build shares browser cache (cookies, local storage) with other builds or keeps its own separate cache.'
        },
        {
          id: 'autoDownloadOutputs',
          label: 'Auto-download outputs',
          value: autoDownload,
          editable: true,
          editType: 'boolean',
          refreshSection: true,
          tooltip:
            'Automatically download output files (images, videos) from this remote build to a local directory after each workflow run.'
        },
        ...outputFields
      ]
    }
  ]
}

export function everydayBuilds(machine: PreviewMachine): Installation[] {
  return [
    localBuild(machine, { name: 'ComfyUI' }),
    localBuild(machine, {
      name: 'Video experiments',
      version: 'v0.42.2',
      createdAt: '2026-10-20T08:00:00.000Z',
      lastLaunchedAt: Date.parse('2026-11-09T19:10:00.000Z'),
      statusTag: { style: 'update', label: 'Update available', version: LATEST_STABLE_TAG }
    }),
    cloudBuild()
  ]
}

export const INSTALL_STEPS: ProgressStep[] = [
  { phase: 'download', label: 'Download' },
  { phase: 'extract', label: 'Extract' },
  { phase: 'setup', label: 'Set up environment' },
  { phase: 'update', label: `Get ComfyUI ${LATEST_STABLE_TAG}` }
]

export const APP_CARDS: AppCard[] = [
  {
    id: 'image-upscaler',
    title: 'Image upscaler',
    description: 'Make a small picture four times larger without losing detail.',
    covers: []
  },
  {
    id: 'background-remover',
    title: 'Background remover',
    description: 'Cut a subject out of its background in one step.',
    covers: []
  },
  {
    id: 'sketch-to-image',
    title: 'Sketch to image',
    description: 'Turn a rough drawing into a finished picture.',
    covers: []
  }
]

function catalogWorkflow(
  workflow: Pick<
    CatalogWorkflow,
    | 'id'
    | 'title'
    | 'description'
    | 'canOpenLocal'
    | 'canOpenCloud'
    | 'useCases'
    | 'models'
    | 'badges'
    | 'downloadBytes'
  >
): CatalogWorkflow {
  return {
    thumbnailUrl: null,
    minComfyUIVersion: null,
    hubUrl: `https://comfy.org/hub/workflows/${workflow.id}`,
    longDescription: null,
    author: 'ComfyUI',
    generationType: null,
    uses: null,
    license: null,
    publishedAt: null,
    media: [],
    tutorialUrl: null,
    ...workflow
  }
}

const NO_TAGS = { makes: [], industries: [], runsOn: [], paid: false }

export const HIDDEN_APP_CARDS: HiddenAppCard[] = [
  {
    id: 'sample-app-alpha',
    title: 'Sample app alpha',
    description: 'A made-up app for the preview, with a page to open.',
    covers: [],
    reasons: ['hub_only'],
    page: 'live',
    stage: 'staging',
    tags: { makes: ['picture'], industries: ['marketing'], runsOn: ['cloud'], paid: true }
  },
  {
    id: 'sample-app-beta',
    title: 'Sample app beta',
    description: 'A made-up app for the preview that is off and still a draft.',
    covers: [],
    reasons: ['off', 'draft'],
    page: 'missing',
    stage: 'off',
    tags: NO_TAGS
  },
  {
    id: 'sample-app-gamma',
    title: 'Sample app gamma',
    description: 'A made-up app for the preview that is on the Apps tab.',
    covers: [],
    reasons: [],
    page: 'live',
    stage: 'production',
    tags: { makes: ['video'], industries: ['vfx'], runsOn: ['cloud', 'local'], paid: false }
  },
  {
    id: 'sample-app-delta',
    title: 'Sample app delta',
    description: 'A made-up app for the preview with no page yet and a draft page to open.',
    covers: [],
    reasons: ['off'],
    page: 'missing',
    stage: 'test',
    tags: { makes: ['picture', 'video'], industries: [], runsOn: ['cloud'], paid: false },
    opens: 'draft'
  },
  {
    id: 'sample-app-epsilon',
    title: 'Sample app epsilon',
    description: 'A made-up app for the preview that is only on the Hub.',
    covers: [],
    reasons: ['hub_only'],
    page: 'missing',
    stage: 'off',
    tags: NO_TAGS,
    opens: 'hub'
  }
]

export const SAMPLE_DRAFT_QUESTION: DraftAppRequest = {
  kind: 'ask',
  appId: 'draft-pr1-sample-app-delta-0a1b2c3d',
  token: 'sample-question',
  title: 'Open a draft app from comfy-website-preview-pr-1.vercel.app?',
  message: '"Sample app delta". It is not published, and it runs with your Comfy Cloud account.'
}

const USES_CREDITS_BADGE: AppBadge = {
  id: 'uses-credits',
  style: 'chip',
  text: { en: 'Uses credits' },
  description: { en: "Runs on a partner's servers and costs Comfy credits" }
}

const PRO_BADGE: AppBadge = { id: 'pro', style: 'crown', text: { en: 'Pro' } }

const NEW_BADGE: AppBadge = { id: 'new', style: 'label', text: { en: 'New' } }

export const HOME_WORKFLOWS: CatalogWorkflow[] = [
  catalogWorkflow({
    id: 'text-to-image',
    title: 'Text to image',
    description: 'Describe a picture and generate it.',
    canOpenLocal: true,
    canOpenCloud: true,
    useCases: ['generate-images'],
    models: ['Flux'],
    badges: [PRO_BADGE],
    downloadBytes: 22_200_000_000
  }),
  catalogWorkflow({
    id: 'image-to-video',
    title: 'Image to video',
    description: 'Bring a still picture to life.',
    canOpenLocal: false,
    canOpenCloud: true,
    useCases: ['generate-video'],
    models: ['LTX-2.3'],
    badges: [USES_CREDITS_BADGE]
  })
]

export function localAssets(): AssetSummary[] {
  return ['harbor-at-dusk.png', 'paper-crane.png', 'studio-portrait.png'].map((name, index) => ({
    id: `asset-${index + 1}`,
    name,
    kind: 'image',
    sizeBytes: (index + 2) * 1024 * 1024,
    createdAt: `2026-11-1${index}T10:00:00.000Z`,
    mimeType: 'image/png',
    tags: [],
    previewUrl: null,
    thumbnailUrl: null,
    width: 1024,
    height: 1024,
    durationSeconds: null
  }))
}

const FOLDERED_FILES: { at: string[]; name: string; hue: number }[] = [
  { at: [], name: 'forest-study.png', hue: 140 },
  { at: [], name: 'quick-sketch.png', hue: 30 },
  { at: ['2026-11'], name: 'harbor-at-dusk.png', hue: 210 },
  { at: ['2026-11'], name: 'paper-crane.png', hue: 0 },
  { at: ['2026-11', 'drafts'], name: 'draft-01.png', hue: 260 },
  { at: ['2026-11', 'final'], name: 'hero-shot.png', hue: 45 },
  { at: ['2026-11', 'final', 'print'], name: 'poster-a2.png', hue: 320 },
  { at: ['client-acme'], name: 'logo-pass.png', hue: 180 },
  { at: ['client-acme', 'campaign'], name: 'banner-wide.png', hue: 100 },
  { at: ['portraits'], name: 'studio-portrait.png', hue: 15 }
]

function swatch(hue: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 55% 58%)"/><stop offset="1" stop-color="hsl(${(hue + 50) % 360} 45% 22%)"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/><circle cx="360" cy="150" r="70" fill="hsl(${hue} 80% 85% / 0.55)"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

export function folderedOutputRoot(machine: PreviewMachine): string {
  const separator = machine.platform === 'win32' ? '\\' : '/'
  return [joinPath(machine, 'ComfyUI'), 'output'].join(separator)
}

export function folderedAssets(machine: PreviewMachine): AssetSummary[] {
  const separator = machine.platform === 'win32' ? '\\' : '/'
  return FOLDERED_FILES.map(({ at, name, hue }, index) => ({
    id: [folderedOutputRoot(machine), ...at, name].join(separator),
    name,
    kind: 'image',
    sizeBytes: (index + 2) * 1024 * 1024,
    createdAt: `2026-11-${String(20 - index).padStart(2, '0')}T10:00:00.000Z`,
    mimeType: 'image/png',
    tags: [],
    previewUrl: swatch(hue),
    thumbnailUrl: swatch(hue),
    width: 1024,
    height: 1024,
    durationSeconds: null
  }))
}

export const UPDATE_FROM_TAG = 'v0.46.1'
export const UPDATE_TO_TAG = 'v0.46.3'

export function standaloneUpdateConfirm(): ConfirmDef {
  const t = i18n.global.t
  return {
    title: t('standalone.updateConfirmTitleTo', { version: UPDATE_TO_TAG }),
    message: t('standalone.updateConfirmVersionChange', {
      installed: `**${UPDATE_FROM_TAG}**`,
      latest: `**${UPDATE_TO_TAG}**`
    }),
    note: t('standalone.updateSnapshotUndoHint')
  }
}

export function managedBuildUpdateConfirm(): ConfirmDef {
  const t = i18n.global.t
  return {
    title: t('comfybuilder.updateConfirmTitle'),
    message: t('comfybuilder.updateConfirmMessage', {
      from: `**${UPDATE_FROM_TAG}**`,
      to: `**${UPDATE_TO_TAG}**`
    }),
    note: t('comfybuilder.updateConfirmInfo'),
    confirmLabel: t('comfybuilder.updateNow')
  }
}

export function buildWithUpdate(
  machine: PreviewMachine,
  confirm: ConfirmDef
): {
  installation: Installation
  sections: DetailSection[]
} {
  const t = i18n.global.t
  const installation = localBuild(machine, {
    name: 'ComfyUI',
    version: UPDATE_FROM_TAG,
    statusTag: { style: 'update', label: 'Update available', version: UPDATE_TO_TAG }
  })
  const update: ActionDef = {
    id: 'update-comfyui',
    label: t('standalone.updateNow'),
    style: 'primary',
    enabled: true,
    showProgress: true,
    cancellable: true,
    progressTitle: t('standalone.updatingTitle', { version: UPDATE_TO_TAG }),
    data: { channel: 'stable', isDowngrade: false },
    confirm
  }
  const channel: DetailField = {
    id: 'updateChannel',
    label: t('standalone.updateChannel'),
    editType: 'channel-cards',
    value: 'stable',
    options: [
      {
        value: 'stable',
        label: 'Stable',
        data: {
          installedVersion: UPDATE_FROM_TAG,
          latestVersion: UPDATE_TO_TAG,
          updateAvailable: true,
          actions: [update]
        }
      }
    ]
  }
  return { installation, sections: [{ tab: 'update', fields: [channel] }] }
}

export const EXPLORE_WORKFLOWS: CatalogWorkflow[] = [
  {
    id: '0abf9ea8-7597-46f9-87e8-e38b0d94604a',
    title: 'Upscale and restore detail',
    description: 'Enlarge an image and restore fine detail with SeedVR2.',
    thumbnailUrl: sampleMedia('upscale-and-restore.webp'),
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: '0.3.66',
    hubUrl: 'https://comfy.org/hub/workflows/upscale-and-restore',
    longDescription: null,
    author: 'ComfyUI',
    generationType: 'edit-images',
    useCases: ['edit-images', 'upscale-and-restore'],
    models: ['SeedVR2'],
    uses: 3100,
    license: 'open-source',
    publishedAt: null,
    makes: 'picture',
    collection: { title: 'Image Tools', useCase: false },
    downloadBytes: 8_200_000_000,
    media: [
      {
        url: sampleMedia('upscale-and-restore-result.webp'),
        kind: 'image',
        width: 1280,
        height: 726
      },
      {
        url: sampleMedia('upscale-and-restore.webp'),
        kind: 'image',
        width: 960,
        height: 544
      }
    ],
    tutorialUrl: null,
    badges: [PRO_BADGE]
  },
  {
    id: '7f3360b0-367b-436c-a496-e04d12f39ead',
    title: 'Change a material',
    description: 'Try a new fabric, texture, or finish on an object using a material reference.',
    thumbnailUrl: sampleMedia('change-material.webp'),
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: '0.16.4',
    hubUrl: 'https://comfy.org/hub/workflows/change-material',
    longDescription: null,
    author: 'ComfyUI',
    generationType: 'edit-images',
    useCases: ['edit-images', 'product-fashion-and-ads'],
    models: ['Qwen-Image-Edit'],
    uses: 15861,
    license: 'open-source',
    publishedAt: null,
    makes: 'picture',
    collection: { title: 'Product & Ads', useCase: true },
    downloadBytes: 26_700_000_000,
    media: [
      {
        url: sampleMedia('change-material-result.webp'),
        kind: 'image',
        width: 1280,
        height: 1280
      },
      {
        url: sampleMedia('change-material-input.webp'),
        kind: 'image',
        width: 1280,
        height: 692
      },
      {
        url: sampleMedia('change-material-reference.webp'),
        kind: 'image',
        width: 1280,
        height: 692
      }
    ],
    tutorialUrl: null,
    badges: [NEW_BADGE]
  },
  {
    id: 'ad14ae6d-f3b8-464c-a88e-d768f799c242',
    title: 'Edit a selected region',
    description: 'Use an image, mask, and instruction to replace only the selected area.',
    thumbnailUrl: sampleMedia('edit-selected-region.webp'),
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: '0.3.64',
    hubUrl: 'https://comfy.org/hub/workflows/edit-selected-region',
    longDescription: null,
    author: 'ComfyUI',
    generationType: 'edit-images',
    useCases: ['edit-images'],
    models: ['FLUX.1 Fill'],
    uses: 2400,
    license: 'open-source',
    publishedAt: null,
    makes: 'picture',
    collection: { title: 'Image Tools', useCase: false },
    downloadBytes: 23_800_000_000,
    media: [
      {
        url: sampleMedia('edit-selected-region-result.webp'),
        kind: 'image',
        width: 1024,
        height: 1024
      },
      {
        url: sampleMedia('edit-selected-region-input.webp'),
        kind: 'image',
        width: 960,
        height: 960
      }
    ],
    tutorialUrl: null
  },
  {
    id: 'ae574655-5f6e-44c4-bd2a-cb8aa4dbbbc9',
    title: 'Turn an image into a video',
    description: 'Bring a still image to life by describing how it moves.',
    thumbnailUrl: sampleMedia('image-to-video.webp'),
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: '0.22.0',
    hubUrl: 'https://comfy.org/hub/workflows/image-to-video',
    longDescription: null,
    author: 'ComfyUI',
    generationType: 'animate-images',
    useCases: ['generate-video'],
    models: ['LTX-2.3'],
    uses: 17173,
    license: 'open-source',
    publishedAt: null,
    makes: 'video',
    collection: { title: 'Video', useCase: false },
    downloadBytes: 47_200_000_000,
    media: [
      {
        url: sampleMedia('image-to-video-result.mp4'),
        kind: 'video',
        width: 720,
        height: 396
      },
      {
        url: sampleMedia('image-to-video-input.webp'),
        kind: 'image',
        width: 350,
        height: 350
      }
    ],
    tutorialUrl: null
  },
  {
    id: 'bb82a512-a81c-45aa-8045-d3cd34045035',
    title: 'Copy movement from a video',
    description: 'Use a driving video to animate the character in your reference image.',
    thumbnailUrl: sampleMedia('motion-transfer.webp'),
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: '0.13.0',
    hubUrl: 'https://comfy.org/hub/workflows/motion-transfer',
    longDescription: null,
    author: 'ComfyUI',
    generationType: 'animate-images',
    useCases: ['animate-characters', 'vfx-and-motion-transfer'],
    models: ['Wan Animate'],
    uses: 5200,
    license: 'open-source',
    publishedAt: null,
    makes: 'video',
    collection: { title: 'Character & Fashion', useCase: true },
    downloadBytes: 38_000_000_000,
    media: [
      {
        url: sampleMedia('motion-transfer-result.mp4'),
        kind: 'video',
        width: 720,
        height: 638
      },
      {
        url: sampleMedia('motion-transfer.webp'),
        kind: 'image',
        width: 956,
        height: 848
      }
    ],
    tutorialUrl: null
  },
  {
    id: '14b7e1d5-4969-4f70-ba14-106447e9527d',
    title: 'Create a video from references',
    description:
      'Combine two reference images into a video with consistent subjects and a scene you describe.',
    thumbnailUrl: sampleMedia('video-from-references.webp'),
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: '0.33.0',
    hubUrl: 'https://comfy.org/hub/workflows/video-from-references',
    longDescription: null,
    author: 'ComfyUI',
    generationType: 'generate-videos',
    useCases: ['generate-video'],
    models: ['MiniMax H3'],
    uses: 6582,
    license: 'partner',
    publishedAt: null,
    makes: 'video',
    collection: { title: 'Video', useCase: false },
    media: [
      {
        url: sampleMedia('video-from-references-result.mp4'),
        kind: 'video',
        width: 720,
        height: 400
      },
      {
        url: sampleMedia('video-from-references-reference.mp4'),
        kind: 'video',
        width: 720,
        height: 402
      }
    ],
    tutorialUrl: null
  },
  {
    id: '42054f11-7d38-4d2d-a154-f08c5c803ff4',
    title: 'Upscale a video',
    description: 'Increase video resolution and restore detail across the clip.',
    thumbnailUrl: sampleMedia('upscale-video.webp'),
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: '0.28.0',
    hubUrl: 'https://comfy.org/hub/workflows/upscale-video',
    longDescription: null,
    author: 'ComfyUI',
    generationType: 'edit-videos',
    useCases: ['upscale-and-restore', 'edit-video'],
    models: ['SeedVR2'],
    uses: 1800,
    license: 'open-source',
    publishedAt: null,
    makes: 'video',
    collection: { title: 'Video Tools', useCase: false },
    downloadBytes: 9_100_000_000,
    media: [
      {
        url: sampleMedia('upscale-video-result.mp4'),
        kind: 'video',
        width: 540,
        height: 720
      },
      {
        url: sampleMedia('upscale-video-input.webp'),
        kind: 'image',
        width: 350,
        height: 350
      }
    ],
    tutorialUrl: null
  },
  {
    id: '4affe198-2de1-4313-943e-95fe75686718',
    title: 'Extend an image’s borders',
    description: 'Add space around an image and describe what should appear beyond its edges.',
    thumbnailUrl: sampleMedia('extend-image-borders.webp'),
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: '0.3.64',
    hubUrl: 'https://comfy.org/hub/workflows/extend-image-borders',
    longDescription: null,
    author: 'ComfyUI',
    generationType: 'edit-images',
    useCases: ['edit-images'],
    models: ['FLUX.1 Fill'],
    uses: 900,
    license: 'open-source',
    publishedAt: null,
    makes: 'picture',
    collection: { title: 'Image', useCase: false },
    downloadBytes: 23_800_000_000,
    media: [
      {
        url: sampleMedia('extend-image-borders-result.webp'),
        kind: 'image',
        width: 1280,
        height: 1000
      },
      {
        url: sampleMedia('extend-image-borders-input.webp'),
        kind: 'image',
        width: 400,
        height: 400
      }
    ],
    tutorialUrl: null
  }
]

function previewNode(
  id: number,
  type: string,
  pos: [number, number],
  slots: {
    inputs?: [string, string][]
    outputs?: [string, string][]
    widgets?: [string, unknown][]
  }
): Record<string, unknown> {
  const widgets = slots.widgets ?? []
  return {
    id,
    type,
    pos,
    size: [
      220,
      40 +
        Math.max(slots.inputs?.length ?? 0, slots.outputs?.length ?? 0) * 20 +
        widgets.length * 22
    ],
    inputs: [
      ...(slots.inputs ?? []).map(([name, type]) => ({ name, type, link: null })),
      ...widgets.map(([name]) => ({ name, type: 'COMBO', widget: { name }, link: null }))
    ],
    outputs: (slots.outputs ?? []).map(([name, type]) => ({ name, type, links: [] })),
    widgets_values: widgets.map(([, value]) => value)
  }
}

export const WORKFLOW_NEEDS: CatalogWorkflowNeeds = {
  graph: {
    nodes: [
      previewNode(1, 'CheckpointLoaderSimple', [0, 0], {
        outputs: [
          ['MODEL', 'MODEL'],
          ['CLIP', 'CLIP'],
          ['VAE', 'VAE']
        ],
        widgets: [['ckpt_name', 'ltx-2.3-22b-dev-fp8']]
      }),
      previewNode(2, 'LoadImage', [0, 200], {
        outputs: [['IMAGE', 'IMAGE']],
        widgets: [['image', 'egyptian_queen.png']]
      }),
      previewNode(3, 'CLIPTextEncode', [300, 0], {
        inputs: [['clip', 'CLIP']],
        outputs: [['CONDITIONING', 'CONDITIONING']],
        widgets: [['text', 'She turns toward the camera']]
      }),
      previewNode(4, 'LTXVImgToVideo', [300, 180], {
        inputs: [
          ['vae', 'VAE'],
          ['image', 'IMAGE']
        ],
        outputs: [['LATENT', 'LATENT']],
        widgets: [
          ['width', 1280],
          ['height', 720],
          ['length', 121]
        ]
      }),
      previewNode(5, 'KSampler', [600, 40], {
        inputs: [
          ['model', 'MODEL'],
          ['positive', 'CONDITIONING'],
          ['latent_image', 'LATENT']
        ],
        outputs: [['LATENT', 'LATENT']],
        widgets: [
          ['steps', 8],
          ['cfg', 1],
          ['sampler_name', 'euler']
        ]
      }),
      previewNode(6, 'VAEDecode', [900, 60], {
        inputs: [
          ['samples', 'LATENT'],
          ['vae', 'VAE']
        ],
        outputs: [['IMAGE', 'IMAGE']]
      }),
      previewNode(7, 'SaveVideo', [1180, 60], {
        inputs: [['images', 'IMAGE']],
        widgets: [['filename_prefix', 'ltx']]
      })
    ],
    links: [
      [1, 1, 0, 5, 0, 'MODEL'],
      [2, 1, 1, 3, 0, 'CLIP'],
      [3, 1, 2, 4, 0, 'VAE'],
      [4, 2, 0, 4, 1, 'IMAGE'],
      [5, 3, 0, 5, 1, 'CONDITIONING'],
      [6, 4, 0, 5, 2, 'LATENT'],
      [7, 5, 0, 6, 0, 'LATENT'],
      [8, 1, 2, 6, 1, 'VAE'],
      [9, 6, 0, 7, 0, 'IMAGE']
    ]
  },
  models: [
    {
      filename: 'ltx-2.3-22b-dev-fp8.safetensors',
      directory: 'checkpoints',
      sizeBytes: 29_145_431_166
    },
    {
      filename: 'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
      directory: 'loras',
      sizeBytes: 2_741_024_390
    },
    {
      filename: 'ltx-2.3-spatial-upscaler-x2-1.1.safetensors',
      directory: 'latent_upscale_models',
      sizeBytes: 995_743_560
    },
    {
      filename: 'gemma_3_12B_it_fp4_mixed.safetensors',
      directory: 'text_encoders',
      sizeBytes: 9_447_702_218
    }
  ],
  inputs: [
    {
      filename: 'egyptian_queen.png',
      mediaType: 'image',
      sizeBytes: 1_482_306,
      previewUrl:
        'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/input/egyptian_queen.png'
    }
  ],
  inputs3d: 0,
  missingByBuild: {
    'inst-comfyui': [],
    'inst-video-experiments': [
      'checkpoints/ltx-2.3-22b-dev-fp8.safetensors',
      'text_encoders/gemma_3_12B_it_fp4_mixed.safetensors'
    ]
  },
  missingInputsByBuild: {
    'inst-comfyui': [],
    'inst-video-experiments': ['egyptian_queen.png']
  }
}

import { computed, reactive, watch } from 'vue'
import { go, goIn, proto, requireLogin, toast } from './useProto'
import { APPS } from './mock'
import { can } from './milestones'
import { onHubPage } from './mar/apps/appPage'
import { PROD_APPS, prodId, prodThumbId } from './mar/apps/prodApps'
import { BRAND_KITS, newTheme, THEMES, themeFromWords, type AppTheme } from './appTheme'

/**
 * Comfy Apps (Milestone 10, the Agent lens): how a creator turns a workflow
 * into an app that other people run from a link. Concept A: apps are a
 * library (My apps · Shared with me), and each app has one page and one
 * URL; its share settings decide what each person can do there.
 *
 * The creator journey is one conversation with the agent: each step is a
 * card in the thread (workflow, inputs, layout, try it, publish, share).
 *
 * Agents prepare. People publish: access and money always need a click.
 */

const KEY = 'comfy.design.apps'
const saved = ((): {
  tabs?: string[]
  front?: string
  added?: string[]
  preview?: Record<string, PreviewAs>
} => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '{}')
  } catch {
    return {}
  }
})()

export const appsProto = reactive({
  /** Apps open in tabs in the title bar (app ids), and the one in front
   *  ('' = the launcher or a build is in front). */
  tabs: (saved.tabs ?? []) as string[],
  front: saved.front ?? '',
  /** Explore apps added to the library (ids). */
  added: (saved.added ?? []) as string[],
  /** Tabs the creator is previewing as someone else (app id -> who). */
  preview: (saved.preview ?? {}) as Record<string, PreviewAs>
})
watch(
  () => appsProto,
  (s) => sessionStorage.setItem(KEY, JSON.stringify(s)),
  { deep: true }
)

// --- Workflows a creator can start from ------------------------------------

export interface SourceWorkflow {
  name: string
  thumbId: string
  nodes: number
  settings: number
  model: string
  lastRun: string
}

export const SOURCES: SourceWorkflow[] = [
  {
    name: 'product-relight-studio',
    thumbId: 'template_product_placement~product-relight-studio',
    nodes: 9,
    settings: 31,
    model: 'Flux 2 dev',
    lastRun: '2 days ago'
  },
  {
    name: 'packshot-clean',
    thumbId: 'api_google_nano_banana2_image_edit~packshot-clean',
    nodes: 6,
    settings: 18,
    model: 'Nano Banana 2',
    lastRun: 'Last week'
  },
  {
    name: 'seasonal-scenes',
    thumbId: 'image_flux2~seasonal-scenes',
    nodes: 11,
    settings: 40,
    model: 'Flux 2 dev',
    lastRun: 'Sep 30'
  },
  {
    name: 'spin-video',
    thumbId: 'video_ltx2_5_i2v~spin-video',
    nodes: 8,
    settings: 27,
    model: 'LTX 2.5',
    lastRun: 'Sep 12'
  }
]

// --- Apps --------------------------------------------------------------------

export type FieldKind = 'image' | 'text' | 'choice' | 'count'
export interface Field {
  id: string
  label: string
  kind: FieldKind
  /** Where it comes from in the graph. */
  node: string
  /** Shown to people, or locked to its value. */
  on: boolean
  options?: string[]
  placeholder?: string
  /** How the editor shows it when a plain field won't do, as in the hub
   *  apps' own panels: a list, a number with its unit, on or off, a seed. */
  control?: 'select' | 'number' | 'switch' | 'seed'
  /** Where it starts, when that isn't the first option. */
  value?: string
  min?: number
  max?: number
  step?: number
  unit?: string
  /** A line under it: what a clip should be, say. */
  hint?: string
  /** A picture, or a clip. */
  accept?: 'image' | 'video'
  /** The panel section it sits under, as on the hub. */
  group?: string
}

export interface Person {
  name: string
  email: string
  role: 'Owner' | 'Can edit' | 'Can run'
}

export interface Run {
  who: string
  when: string
  cost: number
  paidBy: string
}

/** How the app looks: inputs left, inputs right, or a prompt bar at the
 *  bottom with the result in the center (like an agent's composer). */
export type AppLayout = 'left' | 'right' | 'bottom'
export type LayoutChoice = AppLayout | 'custom'
export const LAYOUTS: { id: AppLayout; label: string; hint: string }[] = [
  { id: 'left', label: 'Inputs left', hint: 'A panel of inputs, results on the right' },
  { id: 'right', label: 'Inputs right', hint: 'Results first, the panel on the right' },
  { id: 'bottom', label: 'Prompt bar', hint: 'Results in the center, inputs in a bar below' }
]
export const layoutLabel = (id: AppLayout): string => LAYOUTS.find((l) => l.id === id)!.label

export interface LibApp {
  id: string
  name: string
  blurb: string
  thumbId: string
  owner: string
  group: 'yours' | 'team' | 'shared'
  state: 'draft' | 'live'
  /** The whole workspace can run it (team credits pay). */
  team: boolean
  /** Anyone with the link can run it. */
  link: boolean
  people: Person[]
  /** Who pays when people outside the team run it. */
  payer: 'each' | 'you'
  freeRuns: number
  cap: number
  spent: number
  noAccount: boolean
  /** Dollars per run, at cost. */
  cost: number
  runs: number
  updated: string
  version: number
  unpublished: boolean
  fields: Field[]
  layout: AppLayout
  /** How it looks to the people who use it (appTheme.ts). */
  theme: AppTheme
  slug: string
  history: Run[]
}

/** The rest of the workflow's settings: locked unless the creator adds
 *  them. A real workflow has dozens; the agent shows the top few. */
const LOCKED: [string, string][] = [
  ['Seed', 'KSampler #8'],
  ['Steps', 'KSampler #8'],
  ['CFG', 'KSampler #8'],
  ['Sampler', 'KSampler #8'],
  ['Scheduler', 'KSampler #8'],
  ['Denoise', 'KSampler #8'],
  ['Negative prompt', 'Prompt #7'],
  ['Width', 'Empty Latent #5'],
  ['Height', 'Empty Latent #5'],
  ['LoRA strength', 'Relight LoRA #4'],
  ['LoRA clip strength', 'Relight LoRA #4'],
  ['Model', 'Load Checkpoint #1'],
  ['VAE', 'Load VAE #2'],
  ['CLIP', 'Dual CLIP Loader #11'],
  ['Guidance', 'Flux Guidance #13'],
  ['Max shift', 'Model Sampling #14'],
  ['Base shift', 'Model Sampling #14'],
  ['Upscale method', 'Upscale #15'],
  ['Upscale by', 'Upscale #15'],
  ['Crop', 'Image Crop #16'],
  ['Mask blur', 'Mask #17'],
  ['Mask expand', 'Mask #17'],
  ['Background color', 'Composite #18'],
  ['Shadow strength', 'Composite #18'],
  ['File prefix', 'Save Image #9'],
  ['Format', 'Save Image #9'],
  ['Preview', 'Preview #10']
]

const relightFields = (): Field[] => [
  { id: 'photo', label: 'Product photo', kind: 'image', node: 'Load Image #12', on: true },
  {
    id: 'light',
    label: 'Light',
    kind: 'choice',
    node: 'Relight LoRA #4',
    on: true,
    options: ['Softbox', 'Golden hour', 'Hard noon']
  },
  {
    id: 'scene',
    label: 'Scene',
    kind: 'text',
    node: 'Prompt #6',
    on: true,
    placeholder: 'On a marble counter, morning light'
  },
  {
    id: 'count',
    label: 'Images',
    kind: 'count',
    node: 'Batch size #3',
    on: true,
    options: ['1', '2', '4']
  },
  ...LOCKED.map(
    ([label, node], i): Field => ({
      id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-') || `s${i}`,
      label,
      kind: 'text',
      node,
      on: false
    })
  )
]
const simpleFields = (what: string): Field[] => [
  { id: 'photo', label: what, kind: 'image', node: 'Load Image #1', on: true },
  {
    id: 'scene',
    label: 'Describe it',
    kind: 'text',
    node: 'Prompt #2',
    on: true,
    placeholder: 'Optional'
  }
]
const RUNS: Run[] = [
  { who: 'Jane Park', when: '12 min ago', cost: 0.04, paidBy: 'Team credits' },
  { who: 'sam@northwind.co', when: '1 h ago', cost: 0.04, paidBy: 'sam@northwind.co' },
  { who: 'Marcus Lin', when: '3 h ago', cost: 0.08, paidBy: 'Team credits' },
  { who: 'lea@atelier.fr', when: 'Yesterday', cost: 0.04, paidBy: 'You (free run)' }
]

const base = (a: Partial<LibApp> & Pick<LibApp, 'id' | 'name' | 'thumbId'>): LibApp => ({
  blurb: '',
  owner: 'You',
  group: 'yours',
  state: 'live',
  team: false,
  link: false,
  people: [],
  payer: 'each',
  freeRuns: 0,
  cap: 20,
  spent: 0,
  noAccount: false,
  cost: 0.04,
  runs: 0,
  updated: 'Just now',
  version: 1,
  unpublished: false,
  fields: simpleFields('Image'),
  layout: 'left',
  theme: newTheme(),
  slug: a.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  history: [],
  ...a
})

export const LIB = reactive<LibApp[]>([
  base({
    id: 'relight',
    name: 'Product relight',
    blurb: 'Drop a product photo, pick a light. Get studio shots.',
    thumbId: 'template_product_placement~app-product-relight',
    team: true,
    link: true,
    people: [{ name: 'Sam Ortiz', email: 'sam@northwind.co', role: 'Can run' }],
    payer: 'you',
    freeRuns: 3,
    cap: 20,
    spent: 4.2,
    runs: 1284,
    updated: 'Sep 30',
    version: 4,
    fields: relightFields(),
    // Silverside's brand kit, with presets and its own button words.
    theme: newTheme({
      ...BRAND_KITS[0]!.theme,
      kit: 'silverside',
      runLabel: 'Relight it',
      presets: true
    }),
    history: RUNS
  }),
  base({
    id: 'angles',
    name: 'Character angles',
    blurb: 'One character, eight angles.',
    thumbId: 'image_qwen_image_edit_2511~app-character-angles',
    state: 'draft',
    updated: 'Sep 4',
    fields: simpleFields('Character')
  }),
  base({
    id: 'upscale',
    name: '4K upscaler',
    blurb: 'Any render to clean 4K.',
    thumbId: 'utility_seedvr2_image_upscale~app-4k-upscaler',
    team: true,
    runs: 2210,
    cost: 0.02,
    updated: 'Aug 13',
    version: 2,
    unpublished: true,
    fields: simpleFields('Render'),
    history: RUNS.slice(0, 2)
  }),
  base({
    id: 'poster',
    name: 'Poster resizer',
    blurb: 'One poster, every format.',
    thumbId: 'templates_graphic_design_recomposer~app-poster-resizer',
    owner: 'Jane Park',
    group: 'team',
    team: true,
    runs: 640,
    updated: 'Sep 2',
    fields: simpleFields('Poster')
  }),
  base({
    id: 'i2v',
    name: 'Photo to video',
    blurb: 'A still becomes a 5 s clip.',
    thumbId: 'video_ltx2_5_i2v~app-photo-to-video',
    owner: 'Marcus Lin',
    group: 'team',
    team: true,
    cost: 0.31,
    layout: 'right',
    theme: newTheme(THEMES.find((t) => t.id === 'playful')!.theme),
    runs: 412,
    updated: 'Aug 28',
    fields: simpleFields('Photo')
  }),
  base({
    id: 'prop3d',
    name: 'Image to 3D prop',
    blurb: 'A photo of a prop, as a 3D model.',
    thumbId: '3d_pixal3d_trellis2_image_to_model~app-image-to-3d-prop',
    owner: 'Alex Carmoid · Studio Atlas',
    group: 'shared',
    link: true,
    cost: 0.12,
    layout: 'bottom',
    theme: newTheme(THEMES.find((t) => t.id === 'gallery')!.theme),
    runs: 158,
    updated: 'Aug 2',
    fields: simpleFields('Prop photo')
  })
])

/** Apps on Explore: use cases from creators and from Comfy, run by
 *  anyone signed in. Not in your library: you open them as a user. */
export const EXPLORE: { title: string; hint: string; apps: LibApp[] }[] = [
  {
    title: 'Product photos',
    hint: 'Studio shots without a studio',
    apps: [
      hub(
        'x-relight',
        'Product relight',
        'Any product photo, three studio lights.',
        'template_product_placement',
        'Comfy',
        0.04
      ),
      hub(
        'x-reshoot',
        'Reshoot anywhere',
        'Put your product in a new scene.',
        'api_google_nano_banana2_image_edit',
        'Mara Lind',
        0.06
      ),
      hub(
        'x-poster',
        'Poster resizer',
        'One design, every format.',
        'templates_graphic_design_recomposer',
        'Studio Atlas',
        0.03
      )
    ]
  },
  {
    title: 'Video',
    hint: 'Bring a still to life',
    apps: [
      hub(
        'x-i2v',
        'Photo to video',
        'A still becomes a 5 s clip.',
        'video_ltx2_5_i2v',
        'Comfy',
        0.31
      ),
      hub(
        'x-h3',
        'Character in motion',
        'A walk, a turn, a wave.',
        'video_minimax_h3_i2v',
        'Tiger Chen',
        0.44
      ),
      hub(
        'x-wan',
        'Cinemagraph',
        'A loop that moves, a little.',
        'video_wan2_2_14B_i2v',
        'Lumen Lab',
        0.22
      )
    ]
  },
  {
    title: 'Characters and 3D',
    hint: 'From one image to many',
    apps: [
      hub(
        'x-angles',
        'Character angles',
        'One character, eight angles.',
        'image_qwen_image_edit_2511',
        'Jun Park',
        0.05
      ),
      hub(
        'x-3d',
        'Image to 3D prop',
        'A photo of a prop, as a 3D model.',
        '3d_pixal3d_trellis2_image_to_model',
        'Alex Carmoid',
        0.12
      ),
      hub(
        'x-upscale',
        '4K upscaler',
        'Any render to clean 4K.',
        'utility_seedvr2_image_upscale',
        'Comfy',
        0.02
      )
    ]
  }
]
function hub(
  id: string,
  name: string,
  blurb: string,
  thumbId: string,
  owner: string,
  cost: number
): LibApp {
  return base({
    id,
    name,
    blurb,
    thumbId,
    owner,
    group: 'shared',
    link: true,
    cost,
    runs: 1000 + ((id.length * 7919) % 40000),
    fields: id === 'x-relight' ? relightFields() : simpleFields('Image')
  })
}
const EXPLORE_APPS = EXPLORE.flatMap((s) => s.apps)

const describeField = (placeholder: string): Field => ({
  id: 'scene',
  label: 'Describe it',
  kind: 'text',
  node: 'Prompt #2',
  on: true,
  placeholder
})
/** What Home's examples open once apps are in (mar/userStates/examples.ts):
 *  each example as the app, under the name the card gave it. Not listed in
 *  Explore. Costs are samples. */
export const EXAMPLE_APPS: LibApp[] = [
  hub(
    'e-background',
    'Remove a background',
    'A clean cutout in one run.',
    'template_product_placement~start-remove-a-background',
    'Comfy',
    0.02
  ),
  hub(
    'e-video',
    'Turn a photo into video',
    'A still becomes a 5 s clip.',
    'video_ltx2_5_i2v~clip-eye',
    'Comfy',
    0.31
  ),
  hub(
    'e-reshoot',
    'Reshoot your product',
    'Put your product in a new scene.',
    'api_google_nano_banana2_image_edit~app-reshoot-your-product',
    'Comfy',
    0.06
  ),
  hub(
    'e-upscale',
    'Upscale to 4K',
    'Any render to clean 4K.',
    'utility_seedvr2_image_upscale~start-upscale-to-4k',
    'Comfy',
    0.04
  ),
  hub(
    'e-relight',
    'Relight a scene',
    'New light on any scene.',
    'image_z_image_turbo~app-relight-a-scene',
    'Comfy',
    0.04
  )
]

const select = (
  id: string,
  label: string,
  node: string,
  options: string[],
  value: string,
  group?: string
): Field => ({
  id,
  label,
  kind: 'choice',
  node,
  on: true,
  control: 'select',
  options,
  value,
  group
})
const seedField = (node: string): Field => ({
  id: 'seed',
  label: 'Seed',
  kind: 'count',
  node,
  on: true,
  control: 'seed',
  group: 'Advanced'
})
const DIRECTION = 'Direction'

/** What each starter asks for: the settings of its panel on the hub
 *  (comfy.org/hub/apps), in the same order, with the same choices and
 *  where they start. */
const CINEMATIC_FIELDS: Field[] = [
  {
    id: 'mode',
    label: 'Make',
    kind: 'choice',
    node: 'Mode #1',
    on: true,
    options: ['Image', 'Video']
  },
  select(
    'model',
    'Model',
    'Model #2',
    ['Seedream 5.0 Pro', 'Nano Banana Pro', 'GPT Image 2'],
    'Seedream 5.0 Pro'
  ),
  {
    id: 'scene',
    label: 'Scene',
    kind: 'text',
    node: 'Prompt #3',
    on: true,
    placeholder: 'Describe the moment. Who, where, what is happening.'
  },
  {
    id: 'character',
    label: 'Character reference',
    kind: 'image',
    node: 'Load Image #4',
    on: true,
    hint: 'Optional'
  },
  {
    id: 'enhance',
    label: 'AI prompt',
    kind: 'choice',
    node: 'Prompt enhancer #5',
    on: true,
    control: 'switch',
    options: ['On', 'Off']
  },
  select(
    'camera',
    'Camera',
    'Direction #6',
    ['Auto', 'Digital cinema', 'Large format', 'Super 35', '35mm film', '16mm film', 'Handheld'],
    'Large format',
    DIRECTION
  ),
  select(
    'lens',
    'Lens',
    'Direction #6',
    ['Auto', 'Spherical', 'Anamorphic', 'Vintage', 'Macro', 'Tilt-shift'],
    'Anamorphic',
    DIRECTION
  ),
  select(
    'framing',
    'Framing',
    'Direction #6',
    [
      'Auto',
      'Extreme wide',
      'Wide',
      'Medium',
      'Close-up',
      'Extreme close-up',
      'Over the shoulder',
      'Low angle'
    ],
    'Medium',
    DIRECTION
  ),
  select(
    'light',
    'Light',
    'Direction #6',
    [
      'Auto',
      'Golden hour',
      'Overcast',
      'Blue hour',
      'Practical night',
      'Neon',
      'Low key',
      'Silhouette'
    ],
    'Practical night',
    DIRECTION
  ),
  select(
    'film',
    'Film',
    'Direction #6',
    [
      'Auto',
      'Digital clean',
      'Tungsten 500T',
      'Daylight 250D',
      'Black & white 400',
      'Reversal slide',
      'Expired film',
      'Bleach bypass'
    ],
    'Tungsten 500T',
    DIRECTION
  ),
  select(
    'look',
    'Look',
    'Direction #6',
    [
      'Auto',
      'Neo-noir',
      'Western',
      'Science fiction',
      'Period drama',
      'Thriller',
      'Documentary',
      'Road movie'
    ],
    'Neo-noir',
    DIRECTION
  ),
  select(
    'grade',
    'Grade',
    'Direction #6',
    ['Auto', 'Teal and orange', 'Noir', 'Kodachrome', 'Neon night', 'Desert dust', 'Nordic cold'],
    'Teal and orange',
    DIRECTION
  ),
  select(
    'aspect',
    'Aspect ratio',
    'Format #7',
    ['21:9', '16:9', '4:3', '3:2', '2:3', '1:1', '9:16'],
    '16:9',
    'Format'
  ),
  {
    ...select('size', 'Resolution', 'Format #7', ['1K', '2K'], '2K', 'Format'),
    control: undefined
  },
  {
    id: 'count',
    label: 'Takes',
    kind: 'count',
    node: 'Batch size #8',
    on: true,
    options: ['1', '2', '3', '4'],
    group: 'Format'
  }
]

const axis = (
  id: string,
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  unit?: string
): Field => ({
  id,
  label,
  kind: 'count',
  node: 'Camera #2',
  on: true,
  control: 'number',
  value: String(value),
  min,
  max,
  step,
  unit,
  group: 'New camera'
})
const RESHOOT_FIELDS: Field[] = [
  {
    id: 'clip',
    label: 'Your clip',
    kind: 'image',
    node: 'Load Video #1',
    on: true,
    accept: 'video',
    hint: '5–15 seconds, clear subject, no black bars'
  },
  axis('rotation', 'Rotation', -30, -180, 180, 5, '°'),
  axis('tilt', 'Tilt', 15, -45, 45, 5, '°'),
  axis('distance', 'Distance', 1, 0.5, 2, 0.05),
  axis('lens', 'Lens', 50, 20, 120, 5, '°'),
  axis('height', 'Height', 0, -1, 1, 0.05),
  {
    id: 'aim',
    label: "Keep the source camera's aim",
    kind: 'choice',
    node: 'Camera #2',
    on: true,
    control: 'switch',
    options: ['Off', 'On'],
    group: 'New camera'
  },
  {
    id: 'reveal',
    label: 'What the new view reveals',
    kind: 'text',
    node: 'Prompt #3',
    on: true,
    placeholder: 'Optional, e.g. a stone wall behind her, more wheat to the left'
  },
  select(
    'aspect',
    'Aspect ratio',
    'Format #4',
    ['Match source', '16:9', '9:16', '1:1'],
    'Match source',
    'Format'
  ),
  {
    ...select('size', 'Output size', 'Format #4', ['480p', '768p'], '480p', 'Format'),
    control: undefined
  },
  select('sound', 'Sound', 'Audio #5', ['Generated', 'Original audio'], 'Generated', 'Format'),
  seedField('Sampler #6')
]

const OPENJUTSU_FIELDS: Field[] = [
  {
    id: 'clip',
    label: 'Video',
    kind: 'image',
    node: 'Load Video #1',
    on: true,
    accept: 'video',
    hint: 'MP4 or MOV · up to 15 s is used'
  },
  { id: 'photo', label: 'Character image', kind: 'image', node: 'Load Image #2', on: true },
  {
    id: 'direction',
    label: 'Extra direction',
    kind: 'text',
    node: 'Prompt #3',
    on: true,
    placeholder:
      'Optional: add character details or fix the last take, e.g. darker jacket, keep the glasses, less smiling.'
  },
  select(
    'quality',
    'Quality',
    'Resolution #4',
    ['768p · Sharper', '480p · Faster'],
    '768p · Sharper'
  ),
  seedField('Sampler #5')
]

/** The starter apps, first in Explore: the apps on comfy.org, plus Image
 *  Generator as the fourth. Costs are samples. */
export const STARTER_APPS: LibApp[] = [
  {
    ...hub(
      's-cine',
      'Cinematic Studio',
      'Direct your shot like a film set',
      'app~app-cinematic-studio',
      'Comfy',
      0.31
    ),
    fields: CINEMATIC_FIELDS
  },
  {
    ...hub(
      's-reshoot',
      'Re-shoot a video',
      'Re-shoot from any angle',
      'app~app-reshoot-a-video',
      'Comfy',
      0.31
    ),
    fields: RESHOOT_FIELDS
  },
  {
    ...hub(
      's-jutsu',
      'Openjutsu',
      'Swap a character in a video',
      'app~app-openjutsu',
      'Comfy',
      0.31
    ),
    fields: OPENJUTSU_FIELDS
  },
  {
    ...hub(
      's-image',
      'Image Generator',
      'Describe it, get an image',
      'image_z_image_turbo',
      'Comfy',
      0.04
    ),
    fields: [describeField('A ceramic lamp on a linen table')]
  }
]

export const isStarter = (id: string): boolean => STARTER_APPS.some((a) => a.id === id)

export const PROD_LIB_APPS: LibApp[] = PROD_APPS.map((p) => {
  const like = [...EXAMPLE_APPS, ...STARTER_APPS, ...EXPLORE_APPS].find((a) => a.id === p.like)!
  return {
    ...like,
    id: prodId(p.slug),
    name: p.title,
    blurb: p.blurb,
    thumbId: prodThumbId(p.slug),
    slug: p.slug
  }
})

/** Add an Explore app to your library, or take it out. You stay its user:
 *  it opens as the app, never the admin page. */
export const addedApps = computed(() => EXPLORE_APPS.filter((a) => appsProto.added.includes(a.id)))
export const isAdded = (id: string): boolean => appsProto.added.includes(id)
export function toggleAdded(a: LibApp): void {
  // The library needs an account.
  if (!proto.signedIn)
    return requireLogin('Log in to add apps', 'Your apps live in your Comfy account.')
  const i = appsProto.added.indexOf(a.id)
  if (i >= 0) {
    appsProto.added.splice(i, 1)
    const j = APPS.findIndex((x) => x.id === a.id)
    if (j >= 0) APPS.splice(j, 1)
    toast(`Removed ${a.name} from your apps`)
    return
  }
  appsProto.added.push(a.id)
  syncAdded(a)
  toast(`Added ${a.name} to your apps`)
}
// Milestones 9-10 still show the earlier Apps page, which reads APPS.
function syncAdded(a: LibApp): void {
  if (APPS.some((x) => x.id === a.id)) return
  APPS.push({
    id: a.id,
    name: a.name,
    thumbId: a.thumbId,
    owner: a.owner,
    you: false,
    shared: 'everyone',
    updated: 'Just now',
    runs: a.runs,
    envId: 'cloud'
  })
}
EXPLORE_APPS.filter((a) => appsProto.added.includes(a.id)).forEach(syncAdded)

export const libApp = (id: string): LibApp | undefined =>
  LIB.find((a) => a.id === id) ??
  EXPLORE_APPS.find((a) => a.id === id) ??
  STARTER_APPS.find((a) => a.id === id) ??
  EXAMPLE_APPS.find((a) => a.id === id) ??
  PROD_LIB_APPS.find((a) => a.id === id)

/** Who can use it, in one phrase. */
export function accessLabel(a: LibApp): string {
  if (a.link) return 'Anyone with the link'
  if (a.people.length) return a.team ? 'Your team + invited' : 'Invited people'
  if (a.team) return 'Your team'
  return 'Only you'
}
export type AccessKey = 'only-you' | 'team' | 'people' | 'link'
export function accessKey(a: LibApp): AccessKey {
  if (a.link) return 'link'
  if (a.people.length) return 'people'
  return a.team ? 'team' : 'only-you'
}

/** Who pays, in one phrase (creator's view). */
export function payerLabel(a: LibApp): string {
  if (a.state === 'draft') return '—'
  if (!a.link && !a.people.length) return a.team ? 'Team credits' : 'You'
  if (a.payer === 'you') return `You · ${a.freeRuns} free runs`
  return a.team ? 'Team · each outsider' : 'Each person'
}

export const usd = (n: number): string => `$${n.toFixed(2)}`

// --- The creator journey (scripted agent) -----------------------------------

export type Stage =
  | 'idle'
  | 'workflow'
  | 'layout'
  | 'inputs'
  | 'look'
  | 'preview'
  | 'publish'
  | 'live'

export interface Msg {
  id: number
  role: 'user' | 'agent'
  text: string
  steps?: string[]
  shown?: number
  pending?: boolean
  artifact?: Exclude<Stage, 'idle'>
}

export interface Draft {
  name: string
  blurb: string
  thumbId: string
  source: SourceWorkflow
  /** Built by the agent from a prompt (vs. an existing workflow). */
  fresh: boolean
  fields: Field[]
  cost: number
  layout: AppLayout
  theme: AppTheme
  /** A custom layout, as the creator described it ('' = a preset). */
  customLayout: string
  /** The curated theme picked last (Themes), if any. */
  themeId: string
  /** The agent's last description of the look, if any. */
  described: string
}

export const flow = reactive({
  stage: 'idle' as Stage,
  messages: [] as Msg[],
  draft: null as Draft | null,
  /** Who can use it, picked at publish. */
  access: 'only-you' as Exclude<AccessKey, 'people'>,
  /** Publish checks revealed so far; -1 = not publishing. */
  checks: -1,
  appId: '',
  busy: false,
  /** Waiting for the creator to describe a custom layout. */
  describingLayout: false,
  /** In app-builder mode, the creator closed the sidebar (more room). */
  sidebarClosed: false,
  /** From "Create an app" on, the app shows on the right as it is built. */
  split: false,
  /** How many inputs the agent has added so far (the app on the right
   *  grows while the agent picks them). */
  fieldsShown: 99,
  /** Started from milestone 12's Home (its workflow card's Make an app):
   *  the draft is that workflow's, not the relight mock. */
  home: false,
  /** Milestone 12: the try and publish steps say this workflow's facts
   *  (its nodes, the chat's build, credits), not the relight mock's. */
  homeRun: null as null | { nodes: number; build: string; cost: string },
  /** Milestone 12: a look asked for before the Look step, applied there. */
  homeNote: ''
})

export const CHECKS = (d: Draft): string[] =>
  flow.homeRun
    ? [
        `${flow.homeRun.nodes} nodes are on Comfy Cloud`,
        `${d.source.model} is on Comfy Cloud`,
        `Example run passed · 9 s · ${flow.homeRun.cost}`
      ]
    : [
        `${d.source.nodes} nodes are on Comfy Cloud`,
        flow.home
          ? `${d.source.model} is on Comfy Cloud`
          : `${d.source.model} and the relight LoRA are on Comfy Cloud`,
        'Example run passed · 18 s · $0.04'
      ]

let nextId = 1
const say = (m: Omit<Msg, 'id'>): Msg => {
  flow.messages.push({ id: nextId++, ...m })
  return flow.messages[flow.messages.length - 1]!
}

/** Reveal the agent's steps one by one, then finish. */
function think(m: Msg, done: () => void, pace = 450): void {
  flow.busy = true
  m.shown = 0
  const tick = (): void => {
    if ((m.shown ?? 0) < (m.steps?.length ?? 0)) {
      m.shown = (m.shown ?? 0) + 1
      setTimeout(tick, pace)
    } else {
      m.pending = false
      flow.busy = false
      done()
    }
  }
  setTimeout(tick, 300)
}

export function resetFlow(): void {
  flow.stage = 'idle'
  flow.messages = []
  flow.draft = null
  flow.access = 'only-you'
  flow.checks = -1
  flow.appId = ''
  flow.busy = false
  flow.split = false
  flow.describingLayout = false
  flow.fieldsShown = 99
  flow.home = false
  flow.homeRun = null
  flow.homeNote = ''
}

function open(): void {
  proto.mode = 'agent'
  go('agent')
}

/** Start from a sentence: the agent builds the workflow first. */
export function startNew(prompt: string): void {
  resetFlow()
  open()
  say({ role: 'user', text: prompt })
  const source: SourceWorkflow = { ...SOURCES[0]!, name: 'product-lifestyle', lastRun: 'Just now' }
  const m = say({
    role: 'agent',
    text: 'I built **product-lifestyle** and ran it once. It works. Open it in ComfyUI, or make it an app.',
    steps: [
      'Searched 214 templates and your workflows',
      'Picked Flux 2 dev with the relight LoRA',
      'Wired 9 nodes',
      'Test run on Comfy Cloud · 14 s'
    ],
    artifact: 'workflow',
    pending: true
  })
  think(m, () => {
    flow.draft = draftFrom(source, true)
    flow.stage = 'workflow'
  })
}

/** Start from a workflow you already trust. */
/** Milestone 12's Home: its workflow's app (what people change, in its
 *  own words), and no source card to click again. */
export interface HomeAppDraft {
  blurb: string
  fields: Field[]
  /** "the image and the scale". */
  changes: string
}

export function startFrom(source: SourceWorkflow, opts: { home?: HomeAppDraft } = {}): void {
  resetFlow()
  open()
  say({ role: 'user', text: `Make an app from ${source.name}` })
  const home = opts.home
  if (home) {
    // Home's Make an app was the click: one turn, straight to the layout,
    // the app on the right from the start.
    flow.split = true
    const m = say({
      role: 'agent',
      text: `I read **${source.name}**. Your graph stays as it is. **Pick a layout.** The app on the right shows it. You can change it later.`,
      steps: [
        `Read ${source.nodes} nodes · found 1 output: Save Image`,
        `Chose what people can change: ${home.changes}`,
        'Made a first version'
      ],
      artifact: 'layout',
      pending: true
    })
    flow.home = true
    flow.draft = {
      ...draftFrom(source, false),
      name: source.name,
      blurb: home.blurb,
      fields: home.fields
    }
    think(m, () => (flow.stage = 'layout'))
    return
  }
  const m = say({
    role: 'agent',
    text: `I read **${source.name}**. Your graph stays as it is. I only choose what people can change.`,
    steps: [
      `Read ${source.nodes} nodes and ${source.settings} settings`,
      'Found 1 output: Save Image'
    ],
    artifact: 'workflow',
    pending: true
  })
  think(m, () => {
    flow.draft = draftFrom(source, false)
    flow.stage = 'workflow'
  })
}

/** From a workflow card elsewhere in the launcher. */
export function startFromName(name: string, thumbId: string): void {
  const known = SOURCES.find((s) => s.name === name)
  startFrom(known ?? { ...SOURCES[0]!, name, thumbId, lastRun: 'Recently' })
}

function draftFrom(source: SourceWorkflow, fresh: boolean): Draft {
  return {
    name: 'Studio relight',
    blurb: 'Drop a product photo, pick a light. Get a studio shot.',
    thumbId: source.thumbId,
    source,
    fresh,
    fields: relightFields(),
    cost: 0.04,
    layout: 'left',
    theme: newTheme({ runLabel: 'Relight it', presets: true }),
    customLayout: '',
    themeId: 'studio',
    described: ''
  }
}

/** Layout first: the app appears on the right, in the picked layout. */
function askLayout(): void {
  flow.split = true
  const m = say({
    role: 'agent',
    text: '**Pick a layout.** The app on the right shows it. You can change it later.',
    steps: ['Read 1 output: Save Image', 'Made a first version'],
    artifact: 'layout',
    pending: true
  })
  think(m, () => (flow.stage = 'layout'))
}

/** App-builder mode: the sidebar closes and the app opens beside the
 *  chat. Exit keeps the chat and the draft; you can come back to it. */
export function exitBuilder(): void {
  flow.split = false
}
export function enterBuilder(): void {
  if (flow.draft && flow.stage !== 'workflow') flow.split = true
}
/** In app-builder mode the sidebar stays open; the creator can close it
 *  for more room (and open it again). */
export const building = computed(
  () => flow.split && flow.sidebarClosed && proto.mode === 'agent' && proto.page === 'agent'
)
export function toggleSidebar(): void {
  flow.sidebarClosed = !flow.sidebarClosed
}

/** A preset layout from the app's header: it replaces a custom one. */
export function setLayout(id: AppLayout): void {
  const d = flow.draft
  if (!d) return
  d.layout = id
  d.customLayout = ''
  flow.describingLayout = false
}
/** Custom layout: the agent asks for it in words. Like the look, the
 *  result is built from Comfy's own parts (no creator code on the page). */
export function askCustomLayout(): void {
  if (!flow.draft || flow.busy) return
  flow.describingLayout = true
  say({
    role: 'agent',
    text: '**Describe the layout.** For example: “a big result on top, the photo and the light picker side by side under it”.'
  })
}
function describeLayout(text: string): void {
  const d = flow.draft!
  const low = text.toLowerCase()
  d.layout = /bottom|bar|chat|composer|under|below/.test(low)
    ? 'bottom'
    : /right/.test(low)
      ? 'right'
      : 'left'
  d.customLayout = text
  flow.describingLayout = false
  const m = say({
    role: 'agent',
    text: 'Done. I laid it out as you described, with Comfy’s own parts. See the app on the right.',
    steps: ['Read your description', 'Placed the inputs and the result'],
    pending: true
  })
  // The first time, it moves on to the inputs, like a preset pick.
  think(m, () => flow.stage === 'layout' && proposeInputs())
}

/** Pick a layout, then the inputs. */
export function chooseLayout(id: AppLayout): void {
  const d = flow.draft
  if (!d || flow.busy) return
  d.layout = id
  d.customLayout = ''
  // Later, a pick just changes the layout; the first time, it moves on.
  if (flow.stage !== 'layout') return
  say({ role: 'user', text: layoutLabel(id) })
  proposeInputs()
}

/** Inputs: what people change, in plain words. The rest stays locked.
 *  They appear on the app one by one as the agent picks them. */
function proposeInputs(): void {
  const d = flow.draft!
  const n = d.fields.filter((f) => f.on).length
  const m = flow.home
    ? say({
        role: 'agent',
        text: `People change **${n} things**: ${d.fields
          .filter((f) => f.on)
          .map((f) => f.label.toLowerCase())
          .join(', ')}. The rest of the graph stays locked. Uncheck any of them and watch the app.`,
        steps: [
          'Picked the settings people need',
          'Named them in plain words',
          'Set limits from each node’s range'
        ],
        artifact: 'inputs',
        pending: true
      })
    : say({
        role: 'agent',
        text: `People change **4 things**. The other ${d.source.settings - 4} settings stay locked. Check or uncheck any of them and watch the app.`,
        steps: [
          'Picked the settings people need',
          'Named them in plain words',
          'Set limits from each node’s range',
          'Turned the LoRA strength into 3 light presets'
        ],
        artifact: 'inputs',
        pending: true
      })
  flow.fieldsShown = 0
  const grow = (): void => {
    if (flow.fieldsShown >= (flow.home ? n : 4)) return
    flow.fieldsShown++
    setTimeout(grow, 450)
  }
  setTimeout(grow, 400)
  think(m, () => {
    flow.fieldsShown = 99
    flow.stage = 'inputs'
  })
}

/** The look: brand, colors, type. Offered in the thread as a card (its
 *  content depends on the Prototype menu's "Customize"); skippable. */
function askLook(): void {
  const m = say({
    role: 'agent',
    text: '**Now the look.** Pick a brand, colors and type, or skip it. You can change anything later, here or by asking me.',
    artifact: 'look',
    pending: true,
    steps: []
  })
  think(
    m,
    () => {
      flow.stage = 'look'
      // Milestone 12: a look asked for earlier ("Noted: …") lands now,
      // said in this step's own message (its card stays the latest).
      const note = flow.homeNote
      const d = flow.draft
      flow.homeNote = ''
      if (note && d) {
        const { theme, layout } = themeFromWords(note, d.theme)
        d.theme = theme
        if (layout) d.layout = layout
        d.described = note
        m.text = `**Now the look.** I used “${note}”, as you asked. See the app on the right. Change anything here or by asking me, or keep it.`
      }
    },
    200
  )
}

/** "Describe it": anything goes in the words; the look always lands
 *  inside the guardrails (Comfy's own parts, readable contrast). */
export function describeLook(text: string): void {
  const d = flow.draft
  if (!d) return
  const { theme, layout } = themeFromWords(text, d.theme)
  d.theme = theme
  if (layout) d.layout = layout
  d.described = text
  const m = say({
    role: 'agent',
    text: 'Done. Look at the app on the right. Say more, or adjust it above.',
    steps: ['Read your description', 'Matched it to Comfy’s styles', 'Checked contrast and sizes'],
    pending: true
  })
  think(m, () => {})
}

/** The look is set (or skipped): try the app. */
export function finishLook(skipped = false): void {
  if (!flow.draft || flow.busy) return
  if (flow.stage !== 'look') return
  say({ role: 'user', text: skipped ? 'Skip the look' : 'The look is done' })
  tryIt()
}

/** Try it: Cloud checks and one example run. */
function tryIt(): void {
  const run = flow.homeRun
  const m = run
    ? say({
        role: 'agent',
        text: `I ran the example on ${run.build}. Try it on the right. Each run costs about **${run.cost}**.`,
        steps: [`All ${run.nodes} nodes are on ${run.build}`, `Example run · 9 s · ${run.cost}`],
        artifact: 'preview',
        pending: true
      })
    : say({
        role: 'agent',
        text: 'I ran the example on Comfy Cloud. Try it on the right. Each run costs about **$0.04**.',
        steps: [
          'All 9 nodes are on Comfy Cloud',
          'Uploaded the relight LoRA from My Local 1',
          'Example run · 18 s · $0.04'
        ],
        artifact: 'preview',
        pending: true
      })
  think(m, () => (flow.stage = 'preview'))
}

function askPublish(): void {
  const m = say({
    role: 'agent',
    text: 'Ready. **Who can use it?** You choose. I never share an app or spend your credits without your click.',
    artifact: 'publish',
    pending: true,
    steps: []
  })
  think(m, () => (flow.stage = 'publish'), 200)
}

/** Next step of the journey (a button, a suggestion, or "Next"). */
export function next(): void {
  if (flow.busy) return
  switch (flow.stage) {
    case 'workflow':
      return askLayout()
    case 'inputs':
      return askLook()
    case 'preview':
      return askPublish()
    default:
  }
}

/** Publish: the checks run, then the app is live with one link. */
export function publish(onLive?: (id: string) => void): void {
  const d = flow.draft
  if (!d || flow.checks >= 0) return
  flow.checks = 0
  flow.busy = true
  say({
    role: 'user',
    text: `Publish for ${ACCESS_OPTIONS.find((o) => o.value === flow.access)!.label.toLowerCase()}`
  })
  const tick = (): void => {
    if (flow.checks < CHECKS(d).length) {
      flow.checks++
      setTimeout(tick, 650)
      return
    }
    const id = `app-${Date.now()}`
    LIB.unshift(
      base({
        id,
        name: d.name,
        blurb: d.blurb,
        thumbId: d.thumbId,
        team: flow.access !== 'only-you',
        link: flow.access === 'link',
        fields: d.fields,
        layout: d.layout,
        theme: { ...d.theme },
        cost: d.cost,
        slug: d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      })
    )
    flow.appId = id
    flow.stage = 'live'
    flow.busy = false
    say({
      role: 'agent',
      text: `**${d.name}** is live. ${
        flow.access === 'link'
          ? 'Anyone with the link can run it. Each person pays for their own runs.'
          : flow.access === 'team'
            ? 'Everyone in your team can run it. Team credits pay.'
            : 'Only you can run it for now. Share it when you are ready.'
      }`,
      artifact: 'live'
    })
    onLive?.(id)
  }
  setTimeout(tick, 300)
}

export const ACCESS_OPTIONS: {
  value: Exclude<AccessKey, 'people'>
  label: string
  hint: string
}[] = [
  { value: 'only-you', label: 'Only you', hint: 'Try it on Comfy Cloud before anyone else' },
  { value: 'team', label: 'Your team', hint: 'Everyone in Silverside · team credits pay' },
  { value: 'link', label: 'Anyone with the link', hint: 'People sign in to run · each person pays' }
]

/** Free text in the composer: small edits, or the next step. */
/** Free text: the agent changes whatever you ask, at any step - layout,
 *  inputs, the look, the name - and the app on the right follows. When
 *  it is not a change, it moves the first pass on. */
export function send(text: string): void {
  const t = text.trim()
  if (!t || flow.busy) return
  if (flow.stage === 'idle') return startNew(t)
  say({ role: 'user', text: t })
  const d = flow.draft
  if (!d) return next()
  if (flow.describingLayout) return describeLayout(t)
  const low = t.toLowerCase()
  const done: string[] = []

  if (/rename|call it|name it/.test(low)) {
    const name = t
      .split(/rename (?:it )?to|call it|name it/i)[1]
      ?.replace(/["“”]/g, '')
      .trim()
    if (name) {
      d.name = name.charAt(0).toUpperCase() + name.slice(1)
      done.push(`renamed it to **${d.name}**`)
    }
  }
  const layout: AppLayout | undefined = /prompt bar|bottom|chat style/.test(low)
    ? 'bottom'
    : /inputs? (on the )?right|panel right/.test(low)
      ? 'right'
      : /inputs? (on the )?left|panel left/.test(low)
        ? 'left'
        : undefined
  if (layout && layout !== d.layout) {
    d.layout = layout
    done.push(`switched to **${layoutLabel(layout).toLowerCase()}**`)
  }
  for (const f of d.fields) {
    const name = f.label.toLowerCase()
    if (!low.includes(name) && !low.includes(f.id)) continue
    const off = /remove|hide|lock|without|drop/.test(low)
    if (f.on === !off) continue
    f.on = !off
    done.push(`${off ? 'locked' : 'added'} **${f.label}**`)
  }
  if (
    flow.stage === 'look' ||
    /brand|kit|light|dark|color|colour|font|serif|bold|button says|rounded|sharp|playful|editorial|cover/.test(
      low
    )
  ) {
    const before = JSON.stringify(d.theme)
    const { theme } = themeFromWords(t, d.theme)
    if (JSON.stringify(theme) !== before) {
      d.theme = theme
      d.described = t
      done.push('changed the **look**')
    }
  }

  if (done.length) {
    const list = done.join(', ')
    say({
      role: 'agent',
      text: `${list.charAt(0).toUpperCase()}${list.slice(1)}. See the app on the right.`
    })
    return
  }
  if (/publish|share|ship|live/.test(low) && ['inputs', 'look', 'preview'].includes(flow.stage))
    return askPublish()
  if (flow.stage === 'look') return finishLook()
  // Milestone 12 (in the Home chat, driver 11-12): a message is always
  // answered, and keeps the build moving. A later step's request (the look,
  // publishing) is remembered for that step; anything else says what to do.
  if (flow.homeRun && (flow.stage === 'layout' || flow.stage === 'publish')) {
    const later =
      flow.stage === 'layout' &&
      /\b(brand|kit|theme|light|dark|colou?rs?|font|type|serif|bold|rounded|sharp|playful|editorial|cover|look|style)\b/.test(
        low
      )
    if (later) flow.homeNote = t
    say({
      role: 'agent',
      text: later
        ? `Noted: “${t}”. I’ll use it at the **Look** step.`
        : flow.stage === 'layout' && /publish|share|ship|live/.test(low)
          ? 'Noted. I’ll ask who can use it at the **Publish** step. **Pick a layout** to continue.'
          : flow.stage === 'layout'
            ? 'I can’t change that here yet. **Pick a layout** to continue, or tell me what to change about the inputs.'
            : 'I can’t change that here yet. **Publish** it from the card when you’re ready, or tell me what to change.'
    })
    return
  }
  next()
}

export function suggestions(): string[] {
  switch (flow.stage) {
    case 'inputs':
      // Home's workflows have no seed to offer (milestone 12).
      return flow.home ? [] : ['Also let people change the seed']
    case 'look':
      return ['Make it light and editorial', 'Use the Nike brand kit']
    case 'preview':
      return flow.home ? ['Publish it'] : ['Publish it', 'Rename it to Packshot light']
    default:
      return []
  }
}

/** The live app's page, in Create. */
export function openApp(id: string): void {
  // An app's own page comes with the Agent; before that it opens as the app.
  if (proto.milestone < 10) return openAppUrl(id)
  openAppPage(id)
}
/** An app's page: what it does and Run, with Open app for its own tab. */
export function openAppPage(id: string): void {
  // The Hub editor (mar/apps/appPage.ts) opens in a tab of its own.
  const a = libApp(id)
  if (a && can.value.exploreApps && onHubPage(a)) return openAppUrl(id)
  goIn('create', `app:${id}`)
}

// --- Dialogs, shared by every view -------------------------------------------

export const dialogs = reactive({
  /** Publish sheet for the agent's draft. */
  publish: false,
  /** App id whose Share sheet is open. */
  share: '',
  /** Start from a workflow (picker). */
  pick: false
})

export function copyLink(a: LibApp): void {
  toast(`Copied comfy.org/a/${a.slug}`)
}

/** Open app: the app's URL in its own tab, full screen, signed in as
 *  you. Several apps can be open, one per tab. */
export function openAppUrl(id: string): void {
  if (!appsProto.tabs.includes(id)) appsProto.tabs.push(id)
  appsProto.front = id
  delete appsProto.preview[id]
}
/** Close an app's tab; if it was in front, its neighbour comes forward
 *  (or the launcher). */
export function closeAppTab(id: string): void {
  const i = appsProto.tabs.indexOf(id)
  if (i < 0) return
  appsProto.tabs.splice(i, 1)
  delete appsProto.preview[id]
  if (appsProto.front === id) appsProto.front = appsProto.tabs[i] ?? appsProto.tabs[i - 1] ?? ''
}

/**
 * There is no "visitor": one URL, and the share settings decide what each
 * person can do there. To check that, the creator previews the page as
 * someone else, like "Preview as viewer" in Google Docs.
 */
export type PreviewAs = 'link' | 'teammate' | 'outsider' | 'expired'
export const PREVIEWS: { id: PreviewAs; label: string; hint: string }[] = [
  { id: 'link', label: 'Someone with the link', hint: 'Signed out · signs in to run' },
  { id: 'teammate', label: 'A teammate', hint: 'Jane Park, in Silverside' },
  { id: 'outsider', label: 'Someone without access', hint: 'Signed in, not on the list' },
  { id: 'expired', label: 'Someone with an old link', hint: 'Revoked, expired or over the cap' }
]
export const previewLabel = (as: PreviewAs): string =>
  PREVIEWS.find((p) => p.id === as)!
    .label.replace(/^Someone/, 'someone')
    .replace(/^A /, 'a ')
export function previewAs(id: string, as: PreviewAs): void {
  openAppUrl(id)
  appsProto.preview[id] = as
}
export function exitPreview(id: string): void {
  delete appsProto.preview[id]
}

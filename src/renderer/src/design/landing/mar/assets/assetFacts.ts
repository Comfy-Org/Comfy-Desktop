import type { MarAsset } from '../pages/assetsStore'

/**
 * What the asset details view knows about one asset (Better Asset
 * Management PRD, Phase 2): its file, its read-only tags, and what could
 * be recovered from the run that made it. Mock, but deterministic per
 * asset, and honest about gaps: an imported file has no run, an older
 * run's history did not survive a restart, an API node names no model.
 */
export type Availability = 'available' | 'missing' | 'lost'

export interface AssetFacts {
  width?: number
  height?: number
  /** Masonry shape, width / height. */
  ratio: number
  duration?: string
  format: string
  imported: boolean
  tags: string[]
  workflow: Availability
  history: Availability
  metadata: Availability
  /** Read from the run's data: candidates, never proof. */
  prompt?: string
  models: string[]
  /** Node the prompt was found in. */
  promptNode?: string
  negative?: string
  /** The sampler's settings, when the run recorded them. */
  params?: { seed: number; steps: number; cfg: number; sampler: string }
  seconds?: number
  json?: string
  /** Who brought the file in, or "You" for a run you queued; unset when
   *  the build ran it on its own, so the view names the build. */
  uploadedBy?: string
  /** The workflow file the run came from, when the file carries it. */
  workflowName?: string
  embedded: EmbeddedSummary
}

export interface EmbeddedSummary {
  prompts: string[]
  negative?: string
  models: string[]
}

const NO_EMBEDDED: EmbeddedSummary = { prompts: [], models: [] }
const MAX_EMBEDDED_PROMPTS = 6
const MAX_EMBEDDED_MODELS = 10

function embeddedSummary(
  prompts: (string | undefined)[],
  models: string[],
  negative?: string
): EmbeddedSummary {
  return {
    prompts: [...new Set(prompts.filter((p): p is string => !!p))].slice(0, MAX_EMBEDDED_PROMPTS),
    negative,
    models: [...new Set(models)].slice(0, MAX_EMBEDDED_MODELS)
  }
}

const EMBEDDED_PROMPTS: [RegExp, string][] = [
  [
    /actor_ref/,
    'studio portrait of a young woman with short curly hair, grey backdrop, soft key light'
  ],
  [
    /neon_alley/,
    'dolly shot down a rain-soaked neon alley at night, a woman with a clear umbrella'
  ],
  [/alpine_lake/, 'still alpine lake at sunrise, snow peaks mirrored in the water, crisp air'],
  [
    /dancer_smoke/,
    'dancer turning through drifting stage smoke, single hard backlight, slow motion'
  ],
  [/desert_drone/, 'aerial drone pass over red desert dunes at golden hour, long shadows'],
  [/keyframe_astronaut/, 'astronaut standing on a pale moon ridge, earth low on the horizon'],
  [
    /keyframe_forest/,
    'wide establishing shot of a narrow dirt path winding through a misty pine forest at dawn, soft shafts of golden morning light cutting through the fog between tall trunks, dew on the ferns and moss, a lone hiker in a red jacket far in the distance, cinematic composition, shallow depth of field, 35mm film grain, muted greens with warm highlights, ultra detailed, photorealistic'
  ],
  [/krea_street/, 'busy city street after rain, reflections on the asphalt, 35mm film grain'],
  [/lighthouse_storm/, 'lighthouse on a cliff in a storm, waves breaking, lightning in the clouds'],
  [/minimax_eye/, 'extreme close-up of an eye opening, iris in sharp detail'],
  [/night_market/, 'handheld walk through a crowded night market, lanterns and steam'],
  [/surfer_slowmo/, 'surfer cutting through a turquoise wave, spray in slow motion'],
  [/train_window/, 'view from a train window, countryside passing at dusk'],
  [/wok_fire/, 'chef tossing a flaming wok, sparks and oil in the air, warm kitchen light'],
  [/harbor_dawn/, 'fishing harbor at dawn, pink mist over still water, moored boats, gulls']
]
const promptFromName = (name: string, stem: string): string =>
  EMBEDDED_PROMPTS.find(([re]) => re.test(name))?.[1] ??
  `${stem.replace(/[_-]+/g, ' ').trim()}, natural light, sharp focus, high detail`

const hash = (s: string): number => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7)

const IMAGE_SIZES: [number, number][] = [
  [1024, 1024],
  [832, 1216],
  [1216, 832],
  [896, 1152],
  [1536, 1024]
]
const VIDEO_SIZES: [number, number][] = [
  [1280, 720],
  [720, 1280],
  [1024, 1024]
]

const MODELS: Record<string, string[]> = {
  image_z_image_turbo: ['z_image_turbo_bf16.safetensors', 'qwen_3_4b.safetensors'],
  image_krea2_turbo_t2i: ['flux1-krea-dev_fp8_scaled.safetensors'],
  image_flux2: ['flux2_dev_fp8mixed.safetensors', 'mistral_3_small_flux2_fp8.safetensors'],
  image_qwen_image_edit_2511: ['qwen_image_edit_2511_fp8_e4m3fn.safetensors'],
  video_ltx2_5_i2v: ['ltx-2.5-i2v-distilled.safetensors'],
  video_wan2_2_14B_i2v: [
    'wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors',
    'wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors'
  ],
  utility_seedvr2_image_upscale: ['seedvr2_ema_7b_fp16.safetensors']
}

/** Prompts that describe each mock picture, by file name. */
const PROMPTS: [RegExp, string][] = [
  [/hero_shot_00012/, 'portrait of a woman in profile, flowers in her hair, soft pink backdrop'],
  [/hero_shot_00011/, 'young man in a black jacket before a stone palace, overcast light'],
  [/angles/, 'armored mech turnaround sheet, front, side and back, black backdrop'],
  [/terraces_i2v/, 'slow push-in on a black pyramid over a frozen lake, a lone figure'],
  [/wan_portrait/, 'girl in a white dress reading in a meadow, gentle wind, golden light'],
  [/flux_portrait/, 'profile portrait, braided hair, gold hoop earrings, teal sweater'],
  [/upscale_4k/, 'jaguar resting in a jungle clearing, upscaled to 4K'],
  [/^hero_shot/, 'portrait of a woman by a window, golden hour, shallow depth of field'],
  [/fog/, 'low fog over a quiet valley at dawn, muted film tones, wide shot'],
  [/portrait/, 'natural light portrait outdoors, soft focus background, 85mm'],
  [/banner/, 'flowing abstract silk in pastel light, macro, soft gradients']
]

/** People on the team who bring files in. */
const PEOPLE = ['John Doe', 'Maya Chen', 'Luis Ortega', 'Priya Nair', 'Sam Okafor']

/** What a model file does in the run, from its name: a guess, like the rest. */
export function modelRole(file: string): string {
  if (/lora/i.test(file)) return 'LoRA'
  if (/qwen_3|mistral|t5|clip|umt5/i.test(file)) return 'Text encoder'
  if (/vae/i.test(file)) return 'VAE'
  if (/seedvr|upscale|esrgan/i.test(file)) return 'Upscaler'
  return 'Model'
}

const MODEL_GB: Record<string, number> = {
  'z_image_turbo_bf16.safetensors': 12.3,
  'qwen_3_4b.safetensors': 8,
  'flux1-krea-dev_fp8_scaled.safetensors': 11.9,
  'flux2_dev_fp8mixed.safetensors': 35.5,
  'mistral_3_small_flux2_fp8.safetensors': 24,
  'qwen_image_edit_2511_fp8_e4m3fn.safetensors': 20.4,
  'ltx-2.5-i2v-distilled.safetensors': 27.1,
  'wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors': 14.3,
  'wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors': 14.3,
  'seedvr2_ema_7b_fp16.safetensors': 16.5
}
const LOADER_NODE: Record<string, string> = {
  LoRA: 'Load LoRA',
  'Text encoder': 'Load CLIP',
  VAE: 'Load VAE',
  Upscaler: 'Load Upscale Model',
  Model: 'Load Diffusion Model'
}
const gbLabel = (gb: number): string =>
  gb < 1 ? `${Math.round(gb * 1000)} MB` : `${gb.toFixed(1)} GB`

export interface ModelFacts {
  type: string
  size: string
  gb: number
  usedBy: string
}

export function modelFacts(file: string): ModelFacts {
  const role = modelRole(file)
  const gb = MODEL_GB[file] ?? 2 + (hash(file) % 90) / 10
  return {
    type: role === 'Model' ? 'Diffusion model' : role,
    size: gbLabel(gb),
    gb,
    usedBy: LOADER_NODE[role] ?? 'Load Checkpoint'
  }
}

export const modelsTotal = (files: string[]): string =>
  gbLabel(files.reduce((n, f) => n + modelFacts(f).gb, 0))

/** "12 min ago" and "Yesterday" kept their run; older runs lost it on a restart. */
const recent = (when: string): boolean => /min|hour|now|yesterday/i.test(when)

/** What is known for a file the mock can't infer from its name: its
 *  prompt and size (milestone 12's agent results, by file name). Empty
 *  unless something fills it. */
export const knownFacts = new Map<string, { prompt?: string; size?: [number, number] }>()

export function factsFor(a: MarAsset): AssetFacts {
  const known = knownFacts.get(a.name)
  const h = hash(a.name)
  const imported = /-in-\d+$/.test(a.id)
  const template = (a.thumbId ?? '').split('~')[0]!
  const ext = a.name.split('.').pop()!.toUpperCase()

  let width: number | undefined
  let height: number | undefined
  let duration: string | undefined
  if (known?.size) [width, height] = known.size
  else if (a.type === 'image') [width, height] = IMAGE_SIZES[h % IMAGE_SIZES.length]!
  else if (a.type === 'video') {
    ;[width, height] = VIDEO_SIZES[h % VIDEO_SIZES.length]!
    duration = `0:0${4 + (h % 6)}`
  } else if (a.type === 'audio') duration = `0:${String(18 + (h % 40)).padStart(2, '0')}`
  const ratio = width && height ? width / height : a.type === 'audio' ? 16 / 9 : 4 / 3

  if (a.type === 'audio' || a.type === '3d')
    return {
      ratio,
      duration,
      format: ext,
      imported,
      tags: [],
      workflow: 'missing',
      history: 'missing',
      metadata: 'missing',
      models: [],
      embedded: NO_EMBEDDED
    }

  if (imported)
    return {
      width,
      height,
      ratio,
      duration,
      format: ext,
      imported,
      tags: h % 2 ? ['reference'] : [],
      workflow: 'missing',
      history: 'missing',
      metadata: a.type === 'text' || a.type === 'other' ? 'missing' : 'available',
      models: [],
      uploadedBy: PEOPLE[h % PEOPLE.length],
      embedded: NO_EMBEDDED
    }

  const kept = recent(a.when)
  const workflow = a.noWorkflow ? 'missing' : 'available'
  // The template it came from, else the file's stem without its counter.
  const stem = a.name.replace(/\.[^.]+$/, '').replace(/_\d+$/, '')
  const prompt = known?.prompt ?? PROMPTS.find(([re]) => re.test(a.name))?.[1]
  const models = MODELS[template] ?? (prompt ? MODELS.image_z_image_turbo! : [])
  const seconds = 6 + (h % 70) / 2
  const node = a.type === 'video' ? 'WanImageToVideo' : 'CLIPTextEncode'
  const negative = /keyframe_forest/.test(a.name)
    ? 'blurry, low quality, oversaturated, watermark, text, logo, extra limbs, deformed hands, cartoon, painting'
    : prompt && h % 3 === 0
      ? 'blurry, low quality, watermark, extra fingers'
      : undefined
  const params =
    prompt && (a.type === 'image' || a.type === 'video')
      ? {
          seed: h % 1000000000,
          steps: [8, 20, 28, 30][h % 4]!,
          cfg: [1, 3.5, 4, 7][h % 4]!,
          sampler: ['euler', 'res_multistep', 'dpmpp_2m', 'euler_ancestral'][h % 4]!
        }
      : undefined
  return {
    width,
    height,
    ratio,
    duration,
    format: ext,
    imported,
    tags: [['hero', 'client-review'], ['keeper'], [], ['draft', 'lighting']][h % 4]!,
    workflow,
    history: kept ? 'available' : 'lost',
    metadata: 'available',
    prompt: kept ? prompt : undefined,
    promptNode: kept && prompt ? node : undefined,
    negative: kept ? negative : undefined,
    params: kept ? params : undefined,
    models: kept ? models : [],
    seconds: kept ? seconds : undefined,
    json: kept
      ? JSON.stringify(
          {
            prompt_id: `${(h % 0xffffff).toString(16)}-4c1e-9a7d`,
            status: { status_str: 'success', completed: true },
            execution_time: Number(seconds.toFixed(1)),
            outputs: { '9': { images: [{ filename: a.name, type: 'output' }] } },
            nodes: {
              '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: models[0] } },
              '3': { class_type: 'KSampler', inputs: params ?? {} },
              '6': { class_type: node, inputs: { text: prompt } },
              ...(negative ? { '7': { class_type: node, inputs: { text: negative } } } : {})
            }
          },
          null,
          2
        )
      : undefined,
    uploadedBy: h % 3 ? 'You' : undefined,
    workflowName: workflow === 'available' ? `${template || stem}.json` : undefined,
    embedded:
      workflow === 'available'
        ? embeddedSummary(
            [prompt ?? promptFromName(a.name, stem), negative],
            models.length ? models : MODELS.image_z_image_turbo!,
            negative
          )
        : NO_EMBEDDED
  }
}

const DAY = 86400000
const dayStart = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
/** Calendar days between two dates, local time. */
const daysBack = (then: Date, now: Date): number =>
  Math.round((dayStart(now) - dayStart(then)) / DAY)

/**
 * When the file came to be, read from its "when", the words its card
 * shows, so the details never disagree with the card. Some mock assets
 * keep `age` in minutes, others only as a rank for sorting: `age` is used
 * when it lands on the same day the words name, else the time is made up,
 * the same every time for that file, on that day.
 */
export function createdAt(a: Pick<MarAsset, 'name' | 'age' | 'when'>, now = new Date()): Date {
  const w = a.when.trim().toLowerCase()
  const t = now.getTime()
  const fromAge = new Date(t - Math.max(0, a.age) * 60000)
  if (/now/.test(w)) return now
  const mins = w.match(/(\d+)\s*min/)
  if (mins) return new Date(t - Number(mins[1]) * 60000)
  const hours = w.match(/(\d+)\s*h/)
  if (hours) return new Date(t - Number(hours[1]) * 3600000)
  const days = w.match(/(\d+)\s*days?/)
  const weeks = w.match(/(\d+)\s*weeks?/)
  const months = w.match(/(\d+)\s*months?/)
  // [fewest, most] calendar days back the words allow.
  const range: [number, number] | undefined = /today/.test(w)
    ? [0, 0]
    : /yesterday/.test(w)
      ? [1, 1]
      : days
        ? [Number(days[1]), Number(days[1])]
        : /last week/.test(w)
          ? [5, 13]
          : weeks
            ? [Number(weeks[1]) * 7, Number(weeks[1]) * 7 + 6]
            : months
              ? [Number(months[1]) * 30, Number(months[1]) * 30 + 29]
              : undefined
  if (!range) return fromAge
  const back = daysBack(fromAge, now)
  if (back >= range[0] && back <= range[1]) return fromAge
  // A made-up time on the named day: daytime, never later than now.
  const day = dayStart(new Date(t - range[0] * DAY))
  const h = hash(a.name)
  const at = day + (9 * 60 + (h % 600)) * 60000
  return new Date(at <= t ? at : day + (h % Math.max(1, Math.floor((t - day) / 60000))) * 60000)
}

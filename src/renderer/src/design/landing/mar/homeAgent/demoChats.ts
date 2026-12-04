import { thumb } from '../../mock'
import type { ChatSnapshot, HomeAgentMessage, HomeAgentResult } from './homeAgent'

/**
 * The agent sidebar's three older Recent chats (Alex 12-04): finished mock
 * conversations, each on its own build, that open like any chat and take
 * follow-ups. One ended on its result, one needed an OK on credits partway
 * (already given), one had a follow-up turn.
 */
interface DemoBuild {
  id: string
  name: string
  cloud: boolean
}
const MY_LOCAL: DemoBuild = { id: 'local-1', name: 'My Local 1', cloud: false }
const CLOUD: DemoBuild = { id: 'cloud', name: 'Comfy Cloud', cloud: true }
const VIDEO_LAB: DemoBuild = { id: 'local-video', name: 'Video Lab', cloud: false }

export interface DemoChat {
  title: string
  build: DemoBuild
  snapshot: () => ChatSnapshot
}

function result(
  b: DemoBuild,
  r: Pick<HomeAgentResult, 'title' | 'kind' | 'prompt' | 'variants'>
): HomeAgentResult {
  return {
    ...r,
    wf: 1,
    progress: null,
    pick: r.variants.length - 1,
    saved: [],
    madeOn: b.name,
    envId: b.id,
    cloud: b.cloud
  }
}

function chat(
  title: string,
  b: DemoBuild,
  prompt: string,
  kind: 'asset' | 'workflow',
  messages: HomeAgentMessage[],
  spent = 0
): ChatSnapshot {
  return {
    messages,
    title,
    prompt,
    subject: 'other',
    kind,
    runs: messages.filter((m) => m.result).length,
    handoff: false,
    picked: true,
    graphOpen: false,
    envId: b.id,
    nudged: [],
    workflows: [{ id: 1, title, kind, prompt, subject: 'other' }],
    wf: 1,
    spent,
    app: null,
    showApp: false
  }
}

const SEASONS = [
  'template_product_placement',
  'image_flux2',
  'image_z_image_turbo',
  'image_krea2_turbo_t2i'
].map((id) => thumb(id))

export const DEMO_CHATS: DemoChat[] = [
  {
    title: 'Seasonal backgrounds for Nike',
    build: MY_LOCAL,
    snapshot: () => {
      const prompt =
        'Put the Nike sneaker on four seasonal backgrounds: spring, summer, autumn and winter'
      return chat('Seasonal backgrounds for Nike', MY_LOCAL, prompt, 'asset', [
        { id: 9101, role: 'user', text: prompt },
        {
          id: 9102,
          role: 'agent',
          intro: "On it. I'll build a workflow for this and test it on My Local 1.",
          steps: [
            'Read your prompt',
            'Cut the sneaker out',
            'Added four season prompts',
            'Wired a background pass per season',
            'Test run on My Local 1 · 38 s'
          ],
          shown: 5,
          text: 'Here are your four seasons. Regenerate for another take, or tell me what to change.',
          result: result(MY_LOCAL, {
            title: 'Seasonal backgrounds for Nike',
            kind: 'asset',
            prompt,
            variants: SEASONS
          })
        }
      ])
    }
  },
  {
    title: 'Coca-Cola shade swatches app',
    build: CLOUD,
    snapshot: () => {
      const prompt = 'Build me an app that makes Coca-Cola red shade swatches from a product photo'
      return chat(
        'Coca-Cola shade swatches app',
        CLOUD,
        prompt,
        'workflow',
        [
          { id: 9201, role: 'user', text: prompt },
          { id: 9202, role: 'agent', text: '', setup: 'paid', setupDone: true },
          {
            id: 9203,
            role: 'agent',
            intro: "On it. I'll build a workflow for this and test it on Comfy Cloud.",
            steps: [
              'Read your prompt',
              'Added a photo input',
              'Sampled the reds into six shades',
              'Laid the shades out as swatches',
              'Test run on Comfy Cloud · 14 s · 6 credits'
            ],
            shown: 5,
            text: "Here's your workflow, tested on Comfy Cloud. Open it in ComfyUI to use it, or make it an app.",
            result: result(CLOUD, {
              title: 'Coca-Cola shade swatches',
              kind: 'workflow',
              prompt,
              variants: [thumb('template_product_placement')]
            })
          }
        ],
        37
      )
    }
  },
  {
    title: 'Upscale Porsche renders to 4K',
    build: VIDEO_LAB,
    snapshot: () => {
      const prompt = 'Upscale my Porsche render to 4K'
      const shot = thumb('image_flux2')
      return chat('Upscale Porsche renders to 4K', VIDEO_LAB, prompt, 'asset', [
        { id: 9301, role: 'user', text: prompt },
        {
          id: 9302,
          role: 'agent',
          intro: "On it. I'll build a workflow for this and test it on Video Lab.",
          steps: [
            'Read your prompt',
            'Added an upscaler (4x-UltraSharp)',
            'Test run on Video Lab · 22 s'
          ],
          shown: 3,
          text: "Here's your render at 4K. Regenerate for another take, or tell me what to change.",
          result: result(VIDEO_LAB, {
            title: 'Porsche render, 4K',
            kind: 'asset',
            prompt,
            variants: [shot]
          })
        },
        { id: 9303, role: 'user', text: 'Make it warmer' },
        {
          id: 9304,
          role: 'agent',
          steps: [
            'Raised the colour temperature on the Upscale step',
            'Test run on Video Lab · 21 s'
          ],
          shown: 2,
          text: 'Warmer now. Say how much more, or go back to the first one in the strip.',
          result: result(VIDEO_LAB, {
            title: 'Porsche render, 4K, warmer',
            kind: 'asset',
            prompt: 'Make it warmer',
            variants: [shot, thumb('image_z_image_turbo')]
          })
        }
      ])
    }
  }
]

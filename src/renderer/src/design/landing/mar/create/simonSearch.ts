import { reactive, watch } from 'vue'
import { proto } from '../../useProto'
import { fmtGb } from '../templateModal/templateData'
import { inputsFor } from '../templateModal/tplInputs'
import type { RouterHit } from './routerSearch'

/**
 * Tweak: Home search shows what Simon's template search engine returns
 * (PR Comfy-Org/Comfy-Desktop#2203): the category, what a template needs
 * (a download, an image), Partner templates, a match figure on weak matches,
 * and a "Finding templates…" wait. Our layout stays; only the data changes.
 * On by default since 2026-12-01; off shows the earlier Home search.
 */
export type SimonSearch = 'off' | 'on'

const KEY = 'comfy.design.mar.simonSearch'

export const simonSearch = reactive<{ id: SimonSearch }>({
  id: (() => {
    try {
      return localStorage.getItem(KEY) === 'off' ? 'off' : 'on'
    } catch {
      return 'on'
    }
  })()
})

watch(
  () => simonSearch.id,
  (id) => {
    try {
      localStorage.setItem(KEY, id)
    } catch {
      return
    }
  }
)

export const simonOn = (): boolean => simonSearch.id === 'on'

/** Tweak: the "Ask the agent" row at the end of Simon's results; off hides it. */
const AGENT_KEY = 'comfy.design.mar.simonAgent'

export const simonAgent = reactive<{ id: SimonSearch }>({
  id: (() => {
    try {
      return localStorage.getItem(AGENT_KEY) === 'off' ? 'off' : 'on'
    } catch {
      return 'on'
    }
  })()
})

watch(
  () => simonAgent.id,
  (id) => {
    try {
      localStorage.setItem(AGENT_KEY, id)
    } catch {
      return
    }
  }
)

/** Simon's target is 200 ms, as you type; the wait shows "Finding templates…". */
export const SIMON_DELAY_MS = 200

/** Simon draws no match figure under 5%; we also hide it on strong matches. */
const MATCH_MIN = 5
const MATCH_SHOWN_BELOW = 30
const STRONG_SCORE = 200

export interface SimonMeta {
  /** Category, then what it needs: "Upscale · Needs 7.8 GB · Needs an image". */
  line: string
  partner: boolean
  signIn: boolean
  /** A weak match's figure ("12% match"), or null. */
  match: string | null
}

const NEEDS_INPUT: Record<string, string> = {
  image: 'Needs an image',
  video: 'Needs a video',
  audio: 'Needs audio'
}

export function simonMeta(hit: RouterHit): SimonMeta {
  const w = hit.workflow
  const partner = w?.runs === 'cloud'
  const category = w ? w.useCase : hit.kind === 'app' ? 'App' : 'Template'
  const needs: string[] = []
  if (w && !partner && hit.tone === 'fetch' && w.sizeGb > 0) needs.push(`Needs ${fmtGb(w.sizeGb)}`)
  else if (hit.tone === 'off' && !partner) needs.push(hit.ready)
  const given = hit.starter
    ? inputsFor(hit.starter.template).find((x) => !x.optional && x.kind !== 'text')?.kind
    : undefined
  if (given && NEEDS_INPUT[given]) needs.push(NEEDS_INPUT[given])
  const pct = Math.min(99, Math.round((hit.score / STRONG_SCORE) * 100))
  return {
    line: [category, ...needs].join(' · '),
    partner,
    signIn: partner && !proto.signedIn,
    match: pct >= MATCH_MIN && pct < MATCH_SHOWN_BELOW ? `${pct}% match` : null
  }
}

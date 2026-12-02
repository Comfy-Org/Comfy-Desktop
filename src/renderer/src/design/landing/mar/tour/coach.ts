import { actionsAfter, chainOf, keyOf, resolveRef, stateKey, stepRef } from './tracks'
import type { Action, Step, Target, Track } from './types'

export type Press = 'click' | 'dblclick'

export interface Primary {
  target: Target | null
  press: Press | ''
  advance: string
}

export interface PressInto {
  target: Target
  press: Press
  rest: readonly Action[]
}

const sameTarget = (a: Target, b: Target): boolean => JSON.stringify(a) === JSON.stringify(b)

function pressOf(a: Action | undefined): { target: Target; press: Press } | null {
  if (!a) return null
  if ('click' in a) return { target: a.click, press: 'click' }
  if ('dblclick' in a) return { target: a.dblclick, press: 'dblclick' }
  return null
}

export function pressInto(fromKey: string, toKey: string, at?: Target): PressInto | null {
  const chain = chainOf(toKey)
  if (chain[chain.length - 2]?.key !== stateKey(fromKey)) return null
  const actions = actionsAfter(toKey, fromKey)
  if (!actions?.length) return null
  const index = at
    ? actions.findIndex((a) => {
        const p = pressOf(a)
        return !!p && sameTarget(p.target, at)
      })
    : pressOf(actions[0])
      ? 0
      : -1
  const found = pressOf(actions[index])
  if (!found) return null
  return { ...found, rest: actions.filter((_, i) => i !== index) }
}

const MAX_DEPTH = 3

export function primaryOf(track: Track, index: number, depth = 0): Primary {
  const step = track.steps[index]
  if (!step) return { target: null, press: '', advance: '' }
  const key = keyOf(track, index)
  const nextKey = index + 1 < track.steps.length ? keyOf(track, index + 1) : ''
  const press = nextKey ? pressInto(key, nextKey, step.at) : null
  if (press) return { target: press.target, press: press.press, advance: nextKey }
  const own = step.at ?? step.callouts[0]?.target
  if (own) return { target: own, press: '', advance: '' }
  const also = step.seeAlso && depth < MAX_DEPTH ? stepRef(resolveRef(track, step.seeAlso)) : null
  const borrowed = also ? primaryOf(also.track, also.index, depth + 1).target : null
  return { target: borrowed, press: '', advance: '' }
}

const firstSentence = (s: string): string => s.split(/(?<=\.)\s/)[0] ?? s

export const actionOf = (step: Step): string => step.action || firstSentence(step.caption)

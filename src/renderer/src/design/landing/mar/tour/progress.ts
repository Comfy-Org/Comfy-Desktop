import type { Track } from './types'

export type Progress = Record<string, { seen: string[]; done?: boolean }>

export const PROGRESS_KEY = 'comfy.design.flows.progress'

const isEntry = (v: unknown): v is { seen: string[]; done?: boolean } =>
  !!v &&
  typeof v === 'object' &&
  Array.isArray((v as { seen?: unknown }).seen) &&
  (v as { seen: unknown[] }).seen.every((s) => typeof s === 'string')

export function readProgress(): Progress {
  try {
    const raw = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? '{}') as unknown
    if (!raw || typeof raw !== 'object') return {}
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => isEntry(v))) as Progress
  } catch {
    return {}
  }
}

export function writeProgress(p: Progress): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(p))
  } catch {
    return
  }
}

export function seenCount(p: Progress, t: Track): number {
  const seen = new Set(p[t.id]?.seen ?? [])
  return t.steps.filter((s) => seen.has(s.id)).length
}

export const isComplete = (p: Progress, t: Track): boolean =>
  !!p[t.id]?.done || seenCount(p, t) === t.steps.length

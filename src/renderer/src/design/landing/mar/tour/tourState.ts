import { computed, nextTick, reactive, ref, watch } from 'vue'
import { look } from '../../look'
import { HOME_TOUR_MODES } from '../homeTour/homeTour'
import { setInspect } from '../inspect/inspectState'
import { tuner } from '../uiTuner'
import { shareUrl } from '../shareLink'
import { pressInto } from './coach'
import { readProgress, writeProgress, type Progress } from './progress'
import { perform, sleep } from './runner'
import { RUNS } from './runs'
import {
  actionsAfter,
  allActions,
  keyOf,
  resolveRef,
  rootQuery,
  stateKey,
  stepRef,
  trackById
} from './tracks'
import { readTourLink, stepQuery, withoutTourKeys } from './url'
import { openOverview } from '../flowsOverview/overviewState'
import type { Action, Target } from './types'

const RETURN_KEY = 'comfy.design.flows.return'
const APPLY_KEY = 'comfy.design.flows.apply'
const HINT_KEY = 'comfy.design.mar.flowsHintSeen'
const SAVED_KEY = 'comfy.design.flows.saved'
const NOTES_KEY = 'comfy.design.flows.notes'
const COACH_HINT_KEY = 'comfy.design.flows.coachHintSeen'
const MIN_KEY = 'comfy.design.flows.minimized'
const SWITCH_KEY = 'comfy.design.flows.switched'
const OWN_PREFIX = 'comfy.design.flows.'
const PROTO_PREFIX = 'comfy.design.'

function session(key: string, value?: string | null): string | null {
  try {
    if (value === undefined) return sessionStorage.getItem(key)
    if (value === null) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, value)
  } catch {
    return null
  }
  return null
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export type Phase = 'idle' | 'loading' | 'ready'

export const tour = reactive({
  index: false,
  track: '',
  step: 0,
  phase: 'idle' as Phase,
  applied: '',
  dirty: false,
  misses: [] as string[],
  focus: 0,
  primed: '',
  leave: ''
})

export type CardKind = '' | 'start' | 'end'

export const card = reactive({ kind: '' as CardKind, track: '' })

export const pulse = reactive({ at: 0 })

export const progress = reactive<Progress>(readProgress())

function note(trackId: string, stepId: string, done = false): void {
  const was = progress[trackId] ?? { seen: [] }
  const seen = stepId && !was.seen.includes(stepId) ? [...was.seen, stepId] : was.seen
  if (seen === was.seen && (!done || was.done)) return
  progress[trackId] = { seen, done: was.done || done }
  writeProgress(progress)
}

export const view = reactive({
  notes: stored(NOTES_KEY) === '1',
  minimized: session(MIN_KEY) === '1',
  steps: false,
  hintSeen: stored(COACH_HINT_KEY) === '1'
})

function remember(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0')
  } catch {
    return
  }
}

watch(
  () => view.notes,
  (on) => remember(NOTES_KEY, on)
)
watch(
  () => view.hintSeen,
  (on) => on && remember(COACH_HINT_KEY, true)
)
watch(
  () => view.minimized,
  (on) => session(MIN_KEY, on ? '1' : null)
)

export function toggleNotes(): void {
  view.notes = !view.notes
}

export function setMinimized(on: boolean): void {
  view.minimized = on
  if (on) view.steps = false
}

export const flowsHint = reactive({ seen: stored(HINT_KEY) === '1' })
watch(
  () => flowsHint.seen,
  (v) => {
    if (!v) return
    try {
      localStorage.setItem(HINT_KEY, '1')
    } catch {
      return
    }
  }
)

export const walking = computed(() => !!tour.track)
export const tourOn = computed(() => tour.index || walking.value)
export const currentTrack = computed(() => trackById(tour.track))
export const currentStep = computed(() => currentTrack.value?.steps[tour.step])
export const currentKey = computed(() =>
  currentTrack.value ? keyOf(currentTrack.value, tour.step) : ''
)
watch(
  () => [currentKey.value, tour.phase] as const,
  ([key, phase]) => {
    const ref = phase === 'ready' && key ? stepRef(key) : undefined
    if (ref) note(ref.track.id, ref.step.id)
  }
)

export const inspectHintStep = computed(() => currentKey.value === 'inspect/hint' && !tour.index)

const isHomeTourMode = (v: string): boolean => HOME_TOUR_MODES.some((m) => m.value === v)
const bootLink = readTourLink(
  new URLSearchParams(location.search),
  (id) => !!trackById(id),
  isHomeTourMode
)

let generation = 0

function snapshot(): string {
  try {
    return withoutTourKeys(new URL(shareUrl()).search)
  } catch {
    return ''
  }
}

type Stored = Record<string, string>

function entries(store: Storage, keep: (k: string) => boolean): Stored {
  const out: Stored = {}
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i)
    if (k !== null && keep(k)) out[k] = store.getItem(k) ?? ''
  }
  return out
}

const isProto = (k: string): boolean => k.startsWith(PROTO_PREFIX) && !k.startsWith(OWN_PREFIX)
const isSessionProto = (k: string): boolean => !k.startsWith(OWN_PREFIX)

function clearProto(): void {
  for (const k of Object.keys(entries(localStorage, isProto))) localStorage.removeItem(k)
  for (const k of Object.keys(entries(sessionStorage, isSessionProto))) sessionStorage.removeItem(k)
}

function saveStorage(): void {
  try {
    if (sessionStorage.getItem(SAVED_KEY) !== null) return
    const saved = {
      local: entries(localStorage, isProto),
      session: entries(sessionStorage, isSessionProto)
    }
    sessionStorage.setItem(SAVED_KEY, JSON.stringify(saved))
  } catch {
    return
  }
}

function freshStorage(): void {
  try {
    clearProto()
  } catch {
    return
  }
}

function restoreStorage(): void {
  try {
    const raw = sessionStorage.getItem(SAVED_KEY)
    sessionStorage.removeItem(SAVED_KEY)
    if (raw === null) return
    const saved = JSON.parse(raw) as { local: Stored; session: Stored }
    clearProto()
    for (const [k, v] of Object.entries(saved.local)) localStorage.setItem(k, v)
    for (const [k, v] of Object.entries(saved.session)) sessionStorage.setItem(k, v)
  } catch {
    return
  }
}

function reloadInto(key: string): void {
  const ref = stepRef(key)
  if (!ref) return
  if (session(RETURN_KEY) === null) session(RETURN_KEY, walking.value ? '' : snapshot())
  saveStorage()
  freshStorage()
  flowsHint.seen = true
  session(APPLY_KEY, key)
  generation++
  tour.phase = 'loading'
  location.replace(
    `${location.pathname}?${stepQuery(ref.track.id, ref.index, rootQuery(key), look.theme)}`
  )
}

function showInUrl(track: string, step: number): void {
  const q = new URLSearchParams(location.search)
  q.set('flows', track)
  q.set('flowStep', String(step + 1))
  history.replaceState(history.state, '', `${location.pathname}?${q}`)
}

function primedRest(key: string): readonly Action[] | null {
  if (!tour.primed || tour.primed !== key) return null
  const from = stepRef(tour.applied)
  return from ? (pressInto(tour.applied, key, from.step.at)?.rest ?? null) : null
}

async function settle(run: number, actions: readonly Action[]): Promise<void> {
  const misses = await perform(actions, RUNS, () => run === generation)
  if (run !== generation) return
  await nextTick()
  tour.misses = misses
  tour.phase = 'ready'
  tour.dirty = false
  tour.applied = currentKey.value
}

function quiet(): void {
  setInspect(false)
  tuner.open = false
}

export function goTo(key: string): void {
  const ref = stepRef(key)
  if (!ref) return
  tour.index = false
  tour.focus = 0
  tour.leave = ''
  card.kind = ''
  const clean = tour.applied && !tour.dirty && tour.phase === 'ready'
  const extra = clean
    ? (primedRest(key) ??
      (stateKey(tour.applied) === stateKey(key) ? [] : actionsAfter(key, tour.applied)))
    : null
  tour.primed = ''
  if (extra === null) {
    reloadInto(key)
    return
  }
  const run = ++generation
  tour.track = ref.track.id
  tour.step = ref.index
  showInUrl(ref.track.id, ref.index)
  if (!extra.length) {
    tour.misses = []
    tour.applied = ref.key
    tour.phase = 'ready'
    return
  }
  tour.phase = 'loading'
  void settle(run, extra)
}

const PRESS_SETTLE_MS = 250

export function advanceByPress(key: string, at?: Target): void {
  const press =
    tour.phase === 'ready' && !tour.dirty && tour.applied ? pressInto(tour.applied, key, at) : null
  const ref = stepRef(key)
  if (!press || !ref) {
    goTo(key)
    return
  }
  tour.index = false
  tour.focus = 0
  tour.leave = ''
  tour.primed = ''
  const run = ++generation
  tour.track = ref.track.id
  tour.step = ref.index
  showInUrl(ref.track.id, ref.index)
  tour.phase = 'loading'
  const first = press.rest[0]
  const settleFirst = first && 'wait' in first ? [] : [{ wait: PRESS_SETTLE_MS }]
  void settle(run, [...settleFirst, ...press.rest])
}

export function start(trackId: string, index = 0): void {
  const track = trackById(trackId)
  view.minimized = false
  if (track) goTo(keyOf(track, Math.min(Math.max(0, index), track.steps.length - 1)))
}

export function showStart(trackId: string): void {
  if (!trackById(trackId)) return
  quiet()
  tour.index = false
  tour.leave = ''
  view.steps = false
  view.minimized = false
  flowsHint.seen = true
  card.kind = 'start'
  card.track = trackId
}

function markSwitch(): void {
  session(SWITCH_KEY, '1')
  pulse.at = Date.now()
}

export function beginCard(): void {
  const id = card.track
  card.kind = ''
  if (walking.value && tour.track !== id) markSwitch()
  start(id)
}

export function finish(): void {
  const track = currentTrack.value
  if (!track || tour.phase === 'loading') return
  note(track.id, track.steps[tour.step]?.id ?? '', true)
  view.steps = false
  tour.leave = ''
  card.kind = 'end'
  card.track = track.id
}

export function restartTrack(): void {
  const id = card.track || tour.track
  card.kind = ''
  start(id)
}

export function cardToIndex(): void {
  card.kind = ''
  openIndex()
}

export function move(delta: number): void {
  const track = currentTrack.value
  if (!track || tour.phase === 'loading') return
  const next = tour.step + delta
  if (next === track.steps.length) {
    finish()
    return
  }
  if (next < 0 || next >= track.steps.length) return
  goTo(keyOf(track, next))
}

export function follow(ref: string): void {
  const track = currentTrack.value
  if (!track) return
  const key = resolveRef(track, ref)
  if (stepRef(key)?.track.id === track.id) {
    goTo(key)
    return
  }
  view.steps = false
  view.minimized = false
  tour.leave = key
}

export function confirmLeave(): void {
  const key = tour.leave
  tour.leave = ''
  if (!key) return
  markSwitch()
  goTo(key)
}

export function stay(): void {
  tour.leave = ''
}

export function prime(key: string): void {
  if (tour.phase === 'ready' && !tour.dirty) tour.primed = key
}

export function backToStep(): void {
  if (currentKey.value) goTo(currentKey.value)
}

export function consumeSwitch(): boolean {
  if (session(SWITCH_KEY) === null) return false
  session(SWITCH_KEY, null)
  return true
}

export function openIndex(): void {
  quiet()
  card.kind = ''
  tour.leave = ''
  view.steps = false
  flowsHint.seen = true
  tour.index = true
}

export function closeIndex(): void {
  if (walking.value) tour.index = false
  else exitTour()
}

export function exitTour(): void {
  generation++
  view.steps = false
  view.minimized = false
  session(MIN_KEY, null)
  const back = session(RETURN_KEY)
  session(RETURN_KEY, null)
  session(APPLY_KEY, null)
  if (walking.value) {
    tour.phase = 'loading'
    restoreStorage()
    location.replace(`${location.pathname}${back ? `?${back}` : ''}`)
    return
  }
  tour.index = false
  const q = withoutTourKeys(location.search)
  history.replaceState(history.state, '', `${location.pathname}${q ? `?${q}` : ''}`)
}

export function markDirty(): void {
  if (tour.phase !== 'ready') return
  tour.dirty = true
  tour.primed = ''
}

const BOOT_SETTLE_MS = 700
const SCREEN_KEY = 'comfy.design.flows.screen'
export const screenOnly = ref(
  new URLSearchParams(location.search).get('screen') === '1' || session(SCREEN_KEY) === '1'
)

function leaveScreenOnly(): void {
  session(SCREEN_KEY, null)
  session(RETURN_KEY, null)
  tour.track = ''
  tour.step = 0
  tour.phase = 'idle'
  tour.applied = ''
  const q = withoutTourKeys(location.search)
  const clean = new URLSearchParams(q)
  clean.delete('screen')
  const s = clean.toString()
  history.replaceState(history.state, '', `${location.pathname}${s ? `?${s}` : ''}`)
  screenOnly.value = false
}

export async function bootTour(): Promise<void> {
  if (!bootLink) return
  const track = trackById(bootLink.track)
  if (bootLink.index || !track) {
    openOverview()
    flowsHint.seen = true
    return
  }
  if (bootLink.card) {
    showStart(track.id)
    return
  }
  const index = Math.min(bootLink.step, track.steps.length - 1)
  const key = keyOf(track, index)
  if (screenOnly.value) session(SCREEN_KEY, '1')
  if (session(APPLY_KEY) !== key) {
    reloadInto(key)
    return
  }
  session(APPLY_KEY, null)
  flowsHint.seen = true
  if (consumeSwitch()) pulse.at = Date.now()
  quiet()
  const run = ++generation
  tour.track = track.id
  tour.step = index
  tour.phase = 'loading'
  await sleep(BOOT_SETTLE_MS)
  if (run !== generation) return
  quiet()
  await settle(run, allActions(key))
  if (run === generation && screenOnly.value) leaveScreenOnly()
}

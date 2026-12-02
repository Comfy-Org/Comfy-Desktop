import { partById } from '../inspect/registry'
import type { Action, RunName, Target } from './types'

export const TOUR_UI = '[data-tour-ui]'

const MIN_SIZE = 2

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'svg', 'SVG'])

const norm = (s: string | null): string => (s ?? '').replace(/\s+/g, ' ').trim()

const tiny = (el: Element): boolean => {
  const r = el.getBoundingClientRect()
  return r.width < MIN_SIZE || r.height < MIN_SIZE
}

export function isVisible(el: Element): boolean {
  if (tiny(el)) return false
  const s = getComputedStyle(el)
  return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.02
}

function textTest(t: Extract<Target, { text: string }>): (s: string) => boolean {
  const match = t.match ?? (t.in ? 'contains' : 'exact')
  if (match === 'regex') {
    const re = new RegExp(t.text, 'i')
    return (s) => re.test(s)
  }
  const want = t.text.toLowerCase()
  if (match === 'contains') return (s) => s.toLowerCase().includes(want)
  if (match === 'start') return (s) => s.toLowerCase().startsWith(want)
  return (s) => s.toLowerCase() === want
}

function byText(t: Extract<Target, { text: string }>): Element[] {
  const test = textTest(t)
  if (t.in) return [...document.querySelectorAll(t.in)].filter((e) => test(norm(e.textContent)))
  const out: Element[] = []
  const literal = t.match === 'regex' ? '' : t.text.toLowerCase()
  const walk = (el: Element): boolean => {
    if (SKIP.has(el.tagName) || el.matches(TOUR_UI)) return false
    if (literal && !norm(el.textContent).toLowerCase().includes(literal)) return false
    let deeper = false
    for (const c of el.children) if (walk(c)) deeper = true
    if (deeper) return true
    if (test(norm(el.textContent)) && !tiny(el)) {
      out.push(el)
      return true
    }
    return false
  }
  for (const root of t.scope ? document.querySelectorAll(t.scope) : [document.body]) walk(root)
  return out
}

function candidates(t: Target): Element[] {
  if (typeof t === 'string') return [...document.querySelectorAll(t)]
  if ('css' in t) return [...document.querySelectorAll(t.css)]
  if ('part' in t) {
    const p = partById(t.part)
    return p ? [...document.querySelectorAll(p.target)] : []
  }
  return byText(t)
}

export function resolve(t: Target): HTMLElement | null {
  let list: Element[]
  try {
    list = candidates(t).filter((e) => !e.closest(TOUR_UI))
  } catch {
    return null
  }
  const shown = list.filter(isVisible)
  const nth = typeof t === 'string' ? 0 : (t.nth ?? 0)
  const pick = nth < 0 ? shown[shown.length + nth] : shown[nth]
  return (pick as HTMLElement | undefined) ?? null
}

const realTimeout = window.setTimeout.bind(window)

export const sleep = (ms: number): Promise<void> => new Promise((r) => realTimeout(r, ms))

const SLOW_FROM_MS = 100
let scale = 1

export function setTimeScale(factor: number): void {
  if (scale === 1 && factor !== 1) {
    const patched = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
      realTimeout(fn, ms && ms >= SLOW_FROM_MS ? ms * scale : ms, ...args)) as typeof setTimeout
    window.setTimeout = patched
  }
  if (factor === 1 && scale !== 1) window.setTimeout = realTimeout as typeof setTimeout
  scale = factor
}

export async function waitFor(t: Target, timeout = 8000): Promise<HTMLElement | null> {
  const end = performance.now() + timeout
  for (;;) {
    const el = resolve(t)
    if (el) return el
    if (performance.now() > end) return null
    await sleep(100)
  }
}

async function waitGone(t: Target, timeout = 15000): Promise<void> {
  const end = performance.now() + timeout
  while (resolve(t) && performance.now() < end) await sleep(150)
}

function center(el: Element): { clientX: number; clientY: number } {
  const r = el.getBoundingClientRect()
  return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }
}

function pointer(el: Element, type: string, buttons: number): void {
  const init = {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...center(el),
    button: 0,
    buttons
  }
  const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent
  el.dispatchEvent(
    new Ctor(type, {
      ...init,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true
    } as PointerEventInit)
  )
}

export function hover(el: Element): void {
  for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter'])
    pointer(el, type, 0)
  pointer(el, 'pointermove', 0)
  pointer(el, 'mousemove', 0)
}

export function press(el: HTMLElement, twice = false): void {
  hover(el)
  pointer(el, 'pointerdown', 1)
  pointer(el, 'mousedown', 1)
  if (el.matches('input, textarea, button, [tabindex]')) el.focus({ preventScroll: true })
  pointer(el, 'pointerup', 0)
  pointer(el, 'mouseup', 0)
  pointer(el, 'click', 0)
  if (twice) pointer(el, 'dblclick', 0)
}

export const typedByTour = new WeakSet<EventTarget>()

async function typeInto(el: HTMLElement, text: string): Promise<void> {
  const field = (
    el.matches('input, textarea') ? el : el.querySelector('input, textarea')
  ) as HTMLInputElement | null
  if (!field) return
  press(field)
  field.focus()
  typedByTour.add(field)
  for (const ch of text) {
    field.value += ch
    field.dispatchEvent(
      new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' })
    )
    await sleep(12)
  }
}

function key(name: string): void {
  const at = (document.activeElement as HTMLElement | null) ?? document.body
  for (const type of ['keydown', 'keyup'])
    at.dispatchEvent(new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true }))
}

export type RunAction = (arg: string | undefined) => void | Promise<void>

export async function perform(
  actions: readonly Action[],
  runs: Record<RunName, RunAction>,
  alive: () => boolean
): Promise<string[]> {
  const misses: string[] = []
  for (const a of actions) {
    if (!alive()) return misses
    if ('wait' in a) await sleep(a.wait)
    else if ('until' in a) {
      if (!(await waitFor(a.until, a.timeout))) misses.push(`until ${JSON.stringify(a.until)}`)
    } else if ('gone' in a) await waitGone(a.gone, a.timeout)
    else if ('key' in a) key(a.key)
    else if ('run' in a) await runs[a.run](a.arg)
    else {
      const t =
        'click' in a ? a.click : 'dblclick' in a ? a.dblclick : 'hover' in a ? a.hover : a.into
      const el = await waitFor(t, 6000)
      if (!el) {
        misses.push(JSON.stringify(t))
        continue
      }
      if ('click' in a) press(el)
      else if ('dblclick' in a) {
        press(el)
        press(el, true)
      } else if ('hover' in a) hover(el)
      else await typeInto(el, a.type)
    }
    await sleep(120)
  }
  return misses
}

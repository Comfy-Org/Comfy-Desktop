import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { partById } from '../inspect/registry'
import { HOME_TOUR_MODES } from '../homeTour/homeTour'
import {
  GROUPS,
  INDEX_SECTIONS,
  TRACKS,
  chainOf,
  keyOf,
  nextTrack,
  resolveRef,
  stepRef,
  trackById
} from './tracks'
import { badgeSpots, overlap, placeCoach } from './panelPlace'
import { actionOf, onlyWaits, primaryOf, pressInto, targetName } from './coach'
import { isComplete, seenCount } from './progress'
import { readTourLink, stepQuery, withoutTourKeys } from './url'
import { RUN_NAMES, figmaUrl, type Action, type Target } from './types'

const LANDING = join(__dirname, '..', '..')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'tour' ? [] : sources(path)
    return /\.(vue|ts|json)$/.test(name) && !name.endsWith('.test.ts') ? [path] : []
  })
}
const SOURCE = sources(LANDING)
  .map((p) => readFileSync(p, 'utf8'))
  .join('\n')
  .toLowerCase()

const inSource = (s: string): boolean => SOURCE.includes(s.toLowerCase())

function cssTokens(css: string): string[] {
  const attrs = [...css.matchAll(/\[([\w-]+)(?:[\^$*]?="([^"]*)")?\]/g)].flatMap(
    ([, name, value]) => (value ? [name!, value] : [name!])
  )
  const classes = [...css.matchAll(/\.([a-z][\w-]*)/gi)].map(([, c]) => c!)
  return [...attrs, ...classes].filter((t) => !['role', 'type', 'aria-label'].includes(t))
}

function literalOf(pattern: string): string {
  const runs = pattern
    .replace(/\\[sdwb.]/g, '|')
    .split(/[\^$()|?*+[\]\\.]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
  return runs.sort((a, b) => b.length - a.length)[0] ?? ''
}

function targetProblem(t: Target): string {
  if (typeof t === 'string' || 'css' in t) {
    const css = typeof t === 'string' ? t : t.css
    try {
      document.querySelectorAll(css)
    } catch {
      return `invalid selector ${css}`
    }
    const missing = cssTokens(css).filter((tok) => !inSource(tok))
    return missing.length ? `${css}: ${missing.join(', ')} not in the prototype` : ''
  }
  if ('part' in t) return partById(t.part) ? '' : `no Inspect part ${t.part}`
  for (const sel of [t.in, t.scope].filter((x): x is string => !!x)) {
    try {
      document.querySelectorAll(sel)
    } catch {
      return `invalid selector ${sel}`
    }
  }
  if (t.match === 'regex') {
    try {
      new RegExp(t.text)
    } catch {
      return `invalid pattern ${t.text}`
    }
    const lit = literalOf(t.text)
    return !lit || inSource(lit) ? '' : `text /${t.text}/ not in the prototype`
  }
  return inSource(t.text) ? '' : `text “${t.text}” not in the prototype`
}

const actionTarget = (a: Action): Target | null =>
  'click' in a
    ? a.click
    : 'dblclick' in a
      ? a.dblclick
      : 'hover' in a
        ? a.hover
        : 'into' in a
          ? a.into
          : 'until' in a
            ? a.until
            : 'gone' in a
              ? a.gone
              : null

const ALL = TRACKS.flatMap((t) => t.steps.map((s, i) => ({ t, s, key: keyOf(t, i) })))
const FIGMA_NODE = /^\d+:\d+$/

describe('Flows tracks', () => {
  it('lists the groups in the Figma order, each with a track', () => {
    expect(GROUPS.map((g) => g.title)).toEqual([
      'Onboarding',
      'Main journey',
      'Flows',
      'Edge cases',
      'Reference'
    ])
    for (const g of GROUPS)
      expect(
        TRACKS.some((t) => t.group === g.id),
        g.id
      ).toBe(true)
    expect(TRACKS.filter((t) => t.group === 'flows').map((t) => t.kicker)).toEqual([
      'Flow 2',
      'Flow 3',
      'Flow 4',
      'Flow 5'
    ])
  })

  it('gives every track and every step a Figma node', () => {
    for (const t of TRACKS) expect(t.figma, t.id).toMatch(FIGMA_NODE)
    for (const { s, key } of ALL) expect(s.figma, key).toMatch(FIGMA_NODE)
    expect(figmaUrl('107:45')).toBe(
      'https://www.figma.com/design/GYFWoHkvuxGpnLFsRUojOL/?node-id=107-45'
    )
  })

  it('keeps ids unique and callouts numbered from 1', () => {
    expect(new Set(TRACKS.map((t) => t.id)).size).toBe(TRACKS.length)
    for (const t of TRACKS) {
      expect(new Set(t.steps.map((s) => s.id)).size, t.id).toBe(t.steps.length)
      for (const s of t.steps) {
        expect(s.title.length, s.id).toBeGreaterThan(0)
        expect(s.caption.length, s.id).toBeGreaterThan(0)
        expect(
          s.callouts.map((c) => c.n),
          `${t.id}/${s.id}`
        ).toEqual(s.callouts.map((_, i) => i + 1))
        for (const c of s.callouts) expect(c.label.length).toBeGreaterThan(0)
      }
    }
  })

  it('has the 41 edge cases in their 7 areas', () => {
    const edge = trackById('edge')!
    expect(edge.steps).toHaveLength(41)
    expect(edge.areas?.map((a) => a.title)).toEqual([
      'Network & account',
      'Downloads & disk',
      'Template details states',
      'My builds',
      'My workflows',
      'My assets',
      'Search'
    ])
    for (const s of edge.steps)
      expect(
        edge.areas?.some((a) => a.id === s.area),
        s.n
      ).toBe(true)
  })

  it('builds every step’s state from a link', () => {
    for (const { key } of ALL) {
      const chain = chainOf(key)
      expect(chain.length, key).toBeGreaterThan(0)
      expect(chain[0]!.step.state.q, key).toBeTypeOf('string')
    }
  })

  it('points branches, links and see-also at steps that exist', () => {
    for (const { t, s, key } of ALL) {
      const refs = [
        ...(s.branches ?? []).map((b) => b.to),
        ...(s.next ?? []).map((b) => b.to),
        s.seeAlso,
        s.state.same,
        s.state.from
      ].filter((r): r is string => !!r)
      for (const r of refs) expect(stepRef(resolveRef(t, r)), `${key} → ${r}`).toBeDefined()
      if (s.kind === 'decision') expect(s.branches?.length, key).toBeGreaterThan(1)
    }
  })

  it('finds every callout target in the Inspect registry or the prototype', () => {
    const problems = ALL.flatMap(({ s, key }) =>
      s.callouts
        .map((c) => targetProblem(c.target))
        .filter(Boolean)
        .map((p) => `${key}: ${p}`)
    )
    expect(problems).toEqual([])
  })

  it('gives every step one short action and a primary target', () => {
    const problems = TRACKS.flatMap((t) =>
      t.steps.flatMap((s, i) => {
        const key = keyOf(t, i)
        const action = s.action ?? ''
        const target = primaryOf(t, i).target
        return [
          ...(action.trim() ? [] : [`${key}: no action`]),
          ...(action.length > 60 ? [`${key}: action longer than 60 characters`] : []),
          ...(/[.!]$/.test(action) ? [] : [`${key}: action is not one sentence`]),
          ...(action.slice(0, -1).includes('. ') ? [`${key}: more than one sentence`] : []),
          ...(target ? [] : [`${key}: no primary target`]),
          ...(target && targetProblem(target) ? [`${key}: ${targetProblem(target)}`] : [])
        ]
      })
    )
    expect(problems).toEqual([])
    expect(actionOf(trackById('flow3')!.steps[2]!)).toBe('Hover a build to see its state.')
  })

  it('advances on a click of the real UI only when that click alone reaches the next step', () => {
    const flow3 = trackById('flow3')!
    expect(primaryOf(flow3, 0)).toEqual({
      target: { text: 'MOSS-Image: Text to Image' },
      press: 'click',
      advance: 'flow3/details',
      primes: ''
    })
    expect(primaryOf(flow3, 2).advance).toBe('')
    expect(primaryOf(trackById('flow5')!, 4).press).toBe('dblclick')
    expect(primaryOf(trackById('edge')!, 0).advance).toBe('')
    const ready = pressInto('flow3/ready', 'flow3/result', '.mg-run')
    expect(ready?.target).toBe('.mg-run')
    expect(ready?.rest.some((a) => 'click' in a && a.click === '.mg-run')).toBe(false)
    expect(pressInto('main/details', 'main/issues')).toBeNull()
  })

  it('leaves scripted clicks after a user click to Next', () => {
    const flow3 = trackById('flow3')!
    expect(primaryOf(flow3, 3)).toMatchObject({ press: '', advance: '', primes: 'flow3/canvas' })
    expect(primaryOf(trackById('onboarding')!, 2)).toMatchObject({
      advance: '',
      primes: 'onboarding/installing'
    })
    expect(
      primaryOf(
        flow3,
        flow3.steps.findIndex((s) => s.id === 'ready')
      ).advance
    ).toBe('')
    for (const t of TRACKS)
      t.steps.forEach((s, i) => {
        const p = primaryOf(t, i)
        if (!p.advance) return
        const press = pressInto(keyOf(t, i), p.advance, s.at)
        expect(onlyWaits(press?.rest ?? []), keyOf(t, i)).toBe(true)
      })
  })

  it('names the target to click in the coach mark', () => {
    const el = document.createElement('button')
    el.textContent = '  Change   build '
    expect(targetName('.x', el)).toBe('Change build')
    el.setAttribute('aria-label', 'Open the menu')
    expect(targetName('.x', el)).toBe('Open the menu')
    expect(targetName({ text: 'My Local 1' }, el)).toBe('My Local 1')
    expect(targetName({ text: '^Run', match: 'regex' }, null)).toBe('')
  })

  it('lists every track once in the index: Journeys, Edge cases, Reference', () => {
    expect(INDEX_SECTIONS.map((s) => s.title)).toEqual(['Journeys', 'Edge cases', 'Reference'])
    const listed = INDEX_SECTIONS.flatMap((s) => s.tracks)
    expect([...listed].sort()).toEqual(TRACKS.map((t) => t.id).sort())
    expect(INDEX_SECTIONS[0]!.tracks.map((id) => trackById(id)!.kicker)).toEqual([
      'Simple',
      'Flow 1',
      'Flow 2',
      'Flow 3',
      'Flow 4',
      'Flow 5'
    ])
  })

  it('offers the next flow in the same section at the end', () => {
    expect(nextTrack('flow3')?.id).toBe('flow4')
    expect(nextTrack('main')?.id).toBe('onboarding')
    expect(nextTrack('flow5')).toBeUndefined()
    expect(nextTrack('edge')).toBeUndefined()
    expect(nextTrack('home')?.id).toBe('ccc')
  })

  it('counts steps seen and completes a flow', () => {
    const flow2 = trackById('flow2')!
    const ids = flow2.steps.map((s) => s.id)
    expect(seenCount({}, flow2)).toBe(0)
    expect(seenCount({ flow2: { seen: [ids[0]!, 'gone'] } }, flow2)).toBe(1)
    expect(isComplete({ flow2: { seen: ids } }, flow2)).toBe(true)
    expect(isComplete({ flow2: { seen: [], done: true } }, flow2)).toBe(true)
    expect(isComplete({ flow2: { seen: [ids[0]!] } }, flow2)).toBe(false)
  })

  it('finds every action target and run', () => {
    const problems = ALL.flatMap(({ s, key }) =>
      (s.state.do ?? []).flatMap((a) => {
        if ('run' in a) return RUN_NAMES.includes(a.run) ? [] : [`${key}: run ${a.run}`]
        const t = actionTarget(a)
        const p = t ? targetProblem(t) : ''
        return p ? [`${key}: ${p}`] : []
      })
    )
    expect(problems).toEqual([])
  })
})

describe('Flows links', () => {
  const isTrack = (id: string): boolean => !!trackById(id)
  const isMode = (v: string): boolean => HOME_TOUR_MODES.some((m) => m.value === v)
  const read = (s: string) => readTourLink(new URLSearchParams(s), isTrack, isMode)

  it('opens the index, a step, or a flow on its start card', () => {
    const index = { index: true, track: '', step: 0, card: false }
    expect(read('flows')).toEqual(index)
    expect(read('tour=')).toEqual(index)
    expect(read('flows=flow3&flowStep=2')).toEqual({
      index: false,
      track: 'flow3',
      step: 1,
      card: false
    })
    expect(read('flows=flow3&flowStep=1')?.card).toBe(false)
    expect(read('tour=flow3&step=2')).toEqual({
      index: false,
      track: 'flow3',
      step: 1,
      card: false
    })
    expect(read('flows=flow3')).toEqual({ index: false, track: 'flow3', step: 0, card: true })
    expect(read('flows=nope')).toEqual(index)
  })

  it('leaves the old share links alone', () => {
    expect(read('share=1&m=8.6&tour=off&view=overview')).toBeNull()
    expect(read('share=1&tour=auto&step=installing&user=first')).toBeNull()
    expect(read('view=explore.workflows&detail=template:image_moss_image_t2i')).toBeNull()
    expect(withoutTourKeys('share=1&tour=off&step=installing&flows=flow3&flowStep=2')).toBe(
      'share=1&tour=off&step=installing'
    )
    expect(withoutTourKeys('tour=flow3&step=2&m=8.6')).toBe('m=8.6')
  })

  it('writes a step link on the share link, with its own keys', () => {
    expect(stepQuery('flow3', 1, '&view=explore.workflows', 'light')).toBe(
      'share=1&m=8.6&theme=light&tour=off&view=explore.workflows&flows=flow3&flowStep=2'
    )
  })

  it('opens a step on the milestone its query names', () => {
    expect(stepQuery('flow5', 0, '&view=workflows&m=8.7', 'dark')).toBe(
      'share=1&m=8.7&theme=dark&tour=off&view=workflows&flows=flow5&flowStep=1'
    )
  })
})

describe('Flows coach mark placement', () => {
  const VIEW = { width: 1440, height: 900 }
  const CARD = { width: 296, height: 180 }
  const ROOM = { top: 48, bottom: 12, avoid: [] }
  const boxOf = (p: { left: number; top: number }) => ({ ...p, ...CARD })

  it('sits below a target near the top, pointing at it', () => {
    const target = { left: 600, top: 100, width: 120, height: 30 }
    const p = placeCoach(target, CARD, VIEW, ROOM)
    expect(p.side).toBe('below')
    expect(overlap(boxOf(p), target)).toBe(0)
    expect(p.left + (p.arrow ?? 0)).toBe(660)
  })

  it('flips above a target at the bottom and stays on screen', () => {
    const target = { left: 1300, top: 820, width: 120, height: 40 }
    const p = placeCoach(target, CARD, VIEW, ROOM)
    expect(p.side).toBe('above')
    expect(p.left + CARD.width).toBeLessThanOrEqual(VIEW.width - 12)
    expect(overlap(boxOf(p), target)).toBe(0)
  })

  it('goes beside a tall target and keeps clear of the bar', () => {
    const target = { left: 400, top: 40, width: 300, height: 840 }
    const bar = { left: 500, top: 0, width: 440, height: 46 }
    const p = placeCoach(target, CARD, VIEW, { ...ROOM, avoid: [bar] })
    expect(p.side).toBe('right')
    expect(p.covers).toBe(0)
    expect(overlap(boxOf(p), bar)).toBe(0)
  })

  it('keeps the side it had while it stays clear', () => {
    const target = { left: 600, top: 300, width: 120, height: 30 }
    expect(placeCoach(target, CARD, VIEW, { ...ROOM, prefer: 'left' }).side).toBe('left')
  })

  it('covers as little as it can when the target fills the screen', () => {
    const everywhere = { left: 0, top: 0, width: 1440, height: 900 }
    expect(placeCoach(everywhere, CARD, VIEW, ROOM).covers).toBeGreaterThan(0)
  })

  it('waits under the bar when there is no target', () => {
    const p = placeCoach(null, CARD, VIEW, ROOM)
    expect(p.top).toBe(48)
    expect(p.arrow).toBeNull()
  })

  it('keeps badges apart', () => {
    const same = { left: 100, top: 100, width: 50, height: 20 }
    const [a, b] = badgeSpots([same, same], 22, VIEW)
    expect(a!.left).not.toBe(b!.left)
  })
})

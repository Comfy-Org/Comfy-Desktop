import type { Template } from '../../mock'
import { fmtGb, needsFor, totalGb, type Target } from './templateData'

export type MainState =
  | 'ready'
  | 'missing'
  | 'outdated'
  | 'not-on-cloud'
  | 'offline'
  | 'signed-out'
  | 'cloud-ready'

export interface MainChoice {
  key: string
  where: 'local' | 'cloud'
  target: Target
  running: boolean
  state: MainState
  missing: number
  disabled: boolean
}

const FETCHES: Target['state'][] = ['download', 'gated', 'disk', 'offline']

function needsModels(x: Target): boolean {
  if (x.fetch || FETCHES.includes(x.state)) return true
  return x.state === 'memory' && x.cost !== 'May fail'
}

function localChoice(t: Template, x: Target): MainChoice {
  const base = {
    key: `local:${x.inst.id}`,
    where: 'local' as const,
    target: x,
    running: x.inst.state === 'running'
  }
  if (x.state === 'update') return { ...base, state: 'outdated', missing: 0, disabled: true }
  const missing = needsModels(x) ? needsFor(t).length : 0
  return { ...base, state: missing ? 'missing' : 'ready', missing, disabled: false }
}

function cloudChoice(x: Target): MainChoice {
  const base = { key: 'cloud', where: 'cloud' as const, target: x, running: false, missing: 0 }
  if (x.state === 'blocked') return { ...base, state: 'not-on-cloud', disabled: true }
  if (x.state === 'offline') return { ...base, state: 'offline', disabled: false }
  if (x.state === 'login') return { ...base, state: 'signed-out', disabled: false }
  return { ...base, state: 'cloud-ready', disabled: false }
}

export function mainChoices(t: Template, targets: Target[]): MainChoice[] {
  const locals =
    t.runs === 'cloud'
      ? []
      : targets
          .filter(
            (x) =>
              x.inst.kind === 'local' &&
              !x.inst.deployment &&
              x.inst.id !== 'new-build' &&
              x.state !== 'platform'
          )
          .sort((a, b) => a.inst.lastUsedRank - b.inst.lastUsedRank)
          .map((x) => localChoice(t, x))
  const cloud = targets.find((x) => x.inst.kind === 'cloud' && !x.inst.deployment)
  return cloud ? [...locals, cloudChoice(cloud)] : locals
}

function preference(choice: MainChoice): number {
  if (choice.disabled) return 99
  if (choice.where === 'local' && choice.state === 'ready') return choice.running ? 0 : 1
  if (choice.where === 'cloud') return 4
  return 7 + choice.missing
}

export function bestMainChoice(choices: readonly MainChoice[]): MainChoice | undefined {
  let best: MainChoice | undefined
  for (const choice of choices) {
    if (choice.disabled) continue
    if (!best || preference(choice) < preference(best)) best = choice
  }
  return best
}

export function mainStatus(choice: MainChoice, minComfy: string): string {
  switch (choice.state) {
    case 'outdated':
      return `Needs ComfyUI ${minComfy} or newer`
    case 'not-on-cloud':
      return 'Not on Cloud yet'
    case 'offline':
      return 'You’re offline'
    case 'signed-out':
      return 'Needs a Comfy account'
    case 'cloud-ready':
      return 'Every model ready'
  }
  const run = choice.running ? 'Running' : 'Stopped'
  if (choice.state === 'ready') return `${run} · all models installed`
  return `${run} · ${choice.missing} ${choice.missing === 1 ? 'model' : 'models'} missing`
}

export function mainSize(t: Template, choice: MainChoice): string {
  return choice.state === 'missing' ? fmtGb(totalGb(t)) : ''
}

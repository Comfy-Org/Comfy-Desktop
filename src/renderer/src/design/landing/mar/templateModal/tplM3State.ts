import { percentOf, type TemplateDownload } from '../downloads/templateDownloads'
import { needsDownload } from './runReadiness'
import type { Target } from './templateData'
import type { M3Issue } from './TplM3Panel.vue'
import type { ModelMark } from './tplRequirements'
import { defaultBuildFor } from '../builds/buildChoice'

export type M3BaseMark = Exclude<ModelMark, 'downloading' | 'paused' | 'stopped'>

export const M3_OPENS: Target['state'][] = [
  'download',
  'running',
  'ready',
  'cloud',
  'nodes',
  'gated',
  'media',
  'memory'
]

export const M3_QUIET: Target['state'][] = ['download', 'gated', 'running', 'ready', 'cloud']

const M3_HINT: Partial<Record<Target['state'], string>> = {
  login: 'Log in',
  credits: 'Out of credits',
  plan: 'Needs a plan',
  update: 'Updates first',
  repair: 'Repairs first',
  new: 'Sets up first'
}

export function m3HintFor(x: Target | undefined): string {
  if (!x || x.disabled) return ''
  const own = M3_HINT[x.state]
  if (own) return own
  return x.inst.kind === 'local' && (needsDownload(x) || x.state === 'gated')
    ? 'Models missing'
    : ''
}

export function m3BlockedFor(x: Target | undefined, offlineCloud: boolean): string | undefined {
  if (offlineCloud) return 'Offline'
  if (!x) return 'Not available'
  return x.disabled ? x.status.split(' · ')[0] : undefined
}

type ModelState = 'here' | 'get' | 'cloud' | undefined

export function modelStateFor(s: Target | undefined): ModelState {
  const state = s?.state
  if (!s) return undefined
  if (state === 'running' || state === 'ready' || state === 'repair' || state === 'media')
    return 'here'
  if (state === 'download' || state === 'disk' || state === 'gated') return 'get'
  if (state === 'credits' || state === 'plan') return 'cloud'
  if (state === 'offline') return s.inst.kind === 'cloud' ? undefined : 'get'
  if (state === 'update' || state === 'nodes' || state === 'new') return s.fetch ? 'get' : 'here'
  if (state === 'cloud') return 'cloud'
  if (state === 'memory') return s.cost === 'May fail' ? 'here' : 'get'
  return undefined
}

export const m3DefaultTarget = (targets: Target[]): Target | undefined =>
  defaultBuildFor(targets, (x) => modelStateFor(x) === 'here')

export function m3MarkFor(s: Target | undefined): M3BaseMark {
  const m = modelStateFor(s)
  if (m === 'here') return 'installed'
  if (m === 'cloud') return 'cloud'
  if (m === 'get') return s?.inst.kind === 'cloud' ? 'none' : 'missing'
  return 'none'
}

export function m3StoppedIssueOf(d: TemplateDownload | undefined): M3Issue | undefined {
  if (!d || (d.status !== 'failed' && d.status !== 'paused')) return undefined
  const paused = d.status === 'paused'
  const disk = d.status === 'failed' && Boolean(d.disk)
  return {
    tone: 'warn',
    text: d.error || (paused ? 'The download is paused.' : 'The download stopped.'),
    short: [
      disk ? 'Not enough disk space' : `Download ${paused ? 'paused' : 'stopped'}`,
      percentOf(d) > 0 ? `at ${percentOf(d)}%` : ''
    ]
      .filter(Boolean)
      .join(disk ? ' · stopped ' : ' '),
    fix: paused ? 'Resume download' : 'Try the download again',
    fixShort: paused ? 'Resume' : 'Try again'
  }
}

export function m3NoteFor(rows: { mark: ModelMark }[], d: TemplateDownload | undefined): string {
  if (rows.some((r) => r.mark === 'downloading') && d)
    return d.status === 'downloading'
      ? `Downloading, ${percentOf(d)}% done. You can open it now.`
      : 'The download stopped. Open it and finish from the canvas.'
  if (rows.some((r) => r.mark === 'missing' || r.mark === 'downloading'))
    return 'Opens now. Missing models download from the canvas.'
  return ''
}

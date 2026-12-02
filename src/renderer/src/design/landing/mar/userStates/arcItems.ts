import { openDetail } from '../../useProto'
import { HUB_WORKFLOWS, hubLine, workflowThumb, type HubWorkflow } from '../explore/hubWorkflows'
import { downloadSize, usesNativeNodes, type CuratedRowId } from '../explore/hubCatalog'
import { curatedForHome, homeWorkflows } from '../explore/curatedRows'
import { EXAMPLES, runExample } from './examples'
import { openAppPage } from '../../appFlow'
import { can } from '../../milestones'
import { PROD_APPS, PROD_EXAMPLES, prodId, prodStill } from '../apps/prodApps'

/** One card on the Home's arc: an app or a template (a Hub workflow). */
export interface ArcItem {
  id: string
  label: string
  does: string
  kind: 'app' | 'template'
  /** Image, video or 3D: what a use-case chip groups it under. */
  topic: 'image' | 'video' | '3d' | 'audio'
  src: string
  /** What comes out, swept in on the front card (apps only). */
  after?: string
  focus?: [string, string]
  size?: string
  open: () => void
}

export const ARC_APPS: ArcItem[] = EXAMPLES.map((x) => ({
  id: x.app,
  label: x.label,
  does: x.does,
  kind: 'app',
  topic: x.kind === 'Video' ? 'video' : 'image',
  src: x.src,
  after: x.after,
  focus: x.focus,
  open: () => runExample(x)
}))

export const PROD_ARC_APPS: ArcItem[] = PROD_APPS.map((p) => ({
  id: prodId(p.slug),
  label: p.title,
  does: p.blurb,
  kind: 'app',
  topic: p.kind === 'Video' ? 'video' : 'image',
  src: prodStill(p.slug),
  after: PROD_EXAMPLES.find((x) => x.app === prodId(p.slug))?.after,
  open: () => openAppPage(prodId(p.slug))
}))

export const arcApps = (): ArcItem[] => (can.value.onboarding ? PROD_ARC_APPS : ARC_APPS)

function template(w: HubWorkflow): ArcItem {
  const [title, what] = w.title.split(':').map((x) => x.trim())
  return {
    id: w.id,
    label: what ? title! : w.title,
    does: what ?? hubLine(w),
    kind: 'template',
    topic: w.media,
    src: workflowThumb(w.id),
    size: downloadSize(w),
    open: () => openDetail('template', w.id)
  }
}

export const ARC_TEMPLATES: ArcItem[] = [...HUB_WORKFLOWS]
  .sort((a, b) => b.usage - a.usage)
  .map(template)

export const FEATURED = 12

const NATIVE_COVERS_FIRST = [
  'video_ltx2_3_i2v',
  'image_z_image_turbo',
  'video_minimax_h3_i2v',
  'image_moss_image_t2i',
  'video_wan2_2_14B_i2v',
  'image_qwen_image_2_1_t2i',
  'video_ltx2_5_i2v',
  'image_krea2_turbo_t2i',
  'video_minimax_h3_r2v',
  'image_qwen_image_2_1_image_edit',
  '3d_pixal3d_trellis2_image_to_model',
  'image_qwen_image_edit_2509'
]
const coverRank = (id: string): number => {
  const i = NATIVE_COVERS_FIRST.indexOf(id)
  return i < 0 ? NATIVE_COVERS_FIRST.length : i
}

export const NATIVE_ARC_TEMPLATES: ArcItem[] = [...HUB_WORKFLOWS]
  .filter(usesNativeNodes)
  .sort((a, b) => coverRank(a.id) - coverRank(b.id) || b.usage - a.usage)
  .map(template)

export const arcTemplates = (): ArcItem[] =>
  can.value.nativeTemplatesOnly ? NATIVE_ARC_TEMPLATES : ARC_TEMPLATES
export const featuredTemplates = (): ArcItem[] => arcTemplates().slice(0, FEATURED)

export const curatedTemplates = (id: CuratedRowId): ArcItem[] => curatedForHome(id).map(template)

export const homeTemplates = (): ArcItem[] => homeWorkflows().map(template)

/** Apps and templates taking turns, as one featured set. */
export function interleave(a: ArcItem[], b: ArcItem[], max: number): ArcItem[] {
  const out: ArcItem[] = []
  for (let i = 0; out.length < max && (i < a.length || i < b.length); i++) {
    if (a[i]) out.push(a[i]!)
    if (b[i] && out.length < max) out.push(b[i]!)
  }
  return out
}

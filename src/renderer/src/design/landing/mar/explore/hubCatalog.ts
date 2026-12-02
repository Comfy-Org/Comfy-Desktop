import { can } from '../../milestones'
import { HUB_WORKFLOWS, type HubWorkflow } from './hubWorkflows'
import { HUB_TAGS } from './hubTags'

export const usesNativeNodes = (w: HubWorkflow): boolean =>
  HUB_TAGS[w.id]?.openSource ?? w.runs !== 'cloud'

export const hubModels = (w: HubWorkflow): string[] => HUB_TAGS[w.id]?.models ?? [w.family]
export const hubTags = (w: HubWorkflow): string[] => HUB_TAGS[w.id]?.tags ?? [w.useCase]

export const hubCatalog = (): HubWorkflow[] =>
  can.value.nativeTemplatesOnly ? HUB_WORKFLOWS.filter(usesNativeNodes) : HUB_WORKFLOWS

export type CuratedRowId = 'new' | 'trending' | 'popular'

export interface CuratedRow {
  id: CuratedRowId
  label: string
  ids: string[]
}

export const CURATED_ROWS: CuratedRow[] = [
  {
    id: 'new',
    label: 'New models',
    ids: [
      'image_moss_image_t2i',
      '3d_idol_image_to_gaussian_splat',
      'image_moss_image_edit',
      'image_p_h3_image_edit',
      'video_pika_h3_flex_ref2va',
      'utility_nvidia_rtx_video_enhance',
      'video_fasth3_ominiref_r2v',
      'image_qwen_image_2_1_turbo_image_edit'
    ]
  },
  {
    id: 'trending',
    label: 'Trending',
    ids: [
      'image_z_image_turbo',
      'utility_seedvr2_7b_int8_upscale_image',
      'image_qwen_image_2_1_image_edit',
      'audio_ace_step1_5_xl_turbo',
      '3d_pixal3d_trellis2_image_to_model',
      'image_krea2_turbo_t2i',
      'video_wan_animate2',
      'template_qwen_multiangle.app'
    ]
  },
  {
    id: 'popular',
    label: 'Popular',
    ids: [
      'image_z_image_turbo',
      'image_qwen_image_2_1_t2i',
      'utility_seedvr2_7b_int8_upscale_image',
      'image_qwen_image_2_1_background_removal',
      'audio_ace_step1_5_xl_turbo',
      'video_wan2_2_14B_i2v',
      '3d_hunyuan3d-v2.1',
      'video_ltx2_3_i2v'
    ]
  }
]

export const HOME_ROW_PICKS: Record<CuratedRowId, number> = { new: 3, trending: 4, popular: 0 }

export const HEAVY_FIRST_GB = 30

export const isHeavy = (w: HubWorkflow): boolean => w.sizeGb > HEAVY_FIRST_GB

export function heavyNotFirst(list: HubWorkflow[]): HubWorkflow[] {
  const first = list.findIndex((w) => !isHeavy(w))
  if (first <= 0) return list
  return [list[first]!, ...list.slice(0, first), ...list.slice(first + 1)]
}

export const downloadSize = (w: HubWorkflow): string | undefined =>
  w.sizeGb > 0
    ? w.sizeGb < 1
      ? `${Math.round(w.sizeGb * 1000)} MB`
      : `${w.sizeGb.toFixed(1)} GB`
    : undefined

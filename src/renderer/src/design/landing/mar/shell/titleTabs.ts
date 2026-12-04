import { computed } from 'vue'
import { can } from '../../milestones'
import { buildPicker } from '../homeAgent/buildPicker'

export const marTabsOn = computed(() => can.value.breadcrumb && can.value.design)

export const titleBarPicksBuild = computed(
  () =>
    marTabsOn.value &&
    (!can.value.onboarding || (can.value.homeAgent && buildPicker.at === 'titlebar'))
)

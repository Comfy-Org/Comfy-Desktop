import { computed } from 'vue'
import { can } from '../../milestones'

export const marTabsOn = computed(() => can.value.breadcrumb && can.value.design)

export const titleBarPicksBuild = computed(() => marTabsOn.value && !can.value.onboarding)

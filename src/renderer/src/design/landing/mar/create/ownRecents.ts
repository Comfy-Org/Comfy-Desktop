import { computed } from 'vue'
import { allWorkflows } from '../../gallery'
import { hidesRecents } from '../../milestones'

export const recentWorkflows = computed(() => (hidesRecents.value ? [] : allWorkflows.value))

import { computed, ref } from 'vue'
import { flow, showHome, showScreen, type Screen } from '../setup/setupFlow'

export const setupScreen = ref<Screen | null>(null)

export const START_AT = [
  { value: 'onboarding', label: 'Onboarding' },
  { value: 'home', label: 'Home' }
] as const

export const startAt = computed({
  get: () => (flow.open && flow.takeover ? 'onboarding' : 'home'),
  set: (v: 'onboarding' | 'home') =>
    v === 'onboarding' ? showScreen((setupScreen.value = 'first')) : showHome()
})

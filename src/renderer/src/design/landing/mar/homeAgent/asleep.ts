import { reactive } from 'vue'

/**
 * Milestone 12 (DES-1328): builds shown as "Asleep" (stopped, and they wake
 * when you send), so Home's Builds and the Runs on menu say the same thing.
 * Filled by homeAgent.ts while milestone 12 is on, empty otherwise.
 */
export const asleep = reactive(new Set<string>())

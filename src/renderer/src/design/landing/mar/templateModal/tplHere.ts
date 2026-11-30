import { reactive } from 'vue'
import type { Template } from '../../mock'

export const tplHere = reactive<{ build: string; open?: (t: Template) => void }>({ build: '' })

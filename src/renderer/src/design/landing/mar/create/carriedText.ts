import { reactive, watch } from 'vue'
import { proto } from '../../useProto'

export const carried = reactive({ template: '', app: '', text: '' })

export function carryToTemplate(id: string, text: string): void {
  carried.template = id
  carried.app = ''
  carried.text = text
}

export function carryToApp(id: string, text: string): void {
  carried.app = id
  carried.template = ''
  carried.text = text
}

export const carriedFor = (kind: 'template' | 'app', id: string | undefined): boolean =>
  !!id && carried[kind] === id

watch(
  () => proto.detail,
  (detail) => {
    if (carried.template && (detail?.kind !== 'template' || detail.id !== carried.template))
      carried.template = ''
  }
)

import { reactive } from 'vue'

const keyOf = (templateId: string, instId: string): string => `${templateId}@${instId}`

const downloaded = reactive({ keys: [] as string[] })

export function markDownloaded(templateId: string, instId: string): void {
  const key = keyOf(templateId, instId)
  if (!downloaded.keys.includes(key)) downloaded.keys.push(key)
}

export const isDownloaded = (templateId: string, instId: string): boolean =>
  downloaded.keys.includes(keyOf(templateId, instId))

export function forgetDownloaded(templateId: string): void {
  downloaded.keys = downloaded.keys.filter((k) => !k.startsWith(`${templateId}@`))
  models.keys = models.keys.filter((k) => !k.startsWith(`${templateId}~`))
}

const modelKeyOf = (templateId: string, model: string, instId: string): string =>
  `${templateId}~${model}@${instId}`

const models = reactive({ keys: [] as string[] })

export function markModelDownloaded(templateId: string, model: string, instId: string): void {
  const key = modelKeyOf(templateId, model, instId)
  if (!models.keys.includes(key)) models.keys.push(key)
}

export const isModelDownloaded = (templateId: string, model: string, instId: string): boolean =>
  isDownloaded(templateId, instId) || models.keys.includes(modelKeyOf(templateId, model, instId))

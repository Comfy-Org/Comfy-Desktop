import type { Component } from 'vue'
import { CircleCheck, CircleX, Clock, TriangleAlert } from 'lucide-vue-next'

export type CheckTone = 'ok' | 'info' | 'warn' | 'block'

export const CHECK_ICONS: Record<CheckTone, Component> = {
  ok: CircleCheck,
  info: Clock,
  warn: TriangleAlert,
  block: CircleX
}

const TONE_RANK: Record<CheckTone, number> = { ok: 0, info: 1, warn: 2, block: 3 }

export const worstTone = (tones: CheckTone[], start: CheckTone = 'ok'): CheckTone =>
  tones.reduce((worst, t) => (TONE_RANK[t] > TONE_RANK[worst] ? t : worst), start)

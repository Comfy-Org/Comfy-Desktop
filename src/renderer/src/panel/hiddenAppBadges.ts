import type { AppBadge, HiddenAppCard, HiddenAppReason } from '../types/ipc'

type Translate = (key: string) => string

interface ChipWords {
  id: string
  text: string
  description: string
}

const REASON_WORDS: Partial<Record<HiddenAppReason, ChipWords>> = {
  hub_only: {
    id: 'hidden-hub-only',
    text: 'staffApps.reason.hubOnly',
    description: 'staffApps.reasonDescription.hubOnly'
  },
  unpublished: {
    id: 'hidden-unpublished',
    text: 'staffApps.reason.unpublished',
    description: 'staffApps.reasonDescription.unpublished'
  }
}

function chipOf(words: ChipWords, t: Translate): AppBadge {
  return {
    id: words.id,
    style: 'chip',
    text: { en: t(words.text) },
    description: { en: t(words.description) }
  }
}

function paidCrown(t: Translate): AppBadge {
  return {
    id: 'hidden-paid',
    style: 'crown',
    text: { en: t('staffApps.tags.paid') },
    description: { en: t('staffApps.tags.paidDescription') }
  }
}

function stageNoteOf(app: Pick<HiddenAppCard, 'stage' | 'page'>): string {
  if (app.stage !== 'off') return `staffApps.stageNotes.${app.stage}`
  return app.page === 'unchecked'
    ? 'staffApps.stageNotes.offUnchecked'
    : 'staffApps.stageNotes.offNoPage'
}

export function hiddenAppBadges(
  app: Pick<HiddenAppCard, 'stage' | 'page' | 'reasons' | 'tags'>,
  t: Translate
): AppBadge[] {
  const stage = chipOf(
    {
      id: `hidden-stage-${app.stage}`,
      text: `staffApps.stages.${app.stage}`,
      description: stageNoteOf(app)
    },
    t
  )
  const reasons = app.reasons.flatMap((reason) => {
    const words = REASON_WORDS[reason]
    return words ? [chipOf(words, t)] : []
  })
  return [stage, ...reasons, ...(app.tags.paid ? [paidCrown(t)] : [])]
}

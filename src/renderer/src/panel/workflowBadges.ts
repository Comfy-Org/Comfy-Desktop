import type { AppBadge, CatalogWorkflow } from '../types/ipc'

type Translate = (key: string) => string

const NEW_FOR_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_BADGES = 4

export function isNewWorkflow(
  workflow: Pick<CatalogWorkflow, 'publishedAt'>,
  now: number
): boolean {
  if (workflow.publishedAt === null) return false
  const published = Date.parse(workflow.publishedAt)
  if (Number.isNaN(published)) return false
  const age = now - published
  return age >= 0 && age <= NEW_FOR_DAYS * DAY_MS
}

function badgeOf(
  id: string,
  style: AppBadge['style'],
  text: string,
  description: string
): AppBadge {
  return { id, style, text: { en: text }, description: { en: description } }
}

function saysNew(badge: AppBadge): boolean {
  return badge.text.en.trim().toLocaleLowerCase() === 'new'
}

export function workflowBadges(
  workflow: Pick<CatalogWorkflow, 'badges' | 'license' | 'publishedAt'>,
  t: Translate,
  now: number
): AppBadge[] {
  const set = workflow.badges ?? []
  const credits =
    workflow.license === 'partner' && !set.some((badge) => badge.style === 'crown')
      ? [
          badgeOf(
            'workflow-uses-credits',
            'crown',
            t('workflows.badges.usesCredits'),
            t('workflows.badges.usesCreditsDescription')
          )
        ]
      : []
  const fresh =
    isNewWorkflow(workflow, now) && !set.some(saysNew)
      ? [
          badgeOf(
            'workflow-new',
            'chip',
            t('workflows.badges.new'),
            t('workflows.badges.newDescription')
          )
        ]
      : []
  return [...set, ...credits, ...fresh].slice(0, MAX_BADGES)
}

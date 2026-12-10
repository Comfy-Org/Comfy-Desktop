import type { AppRequestTeam, AppRequestUsage } from '../types/ipc'

export const APP_REQUEST_SURVEY_ID = '01a2343d-1c38-0000-a548-a72573a062c2'
export const APP_REQUEST_MAX_LENGTH = 500

const USAGE_QUESTION_ID = 'ea390e65-0dda-447a-a5e8-4ba88bb4c4a9'
const TEAM_QUESTION_ID = 'e7b133fb-2a15-475e-a585-3c9ab8079214'
const APP_QUESTION_ID = '77137191-24e3-48d7-aeed-763e74313f21'

type OnboardingUsage = 'work' | 'personal' | 'education'

const USAGE_ANSWERS: Record<AppRequestUsage, { answer: string; onboardingUsage: OnboardingUsage }> =
  {
    personal: { answer: 'Personal projects and fun', onboardingUsage: 'personal' },
    freelance: { answer: 'Freelance or independent client work', onboardingUsage: 'work' },
    inHouse: {
      answer: 'In-house work at a company (marketing, e-commerce, design)',
      onboardingUsage: 'work'
    },
    building: { answer: 'Building products or tools on top of ComfyUI', onboardingUsage: 'work' },
    learning: { answer: 'Learning or teaching', onboardingUsage: 'education' }
  }

const TEAM_ANSWERS: Record<AppRequestTeam, string> = {
  aiStudio: 'AI-first studio or startup (building tools or making content)',
  brand: 'In-house creative or marketing team at a brand',
  agency: 'Advertising agency or production company',
  film: 'Film, TV, animation or VFX',
  game: 'Game studio',
  design: 'Architecture, automotive or product design',
  other: 'Other'
}

export const APP_REQUEST_USAGE_CHOICES = Object.keys(USAGE_ANSWERS) as AppRequestUsage[]
export const APP_REQUEST_TEAM_CHOICES = Object.keys(TEAM_ANSWERS) as AppRequestTeam[]

type AppRequestSurveyProperties = Record<string, string | boolean>

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, APP_REQUEST_MAX_LENGTH) : ''
}

function isUsage(value: unknown): value is AppRequestUsage {
  return APP_REQUEST_USAGE_CHOICES.some((choice) => choice === value)
}

function isTeam(value: unknown): value is AppRequestTeam {
  return APP_REQUEST_TEAM_CHOICES.some((choice) => choice === value)
}

function answeredRequest(request: unknown): Record<string, string> | null {
  if (typeof request === 'string') {
    const app = cleanText(request)
    return app ? { [`$survey_response_${APP_QUESTION_ID}`]: app } : null
  }
  if (!request || typeof request !== 'object') return null
  const { usage, team, teamOther, app } = request as Record<string, unknown>
  const appText = cleanText(app)
  if (!appText || !isUsage(usage) || !isTeam(team)) return null
  const teamText = (team === 'other' && cleanText(teamOther)) || TEAM_ANSWERS[team]
  return {
    [`$survey_response_${USAGE_QUESTION_ID}`]: USAGE_ANSWERS[usage].answer,
    [`$survey_response_${TEAM_QUESTION_ID}`]: teamText,
    [`$survey_response_${APP_QUESTION_ID}`]: appText,
    q1_usage: USAGE_ANSWERS[usage].onboardingUsage
  }
}

export function appRequestSurveyProperties(
  request: unknown,
  submissionId: string
): AppRequestSurveyProperties | null {
  const answers = answeredRequest(request)
  if (!answers) return null
  return {
    $survey_id: APP_REQUEST_SURVEY_ID,
    $survey_submission_id: submissionId,
    $survey_completed: true,
    ...answers
  }
}

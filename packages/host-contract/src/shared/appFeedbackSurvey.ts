import type { AppFeedbackTopic } from '../types/ipc'

export const APP_FEEDBACK_SURVEY_ID = 'pending-app-feedback-survey'
export const APP_FEEDBACK_MAX_LENGTH = 500

const PENDING_SURVEY_PREFIX = 'pending-'

export function isAppFeedbackSurveyReady(surveyId: string = APP_FEEDBACK_SURVEY_ID): boolean {
  return surveyId.length > 0 && !surveyId.startsWith(PENDING_SURVEY_PREFIX)
}

const TOPIC_QUESTION_ID = 'pending-app-feedback-topic-question'
const DETAILS_QUESTION_ID = 'pending-app-feedback-details-question'

const TOPIC_ANSWERS: Record<AppFeedbackTopic, string> = {
  broken: "Something didn't work",
  results: "The results don't look right",
  idea: 'An idea or something missing',
  praise: 'Something I like'
}

export const APP_FEEDBACK_TOPIC_CHOICES = Object.keys(TOPIC_ANSWERS) as AppFeedbackTopic[]

type AppFeedbackSurveyProperties = Record<string, string | boolean>

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, APP_FEEDBACK_MAX_LENGTH) : ''
}

function isTopic(value: unknown): value is AppFeedbackTopic {
  return APP_FEEDBACK_TOPIC_CHOICES.some((choice) => choice === value)
}

export function appFeedbackSurveyProperties(
  feedback: unknown,
  appId: string,
  submissionId: string
): AppFeedbackSurveyProperties | null {
  if (!feedback || typeof feedback !== 'object' || !appId) return null
  const { topic, text } = feedback as Record<string, unknown>
  const details = cleanText(text)
  if (!isTopic(topic) || !details) return null
  return {
    $survey_id: APP_FEEDBACK_SURVEY_ID,
    $survey_submission_id: submissionId,
    $survey_completed: true,
    [`$survey_response_${TOPIC_QUESTION_ID}`]: TOPIC_ANSWERS[topic],
    [`$survey_response_${DETAILS_QUESTION_ID}`]: details,
    app_id: appId
  }
}

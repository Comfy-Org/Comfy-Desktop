import { describe, expect, it } from 'vitest'

import type { AppFeedback } from '../types/ipc'
import {
  APP_FEEDBACK_MAX_LENGTH,
  APP_FEEDBACK_SURVEY_ID,
  APP_FEEDBACK_TOPIC_CHOICES,
  appFeedbackSurveyProperties,
  isAppFeedbackSurveyReady
} from './appFeedbackSurvey'

const TOPIC = '$survey_response_pending-app-feedback-topic-question'
const DETAILS = '$survey_response_pending-app-feedback-details-question'

const FEEDBACK: AppFeedback = {
  topic: 'results',
  text: '  The faces come out blurry at 1K  '
}

describe('appFeedbackSurveyProperties', () => {
  it('sends both answers in the words the PostHog survey uses, with the app', () => {
    expect(appFeedbackSurveyProperties(FEEDBACK, 'image-and-video-studio', 'submission-1')).toEqual(
      {
        $survey_id: APP_FEEDBACK_SURVEY_ID,
        $survey_submission_id: 'submission-1',
        $survey_completed: true,
        [TOPIC]: "The results don't look right",
        [DETAILS]: 'The faces come out blurry at 1K',
        app_id: 'image-and-video-studio'
      }
    )
  })

  it.each([
    ['broken', "Something didn't work"],
    ['results', "The results don't look right"],
    ['idea', 'An idea or something missing'],
    ['praise', 'Something I like']
  ] as const)('words the %s topic as the survey choice', (topic, answer) => {
    expect(appFeedbackSurveyProperties({ topic, text: 'x' }, 'app', 's')?.[TOPIC]).toBe(answer)
  })

  it('offers the four topics in the order the form lists them', () => {
    expect(APP_FEEDBACK_TOPIC_CHOICES).toEqual(['broken', 'results', 'idea', 'praise'])
  })

  it('cuts the text to the longest answer the form allows', () => {
    const long = 'a'.repeat(APP_FEEDBACK_MAX_LENGTH + 20)
    const sent = appFeedbackSurveyProperties({ topic: 'idea', text: long }, 'app', 's')
    expect(sent?.[DETAILS]).toHaveLength(APP_FEEDBACK_MAX_LENGTH)
  })

  it.each([
    ['no topic', { text: 'hello' }],
    ['an unknown topic', { topic: 'bug', text: 'hello' }],
    ['no text', { topic: 'idea' }],
    ['blank text', { topic: 'idea', text: '   ' }],
    ['text that is not a string', { topic: 'idea', text: 42 }],
    ['a plain string', 'hello'],
    ['nothing', null]
  ])('sends nothing for %s', (_case, feedback) => {
    expect(appFeedbackSurveyProperties(feedback, 'app', 's')).toBeNull()
  })

  it('sends nothing without an app', () => {
    expect(appFeedbackSurveyProperties(FEEDBACK, '', 's')).toBeNull()
  })
})

describe('isAppFeedbackSurveyReady', () => {
  it('stays off while the survey ID is a placeholder', () => {
    expect(APP_FEEDBACK_SURVEY_ID.startsWith('pending-')).toBe(isAppFeedbackSurveyReady() === false)
    expect(isAppFeedbackSurveyReady('pending-app-feedback-survey')).toBe(false)
    expect(isAppFeedbackSurveyReady('')).toBe(false)
  })

  it('turns on for a real PostHog survey ID', () => {
    expect(isAppFeedbackSurveyReady('01a2343d-1c38-0000-a548-a72573a062c2')).toBe(true)
  })
})

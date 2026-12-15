import { describe, expect, it } from 'vitest'

import type { AppRequest } from '../types/ipc'
import {
  APP_REQUEST_SURVEY_ID,
  APP_REQUEST_TEAM_CHOICES,
  APP_REQUEST_USAGE_CHOICES,
  appRequestSurveyProperties
} from './appRequestSurvey'

const USAGE = '$survey_response_ea390e65-0dda-447a-a5e8-4ba88bb4c4a9'
const TEAM = '$survey_response_e7b133fb-2a15-475e-a585-3c9ab8079214'
const APP = '$survey_response_77137191-24e3-48d7-aeed-763e74313f21'

const REQUEST: AppRequest = {
  usage: 'freelance',
  team: 'game',
  teamOther: '',
  app: '  An app that colors line art  '
}

describe('appRequestSurveyProperties', () => {
  it('sends all three answers in the words the PostHog survey uses', () => {
    expect(appRequestSurveyProperties(REQUEST, 'submission-1')).toEqual({
      $survey_id: APP_REQUEST_SURVEY_ID,
      $survey_submission_id: 'submission-1',
      $survey_completed: true,
      [USAGE]: 'Freelance or independent client work',
      [TEAM]: 'Game studio',
      [APP]: 'An app that colors line art',
      q1_usage: 'work'
    })
  })

  it.each([
    ['personal', 'personal'],
    ['freelance', 'work'],
    ['inHouse', 'work'],
    ['building', 'work'],
    ['learning', 'education']
  ] as const)('records %s as the onboarding usage %s', (usage, onboardingUsage) => {
    expect(appRequestSurveyProperties({ ...REQUEST, usage }, 's')?.q1_usage).toBe(onboardingUsage)
  })

  it('has an answer for every usage and team choice', () => {
    for (const usage of APP_REQUEST_USAGE_CHOICES) {
      expect(appRequestSurveyProperties({ ...REQUEST, usage }, 's')?.[USAGE]).toBeTruthy()
    }
    for (const team of APP_REQUEST_TEAM_CHOICES) {
      expect(appRequestSurveyProperties({ ...REQUEST, team }, 's')?.[TEAM]).toBeTruthy()
    }
  })

  it('sends the typed team for Other', () => {
    const properties = appRequestSurveyProperties(
      { ...REQUEST, team: 'other', teamOther: '  Museum  ' },
      's'
    )

    expect(properties?.[TEAM]).toBe('Museum')
  })

  it('sends Other when the typed team is empty', () => {
    expect(appRequestSurveyProperties({ ...REQUEST, team: 'other' }, 's')?.[TEAM]).toBe('Other')
  })

  it('ignores typed team text for a listed team', () => {
    expect(appRequestSurveyProperties({ ...REQUEST, teamOther: 'Museum' }, 's')?.[TEAM]).toBe(
      'Game studio'
    )
  })

  it('cuts the app and the typed team to 500 characters', () => {
    const properties = appRequestSurveyProperties(
      { ...REQUEST, team: 'other', teamOther: 'y'.repeat(800), app: 'x'.repeat(800) },
      's'
    )

    expect(properties?.[APP]).toBe('x'.repeat(500))
    expect(properties?.[TEAM]).toBe('y'.repeat(500))
  })

  it('sends a plain text request as the app answer alone', () => {
    expect(appRequestSurveyProperties('  An app  ', 'submission-1')).toEqual({
      $survey_id: APP_REQUEST_SURVEY_ID,
      $survey_submission_id: 'submission-1',
      $survey_completed: true,
      [APP]: 'An app'
    })
  })

  it.each([
    ['an empty string', ''],
    ['only spaces', '   \n\t'],
    ['a number', 42],
    ['nothing', undefined],
    ['null', null],
    ['an empty app', { ...REQUEST, app: '  ' }],
    ['an unknown usage', { ...REQUEST, usage: 'hobby' }],
    ['an unknown team', { ...REQUEST, team: '$set' }],
    ['a missing usage', { team: 'game', teamOther: '', app: 'An app' }]
  ])('returns null for %s', (_label, request) => {
    expect(appRequestSurveyProperties(request, 's')).toBeNull()
  })
})

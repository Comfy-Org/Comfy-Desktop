import { describe, expect, it } from 'vitest'

import { isBenignBrowserErrorMessage } from './benignBrowserErrors'

describe('isBenignBrowserErrorMessage', () => {
  it.each([
    'ResizeObserver loop completed with undelivered notifications.',
    'ResizeObserver loop limit exceeded',
    'Uncaught ResizeObserver loop completed with undelivered notifications.',
    'Uncaught "ResizeObserver loop completed with undelivered notifications."'
  ])('treats %s as benign', (message) => {
    expect(isBenignBrowserErrorMessage(message)).toBe(true)
  })

  it.each([
    'TypeError: Cannot read properties of undefined',
    'Failed to construct ResizeObserver',
    'boom: ResizeObserver loop completed with undelivered notifications.',
    '',
    undefined,
    null,
    42
  ])('reports %s', (message) => {
    expect(isBenignBrowserErrorMessage(message)).toBe(false)
  })
})

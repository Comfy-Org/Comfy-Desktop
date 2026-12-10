import { describe, expect, it } from 'vitest'

import { lookupEnMessage } from '../lib/localeTestHelper'
import { LEAVE_PAGE_BUTTON, leavePagePrompt } from './leavePagePrompt'

describe('asking before a deployment replaces unsaved work in Comfy Cloud', () => {
  const prompt = leavePagePrompt((key) => lookupEnMessage(key) ?? key)

  it('offers Leave and Stay, with Stay as the default and the Esc answer', () => {
    expect(prompt.buttons).toEqual(['Leave', 'Stay'])
    expect(prompt.buttons?.[LEAVE_PAGE_BUTTON]).toBe('Leave')
    expect(prompt.defaultId).toBe(1)
    expect(prompt.cancelId).toBe(1)
  })

  it('says that unsaved changes will be lost', () => {
    expect(prompt.message).toBe('Leave this workflow?')
    expect(prompt.detail).toBe(
      "Opening this deployment reloads Comfy Cloud. Changes you haven't saved will be lost."
    )
  })
})

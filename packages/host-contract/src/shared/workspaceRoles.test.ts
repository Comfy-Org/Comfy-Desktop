import { describe, expect, it } from 'vitest'

import { canStartDeployments } from './workspaceRoles'

describe('canStartDeployments', () => {
  it.each(['owner', 'admin', 'member'])('offers deployment controls to a %s', (role) => {
    expect(canStartDeployments(role)).toBe(true)
  })

  it.each([undefined, ''])('hides deployment controls without a workspace role (%s)', (role) => {
    expect(canStartDeployments(role)).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'

import { offersDeploymentControls } from './workspaceRoles'

describe('offersDeploymentControls', () => {
  it.each(['owner', 'admin', 'member'])('offers deployment controls to a %s', (role) => {
    expect(offersDeploymentControls(role)).toBe(true)
  })

  it.each([undefined, '', '   '])(
    'hides deployment controls without a workspace role (%s)',
    (role) => {
      expect(offersDeploymentControls(role)).toBe(false)
    }
  )
})

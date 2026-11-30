import { describe, expect, it } from 'vitest'

import { isNewWindowDashboardPage, isShownDashboardPage } from './dashboardPages'

describe('isNewWindowDashboardPage', () => {
  it.each(['home', 'workflows', 'apps', 'assets', 'chooser'])(
    'accepts the sidebar page %s',
    (page) => {
      expect(isNewWindowDashboardPage(page)).toBe(true)
    }
  )

  it.each(['benchmarks', 'performance-test', 'settings', '', null, undefined, 3])(
    'rejects %s',
    (page) => {
      expect(isNewWindowDashboardPage(page)).toBe(false)
    }
  )
})

describe('isShownDashboardPage', () => {
  it.each(['home', 'apps', 'assets', 'chooser'])('accepts the sidebar page %s', (page) => {
    expect(isShownDashboardPage(page)).toBe(true)
  })

  it.each(['workflows', 'benchmarks', '', null, undefined])(
    'rejects %s while catalog workflows are turned off',
    (page) => {
      expect(isShownDashboardPage(page)).toBe(false)
    }
  )
})

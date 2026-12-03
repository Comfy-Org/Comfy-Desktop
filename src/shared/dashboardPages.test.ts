import { beforeEach, describe, expect, it, vi } from 'vitest'

const catalogWorkflows = vi.hoisted(() => ({ enabled: true }))
vi.mock('./catalogWorkflows', () => ({
  catalogWorkflowsEnabled: () => catalogWorkflows.enabled
}))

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
  beforeEach(() => {
    catalogWorkflows.enabled = true
  })

  it.each(['home', 'workflows', 'apps', 'assets', 'chooser'])(
    'accepts the sidebar page %s',
    (page) => {
      expect(isShownDashboardPage(page)).toBe(true)
    }
  )

  it.each(['benchmarks', '', null, undefined])('rejects %s', (page) => {
    expect(isShownDashboardPage(page)).toBe(false)
  })

  it.each(['workflows', 'benchmarks', '', null, undefined])(
    'rejects %s while catalog workflows are turned off',
    (page) => {
      catalogWorkflows.enabled = false
      expect(isShownDashboardPage(page)).toBe(false)
    }
  )
})

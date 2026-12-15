export const PLATFORM_SETTINGS_PATHS = {
  general: '/settings/general',
  people: '/settings/people',
  billing: '/settings/billing',
  plans: '/settings/billing/plans',
  console: '/',
  apiKeys: '/profile/api-keys'
} as const

export type PlatformSettingsPage = keyof typeof PLATFORM_SETTINGS_PATHS

export const PLATFORM_SETTINGS_PATHS = {
  general: '/settings/general',
  people: '/settings/people',
  billing: '/settings/billing'
} as const

export type PlatformSettingsPage = keyof typeof PLATFORM_SETTINGS_PATHS

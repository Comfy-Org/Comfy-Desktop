export const APP_MAKES = ['picture', 'video', 'sound', '3d'] as const
export const APP_INDUSTRIES = ['vfx', 'architecture', 'marketing', 'photography', 'social'] as const
export const APP_RUNS_ON = ['cloud', 'local'] as const

export type AppMakes = (typeof APP_MAKES)[number]
export type AppIndustry = (typeof APP_INDUSTRIES)[number]
export type AppRunsOn = (typeof APP_RUNS_ON)[number]

export interface AppTags {
  makes: AppMakes[]
  industries: AppIndustry[]
  runsOn: AppRunsOn[]
  paid: boolean
}

export function noAppTags(): AppTags {
  return { makes: [], industries: [], runsOn: [], paid: false }
}

function listed<T extends string>(allowed: readonly T[], value: unknown): T[] {
  if (!Array.isArray(value)) return []
  return allowed.filter((option) => value.includes(option))
}

export function parseAppTags(json: unknown): AppTags {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return noAppTags()
  const record = json as Record<string, unknown>
  return {
    makes: listed(APP_MAKES, record.makes),
    industries: listed(APP_INDUSTRIES, record.industries),
    runsOn: listed(APP_RUNS_ON, record.runs_on),
    paid: record.paid === true
  }
}

export const TELEMETRY_ORIGIN_KEY = 'telemetry_origin'
export const ORIGIN_ROLE_KEY = 'origin_role'

export const TELEMETRY_ORIGINS = [
  'desktop_main',
  'desktop_renderer',
  'hosted_frontend',
  'app_page'
] as const

export type TelemetryOrigin = (typeof TELEMETRY_ORIGINS)[number]

export const DESKTOP_RENDERER_ROLES = ['panel', 'title-bar', 'title-menu'] as const

export type DesktopRendererRole = (typeof DESKTOP_RENDERER_ROLES)[number]

export function asTelemetryOrigin(value: unknown): TelemetryOrigin | null {
  return (TELEMETRY_ORIGINS as readonly unknown[]).includes(value)
    ? (value as TelemetryOrigin)
    : null
}

export function asDesktopRendererRole(value: unknown): DesktopRendererRole | null {
  return (DESKTOP_RENDERER_ROLES as readonly unknown[]).includes(value)
    ? (value as DesktopRendererRole)
    : null
}

export function withTelemetryOrigin<T extends Record<string, unknown>>(
  properties: T,
  origin: TelemetryOrigin,
  role: unknown = null
): T {
  const out: Record<string, unknown> = { ...properties, [TELEMETRY_ORIGIN_KEY]: origin }
  const desktopRole = origin === 'desktop_renderer' ? asDesktopRendererRole(role) : null
  if (desktopRole) out[ORIGIN_ROLE_KEY] = desktopRole
  else delete out[ORIGIN_ROLE_KEY]
  return out as T
}

export function withDefaultTelemetryOrigin<T extends Record<string, unknown>>(
  properties: T,
  origin: TelemetryOrigin
): T {
  if (asTelemetryOrigin(properties[TELEMETRY_ORIGIN_KEY]) !== null) return properties
  return withTelemetryOrigin(properties, origin, properties[ORIGIN_ROLE_KEY])
}

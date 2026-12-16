export const TELEMETRY_ORIGIN_KEY = 'telemetry_origin'
export const ORIGIN_ROLE_KEY = 'origin_role'

export const TELEMETRY_ORIGINS = [
  'desktop_main',
  'desktop_renderer',
  'hosted_frontend',
  'app_page',
  'unknown'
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

export interface TelemetryAttribution {
  telemetry_origin: TelemetryOrigin
  origin_role?: DesktopRendererRole
}

export type Attributed<T> = Omit<T, keyof TelemetryAttribution> & TelemetryAttribution

export function telemetryAttributionOf(
  properties: Record<string, unknown>
): Partial<TelemetryAttribution> {
  const origin = asTelemetryOrigin(properties[TELEMETRY_ORIGIN_KEY])
  if (origin === null) return {}
  const role =
    origin === 'desktop_renderer' ? asDesktopRendererRole(properties[ORIGIN_ROLE_KEY]) : null
  return role ? { telemetry_origin: origin, origin_role: role } : { telemetry_origin: origin }
}

export function withTelemetryOrigin<T extends Record<string, unknown>>(
  properties: T,
  origin: TelemetryOrigin,
  role: unknown = null
): Attributed<T> {
  const out: Record<string, unknown> = { ...properties, [TELEMETRY_ORIGIN_KEY]: origin }
  const desktopRole = origin === 'desktop_renderer' ? asDesktopRendererRole(role) : null
  if (desktopRole) out[ORIGIN_ROLE_KEY] = desktopRole
  else delete out[ORIGIN_ROLE_KEY]
  return out as Attributed<T>
}

export function withDefaultTelemetryOrigin<T extends Record<string, unknown>>(
  properties: T,
  origin: TelemetryOrigin
): T | Attributed<T> {
  const current = asTelemetryOrigin(properties[TELEMETRY_ORIGIN_KEY])
  if (current !== null && !(ORIGIN_ROLE_KEY in properties)) return properties
  return withTelemetryOrigin(properties, current ?? origin, properties[ORIGIN_ROLE_KEY])
}

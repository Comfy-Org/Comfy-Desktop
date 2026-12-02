import { localSetup } from '../setup/setupFlow'

export type BuildDeviceKind = 'laptop' | 'pc-laptop' | 'monitor' | 'cloud'
export type BuildTone = 'iris' | 'tide'
export type BuildPlace = 'local' | 'cloud' | 'remote'

export const BUILD_TONES: Record<BuildTone, { glow: string; tint: string }> = {
  iris: { glow: '#989CFF', tint: '142 146 248' },
  tide: { glow: '#00C6E2', tint: '0 182 209' }
}

export const toneOf = (place: BuildPlace): BuildTone => (place === 'cloud' ? 'tide' : 'iris')

export function deviceKindOf(place: BuildPlace): BuildDeviceKind {
  if (place === 'cloud') return 'cloud'
  if (place === 'remote') return 'monitor'
  return localSetup.os === 'mac' ? 'laptop' : 'pc-laptop'
}

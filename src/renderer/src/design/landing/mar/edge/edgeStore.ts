import { reactive } from 'vue'

export type EdgeCase =
  | 'off'
  | 'e1'
  | 'e2-out'
  | 'e2-credits'
  | 'e2-pick'
  | 'e3'
  | 'e5'
  | 'e6'
  | 'e9'
  | 'e10'
  | 'e11'
  | 'e12'
  | 'e13'
  | 'e14'
  | 'e15'
  | 'e16'
  | 'e17'

export const EDGE_CASES: {
  value: EdgeCase
  label: string
  where: string
  v3?: boolean
  appAssets?: boolean
}[] = [
  { value: 'off', label: 'Off', where: '' },
  {
    value: 'e1',
    label: 'E1 Offline first launch',
    where: 'First launch › Set up. Try again, then the connection comes back on its own.'
  },
  {
    value: 'e2-out',
    label: 'E2 Download fails · signed out',
    where: 'Template modal › download failed, logged out.'
  },
  {
    value: 'e2-credits',
    label: 'E2 Download fails · no credits',
    where: 'Template modal › download failed, out of credits.'
  },
  {
    value: 'e2-pick',
    label: 'E2 Download fails · pick another build',
    where: 'Template modal › download failed on a workflow Cloud cannot run.'
  },
  { value: 'e3', label: 'E3 Disk full', where: 'Template modal › download stopped, disk full.' },
  {
    value: 'e5',
    label: 'E5 Start fails twice',
    where: 'A build’s tab › ComfyUI still could not start after Restart.'
  },
  {
    value: 'e6',
    label: 'E6 Models not downloadable',
    where: 'ComfyUI › Krea street opens with a model that needs you, listed in Issues.'
  },
  { value: 'e9', label: 'E9 Install fails', where: 'First launch › the install stops halfway.' },
  {
    value: 'e10',
    label: 'E10 Can’t run locally',
    where: 'First launch › Set up on an Intel Mac.'
  },
  {
    value: 'e11',
    label: 'E11 No Cloud credits',
    where: 'Template modal › a Cloud workflow, out of credits.'
  },
  {
    value: 'e12',
    label: 'E12 Login fails',
    where: 'Home › the login banner after a rejected login.'
  },
  {
    value: 'e13',
    label: 'E13 Own workflow · missing models',
    where: 'Library › Workflows › krea-street opens with a missing model, listed in Issues.',
    v3: true
  },
  {
    value: 'e14',
    label: 'E14 Own workflow · build removed',
    where: 'Library › Workflows › hero-shot-v4, its build is gone: pick another.',
    v3: true
  },
  {
    value: 'e15',
    label: 'E15 Own workflow · needs newer ComfyUI',
    where: 'Library › Workflows › hero-shot-v4 needs a newer ComfyUI than My Local 1.',
    v3: true
  },
  {
    value: 'e16',
    label: 'E16 Own workflow · Cloud while offline',
    where: 'Library › Workflows › terraces-i2v-cloud while offline.',
    v3: true
  },
  {
    value: 'e17',
    label: 'E17 Asset preview missing',
    where: 'Assets › two cards whose preview won’t load show their type, extension and No preview.',
    appAssets: true
  }
]

export const BROKEN_PREVIEWS = ['terraces_still.png', 'surfer_slowmo_00014.mp4']

export const edgeCase = reactive<{ id: EdgeCase }>({ id: 'off' })

export const SIMULATED_RECONNECT_MS = 6000

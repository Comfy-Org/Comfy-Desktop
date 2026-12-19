import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

const displayName = 'Comfy'
const storageName = 'Comfy Desktop'

function preserveDesktopProfile(): void {
  app.setName(storageName)
  if (app.commandLine.hasSwitch('user-data-dir')) return

  const profile = path.join(app.getPath('appData'), storageName)
  fs.mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
}

if (process.type === 'browser' && app.isPackaged) {
  if (app.name === displayName) preserveDesktopProfile()
  app.once('ready', () => app.setName(displayName))
}

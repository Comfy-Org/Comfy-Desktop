import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { STAGING_CLOUD_PREVIEW_ORIGIN } from './config'

if (STAGING_CLOUD_PREVIEW_ORIGIN) {
  const hostname = new URL(STAGING_CLOUD_PREVIEW_ORIGIN).hostname
  const profile = path.join(`${app.getPath('userData')}-cloud-previews`, hostname)
  fs.mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
}

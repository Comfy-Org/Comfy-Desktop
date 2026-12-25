import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { unexpectedFiles } from './shippedFiles.mjs'

const { DESKTOP_EXECUTABLE, RELEASE_TAG, GITHUB_STEP_SUMMARY, GITHUB_EVENT_NAME } = process.env
if (!DESKTOP_EXECUTABLE || !RELEASE_TAG) throw new Error('Set DESKTOP_EXECUTABLE and RELEASE_TAG')

const resources = process.platform === 'darwin' ? '../Resources' : 'resources'
const archive = path.resolve(path.dirname(DESKTOP_EXECUTABLE), resources, 'app.asar')
const tracked = execFileSync(
  'git',
  ['ls-tree', '-r', '-z', '--name-only', `refs/tags/${RELEASE_TAG}`],
  {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  }
).split('\0')
const extra = unexpectedFiles(archive, tracked)
if (extra.length) {
  const noun = extra.length === 1 ? 'file' : 'files'
  const message = `${RELEASE_TAG} contains ${extra.length} unexpected ${noun} in app.asar. Run the file check locally for details.`
  if (GITHUB_STEP_SUMMARY) {
    appendFileSync(GITHUB_STEP_SUMMARY, `\n**Warning** ${message}\n`)
    console.log(`::warning::${message}`)
  } else {
    console.error(message, extra)
  }
  if (GITHUB_EVENT_NAME !== 'pull_request') process.exitCode = 1
} else {
  console.log(`All file paths in app.asar match ${RELEASE_TAG} or known build output directories.`)
}

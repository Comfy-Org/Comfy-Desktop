import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, type ElectronApplication } from '@playwright/test'
import { isolatedElectronLaunch } from './isolatedElectron'

async function postHog(path: string, body?: object) {
  const project = process.env.POSTHOG_STAGING_PROJECT_ID
  const key = process.env.POSTHOG_PERSONAL_API_KEY
  if (!project || !/^\d+$/.test(project) || !key) {
    throw new Error('Set POSTHOG_STAGING_PROJECT_ID and POSTHOG_PERSONAL_API_KEY')
  }
  const response = await fetch(`https://us.posthog.com/api/projects/${project}/${path}`, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000)
  })
  if (!response.ok) throw new Error(`PostHog returned HTTP ${response.status}`)
  return response.json()
}

type Start = 'setup' | 'home' | { installPath: string }

async function registerLocalBuild(home: string, installPath: string) {
  const data = join(home, '.local', 'share', 'comfyui-desktop-2')
  await mkdir(data, { recursive: true })
  const build = {
    id: 'telemetry-cpu',
    name: 'Local CPU',
    sourceId: 'git',
    installPath,
    venvPath: join(installPath, '.venv'),
    status: 'installed',
    installedOnce: true,
    launchMode: 'window',
    launchArgs: '--cpu --disable-auto-launch'
  }
  await writeFile(join(data, 'installations.json'), JSON.stringify([build]))
}

async function prepareLaunch(home: string, start: Start) {
  const executablePath = process.env.DESKTOP_EXECUTABLE
  if (process.platform !== 'linux') throw new Error('Run this check on Linux')
  if (!executablePath) throw new Error('Set DESKTOP_EXECUTABLE to the packaged Linux executable')
  const project = await postHog('')
  if (!/\bstaging\b/i.test(project.name) || !project.api_token?.startsWith('phc_')) {
    throw new Error('Expected a staging PostHog project with an ingestion token')
  }
  const { args, env } = isolatedElectronLaunch(home, [])
  delete env.POSTHOG_PERSONAL_API_KEY
  delete env.E2E
  delete env.COMFY_DESKTOP_POSTHOG_HOST
  env.COMFY_CLOUD_ISSUER = 'https://stagingcloud.comfy.org'
  env.COMFY_DESKTOP_POSTHOG_API_KEY = project.api_token
  const profile = join(home, '.config', 'comfyui-desktop-2')
  await mkdir(profile, { recursive: true })
  const settings = {
    firstUseCompleted: start !== 'setup',
    homeTourDone: true,
    telemetryEnabled: true,
    language: 'en'
  }
  await writeFile(join(profile, 'settings.json'), JSON.stringify(settings))
  if (typeof start === 'object') await registerLocalBuild(home, start.installPath)
  return { profile, options: { executablePath, args, env } }
}

async function runDesktop(
  home: string,
  start: Start,
  exercise: (app: ElectronApplication) => Promise<void>
) {
  const { profile, options } = await prepareLaunch(home, start)
  const app = await _electron.launch(options)
  try {
    const version = await app.evaluate(({ app }) => app.isPackaged && app.getVersion())
    if (!version) throw new Error('Expected packaged Desktop')
    await exercise(app)
    const id = (await readFile(join(profile, 'posthog-anonymous-distinct-id.txt'), 'utf8')).trim()
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Expected a fresh anonymous ID')
    return { id, version }
  } finally {
    await app.close()
  }
}

type Run = { id: string; version: string }
type ExpectedEvent = [string, Record<string, string>?]

async function readEvents(id: string) {
  const query = `SELECT event, properties.client AS client, properties.env AS env,
      properties.is_packaged AS packaged, properties.app_version AS version, toString(uuid) AS uuid,
      properties.action AS action, properties.exit_path AS exit_path, properties.entrypoint AS entrypoint,
      properties.source_id AS source_id, properties.reason AS reason, properties.step AS step,
      properties.from_page AS from_page, properties.page AS page
    FROM events WHERE timestamp >= now() - INTERVAL 30 MINUTE
      AND distinct_id = '${id}' AND startsWith(event, 'comfy.')
    ORDER BY timestamp`
  const { results, columns }: { results: unknown[][]; columns: string[] } = await postHog(
    'query/',
    {
      query: { kind: 'HogQLQuery', query },
      refresh: 'force_blocking'
    }
  )
  return results.map((row) => Object.fromEntries(columns.map((key, i) => [key, row[i]])))
}

async function verifyDelivery({ id, version }: Run, actions: ExpectedEvent[]) {
  const expected: ExpectedEvent[] = [
    ['comfy.platform.session.started'],
    ['comfy.platform.app.first_launch'],
    ['comfy.platform.app.language_resolved'],
    ...actions,
    ['comfy.platform.session.ended', { reason: 'quit' }]
  ]
  const names = new Set(expected.map(([event]) => event))
  const required = expected.map(([event, fields]) =>
    expect.objectContaining({
      event,
      client: 'desktop',
      env: 'staging',
      packaged: true,
      version,
      uuid: expect.stringMatching(/^[a-f0-9-]{36}$/),
      ...fields
    })
  )
  let received: Record<string, unknown>[] = []
  let previousIds: string | undefined
  await expect
    .poll(
      async () => {
        const events = await readEvents(id)
        received = events.filter(({ event, source_id }) => {
          if (event === 'comfy.platform.install.method.selected' && source_id === 'standalone')
            return false
          return names.has(String(event)) || !String(event).startsWith('comfy.platform.')
        })
        const ids = received
          .map((row) => row.uuid)
          .sort()
          .join(',')
        const stable = ids === previousIds
        previousIds = ids
        return { stable, count: received.length, events: received }
      },
      { timeout: 400_000, intervals: [10000, 20000, 30000] }
    )
    .toEqual({ stable: true, count: expected.length, events: expect.arrayContaining(required) })
  console.table(received.map(({ event, uuid }) => ({ event, uuid })))
}

export async function checkDelivery(
  start: Start,
  exercise: (app: ElectronApplication) => Promise<void>,
  actions: ExpectedEvent[]
) {
  const home = await mkdtemp(join(tmpdir(), 'desktop-posthog-'))
  try {
    const run = await runDesktop(home, start, exercise)
    await verifyDelivery(run, actions)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

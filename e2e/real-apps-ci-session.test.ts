import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { PROFILE_DIR } from './support/realApp'

const AUTH_FILE = 'comfy-cloud-auth.bin'
const SEED_TOKEN = process.env['REAL_APPS_CLOUD_REFRESH_TOKEN'] ?? ''
const ROTATED_TOKEN_FILE = process.env['REAL_APPS_ROTATED_TOKEN_FILE'] ?? ''

let inheritedAppsUrl: string | undefined

test.describe.configure({ mode: 'serial' })

test.beforeAll(() => {
  inheritedAppsUrl = process.env['COMFY_APPS_URL']
  delete process.env['COMFY_APPS_URL']
})

test.afterAll(() => {
  if (inheritedAppsUrl !== undefined) process.env['COMFY_APPS_URL'] = inheritedAppsUrl
})

async function launch(): Promise<AppContext> {
  await mkdir(PROFILE_DIR, { recursive: true })
  return launchApp(
    {
      profileDir: PROFILE_DIR,
      settings: { firstUseCompleted: true, telemetryEnabled: false, language: 'en' }
    },
    { stayOnHome: true }
  )
}

function expiredAccessToken(): string {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'none', typ: 'JWT' })}.${part({ exp: 1 })}.`
}

async function authFileOf(ctx: AppContext): Promise<string> {
  const userData = await ctx.app.evaluate(({ app }) => app.getPath('userData'))
  return path.join(userData, AUTH_FILE)
}

async function seal(ctx: AppContext, text: string): Promise<Buffer> {
  const sealed = await ctx.app.evaluate(
    ({ safeStorage }, plain) => safeStorage.encryptString(plain).toString('base64'),
    text
  )
  return Buffer.from(sealed, 'base64')
}

async function unseal(ctx: AppContext, sealed: Buffer): Promise<string> {
  return ctx.app.evaluate(
    ({ safeStorage }, b64) => safeStorage.decryptString(Buffer.from(b64, 'base64')),
    sealed.toString('base64')
  )
}

function refreshTokenOf(vault: unknown): string | null {
  const record = (vault ?? {}) as { grant?: { refreshToken?: unknown }; refreshToken?: unknown }
  const token = record.grant?.refreshToken ?? record.refreshToken
  return typeof token === 'string' && token.length > 0 ? token : null
}

test('@real-apps-session seed the Comfy Cloud sign-in from a refresh token kept in a CI secret', async () => {
  test.skip(!SEED_TOKEN, 'REAL_APPS_CLOUD_REFRESH_TOKEN not set')
  const ctx = await launch()
  try {
    const file = await authFileOf(ctx)
    const grant = { accessToken: expiredAccessToken(), refreshToken: SEED_TOKEN, expiresAt: 1 }
    const sealed = await seal(ctx, JSON.stringify(grant))
    expect(refreshTokenOf(JSON.parse(await unseal(ctx, sealed)))).toBe(SEED_TOKEN)
    await ctx.cleanup()
    await rm(file, { force: true })
    await writeFile(file, sealed)
  } catch (err) {
    await ctx.cleanup().catch(() => {})
    throw err
  }
})

test('@real-apps-session save the rotated refresh token for the next CI run', async () => {
  test.skip(!ROTATED_TOKEN_FILE, 'REAL_APPS_ROTATED_TOKEN_FILE not set')
  const ctx = await launch()
  try {
    await expect
      .poll(
        async () =>
          (await ctx.panel.evaluate<{ status: string }>(`window.api.refreshCreditBalance()`))
            .status,
        { timeout: 60_000, intervals: [2000], message: 'Desktop could not use the kept sign-in' }
      )
      .toBe('ready')
    const sealed = await readFile(await authFileOf(ctx)).catch(() => null)
    expect(sealed, 'Desktop kept no Comfy Cloud sign-in in the test profile').not.toBeNull()
    const token = refreshTokenOf(JSON.parse(await unseal(ctx, sealed!)))
    expect(token, 'the kept sign-in has no refresh token').not.toBeNull()
    await mkdir(path.dirname(ROTATED_TOKEN_FILE), { recursive: true })
    await writeFile(ROTATED_TOKEN_FILE, token!, { mode: 0o600 })
  } finally {
    await ctx.cleanup()
  }
})

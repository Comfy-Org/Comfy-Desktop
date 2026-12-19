import http from 'node:http'
import { init } from '../lib/i18n'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startLoopbackListener, type LoopbackListener } from './loopback'
import { SignInFailure } from './signInFailure'

function get(url: string): Promise<{ status: number; body: string; contentType?: string }> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          body += chunk
        })
        res.on('end', () => {
          const contentType = res.headers['content-type']
          resolve({
            status: res.statusCode ?? 0,
            body,
            ...(typeof contentType === 'string' ? { contentType } : {})
          })
        })
      })
      .on('error', reject)
  })
}
const drain = (): Promise<void> => new Promise((r) => setImmediate(r))

describe('loopback listener', () => {
  let listener: LoopbackListener | undefined
  beforeEach(() => init('en'))
  afterEach(() => listener?.close())

  it('uses the current Desktop language for invalid, successful and failed callbacks', async () => {
    listener = await startLoopbackListener({ expectedState: 'st', timeoutMs: 5000 })
    init('zh')
    const invalid = await get(`${listener.redirectUri}?state=wrong&code=x`)
    expect(invalid.body).toContain('<html lang="zh">')
    expect(invalid.body).toContain('登录响应无效')
    const success = await get(`${listener.redirectUri}?state=st&code=real`)
    expect(success.body).toContain('<html lang="zh">')
    expect(success.body).toContain('返回 Comfy Desktop')
    expect(success.body).toContain('已授权。你可以关闭此标签页。')
    expect(await listener.waitForCode()).toEqual({ code: 'real' })

    listener = await startLoopbackListener({ expectedState: 'st', timeoutMs: 5000 })
    const error = await get(`${listener.redirectUri}?state=st&error=access_denied`)
    expect(error.body).toContain('未能登录')
    expect(error.body).toContain('请返回 Comfy Desktop 重新登录。')
    await expect(listener.waitForCode()).rejects.toMatchObject({ reason: 'cancelled' })
  })

  it('resolves the code on a matching-state callback', async () => {
    listener = await startLoopbackListener({ expectedState: 'st', timeoutMs: 5000 })
    const codeP = listener.waitForCode()
    const response = await get(`${listener.redirectUri}?state=st&code=the-code`)
    expect(response).toMatchObject({ status: 200, contentType: 'text/html; charset=utf-8' })
    expect(response.body).toContain('<html lang="en">')
    expect(response.body).toContain('Return to Comfy Desktop')
    expect(response.body).toContain('Access granted. You can close this tab.')
    expect(response.body).not.toContain('<script')
    expect(response.body).toContain('<style>')
    expect(await codeP).toEqual({ code: 'the-code' })
    await expect(get(listener.redirectUri)).rejects.toThrow()
  })

  it('ignores a wrong-state callback (400) and keeps listening (not aborted)', async () => {
    listener = await startLoopbackListener({ expectedState: 'st', timeoutMs: 5000 })
    const codeP = listener.waitForCode()
    let settled = false
    void codeP.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      }
    )

    const invalidResponse = await get(`${listener.redirectUri}?state=WRONG&code=x`)
    expect(invalidResponse.status).toBe(400)
    expect(invalidResponse.body).toContain('Invalid sign-in response')
    await drain()
    expect(settled).toBe(false)

    await get(`${listener.redirectUri}?state=st&code=real`)
    expect(await codeP).toEqual({ code: 'real' })
  })

  it('rejects when the IdP reports an error (matching state)', async () => {
    listener = await startLoopbackListener({ expectedState: 'st', timeoutMs: 5000 })
    const codeP = listener.waitForCode()
    const response = await get(`${listener.redirectUri}?state=st&error=access_denied`)
    expect(response.status).toBe(200)
    expect(response.body).toContain('Sign-in unsuccessful')
    expect(response.body).toContain('try signing in again')
    await expect(codeP).rejects.toThrow(/access_denied/)
  })

  it.for([
    { query: 'error=access_denied', reason: 'cancelled', oauthError: 'access_denied' },
    { query: 'error=server_error', reason: 'idp_error', oauthError: 'server_error' },
    { query: '', reason: 'idp_error', oauthError: undefined }
  ])('reports a callback with $query as $reason', async ({ query, reason, oauthError }) => {
    listener = await startLoopbackListener({ expectedState: 'st', timeoutMs: 5000 })
    const codeP = listener.waitForCode()
    await get(`${listener.redirectUri}?state=st&${query}`)
    await expect(codeP).rejects.toMatchObject({ name: 'SignInFailure', reason, oauthError })
  })

  it('reports a callback that never comes as a timeout', async () => {
    listener = await startLoopbackListener({ expectedState: 'st', timeoutMs: 20 })
    await expect(listener.waitForCode()).rejects.toMatchObject({
      name: 'SignInFailure',
      reason: 'timeout'
    })
  })
  it('stops listening with the reason the app gave for ending the wait', async () => {
    const abort = new AbortController()
    listener = await startLoopbackListener({
      expectedState: 'st',
      timeoutMs: 5000,
      signal: abort.signal
    })
    const redirectUri = listener.redirectUri

    abort.abort(new SignInFailure('Sign-in restarted from Comfy Desktop', 'restarted'))

    await expect(listener.waitForCode()).rejects.toMatchObject({ reason: 'restarted' })
    await expect(get(`${redirectUri}?state=st&code=late`)).rejects.toThrow()
  })

  it('refuses to start for a sign-in that was already ended', async () => {
    const abort = new AbortController()
    abort.abort(new SignInFailure('Sign-in restarted from Comfy Desktop', 'restarted'))

    await expect(
      startLoopbackListener({ expectedState: 'st', timeoutMs: 5000, signal: abort.signal })
    ).rejects.toMatchObject({ reason: 'restarted' })
  })
})

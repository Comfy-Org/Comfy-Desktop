import { afterEach, describe, expect, it } from 'vitest'
import { init } from '../lib/i18n'
import { passkeyBannerScript } from './passkeyBanner'
import { renderDoneHtml, renderErrorHtml, renderPopupBridgeHtml } from './firebaseBridge/bridgeHtml'
import { getFirebaseConfig } from './firebaseBridge/config'

const firebase = `
  export function initializeApp() {}
  export function getAuth() {}
  export class GoogleAuthProvider { addScope() {} }
  export class GithubAuthProvider extends GoogleAuthProvider {}
  export async function getRedirectResult() {}
  let attempts = 0
  export async function signInWithPopup() {
    if (++attempts === 1) throw { code: 'auth/popup-blocked' }
    if (attempts === 2) throw new Error('<b>Provider error</b>')
    return { user: { toJSON: () => ({}) } }
  }
`

const pages: HTMLIFrameElement[] = []

function openPage(html: string, sdk = firebase): HTMLIFrameElement {
  const frame = document.createElement('iframe')
  const imports = Object.fromEntries(
    Array.from(
      html.matchAll(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-[\w-]+\.js/g),
      ([url]) => [url, `data:text/javascript,${encodeURIComponent(sdk)}`]
    )
  )
  frame.srcdoc = html.replace(
    '<head>',
    `<head>
    <script type="importmap">${JSON.stringify({ imports })}</script>
    <script>
      window.fetch = async () => ({ ok: true })
      window.setTimeout = (fn) => { window.tick = fn }
    </script>`
  )
  pages.push(frame)
  document.body.append(frame)
  return frame
}

afterEach(() => {
  for (const frame of pages.splice(0)) frame.remove()
})

describe.each([
  {
    locale: 'en',
    passkey: 'Passkeys are not supported in Comfy Desktop on macOS.',
    waiting: 'Waiting for GitHub...',
    unavailable: 'Sign-in unavailable',
    action: 'Continue with GitHub',
    retry: 'Try sign-in again',
    failed: 'Sign-in failed',
    done: "You're signed in",
    first: 'Returning to Comfy Desktop in 3…',
    next: 'Returning to Comfy Desktop in 2…',
    last: 'Returning to Comfy Desktop…'
  },
  {
    locale: 'zh',
    passkey: 'macOS 版 Comfy Desktop 不支持通行密钥。',
    waiting: '正在等待 GitHub…',
    unavailable: '暂时无法登录',
    action: '使用 GitHub 继续',
    retry: '重新登录',
    failed: '登录失败',
    done: '登录成功',
    first: '3 秒后返回 Comfy Desktop…',
    next: '2 秒后返回 Comfy Desktop…',
    last: '正在返回 Comfy Desktop…'
  }
])(
  'sign-in pages in $locale',
  ({ locale, action, retry, failed, done, first, next, last, passkey, waiting, unavailable }) => {
    it('adds a localized Mac warning without changing the provider page language', () => {
      init(locale)
      const page = document.implementation.createHTMLDocument()
      page.documentElement.lang = 'fr'
      new Function('document', passkeyBannerScript())(page)
      const banner = page.getElementById('comfy-passkey-banner')
      expect(banner?.textContent).toContain(passkey)
      expect(banner?.lang).toBe(locale)
      expect(page.documentElement.lang).toBe('fr')
    })

    it('explains when Firebase cannot start', async () => {
      init(locale)
      const html = renderPopupBridgeHtml(getFirebaseConfig('dev'), 'github.com')
      const frame = openPage(
        html,
        firebase.replace('function getAuth() {}', 'function getAuth() { throw new Error() }')
      )
      await expect
        .poll(() => frame.contentDocument?.querySelector('h1')?.textContent)
        .toBe(unavailable)
    })

    it('renders the failure with the literal provider detail', async () => {
      init(locale)
      const frame = openPage(renderErrorHtml('<b>denied</b> & "aborted"'))
      await expect.poll(() => frame.contentDocument?.querySelector('h1')?.textContent).toBe(failed)
      expect(frame.contentDocument?.documentElement.lang).toBe(locale)
      expect(frame.contentDocument?.querySelector('.error-block')?.textContent).toBe(
        '<b>denied</b> & "aborted"'
      )
    })

    it.each(['redirect', 'popup'])('counts down after a successful %s', async (flow) => {
      init(locale)
      const config = { ...getFirebaseConfig('dev'), appId: '</script><p>injected</p>' }
      const frame = openPage(
        flow === 'redirect' ? renderDoneHtml() : renderPopupBridgeHtml(config, 'github.com')
      )
      const heading = () => frame.contentDocument?.querySelector('h1')?.textContent
      if (flow === 'popup') {
        const button = () => frame.contentDocument?.querySelector('button')
        await expect.poll(() => button()?.textContent?.trim()).toBe(action)
        button()!.click()
        expect(button()?.disabled).toBe(true)
        expect(button()?.textContent?.trim()).toBe(waiting)
        await expect.poll(heading).toBe(retry)
        expect(frame.contentDocument?.querySelector('.error-block')?.textContent).toBe(
          '<b>Provider error</b>'
        )
        button()!.click()
      }
      await expect.poll(heading).toBe(done)
      const doc = frame.contentDocument!
      expect(doc.documentElement.lang).toBe(locale)
      expect(doc.body.innerText).not.toContain('injected')
      const countdown = doc.querySelector('#countdown')!
      const tick = () => Reflect.get(frame.contentWindow!, 'tick')()
      expect(countdown.textContent).toBe(first)
      tick()
      expect(countdown.textContent).toBe(next)
      tick()
      tick()
      expect(countdown.textContent).toBe(last)
    })
  }
)

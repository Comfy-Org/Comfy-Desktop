import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './launchApp'
import { WebContentsPage } from './support/cdpPages'
import { getShellOpenExternalCalls } from './support/devHooks'
import { claimsOf, FakeCloud, reply, FAKE_CLOUD_SUBJECT } from './support/fakeCloud'

const video = '/apps/video-generator/desktop.html'
const billing = 'https://platform.example.test/settings/billing'
const destination = billing + '?workspace=A'
const root = process.env['COMFY_WEBSITE_PUBLIC']
const wait = { timeout: 20000 }

test('Video Generator retries the same inputs after adding credits @macos', async () => {
  if (!root) return test.skip(true, 'Set COMFY_WEBSITE_PUBLIC to the website public directory')
  test.setTimeout(90000)
  const submissions: string[] = []
  const users: unknown[] = []
  let funded = false
  const result = await readFile(path.join(root, '../e2e/assets/plain_video.mp4'))
  const cloud = new FakeCloud(async (req, res, { pathname }) => {
    if (pathname === '/v1/deployments') {
      reply(res, 200, { deployments: [] })
    } else if (pathname === '/api/billing/balance') {
      reply(res, 200, { balance: 0 })
    } else if (pathname === '/apps/apps.json') {
      reply(res, 200, [
        { id: 'video-generator', page: video, title: 'Video Generator', blurb: 'Generate videos.' }
      ])
    } else if (pathname === '/apps/session/') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(
        `<script>window.comfyHubSession={cloud:location.origin,billing:'${billing}',copy:()=>key=>key}</script>`
      )
    } else if (pathname.startsWith('/apps/')) {
      try {
        const file = await readFile(path.join(root, pathname))
        const type = pathname.endsWith('.html')
          ? 'text/html'
          : pathname.endsWith('.js')
            ? 'text/javascript'
            : 'text/css'
        res.writeHead(200, { 'content-type': type })
        res.end(file)
      } catch {
        res.writeHead(404).end()
      }
    } else if (pathname === '/api/auth/partner-node/renew') {
      reply(res, 200, {
        token: req.headers.authorization?.slice(7),
        expires_at: new Date(Date.now() + 5400000).toISOString()
      })
    } else if (pathname === '/api/billing/capabilities') {
      const allowed = funded || submissions.length === 0
      reply(res, 200, {
        capabilities: { can_top_up: true, can_run_workflows: allowed },
        denied_reasons: allowed ? {} : { can_run_workflows: 'no_funds' }
      })
    } else if (pathname === '/api/prompt') {
      users.push(claimsOf(req))
      let data = ''
      for await (const chunk of req) data += chunk
      submissions.push(data)
      if (funded) reply(res, 200, { prompt_id: 'retry' })
      else reply(res, 402, { error: { reason: 'no_funds' } })
    } else if (pathname === '/api/jobs/retry') {
      reply(res, 200, { status: 'completed', outputs_count: 1 })
    } else if (pathname === '/api/history_v2/retry') {
      reply(res, 200, {
        retry: {
          status: { completed: true },
          outputs: { save: { videos: [{ filename: 'retry.mp4', type: 'output' }] } }
        }
      })
    } else if (pathname === '/api/view') {
      res.writeHead(200, { 'content-type': 'video/mp4' })
      res.end(result)
    } else return false
    return true
  })
  await cloud.start()
  try {
    const ctx = await launchApp(
      {
        invisibleWindows: true,
        opsFlags: { 'apps-row': true },
        extraEnv: {
          COMFY_APPS_URL: cloud.url + '/apps/',
          COMFY_CLOUD_ISSUER: cloud.url,
          COMFY_BUILDER_BASE_URL: cloud.url,
          COMFY_DEPLOY_BASE_URL: cloud.url
        },
        settings: { firstUseCompleted: true, telemetryEnabled: false }
      },
      { stayOnHome: true }
    )
    const stop = cloud.completeSignInsLikeABrowser(ctx.app)
    try {
      const card = '[data-testid="app-card-video-generator"]'
      await ctx.panel.waitForVisible('[data-testid="home-apps"]')
      await ctx.panel.click('[data-testid="app-sidebar-apps"]')
      await ctx.panel.waitForVisible(card)
      await ctx.panel.click(card)
      const app = new WebContentsPage(ctx.app, video)
      await expect.poll(() => app.exists('.where-run button').catch(() => false), wait).toBe(true)

      await app.evaluate('window.comfyDesktopAuth.requestSignIn()')
      await expect
        .poll(() => app.evaluate('window.comfyDesktopAuth.getState()'), wait)
        .toMatchObject({ workspaceId: 'A', userId: FAKE_CLOUD_SUBJECT })

      await app.evaluate("document.querySelector('.where-run button').click()")
      await app.evaluate(`document.querySelector('.where-run [data-value="cloud"]').click()`)
      await expect.poll(() => app.textOf('.where-run button')).toContain('Comfy Cloud')
      await app.evaluate(`for(const [id,value] of [['prompt','Balloon over bay'],['seed','4769']]) {
        const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}))
      }`)
      await expect
        .poll(() => app.evaluate("document.querySelector('#prompt').value"))
        .toBe('Balloon over bay')

      const run = () => app.evaluate("document.querySelector('#go').click()")
      await run()
      await expect
        .poll(() => app.evaluate('document.body.innerText'), wait)
        .toContain('Your Comfy account is out of credits.')
      const pay = '.fail a[data-track="add-credits"][href]'
      await expect.poll(() => app.textOf(pay)).toBe('Add credits')
      await app.evaluate(`document.querySelector('${pay}').click()`)
      await expect.poll(() => getShellOpenExternalCalls(ctx.app)).toContain(destination)
      funded = true
      await app.evaluate("window.dispatchEvent(new Event('focus'))")
      await expect.poll(() => app.evaluate("document.getElementById('go').disabled")).toBe(false)
      expect(await app.url()).toContain(video)
      expect(
        await app.evaluate(
          "[document.querySelector('#prompt').value, document.querySelector('#seed').value]"
        )
      ).toEqual(['Balloon over bay', '4769'])
      expect(submissions).toHaveLength(1)
      await run()
      await expect.poll(() => app.exists('#feed video'), wait).toBe(true)
      expect(submissions).toHaveLength(2)
      const graphs = submissions.map((body) => JSON.parse(body).prompt)
      expect(graphs[0]).toBeInstanceOf(Object)
      expect(Array.isArray(graphs[0])).toBe(false)
      expect(graphs[1]).toEqual(graphs[0])
      const inputs = Object.values<{ inputs: object }>(graphs[0]).flatMap((node) =>
        Object.values(node.inputs)
      )
      expect(inputs).toContainEqual(expect.stringContaining('Balloon over bay'))
      expect(inputs).toContain(4769)
      for (const claims of users)
        expect(claims).toMatchObject({ workspace_id: 'A', sub: FAKE_CLOUD_SUBJECT })
      expect(
        (await getShellOpenExternalCalls(ctx.app)).filter((url) => url === destination)
      ).toHaveLength(1)
      expect(cloud.authorizeUrls).toHaveLength(1)
    } finally {
      await stop()
      await ctx.cleanup()
    }
  } finally {
    await cloud.stop()
  }
})

const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')

const url = process.env.COMFY_WORKSPACE_URL
app.whenReady().then(() => {
  const deadline = setTimeout(() => {
    console.error('Hosted Home did not become visible during offline startup')
    app.exit(1)
  }, 10000)
  const timer = setInterval(async () => {
    const view = BrowserWindow.getAllWindows()
      .flatMap((win) => win.contentView.children)
      .find((child) => child.getVisible() && child.webContents?.getURL() === url)
    if (!view) return
    clearInterval(timer)
    const page = view.webContents
    const state = await page.executeJavaScript(`({
      controlled: !!navigator.serviceWorker.controller,
      hasContent: document.body.innerText.trim().length > 0,
      cachedHome: document.querySelector('main')?.innerText.trim() === 'Cached Home'
    })`)
    state.proxy = await page.session.resolveProxy(url)
    writeFileSync(process.env.E2E_HOME_RESULT, JSON.stringify(state))
    clearTimeout(deadline)
    app.quit()
  }, 50)
})

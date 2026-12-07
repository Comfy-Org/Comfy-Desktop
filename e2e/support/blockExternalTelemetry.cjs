const { app } = require('electron')

app.on('session-created', (session) => {
  session.webRequest.onBeforeRequest(
    {
      urls: [
        '*://*.datadoghq.com/*',
        '*://browser-intake-us5-datadoghq.com/*',
        '*://*.datadoghq.eu/*',
        '*://*.datad0g.com/*',
        '*://*.ddog-gov.com/*',
        '*://*.posthog.com/*'
      ]
    },
    (_request, callback) => callback({ cancel: true })
  )
})

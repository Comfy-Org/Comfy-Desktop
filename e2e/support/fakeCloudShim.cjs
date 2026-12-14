const port = process.env.E2E_FAKE_CLOUD_PORT
const hosts = new Set((process.env.E2E_FAKE_CLOUD_HOSTS || '').split(',').filter(Boolean))

if (port && hosts.size > 0) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
  const realFetch = globalThis.fetch
  globalThis.fetch = function fakeCloudFetch(input, init) {
    const request = input instanceof Request ? input : null
    const url = new URL(request ? request.url : String(input))
    if (url.protocol !== 'https:' || !hosts.has(url.hostname)) return realFetch(input, init)
    const target = `https://127.0.0.1:${port}${url.pathname}${url.search}`
    const headers = new Headers(init?.headers ?? request?.headers)
    headers.set('x-fake-cloud-host', url.hostname)
    return realFetch(request ? new Request(target, request) : target, { ...init, headers })
  }
}

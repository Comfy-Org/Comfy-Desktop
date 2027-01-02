import http from 'node:http'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
const Q = '/private/tmp/claude-501/s/294743307642/scratchpad/qa'
const UP = 'http://127.0.0.1:18591'
const L2 = fs.readFileSync(`${Q}/list2.txt`, 'utf8').trim().split(/\s+/)
const log = `${Q}/walk-log.jsonl`
fs.writeFileSync(log, '')
let published = false
http.createServer(async (req, res) => {
  const url = new URL(req.url, UP)
  const isWalkPage = url.pathname === '/api/v1/catalog/items' && url.searchParams.get('surface') === 'desktop_starters'
  if (isWalkPage && url.searchParams.has('cursor') && !published) {
    published = true
    const out = execFileSync('node', [`${Q}/publish.mjs`, ...L2]).toString()
    const rec = JSON.parse(out)
    fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), publish: rec.status, revision: rec.after.revision, before_page: url.search }) + '\n')
  }
  const chunks = []
  for await (const c of req) chunks.push(c)
  const headers = { ...req.headers, host: '127.0.0.1:18591' }
  const up = await fetch(UP + req.url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }).catch((e) => ({ error: e }))
  if (up.error) { res.writeHead(502); res.end(); return }
  const body = Buffer.from(await up.arrayBuffer())
  if (url.pathname === '/api/v1/catalog/items') {
    let uids = null
    try { uids = JSON.parse(body.toString()).items.map((i) => i.uid) } catch {}
    fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), path: url.pathname + url.search, status: up.status, count: uids?.length ?? null, uids }) + '\n')
  }
  const h = {}
  up.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) h[k] = v })
  res.writeHead(up.status, h)
  res.end(body)
}).listen(18599, '127.0.0.1', () => console.log('proxy on 18599'))

import { spawn, type ChildProcess, type SpawnOptions } from 'child_process'

export const FAKE_TOKEN = 't'.repeat(64)

const SCRIPT = String.raw`
const http = require('http')
const args = process.argv.slice(1)
const behaviour = args[args.indexOf('--data') + 1] || 'ready'
const verified = args.includes('--verify')
const token = '${FAKE_TOKEN}'
const say = (event) => process.stdout.write(JSON.stringify(event) + '\n')
const stdinEnds = (then) => { process.stdin.on('end', then); process.stdin.resume() }
if (behaviour.startsWith('fatal-')) {
  const code = Number(behaviour.slice(6))
  say({ event: 'fatal', code: 'x', exit: code, message: 'no' })
  process.exit(code)
} else if (behaviour === 'garbage') {
  process.stdout.write('not json\n')
  stdinEnds(() => process.exit(0))
} else if (behaviour === 'silent') {
  stdinEnds(() => process.exit(0))
} else if (behaviour === 'stubborn') {
  process.stdin.resume()
  setInterval(() => {}, 1000)
} else {
  const requests = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer ' + token) {
        res.writeHead(401).end('{"error":"unauthorised"}')
        return
      }
      if (req.headers.origin !== undefined) {
        res.writeHead(403).end('{"error":"browser"}')
        return
      }
      if (req.url === '/api/search') {
        const request = JSON.parse(body)
        requests.push(request)
        if (behaviour === 'drop') {
          res.writeHead(200, { 'content-type': 'application/json', 'content-length': 1000 })
          res.write('{"protocol":')
          setTimeout(() => req.socket.destroy(), 20)
          return
        }
        const reply = behaviour === 'slow' ? 4000 : 0
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ protocol: 2, request, results: [], total: 0, answer: 'nothing_fits', unknown_total: 0, install_state: 'unknown', models_skipped: 0, data: { version: '2.3.0' }, ignored: [] }))
        }, reply)
        return
      }
      res.writeHead(404).end('{}')
    })
  })
  server.listen(0, '127.0.0.1', () => {
    const protocol = behaviour.startsWith('protocol-') ? Number(behaviour.slice(9)) : 2
    say({ event: 'ready', protocol, port: server.address().port, token, verified, sidecar: '0.4.0',
      accepts: { major: 2, min_minor: 0 }, bundle: { version: '2.3.0' }, kinds: ['template'],
      answers: ['templates', 'agent', 'not_a_request', 'nothing_fits'] })
  })
  stdinEnds(() => process.exit(0))
}
`

export function spawnFakeSidecar(
  _python: string,
  args: readonly string[],
  options: SpawnOptions
): ChildProcess {
  return spawn(process.execPath, ['-e', SCRIPT, '--', ...args], options)
}

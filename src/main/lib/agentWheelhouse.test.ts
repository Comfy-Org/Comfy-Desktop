import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AGENT_WHEELHOUSE,
  clearWheelhouse,
  findLinksArgs,
  MAX_ATTEMPTS,
  findWheelLink,
  indexUrlsFromArgs,
  isStagedPin,
  parseSelectedWheels,
  projectPageUrl,
  stageWheels,
  stagedPins,
  stagedWheels,
  wheelhousePath
} from './agentWheelhouse'
import type { StageDeps } from './agentWheelhouse'

const WHEEL = 'comfy_agent-0.2.0-py3-none-win_amd64.whl'
const BODY = Buffer.from('wheel-bytes-'.repeat(1000))
const SHA = crypto.createHash('sha256').update(BODY).digest('hex')
const ALIYUN = 'https://mirrors.aliyun.com/pypi/simple/'
const PYPI = 'https://pypi.org/simple/'

function page(href: string, name = WHEEL): string {
  return `<html><body><a href="${href}" data-requires-python="&gt;=3.10">${name}</a></body></html>`
}

describe('parseSelectedWheels', () => {
  it('reads the wheel uv picks for each package from verbose dry-run output', () => {
    const output = [
      'DEBUG Sending fresh GET request for: https://pypi.org/simple/comfy-agent/',
      `DEBUG Selecting: comfy-agent==0.2.0 [compatible] (${WHEEL})`,
      'DEBUG Selecting: comfy-agent-go==0.2.0 [preference] (comfy_agent_go-0.2.0-py3-none-win_amd64.whl)',
      `DEBUG Selecting: comfy-agent==0.2.0 [compatible] (${WHEEL})`,
      'DEBUG Selecting: some-sdist==1.0 [compatible] (some_sdist-1.0.tar.gz)',
      'Would install 2 packages'
    ].join('\r\n')
    expect(parseSelectedWheels(output)).toEqual([
      { name: 'comfy-agent', version: '0.2.0', filename: WHEEL },
      {
        name: 'comfy-agent-go',
        version: '0.2.0',
        filename: 'comfy_agent_go-0.2.0-py3-none-win_amd64.whl'
      }
    ])
  })
})

describe('findWheelLink', () => {
  it('resolves a relative mirror link and keeps its sha256', () => {
    const pageUrl = projectPageUrl(ALIYUN, 'Comfy_Agent')
    expect(pageUrl).toBe('https://mirrors.aliyun.com/pypi/simple/comfy-agent/')
    const link = findWheelLink(page(`../../packages/ab/cd/${WHEEL}#sha256=${SHA}`), pageUrl, WHEEL)
    expect(link).toEqual({
      url: `https://mirrors.aliyun.com/pypi/packages/ab/cd/${WHEEL}`,
      sha256: SHA
    })
  })

  it('reads absolute links and ignores other files', () => {
    const html =
      page(`https://files.example.org/x/other.whl#sha256=${SHA}`, 'other.whl') +
      page(`https://files.example.org/x/${WHEEL}#sha256=${SHA.toUpperCase()}`)
    expect(findWheelLink(html, `${PYPI}comfy-agent/`, WHEEL)).toEqual({
      url: `https://files.example.org/x/${WHEEL}`,
      sha256: SHA
    })
    expect(findWheelLink(html, `${PYPI}comfy-agent/`, 'missing.whl')).toBeNull()
  })
})

describe('indexUrlsFromArgs', () => {
  it('lists the index and extra index urls in order', () => {
    expect(
      indexUrlsFromArgs(['--index-url', ALIYUN, '--extra-index-url', PYPI, '--offline'])
    ).toEqual([ALIYUN, PYPI])
  })
})

describe('stageWheels', () => {
  let installPath: string
  let pages: Map<string, string>
  let calls: { url: string; resumedFrom: number }[]
  let plan: ((dest: string) => void)[]

  const wheels = [{ name: 'comfy-agent', version: '0.2.0', filename: WHEEL }]

  function deps(): StageDeps {
    return {
      fetchText: async (url) => pages.get(url) ?? null,
      downloadFile: async (url, dest) => {
        calls.push({ url, resumedFrom: fs.existsSync(dest) ? fs.statSync(dest).size : 0 })
        const step = plan.shift()
        if (!step) throw new Error('no plan')
        step(dest)
      },
      sleep: async () => {}
    }
  }

  const writeUpTo = (bytes: number) => (dest: string) => {
    const have = fs.existsSync(dest) ? fs.statSync(dest).size : 0
    fs.appendFileSync(dest, BODY.subarray(have, bytes))
    if (bytes < BODY.length) throw new Error('Download stalled: no data for 30s')
  }

  beforeEach(() => {
    installPath = fs.mkdtempSync(path.join(os.tmpdir(), 'wheelhouse-'))
    pages = new Map([
      [`${ALIYUN}comfy-agent/`, page(`../../packages/${WHEEL}#sha256=${SHA}`)],
      [`${PYPI}comfy-agent/`, page(`https://files.pythonhosted.org/p/${WHEEL}#sha256=${SHA}`)]
    ])
    calls = []
    plan = []
  })

  afterEach(() => {
    fs.rmSync(installPath, { recursive: true, force: true })
  })

  it('retries a dropped download from where it stopped and stages the wheel for uv', async () => {
    plan = [writeUpTo(4000), writeUpTo(9000), writeUpTo(BODY.length)]
    const result = await stageWheels(installPath, wheels, [ALIYUN, PYPI], {
      signal: new AbortController().signal,
      deadline: Date.now() + 60_000,
      deps: deps()
    })
    expect(result).toEqual({ staged: [WHEEL], failed: [] })
    expect(calls.map((c) => c.resumedFrom)).toEqual([0, 4000, 9000])
    expect(calls[0]!.url).toBe(`https://mirrors.aliyun.com/pypi/packages/${WHEEL}`)
    expect(fs.readFileSync(path.join(wheelhousePath(installPath), WHEEL))).toEqual(BODY)
    expect(findLinksArgs(installPath)).toEqual(['--find-links', AGENT_WHEELHOUSE])
  })

  it('keeps a partial wheel out of the folder uv reads and resumes it on the next run', async () => {
    plan = [writeUpTo(5000)]
    const first = await stageWheels(installPath, wheels, [ALIYUN], {
      signal: new AbortController().signal,
      deadline: Date.now() + 1_000,
      deps: deps()
    })
    expect(first.failed).toEqual([WHEEL])
    expect(stagedWheels(installPath)).toEqual([])
    expect(findLinksArgs(installPath)).toEqual([])

    plan = [writeUpTo(BODY.length)]
    const second = await stageWheels(installPath, wheels, [ALIYUN], {
      signal: new AbortController().signal,
      deadline: Date.now() + 60_000,
      deps: deps()
    })
    expect(second.staged).toEqual([WHEEL])
    expect(calls.at(-1)!.resumedFrom).toBe(5000)
  })

  it('drops a download whose hash does not match and does not stage it', async () => {
    plan = Array.from({ length: MAX_ATTEMPTS }, () => (dest: string) => {
      fs.writeFileSync(dest, 'corrupt')
    })
    const result = await stageWheels(installPath, wheels, [ALIYUN], {
      signal: new AbortController().signal,
      deadline: Date.now() + 60_000,
      deps: deps()
    })
    expect(result.failed).toEqual([WHEEL])
    expect(calls.map((c) => c.resumedFrom)).toEqual(Array(MAX_ATTEMPTS).fill(0))
    expect(stagedWheels(installPath)).toEqual([])
  })

  it('falls through to the next index when the first does not list the wheel', async () => {
    pages.delete(`${ALIYUN}comfy-agent/`)
    plan = [writeUpTo(BODY.length)]
    const result = await stageWheels(installPath, wheels, [ALIYUN, PYPI], {
      signal: new AbortController().signal,
      deadline: Date.now() + 60_000,
      deps: deps()
    })
    expect(result.staged).toEqual([WHEEL])
    expect(calls[0]!.url).toBe(`https://files.pythonhosted.org/p/${WHEEL}`)
  })

  it('stops looking up indexes once the staging deadline passes', async () => {
    const asked: string[] = []
    const result = await stageWheels(installPath, wheels, [ALIYUN, PYPI], {
      signal: new AbortController().signal,
      deadline: Date.now() + 50,
      deps: {
        ...deps(),
        fetchText: (url, signal) => {
          asked.push(url)
          return new Promise((_, reject) =>
            signal.addEventListener('abort', () => reject(new Error('aborted')))
          )
        }
      }
    })
    expect(result.failed).toEqual([WHEEL])
    expect(asked).toEqual([`${ALIYUN}comfy-agent/`])
    expect(calls).toEqual([])
  })

  it('matches staged wheels to pins by normalized name and version', () => {
    fs.mkdirSync(wheelhousePath(installPath))
    fs.writeFileSync(path.join(wheelhousePath(installPath), WHEEL), '')
    const staged = stagedPins(installPath)
    expect(isStagedPin(staged, 'Comfy_Agent==0.2.0')).toBe(true)
    expect(isStagedPin(staged, 'comfy-agent==0.1.8')).toBe(false)
    expect(isStagedPin(staged, 'comfy-agent-go==0.2.0')).toBe(false)
  })

  it('leaves a wheel to uv when no index gives a sha256 for it', async () => {
    pages = new Map([[`${ALIYUN}comfy-agent/`, page(`../../packages/${WHEEL}`)]])
    const result = await stageWheels(installPath, wheels, [ALIYUN], {
      signal: new AbortController().signal,
      deadline: Date.now() + 60_000,
      deps: deps()
    })
    expect(result).toEqual({ staged: [], failed: [WHEEL] })
    expect(calls).toEqual([])
  })

  it('does nothing once cancelled and clears everything on request', async () => {
    const stop = new AbortController()
    stop.abort()
    const result = await stageWheels(installPath, wheels, [ALIYUN], {
      signal: stop.signal,
      deadline: Date.now() + 60_000,
      deps: deps()
    })
    expect(result.failed).toEqual([WHEEL])
    expect(calls).toEqual([])
    await clearWheelhouse(installPath)
    expect(fs.existsSync(wheelhousePath(installPath))).toBe(false)
  })
})

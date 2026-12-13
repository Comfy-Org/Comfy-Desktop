import { execFileSync, spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it, vi } from 'vitest'

const dirs = vi.hoisted(() => ({ state: '' }))
vi.mock('./paths', () => ({ stateDir: () => dirs.state }))

import {
  clearUpdateLeftover,
  databaseCandidates,
  identifyDbLockHolder,
  isDbLockFailure,
  isLeftoverFromUpdate,
  runsMainPy,
  UPDATE_LEFTOVER_WINDOW_MS,
  type DbLockHolder,
  type UpdateLeftoverDeps
} from './comfyDbLock'

describe('isDbLockFailure', () => {
  it.each([
    "RuntimeError: Could not acquire lock on database '/x/user/comfyui.db'. Another process",
    'Database is locked. Another ComfyUI process is already using this database.',
    'Database lock held by pid 1234 (python main.py), started 10:02'
  ])('recognizes %s', (line) => {
    expect(isDbLockFailure(`noise\n${line}\nTraceback: ImportError: unrelated`)).toBe(true)
  })

  it('ignores runtime SQLite busy errors and empty tails', () => {
    expect(isDbLockFailure('sqlite3.OperationalError: database is locked')).toBe(false)
    expect(isDbLockFailure(undefined)).toBe(false)
  })
})

describe('databaseCandidates', () => {
  const cwd = path.resolve('/installs/one')
  const main = path.join('ComfyUI', 'main.py')

  it('defaults to the ComfyUI user directory', () => {
    expect(databaseCandidates(cwd, ['-s', main])).toEqual([
      path.join(cwd, 'ComfyUI', 'user', 'comfyui.db')
    ])
  })

  it('follows --user-directory, keeping the older fixed default as a second guess', () => {
    const userDir = path.resolve('/data/user')
    expect(databaseCandidates(cwd, ['-s', main, '--user-directory', userDir])).toEqual([
      path.join(userDir, 'comfyui.db'),
      path.join(cwd, 'ComfyUI', 'user', 'comfyui.db')
    ])
  })

  it('uses a pinned sqlite --database-url and ignores non-file databases', () => {
    const db = path.resolve('/legacy/user/comfyui.db')
    expect(databaseCandidates(cwd, ['-s', main, `--database-url=sqlite:///${db}`])).toEqual([db])
    expect(databaseCandidates(cwd, ['-s', main, '--database-url', 'sqlite:///:memory:'])).toEqual(
      []
    )
    expect(databaseCandidates(cwd, ['--database-url', 'postgresql://x'])).toEqual([])
  })
})

describe('runsMainPy', () => {
  it.each([
    ['C:\\Python\\python.exe -s ComfyUI\\main.py --port 8188', true],
    ['"C:\\Python\\python.exe" "main.py" --listen', true],
    ['/usr/bin/python3 main.py', true],
    ['/opt/c/.venv/bin/python -s /opt/c/ComfyUI/main.py', true],
    ['python.exe -m pip install torch', false],
    ['python.exe domain.py', false],
    ['python.exe main.pyc', false],
    ['', false]
  ])('%s -> %s', (cmd, expected) => {
    expect(runsMainPy(cmd)).toBe(expected)
  })
})

function hasTool(cmd: string, versionFlag: string): boolean {
  try {
    execFileSync(cmd, [versionFlag], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

describe.runIf(
  process.platform === 'linux' && hasTool('python3', '--version') && hasTool('lsof', '-v')
)('identifyDbLockHolder (real lock holder)', () => {
  it('names a main.py holding the lock file, with its age, and not as this install', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'db-lock-holder-'))
    dirs.state = path.join(root, 'state')
    const install = path.join(root, 'install')
    const other = path.join(root, 'elsewhere')
    fs.mkdirSync(path.join(install, 'ComfyUI', 'user'), { recursive: true })
    fs.mkdirSync(other, { recursive: true })
    const lockFile = path.join(install, 'ComfyUI', 'user', 'comfyui.db.lock')
    fs.writeFileSync(
      path.join(other, 'main.py'),
      `import fcntl, os, sys, time\nfd = os.open(sys.argv[1], os.O_RDWR | os.O_CREAT)\nfcntl.flock(fd, fcntl.LOCK_EX)\nprint('locked', flush=True)\ntime.sleep(60)\n`
    )
    const holder = spawn('python3', [path.join(other, 'main.py'), lockFile], {
      stdio: ['ignore', 'pipe', 'ignore']
    })
    try {
      await new Promise((r) => holder.stdout!.once('data', r))
      const found = await identifyDbLockHolder({
        sessionKey: 'inst-1',
        installationId: 'inst-1',
        installPath: install,
        cwd: install,
        args: ['-s', path.join('ComfyUI', 'main.py')],
        probeTimeoutMs: 25_000
      })
      expect(found).toMatchObject({
        pid: holder.pid,
        source: 'lsof',
        sameInstall: false,
        runsMainPy: true
      })
      expect(found!.ageS).toBeGreaterThanOrEqual(0)
    } finally {
      holder.kill('SIGKILL')
      fs.rmSync(root, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('isLeftoverFromUpdate', () => {
  const quitAt = 1_000_000_000
  const now = quitAt + 90_000
  const holder = (over: Partial<DbLockHolder> = {}): DbLockHolder => ({
    pid: 77,
    source: 'restart_manager',
    sameInstall: true,
    name: 'python.exe',
    runsMainPy: true,
    ageS: 3_000,
    startedMs: quitAt - 3_000_000,
    startToken: 'tok-77',
    ...over
  })

  const started = [{ pid: 77, startTime: 'tok-77' }]

  it('accepts a same-install ComfyUI the previous Desktop started, from before the update quit', () => {
    expect(isLeftoverFromUpdate(holder(), quitAt, now, started)).toBe(true)
    expect(isLeftoverFromUpdate(holder({ source: 'lsof' }), quitAt, now, started)).toBe(true)
  })

  it.each([
    ['nothing was recorded at the update quit', []],
    ['the pid is not one Desktop started', [{ pid: 78, startTime: 'tok-77' }]],
    ['the pid was reused by another process', [{ pid: 77, startTime: 'tok-other' }]]
  ])('rejects a ComfyUI the user started themselves: %s', (_label, recorded) => {
    expect(isLeftoverFromUpdate(holder(), quitAt, now, recorded)).toBe(false)
  })

  it('rejects a whole-second macOS start time that rounds down to before the quit', () => {
    const sameSecond = holder({ startedMs: quitAt - 400, startToken: 'Tue Dec  8 10:02:03 2026' })
    expect(isLeftoverFromUpdate(sameSecond, quitAt, now, started)).toBe(false)
  })

  it.each([
    ['no update quit', holder(), null, now],
    ['no holder', null, quitAt, now],
    ['a live Desktop session', holder({ source: 'desktop_record' }), quitAt, now],
    ['another installation', holder({ sameInstall: false }), quitAt, now],
    ['not main.py', holder({ runsMainPy: false }), quitAt, now],
    ['unknown command line', holder({ runsMainPy: null }), quitAt, now],
    ['unknown start time', holder({ startedMs: null }), quitAt, now],
    ['no start token', holder({ startToken: null }), quitAt, now],
    ['started after the update quit', holder({ startedMs: quitAt + 60_000 }), quitAt, now],
    [
      'started just after the update quit',
      holder({ startedMs: quitAt + 100, ageS: 90 }),
      quitAt,
      now
    ],
    [
      'update quit too long ago',
      holder({ startedMs: quitAt - 99_999_000 }),
      quitAt,
      quitAt + UPDATE_LEFTOVER_WINDOW_MS + 1
    ],
    ['update quit in the future', holder(), now + 1, now]
  ])('rejects %s', (_label, h, q, n) => {
    expect(isLeftoverFromUpdate(h, q, n, started)).toBe(false)
  })
})

describe('clearUpdateLeftover', () => {
  const input = {
    sessionKey: 's',
    installationId: 'i',
    installPath: '/x',
    cwd: '/x',
    args: [] as string[]
  }
  const leftover: DbLockHolder = {
    pid: 88,
    source: 'restart_manager',
    sameInstall: true,
    name: 'python.exe',
    runsMainPy: true,
    ageS: 600,
    startedMs: 1_000_000 - 540_000,
    startToken: 'tok-88'
  }
  const deps = (over: Partial<UpdateLeftoverDeps> = {}): UpdateLeftoverDeps => ({
    identify: vi.fn(async () => leftover),
    kill: vi.fn(async () => ({ killed: true as const, exited: true, waitMs: 5 })),
    updateQuitAt: () => 1_000_000,
    updateQuitProcesses: () => [{ pid: 88, startTime: 'tok-88' }],
    now: () => 1_000_000 + 60_000,
    ...over
  })

  it('kills the leftover by its start token and reports it cleared', async () => {
    const d = deps()
    await expect(clearUpdateLeftover(input, d)).resolves.toEqual({
      holder: leftover,
      cleared: true
    })
    expect(d.kill).toHaveBeenCalledWith(88, 'tok-88')
  })

  it.each([
    ['no update quit', () => null],
    ['an update quit outside the window', () => 1_000_000 - UPDATE_LEFTOVER_WINDOW_MS]
  ])('does not probe the holder with %s', async (_label, updateQuitAt) => {
    const d = deps({ updateQuitAt })
    await expect(clearUpdateLeftover(input, d)).resolves.toEqual({
      holder: null,
      cleared: false
    })
    expect(d.identify).not.toHaveBeenCalled()
    expect(d.kill).not.toHaveBeenCalled()
  })

  it('does not probe when the previous Desktop recorded no ComfyUI it started', async () => {
    const d = deps({ updateQuitProcesses: () => [] })
    await expect(clearUpdateLeftover(input, d)).resolves.toEqual({ holder: null, cleared: false })
    expect(d.identify).not.toHaveBeenCalled()
    expect(d.kill).not.toHaveBeenCalled()
  })

  it('leaves a same-install ComfyUI alone that Desktop did not start', async () => {
    const d = deps({ updateQuitProcesses: () => [{ pid: 99, startTime: 'tok-99' }] })
    await expect(clearUpdateLeftover(input, d)).resolves.toEqual({
      holder: leftover,
      cleared: false
    })
    expect(d.kill).not.toHaveBeenCalled()
  })

  it('leaves a holder alone that started after the update quit', async () => {
    const d = deps({ identify: vi.fn(async () => ({ ...leftover, startedMs: 1_000_000 + 1 })) })
    await expect(clearUpdateLeftover(input, d)).resolves.toMatchObject({ cleared: false })
    expect(d.kill).not.toHaveBeenCalled()
  })

  it('is not cleared when the kill is refused or the process outlives it', async () => {
    const refused = deps({
      kill: vi.fn(async () => ({
        killed: false as const,
        reason: 'mismatch' as const,
        exited: false,
        waitMs: 0
      }))
    })
    await expect(clearUpdateLeftover(input, refused)).resolves.toMatchObject({ cleared: false })
    const stuck = deps({
      kill: vi.fn(async () => ({ killed: true as const, exited: false, waitMs: 5 }))
    })
    await expect(clearUpdateLeftover(input, stuck)).resolves.toMatchObject({ cleared: false })
  })

  it('treats a failed holder lookup as nothing to clear', async () => {
    const d = deps({ identify: vi.fn(async () => Promise.reject(new Error('probe failed'))) })
    await expect(clearUpdateLeftover(input, d)).resolves.toEqual({ holder: null, cleared: false })
  })
})

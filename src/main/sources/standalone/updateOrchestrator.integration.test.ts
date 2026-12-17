import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import os from 'os'
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { EventEmitter } from 'events'
import type { ChildProcess } from 'child_process'
import type { Readable } from 'stream'
import { init } from '../../lib/i18n'
import type * as ChildProcessModule from 'child_process'

const SENTINEL_PYTHON = '__TEST_MASTER_PY__'
const SENTINEL_UV_NAME = '__sentinel_uv__'
const SENTINEL_ACTIVE_PY = '__TEST_ACTIVE_PY__'

const spawnState = vi.hoisted(() => ({
  pythonHandler: undefined as undefined | ((args: string[]) => ChildProcess),
  uvHandler: undefined as undefined | ((args: string[]) => ChildProcess),
  uvCalls: [] as string[][]
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '' },
  ipcMain: { handle: vi.fn() }
}))

vi.mock('../../lib/snapshots', () => ({
  saveSnapshot: vi.fn(
    async (_installPath: string, _installation: unknown, trigger: string) => `${trigger}-snap.json`
  ),
  getSnapshotCount: vi.fn(async () => 1),
  deduplicatePreUpdateSnapshot: vi.fn(async () => false)
}))

vi.mock('./envPaths', () => ({
  getMasterPythonPath: () => SENTINEL_PYTHON,
  getUvPath: (p: string) => path.join(p, SENTINEL_UV_NAME),
  getActiveUvPath: (inst: { installPath: string }) => path.join(inst.installPath, SENTINEL_UV_NAME),
  getActivePythonPath: () => SENTINEL_ACTIVE_PY,
  getVenvDir: (p: string) => path.join(p, 'ComfyUI', '.venv'),
  getVenvPythonPath: (p: string) => path.join(p, 'ComfyUI', '.venv', 'Scripts', 'python.exe')
}))

vi.mock('../../settings', () => ({
  get: vi.fn((key: string) => {
    if (key === 'pypiMirror') return undefined
    if (key === 'useChineseMirrors') return false
    return undefined
  }),
  getMirrorConfig: vi.fn(() => ({ pypiMirror: undefined, useChineseMirrors: false }))
}))

vi.mock('../../lib/bundledScript', () => ({
  getBundledScriptPath: (name: string) => `__BUNDLED__/${name}`
}))

vi.mock('./macRepair', () => ({
  repairMacBinaries: vi.fn(async () => {})
}))

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcessModule>()
  return {
    ...actual,
    spawn: vi.fn((command: string, args?: readonly string[], options?: object) => {
      if (command === SENTINEL_PYTHON && spawnState.pythonHandler) {
        return spawnState.pythonHandler([...(args ?? [])])
      }
      if (
        typeof command === 'string' &&
        command.endsWith(SENTINEL_UV_NAME) &&
        spawnState.uvHandler
      ) {
        spawnState.uvCalls.push([...(args ?? [])])
        return spawnState.uvHandler([...(args ?? [])])
      }
      return actual.spawn(command, args as string[], options as Parameters<typeof actual.spawn>[2])
    })
  }
})

import { runComfyUIUpdate } from './updateOrchestrator'
import { recoverInterruptedComfyOp } from '../../lib/opMarker'
import { isUpdateAvailable } from '../../lib/release-cache'
import type { UpdateOrchestrationOptions } from './updateOrchestrator'
import { clearVersionCache } from '../../lib/version-resolve'
import { formatComfyVersion } from '../../lib/version'
import type { InstallationRecord } from '../../installations'
import { get as getSetting, getMirrorConfig } from '../../settings'
import { PYPI_INDEX_URL } from '../../lib/pip'

function isGitAvailable(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore', windowsHide: true })
    return true
  } catch {
    return false
  }
}

function makeReadable(chunks: string[]): Readable {
  const readable = new EventEmitter() as Readable
  readable.destroy = vi.fn() as Readable['destroy']
  process.nextTick(() => {
    for (const chunk of chunks) {
      readable.emit('data', Buffer.from(chunk))
    }
  })
  return readable
}

function fakeProc(opts: {
  stdout?: string[]
  stderr?: string[]
  exitCode?: number
  exitSignal?: string | null
}): ChildProcess {
  const proc = new EventEmitter() as ChildProcess & { pid: number; killed: boolean }
  const exitCode = opts.exitCode ?? 0
  proc.stdout = makeReadable(opts.stdout ?? [])
  proc.stderr = makeReadable(opts.stderr ?? [])
  proc.pid = 99999
  proc.killed = false
  proc.kill = vi.fn(() => {
    proc.killed = true
    process.nextTick(() => proc.emit('close', 1, 'SIGTERM'))
    return true
  })
  process.nextTick(() => {
    process.nextTick(() => {
      if (!proc.killed) {
        proc.emit('close', exitCode, opts.exitSignal ?? null)
      }
    })
  })
  return proc
}

interface TestRepoShas {
  v1Sha: string
  v2Sha: string
  aheadShas: string[]
}

function createTestRepo(installPath: string, commitsAheadOfTag: number = 0): TestRepoShas {
  const comfyuiDir = path.join(installPath, 'ComfyUI')
  fs.mkdirSync(comfyuiDir, { recursive: true })

  const gitOpts = { cwd: comfyuiDir, windowsHide: true, stdio: 'pipe' as const }
  execFileSync('git', ['init'], gitOpts)
  execFileSync('git', ['config', 'user.email', 'test@test.com'], gitOpts)
  execFileSync('git', ['config', 'user.name', 'Test'], gitOpts)

  fs.writeFileSync(path.join(comfyuiDir, 'requirements.txt'), 'torch==2.0\nfoo==1.0\n')
  execFileSync('git', ['add', '.'], gitOpts)
  execFileSync('git', ['commit', '-m', 'initial'], gitOpts)
  execFileSync('git', ['tag', 'v0.1.0'], gitOpts)
  const v1Sha = execFileSync('git', ['rev-parse', 'HEAD'], gitOpts).toString().trim()

  fs.writeFileSync(path.join(comfyuiDir, 'requirements.txt'), 'torch==2.0\nfoo==2.0\nbar==1.0\n')
  fs.writeFileSync(path.join(comfyuiDir, 'manager_requirements.txt'), 'baz==1.0\n')
  execFileSync('git', ['add', '.'], gitOpts)
  execFileSync('git', ['commit', '-m', 'bump deps'], gitOpts)
  execFileSync('git', ['tag', 'v0.2.0'], gitOpts)
  const v2Sha = execFileSync('git', ['rev-parse', 'HEAD'], gitOpts).toString().trim()

  const aheadShas: string[] = []
  for (let i = 1; i <= commitsAheadOfTag; i++) {
    fs.writeFileSync(path.join(comfyuiDir, `feature-${i}.txt`), `feature ${i}\n`)
    execFileSync('git', ['add', '.'], gitOpts)
    execFileSync('git', ['commit', '-m', `feature ${i}`], gitOpts)
    aheadShas.push(execFileSync('git', ['rev-parse', 'HEAD'], gitOpts).toString().trim())
  }

  execFileSync('git', ['checkout', 'v0.1.0', '--detach'], gitOpts)

  return { v1Sha, v2Sha, aheadShas }
}

function makeSuccessfulUpdateHandler(
  comfyuiDir: string,
  v2Sha: string
): (args: string[]) => ChildProcess {
  return (_args: string[]) => {
    execFileSync('git', ['checkout', 'v0.2.0', '--detach'], {
      cwd: comfyuiDir,
      windowsHide: true,
      stdio: 'pipe'
    })

    return fakeProc({
      stdout: [
        `[PRE_UPDATE_HEAD] ${execFileSync('git', ['rev-parse', 'v0.1.0'], { cwd: comfyuiDir, windowsHide: true, stdio: 'pipe' }).toString().trim()}\n`,
        `[POST_UPDATE_HEAD] ${v2Sha}\n`,
        `[CHECKED_OUT_TAG] v0.2.0\n`,
        `[BACKUP_BRANCH] backup-pre-update\n`
      ],
      exitCode: 0
    })
  }
}

function makeBaseOpts(
  installPath: string,
  overrides?: Partial<UpdateOrchestrationOptions>
): UpdateOrchestrationOptions {
  const installation: InstallationRecord = {
    id: 'test-install',
    name: 'Test Installation',
    createdAt: new Date().toISOString(),
    installPath,
    sourceId: 'standalone',
    status: 'installed'
  }
  const updateCalls: Record<string, unknown>[] = []
  const progressCalls: { step: string; data: Record<string, unknown> }[] = []
  const outputChunks: string[] = []

  return {
    installPath,
    installation,
    channel: 'stable',
    update: vi.fn(async (data: Record<string, unknown>) => {
      updateCalls.push(data)
    }),
    sendProgress: vi.fn((step: string, data: Record<string, unknown>) => {
      progressCalls.push({ step, data })
    }),
    sendOutput: vi.fn((text: string) => {
      outputChunks.push(text)
    }),
    ...overrides
  }
}

const HAS_GIT = isGitAvailable()

describe.skipIf(!HAS_GIT)('runComfyUIUpdate integration', () => {
  let tmpDir: string
  let installPath: string
  let comfyuiDir: string
  let repoShas: { v1Sha: string; v2Sha: string }

  beforeEach(() => {
    init('en')
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-orch-'))
    installPath = tmpDir
    comfyuiDir = path.join(installPath, 'ComfyUI')
    repoShas = createTestRepo(installPath)

    spawnState.pythonHandler = undefined
    spawnState.uvHandler = undefined
    spawnState.uvCalls = []

    fs.writeFileSync(path.join(installPath, SENTINEL_UV_NAME), '')

    clearVersionCache()
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  const headSha = (): string =>
    execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: comfyuiDir,
      windowsHide: true,
      stdio: 'pipe'
    })
      .toString()
      .trim()
  const markerExists = (): boolean =>
    fs.existsSync(path.join(installPath, '.comfyui-op-in-progress.json'))

  describe('PyTorch filtering', () => {
    it('excludes PyTorch packages from requirements before installing', async () => {
      spawnState.pythonHandler = makeSuccessfulUpdateHandler(comfyuiDir, repoShas.v2Sha)

      const capturedFilteredContents: string[] = []
      spawnState.uvHandler = (args: string[]) => {
        if (args.includes('pip') && args.includes('install') && args.includes('-r')) {
          const rIdx = args.indexOf('-r')
          if (rIdx >= 0 && args[rIdx + 1]) {
            try {
              capturedFilteredContents.push(fs.readFileSync(args[rIdx + 1]!, 'utf-8'))
            } catch {}
          }
        }
        return fakeProc({ exitCode: 0 })
      }

      const opts = makeBaseOpts(installPath)
      await runComfyUIUpdate(opts)

      expect(capturedFilteredContents.length).toBeGreaterThan(0)
      for (const content of capturedFilteredContents) {
        expect(content).not.toMatch(/^torch==/m)
        expect(content).not.toMatch(/^torchvision==/m)
        expect(content).not.toMatch(/^torchaudio==/m)
      }
      const mainReqs = capturedFilteredContents[0]!
      expect(mainReqs).toContain('foo==')
      expect(mainReqs).toContain('bar==')
    })
  })

  describe('marker parsing', () => {
    it('parses markers correctly when split across stdout chunks', async () => {
      spawnState.pythonHandler = (_args: string[]) => {
        execFileSync('git', ['checkout', 'v0.2.0', '--detach'], {
          cwd: comfyuiDir,
          windowsHide: true,
          stdio: 'pipe'
        })

        return fakeProc({
          stdout: [
            '[PRE_UPDATE_HE',
            `AD] ${repoShas.v1Sha}\n`,
            `[POST_UPDATE_HEAD] ${repoShas.v2Sha}\n[CHECKED_OUT_TAG] v0.2.0\n`,
            '[BACKUP_BRANCH] backup\n'
          ],
          exitCode: 0
        })
      }
      spawnState.uvHandler = () => fakeProc({ exitCode: 0 })

      const opts = makeBaseOpts(installPath, { saveRollback: true })
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(true)

      const updateFn = opts.update as ReturnType<typeof vi.fn>
      const calls = updateFn.mock.calls.map((c: unknown[]) => c[0] as Record<string, unknown>)
      const rollbackCall = calls.find((c) => c.lastRollback !== undefined)
      expect(rollbackCall).toBeDefined()
      const rollback = rollbackCall!.lastRollback as Record<string, unknown>
      expect(rollback.preUpdateHead).toBe(repoShas.v1Sha)
      expect(rollback.postUpdateHead).toBe(repoShas.v2Sha)
      expect(rollback.backupBranch).toBe('backup')
    })
  })

  describe('dependency-sync rollback', () => {
    it('rolls ComfyUI source back to PRE_UPDATE_HEAD when the requirements install fails', async () => {
      spawnState.pythonHandler = makeSuccessfulUpdateHandler(comfyuiDir, repoShas.v2Sha)
      spawnState.uvHandler = () => fakeProc({ exitCode: 1 })

      expect(headSha()).toBe(repoShas.v1Sha)

      const opts = makeBaseOpts(installPath)
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(false)
      expect(result.message).toMatch(/rolled back/i)
      expect(headSha()).toBe(repoShas.v1Sha)
      expect(markerExists()).toBe(true)

      const updateFn = opts.update as ReturnType<typeof vi.fn>
      const calls = updateFn.mock.calls.map((c: unknown[]) => c[0] as Record<string, unknown>)
      expect(calls.some((c) => c.comfyVersion !== undefined)).toBe(false)
      expect(calls.some((c) => c.lastSnapshot !== undefined)).toBe(false)
    })

    it.each([
      [
        'en',
        'ComfyUI dependency installation failed (exit code 1)',
        'rolled back ComfyUI to commit'
      ],
      ['zh', '安装 ComfyUI 依赖项时退出，退出代码为 1', '已将 ComfyUI 回退到提交']
    ])(
      'keeps the pip output, exit code and rollback target in %s',
      async (locale, failure, rollback) => {
        init(locale)
        spawnState.pythonHandler = makeSuccessfulUpdateHandler(comfyuiDir, repoShas.v2Sha)
        spawnState.uvHandler = () =>
          fakeProc({
            stderr: [
              'error: could not find a version that satisfies the requirement nonexistent-pkg\n'
            ],
            exitCode: 1
          })

        const result = await runComfyUIUpdate(makeBaseOpts(installPath))

        expect(result.ok).toBe(false)
        expect(result.message).toContain(failure)
        expect(result.message).toContain('could not find a version that satisfies')
        expect(result.message).toContain(rollback)
        expect(result.message).toContain(repoShas.v1Sha.slice(0, 7))
        expect(headSha()).toBe(repoShas.v1Sha)
      }
    )

    it('fails fast and skips the manager requirements install when the main one fails', async () => {
      spawnState.pythonHandler = makeSuccessfulUpdateHandler(comfyuiDir, repoShas.v2Sha)
      spawnState.uvHandler = () => fakeProc({ exitCode: 1 })

      const opts = makeBaseOpts(installPath)
      await runComfyUIUpdate(opts)

      const installCalls = spawnState.uvCalls.filter((a) => a.includes('install'))
      expect(installCalls.length).toBe(1)
    })

    it.each([
      ['with', true],
      ['without', false]
    ])(
      'installs the requirements %s the dry run when pypi.org is unreachable and the mirror-first retry succeeds',
      async (_label, dryRunConflictCheck) => {
        const MIRROR = 'https://mirror.example/simple/'
        vi.mocked(getMirrorConfig).mockReturnValue({ pypiMirror: MIRROR, useChineseMirrors: false })
        vi.mocked(getSetting).mockImplementation((key: string) =>
          key === 'pypiMirror' ? MIRROR : key === 'useChineseMirrors' ? false : undefined
        )
        spawnState.pythonHandler = makeSuccessfulUpdateHandler(comfyuiDir, repoShas.v2Sha)
        const pypiFirst = (args: string[]): boolean =>
          args[args.indexOf('--extra-index-url') + 1] === PYPI_INDEX_URL
        spawnState.uvHandler = (args) => fakeProc({ exitCode: pypiFirst(args) ? 1 : 0 })

        try {
          const result = await runComfyUIUpdate(makeBaseOpts(installPath, { dryRunConflictCheck }))

          expect(result.ok).toBe(true)
          expect(headSha()).toBe(repoShas.v2Sha)
          const installs = spawnState.uvCalls.filter(
            (a) => a.includes('-r') && !a.includes('--dry-run')
          )
          expect(installs.map(pypiFirst).slice(0, 2), 'pypi.org first, then mirror first').toEqual([
            true,
            false
          ])
        } finally {
          vi.mocked(getSetting).mockImplementation((key: string) =>
            key === 'useChineseMirrors' ? false : undefined
          )
          vi.mocked(getMirrorConfig).mockReturnValue({
            pypiMirror: undefined,
            useChineseMirrors: false
          })
        }
      }
    )

    it('keeps the updated source and persists version when the install succeeds', async () => {
      spawnState.pythonHandler = makeSuccessfulUpdateHandler(comfyuiDir, repoShas.v2Sha)
      spawnState.uvHandler = () => fakeProc({ exitCode: 0 })

      const opts = makeBaseOpts(installPath)
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(true)
      expect(headSha()).toBe(repoShas.v2Sha)
      expect(markerExists()).toBe(false)
    })
  })

  describe('git-script-failure rollback', () => {
    it.each([
      ['SIGTERM', '收到信号 SIGTERM'],
      [null, '更新进程没有输出']
    ] as const)(
      'explains silent updater exits with signal %s in Chinese',
      async (exitSignal, hint) => {
        init('zh')
        spawnState.pythonHandler = () => fakeProc({ exitCode: 1, exitSignal })
        const result = await runComfyUIUpdate(makeBaseOpts(installPath))

        expect(result.ok).toBe(false)
        expect(result.message).toContain(hint)
        expect(result.message).toContain(SENTINEL_PYTHON)
        expect(result.message).toContain('update_comfyui.py')
      }
    )

    it('rolls the source back when the update script exits non-zero after moving HEAD', async () => {
      spawnState.pythonHandler = (_args: string[]) => {
        execFileSync('git', ['checkout', 'v0.2.0', '--detach'], {
          cwd: comfyuiDir,
          windowsHide: true,
          stdio: 'pipe'
        })
        return fakeProc({
          stdout: [`[PRE_UPDATE_HEAD] ${repoShas.v1Sha}\n`, '[BACKUP_BRANCH] backup_branch_test\n'],
          stderr: [
            '_pygit2.GitError: could not create symlink CLAUDE.md: A required privilege is not held by the client.\n'
          ],
          exitCode: 1
        })
      }

      expect(headSha()).toBe(repoShas.v1Sha)

      const opts = makeBaseOpts(installPath)
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(false)
      expect(result.message).toMatch(/rolled back/i)
      expect(headSha()).toBe(repoShas.v1Sha)
      expect(markerExists()).toBe(true)
      const marker = JSON.parse(
        fs.readFileSync(path.join(installPath, '.comfyui-op-in-progress.json'), 'utf-8')
      )
      expect(marker.backupBranch).toBe('backup_branch_test')
    })
  })

  describe('half-updated tree', () => {
    it('blocks the next launch until an update repairs it', async () => {
      spawnState.pythonHandler = () => {
        fs.writeFileSync(
          path.join(comfyuiDir, 'requirements.txt'),
          'torch==2.0\nfoo==2.0\nbar==1.0\n'
        )
        return fakeProc({
          stdout: [`[PRE_UPDATE_HEAD] ${repoShas.v1Sha}\n`, `[WRITING_TARGET] ${repoShas.v2Sha}\n`],
          exitCode: 1
        })
      }
      expect((await runComfyUIUpdate(makeBaseOpts(installPath))).ok).toBe(false)
      expect(headSha()).toBe(repoShas.v1Sha)

      await expect(recoverInterruptedComfyOp(installPath)).rejects.toThrow(
        'The last update didn’t finish'
      )
      expect(markerExists()).toBe(true)
      const atLatest = {
        installPath,
        comfyVersion: { commit: repoShas.v1Sha, baseTag: 'v0.1.0', commitsAhead: 0 }
      }
      const latest = { latestTag: 'v0.1.0', commitSha: repoShas.v1Sha }
      expect(isUpdateAvailable(atLatest, 'stable', latest)).toBe(true)

      spawnState.pythonHandler = () =>
        fakeProc({ stdout: [`[PRE_UPDATE_HEAD] ${repoShas.v1Sha}\n`], exitCode: 1 })
      expect((await runComfyUIUpdate(makeBaseOpts(installPath))).ok).toBe(false)
      await expect(recoverInterruptedComfyOp(installPath)).rejects.toThrow(
        'choose “Update now” to repair'
      )

      const succeed = makeSuccessfulUpdateHandler(comfyuiDir, repoShas.v2Sha)
      spawnState.pythonHandler = (args: string[]) => {
        execFileSync('git', ['reset', '-q', '--hard'], { cwd: comfyuiDir, stdio: 'pipe' })
        return succeed(args)
      }
      spawnState.uvHandler = () => fakeProc({ exitCode: 0 })
      expect((await runComfyUIUpdate(makeBaseOpts(installPath))).ok).toBe(true)
      expect(markerExists()).toBe(false)
      expect(await recoverInterruptedComfyOp(installPath)).toBe(false)
      expect(isUpdateAvailable(atLatest, 'stable', latest)).toBe(false)
    })
  })

  describe('repairing update', () => {
    it('resyncs dependencies even when HEAD and requirements already match the target', async () => {
      execFileSync('git', ['checkout', '-q', 'v0.2.0', '--detach'], {
        cwd: comfyuiDir,
        stdio: 'pipe'
      })
      fs.writeFileSync(
        path.join(installPath, '.comfyui-op-in-progress.json'),
        JSON.stringify({
          op: 'update',
          preHead: repoShas.v1Sha,
          startedAt: 1,
          backupBranch: 'backup_before_update'
        })
      )
      spawnState.pythonHandler = () =>
        fakeProc({
          stdout: [
            `[PRE_UPDATE_HEAD] ${repoShas.v2Sha}\n`,
            '[BACKUP_BRANCH] backup_of_mixed_tree\n'
          ],
          exitCode: 1
        })
      expect((await runComfyUIUpdate(makeBaseOpts(installPath))).ok).toBe(false)
      const kept = JSON.parse(
        fs.readFileSync(path.join(installPath, '.comfyui-op-in-progress.json'), 'utf-8')
      )
      expect(kept.preHead).toBe(repoShas.v1Sha)
      expect(kept.backupBranch).toBe('backup_before_update')

      spawnState.pythonHandler = () =>
        fakeProc({
          stdout: [
            `[PRE_UPDATE_HEAD] ${repoShas.v2Sha}\n`,
            `[POST_UPDATE_HEAD] ${repoShas.v2Sha}\n`
          ],
          exitCode: 0
        })
      spawnState.uvHandler = () => fakeProc({ exitCode: 0 })

      expect((await runComfyUIUpdate(makeBaseOpts(installPath))).ok).toBe(true)
      expect(spawnState.uvCalls.some((a) => a.includes('install'))).toBe(true)
      const installed = spawnState.uvCalls.filter((a) => a.includes('install')).flat()
      expect(installed.some((a) => a.endsWith('.post-install-reqs.txt'))).toBe(true)
      expect(installed.some((a) => a.endsWith('.post-install-mgr-reqs.txt'))).toBe(true)
      expect(markerExists()).toBe(false)
    })
  })

  describe('update that fails before writing', () => {
    it('clears its marker, so a user edit does not block the next launch', async () => {
      fs.writeFileSync(path.join(comfyuiDir, 'requirements.txt'), 'torch==2.0\nfoo==1.0\n# mine\n')
      spawnState.pythonHandler = () =>
        fakeProc({ stdout: [`[PRE_UPDATE_HEAD] ${repoShas.v1Sha}\n`], exitCode: 1 })

      expect((await runComfyUIUpdate(makeBaseOpts(installPath))).ok).toBe(false)
      expect(markerExists()).toBe(false)
      expect(await recoverInterruptedComfyOp(installPath)).toBe(false)
    })
  })

  describe('cancellation', () => {
    it('returns cancelled when signal is already aborted', async () => {
      const controller = new AbortController()
      controller.abort()

      spawnState.pythonHandler = () => fakeProc({ exitCode: 0 })

      const opts = makeBaseOpts(installPath, { signal: controller.signal })
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(false)
      expect(result.message).toBe('Cancelled')
    })

    it('rolls the source back when cancelled after the script moved HEAD', async () => {
      init('zh')
      const controller = new AbortController()
      spawnState.pythonHandler = (_args: string[]) => {
        execFileSync('git', ['checkout', 'v0.2.0', '--detach'], {
          cwd: comfyuiDir,
          windowsHide: true,
          stdio: 'pipe'
        })
        controller.abort()
        return fakeProc({
          stdout: [`[PRE_UPDATE_HEAD] ${repoShas.v1Sha}\n`, '[BACKUP_BRANCH] backup_branch_test\n'],
          exitCode: 1
        })
      }

      expect(headSha()).toBe(repoShas.v1Sha)

      const opts = makeBaseOpts(installPath, { signal: controller.signal })
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(false)
      expect(result.message).toMatch(/^已取消/)
      expect(result.message).toContain('已将 ComfyUI 回退到提交')
      expect(result.message).toContain(repoShas.v1Sha.slice(0, 7))
      expect(headSha()).toBe(repoShas.v1Sha)
      expect(markerExists()).toBe(true)
    })
  })

  describe('version resolution', () => {
    let aheadTmpDir: string
    let aheadInstallPath: string
    let aheadComfyuiDir: string
    let aheadShas: TestRepoShas

    beforeEach(() => {
      aheadTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-orch-ahead-'))
      aheadInstallPath = aheadTmpDir
      aheadComfyuiDir = path.join(aheadInstallPath, 'ComfyUI')
      aheadShas = createTestRepo(aheadInstallPath, 3)
      fs.writeFileSync(path.join(aheadInstallPath, SENTINEL_UV_NAME), '')
      clearVersionCache()
    })

    afterEach(() => {
      fs.rmSync(aheadTmpDir, { recursive: true, force: true })
    })

    it('resolves commitsAhead when HEAD is beyond the latest tag', async () => {
      const targetSha = aheadShas.aheadShas[2]!

      spawnState.pythonHandler = () => {
        execFileSync('git', ['checkout', targetSha, '--detach'], {
          cwd: aheadComfyuiDir,
          windowsHide: true,
          stdio: 'pipe'
        })

        return fakeProc({
          stdout: [`[POST_UPDATE_HEAD] ${targetSha}\n`],
          exitCode: 0
        })
      }
      spawnState.uvHandler = () => fakeProc({ exitCode: 0 })

      const opts = makeBaseOpts(aheadInstallPath, { channel: 'latest' })
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(true)
      expect(result.comfyVersion).toBeDefined()
      expect(result.comfyVersion!.commit).toBe(targetSha)
      expect(result.comfyVersion!.baseTag).toBe('v0.2.0')
      expect(result.comfyVersion!.commitsAhead).toBe(3)
    })

    it('resolves commitsAhead=1 for a single commit beyond tag', async () => {
      const targetSha = aheadShas.aheadShas[0]!

      spawnState.pythonHandler = () => {
        execFileSync('git', ['checkout', targetSha, '--detach'], {
          cwd: aheadComfyuiDir,
          windowsHide: true,
          stdio: 'pipe'
        })

        return fakeProc({
          stdout: [`[POST_UPDATE_HEAD] ${targetSha}\n`],
          exitCode: 0
        })
      }
      spawnState.uvHandler = () => fakeProc({ exitCode: 0 })

      const opts = makeBaseOpts(aheadInstallPath, { channel: 'latest' })
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(true)
      expect(result.comfyVersion).toBeDefined()
      expect(result.comfyVersion!.commit).toBe(targetSha)
      expect(result.comfyVersion!.baseTag).toBe('v0.2.0')
      expect(result.comfyVersion!.commitsAhead).toBe(1)
    })

    it('formats version as tag+N for short style', async () => {
      const targetSha = aheadShas.aheadShas[2]!

      spawnState.pythonHandler = () => {
        execFileSync('git', ['checkout', targetSha, '--detach'], {
          cwd: aheadComfyuiDir,
          windowsHide: true,
          stdio: 'pipe'
        })

        return fakeProc({
          stdout: [`[POST_UPDATE_HEAD] ${targetSha}\n`],
          exitCode: 0
        })
      }
      spawnState.uvHandler = () => fakeProc({ exitCode: 0 })

      const opts = makeBaseOpts(aheadInstallPath, { channel: 'latest' })
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(true)
      const shortVersion = formatComfyVersion(result.comfyVersion, 'short')
      expect(shortVersion).toBe('v0.2.0+3')

      const detailVersion = formatComfyVersion(result.comfyVersion, 'detail')
      expect(detailVersion).toBe(`v0.2.0 + 3 commits (${targetSha.slice(0, 7)})`)
    })

    it('stores correct installedTag in updateInfoByChannel', async () => {
      const targetSha = aheadShas.aheadShas[2]!

      spawnState.pythonHandler = () => {
        execFileSync('git', ['checkout', targetSha, '--detach'], {
          cwd: aheadComfyuiDir,
          windowsHide: true,
          stdio: 'pipe'
        })

        return fakeProc({
          stdout: [`[POST_UPDATE_HEAD] ${targetSha}\n`],
          exitCode: 0
        })
      }
      spawnState.uvHandler = () => fakeProc({ exitCode: 0 })

      const opts = makeBaseOpts(aheadInstallPath, { channel: 'latest' })
      await runComfyUIUpdate(opts)

      const updateFn = opts.update as ReturnType<typeof vi.fn>
      const calls = updateFn.mock.calls.map((c: unknown[]) => c[0] as Record<string, unknown>)
      const channelCall = calls.find((c) => c.updateInfoByChannel !== undefined)
      expect(channelCall).toBeDefined()

      const channelInfo = channelCall!.updateInfoByChannel as Record<
        string,
        Record<string, unknown>
      >
      expect(channelInfo.latest).toBeDefined()
      expect(channelInfo.latest!.installedTag).toBe('v0.2.0+3')
    })

    it('resolves exactly on tag with commitsAhead=0', async () => {
      spawnState.pythonHandler = () => {
        execFileSync('git', ['checkout', 'v0.2.0', '--detach'], {
          cwd: aheadComfyuiDir,
          windowsHide: true,
          stdio: 'pipe'
        })

        return fakeProc({
          stdout: [`[POST_UPDATE_HEAD] ${aheadShas.v2Sha}\n`, `[CHECKED_OUT_TAG] v0.2.0\n`],
          exitCode: 0
        })
      }
      spawnState.uvHandler = () => fakeProc({ exitCode: 0 })

      const opts = makeBaseOpts(aheadInstallPath, { channel: 'stable' })
      const result = await runComfyUIUpdate(opts)

      expect(result.ok).toBe(true)
      expect(result.comfyVersion!.baseTag).toBe('v0.2.0')
      expect(result.comfyVersion!.commitsAhead).toBe(0)
      expect(formatComfyVersion(result.comfyVersion, 'short')).toBe('v0.2.0')
    })
  })
})

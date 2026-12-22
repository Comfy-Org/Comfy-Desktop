import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('child_process', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, execFile: vi.fn(), spawn: vi.fn() }
})

import { execFile, spawn } from 'child_process'
import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  countCommitsAhead,
  gitDirPresence,
  resolveGitDir,
  findNearestTag,
  findLatestVersionTag,
  lsRemoteLatestTag,
  lsRemoteRef,
  isAncestorOf,
  findMergeBase,
  revParseRef,
  hasTrackedChanges,
  hasUnpushedCommits,
  commitPresence,
  findMergeBaseOrNone,
  fetchTags,
  configurePygit2,
  isGitAvailable,
  isPygit2Configured,
  getPygit2Status,
  resetPygit2State,
  probePygit2,
  resetGitAvailableCache,
  countUniqueCommits,
  gitClone,
  gitCheckoutCommit,
  gitFetchAndCheckout,
  isPygit2AuthFailure,
  isForcePygit2,
  isSystemGitAvailable
} from './git'
import * as telemetry from './telemetry'

const mockedExecFile = vi.mocked(execFile)
const mockedSpawn = vi.mocked(spawn)

function mockExecFile(
  cb: (
    cmd: string,
    args: string[],
    opts: Record<string, unknown>,
    callback: (err: Error | null, stdout: string, stderr: string) => void
  ) => void
): void {
  mockedExecFile.mockImplementation(cb as never)
}

function createFakeProc(exitCode: number, stdout = '', stderr = ''): ReturnType<typeof spawn> {
  const proc = new EventEmitter() as ReturnType<typeof spawn>
  const stdoutEmitter = new EventEmitter()
  const stderrEmitter = new EventEmitter()
  Object.assign(proc, { stdout: stdoutEmitter, stderr: stderrEmitter, pid: 12345 })
  process.nextTick(() => {
    if (stdout) stdoutEmitter.emit('data', Buffer.from(stdout))
    if (stderr) stderrEmitter.emit('data', Buffer.from(stderr))
    proc.emit('close', exitCode)
  })
  return proc
}

function mockSpawn(exitCode: number, stdout = '', stderr = ''): void {
  mockedSpawn.mockReturnValue(createFakeProc(exitCode, stdout, stderr))
}

function mockSpawnSequence(
  results: Array<{ exitCode: number; stdout?: string; stderr?: string }>
): void {
  let callIdx = 0
  mockedSpawn.mockImplementation((() => {
    const r = results[callIdx] ?? { exitCode: 1 }
    callIdx++
    return createFakeProc(r.exitCode, r.stdout ?? '', r.stderr ?? '')
  }) as never)
}

describe('countCommitsAhead', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns the count when git succeeds', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '21\n', '')
    })
    expect(await countCommitsAhead('/repo', 'v0.14.2')).toBe(21)
    expect(mockedExecFile.mock.calls[0]![2]).toMatchObject({ timeout: 5000 })
  })

  it('returns 0 when on the tag exactly', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '0\n', '')
    })
    expect(await countCommitsAhead('/repo', 'v0.14.2')).toBe(0)
  })

  it('returns undefined when git fails', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(new Error('not found'), '', '')
    })
    expect(await countCommitsAhead('/repo', 'v0.14.2')).toBeUndefined()
  })

  it('returns undefined for non-numeric output', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'bad\n', '')
    })
    expect(await countCommitsAhead('/repo', 'v0.14.2')).toBeUndefined()
  })
})

describe('findNearestTag', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns the tag when git describe succeeds', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'v0.17.0\n', '')
    })
    expect(await findNearestTag('/repo')).toBe('v0.17.0')
  })

  it('returns undefined when git fails', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(new Error('no tags'), '', '')
    })
    expect(await findNearestTag('/repo')).toBeUndefined()
  })

  it('returns undefined for empty output', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '\n', '')
    })
    expect(await findNearestTag('/repo')).toBeUndefined()
  })
})

describe('findLatestVersionTag', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns the first tag from version-sorted output', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'v0.17.1\nv0.17.0\nv0.16.4\n', '')
    })
    expect(await findLatestVersionTag('/repo')).toBe('v0.17.1')
  })

  it('returns the tag when only one exists', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'v0.17.1\n', '')
    })
    expect(await findLatestVersionTag('/repo')).toBe('v0.17.1')
  })

  it('returns undefined when git fails', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(new Error('no tags'), '', '')
    })
    expect(await findLatestVersionTag('/repo')).toBeUndefined()
  })

  it('returns undefined for empty output', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '\n', '')
    })
    expect(await findLatestVersionTag('/repo')).toBeUndefined()
  })
})

describe('isAncestorOf', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns true when git exits with 0', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '', '')
    })
    expect(await isAncestorOf('/repo', 'v0.17.0', 'v0.17.1')).toBe(true)
  })

  it('returns false when git exits with error', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(new Error('not ancestor'), '', '')
    })
    expect(await isAncestorOf('/repo', 'v0.18.0', 'v0.17.1')).toBe(false)
  })
})

describe('findMergeBase', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns SHA when git succeeds', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'abc123def456\n', '')
    })
    expect(await findMergeBase('/repo', 'v0.17.0', 'HEAD')).toBe('abc123def456')
  })

  it('returns undefined when git fails', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(new Error('no merge base'), '', '')
    })
    expect(await findMergeBase('/repo', 'v0.17.0', 'HEAD')).toBeUndefined()
  })
})

describe('revParseRef', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns SHA when git succeeds', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'abc123def\n', '')
    })
    expect(await revParseRef('/repo', 'v0.17.0')).toBe('abc123def')
  })

  it('returns undefined when git fails', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(new Error('bad ref'), '', '')
    })
    expect(await revParseRef('/repo', 'nonexistent')).toBeUndefined()
  })
})

describe('hasTrackedChanges', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('reports tracked changes from git status, ignoring untracked files', async () => {
    mockExecFile((_cmd, args, opts, cb) => {
      expect(args).toEqual([
        '-c',
        'safe.directory=*',
        'status',
        '--porcelain',
        '--untracked-files=no'
      ])
      expect(opts.cwd).toBe('/repo')
      cb(null, ' M main.py\n', '')
    })
    expect(await hasTrackedChanges('/repo')).toBe(true)
    mockExecFile((_cmd, _args, _opts, cb) => cb(null, '', ''))
    expect(await hasTrackedChanges('/repo')).toBe(false)
  })

  it('returns null when git fails', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => cb(new Error('not a repo'), '', ''))
    expect(await hasTrackedChanges('/repo')).toBeNull()
  })
})

describe('findMergeBaseOrNone', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it.each([
    ['exit 1, no merge base', { code: 1 }, null],
    ['exit 128, a bad ref', { code: 128 }, undefined],
    ['a timeout', { code: 1, killed: true }, undefined]
  ])('reads %s as %s', async (_label, props, expected) => {
    mockExecFile((_cmd, _args, _opts, cb) => cb(Object.assign(new Error('git'), props), '', ''))
    expect(await findMergeBaseOrNone('/repo', 'a', 'b')).toBe(expected)
  })

  it('returns the merge base on success', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => cb(null, 'abc\n', ''))
    expect(await findMergeBaseOrNone('/repo', 'a', 'b')).toBe('abc')
  })
})

describe('commitPresence', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  const failWith = (props: Record<string, unknown>) =>
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(Object.assign(new Error('git failed'), props), '', '')
    })

  it('asks git to verify the SHA as a commit, quietly, with options ended', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => cb(null, 'x\n', ''))
    expect(await commitPresence('/repo', 'a'.repeat(40))).toBe('present')
    expect(mockedExecFile.mock.calls[0]![1]).toEqual([
      'rev-parse',
      '--verify',
      '--quiet',
      '--end-of-options',
      `${'a'.repeat(40)}^{commit}`
    ])
  })

  it.each([
    ['exit 1, a definite miss', { code: 1 }, 'absent'],
    ['exit 128, a real failure', { code: 128 }, 'unknown'],
    ['a timeout', { code: 1, killed: true }, 'unknown'],
    ['a signal', { code: 1, signal: 'SIGTERM' }, 'unknown'],
    ['a spawn error', { code: 'ENOENT' }, 'unknown']
  ])('reads %s as %s', async (_label, props, expected) => {
    failWith(props)
    expect(await commitPresence('/repo', 'a'.repeat(40))).toBe(expected)
  })
})

describe('fetchTags', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns true when git exits with 0', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '', '')
    })
    expect(await fetchTags('/repo')).toBe(true)
  })

  it('returns false when git exits with error', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(new Error('network error'), '', '')
    })
    expect(await fetchTags('/repo')).toBe(false)
  })
})

describe('isGitAvailable (system git)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    resetGitAvailableCache()
  })

  it('returns true when git --version succeeds', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'git version 2.40.0\n', '')
    })
    expect(await isGitAvailable()).toBe(true)
  })

  it('returns false when git is not found', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(new Error('ENOENT'), '', '')
    })
    expect(await isGitAvailable()).toBe(false)
  })

  it('coalesces concurrent callers into a single git --version probe', async () => {
    let spawnCount = 0
    mockExecFile((_cmd, _args, _opts, cb) => {
      spawnCount++
      cb(null, 'git version 2.40.0\n', '')
    })
    const results = await Promise.all([
      isSystemGitAvailable(),
      isSystemGitAvailable(),
      isGitAvailable()
    ])
    expect(results).toEqual([true, true, true])
    expect(spawnCount).toBe(1)
  })
})

describe('countUniqueCommits (system git)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns the count when git succeeds', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '3\n', '')
    })
    expect(await countUniqueCommits('/repo', 'v0.17.0', 'v0.17.1')).toBe(3)
  })

  it('returns 0 when no unique commits', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '0\n', '')
    })
    expect(await countUniqueCommits('/repo', 'v0.17.0', 'v0.17.1')).toBe(0)
  })

  it('returns undefined when git fails', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(new Error('fail'), '', '')
    })
    expect(await countUniqueCommits('/repo', 'v0.17.0', 'v0.17.1')).toBeUndefined()
  })

  it('returns undefined for non-numeric output', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'bad\n', '')
    })
    expect(await countUniqueCommits('/repo', 'v0.17.0', 'v0.17.1')).toBeUndefined()
  })
})

describe('gitClone (system git)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns exitCode 0 on success', async () => {
    mockSpawn(0, '', 'Cloning into...\n')
    const output: string[] = []
    const result = await gitClone('https://github.com/test/repo', '/dest', (t) => output.push(t))
    expect(result.exitCode).toBe(0)
    expect(mockedSpawn).toHaveBeenCalledWith(
      'git',
      ['clone', 'https://github.com/test/repo', '/dest'],
      expect.anything()
    )
  })

  it('returns exitCode 1 on failure', async () => {
    mockSpawn(128, '', 'fatal: repo not found\n')
    const result = await gitClone('https://github.com/test/repo', '/dest', () => {})
    expect(result.exitCode).toBe(128)
    expect(result.stderr).toContain('fatal')
  })

  it('forwards output to sendOutput callback', async () => {
    mockSpawn(0, 'progress\n', '')
    const output: string[] = []
    await gitClone('https://github.com/test/repo', '/dest', (t) => output.push(t))
    expect(output).toContain('progress\n')
  })

  it('returns immediately when signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const result = await gitClone(
      'https://github.com/test/repo',
      '/dest',
      () => {},
      controller.signal
    )
    expect(result.exitCode).toBe(1)
    expect(mockedSpawn).not.toHaveBeenCalled()
  })
})

describe('gitCheckoutCommit (system git)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns exitCode 0 when direct checkout succeeds', async () => {
    mockSpawn(0)
    const result = await gitCheckoutCommit('/repo', 'abc123', () => {})
    expect(result.exitCode).toBe(0)
    expect(mockedSpawn.mock.calls[0]![1]).toEqual(['checkout', 'abc123'])
  })

  it('fetches and retries when direct checkout fails', async () => {
    mockSpawnSequence([
      { exitCode: 1, stderr: 'error: pathspec' },
      { exitCode: 0 },
      { exitCode: 0 }
    ])
    const result = await gitCheckoutCommit('/repo', 'abc123', () => {})
    expect(result.exitCode).toBe(0)
    expect(mockedSpawn).toHaveBeenCalledTimes(3)
  })

  it('returns immediately when signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const result = await gitCheckoutCommit('/repo', 'abc123', () => {}, controller.signal)
    expect(result.exitCode).toBe(1)
    expect(mockedSpawn).not.toHaveBeenCalled()
  })
})

describe('gitFetchAndCheckout (system git)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('fetches master, creates branch, and checks out commit', async () => {
    mockSpawnSequence([{ exitCode: 0 }, { exitCode: 0 }, { exitCode: 0 }, { exitCode: 0 }])
    const result = await gitFetchAndCheckout('/repo', 'abc123', () => {})
    expect(result.exitCode).toBe(0)
    expect(mockedSpawn).toHaveBeenCalledTimes(4)
  })

  it('falls back to regular fetch when unshallow fails', async () => {
    mockSpawnSequence([
      { exitCode: 1 },
      { exitCode: 0 },
      { exitCode: 0 },
      { exitCode: 0 },
      { exitCode: 0 }
    ])
    const result = await gitFetchAndCheckout('/repo', 'abc123', () => {})
    expect(result.exitCode).toBe(0)
    expect(mockedSpawn).toHaveBeenCalledTimes(5)
  })

  it('returns immediately when signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const result = await gitFetchAndCheckout('/repo', 'abc123', () => {}, controller.signal)
    expect(result.exitCode).toBe(1)
    expect(mockedSpawn).not.toHaveBeenCalled()
  })
})

describe('gitDirPresence', () => {
  let repoDir = ''

  beforeEach(() => {
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-dir-presence-'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(repoDir, { recursive: true, force: true })
  })

  const dotGit = (): string => path.join(repoDir, '.git')

  it('reports absent when there is no .git entry', () => {
    expect(gitDirPresence(repoDir)).toBe('absent')
  })

  it('reports present for a .git directory', () => {
    fs.mkdirSync(dotGit())
    expect(gitDirPresence(repoDir)).toBe('present')
  })

  it('reports present for a .git pointer file, resolvable or not', () => {
    fs.writeFileSync(dotGit(), 'gitdir: ../.git/worktrees/wt\n')
    expect(gitDirPresence(repoDir)).toBe('present')

    fs.writeFileSync(dotGit(), 'not a pointer at all\n')
    expect(gitDirPresence(repoDir)).toBe('present')
    expect(resolveGitDir(repoDir)).toBeNull()
  })

  it('reports present for a dangling .git symlink that stat would call absent', () => {
    try {
      fs.symlinkSync(path.join(repoDir, 'missing-git-dir'), dotGit())
    } catch {
      return
    }
    expect(() => fs.statSync(dotGit())).toThrow(/ENOENT/)
    expect(gitDirPresence(repoDir)).toBe('present')
  })

  it('reports indeterminate when the lstat itself fails', () => {
    vi.spyOn(fs, 'lstatSync').mockImplementation(() => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    })
    expect(gitDirPresence(repoDir)).toBe('indeterminate')
  })

  it('reports absent only for ENOENT', () => {
    vi.spyOn(fs, 'lstatSync').mockImplementation(() => {
      throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' })
    })
    expect(gitDirPresence(repoDir)).toBe('absent')
  })
})

describe('pygit2 fallback', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    configurePygit2('/usr/bin/python3', '/path/to/git_operations.py')
  })

  function expectPygit2Call(): string[] {
    expect(mockedExecFile).toHaveBeenCalled()
    const call = mockedExecFile.mock.calls[0]!
    const cmd = call[0] as string
    const args = call[1] as string[]
    expect(cmd).toBe('/usr/bin/python3')
    expect(args[0]).toBe('-s')
    expect(args[1]).toBe('-u')
    expect(args[2]).toBe('/path/to/git_operations.py')
    return args.slice(3)
  }

  describe('isGitAvailable', () => {
    it('returns true when pygit2 is configured', async () => {
      expect(await isGitAvailable()).toBe(true)
    })
  })

  describe('countCommitsAhead', () => {
    it('passes correct subcommand and parses count', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '21\n', '')
      })
      expect(await countCommitsAhead('/repo', 'v0.14.2')).toBe(21)
      const args = expectPygit2Call()
      expect(args).toEqual(['rev-list-count', '/repo', 'v0.14.2', 'HEAD'])
    })

    it('returns 0 when on the tag exactly', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '0\n', '')
      })
      expect(await countCommitsAhead('/repo', 'v0.14.2')).toBe(0)
    })

    it('returns undefined on error', async () => {
      const errWithCode = new Error('fail') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(await countCommitsAhead('/repo', 'v0.14.2')).toBeUndefined()
    })

    it('passes custom commit ref', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '5\n', '')
      })
      expect(await countCommitsAhead('/repo', 'v0.14.2', 'abc123')).toBe(5)
      const args = expectPygit2Call()
      expect(args).toEqual(['rev-list-count', '/repo', 'v0.14.2', 'abc123'])
    })
  })

  describe('findNearestTag', () => {
    it('passes correct subcommand and parses tag', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'v0.17.0\n', '')
      })
      expect(await findNearestTag('/repo')).toBe('v0.17.0')
      const args = expectPygit2Call()
      expect(args).toEqual(['describe-tags', '/repo', 'HEAD'])
    })

    it('returns undefined on error', async () => {
      const errWithCode = new Error('no tags') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(await findNearestTag('/repo')).toBeUndefined()
    })

    it('returns undefined for empty output', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '\n', '')
      })
      expect(await findNearestTag('/repo')).toBeUndefined()
    })
  })

  describe('findLatestVersionTag', () => {
    it('passes correct subcommand and parses first tag', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'v0.17.1\nv0.17.0\nv0.16.4\n', '')
      })
      expect(await findLatestVersionTag('/repo')).toBe('v0.17.1')
      const args = expectPygit2Call()
      expect(args).toEqual(['tag-list', '/repo'])
    })

    it('returns undefined on error', async () => {
      const errWithCode = new Error('fail') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(await findLatestVersionTag('/repo')).toBeUndefined()
    })

    it('returns undefined for empty output', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '\n', '')
      })
      expect(await findLatestVersionTag('/repo')).toBeUndefined()
    })
  })

  describe('lsRemoteLatestTag', () => {
    it('passes correct subcommand and parses first tag', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'v0.18.3\nv0.18.2\nv0.18.1\n', '')
      })
      expect(await lsRemoteLatestTag('https://github.com/Comfy-Org/ComfyUI.git')).toBe('v0.18.3')
      const args = expectPygit2Call()
      expect(args).toEqual(['ls-remote-tags', 'https://github.com/Comfy-Org/ComfyUI.git'])
    })

    it('returns undefined on error', async () => {
      const errWithCode = new Error('fail') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(await lsRemoteLatestTag('https://github.com/Comfy-Org/ComfyUI.git')).toBeUndefined()
    })

    it('returns undefined for empty output', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '\n', '')
      })
      expect(await lsRemoteLatestTag('https://github.com/Comfy-Org/ComfyUI.git')).toBeUndefined()
    })
  })

  describe('lsRemoteRef', () => {
    it('passes correct subcommand and returns SHA', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'abc123def456\n', '')
      })
      expect(
        await lsRemoteRef('https://github.com/Comfy-Org/ComfyUI.git', 'refs/heads/master')
      ).toBe('abc123def456')
      const args = expectPygit2Call()
      expect(args).toEqual([
        'ls-remote-ref',
        'https://github.com/Comfy-Org/ComfyUI.git',
        'refs/heads/master'
      ])
    })

    it('returns null on error', async () => {
      const errWithCode = new Error('fail') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(
        await lsRemoteRef('https://github.com/Comfy-Org/ComfyUI.git', 'refs/heads/master')
      ).toBeNull()
    })

    it('returns null for empty output', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '\n', '')
      })
      expect(
        await lsRemoteRef('https://github.com/Comfy-Org/ComfyUI.git', 'refs/heads/master')
      ).toBeNull()
    })
  })

  describe('countUniqueCommits', () => {
    it('passes correct subcommand and parses count', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '3\n', '')
      })
      expect(await countUniqueCommits('/repo', 'v0.17.0', 'v0.17.1')).toBe(3)
      const args = expectPygit2Call()
      expect(args).toEqual(['cherry-pick-count', '/repo', 'v0.17.0', 'v0.17.1'])
    })

    it('returns undefined on error', async () => {
      const errWithCode = new Error('fail') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(await countUniqueCommits('/repo', 'v0.17.0', 'v0.17.1')).toBeUndefined()
    })
  })

  describe('isAncestorOf', () => {
    it('returns true when script exits with 0', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '', '')
      })
      expect(await isAncestorOf('/repo', 'v0.17.0', 'v0.17.1')).toBe(true)
      const args = expectPygit2Call()
      expect(args).toEqual(['is-ancestor', '/repo', 'v0.17.0', 'v0.17.1'])
    })

    it('returns false when script exits with error', async () => {
      const errWithCode = new Error('not ancestor') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(await isAncestorOf('/repo', 'v0.18.0', 'v0.17.1')).toBe(false)
    })
  })

  describe('findMergeBase', () => {
    it('returns SHA when script succeeds', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'abc123def456\n', '')
      })
      expect(await findMergeBase('/repo', 'v0.17.0', 'HEAD')).toBe('abc123def456')
      const args = expectPygit2Call()
      expect(args).toEqual(['merge-base', '/repo', 'v0.17.0', 'HEAD'])
    })

    it('returns undefined on error', async () => {
      const errWithCode = new Error('no merge base') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(await findMergeBase('/repo', 'v0.17.0', 'HEAD')).toBeUndefined()
    })
  })

  describe('revParseRef', () => {
    it('returns SHA when script succeeds', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'abc123def\n', '')
      })
      expect(await revParseRef('/repo', 'v0.17.0')).toBe('abc123def')
      const args = expectPygit2Call()
      expect(args).toEqual(['rev-parse', '/repo', 'v0.17.0'])
    })

    it('returns undefined on error', async () => {
      const errWithCode = new Error('bad ref') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(await revParseRef('/repo', 'nonexistent')).toBeUndefined()
    })
  })

  describe('hasTrackedChanges', () => {
    it('reports the paths the script prints as changes', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => cb(null, 'main.py\n', ''))
      expect(await hasTrackedChanges('/repo')).toBe(true)
      expect(expectPygit2Call()).toEqual(['tracked-changes', '/repo'])
      vi.resetAllMocks()
      configurePygit2('/usr/bin/python3', '/path/to/git_operations.py')
      mockExecFile((_cmd, _args, _opts, cb) => cb(null, '', ''))
      expect(await hasTrackedChanges('/repo')).toBe(false)
    })

    it('returns null when the script fails', async () => {
      const err = Object.assign(new Error('boom'), { code: 1 })
      mockExecFile((_cmd, _args, _opts, cb) => cb(err, '', ''))
      expect(await hasTrackedChanges('/repo')).toBeNull()
    })
  })

  describe('hasUnpushedCommits', () => {
    it.each([
      ['a commit the script prints', 'abc123\n', true],
      ['no output', '', false]
    ])('reads %s', async (_label, stdout, expected) => {
      mockExecFile((_cmd, _args, _opts, cb) => cb(null, stdout, ''))
      expect(await hasUnpushedCommits('/repo')).toBe(expected)
      expect(expectPygit2Call()).toEqual(['unpushed-commits', '/repo'])
    })
  })

  describe('findMergeBaseOrNone', () => {
    it.each([
      [5, null],
      [1, undefined]
    ])('maps helper exit %s to %s', async (code, expected) => {
      mockExecFile((_cmd, _args, _opts, cb) =>
        cb(Object.assign(new Error('exit'), { code }), '', '')
      )
      expect(await findMergeBaseOrNone('/repo', 'a', 'b')).toBe(expected)
      expect(expectPygit2Call()).toEqual(['merge-base', '/repo', 'a', 'b'])
    })
  })

  describe('commitPresence', () => {
    it.each([
      [0, 'present'],
      [3, 'absent'],
      [1, 'unknown']
    ])('maps helper exit %s to %s', async (code, expected) => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(code === 0 ? null : Object.assign(new Error('exit'), { code }), '', '')
      })
      expect(await commitPresence('/repo', 'a'.repeat(40))).toBe(expected)
      expect(expectPygit2Call()).toEqual(['has-commit', '/repo', 'a'.repeat(40)])
    })
  })

  describe('fetchTags', () => {
    it('returns true when script succeeds', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, '', '')
      })
      expect(await fetchTags('/repo')).toBe(true)
      const args = expectPygit2Call()
      expect(args).toEqual(['fetch-tags', '/repo'])
    })

    it('returns false on error', async () => {
      const errWithCode = new Error('network error') as Error & { code: number }
      errWithCode.code = 1
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(errWithCode, '', '')
      })
      expect(await fetchTags('/repo')).toBe(false)
    })
  })

  function expectPygit2SpawnCall(callIndex = 0): string[] {
    expect(mockedSpawn.mock.calls.length).toBeGreaterThan(callIndex)
    const call = mockedSpawn.mock.calls[callIndex]!
    const cmd = call[0] as string
    const args = call[1] as string[]
    expect(cmd).toBe('/usr/bin/python3')
    expect(args[0]).toBe('-s')
    expect(args[1]).toBe('-u')
    expect(args[2]).toBe('/path/to/git_operations.py')
    return args.slice(3)
  }

  describe('gitClone', () => {
    it('passes correct subcommand and returns exitCode 0', async () => {
      mockSpawn(0, '', 'Cloning...\n')
      const result = await gitClone('https://github.com/test/repo', '/dest', () => {})
      expect(result.exitCode).toBe(0)
      const args = expectPygit2SpawnCall()
      expect(args).toEqual(['clone', 'https://github.com/test/repo', '/dest'])
    })

    it('returns failure exitCode on error', async () => {
      mockSpawn(1, '', 'Error: clone failed\n')
      const result = await gitClone('https://github.com/test/repo', '/dest', () => {})
      expect(result.exitCode).toBe(1)
    })

    it('forwards output to sendOutput callback', async () => {
      mockSpawn(0, 'progress\n', 'status\n')
      const output: string[] = []
      await gitClone('https://github.com/test/repo', '/dest', (t) => output.push(t))
      expect(output).toContain('progress\n')
      expect(output).toContain('status\n')
    })

    it('returns immediately when signal is already aborted', async () => {
      const controller = new AbortController()
      controller.abort()
      const result = await gitClone(
        'https://github.com/test/repo',
        '/dest',
        () => {},
        controller.signal
      )
      expect(result.exitCode).toBe(1)
      expect(mockedSpawn).not.toHaveBeenCalled()
    })
  })

  describe('gitCheckoutCommit', () => {
    it('passes correct subcommand', async () => {
      mockSpawn(0, '', 'Checked out abc123\n')
      const result = await gitCheckoutCommit('/repo', 'abc123', () => {})
      expect(result.exitCode).toBe(0)
      const args = expectPygit2SpawnCall()
      expect(args).toEqual(['checkout', '/repo', 'abc123'])
    })

    it('returns failure exitCode on error', async () => {
      mockSpawn(1, '', 'Error: checkout failed\n')
      const result = await gitCheckoutCommit('/repo', 'abc123', () => {})
      expect(result.exitCode).toBe(1)
    })

    it('returns immediately when signal is already aborted', async () => {
      const controller = new AbortController()
      controller.abort()
      const result = await gitCheckoutCommit('/repo', 'abc123', () => {}, controller.signal)
      expect(result.exitCode).toBe(1)
      expect(mockedSpawn).not.toHaveBeenCalled()
    })
  })

  describe('gitFetchAndCheckout', () => {
    it('passes correct subcommand', async () => {
      mockSpawn(0, '', 'Checked out abc123\n')
      const result = await gitFetchAndCheckout('/repo', 'abc123', () => {})
      expect(result.exitCode).toBe(0)
      const args = expectPygit2SpawnCall()
      expect(args).toEqual(['fetch-and-checkout', '/repo', 'abc123'])
    })

    it('returns failure exitCode on error', async () => {
      mockSpawn(1, '', 'Error: fetch failed\n')
      const result = await gitFetchAndCheckout('/repo', 'abc123', () => {})
      expect(result.exitCode).toBe(1)
    })

    it('returns immediately when signal is already aborted', async () => {
      const controller = new AbortController()
      controller.abort()
      const result = await gitFetchAndCheckout('/repo', 'abc123', () => {}, controller.signal)
      expect(result.exitCode).toBe(1)
      expect(mockedSpawn).not.toHaveBeenCalled()
    })
  })
})

describe('system git fallback on pygit2 auth failure', () => {
  const ORIG_FORCE = process.env.COMFY_FORCE_PYGIT2

  beforeEach(() => {
    vi.resetAllMocks()
    resetGitAvailableCache()
    delete process.env.COMFY_FORCE_PYGIT2
    configurePygit2('/usr/bin/python3', '/path/to/git_operations.py')
  })

  afterEach(() => {
    if (ORIG_FORCE === undefined) delete process.env.COMFY_FORCE_PYGIT2
    else process.env.COMFY_FORCE_PYGIT2 = ORIG_FORCE
  })

  describe('isPygit2AuthFailure', () => {
    it('classifies the libgit2 no-callback error as auth failure', () => {
      expect(
        isPygit2AuthFailure({
          exitCode: 1,
          stdout: '',
          stderr: 'authentication required but no callback set'
        })
      ).toBe(true)
    })

    it('classifies unsupported URL protocol (ssh) as auth failure', () => {
      expect(
        isPygit2AuthFailure({ exitCode: 1, stdout: '', stderr: 'unsupported URL protocol' })
      ).toBe(true)
    })

    it('classifies certificate rejection as auth failure', () => {
      expect(
        isPygit2AuthFailure({
          exitCode: 1,
          stdout: '',
          stderr:
            'fatal: unable to access https://github.com/: user rejected certificate for github.com'
        })
      ).toBe(true)
    })

    it('does not classify a generic failure as auth failure', () => {
      expect(
        isPygit2AuthFailure({ exitCode: 1, stdout: '', stderr: 'fatal: not a git repository' })
      ).toBe(false)
    })

    it('ignores an echoed destination that spans lines', () => {
      const dest = '/tmp/a\nssl'
      expect(
        isPygit2AuthFailure(
          {
            exitCode: 1,
            stdout: '',
            stderr:
              `Downloading ComfyUI source from https://example.com/repo.git into ${dest} ...\n` +
              'Error: clone failed: network error\n'
          },
          ['https://example.com/repo.git', dest]
        )
      ).toBe(false)
    })

    it('never classifies a success as auth failure', () => {
      expect(
        isPygit2AuthFailure({
          exitCode: 0,
          stdout: '',
          stderr: 'authentication required but no callback set'
        })
      ).toBe(false)
    })
  })

  describe('isForcePygit2', () => {
    it('is false when COMFY_FORCE_PYGIT2 is unset', () => {
      expect(isForcePygit2()).toBe(false)
    })

    it('is true when COMFY_FORCE_PYGIT2=1', () => {
      process.env.COMFY_FORCE_PYGIT2 = '1'
      expect(isForcePygit2()).toBe(true)
    })
  })

  describe('gitClone', () => {
    it('retries with system git when pygit2 fails with an auth error', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'git version 2.43.0\n', '')
      })
      mockSpawnSequence([
        { exitCode: 1, stderr: 'authentication required but no callback set\n' },
        { exitCode: 0, stderr: 'Cloning...\n' }
      ])
      const result = await gitClone('https://github.com/test/repo', '/dest', () => {})
      expect(result.exitCode).toBe(0)
      expect(mockedSpawn.mock.calls[0]![0]).toBe('/usr/bin/python3')
      expect(mockedSpawn.mock.calls[1]![0]).toBe('git')
      expect(mockedSpawn.mock.calls[1]![1]).toEqual([
        'clone',
        'https://github.com/test/repo',
        '/dest'
      ])
    })

    it('emits a system_fallback telemetry event when it falls back', async () => {
      const emitSpy = vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'git version 2.43.0\n', '')
      })
      mockSpawnSequence([
        { exitCode: 1, stderr: 'authentication required but no callback set\n' },
        { exitCode: 0, stderr: 'Cloning...\n' }
      ])
      await gitClone('https://github.com/test/repo', '/dest', () => {})
      expect(emitSpy).toHaveBeenCalledWith(
        'comfy.platform.git.system_fallback',
        expect.objectContaining({ op: 'clone' })
      )
    })

    it('does NOT emit a system_fallback event when pygit2 succeeds', async () => {
      const emitSpy = vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
      mockSpawnSequence([{ exitCode: 0, stderr: 'Cloning...\n' }])
      await gitClone('https://github.com/test/repo', '/dest', () => {})
      expect(emitSpy).not.toHaveBeenCalledWith(
        'comfy.platform.git.system_fallback',
        expect.anything()
      )
    })

    it('does NOT fall back when COMFY_FORCE_PYGIT2=1, even on an auth error', async () => {
      process.env.COMFY_FORCE_PYGIT2 = '1'
      mockSpawnSequence([{ exitCode: 1, stderr: 'authentication required but no callback set\n' }])
      const result = await gitClone('https://github.com/test/repo', '/dest', () => {})
      expect(result.exitCode).toBe(1)
      expect(mockedSpawn.mock.calls).toHaveLength(1)
    })

    it('does NOT fall back when no system git is available', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(new Error('not found'), '', '')
      })
      mockSpawnSequence([{ exitCode: 1, stderr: 'authentication required but no callback set\n' }])
      const result = await gitClone('https://github.com/test/repo', '/dest', () => {})
      expect(result.exitCode).toBe(1)
      expect(mockedSpawn.mock.calls).toHaveLength(1)
    })

    it('does NOT fall back on a non-auth pygit2 failure', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'git version 2.43.0\n', '')
      })
      mockSpawnSequence([{ exitCode: 1, stderr: 'fatal: repository not found\n' }])
      const result = await gitClone('https://github.com/test/repo', '/dest', () => {})
      expect(result.exitCode).toBe(1)
      expect(mockedSpawn.mock.calls).toHaveLength(1)
    })

    it('does NOT fall back when only the echoed URL or destination looks like a TLS error', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'git version 2.43.0\n', '')
      })
      const url = 'https://github.com/test/comfyui-ssl-certificate-nodes'
      const dest = '/home/u/tls/custom_nodes/ssl-nodes'
      mockSpawnSequence([
        {
          exitCode: 1,
          stderr:
            `Downloading ComfyUI source from ${url} into ${dest} ...\n` +
            `Error: clone failed: '${dest}' exists and is not an empty directory\n`
        }
      ])
      const result = await gitClone(url, dest, () => {})
      expect(result.exitCode).toBe(1)
      expect(mockedSpawn.mock.calls).toHaveLength(1)
    })

    it('keeps a destination that existed before the clone when falling back', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'git version 2.43.0\n', '')
      })
      const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'git-clone-dest-'))
      const keep = path.join(dest, 'keep.txt')
      fs.writeFileSync(keep, 'mine')
      try {
        mockSpawnSequence([
          { exitCode: 1, stderr: 'authentication required but no callback set\n' },
          { exitCode: 1, stderr: 'fatal: destination path already exists\n' }
        ])
        await gitClone('https://github.com/test/repo', dest, () => {})
        expect(mockedSpawn.mock.calls[1]![0]).toBe('git')
        expect(fs.readFileSync(keep, 'utf-8')).toBe('mine')
      } finally {
        fs.rmSync(dest, { recursive: true, force: true })
      }
    })
  })

  describe('gitFetchAndCheckout', () => {
    it('retries with system git when pygit2 fails with an auth error', async () => {
      mockExecFile((_cmd, _args, _opts, cb) => {
        cb(null, 'git version 2.43.0\n', '')
      })
      mockSpawnSequence([
        { exitCode: 1, stderr: 'authentication required but no callback set\n' },
        { exitCode: 0 },
        { exitCode: 0 },
        { exitCode: 0 },
        { exitCode: 0 }
      ])
      const result = await gitFetchAndCheckout('/repo', 'abc123', () => {})
      expect(result.exitCode).toBe(0)
      expect(mockedSpawn.mock.calls[0]![0]).toBe('/usr/bin/python3')
      expect(mockedSpawn.mock.calls[1]![0]).toBe('git')
    })
  })
})

describe('probePygit2', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    resetPygit2State()
  })

  it('returns ok when healthcheck prints the success marker', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'ok pygit2 1.18.0\n', '')
    })
    expect(await probePygit2('/usr/bin/python3', '/path/script.py')).toEqual({ ok: true })
  })

  it('runs the healthcheck subcommand against the bundled Python', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'ok pygit2 1.18.0\n', '')
    })
    await probePygit2('/usr/bin/python3', '/path/script.py')
    expect(mockedExecFile).toHaveBeenCalled()
    const call = mockedExecFile.mock.calls[0]!
    expect(call[0]).toBe('/usr/bin/python3')
    expect(call[1]).toEqual(['-s', '-u', '/path/script.py', 'healthcheck'])
  })

  it('returns failure with stderr when the helper exits non-zero', async () => {
    const err = new Error('non-zero exit') as Error & { code: number }
    err.code = 1
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(err, '', 'ImportError: pygit2 missing\n')
    })
    const result = await probePygit2('/usr/bin/python3', '/path/script.py')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('ImportError')
  })

  it('returns failure when the marker is missing from stdout', async () => {
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, 'something else\n', '')
    })
    const result = await probePygit2('/usr/bin/python3', '/path/script.py')
    expect(result.ok).toBe(false)
  })
})

describe('pygit2 circuit breaker', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    resetPygit2State()
    configurePygit2('/usr/bin/python3', '/path/to/git_operations.py')
  })

  it('disables pygit2 after 3 consecutive launch failures', async () => {
    const timeoutErr = new Error('timeout') as Error & { killed: boolean }
    timeoutErr.killed = true
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(timeoutErr, '', '')
    })

    expect(isPygit2Configured()).toBe(true)
    expect(await countCommitsAhead('/repo', 'v0.1.0')).toBeUndefined()
    expect(await countCommitsAhead('/repo', 'v0.1.0')).toBeUndefined()
    expect(isPygit2Configured()).toBe(true)

    expect(await countCommitsAhead('/repo', 'v0.1.0')).toBeUndefined()
    expect(isPygit2Configured()).toBe(false)
    expect(getPygit2Status().status).toBe('disabled')
  })

  it('does not count normal non-zero exits as launch failures', async () => {
    const exitErr = new Error('exit 1') as Error & { code: number }
    exitErr.code = 1
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(exitErr, '', 'no such ref\n')
    })

    for (let i = 0; i < 5; i++) {
      await countCommitsAhead('/repo', 'v0.1.0')
    }
    expect(isPygit2Configured()).toBe(true)
    expect(getPygit2Status().status).toBe('healthy')
  })

  it('resets failure counter after a successful call', async () => {
    const timeoutErr = new Error('timeout') as Error & { killed: boolean }
    timeoutErr.killed = true
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(timeoutErr, '', '')
    })
    await countCommitsAhead('/repo', 'v0.1.0')
    await countCommitsAhead('/repo', 'v0.1.0')

    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '7\n', '')
    })
    expect(await countCommitsAhead('/repo', 'v0.1.0')).toBe(7)

    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(timeoutErr, '', '')
    })
    await countCommitsAhead('/repo', 'v0.1.0')
    await countCommitsAhead('/repo', 'v0.1.0')
    expect(isPygit2Configured()).toBe(true)
  })

  it('falls back to system git (not pygit2) once disabled', async () => {
    const timeoutErr = new Error('timeout') as Error & { killed: boolean }
    timeoutErr.killed = true
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(timeoutErr, '', '')
    })
    for (let i = 0; i < 3; i++) await countCommitsAhead('/repo', 'v0.1.0')
    expect(isPygit2Configured()).toBe(false)

    mockedExecFile.mockClear()
    mockExecFile((_cmd, _args, _opts, cb) => {
      cb(null, '7\n', '')
    })
    expect(await countCommitsAhead('/repo', 'v0.1.0')).toBe(7)
    const call = mockedExecFile.mock.calls[0]!
    expect(call[0]).toBe('git')
    expect(call[0]).not.toBe('/usr/bin/python3')
  })
})

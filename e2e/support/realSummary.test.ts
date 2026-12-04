import { describe, expect, it } from 'vitest'
import { KNOWN_BUGS } from './realKnownBugs'
import { summarizeFindings } from './realSummary'

describe('the real-apps run summary', () => {
  it('counts every verdict and lists only bugs and odd findings', () => {
    const summary = summarizeFindings([
      {
        area: 'real-hdr',
        findings: [
          { id: 'run-picture', verdict: 'pass', title: 'done in 14 s' },
          { id: 'run-odd', verdict: 'bug', title: 'width not divisible by 2' },
          { id: 'price-not-shown', verdict: 'odd', title: 'price | hidden' },
          { id: 'local-prores-after-run', verdict: 'info', title: 'shown' }
        ]
      }
    ])
    expect(summary.newBugs).toBe(0)
    expect(summary.markdown).toContain('1 pass, 1 bug (0 new), 1 odd, 1 info')
    expect(summary.markdown).toContain('| known bug | real-hdr | run-odd |')
    expect(summary.markdown).toContain('price \\| hidden')
    expect(summary.markdown).not.toContain('run-picture')
  })

  it('marks a bug that is not in the known list as new', () => {
    const summary = summarizeFindings([
      { area: 'real-rb', findings: [{ id: 'run-bria', verdict: 'bug', title: 'failed' }] }
    ])
    expect(summary.newBugs).toBe(1)
    expect(summary.markdown).toContain('| **new bug** | real-rb | run-bria |')
  })

  it('knows each bug once', () => {
    const keys = KNOWN_BUGS.map((bug) => `${bug.area}/${bug.id}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

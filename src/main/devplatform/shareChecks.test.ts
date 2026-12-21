import { expect, it } from 'vitest'
import { shareChecks } from './shareChecks'

it('keeps misses out of the verified count and distinguishes same-name files in different folders', () => {
  const job = shareChecks(1, 2)
  expect(job.node('VideoTools', 'cnr')[0]).toMatchObject({
    done: 1,
    lines: [{ text: 'VideoTools', check: 'cnr' }]
  })
  expect(job.begin('catalog')[0]).toMatchObject({ state: 'done', lines: [] })
  const name = 'vae/core.pt'
  expect(job.model({ name, pass: 'catalog', result: 'different' })[1]).toMatchObject({
    done: 0,
    lines: [{ check: 'different' }]
  })
  job.model({ name, pass: 'fingerprint', result: 'verified' })
  job.model({ name, pass: 'fingerprint', result: 'verified' })
  expect(job.online(['core.pt'])[1]).toMatchObject({ done: 1, lines: [{ check: 'searching' }] })
  job.model({ name: 'loras/core.pt', pass: 'web', result: 'verified' })
  expect(job.steps(true)[1]).toMatchObject({ done: 2, total: 2, state: 'done', lines: [] })
})

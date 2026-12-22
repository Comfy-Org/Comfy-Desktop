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
  expect(job.model({ name, pass: 'catalog', result: 'different', settled: true })[1]).toMatchObject(
    {
      done: 0,
      lines: [{ check: 'different' }]
    }
  )
  job.model({ name, pass: 'fingerprint', result: 'verified', settled: true })
  job.model({ name, pass: 'fingerprint', result: 'verified', settled: true })
  expect(job.online(['core.pt'])[1]).toMatchObject({ done: 1, lines: [{ check: 'searching' }] })
  job.model({ name: 'loras/core.pt', pass: 'web', result: 'verified', settled: true })
  expect(job.steps(true)[1]).toMatchObject({ done: 2, total: 2, state: 'done', lines: [] })
})

it('keeps a model searching until no later check can match it', () => {
  const job = shareChecks(0, 2)
  const name = 'loras/detail.safetensors'
  for (const result of ['unknown', 'different'] as const)
    expect(job.model({ name, pass: 'catalog', result, settled: false })[1]).toMatchObject({
      lines: [{ text: name, check: 'searching' }]
    })
  expect(
    job.model({ name, pass: 'fingerprint', result: 'unknown', settled: false })[1]
  ).toMatchObject({ done: 0, lines: [{ text: name, check: 'searching' }] })
  expect(job.model({ name, pass: 'web', result: 'verified', settled: true })[1]).toMatchObject({
    done: 1,
    lines: [{ text: name, check: 'verified' }]
  })
  expect(
    job.model({ name: 'vae/gone.pt', pass: 'web', result: 'unknown', settled: true })[1]
  ).toMatchObject({
    done: 1,
    lines: [{ check: 'verified' }, { text: 'vae/gone.pt', check: 'unknown' }]
  })
})

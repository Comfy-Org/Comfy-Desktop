import { expect, it } from 'vitest'
import { buildProgress, deployProgress } from './shareProgress'

const MINUTE = 60_000
const building = {
  artifacts: [
    { id: 'l', os: 'linux', gpu: 'nvidia', status: 'building' },
    { id: 'w', os: 'windows', gpu: 'nvidia', status: 'building' }
  ],
  timeline: []
}

it('keeps moving through a long build without ever reading as finished', () => {
  const readings = [0, 5, 10, 20].map((min) => buildProgress(['linux'], building, min * MINUTE))
  expect(readings).toEqual([...readings].sort((a, b) => a - b))
  expect(new Set(readings).size).toBe(readings.length)
  expect(buildProgress(['linux'], building, 600 * MINUTE)).toBeLessThan(1)
})

it('follows the target that is furthest behind', () => {
  const [cloud, windows] = building.artifacts
  const report = { ...building, artifacts: [{ ...cloud!, status: 'ready' }, windows!] }
  expect(buildProgress(['windows', 'linux'], report, 5 * MINUTE)).toBe(
    buildProgress(['windows'], building, 5 * MINUTE)
  )
})

it('does not read as finished while the version is still being completed', () => {
  const artifacts = building.artifacts.map((artifact) => ({ ...artifact, status: 'ready' }))
  const progress = buildProgress(['windows', 'linux'], { ...building, artifacts }, 0)
  expect(progress).toBeGreaterThan(0.9)
  expect(progress).toBeLessThan(1)
})

it("ignores another target's finished steps", () => {
  const report = { ...building, timeline: [{ phase: 'hash', artifactId: 'l' }] }
  expect(buildProgress(['linux'], report, 0)).toBeGreaterThan(0.5)
  expect(buildProgress(['windows'], report, 0)).toBe(0)
})

it('reads a build report without a timeline or artifacts', () => {
  expect(buildProgress(['linux'], {}, 0)).toBe(0)
})

it('moves a deployment on as its models are copied and its worker starts', () => {
  expect(deployProgress(null)).toBe(0)
  expect(deployProgress({ step: 'staging_models' })).toBe(0)
  const readings = [
    deployProgress({ step: 'staging_models', bytesDone: 1, bytesTotal: 4 }),
    deployProgress({ step: 'staging_models', bytesDone: 9, bytesTotal: 4 }),
    deployProgress({ step: 'waiting_for_worker' })
  ]
  expect(readings).toEqual([...readings].sort((a, b) => a - b))
  expect(deployProgress({ step: 'creating_endpoint' })).toBe(readings[1])
})

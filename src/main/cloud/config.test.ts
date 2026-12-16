import { expect, it } from 'vitest'
import { cloudEnvironment } from './config'

it.each([
  ['https://cloud.comfy.org', 'prod'],
  ['https://stagingcloud.comfy.org/', 'staging'],
  ['https://testcloud.comfy.org', 'test'],
  ['https://cloud.comfy.org.example', undefined],
  ['http://localhost:3000', undefined],
  ['invalid', undefined]
])('labels the Cloud issuer %s', (issuer, expected) => {
  expect(cloudEnvironment(issuer)).toBe(expected)
})

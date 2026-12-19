import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { scrubAll } from '@comfyorg/desktop-host-contract/src/shared/piiScrub'

async function submit(answer: string, response = "@{ status = 'Ok' }") {
  const script = await readFile('scripts/uninstallFeedback.ps1', 'utf8')
  const capture = `
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    function Invoke-RestMethod {
      param($Method, $Uri, $ContentType, $Body, $TimeoutSec, $MaximumRedirection)
      [Console]::WriteLine([Text.Encoding]::UTF8.GetString($Body))
      return ${response}
    }
  `
  return promisify(execFile)(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', capture + script],
    {
      env: { ...process.env, COMFY_UNINSTALL_ANSWER: answer },
      windowsHide: true,
      timeout: 10000
    }
  )
}

test('the uninstall sender posts just one survey answer with a fresh ID @windows', async () => {
  const text = 'Photos “été”\n$5 "test" & more'
  const first = JSON.parse((await submit(` ${text} `)).stdout)
  const second = JSON.parse((await submit(text)).stdout)
  expect(first.distinct_id).toMatch(/^[a-f0-9-]{36}$/)
  expect(first.distinct_id).not.toBe(second.distinct_id)
  expect(first).toEqual({
    api_key: 'POSTHOG_PROJECT_TOKEN',
    event: 'survey sent',
    distinct_id: first.distinct_id,
    properties: {
      $survey_id: '01a28b13-cd59-0000-83b7-ba8c021301a2',
      $survey_submission_id: first.distinct_id,
      $survey_completed: true,
      '$survey_response_139a4ea9-eb67-4934-a811-f817c9ed9bfa': text,
      $process_person_profile: false,
      $geoip_disable: true,
      $ip: '0.0.0.0'
    }
  })
})

test('the uninstall sender redacts pasted details like the in-app survey @windows', async () => {
  const answer = [
    'Failed at C:\\Users\\Anna Smith\\ComfyUI for anna@example.com',
    JSON.stringify({ path: 'D:\\Users\\Bjorn\\models', password: 'two words' }),
    'sk-abcdefghijklmnopqrst hf_abcdefghijklmnopqrst ghp_abcdefghijkl',
    'Authorization: Bearer short',
    'Bearer abcdefghijkl API_KEY=private',
    'https://user:pass@example.org/log?token=secret'
  ].join('\n')
  const { properties } = JSON.parse((await submit(answer)).stdout)
  expect(properties['$survey_response_139a4ea9-eb67-4934-a811-f817c9ed9bfa']).toBe(scrubAll(answer))
})

test('empty and oversized uninstall answers make no request @windows', async () => {
  for (const text of [' \r\n\t', 'a'.repeat(501)]) {
    await expect(submit(text)).rejects.toMatchObject({ code: 1, stdout: '' })
  }
})

test('the sender reports a failed request or a rejected response @windows', async () => {
  for (const result of [
    "$(throw 'offline')",
    '@{ status = 0 }',
    "@{ status = 'Ok'; quota_limited = @('events') }"
  ]) {
    await expect(submit('A reason', result)).rejects.toMatchObject({ code: 1 })
  }
})

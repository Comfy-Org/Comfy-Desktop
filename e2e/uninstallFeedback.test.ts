import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { scrubAll } from '@comfyorg/desktop-host-contract/src/shared/piiScrub'

async function submit(
  answer: string,
  { response = "@{ status = 'Ok' }", env = {} }: { response?: string; env?: NodeJS.ProcessEnv } = {}
) {
  const script = await readFile('scripts/uninstallFeedback.ps1', 'utf8')
  const capture = `
    [Threading.Thread]::CurrentThread.CurrentCulture = [Globalization.CultureInfo]::GetCultureInfo('tr-TR')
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
      env: {
        ...process.env,
        COMFY_DESKTOP_POSTHOG_ENABLED: undefined,
        POSTHOG_ENABLED: undefined,
        COMFY_DESKTOP_POSTHOG_HOST: undefined,
        COMFY_DESKTOP_POSTHOG_API_KEY: undefined,
        ...env,
        COMFY_UNINSTALL_ANSWER: answer
      },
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
    'Authorization:\uFEFFBearer\uFEFFshort',
    'password\uFEFF=\uFEFF"two words"',
    'Bearer abcdefghijkl API_KEY=private',
    'https://user:pass@example.org/log?token=secret',
    '我的邮箱是anna@qq.com谢谢',
    '密码password=hunter2',
    'FILE@example.com. API_KEY=hidden'
  ].join('\n')
  const { properties } = JSON.parse((await submit(answer)).stdout)
  expect(properties['$survey_response_139a4ea9-eb67-4934-a811-f817c9ed9bfa']).toBe(scrubAll(answer))
})

test('the uninstall sender masks accented email addresses @windows', async () => {
  const answer = 'jöhn@example.com éjohn@example.com john@example.comé john@exämple.com.'
  const { properties } = JSON.parse((await submit(answer)).stdout)
  expect(properties['$survey_response_139a4ea9-eb67-4934-a811-f817c9ed9bfa']).toBe(
    '[REDACTED] [REDACTED] [REDACTED] [REDACTED].'
  )
})

test('the uninstall sender masks non-Latin addresses and keeps adjacent text @windows', async () => {
  const answer = 'иван@example.com иван99@пример.рф 用户@example.com 我的邮箱是anna@qq.com谢谢'
  const { properties } = JSON.parse((await submit(answer)).stdout)
  expect(properties['$survey_response_139a4ea9-eb67-4934-a811-f817c9ed9bfa']).toBe(
    '[REDACTED] [REDACTED] [REDACTED] 我的邮箱是[REDACTED]谢谢'
  )
})

test('the uninstall sender trims before counting 500 characters @windows', async () => {
  const answer = 'a'.repeat(500)
  const { properties } = JSON.parse((await submit(`\uFEFF${answer}\r\n \u3000`)).stdout)
  expect(properties['$survey_response_139a4ea9-eb67-4934-a811-f817c9ed9bfa']).toBe(answer)
})

test('opt-outs and custom PostHog destinations prevent uninstall requests @windows', async () => {
  for (const env of [
    { POSTHOG_ENABLED: '\u00a0OFF\u00a0' },
    { COMFY_DESKTOP_POSTHOG_ENABLED: '\uFEFFdisabled\u3000' },
    { COMFY_DESKTOP_POSTHOG_HOST: 'https://other.example' },
    { COMFY_DESKTOP_POSTHOG_API_KEY: 'other-project' }
  ]) {
    await expect(submit('A reason', { env })).rejects.toMatchObject({ code: 1, stdout: '' })
  }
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
    await expect(submit('A reason', { response: result })).rejects.toMatchObject({ code: 1 })
  }
})

$ErrorActionPreference = 'Stop'
[Threading.Thread]::CurrentThread.CurrentCulture = [Globalization.CultureInfo]::InvariantCulture
if ($env:COMFY_DESKTOP_POSTHOG_HOST -or $env:COMFY_DESKTOP_POSTHOG_API_KEY) { exit 1 }
$disabled = '^[\s\ufeff]*(?:0|false|off|no|disabled)[\s\ufeff]*$'
if ($env:COMFY_DESKTOP_POSTHOG_ENABLED -match $disabled -or $env:POSTHOG_ENABLED -match $disabled) { exit 1 }

$answer = $env:COMFY_UNINSTALL_ANSWER -replace '^[\s\ufeff]+|[\s\ufeff]+$', ''
if (!$answer -or $answer.Length -gt 500) { exit 1 }

$answer = $answer -replace 'sk-[a-z0-9_-]{20,}|hf_[a-z0-9]{20,}|(?:github_pat_|ghp_|glpat-|npm_)[a-z0-9_-]{12,}', '[REDACTED]'
$answer = $answer -replace '(Authorization[\s\ufeff]*[:=][\s\ufeff]*(?:Basic|Bearer|token)[\s\ufeff]+)[^\s,;]+', '$1[REDACTED]'
$answer = $answer -replace 'Bearer[\s\ufeff]+[a-z0-9._/+_-]{12,}', 'Bearer [REDACTED]'
$answer = $answer -replace '//[^\s@/]*:[^\s@/]*@', '//[REDACTED]@'

$secretKey = '(?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|passwd)'
$assignment = '([\x22\x27]?(?<![a-z0-9_])(?:[a-z0-9_-]+[_-])?' + $secretKey + '(?![a-z0-9_])[\x22\x27]?[\s\ufeff]*[:=][\s\ufeff]*)'
$value = '(?!\[REDACTED\])(?:\x22(?:\\.|[^\x22\\])*\x22|\x27(?:\\.|[^\x27\\])*\x27|[^\s,;\]}]+)'
$answer = $answer -replace ($assignment + $value), '$1[REDACTED]'
$answer = $answer -replace ('([?&]' + $secretKey + '=)[^&#\s]*'), '$1[REDACTED]'

$profileRoot = '([\\/](?:Users|home)(?:(?:\\\\)+|(?:\\?/)+|\\))'
$profileName = '(?:\\u[0-9a-f]{4}|\\x[89a-f][0-9a-f]|[^\\/\x22\r\n])+'
$answer = $answer -replace ($profileRoot + $profileName), '$1[REDACTED]'
$excludeCjk = '-[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]'
foreach ($exclude in @($excludeCjk, '')) {
    $localPart = '[\p{L}\p{M}\p{N}._%+\x2d' + $exclude + ']+'
    $domain = '[\p{L}\p{M}\p{N}.-]+\.[\p{L}\p{M}' + $exclude + ']{2,}'
    $answer = $answer -replace ($localPart + '@' + $domain), '[REDACTED]'
}

$id = [guid]::NewGuid().ToString()
$body = @{
    api_key = 'POSTHOG_PROJECT_TOKEN'
    event = 'survey sent'
    distinct_id = $id
    properties = @{
        '$process_person_profile' = $false
        '$ip' = '0.0.0.0'
        '$geoip_disable' = $true
        '$survey_id' = '01a28b13-cd59-0000-83b7-ba8c021301a2'
        '$survey_submission_id' = $id
        '$survey_completed' = $true
        '$survey_response_139a4ea9-eb67-4934-a811-f817c9ed9bfa' = $answer
    }
} | ConvertTo-Json -Compress

$request = @{
    Method = 'Post'
    Uri = 'POSTHOG_HOST/i/v0/e/'
    ContentType = 'application/json'
    Body = [Text.Encoding]::UTF8.GetBytes($body)
    TimeoutSec = 5
    MaximumRedirection = 0
}
$response = Invoke-RestMethod @request
if ($response.status -notin @(1, 'Ok') -or $response.quota_limited.Count) { exit 1 }

$ErrorActionPreference = 'Stop'
$answer = $env:COMFY_UNINSTALL_ANSWER.Trim()
if (!$answer -or $answer.Length -gt 500) { exit 1 }

$answer = $answer -replace 'sk-[a-z0-9_-]{20,}|hf_[a-z0-9]{20,}|(?:github_pat_|ghp_|glpat-|npm_)[a-z0-9_-]{12,}', '[REDACTED]'
$answer = $answer -replace '(Authorization\s*[:=]\s*(?:Basic|Bearer|token)\s+)[^\s,;]+', '$1[REDACTED]'
$answer = $answer -replace 'Bearer\s+[a-z0-9._/+_-]{12,}', 'Bearer [REDACTED]'
$answer = $answer -replace '//[^\s@/]*:[^\s@/]*@', '//[REDACTED]@'

$secretKey = '(?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|passwd)'
$assignment = '([\x22\x27]?\b(?:[a-z0-9_-]+[_-])?' + $secretKey + '\b[\x22\x27]?\s*[:=]\s*)'
$value = '(?!\[REDACTED\])(?:\x22(?:\\.|[^\x22\\])*\x22|\x27(?:\\.|[^\x27\\])*\x27|[^\s,;\]}]+)'
$answer = $answer -replace ($assignment + $value), '$1[REDACTED]'
$answer = $answer -replace ('([?&]' + $secretKey + '=)[^&#\s]*'), '$1[REDACTED]'

$profileRoot = '([\\/](?:Users|home)(?:(?:\\\\)+|(?:\\?/)+|\\))'
$profileName = '(?:\\u[0-9a-f]{4}|\\x[89a-f][0-9a-f]|[^\\/\x22\r\n])+'
$answer = $answer -replace ($profileRoot + $profileName), '$1[REDACTED]'
$answer = $answer -replace '\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b', '[REDACTED]'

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

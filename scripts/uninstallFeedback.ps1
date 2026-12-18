$ErrorActionPreference = 'Stop'
$answer = $env:COMFY_UNINSTALL_ANSWER.Trim()
if (!$answer -or $answer.Length -gt 500) { exit 1 }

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

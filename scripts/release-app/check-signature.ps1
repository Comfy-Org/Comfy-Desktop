param([Parameter(Mandatory)][string]$File)

$ErrorActionPreference = 'Stop'
$signature = Get-AuthenticodeSignature -LiteralPath $File
if ($signature.Status -ne 'Valid') {
    throw "Invalid signature on $File ($($signature.Status))"
}
$publisher = $signature.SignerCertificate.GetNameInfo('SimpleName', $false)
if ($publisher -ne 'Drip Artificial Inc') {
    throw "Unexpected publisher on $File ($publisher)"
}
Write-Host "Verified $File signed by $publisher"

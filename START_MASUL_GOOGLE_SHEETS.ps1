$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

Write-Host 'MASUL Component 2 - Google Sheets startup' -ForegroundColor Cyan
Write-Host 'Using the configured Apps Script web app deployment.'
Write-Host 'The shared secret is held only in this process and is not saved to a file.'
Write-Host ''

$masulWebhookUrl = 'https://script.google.com/macros/s/AKfycbwj5RGH6cLnKt3X4nV0aU7PSQo6VB85OAX6D2AfWb2P50xCyyXFz_g1Lk015QFNM2-QnA/exec'
$masulWebhookUri = $null
if (-not [Uri]::TryCreate($masulWebhookUrl, [UriKind]::Absolute, [ref]$masulWebhookUri) -or
    $masulWebhookUri.Scheme -ne 'https' -or
    $masulWebhookUri.Host -notin @('script.google.com', 'script.googleusercontent.com')) {
    throw 'That is not a valid HTTPS Google Apps Script URL.'
}
Write-Host 'Apps Script URL: configured' -ForegroundColor Green

$masulSecureSecret = Read-Host 'Enter the MASUL_WEBHOOK_SECRET from Apps Script Properties' -AsSecureString
$masulSecretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($masulSecureSecret)
try {
    $masulPlainSecret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($masulSecretPointer)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($masulSecretPointer)
}
if ($masulPlainSecret.Length -lt 24) {
    $masulPlainSecret = $null
    throw 'The shared secret must contain at least 24 characters.'
}

$env:MASUL_GOOGLE_SHEETS_ENABLED = '1'
$env:MASUL_GOOGLE_SHEETS_ID = '1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g'
$env:MASUL_GOOGLE_SHEETS_WEBHOOK_URL = $masulWebhookUrl
$env:MASUL_GOOGLE_SHEETS_SECRET = $masulPlainSecret

try {
    Start-Process 'http://127.0.0.1:8766/'
    if (Get-Command py -ErrorAction SilentlyContinue) {
        & py run.py
    } elseif (Get-Command python -ErrorAction SilentlyContinue) {
        & python run.py
    } else {
        throw 'Python was not found. Install Python 3.10 or later.'
    }
} finally {
    Remove-Item Env:\MASUL_GOOGLE_SHEETS_ENABLED -ErrorAction SilentlyContinue
    Remove-Item Env:\MASUL_GOOGLE_SHEETS_ID -ErrorAction SilentlyContinue
    Remove-Item Env:\MASUL_GOOGLE_SHEETS_WEBHOOK_URL -ErrorAction SilentlyContinue
    Remove-Item Env:\MASUL_GOOGLE_SHEETS_SECRET -ErrorAction SilentlyContinue
    $masulPlainSecret = $null
    $masulSecureSecret = $null
}

# Start a local production build without writing an API key to the project, shell history or user profile.
$ErrorActionPreference = "Stop"
Push-Location (Join-Path $PSScriptRoot "..")
try {
    if (-not (Test-Path -LiteralPath ".next/BUILD_ID")) { throw "Run npm run build first." }
    $secret = Read-Host "Enter the OpenAI project key for this local server" -AsSecureString
    if ($secret.Length -eq 0) { throw "A key is required." }
    $server = New-Object System.Diagnostics.ProcessStartInfo
    $server.FileName = (Get-Command node.exe).Source
    $server.WorkingDirectory = (Get-Location).Path
    $server.Arguments = "node_modules/next/dist/bin/next start --hostname 127.0.0.1"
    $server.UseShellExecute = $false
    $server.EnvironmentVariables["OPENAI_API_KEY"] = (New-Object System.Net.NetworkCredential("", $secret)).Password
    try {
        $process = [System.Diagnostics.Process]::Start($server)
    } finally {
        $server.EnvironmentVariables.Remove("OPENAI_API_KEY")
        $secret.Dispose()
    }
    $process.WaitForExit()
    exit $process.ExitCode
} finally {
    Pop-Location
}

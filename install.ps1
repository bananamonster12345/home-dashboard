<#
  Home Dashboard - Windows installer.

  Run from the repository folder in PowerShell:
      powershell -ExecutionPolicy Bypass -File .\install.ps1
  Options:
      -Startup       also start the dashboard when you sign in to Windows
      -SkipPrereqs   do not offer to install Git, Node.js, uv, Docker Desktop, Ollama

  Safe to run again: it updates dependencies, rebuilds the UI and refreshes the shortcuts,
  and keeps your existing .env (password, API key, paths).
#>
param([switch]$Startup, [switch]$SkipPrereqs)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
Set-Location $Root

function Step($msg) { Write-Host ""; Write-Host "==> $msg" -ForegroundColor Cyan }
function Have($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Refresh-Path {
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
                [Environment]::GetEnvironmentVariable("Path", "User")
}
function Ask($q) { (Read-Host "$q [Y/n]") -notmatch '^(n|no)$' }

# ---------------------------------------------------------------- prerequisites
if (-not $SkipPrereqs) {
    Step "Checking prerequisites"
    $prereqs = @(
        @{ Name = "Git";            Cmd = "git";    Id = "Git.Git" },
        @{ Name = "Node.js LTS";    Cmd = "node";   Id = "OpenJS.NodeJS.LTS" },
        @{ Name = "uv (Python)";    Cmd = "uv";     Id = "astral-sh.uv" },
        @{ Name = "Docker Desktop"; Cmd = "docker"; Id = "Docker.DockerDesktop" },
        @{ Name = "Ollama";         Cmd = "ollama"; Id = "Ollama.Ollama" }
    )
    foreach ($p in $prereqs) {
        if (Have $p.Cmd) { Write-Host "  ok   $($p.Name)"; continue }
        Write-Host "  missing $($p.Name)" -ForegroundColor Yellow
        if (-not (Have "winget")) { Write-Host "  winget not found: install $($p.Name) by hand."; continue }
        if (Ask "  Install $($p.Name) with winget?") {
            winget install --id $p.Id -e --accept-source-agreements --accept-package-agreements
            Refresh-Path
        }
    }
    if (-not (Have "claude")) {
        Write-Host "  Claude Code is not installed (needed for the 'Open in Claude Code' button)." -ForegroundColor Yellow
        if (Ask "  Install Claude Code now (official installer from claude.ai)?") {
            Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression
            Refresh-Path
        }
    }
}

foreach ($c in "uv", "npm", "git") {
    if (-not (Have $c)) { throw "$c is required but not on PATH. Install it and run this script again." }
}

# ---------------------------------------------------------------- backend + frontend
Step "Installing the backend (Python 3.12 is downloaded by uv if needed)"
Push-Location backend
uv sync
Pop-Location

Step "Building the user interface"
Push-Location frontend
npm ci
npm run build
Pop-Location

# ---------------------------------------------------------------- configuration
Step "Configuration (.env)"
$envFile = Join-Path $Root ".env"
if (-not (Test-Path $envFile)) {
    Copy-Item (Join-Path $Root ".env.example") $envFile
    Write-Host "  Created .env from .env.example"
}
$envText = Get-Content $envFile -Raw

if ($envText -notmatch '(?m)^HOMEDASH_PASSWORD_HASH=\S+') {
    Write-Host "  Choose the password you will use to sign in to the dashboard (10+ characters)."
    Push-Location backend
    uv run homedash hash-password --write-env
    Pop-Location
    if ($LASTEXITCODE -ne 0) { throw "Password was not set." }
} else {
    Write-Host "  Password already set (run 'uv run homedash hash-password --write-env' in backend\ to change it)."
}

$envText = Get-Content $envFile -Raw
if ($envText -notmatch '(?m)^ANTHROPIC_API_KEY=\S+') {
    Write-Host "  Claude features need an Anthropic API key (console.anthropic.com). It stays in .env on this PC."
    $sec = Read-Host "  Paste your API key, or press Enter to skip" -AsSecureString
    $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
    if ($key) {
        $lines = Get-Content $envFile | Where-Object { $_ -notmatch '^ANTHROPIC_API_KEY=' }
        $lines += "ANTHROPIC_API_KEY=$key"
        Set-Content -Path $envFile -Value $lines -Encoding UTF8
        Write-Host "  Saved."
    }
}

Step "Checking the project registry"
Push-Location backend
uv run homedash check
Pop-Location

# ---------------------------------------------------------------- shortcuts
Step "Creating shortcuts"
$pythonw = Join-Path $Root "backend\.venv\Scripts\pythonw.exe"
if (-not (Test-Path $pythonw)) { throw "Missing $pythonw (did 'uv sync' fail?)" }
$shell = New-Object -ComObject WScript.Shell
$targets = @(
    (Join-Path ([Environment]::GetFolderPath("Desktop")) "Home Dashboard.lnk"),
    (Join-Path ([Environment]::GetFolderPath("Programs")) "Home Dashboard.lnk")
)
$startupLnk = Join-Path ([Environment]::GetFolderPath("Startup")) "Home Dashboard.lnk"
if ($Startup) { $targets += $startupLnk } elseif (Test-Path $startupLnk) { Remove-Item $startupLnk }
foreach ($t in $targets) {
    $lnk = $shell.CreateShortcut($t)
    $lnk.TargetPath = $pythonw
    $lnk.Arguments = "-m homedash app"
    $lnk.WorkingDirectory = $Root
    $lnk.IconLocation = (Join-Path $Root "assets\homedash.ico")
    $lnk.Description = "Home Dashboard"
    $lnk.Save()
    Write-Host "  $t"
}

Write-Host ""
Write-Host "Done. Open 'Home Dashboard' from your desktop or Start menu." -ForegroundColor Green
Write-Host "Logs: $Root\data\logs\desktop.log"

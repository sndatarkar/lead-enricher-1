# Sets up Leader-One on the owner's PC. Run it signed in as the owner, in the app's folder:
#   powershell -ExecutionPolicy Bypass -File windows\setup.ps1
# It installs what the app needs, locks the app's folder so other Windows accounts can't read
# your leads or passwords, and starts the app whenever you sign in. Safe to run again.
param([switch]$CheckOnly)   # only report who can open the folder

$ErrorActionPreference = 'Stop'
$app = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path.TrimEnd('\')
$me = [Security.Principal.WindowsIdentity]::GetCurrent()
$allowed = @($me.User.Value, 'S-1-5-18', 'S-1-5-32-544')   # you, Windows itself, administrators
$problems = 0
function Good($t) { Write-Host "  OK       $t" -ForegroundColor Green }
function Warn($t) { Write-Host "  CHECK    $t" -ForegroundColor Yellow }
function Bad($t)  { Write-Host "  PROBLEM  $t" -ForegroundColor Red; $script:problems++ }
function Stop-Setup($t) { Bad $t; exit 1 }

# Never lock down a whole drive or profile by mistake
if (-not (Test-Path (Join-Path $app 'server.mjs'))) { Stop-Setup "This script must stay in the app's windows folder." }
if ($app -eq $env:USERPROFILE -or $app -match '^[A-Za-z]:\\?$') { Stop-Setup 'Move the app into a folder of its own first.' }
Write-Host "`nLeader-One folder: $app`nYour Windows account: $($me.Name)`n"

if (-not $CheckOnly) {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { Stop-Setup 'Node.js is not installed. Get the LTS version from https://nodejs.org' }
  $version = [version]((& node --version).TrimStart('v'))
  if ($version -lt [version]'22.13.0') { Stop-Setup "Node.js $version is too old. Get the LTS version from https://nodejs.org" }
  Good "Node.js $version"
  if (Get-Command docker -ErrorAction SilentlyContinue) { Good 'Docker is installed. In Docker Desktop settings, turn on "Start Docker Desktop when you sign in".' }
  else { Warn 'Docker Desktop is not installed. The app opens, but searching Google Maps needs it.' }

  Push-Location $app
  try { & npm.cmd install --omit=dev --no-audit --no-fund | Out-Null; if ($LASTEXITCODE -ne 0) { Stop-Setup 'npm install failed. Check your internet connection and run this again.' } } finally { Pop-Location }
  Good 'App parts installed'

  $envFile = Join-Path $app '.env'
  if (Test-Path $envFile) { Good 'Your .env file was kept as it is' }
  else { Copy-Item (Join-Path $app '.env.example') $envFile; Good 'Created .env for your email password and AI key' }

  # Lock the folder: stop inheriting, allow only the three accounts, then make everything inside follow
  $format = (New-Object System.IO.DriveInfo ([IO.Path]::GetPathRoot($app))).DriveFormat
  if ($format -notin 'NTFS', 'ReFS') { Stop-Setup "This drive is $format, which can't keep files private. Move the app to an NTFS drive, usually C:, and run this again." }
  $grants = $allowed | ForEach-Object { "*${_}:(OI)(CI)F" }
  & icacls.exe $app /inheritance:r /grant:r $grants /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { Stop-Setup "Couldn't change the folder's permissions. Right-click PowerShell, choose Run as administrator, and try again." }
  & icacls.exe "$app\*" /reset /T /C /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { Warn 'Some files kept their old permissions. The check below shows if that matters.' }

  $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Leader-One.lnk'))
  $link.TargetPath = Join-Path $app 'windows\start.cmd'; $link.WorkingDirectory = $app; $link.WindowStyle = 7; $link.Save()
  Good 'Leader-One will start when you sign in to Windows'
}

Write-Host "`nWho can open your private files:"
foreach ($name in '', '.env', 'leads.db', 'leads.db-wal', 'backups') {
  $path = if ($name) { Join-Path $app $name } else { $app }
  if (-not (Test-Path $path)) { continue }
  $others = @((Get-Acl $path).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) |
    Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -notin $allowed })
  $label = if ($name) { $name } else { 'the app folder' }
  if ($others.Count) {
    $who = $others | ForEach-Object { try { $_.IdentityReference.Translate([Security.Principal.NTAccount]).Value } catch { $_.IdentityReference.Value } } | Select-Object -Unique
    Bad "$label can also be opened by: $($who -join ', ')"
  } else { Good "$label is private" }
}

# Timers from older versions could still email people without approval. Only reported, never changed.
try {
  $old = @(Get-ScheduledTask | Where-Object { ($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -match 'run-outreach|send-outreach|run-sync|sync\.mjs' })
  foreach ($task in $old) { Bad "The Windows timer '$($task.TaskName)' still runs the old email sender or sync. Delete it in Task Scheduler." }
} catch { Warn "Couldn't check Windows timers. Look in Task Scheduler for run-outreach or run-sync." }

Write-Host "`nAdministrators on this PC (they can always open your files):"
try { Get-LocalGroupMember -SID 'S-1-5-32-544' | ForEach-Object { Write-Host "  $($_.Name)" } }
catch { Warn "Couldn't list them. Look under Settings, Accounts, Other users." }
Write-Host "  The GTM Engineer's Windows account must NOT be in this list. Set it to Standard user.`n"

if ($problems) { Write-Host "$problems problem(s) to fix. Run this again afterwards." -ForegroundColor Red; exit 1 }
Write-Host 'All set.' -ForegroundColor Green
if (-not $CheckOnly) { Write-Host 'Start the app now by double-clicking start.cmd in the windows folder, then open http://localhost:5178' }

param(
  [ValidateSet('patch', 'minor', 'major')]
  [string]$Bump,

  [string]$Title,

  [string[]]$Notes,

  [string]$NotesFile = '.release-notes.json'
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding $false

function Invoke-Checked {
  param([string]$Label, [scriptblock]$Cmd)
  Write-Host "`n==> $Label" -ForegroundColor Cyan
  & $Cmd
  if ($LASTEXITCODE -ne 0) {
    throw "Step failed ($Label) with exit code $LASTEXITCODE"
  }
}

# 1. Load queued notes from .release-notes.json (if present)
$queued = $null
if (Test-Path $NotesFile) {
  $raw = (Get-Content $NotesFile -Raw).TrimStart([char]0xFEFF).Trim()
  if ($raw) {
    $queued = $raw | ConvertFrom-Json
  }
}

$resolvedBump = if ($PSBoundParameters.ContainsKey('Bump')) {
  $Bump
} elseif ($queued -and $queued.bump) {
  [string]$queued.bump
} else {
  'patch'
}

$resolvedNotes = if ($PSBoundParameters.ContainsKey('Notes')) {
  @($Notes | Where-Object { $_ -and $_.Trim() })
} elseif ($queued -and $queued.notes) {
  @($queued.notes | Where-Object { $_ -and $_.Trim() })
} else {
  @()
}

$resolvedTitle = if ($PSBoundParameters.ContainsKey('Title')) {
  $Title
} elseif ($queued -and $queued.title -and $queued.title.Trim()) {
  [string]$queued.title.Trim()
} elseif ($resolvedNotes.Count -eq 1) {
  ($resolvedNotes[0] -replace '^\s*[-*]\s*', '').Trim()
} elseif ($resolvedNotes.Count -gt 1) {
  "Update Web Scrobbler Connector Studio ($($resolvedNotes.Count) changes)"
} else {
  'Update Web Scrobbler Connector Studio'
}

Write-Host '==> Release plan:' -ForegroundColor Green
Write-Host "    Bump:  $resolvedBump"
Write-Host "    Title: $resolvedTitle"
if ($resolvedNotes.Count -gt 0) {
  Write-Host "    Notes ($($resolvedNotes.Count)):"
  $resolvedNotes | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
}

# 2. Verify TypeScript before committing or tagging
Invoke-Checked 'Typechecking project' { npm run typecheck }

# 3. Stage and commit pending changes
Write-Host "`n==> Current git status:" -ForegroundColor Cyan
git status --short

$pending = git status --porcelain
if ($pending) {
  Invoke-Checked 'Staging changes' { git add -A }

  $fullMessage = if ($resolvedNotes.Count -gt 0) {
    "$resolvedTitle`n`n$($resolvedNotes -join "`n")`n"
  } else {
    "$resolvedTitle`n"
  }

  $tmpMsg = Join-Path $env:TEMP 'ws-studio-commit-msg.txt'
  [System.IO.File]::WriteAllText($tmpMsg, $fullMessage, $utf8NoBom)

  try {
    Invoke-Checked 'Committing changes' { git commit -F $tmpMsg }
  } finally {
    Remove-Item $tmpMsg -ErrorAction SilentlyContinue
  }
} else {
  Write-Host "`nWorking tree is already clean - skipping commit." -ForegroundColor Yellow
}

# 4. Sync with remote main before bumping version
Invoke-Checked 'Syncing with origin/main' { git pull --rebase origin main }

# 5. Bump package.json version & create tag (vX.Y.Z)
Invoke-Checked "Bumping version ($resolvedBump)" { npm version $resolvedBump -m "Release v%s" }

$newVersion = (Get-Content package.json -Raw | ConvertFrom-Json).version
Write-Host "`nCreated release tag: v$newVersion" -ForegroundColor Green

# 6. Push main + tags to trigger Windows & Linux GitHub Release build
Invoke-Checked 'Pushing main and tags to GitHub' { git push origin main --tags }

# 7. Wipe .release-notes.json ONLY after push succeeds (UTF-8 without BOM)
if (Test-Path $NotesFile) {
  $emptyPayload = (@{
    bump  = 'patch'
    title = ''
    notes = @()
  } | ConvertTo-Json -Depth 3) + "`n"
  [System.IO.File]::WriteAllText((Join-Path (Get-Location) $NotesFile), $emptyPayload, $utf8NoBom)
  Write-Host "`nCleared $NotesFile for the next release cycle." -ForegroundColor Green
}

Write-Host "`nDone! GitHub Actions is now building v$newVersion binaries." -ForegroundColor Green
Write-Host '  Actions:  https://github.com/anthortic/web-scrobbler-connector-studio/actions'
Write-Host '  Releases: https://github.com/anthortic/web-scrobbler-connector-studio/releases'

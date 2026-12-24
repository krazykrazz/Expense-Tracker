#!/usr/bin/env pwsh
# Installs the hooks from scripts/git-hooks. They are shared by all worktrees of this clone.

$ErrorActionPreference = 'Stop'

$sourceDir = Join-Path $PSScriptRoot 'git-hooks'
$hooksDir = git -C $PSScriptRoot rev-parse --path-format=absolute --git-path hooks
New-Item -ItemType Directory -Force -Path $hooksDir | Out-Null

foreach ($hook in Get-ChildItem -File $sourceDir) {
    $target = Join-Path $hooksDir $hook.Name
    Copy-Item $hook.FullName $target -Force
    if ($IsLinux -or $IsMacOS) { chmod +x $target }
    Write-Host "✅ Installed $($hook.Name) hook" -ForegroundColor Green
}

Write-Host ''
Write-Host 'Commits are now checked for:' -ForegroundColor Cyan
Write-Host '  • Personal data files (databases, backups, statements, exports, keys)' -ForegroundColor Gray
Write-Host '  • Private words, in files and commit messages' -ForegroundColor Gray
Write-Host '  • Version bumps on feature/hotfix branches (only the Release workflow changes versions)' -ForegroundColor Gray

$wordList = if ($env:EXPENSE_TRACKER_PRIVATE_WORDS) { $env:EXPENSE_TRACKER_PRIVATE_WORDS } else { Join-Path $HOME '.expense-tracker-private-words.txt' }
if (-not (Test-Path $wordList)) {
    Write-Host ''
    Write-Host "⚠️ No private word list at $wordList, so names are not checked." -ForegroundColor Yellow
    Write-Host '   Create it with one word per line: family names, lenders, neighbourhood, email addresses.' -ForegroundColor Yellow
}

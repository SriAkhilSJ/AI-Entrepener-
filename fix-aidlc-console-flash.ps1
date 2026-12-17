# Stops the console windows that flash on Windows while AI-DLC runs on opencode.
#
# Why: opencode loads .opencode/plugin/aidlc-opencode-adapter.ts in-process and
# that plugin starts `aidlc hook ...` as a child process for every hook event.
# On Windows a console program started by an app without a visible console
# (opencode desktop, or a detached TUI) gets its own console window, which
# opens and closes as the hook runs - the black flash. Node/Bun only suppress
# it when the spawn options carry `windowsHide: true`, which the shipped
# adapter does not set.
#
# AI-DLC's runtime-integrity guard refuses to let the agent edit that installed
# file, so run this in an external PowerShell window yourself:
#
#   powershell -ExecutionPolicy Bypass -File .\fix-aidlc-console-flash.ps1
#
# Then quit opencode fully and start it again. The change is idempotent; rerun
# it after `aidlc config` refreshes the plugin.

$ErrorActionPreference = 'Stop'

$project = Split-Path -Parent $MyInvocation.MyCommand.Path
$file = Join-Path $project '.opencode\plugin\aidlc-opencode-adapter.ts'

if (-not (Test-Path -LiteralPath $file)) {
  throw "Not found: $file (run this from the project root)"
}

$text = [System.IO.File]::ReadAllText($file)
if ($text.Contains('windowsHide')) {
  Write-Host 'Already fixed - the adapter sets windowsHide. Nothing to do.'
  exit 0
}

$before = $text
$text = $text.Replace(
  '          windowsVerbatimArguments: true,' + "`n",
  '          windowsVerbatimArguments: true,' + "`n" +
  '          // Windows: no console window flash for each hook.' + "`n" +
  '          windowsHide: true,' + "`n")
$text = $text.Replace(
  'stdio: ["pipe", "pipe", "pipe"], env })',
  'stdio: ["pipe", "pipe", "pipe"], env, windowsHide: true })')

if ($text -eq $before) {
  throw 'The adapter no longer matches the expected lines. Patch it by hand: add windowsHide: true to both spawn options in runCoreHook().'
}

$insertions = ([regex]::Matches($text, 'windowsHide')).Count
if ($insertions -ne 2) {
  throw "Patch incomplete: found $insertions windowsHide insertions, expected 2. Nothing was written."
}

Copy-Item -LiteralPath $file -Destination "$file.bak" -Force
[System.IO.File]::WriteAllText($file, $text, (New-Object System.Text.UTF8Encoding($false)))

Write-Host "Patched $file"
Write-Host "(backup: $file.bak)"
Write-Host 'Quit opencode fully, then start it again. Hooks will run hidden from now on.'

# Project Brain: the Windows scheduled jobs of the Automations panel, read only.
# Design: docs/design-automations-panel.md version 3.1, section 4.6 (DD105, DD127). Unit test U42 scans this file.
#
# helper/automations/tasks.js starts it with one fixed command, hidden, for at most 15 seconds:
#   C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <this file>
# It takes nothing from outside: no argument, no input and no environment value. It only reads, with Get-ScheduledTask and
# Get-ScheduledTaskInfo. It changes no job and runs no job.
#
# It prints one JSON line per job that is not in the Microsoft folder or below it, with these six fields and nothing else:
#   path         the job's folder, for example "\"
#   name         the job's name
#   state        a number: 0 unknown, 1 disabled, 2 queued, 3 ready, 4 running
#   lastRunTime  ISO text in UTC, or null (PowerShell 5.1 would otherwise write its own \/Date(...)\/ text)
#   lastResult   Windows' last result as a number, or null when Windows gave none for this job
#   nextRunTime  ISO text in UTC, or null
# A time before the year 1900 is Windows' way of saying "never", and is written as null.
# Every character outside ASCII is written as \uXXXX, so the console's code page never changes a name.
# When the jobs cannot be listed at all, the script stops with exit code 1 and prints no job line.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function ConvertTo-IsoUtc($when) {
  if ($null -eq $when -or $when -isnot [datetime] -or $when.Year -lt 1900) { return $null }
  return $when.ToUniversalTime().ToString('o')
}

function ConvertTo-AsciiText($text) {
  $out = [System.Text.StringBuilder]::new()
  foreach ($c in $text.ToCharArray()) {
    if ([int]$c -lt 128) { [void]$out.Append($c) } else { [void]$out.Append(('\u{0:x4}' -f [int]$c)) }
  }
  return $out.ToString()
}

$jobs = @(Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\Microsoft\*' })

foreach ($job in $jobs) {
  $line = [ordered]@{
    path        = [string]$job.TaskPath
    name        = [string]$job.TaskName
    state       = [int]$job.State
    lastRunTime = $null
    lastResult  = $null
    nextRunTime = $null
  }
  $info = $null
  try { $info = Get-ScheduledTaskInfo -InputObject $job } catch { $info = $null }
  if ($null -ne $info) {
    $line.lastRunTime = ConvertTo-IsoUtc $info.LastRunTime
    if ($null -ne $info.LastTaskResult) { $line.lastResult = [long]$info.LastTaskResult }
    $line.nextRunTime = ConvertTo-IsoUtc $info.NextRunTime
  }
  ConvertTo-AsciiText (ConvertTo-Json -InputObject ([pscustomobject]$line) -Compress)
}

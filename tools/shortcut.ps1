# Project Brain: the one PowerShell file of the shortcuts tool (architecture-v4, 9.3; DD86; docs/designer-phase5-integrator.md, 1.1 to 1.3).
# Plain ASCII. Started only by tools/shortcuts.js, by its full path and with an argument list (never a command text):
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File tools\shortcut.ps1 -Mode <mode> [-Name value ...]
# Every value comes through param(...), each as its own argument after its parameter name.
#
#   -Mode folders   the four folders Windows gives: DesktopDirectory, Programs, Startup and LocalApplicationData
#   -Mode create    makes one shortcut with WScript.Shell (-Path -Target -ArgumentsKey -WorkingDirectory -Icon), only when nothing is at
#                   -Path (WScript.Shell would save over it) and the folder of -Path is there (this file makes no folder); then reads it back
#   -Mode read      one shortcut's fields (-Path), or "not there"
#   -Mode record    only the first byte of one value (-ValueName) under one key of the account's own registry (-KeyPath, under
#                   HKEY_CURRENT_USER), or none. It only reads: nothing here writes to the registry.
#
# A shortcut's arguments come only as a keyword from a fixed list, -ArgumentsKey none, stop, start or helper, which this file turns into
# the text with a fixed map (nothing, --stop, --start, --helper). PowerShell may read a value that starts with a dash as a parameter
# name, so no such value is ever passed to it; and a word outside the list is refused by PowerShell itself before this file runs, so it
# can write no other arguments (no --test, --port, --dev or --sections). -Mode has a fixed list too. Both lists are case sensitive.
#
# It answers in exactly one line of JSON, written as UTF-8 bytes with no byte order mark. A refusal or an error answers a fixed code (and
# an error the kind of the exception), never a path or a message. It writes nothing but the one shortcut of create, removes nothing, and
# never changes the registry.
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('folders', 'create', 'read', 'record', IgnoreCase = $false)]
  [string]$Mode,
  [string]$Path = '',
  [string]$Target = '',
  [ValidateSet('none', 'stop', 'start', 'helper', IgnoreCase = $false)]
  [string]$ArgumentsKey = 'none',
  [string]$WorkingDirectory = '',
  [string]$Icon = '',
  [string]$KeyPath = '',
  [string]$ValueName = ''
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

# The fixed map from a keyword to the shortcut's arguments: these four pairs, and no others (U18 and U25 check them against the table
# of tools/shortcuts.js).
$ArgumentsText = @{
  'none' = ''
  'stop' = '--stop'
  'start' = '--start'
  'helper' = '--helper'
}

# Writes the one line of JSON, as UTF-8 bytes with no byte order mark, straight to the standard output.
function Send-Answer($answer) {
  $json = ConvertTo-Json -InputObject $answer -Compress -Depth 4
  $encoding = New-Object System.Text.UTF8Encoding($false)
  $bytes = $encoding.GetBytes($json + "`n")
  $out = [Console]::OpenStandardOutput()
  $out.Write($bytes, 0, $bytes.Length)
  $out.Flush()
}

# The fields of one shortcut, as WScript.Shell reads them back. Reading without Save writes nothing.
function Read-Fields([string]$file) {
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut($file)
  return [ordered]@{
    target = [string]$link.TargetPath
    arguments = [string]$link.Arguments
    workingDirectory = [string]$link.WorkingDirectory
    icon = [string]$link.IconLocation
    windowStyle = [int]$link.WindowStyle
    hotkey = [string]$link.Hotkey
    description = [string]$link.Description
  }
}

# A path this file is given must start with a drive letter, a colon and a backslash (the Designer's QA rulings, 1.5, observation 1):
# .NET also counts C:x and \x as rooted, so IsPathRooted is not enough.
function Test-FullPath([string]$value) {
  return ($value -match '^[A-Za-z]:\\')
}

# The path part of -Icon: the text before its last comma, if it has one (the icon's index is added here, as ,0).
function Get-IconPath([string]$value) {
  $comma = $value.LastIndexOf(',')
  if ($comma -ge 0) { return $value.Substring(0, $comma) }
  return $value
}

try {
  if ($Mode -eq 'folders') {
    Send-Answer ([ordered]@{
      ok = $true
      desktop = [Environment]::GetFolderPath('DesktopDirectory')
      programs = [Environment]::GetFolderPath('Programs')
      startup = [Environment]::GetFolderPath('Startup')
      localAppData = [Environment]::GetFolderPath('LocalApplicationData')
    })
    exit 0
  }

  if ($Mode -eq 'create') {
    if (-not $PSBoundParameters.ContainsKey('ArgumentsKey')) { Send-Answer ([ordered]@{ ok = $false; error = 'missing-value' }); exit 1 }
    if (-not (Test-FullPath $Path) -or -not (Test-FullPath $Target) -or -not (Test-FullPath $WorkingDirectory) -or -not (Test-FullPath (Get-IconPath $Icon))) {
      Send-Answer ([ordered]@{ ok = $false; error = 'not-a-full-path' }); exit 1
    }
    if (-not $Path.EndsWith('.lnk', [System.StringComparison]::OrdinalIgnoreCase)) { Send-Answer ([ordered]@{ ok = $false; error = 'not-a-shortcut-name' }); exit 1 }
    # never save over anything that is there: WScript.Shell would
    if (Test-Path -LiteralPath $Path) { Send-Answer ([ordered]@{ ok = $false; error = 'exists' }); exit 1 }
    # never make a folder: the folder of the shortcut must already be there
    $folder = [System.IO.Path]::GetDirectoryName($Path)
    if (-not [System.IO.Directory]::Exists($folder)) { Send-Answer ([ordered]@{ ok = $false; error = 'no-folder' }); exit 1 }
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($Path)
    $link.TargetPath = $Target
    $link.Arguments = $ArgumentsText[$ArgumentsKey]
    $link.WorkingDirectory = $WorkingDirectory
    $link.IconLocation = $Icon + ',0'
    $link.WindowStyle = 1
    $link.Hotkey = ''
    $link.Description = ''
    $link.Save()
    Send-Answer ([ordered]@{ ok = $true; made = $true; fields = (Read-Fields $Path) })
    exit 0
  }

  if ($Mode -eq 'read') {
    if (-not (Test-FullPath $Path)) { Send-Answer ([ordered]@{ ok = $false; error = 'not-a-full-path' }); exit 1 }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { Send-Answer ([ordered]@{ ok = $true; there = $false }); exit 0 }
    Send-Answer ([ordered]@{ ok = $true; there = $true; fields = (Read-Fields $Path) })
    exit 0
  }

  if ($Mode -eq 'record') {
    if ($KeyPath -eq '' -or $ValueName -eq '' -or $KeyPath.StartsWith('\') -or $KeyPath.StartsWith('HKEY_', [System.StringComparison]::OrdinalIgnoreCase)) {
      Send-Answer ([ordered]@{ ok = $false; error = 'missing-value' }); exit 1
    }
    # GetValue gives nothing for a key or a value that is not there, and makes nothing
    $value = [Microsoft.Win32.Registry]::GetValue('HKEY_CURRENT_USER\' + $KeyPath, $ValueName, $null)
    if ($null -eq $value) { Send-Answer ([ordered]@{ ok = $true; found = $false }); exit 0 }
    if (($value -is [byte[]]) -and ($value.Length -ge 1)) { Send-Answer ([ordered]@{ ok = $true; found = $true; firstByte = [int]$value[0] }); exit 0 }
    Send-Answer ([ordered]@{ ok = $true; found = $true; firstByte = $null })
    exit 0
  }
} catch {
  Send-Answer ([ordered]@{ ok = $false; error = 'failed'; kind = $_.Exception.GetType().Name })
  exit 1
}

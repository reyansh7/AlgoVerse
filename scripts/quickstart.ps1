# Algoverse five-line developer workflow, from a fresh folder.
# Requires the Desktop checkout venv (or `pip install -e sdk/python`).
# @trace opens Studio. `algoverse export --html` writes a file you can double-click.
$ErrorActionPreference = "Stop"
$repo = Split-Path $PSScriptRoot -Parent
$py = Join-Path $repo ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    Write-Error "Install first: $repo\.venv\Scripts\python.exe -m pip install -e $repo\sdk\python"
}
$here = Join-Path $env:TEMP ("algoverse-quickstart-" + [guid]::NewGuid().ToString("n").Substring(0, 8))
New-Item -ItemType Directory -Path $here | Out-Null
@'
from algoverse import trace

@trace
def bubble_sort(arr):
    for i in range(len(arr)):
        for j in range(len(arr) - i - 1):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr

print(bubble_sort([64, 34, 25, 12, 22, 11, 90]))
'@ | Set-Content -Encoding utf8 (Join-Path $here "bubble.py")
Write-Host "Running $($here)\bubble.py"
Set-Location $here
& $py ".\bubble.py"

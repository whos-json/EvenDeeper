# Keeps the std queue running until its log says DONE; queue.mjs exits between trials when C:/ed-std/queue.restart exists.
# Usage (detached): Start-Process pwsh -ArgumentList '-NoProfile','-File','research/benchmarks/std/run-queue.ps1','1217s' -WindowStyle Hidden
param([string]$Tag = 'std')
Set-Location (Join-Path $PSScriptRoot '..\..\..')
$env:PATH = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin;$env:PATH"
do {
  node research/benchmarks/std/queue.mjs $Tag *>> "C:\ed-std\queue-$Tag.out"
} until ((Get-Content "research\local-only\std-$Tag.log" -Tail 1) -eq 'DONE')

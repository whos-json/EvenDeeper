# EvenDeeper portable preview

English | [中文](README.zh.md)

Extract the entire archive to a short, writable NTFS path such as C:\EvenDeeper on 64-bit Windows. Run EvenDeeper.cmd. The launcher sets up local directory junctions and uses the bundled Electron, Node, pnpm and Python runtimes. Keep the files together. Extract each update into a fresh folder.

This unsigned development preview has no automatic updates. Your local profile stays under %LOCALAPPDATA%\EvenDeeper. Configure your own model account on each PC. Network access is needed for hosted models. Native Windows computer control is disabled by default. Shell commands and external plugins can still affect the desktop.

## Build a copy

In a prepared Windows x64 source checkout, complete the development setup in the top-level README and close the development app. From the repository root run the following commands with a new destination.

```powershell
$env:DebugType = 'None'
$env:DebugSymbols = 'false'
pnpm --dir packages/computer-use/cua-animations run build:native
node tools/portable/build.mjs "$env:TEMP\EvenDeeper-stage"
tar.exe -a -cf EvenDeeper-win-x64.zip -C "$env:TEMP\EvenDeeper-stage" .
```

Archive the untouched staging directory before launching. The first launch creates directory junctions. Keep generated archives outside version control. Inspect the archive for local paths and private data before redistribution.

## Test the desktop host

From the repository root, point the following commands at a fresh, trusted extraction. The first command sets up the same package links as the launcher. The second runs the bundled desktop host with a temporary profile, waits for its ready message, then requests shutdown. It leaves the test profile in the system temporary folder.

```powershell
$copy = "C:\EvenDeeper"
& "$copy\runtime\dependencies\node\bin\node.exe" "$copy\link.mjs"
node tools/portable/smoke.mjs "$copy"
```

This test does not open the desktop window, contact a model or validate the installer.

# EvenDeeper portable preview

Extract the entire archive to a short, writable NTFS path such as C:\EvenDeeper on 64-bit Windows. Run EvenDeeper.cmd. The launcher sets up local directory junctions and uses the bundled Electron, Node, pnpm and Python runtimes. Keep the files together. Extract each update into a fresh folder.

This unsigned development preview has no automatic updates. Your local profile stays under %LOCALAPPDATA%\EvenDeeper. Configure your own model account on each PC. Network access is needed for hosted models. Native Windows computer control is disabled by default. Shell commands and external plugins can still affect the desktop.

## Build a copy

In a prepared Windows x64 source checkout, complete the development setup in the top-level README and close the development app. From the repository root run the following commands with a new destination.

```powershell
node tools/portable/build.mjs "$env:TEMP\EvenDeeper-stage"
tar.exe -a -cf EvenDeeper-win-x64.zip -C "$env:TEMP\EvenDeeper-stage" .
```

Archive the untouched staging directory before launching. The first launch creates directory junctions. Keep generated archives outside version control. Inspect the archive for local paths and private data before redistribution.

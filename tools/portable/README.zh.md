# EvenDeeper 便携预览版

[English](README.md) | 中文

在 64 位 Windows 上把整个压缩包解压到一个较短、可写的 NTFS 路径，例如 C:\EvenDeeper。运行 EvenDeeper.cmd。启动器会建立本地目录联接，并使用随附的 Electron、Node、pnpm 和 Python 运行时。请保持文件放在一起。每次更新都解压到一个新目录。

这个未签名的开发预览版没有自动更新。你的本地 profile 保存在 %LOCALAPPDATA%\EvenDeeper 下。在每台电脑上配置你自己的模型账号。使用托管模型需要网络访问。原生 Windows 电脑控制默认关闭。shell 命令和外部插件仍可能影响桌面。

## 构建副本

在准备好的 Windows x64 源码 checkout 中，完成顶层 README 中的开发设置并关闭开发版应用。在仓库根目录用一个新的目标路径运行以下命令。

```powershell
$env:DebugType = 'None'
$env:DebugSymbols = 'false'
pnpm --dir packages/computer-use/cua-animations run build:native
node tools/portable/build.mjs "$env:TEMP\EvenDeeper-stage"
tar.exe -a -cf EvenDeeper-win-x64.zip -C "$env:TEMP\EvenDeeper-stage" .
```

在启动前归档未改动过的暂存目录。首次启动会创建目录联接。生成的压缩包不要放进版本控制。再分发前检查压缩包中是否有本地路径和私人数据。

## 测试桌面宿主

在仓库根目录，把以下命令指向一个全新、可信的解压目录。第一条命令建立与启动器相同的包链接。第二条用临时 profile 运行随附的桌面宿主，等待其就绪消息，然后请求关闭。测试 profile 会留在系统临时目录中。

```powershell
$copy = "C:\EvenDeeper"
& "$copy\runtime\dependencies\node\bin\node.exe" "$copy\link.mjs"
node tools/portable/smoke.mjs "$copy"
```

此测试不会打开桌面窗口、联系模型或验证安装程序。

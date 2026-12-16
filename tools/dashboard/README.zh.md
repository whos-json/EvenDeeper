# 本地进度看板

[English](README.md) | 中文

在 checkout 中运行 node tools/dashboard/server.mjs，然后打开 http://127.0.0.1:4387。运行 node tools/dashboard/check.mjs 刷新全部五个测试套件。使用 Node 24.22.3 或工作区支持的更新版本。服务器只读取本地状态，被访问时不会运行测试或启动构建。检查结果和日志在 tools/dashboard/.runs 中。按 Ctrl+C 停止前台服务器。

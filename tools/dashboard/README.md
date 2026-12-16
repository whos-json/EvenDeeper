# Local progress dashboard

English | [中文](README.zh.md)

Run node tools/dashboard/server.mjs from the checkout and open http://127.0.0.1:4387. Run node tools/dashboard/check.mjs to refresh all five suites. Use Node 24.22.3 or newer supported by the workspace. The server only reads local status. It does not run tests or launch builds when visited. Check results and logs are in tools/dashboard/.runs. Stop the foreground server with Ctrl+C.

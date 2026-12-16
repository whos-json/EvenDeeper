---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-16-todo-active-form

[English](2026-12-16-todo-active-form.md) | 中文

## 概述

todo_write 的条目可带可选的 activeForm，即 Claude Code 随每个待办发送的进行时标签；它保存在 todo/write 事件中。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-16-todo-active-form
baseline: false
changes:
  - root: "event:todo/write"
    previous: "2026-09-11-initial"
    after: "14826b815dfc9dc3c3b9c48ee339ae9279d40d2791504d3c0ac8ada16978d480"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新增可选属性。旧日志没有 activeForm，读取方式不变；旧读取方会忽略该字段。

<a id="verification"></a>
## 验证

tool-todo 测试写入并回放带与不带 activeForm 的待办。

<a id="dev-note"></a>
## 开发备注

无。

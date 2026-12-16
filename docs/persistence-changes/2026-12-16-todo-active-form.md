---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-16-todo-active-form

English | [中文](2026-12-16-todo-active-form.zh.md)

## Summary

todo_write items may carry an optional activeForm, the present-tense label Claude Code sends with each todo; it is stored in the todo/write event.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Optional property added. Older logs have no activeForm and read as before; older readers ignore the field.

<a id="verification"></a>
## Verification

tool-todo tests write and replay todos with and without activeForm.

<a id="dev-note"></a>
## Dev Note

None.

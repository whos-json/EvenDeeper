---
description: "可选的运行时上下文，按 Aider 仓库地图的思路给出工作目录文件及其顶层声明的排序概览，供调整模型在仓库中定位速度的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-repo-map

[English](README.md) | 中文

## 概述

`dsh-repo-map` 在模型的第一次工具调用之前给出仓库的紧凑概览，使它少花早期步骤用 glob 与 read 摸清方向。概览列出工作目录中的文件，按其他文件导入或提到它们的次数排序，每个文件附带顶层声明，并截断到字符预算内。文件工具创建、修改或删除文件后，地图会重建。这一思路与按引用排序的方法来自 [Aider 的仓库地图](https://aider.chat/docs/repomap.html)；本包用正则表达式代替 tree-sitter，用引用计数代替图排序，因此不增加依赖。`dsh-base` 以 `enabled: false` 挂载它；[`research/uat/repomap.patch.yml`](../../../research/uat/repomap.patch.yml) 将其打开。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在包含 `@deepseek-ai/dsh-working-directory` 与 `@deepseek-ai/dsh-system-prompt` 的组合中挂载此插件。`enabled` 为 true 之前它不注册任何内容。

```yaml
- id: repo-map
  name: '@deepseek-ai/dsh-repo-map'
  config:
    enabled: true
    maxChars: 4000
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `false` | 注册 `repo-map:outline` 运行时上下文条目；为 false 时插件不添加任何内容 |
| `maxChars` | `4000` | 地图文本的字符预算，包含标题与结尾行；至少为 200 |
| `maxFiles` | `2000` | 发现、读取并排序的最多文件数；优先保留较浅的路径 |
| `maxSymbols` | `12` | 每个文件列出的最多声明数；其余计为 `+N more` |
| `refreshOnChange` | `true` | 文件工具修改目录中的文件后，在下一次请求前重建地图 |
| `gitTimeoutMs` | `3000` | `git ls-files` 可运行的毫秒数，超时后改用目录遍历 |

该条目是可选运行时上下文，因此 `dsh-system-prompt` 上的 `includeRuntimeContext: false` 会移除它。选定了执行主机的 Session 不会得到地图，因为地图读取的是本机文件。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

### 设计思路

插件在 `ENVIRONMENT` 上下文顺序之后一位注册可选条目 `repo-map:outline`，并注册一个 `system-prompt/assemble` 监听器。每次为 Agent 组装之前，如果没有缓存地图或缓存已过期，监听器会构建 Session 工作目录的地图，然后把当前文本写入条目。地图按目录缓存，因此同一目录中的 Session 与子智能体共享一张地图。

构建地图分四步。

1. **文件。** `git ls-files --cached --others --exclude-standard` 列出已跟踪且未被忽略的文件；git 失败时，目录遍历遵循根目录的 `.gitignore`。依赖、缓存与构建目录（`node_modules`、`dist`、`build`、`target`、`__pycache__` 等）、锁文件以及二进制或压缩过的文件会被丢弃，并保留最浅的 `maxFiles` 个路径。
2. **声明。** 读取不超过 512 KiB 的文件。用正则表达式提取从第 0 列开始的声明：JavaScript 与 TypeScript 的函数、类、常量、类型、接口与枚举，模块有导出时只取导出的声明；Python 的 `def`、`class` 与大写常量，不含以 `_` 开头的名称；Go、Rust、Java、C 等语言的 `func`、`fn`、`class`、`struct`、`trait`、`type` 等关键字。
3. **排序。** 文件的引用数是导入它（相对 JavaScript 与 TypeScript 路径、Python 模块）或提到它某个有区分度声明的其他文件的数量。有区分度的声明指大小写混合、含 `_` 或数字、或长度至少 8 个字符，且最多由两个文件声明的名称。文件先按引用数、再按大小降序排列，最后按路径排列。
4. **预算。** 按排序依次加入整行，直到超出 `maxChars`，结尾行统计未列出的文件数。

开启 `refreshOnChange` 时，`fs/observed` 监听器在文件工具报告以下情况时把缓存地图标记为过期：此前见过的文件出现新版本、此前见过的文件被删除，或出现地图尚未发现的路径。重复读取报告相同版本，不影响地图。构建失败或被中止时，下一次组装会重试；构建失败会记录警告，请求不带地图发出。

### 源码地图

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：配置、上下文条目、组装与观察监听器 |
| [`src/map.ts`](src/map.ts) | 文件发现、声明提取、导入解析、排序与预算截断 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Aider 仓库地图](https://aider.chat/docs/repomap.html) — 本包遵循的设计。
- [`dsh-working-directory-context`](../working-directory-context/README.zh.md) — 地图旁边的工作目录与环境条目。
- [`dsh-system-prompt`](../../core/system-prompt/README.zh.md) — 运行时上下文条目与快照。
- [上下文分组地图](../README.zh.md) — 同组的请求上下文包。

-----

<a id="model-experience"></a>
## 模型体验

### 仓库地图

#### 模型看到的内容

设置 `enabled: true` 时，环境条目之后有一个可选运行时上下文条目。`<N>` 是跳过后发现的文件数。每行是相对仓库的路径；有其他文件引用时附带 ` [<refs> refs]`，然后是其声明：函数为 `name()`，类、结构体与 trait 为 `class Name`，其余为裸名称。只有预算截掉文件时才出现结尾行。没有可列文件的目录不会得到条目。

##### 地图条目

```markdown
Repository map: files of the working directory ranked by how often other files reference them, with their top-level declarations (<N> files). Read a file before editing it.
src/inventory.py [1 refs]: LOW_STOCK, class Inventory, total_value()
src/pricing.py [1 refs]: PRICES, price_for()
tests/test_inventory.py: test_total()
README.md
(+<M> more files)
```

#### Token 影响

第一次运行时上下文快照中最多 `maxChars` 个字符，默认约 1000 个 token。文本发生变化的重建会追加一个新快照，并重复所有运行时上下文条目；只改函数体的编辑不会改变文本，除非改变了文件的大小排名。

#### KV Cache 影响

地图不进入系统提示词，因此每个仓库的缓存前缀都相同。地图变化时会在保留的历史之后追加一个快照，之前的缓存条目仍然有效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **不观察 shell 编辑** — shell 命令创建或修改的文件不会把地图标记为过期；下一次文件工具修改会。
- **首次写入未读过的文件** — 对 Session 从未读过的已列文件进行编辑时，没有更早的版本可比较，因此不会把地图标记为过期。
- **正则声明** — 多行签名、单独一行的装饰器以及重新导出（`export { a } from`）不会被提取。
- **只看根目录 `.gitignore`** — 回退遍历忽略嵌套的 `.gitignore` 文件与取反模式。
- **大小并列会重排** — 引用数相同的文件按大小排序，因此变大的文件可能移动位置并改变文本。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>

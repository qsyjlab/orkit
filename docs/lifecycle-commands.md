# orkit · 生命周期命令（v1）

> 状态：**0.3.0-beta.1 实现口径（2026-12-25；2026-12-28 增补 §3.11.5 产物模板与钩子、仅打包并入 release/packages）**——已按 `packages/orkit/src/cli.ts`、`commands/*.ts`、`tasks.ts`、`dev-runtime.ts`、`instance-ops.ts`、`snapshot-release.ts`、`pack-release.ts`、`prompt.ts`、`deploy/nginx.ts` 校对；`pnpm test` **105/105**（2026-12-28；P0-7 时点 54/54）。**未发布 npm**（P0-0 暂缓）、未合并 `main`、未部署。`a1e29b8` 增量：`release` 交互式版本选择/清空确认、snapshot `--bump`、`--pack-only` 仅打包（见 §3.11 新增小节）。
> 日期：2026-12-25（2026-12-28 增补；替代 2026-11-20 的 Phase 0 草案）
> 前置：字段与校验见 [workspace-config-schema.md](workspace-config-schema.md)；模式语义见 [modes.md](modes.md)；权威操作手册见 [user-guide.md](user-guide.md)。
> 本文定义：命令面、参数、状态流转、锁与日志、输出格式、退出码、manifest v1 与发布元数据。**已实现命令**：`plan`、`install`、`build`、`dev`、`start`、`stop`、`restart`、`status`、`micro plan`、`nginx`、`release`、`doctor`；`init`、`repo status/sync`、`deploy`、`rollback`、`config explain`、`cache gc`、`release gc`、`logs`、`new` 未实现（调用会报未知命令，退出 2）。

---

## 1. 全局约定

### 1.1 调用与定位

```bash
orkit <command> [options]
```

- 从当前目录（或 `-C/--cwd` 指定目录）向上查找 `orkit.config.*`，以配置文件所在目录为工作区根。
- 全局参数（`GLOBAL_SPECS`，所有命令可解析）：`-C/--cwd <dir>`、`--json`、`--profile <name>`、`--no-color`、`-v/--verbose`、`-q/--quiet`、`-y/--yes`、`-h/--help`；`orkit help` 等价帮助。
- 解析规则：支持 `--opt=value` 与 `--opt value`；带值选项的值不能以 `-` 开头；`--project` 可重复或逗号分隔（合并为列表）；`-v/-q/-h/-y` 为短开关；`--` 之后全部作为位置参数。未知参数、未知命令、`bool` 选项带 `=value`、缺值等报 `UsageError`（退出 2）；参数解析失败时 stderr 打印错误 + 总帮助。`--help` 总是打印总帮助并退出 0（没有子命令单独帮助）；无参数打印帮助退出 0。
- 不支持的全局参数：`--version`、`--config`、`--mode` 用于不支持的命令时均按未知参数报错（除非该命令的 `COMMAND_SPECS` 声明）。

**全局/通用参数实际语义**

| 参数 | 适用 | 实际语义 |
| --- | --- | --- |
| `-C, --cwd <dir>` | 全部 | 起始目录（配置查找仍向上） |
| `--json` | 全部 | 人类日志走 stderr、stdout 只输出 JSON；`dev --json` 与 `nginx --stdout` 有特殊流式形态（见下） |
| `--no-color` | 全部 | 禁用 ANSI；未加时仅 stdout 为 TTY 才着色（`--json` 自动无色） |
| `-v, --verbose` | 全部 | `logger.detail` 细节（graph/manifest 哈希、install 跳过原因、发布归档明细等）；错误时打印非 ConfigError/UsageError 的 stack |
| `-q, --quiet` | 全部 | 抑制 info/success/warn 与子进程输出；错误仍输出；注意 `--json` 结果对象仍输出 |
| `-y, --yes` | 全局接收，**仅 `release` 的 snapshot 分支消费** | 其他命令解析但不使用；非 TTY **不会**自动开启，snapshot 非空 `outDir` 未传 `--yes` 一律 `UsageError`（退出 2） |
| `--profile <name>` | 全部 | 默认 `dev`；当前仅注入为 `ORKIT_PROFILE`，不做 profile 分层合并，也不影响 mode |
| `--project <id...>` | `plan`/`install`/`build`/`dev`/`start`/`stop`/`restart`/`status`/`release` | 选择/过滤工程，见各命令；`stop` 与 `status` 的解析规则特殊 |
| `--mode <name>` | `plan`/`install`/`build`/`status`/`release`/`doctor` | 默认 `prod`；kebab-case，非法报 `UsageError`（退出 2）；详见 [modes.md](modes.md) |
| `-h, --help` | 全部 | 打印总帮助并退出 0 |

**已解析但未生效/仅告警的参数**

| 参数 | 命令 | 实际处理 |
| --- | --- | --- |
| `--affected` | `plan`、`release` | 直接 `UsageError`（"Phase 0 尚未实现"），退出 2；`build` 等未声明该参数 → 未知参数错误 |
| `--since <ref>` | `plan`、`release` | `plan` 即使不带 `--affected` 也报 `UsageError`；`release` 的 CLI 接受但 dispatch **未传给命令**，静默忽略（不报错、无效果） |
| `--concurrency <n>` | `build` | 打一条 warning 后忽略；仍按拓扑顺序串行 |
| `--no-cache` | `build`、`release` | `build` 打 warning 后忽略（每次都全量执行）；`release` 的 CLI 接受但 dispatch 未传给命令，静默忽略 |
| `--continue` | `build` | 解析并传入 `continueOnError`，但 `buildCommand` 未使用（无告警、无额外效果）；`release` 不接受该参数（未知参数） |
| `--overwrite` | `release` | 解析并传入但 `releaseCommand` 未使用，无效果（snapshot 每次清空重建；project 非 dev versioned 仍拒绝覆盖） |
| `--force` | `release` | 仅 snapshot 消费（全量发布）；project 分支忽略 |
| `--fix` | `doctor` | 可选值：`--fix`/`--fix=L1` → L1；`--fix=L2` → `UsageError`；其他值按 L1 处理 |
| `--port-retries <n>` | `dev` | 0–20 整数（默认 3，0 关闭）；其他值 `UsageError`；`start`/`restart` 不接受该参数（未知参数） |
| `--skip-build` | `start`、`restart`、`release` | 生效；`dev` 不接受 |

### 1.2 输出与退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 成功；包含无副作用成功：安装戳未变而跳过、snapshot 无版本变化 noop、`start` 全部 `already-running`、`stop` 全部 `skipped`/`cleaned`/`not-running` 等 |
| `1` | 执行失败：任务失败、健康超时、发布 partial/failed、`start`/`stop`/`restart` 有失败条目、`doctor` 发现问题、锁被占用（`LOCKED`）等 |
| `2` | 用法错误或配置/校验错误（参数非法、清单校验失败、`UsageError`/`ConfigError`） |
| `130` | 用户中断/取消：`dev` 会话收到 SIGINT/SIGTERM 整组停止后返回 130；`release` 交互取消（顶层 7 / 矩阵 q / Ctrl+C / snapshot 清空确认 No）→ `RELEASE_CANCELLED`，不改任何文件 |

- 人类模式：`info/success` 写 stdout，`warn/error` 与子进程输出写 stderr；日志前缀 `[orkit]`；表格无颜色对齐。`--json` 时 `info/success` 也写 stderr，stdout 只有 JSON（`dev` 流式、`nginx --stdout` 例外）。
- 成功 JSON（`ok: true`）：`{ "ok": true, "command": "<命令名>", "data": { ... } }`。
- 失败 JSON（`ok: false`）：`{ "ok": false, "command": "<命令名>", "error": { "code": "...", "message": "...", "details": [...] } }`；命令正常返回 `CommandResult.error` 时原样输出（含 `details`）；异常路径（抛错）时 `details` 仅 `ConfigError` 的 `details` 会出现，`ExecutionError` 的 `details` 为 `undefined`（JSON 中省略）。
- `command` 字段取 CLI 顶层命令名（`micro plan` 为 `micro`；`doctor`/`nginx` 等各自名称）。
- 错误码：`USAGE`（UsageError）、`CONFIG_INVALID`（ConfigError，带 `details[]`）、`INTERNAL`（未预期异常）、以及各命令/执行层的稳定码（见 §5）；`ExecutionError` 的 `exitCode` 决定退出码（通常 1）。

### 1.2.1 时间戳与时间显示

- **持久化时间戳统一为本地时间可读格式** `YYYY-MM-DD HH:mm:ss`（运行环境本地时区，如 `2026-12-25 14:49:47`），覆盖 `startedAt`、`createdAt`、`updatedAt`、`releasedAt`（任务记录、实例/端口记录、锁、install 戳、manifest、release-info、release-state、pack manifest、`nginx` 生成头注释）；与 `releaseId` 的本地时间（`YYYYMMDD-HHmmss`）一致；`new Date('2026-12-25 14:49:47')` 可解析。
- **人类输出**：`status` 的 `LAST BUILD` 列为 `YYYY-MM-DD HH:mm:ss（相对时间） <status>`，如 `2026-12-25 15:26:32（刚刚） succeeded`、`2026-12-25 14:49:47（36 分钟前） succeeded`；表头首行注明 `时间均为本地时间（UTC+08:00）`（`timezoneLabel()`）。`--json` 中的 `startedAt` 即上述可读字符串。
- **旧数据兼容**：早期写入的 ISO（`2026-12-25T06:49:47.501Z`）或带偏移 ISO（`2026-12-25T14:49:47.501+08:00`）都能被解析并换算/显示为本地时间（`new Date()` 可识别）；无需迁移旧状态文件。
- 工具函数（`src/time.ts`）：`toLocalDateTimeString()`（持久化写入）、`formatLocalDateTime()`、`formatRelativeTime()`（刚刚/N 分钟前/N 小时前/N 天前）、`timezoneOffset()`、`timezoneLabel()`。
- 历史沿革：最初用 `Date.toISOString()`（UTC `Z`，比本地少 8 小时）→ 一度改为带偏移 ISO（准确但 `T`/毫秒/`+08:00` 不便阅读）→ 现统一为本地可读 `YYYY-MM-DD HH:mm:ss`。


### 1.3 非交互与安全

- **交互仅限真实 TTY**：当前只有 `release` 有交互——`a1e29b8` 起的 TTY 版本选择菜单（`↑/↓` + Enter/数字/q）、snapshot 非空 `outDir` 的 `[y/N]` 清空确认；`--json`、非 TTY、`CI`、`--no-prompt` 一律不提示，**没有「非 TTY 自动等价 `--yes`」**。自动化调用 snapshot 且 `outDir` 非空时必须显式 `--yes`/`-y`，否则退出 2 且不清空；自动化调用其它命令/用 `--bump`/`--pack-only` 时无交互。
- `snapshot` 真实发布会**清空整个 `outDir`**（`--yes` 确认的是整目录清空重建，不保留未声明文件、不备份；**唯一例外**：`release.packOutDir` 默认 `<outDir>/packages/` 及其下仅打包产物保留；详见 §3.11）。
- `dev`/`start` 会向工程目录执行配置的命令；`stop --force` 跳过 pid 身份校验，有误杀风险，仅在确认记录陈旧时使用。

---

## 2. 命令总览（0.3.0-beta.1）

| 命令 | 作用 | 状态 |
| --- | --- | --- |
| `plan` | 看工程图、节点命令、分层顺序、输入数、graphHash | ✅ 已实现 |
| `install` | 按适配器/任务安装依赖并记录安装戳 | ✅ 已实现 |
| `build` | 按 `dependsOn` 拓扑串行构建（无缓存） | ✅ 已实现 |
| `dev` | 前台开发会话：端口预分配/注入、健康门禁、重试、聚合日志、地址表、Ctrl+C 整组停止 | ✅ 已实现（R0） |
| `start` | 后台常驻启动（detached、健康后返回、写实例/租约） | ✅ 已实现（P0-3） |
| `stop` | 停止 `start` 启动的后台实例（身份校验、SIGTERM→6s→SIGKILL、可选 `tasks.stop`） | ✅ 已实现（P0-3） |
| `restart` | `stop` + `start`（只管理后台实例） | ✅ 已实现（P0-3） |
| `status` | 版本/最近构建/实例来源/发布版本总览 | ✅ 已实现 |
| `micro plan` | 原生微前端只读诊断（PLANNED/LIVE/ENTRY） | ✅ 已实现（R0） |
| `nginx` | 按配置生成 nginx server 配置（默认写 `deploy/nginx.conf`） | ✅ 已实现（P0-5；只生成，不同步/reload） |
| `release` | 构建并归档：`project` 逐工程版本化 / `snapshot` 整仓快照 | ✅ 已实现（P0-4；双策略） |
| `doctor` | 体检；`--fix[=L1]` 清理陈旧租约/实例/锁/tmp | ✅ 已实现（L1；含 snapshot current 校验修复） |
| `init` | 生成清单、`.gitignore`、状态目录 | ❌ 未实现（配置缺失只提示 `orkit init`） |
| `repo status` / `repo sync` | 多仓状态/受管仓同步 | ❌ 未实现（`managed` 仅跳过目录存在检查） |
| `deploy` / `rollback` | 按归档部署/回滚 | ❌ 未实现（`orkit nginx` 只生成配置） |
| `config explain`、`cache gc`、`release gc`、`logs`、`new` | 环境解释/缓存清理/归档清理/日志/脚手架 | ❌ 未实现 |
| `--affected`、`--since`、任务缓存 | Phase 1 | ❌ 未实现（`plan`/`release --affected` 报错；`build` 每次全量） |
| npm 发布（P0-0） | 打包/发布 | ⏸ 暂缓（未发 npm；通过源码或 `file:` 依赖使用） |

---

## 3. 命令详情

### 3.1 `init`（未实现）

尚未实现。运行 `orkit init` → `UsageError: 未知命令: init`（退出 2）。请手动创建 `orkit.config.ts`、`versions.json`（project 策略可选）和 `.gitignore`（建议忽略 `.orkit/`、`release/`、`release-dev/` 等）；找不到配置时 orkit 的错误提示会提到 `orkit init`，仅作提示。

### 3.2 `repo status` / `repo sync`（未实现）

尚未实现（`orkit repo ...` 报未知命令，退出 2）。当前无 clone/fetch/checkout、无分支/漂移/`ahead/behind` 汇总、无 `state/repos.json`、无 `repo-<id>.lock`。`repos.<id>.managed: true` 只跳过仓库目录存在性检查；`url`/`ref` 只保存不生效。

### 3.3 `install`

```bash
orkit install [--project <id...>] [--mode <name>] [--force]
```

- 选择：`--project` 未给时为全部工程；否则 `selectProjects`（短名需全工作区唯一，未知/歧义报 `ConfigError`，退出 2）。
- 按仓库分组：**同仓串行、跨仓并行**（`Promise.all` 各仓组）；`install` **没有进程锁**。
- 对每个工程解析 `resolveCommand(project, 'install', mode)`：
  - 无命令（如 `maven-module`、无 `tasks.install` 的 `script`/`node-lib` 部分场景）→ 条目 `{ status: 'skipped', reason: '适配器无 install 任务' }`，不写状态；
  - 有命令 → 计算安装戳 `sha256(stableStringify({ command, lockfiles: [{ path, sha256 | null }], toolchain: { node: process.version } }))`；锁文件相对工程根，不存在记 `sha256: null`；工具链只含 Node 版本。
- 安装戳文件：`.orkit/state/install/<repoId>__<projectId>.json`，字段 `{ schemaVersion: 1, stamp, command, lockfiles, toolchain, updatedAt, result: 'succeeded'|'failed' }`。上次记录存在、`stamp` 相同且 `result === 'succeeded'`、未 `--force` → 条目 `{ status: 'skipped', reason: '安装戳未变' }`（`-v` 打印细节）。
- 否则执行 `runTask(project, 'install', mode, { logger, quiet, profile })`：`runTask` 执行路径，任务级 `cwd`/`env`/`timeoutMs` 生效；日志 `.orkit/logs/install/<repoId>__<projectId>__install.log`；任务记录写 `.orkit/state/tasks/<repoId>__<projectId>__install.json`。执行后写安装戳文件（成功/失败都写 `result`）；失败条目 `{ status: 'failed', reason: '退出码 N' }`，抛错（如 `ENV_MISSING`）记 `reason: message`。单个失败不中止其他工程。
- `--mode`：影响命令解析（以及 `ORKIT_MODE`），因此不同模式命令不同 → 安装戳不同 → 重装；命令相同则跨模式复用。`--force` 忽略戳强制重装。
- 输出：人类模式逐条 `projectId: installed|skipped|failed（reason）` + `install 完成: X 安装 / Y 跳过 / Z 失败`；`--json`：`data = { entries: [{ projectId, status, reason?, durationMs? }], counts: { installed, skipped, failed } }`；有失败 `ok: false`、`error.code = INSTALL_FAILED`、`error.details = 失败条目`；退出 0（无失败）/1（有失败）/2（配置/用法）。

### 3.4 `plan`

```bash
orkit plan [--project <id...>] [--tasks build[,test,...]] [--mode <name>] [--json]
```

- `--affected` → `UsageError`；`--since` → `UsageError`（不论是否带 `--affected`）。
- 载入配置并打印旧字段告警；`--project` 选择工程（未给为全部）；`mode` 默认 `prod`；`--tasks` 逗号/重复列表，默认 `['build']`。
- 用 `buildLayers(workspace, selected)` 按 `dependsOn` 做依赖闭包 + Kahn 分层：层内按全限定 id 排序；成环报 `ConfigError GRAPH_CYCLE`（退出 2）。依赖闭包会带出被依赖工程（即使未显式 `--project`）。
- 节点表：按分层顺序为闭包内工程生成 `nodeId = <qualifiedId>:<task>`；`command = resolveCommand(project, task, mode)`（无则 JSON `null`，人类显示 `(无)`）；`dependsOn` 恒为 `dependsOn` 映射成的 `${dependencyId}:build`；`inputs` 为该工程 `inputs` 在工程目录匹配到的去重文件数（排除 `node_modules`/`.git`）；`cache` 恒 `'unknown'`。
- `--project` 未选中的工程不进入 `excluded`；`excluded` 只列出既不在依赖闭包中、也未显式选中的工程，`reason: '未选中'`。`layers` 字段始终是 `${qualifiedId}:build`（即使 `--tasks` 传了其他任务）。
- 输出：人类模式打印工作区概况、配置/profile/mode、节点表（`NODE / COMMAND / DEPENDS / INPUTS / CACHE`）、`执行顺序:` 分层列表、未选中列表；`-v` 追加 `graph=... manifest=...` 哈希。`--json`：`data = { workspace: { root, configPath, repoCount, projectCount, profile }, mode, tasks, nodes: [{ nodeId, command, dependsOn, inputs, cache }], layers, excluded, graphHash, manifestHash }`。
- 无副作用（不写状态、不构建、不分配端口）；`--dry-run` 不是 `plan` 的参数（未知参数报错）。退出 0（成功）/2（用法或配置错误）。

### 3.5 `build`

```bash
orkit build [--project <id...>] [--mode <name>] [--concurrency <n>] [--no-cache] [--continue] [--json]
```

- 载入配置/告警；`--project` 选择（未给为全部）；`buildLayers` 做 `dependsOn` 闭包与分层，层内按全限定 id 排序，**严格串行执行**（`for...of order`），无缓存、无并发；成环 `GRAPH_CYCLE`（退出 2）。
- `--mode` 默认 `prod`，影响任务命令解析与 `ORKIT_MODE`。
- 每个工程执行 `runTask(project, 'build', mode, { logger, quiet, profile })`：任务级 `cwd`/`env`/`timeoutMs` 生效；日志 `.orkit/logs/build/<repoId>__<projectId>__build.log`；任务记录 `.orkit/state/tasks/<repoId>__<projectId>__build.json`（`status: succeeded|failed`、`exitCode`、`startedAt`、`durationMs`、`command`、`logFile` 绝对路径）。
- 跳过规则：仅当工程的 `dependsOn` 中存在**已失败工程**时记 `skipped`（`reason: '依赖失败: a,b'`）；被跳过的工程不加入 `failedIds`，因此不会继续级联跳过它的下游（除非下游也直接依赖某个失败工程）。其余无关分支继续执行。
- 参数处理：`--no-cache` 打 warning 后忽略；`--concurrency` 在 CLI 打 warning 后忽略；`--continue` 被接受但无效果（行为始终是失败后继续无关分支）。
- 输出：人类模式逐任务子进程输出（前缀 `repo/project`，写 stderr）+ 末尾 `build 完成: X 成功 / Y 失败 / Z 跳过`；`--json`：`data = { succeeded: [qualifiedId...], failed: [{ projectId, message }], skipped: [{ projectId, reason }], counts: { succeeded, failed, skipped } }`；有失败 `ok:false`、`error.code = 'BUILD_FAILED'`、`details = failed`；退出 0/1/2。

### 3.6 `dev` — 前台开发会话

```bash
orkit dev [--project <id...>] [--open] [--no-health] [--keep-going] [--port-retries <n>] [--json]
```

`dev` 固定使用 `dev` 模式（不接受 `--mode`），只管理前台会话；实例记录 `source: 'dev'`。

**选工程与运行图**

1. 载入配置/告警，`ensureStateLayout` 建 `.orkit/` 基本目录。
2. 未指定 `--project` 时选全部声明 `runtime` 的工程；显式指定未声明 `runtime` 的工程 → `ConfigError RUNTIME_MISSING`（退出 2）；一个 runtime 工程都没有 → `UsageError`（退出 2）。
3. 选中 `role=micro` 的工程时自动带上其入口工程（`resolveEntryProject`：`entryProject` 或唯一 `master`），追加到集合。
4. `dependencyClosure(..., 'runtimeDependsOn')` 展开运行依赖闭包；闭包中出现未声明 `runtime` 的依赖 → `ConfigError RUNTIME_MISSING`（退出 2）。
5. `runtimeLayers` 做 Kahn 分层：**同层并行启动，等本层所有工程健康通过后再启动下一层**。若存在环：环上所有节点都声明了 `runtime.cyclePolicy` → 把剩余节点作为最后一层并行放行；否则 `ConfigError RUNTIME_CYCLE`（退出 2）。

**会话锁**：`.orkit/locks/dev.lock`（同一工作区同一时刻只允许一个 dev 会话）。锁被存活进程持有 → `ExecutionError LOCKED`（退出 1）；持有者已退出会自动接管。`dev` 不获取 `instances.lock`。

**端口预分配**（`allocatePorts`，spawn 之前一次性为 `order` 全部工程分配）

- 按角色优先级（`master` → `micro` → 普通服务）再按全限定 id 排序处理声明了 `runtime.port` 的工程；未声明端口的工程不分配、不注入 `PORT`，也不出现在 `ORKIT_SERVICES`。
- 顺序：① `fixed` 先校验并保留（被占用/被他人保留 → `ExecutionError PORT_CONFLICT`，不重试、不顺延；初期分配失败直接抛出，退出 1）；② `preferred` 第一轮：首选空闲且未被保留则直接分配；③ `range`：区间内第一个空闲且未被保留，耗尽 `PORT_EXHAUSTED`；④ `preferred` 第二轮：第一轮未拿到的从首选向上扫描至 `min(preferred+100, 65535)`，找不到 `PORT_EXHAUSTED`。探测要求可绑定（默认、`127.0.0.1`、`::1` 多栈；`EADDRINUSE`/`EACCES` 视为占用）。
- 生成 `ORKIT_SERVICES` JSON（仅含分配到端口的工程）：`{ [qualifiedId]: { port, role: 'master'|'micro'|'service', entryPrefix?, entryPath?, entryUrl? } }`；`entryUrl` 规则：master/普通服务 = `http://127.0.0.1:<自身端口><basePath>`；micro = `http://127.0.0.1:<入口工程端口><entryPath>`（入口工程未分配端口时省略该字段）。

**启动与环境注入**

- 命令解析：`resolveCommand(dev)` ?? `resolveCommand(start)`（见 schema 文档 §5.3：先 `tasks.dev`/kind 默认 dev，再回退 `tasks.start`/kind 默认 start）；都没有 → 该次启动失败 `TASK_MISSING`（退出 1）。
- spawn：`shell: true`、`detached: true`（子进程自成进程组，pgid=pid）、`cwd: project.absRoot`，stdio stdin ignore、stdout/stderr pipe；**不读取任务级 `cwd`/`env`/`timeoutMs`**。
- 注入环境：`buildTaskEnv(project, 'dev', context.profile, extra)` = `process.env` + 工程 `env.defaults`（`null` 删除）→ 检查 `env.required`（缺失抛 `ENV_MISSING`，任务失败退出 1）→ 设置 `ORKIT_MODE=dev`、`ORKIT_PROFILE`（`--profile`，默认 `dev`）、`ORKIT_PROJECT`；再叠加 extra：`PORT`/`ORKIT_PORT`（分到端口时）、`ORKIT_SERVICES`、`ORKIT_BASE_PATH`（配置 `basePath` 时）。调用方 extra 优先级最高。
- 日志：`.orkit/logs/dev/<repoId>__<projectId>.log`（`flags: 'w'`，每次启动截断）；子进程 stdout/stderr 同时写入日志文件与终端（`logger.child` 带 `[qualifiedId] ` 前缀，走 stderr；`-q` 抑制终端输出，日志文件仍写）。
- 记录：spawn 后立即写 `.orkit/state/instances.json` 与 `ports.json`，`health: 'starting'`；健康通过后更新为 `'running'`（含 `ps` 采样的 `pgid`/`psLstart`/`psCommand`）；实例含 `source: 'dev'`、`mode: 'dev'`、`logFile`（相对工作区根）、`startedAt`、`command`、`pid`、`port`。
- 健康检查（`waitForProjectHealth`）：按 `runtime.health` 轮询 `http`（默认 2xx/3xx，可 `expectStatus`）/`tcp`/`exec`；未声明 `health` 或 `--no-health` 时只等端口可连（无端口直接通过）；间隔/总超时取 `healthPolicy`（默认 500ms/30000ms）；健康期间进程退出 → `DEV_EXITED`，超时 → `HEALTH_TIMEOUT`（均退出 1）。

**启动期端口冲突重试**

- 仅当失败的工程不是 `fixed`、且判定为端口冲突、且已重试次数 `< maxRetries`（`--port-retries`，默认 3；0 关闭；上限 20）时触发。冲突判定（`detectPortConflict`）：`lsof` 查到分配端口被本进程组之外的进程监听，**或**子进程输出尾部匹配 `EADDRINUSE` / `address already in use` / `port N is already in use` / `BindException`。
- 重试动作：停止所有**非 `fixed`** 句柄（SIGINT→6s→SIGKILL，删除其实例/租约记录）；保留已存在的 `fixed` 句柄不重启；以保留的 `fixed` 端口重新分配其余工程（`allocatePorts(order, { reserved })`），重建 `ORKIT_SERVICES`，继续启动尚未在跑的工程（同层重新并行）。
- 仍失败/非冲突/fixed 冲突 → 整组 `shutdown(1)` 并返回 `{ ok:false, exitCode:1, error: { code: failure.code ?? 'DEV_FAILED', message } }`；注意重试耗尽时 `failure.code` 来自健康检查结果，通常是 `HEALTH_TIMEOUT` 或 `DEV_EXITED`（**不是** `PORT_CONFLICT`；`PORT_CONFLICT` 用于分配期 `fixed` 端口被占；SOURCE 为准，与 user-guide 的一句表述有差异，见交付说明）。启动期 `ENV_MISSING`/`TASK_MISSING` 等也会终止整组并退出 1。

**就绪后的地址表与运行期事件**

- 全部层健康后写地址表：`PROJECT / ROLE / PORT / HEALTH / ENTRY / PID / LOG`；`ROLE = runtime.role ?? 'service'`；`ENTRY` 规则：`role=micro` → `http://127.0.0.1:<入口工程端口><entryPath>`（入口工程缺失/无端口时为空并 warn `ENTRY_PROJECT_MISSING` / `ENTRY_PORT_UNAVAILABLE`），master/普通服务 → `http://127.0.0.1:<自身端口><basePath>`；没有端口的工程为 `null`/`-`。JSON 的 `addresses[]` 字段：`projectId, role, port, health:'running', basePath, entryUrl, entryProject, url`（`url` 为兼容字段 = `entryUrl ?? '-'`）、`pid, logFile`。
- `--open`：优先打开 `role=master` 且有 `entryUrl` 的地址，否则第一个有 `entryUrl` 的地址；macOS 用 `open`，其他用 `xdg-open`（detached 启动，不等结果）。
- 就绪后某个子进程退出：warn `进程退出（code=… signal=…）`，删除该工程实例/租约与句柄；默认（无 `--keep-going`）整组 `shutdown(1)`，退出 1；`--keep-going` 时若仍有其他句柄存活则继续会话，直到全部退出（最后退出时同样 `shutdown(1)`）或用户 Ctrl+C（130）。
- **Ctrl+C（SIGINT）或 SIGTERM**：`shutdown(130)` → 对全部句柄进程组发 `SIGINT` → 最多等 6s → 未退出者发 `SIGKILL` → 关闭日志流、删除本次会话实例与端口租约、持久化 → 释放 `dev.lock` → 退出码 **130**。`finally` 中始终移除信号监听并释放锁。
- `--json`：全部层就绪后向 stdout 输出一次 `{ ok: true, command: 'dev', data: { workspace: '<root>', addresses: [...] } }`（`streamed: true`，主流程不再输出第二个 JSON）；随后继续常驻，日志继续走 stderr。之后因退出码 1/130 结束时**不会**再输出 JSON；启动阶段失败（未写出地址 JSON）则由主流程输出常规错误 JSON 或抛错 JSON。人类模式日志写 stdout，子进程聚合输出与告警写 stderr。
- 退出码：0 不会出现（`dev` 常驻直到被停止/失败）；Ctrl+C/信号 130；启动失败、健康超时、进程退出、锁冲突等 1；用法/配置 2。
- 主要错误码：`RUNTIME_MISSING`、`RUNTIME_CYCLE`（ConfigError，2）；`USAGE`（2）；`PORT_CONFLICT`、`PORT_EXHAUSTED`、`HEALTH_TIMEOUT`、`DEV_EXITED`、`ENV_MISSING`、`TASK_MISSING`、`LOCKED`（1）。

### 3.7 `start` — 后台常驻启动

```bash
orkit start [--project <id...>] [--skip-build] [--force] [--json]
```

- 固定 `dev` 模式与 `source: 'start'`。选工程同 `dev`：未给 `--project` 为全部 runtime 工程；显式指定非 runtime 工程或 runtime 依赖闭包中含非 runtime 工程 → `ConfigError RUNTIME_MISSING`（退出 2）；无 runtime 工程 → `UsageError`（退出 2）；选中微应用自动带上入口工程。
- 展开 `runtimeDependsOn` 闭包后，`order = dependencyClosure(...)` 的顺序（**不是** `dev` 的 Kahn 分层；不检查运行图环）：请求集合在前、被依赖工程按发现顺序追加。随后在 `instances.lock` 内**按该顺序逐个启动并等待每个健康**（不并行、不做拓扑重排；被依赖工程是否先启动取决于它在闭包中的位置；SOURCE 为准，与 user-guide「与 dev 一致」的表述有差异，见交付说明）。
- 锁：`.orkit/locks/instances.lock`（与 `stop`/`restart` 共用；被存活进程持有 → `LOCKED` 退出 1）。`dev` 不使用该锁。
- **已有实例处理**（按 `order` 逐工程）：
  - 无记录，或记录 pid 为 null → 进入待启动；
  - 记录 pid 已不存在 → 静默清理该工程实例记录与端口租约（不输出 `cleaned`），进入待启动；
  - 存活且 `source === 'dev'`：未 `--force` → 条目 `already-running`（`reason: '正在前台 dev 会话中运行'`）；`--force` → 条目 `failed`（`reason: '该工程正在前台 dev 会话中运行，请先到该终端按 Ctrl+C 停止'`），**不抢占 dev**；
  - 存活且为后台实例：未 `--force` → 条目 `already-running`；`--force` → 调 `stopInstance({ force: false })`（仍做身份校验、执行 `tasks.stop`，SIGTERM→6s→SIGKILL）；`refused`/`failed` → 条目 `failed`（`reason: '无法停止已有实例：…'`）并跳过启动；成功 → 删除记录/租约，进入待启动。
- **启动前构建**：若 `toStart` 工程显式声明了 `tasks.start`（`project.tasks.start !== undefined`）、未 `--skip-build`、且 `resolveCommand(build,'dev')` 非空 → 先 `runTask(project,'build','dev', { logger, quiet, profile })`（`mode=dev`，日志/任务记录同 build）；构建非成功或抛错 → 条目 `failed`（`reason` 为失败原因），不进入启动；无 `tasks.start` 仅有 `tasks.dev` 的工程不额外构建。
- **端口**：对 `ready` 工程统一 `allocatePorts`（规则同 `dev`：fixed 被占即失败、preferred 两阶段、range 取空闲；不做绑定期重试，无 `--port-retries`）。分配抛错（`PORT_CONFLICT`/`PORT_EXHAUSTED`）时，`ready` 中每个工程都记 `failed`（`reason` 为错误消息），不启动任何进程，最终错误码 `START_FAILED`、退出 1。`ORKIT_SERVICES` 只包含 `ready` 中分配到端口的工程。
- **逐个启动**：对 `ready` 每个工程：
  1. 命令 = `resolveCommand(start,'dev')` ?? `resolveCommand(dev,'dev')`（见 schema §5.3；maven 默认 start 会先命中）；都无 → 条目 `failed`（`reason: '没有 start / dev 命令'`）。
  2. 环境 = `buildTaskEnv(project,'dev',context.profile, { PORT, ORKIT_PORT, ORKIT_SERVICES, ORKIT_BASE_PATH? })`；cwd 固定工程根，不读任务级 `cwd`/`env`/`timeoutMs`。
  3. `spawn(command, { cwd: absRoot, shell: true, detached: true, stdio: ['ignore', logFd, logFd], env })`，日志 `.orkit/logs/start/<repoId>__<projectId>.log`（每次 `'w'` 截断；不输出到终端），`unref()`。
  4. 写实例/租约 `health: 'starting'`；`waitForProjectHealth` 轮询（`isAlive` 按 pid 存活）；健康通过后更新 `running`、采样 `pgid`/`psLstart`/`psCommand`，条目 `started`（含 pid、port、log 相对路径）。
  5. 失败（健康超时/进程提前退出等）：对该进程组 SIGTERM → 等 6s → SIGKILL → 等 2s，删除实例与租约记录，条目 `failed`（pid/port/reason）；继续启动下一个工程（不中止其余）。
- 完成后条目按 `order` 排序；人类模式打印 `PROJECT / STATUS / PID / PORT / LOG / REASON` 表（失败行显示 reason，其余显示 log），全部成功时再打印 `start 完成: X 启动 / Y 已在运行（后台实例用 orkit stop 停止）`；有失败时 `ok:false`、`error.code = 'START_FAILED'`、`details = 失败条目`、退出 1；全部 `started`/`already-running` 退出 0；配置/用法错误 2。
- `--json`：`data = { entries: [{ projectId, status: 'started'|'already-running'|'failed', pid?, port?, log?, reason? }], counts: { started, alreadyRunning, failed } }`。
- 备注：`--force` 只对已存活且 `source=start` 的记录做「先停后起」；`stopInstance` 的 `force` 固定为 `false`，所以身份不一致的后台实例不会被 `--force` 强杀（会报 failed），需先 `stop --force`。

### 3.8 `stop` — 停止后台实例

```bash
orkit stop [--project <id...>] [--force] [--json]
```

- 只处理 `instances.json` 中 `source: 'start'` 的后台实例；`--project` 未给时目标为 `Object.keys(instances.instances)`（全部记录）；给了则按「全限定 id 精确 → 唯一短名 → 原样作为 key」映射（配置中已不存在的 id 原样尝试）。目标无记录 → 条目 `not-running`（`reason: '没有运行实例记录'`）。
- `source === 'dev'` 的记录 → 条目 `skipped`（`reason: '属于前台 dev 会话，请到该终端按 Ctrl+C 停止'`），**不发信号、不执行 `tasks.stop`**，`--force` 也不会去停 `dev` 会话。
- 其余记录调用 `stopInstance`（持 `instances.lock`）：
  1. 身份校验：`sampleProcess(pid)` + `evaluateInstance(record, info, force)`。pid 不存在或为 null → `cleaned`（`reason: '进程已不存在，已清理陈旧记录'`）；`--force` 跳过 lstart/command 比对；否则 `psLstart` 或 `psCommand` 与记录一致才继续，不一致 → `refused`（`reason` 指明启动时间/命令行不一致，pid 可能被复用）。
  2. 优雅停：工程声明了 `tasks?.stop` 且未 `--force` → `resolveCommand(stop,'dev')`，非空则 `runTask(project,'stop','dev', { logger, quiet, profile })`（任务级 `cwd`/`env`/`timeoutMs` 生效；日志 `.orkit/logs/stop/<repoId>__<projectId>__stop.log`，任务记录同路径规则）。执行异常只 warn 并回退信号；等待进程退出最多 6s，退出则 `stopped`（`reason: 'tasks.stop 已停止进程'`）；仍存活则 warn 并继续走信号。
  3. 信号：向进程组（`info.pgid ?? record.pgid`，失败回退单 pid）发 SIGTERM → 等 6s → 退出则 `stopped`；否则 SIGKILL → 等 2s → 仍存活 `failed`（`reason: 'SIGKILL 后进程仍存活'`）；否则 `killed`（`reason: 'SIGTERM 超时后已 SIGKILL'`）。
- 清理：状态为 `stopped`/`killed`/`cleaned` 时删除实例记录与端口租约并持久化；`refused`/`failed` 保留记录。`not-running`/`skipped` 不改状态。
- `--force`：跳过身份校验（仍确认 pid 存活）且不执行 `tasks.stop`，直接发信号；**不用于停 dev 会话实例**。
- 输出：人类模式逐条 `projectId: status（pid N） — reason` + 表格 `PROJECT / STATUS / PID / REASON`（有目标时）+ 成功时 `stop 完成: X 停止 / Y 清理[/ Z 跳过（dev 会话）]`；`counts = { stopped: stopped+killed, killed, cleaned, skipped, refused, failed }`（`not-running` 不计入 counts）；有 `refused`/`failed` → `ok:false`、`error.code = 'STOP_FAILED'`、`details = 失败条目`、退出 1；否则 0；配置/用法 2。
- `--json`：`data = { entries: [{ projectId, status: 'stopped'|'killed'|'cleaned'|'skipped'|'not-running'|'refused'|'failed', pid?, reason? }], counts }`。重复 `stop`（无记录）：`entries: []`、counts 全 0、退出 0，human 只打印 `stop 完成: 0 停止 / 0 清理`。

### 3.9 `restart` — 重启后台实例

```bash
orkit restart [--project <id...>] [--skip-build] [--force] [--json]
```

- 依次调用 `stopCommand({ projects, force })` 与 `startCommand({ projects, skipBuild, force: false })`（两次分别获取/释放 `instances.lock`，非原子持锁）。
- 停止阶段：只停后台实例（同 `stop`：跳过 `dev` 会话、身份校验、`--force` 透传到 stop）。`stopResult.exitCode !== 0`（有 `refused`/`failed`）→ **中止、不启动**，返回 `ok:false`、退出码取 stop、`error` 为 stop 错误（或 `RESTART_FAILED` 兜底）；CLI 失败 JSON 只输出 `error`（不含 `data`，尽管结果对象带 `data.stop`）。
- 启动阶段：等价 `orkit start --project ... [--skip-build]`，`force` 固定 `false`。旧后台实例已在停止阶段停掉；仍存活的 `dev` 会话实例在启动阶段报 `already-running`（未选中则不动）；`start` 阶段有 failed → `ok:false`、`error = START_FAILED`、退出 1。`--force` **只作用于停止阶段**（跳过身份校验、不执行 `tasks.stop`），不用于抢占 `dev` 或强制 `start` 停下后台实例。
- `--json` 成功：`{ ok: true, command: 'restart', data: { stop: <stop data>, start: <start data> } }`；失败：`ok:false`、`error`（`STOP_FAILED`/`START_FAILED`），退出 1；配置/用法 2。

### 3.10 `status` — 工程总览

```bash
orkit status [--project <id...>] [--mode <name>] [--json]
```

- 载入配置/告警；`mode` 默认 `prod`；读 `state/instances.json`、`state/ports.json`、`state/tasks` 与 `resolveReleaseRoot(workspace, mode)/manifest.json`。
- `--project` 是**过滤**：按 `qualifiedId` 或短 id 精确匹配，未匹配/歧义不报错、不提示（未给为全部工程，保持声明顺序）。与其他命令的 `selectProjects` 不同。
- 每行：`projectId`、`kind`、`version`（`release.version` > `versions.json` > Node `package.json`，缺失 `-`）、`lastBuild`（`state/tasks/<repo>__<project>__build.json` 的 `status/startedAt/durationMs/logFile`，无则 `null`）、`instance`（优先实例记录：`{ port, health, pid, source: source ?? 'dev' }`；否则端口租约：`{ port, health, pid, source: 'lease' }`；都无 `null`）、`release`（当前 mode manifest 中该 `qualifiedId` 的 `version`，否则读 `<releaseRoot>/<projectId>/current` 软链目标，否则 `-`）、`deploy` 恒 `'-'`。
- 人类模式：表头 `工作区 …；mode=…[；最近发布 <releaseId> (<status>)]`，表 `PROJECT / KIND / VERSION / LAST BUILD / INSTANCE / RELEASE / DEPLOY`；`LAST BUILD` 为 `YYYY-MM-DD HH:mm:ss <status>`；`INSTANCE` 为 `:<port> <health> (<source>)`。
- `--json`：`data = { workspace: { root, configPath }, mode, release: { releaseId, mode, status, createdAt } | null, projects: rows }`。
- **mode/strategy 注意**：`status` 的归档根由 `resolveReleaseRoot(mode)` 决定（`dev`→`devOutDir`，`prod`→`outDir`，自定义→`modeDirs`/`<outDir>-<mode>`），**不感知 `release.strategy`**。因此 snapshot 工作区只有 `--mode=prod`（或解析到同一 `outDir` 的配置）能读到共享 `outDir` 的 manifest；`--mode=dev` 查的是 `release-dev/`（snapshot 不写该目录，`RELEASE` 显示 `-`），自定义模式同理查各自目录。`project` 策略下 `--mode=dev` 可读 `release-dev/` 归档。
- 退出码：0（正常，即使无任何记录/归档）；2（配置/用法）。

### 3.11 `release` — 构建与归档（双策略）

```bash
orkit release [--mode=<name>] [--strategy=<project|snapshot>] [--project <id...>]
               [--bump <patch|minor|major>] [--pack-only] [--pack-dir <dir>] [--no-prompt]
               [--force] [--yes|-y] [--dry-run] [--skip-build] [--allow-dirty]
               [--fail-fast] [--json]
```

**参数与实际处理**

| 参数 | 语义 |
| --- | --- |
| `--mode <name>` | 默认 `prod`；`project` 策略决定归档根/严格度/状态文件；`snapshot` 策略只影响 `from` 解析、版本目录（`dev` 特殊）、`manifest.mode`、`release-info.mode` 与发布集（`dev` 全量）、状态文件；归档根始终 `outDir` |
| `--strategy <project\|snapshot>` | 覆盖配置 `release.strategy`（配置默认 `project`）；非法值 `UsageError`（退出 2）；`--pack-only` 也按该策略决定产物来源/构建 cwd |
| `--project <id...>` | 显式发布集；先 `selectProjects`，若包含 `release.enabled: false` 的工程 → `ConfigError RELEASE_DISABLED`；snapshot 下指定工程即全部按选中目标发布（不再版本 diff） |
| `--affected` | 直接 `UsageError`；`--since` 被接受但未使用（静默忽略） |
| `--bump <patch\|minor\|major>` | **`project` 与 `snapshot` 均生效**（`a1e29b8`）；非法值 `UsageError`；project 改写 `versions.json`/Node `package.json.version`，snapshot 改写根 `package.json.releases[module]`（均不自动 commit）；`--pack-only` 与 `--bump` 互斥；细节见 schema 文档 §6.3 |
| `--skip-build` | 跳过构建直接归档已有产物；缺产物仍失败 |
| `--allow-dirty` | 非 `dev` 模式允许脏仓发布，manifest 的 `repos.<id>.dirty` 记录真实脏状态；`dev` 无需此项也不检查 |
| `--fail-fast` | 遇首个构建/归档失败即停止处理后续工程（脏仓、`VERSION_EXISTS`、`DEPENDENCY_FAILED` 的跳过不触发 break）；默认按工程继续并汇总 |
| `--force` | 仅 snapshot：全量发布全部启用工程；project 分支忽略；对 `--pack-only` 无意义 |
| `--yes`, `-y` | 仅 snapshot 真实发布：确认清空整个 `outDir`（保留 `packOutDir`）；其他场景忽略；`--pack-only` 时用于确认清空**非空自定义 `--pack-dir`**（默认唯一目录无需）；`--yes` **不跳过** TTY 版本选择菜单 |
| `--dry-run` | 只打印计划（project 含 bump 预览；snapshot 含每模块构建命令与 artifacts 目标；`--pack-only` 含打包目录/构建/产物目标），不构建、不清空、不写状态/版本文件、不加锁；snapshot 不需要 `--yes`；`--bump --dry-run` 仅预览（snapshot 的 `bumps`、targets 的 `previousVersion/version/bumped`） |
| `--overwrite` / `--no-cache` | CLI 接受但无效果（`--overwrite` 传入未用；`--no-cache` 未传入）；snapshot 下也不适用 |
| `--json` | 见各策略输出；失败时只输出 `error`（含 `details`），不输出 `data`；`--json` 永不交互 |
| `--pack-only` | **仅打包**（`a1e29b8`）：不读/校验/要求版本、不写版本文件、不写 release-state/history/release-info、不改任何 `current`、不碰正式发布产物、不做脏仓检查；flat 产物 → `<release.packOutDir>/<releaseId>/`（默认 `release/packages/<releaseId>/`，与正式发布共用 `release/` 根，正式发布清空时保留）或 `--pack-dir`；写 `packOnly:true` 的 `manifest.json`（无 versions/layout/current）；见 §3.11.3 |
| `--pack-dir <dir>` | `--pack-only` 的输出目录（相对工作区根或绝对路径；默认 `<release.packOutDir>/<releaseId>/`，`packOutDir` 默认 `<outDir>/packages` 即 `release/packages`）；拒绝工作区根/outDir/devOutDir；自定义目录非空需 `--yes` |
| `--no-prompt` | 禁用 TTY 交互（版本选择与 snapshot 清空确认）；`--json`/非 TTY/`CI` 同样禁用。不传时 `--bump`/`--pack-only` 显式传参也会跳过版本菜单 |

**共用前置**：`--affected` 检查 → 载入配置/旧字段告警 → 策略选择 → project 策略分支 / snapshot 策略分支。`normalizeMode` 在 CLI 完成（默认 `prod`）。`--strategy` 校验在载入配置之后。

#### 3.11.1 `project` 策略（逐工程版本化，默认）

**发布集与布局**

1. `participants` = `--project` 选中的工程（未给为全部）中 `release.enabled !== false` 的工程；未给 `--project` 时自动排除未启用工程；显式给出未启用工程报 `RELEASE_DISABLED`；`participants` 为空报 `ConfigError`（"没有参与发布的工程"）。`--bump` 校验/计划、版本解析、归档键检查均针对 `participants`（**不是** `--project` 全部）。
2. 归档键为工程短 id（`project.id`）；同一发布集中短 id 重复（多仓同名）→ `ConfigError ARCHIVE_KEY_DUPLICATE`（退出 2）。
3. 布局 = 各 participant 的 `release.layout ?? release.layout`；混合 `flat`/`versioned` → `ConfigError`；`layout` 取该唯一值。`releaseRoot = resolveReleaseRoot(workspace, mode)`（dev→`devOutDir`；prod→`outDir`；自定义→`modeDirs[mode] ?? <outDir>-<mode>`）。
4. 版本：`--bump` 时先 `planVersionBumps`（`--dry-run` 仅计划）；每个工程版本 = bump 后版本 ?? `resolveVersion`；缺失报 `ConfigError VERSION_MISSING`（退出 2）。`--bump` 非 dry-run 在脏仓检查后、构建前应用（被脏仓拦下的工程跳过 bump）。
5. 仓库状态：对参与工程所属的每个唯一仓库执行 `git rev-parse HEAD`、`--abbrev-ref HEAD`、`status --porcelain`；非 git 目录得 `{ commit: null, branch: null, dirty: false }`。`repoStates` 供 dirty 检查与 manifest。

**构建与归档流程（真实运行）**

1. 生成 `releaseId`（本地时间 `YYYYMMDD-HHmmss-<4 hex>`）与 `createdAt`；构建顺序 = `buildLayers(participants)` 的闭包分层扁平化后过滤为 participants（成环 `GRAPH_CYCLE`，退出 2）。
2. 创建 `.orkit` 布局与 `releaseRoot`；获取 `.orkit/locks/release.lock`（被占用 `LOCKED`，退出 1）。
3. 脏仓检查：`mode !== 'dev'` 且未 `--allow-dirty` → 对每个 participant 查其仓库 `dirty`；脏 → `failures.push({ id, code: 'DIRTY_REPO', message: '仓库 <repo> 存在未提交变更；使用 --allow-dirty 允许发布' })`、加入 `failedIds`/`dirtyBlocked`，warn 并跳过该工程。`dev` 模式不检查。
4. 应用 bumps（仅未 dirtyBlocked 的 plan）；warn 被跳过的 bump。
5. 按顺序逐工程（`dirtyBlocked` 跳过）：
   - `dependsOn` 中存在已失败工程 → `DEPENDENCY_FAILED`（加入 `failedIds`，继续下一个）。
   - `versioned` 且 `mode !== 'dev'` 且 `<releaseRoot>/<project.id>/<version>` 已存在 → `VERSION_EXISTS`（不覆盖，加入 `failedIds`，继续；`--overwrite` 无效）。`dev` 模式跳过该检查（后续重建）；`flat` 不检查。
   - 未 `--skip-build` → `runTask(project,'build',mode,{ logger, quiet, profile })`（任务级 `cwd`/`env`/`timeoutMs` 生效；日志 `logs/build/<repo>__<project>__build.log`，任务记录 `state/tasks/...__build.json`）；非成功或抛错（含无 build 命令）→ `BUILD_FAILED`，加入 `failedIds`；`--fail-fast` 则 break，否则继续。
   - 归档：清空暂存目录 `.orkit/tmp/release-<releaseId>/<repoId>__<projectId>`；`stageOutputs(project.absRoot, project.outputs, mode, staging)` 解析并拷贝产物（`{mode}` 替换、glob 展开、`exclude` 过滤、目录递归、`node_modules`/`.git` 始终排除、内部去重与路径冲突检查）；为空时抛错。写 `SHA256SUMS`（`<sha256>  <相对路径>`，按路径排序，末尾换行；不含 `SHA256SUMS` 自身）。确保 `<releaseRoot>/<project.id>` 存在；`targetDir = versioned ? <appRoot>/<version> : <appRoot>`；**先 `rmSync(targetDir)` 再 rename(staging → targetDir)**（dev 覆盖同名版本、flat 覆盖整个工程目录，prod versioned 此前已拦截存在版本）。`versioned` 更新 `<appRoot>/current` 相对软链指向 `<version>`（先删已有 current 符号链接/文件/目录）。产物错误（message 含「产物」：缺失/为空/路径非法/冲突/越界等）记 `OUTPUT_MISSING`，其他归档异常记 `ARCHIVE_FAILED`；加入 `failedIds`；`--fail-fast` break，否则继续。
   - 成功：`succeeded.push({ id: qualifiedId, version, dir: project.root, current: versioned ? '<project.id>/current' : undefined, artifacts: [{ path, size, sha256 }] })`；`publishedVersions[qualifiedId] = version`；human info 归档完成。
6. **产物钩子（`afterRelease`，若配置）**：在全部工程归档完成、manifest 写入前调用（`succeeded.length > 0` 且非 dry-run）；上下文 `{ kind:'release', dir: releaseRoot, strategy:'project', layout, releaseId, mode, status: 钩子前状态, manifestPath, projects, artifacts }`；返回后逐个成功工程重扫归档目录（`<project>/<version>` 或 flat `<project>/`），**重写 `SHA256SUMS`**并更新 `succeeded[].artifacts` 的 `path/size/sha256`；钩子抛错/拒绝 → `failures.push({ id:'release.hooks.afterRelease', code:'HOOK_FAILED', message })`，继续写 manifest（最终可能 `partial`）。
7. `status = failures.length === 0 ? 'success' : succeeded.length > 0 ? 'partial' : 'failed'`。
8. 写 `manifest.json`（原子替换）；`mode !== 'dev'` 时另写 `history/<releaseId>.json`（同 manifest 内容）并把 `release-state-<mode>.json` 写为 `{ schemaVersion: 1, updatedAt, versions: { ...previous?.versions, ...publishedVersions }, releaseId }`（读 previous 时 `prod` 兼容兜底旧 `release-state.json`）。**即使 status 为 partial/failed 也会写 manifest；非 dev 也会写 history 并更新 state 的 releaseId（versions 仅并入成功工程）**。`dev` 不写 history 与 state。
8. `finally`：递归删除 `.orkit/tmp/release-<releaseId>`；释放 `release.lock`。

**输出与退出码**

- 人类模式：`release 完成: X 成功 / Y 失败（status）` + `manifest: <path>`；bump 日志 `bump <id>: <from> -> <to>（package.json[ + versions.json]）[ [dry-run] ]`；归档完成逐条；warn 脏仓等。任务子进程输出走 stderr（带前缀）。
- 真实运行 `data = { releaseId, mode, layout, status, releaseRoot, manifestPath, projects: succeeded, failures, bumps: appliedBumps, dryRun: false }`；无失败 `ok:true` 退出 0；有失败 `ok:false`、`error.code = 'RELEASE_FAILED'`、`details = failures`、退出 1（含 partial；CLI 的 `--json` 此时只输出 error，不含 data）。配置/用法错误 2。
- `--dry-run`：`data = { dryRun: true, mode, layout, releaseRoot, manifestHash, projects: [{ id, version, dir, build, outputs: [path...], target }], bumps: bumpPlans }`；human 打印模式/归档根与每工程 `id version -> target；build=...`（`--skip-build` 时 build 显示 `(skip-build)`），bump 行带 `[dry-run]`；不检查 dirty、不检查版本目录存在、不获取锁、不写文件。
- `failures[].code`：`DIRTY_REPO`、`VERSION_EXISTS`、`DEPENDENCY_FAILED`、`BUILD_FAILED`、`OUTPUT_MISSING`、`ARCHIVE_FAILED`、`HOOK_FAILED`（`id: 'release.hooks.afterRelease'`）。顶层错误码：`RELEASE_FAILED`、`RELEASE_DISABLED`、`ARCHIVE_KEY_DUPLICATE`、`VERSION_MISSING`、`VERSION_PINNED`、`GRAPH_CYCLE`、`LOCKED`、`USAGE`、`CONFIG_INVALID`。

#### 3.11.2 `snapshot` 策略（整仓快照，P0-4）

> ⚠️ **`outDir` 每次真实发布清空重建（仅打包目录除外），只能放生成物**：未在配置中声明的手工文件会被删除且**不备份**。**唯一例外**：`release.packOutDir`（默认 `<outDir>/packages`，即 `release/packages/`）及其下仅打包产物保留；其他手工产物请移出 `outDir` 或声明为模块 artifact；发布/迁移前先整目录备份。

**校验与发布集**

1. `releaseRoot` = `<workspace>/<release.outDir>`（固定；忽略 `devOutDir`/`modeDirs`）；`layout = release.layout ?? 'versioned'`（只取工作区级，忽略工程级 `release.layout`）。
2. `selected/participants` 同 project（`--project` 选中的启用工程；显式未启用 → `RELEASE_DISABLED`；空 → `ConfigError`）。
3. 读根 `package.json.releases`：根 `package.json` 不存在 → `ConfigError VERSION_MISSING`；解析失败/不是对象 → `VERSION_SOURCE`；`releases` 缺失或非对象 → `VERSION_MISSING`（均在发布前、即使最终 noop 也会校验；退出 2）。
4. 对**所有 participants**（不只是本次 diff 目标）校验：模块键 `release.module ?? project.id` 重复 → `SNAPSHOT_MODULE_DUPLICATE`；根 `releases[module]` 缺失或非 semver → `VERSION_MISSING`；`release.artifacts` 为空 → `SNAPSHOT_ARTIFACTS_MISSING`（ConfigError 退出 2；配置本身为 snapshot 时这些项已尽量在加载期报出，但根 releases 版本缺失始终在运行期检查）。
5. `ordered = buildLayers(participants)` 扁平化后过滤为 participants（成环 `GRAPH_CYCLE`）。
6. 发布集 `targets`：`--project` 给出 → `ordered`；否则 `mode === 'dev'` → `ordered`（全量，不读版本 diff）；否则 `--force` → `ordered`；否则版本 diff：`previous = readReleaseState(workspace, mode)?.versions ?? {}`，保留 `previous[qualifiedId] !== 根 releases[module]` 的工程（从未发布必发；`prod` 读取兼容旧 `release-state.json`）。
7. `targets.length === 0` → **noop**：不触碰 `outDir`、不加锁、无需 `--yes`；human 打印 `snapshot: 无模块需要发布（根 releases 版本较上次发布无变化）；可用 --force 全量发布`；返回 `ok:true, exitCode:0, data = { dryRun, strategy:'snapshot', mode, layout, releaseRoot, status:'noop', targets:[], projects:[], failures:[] }`。
8. **版本升级（`--bump` / 逐模块矩阵，`a1e29b8`）**：在发布集判定之前计算——统一 `--bump` 对全部 participants 的 `releases[module]` 做 semver 数值段递增；逐模块矩阵（交互）只对设了级别的模块计算（可不同级别）。`effectiveReleases[module] = to`；`bumps = [{projectId, module, from, to}]`。**发布集**：`--project`/`dev`/`--force` → `ordered`（全量）；否则 `targets = ordered.filter(p => bumpedIds.has(p.qualifiedId) || previous[p.qualifiedId] !== moduleVersion(p))`——**统一 `--bump` 时全部参与模块均被升版 → 等于全量**，逐模块时只升被选模块（其余按版本 diff）。`--dry-run` 只预览并输出 `bumps`、targets 的 `previousVersion/version/bumped`；非 dry-run 在脏仓检查之后、清空构建之前改写根 `package.json`（`releases` 仅更新本次可写模块；保持其它字段；不自动 commit）；脏仓被 `DIRTY_REPO` 拦截的工程不写 bump；`--mode=dev` 也允许 bump（产物目录仍 `dev`）；`release-info.modules`/manifest/current/state 用 bump 后版本。

**dry-run**（在 `--yes` 检查之前）

- `data = { dryRun: true, strategy:'snapshot', mode, layout, releaseRoot, status:'planned', targets: [{ projectId, module, version, versionDir: (layout==='versioned' ? (mode==='dev' ? 'dev' : version) : null), build: skipBuild ? '(skip-build)' : (resolveCommand(build, mode) ?? '(未配置)'), artifacts: [{ from: 解析后的 from, to: 渲染后的 to（模板；{releaseId} 为预览值）, target: path.join(releaseRoot, to, versionDir ?? '') }] }] }`；human 打印计划（每模块 `projectId（module=… version → versionDir|flat）`、构建命令、归档 `from -> 相对工作区路径`；`outDir` 不存在时提示）。不构建、不清空、不加锁、不写状态、不检查 dirty、不需要 `--yes`。若 `targets` 为空则先走 noop 分支（`dryRun` 字段保留入参值）。

**清空确认**

- 非 dry-run、targets 非空、`releaseRoot` 存在且存在可清空内容（`packOutDir` 之外）、未传 `--yes/-y`：**真实 TTY**（且非 `--json`/`CI`/`--no-prompt`，并在版本菜单之后）→ `askConfirm` 提示 `snapshot 发布将清空并重建 <outDir>（其中未声明的手工文件也会被删除且不备份；仅打包目录 packages/ 会保留）；确认继续？ [y/N]`，回车/N → 取消（退出 **130**、`RELEASE_CANCELLED`、不写 bump、不构建/不清空），y → 继续；**非交互** → `UsageError`（退出 2，提示每次都会清空重建、请加 `--yes` 或先用 `--dry-run`），此时不清空、不构建。首次（`outDir` 不存在、为空或只有仅打包目录）无需 `--yes`；`--dry-run` 与选 5 仅打包不询问。

**真实运行**

1. 读参与工程所属仓库状态（`uniqueRepos(participants)`）；`mode !== 'dev'` 且未 `--allow-dirty`：对 `targets` 中每个脏仓工程记 `DIRTY_REPO`、加入 `dirtyBlocked`/`failedIds`、warn。`dev` 不检查。
2. 确保 `releaseRoot` 父目录与 `.orkit` 存在；获取 `.orkit/locks/release.lock`（`LOCKED` → 退出 1）；生成 `createdAt`/`releaseId`。
3. **`fs.rmSync(releaseRoot, { recursive: true, force: true })` 后重建空目录**（整个 outDir 清空；即使随后全部失败也已清空）；`release-info.json`/`manifest.json` 路径在 `releaseRoot` 根。
4. 按 `targets` 顺序逐工程：脏仓跳过；`dependsOn` 命中 `failedIds` → `DEPENDENCY_FAILED`；未 `--skip-build`：`resolveCommand(build, mode)` 为空 → `BUILD_FAILED`（`没有可用的 build 命令（mode=…）`）；否则 `runTask(project,'build',mode,{ logger, quiet, profile, cwd: project.repoPath })`——**cwd 固定仓库根**（覆盖任务级 `cwd`；任务级 `env`/`timeoutMs` 仍生效），非成功/抛错 → `BUILD_FAILED`；`--fail-fast` 时 break，否则继续。注意 `dev` 模式下 `tasks.build` 仍按 `command[mode] ?? default` 解析，缺失 mode 键时回退 default，再回退适配器默认（通常无 → `BUILD_FAILED`）。
5. 归档：对每条 `release.artifacts` 规则：`fromSpec = resolveSnapshotFrom(rule.from, mode)`（字符串替换 `{mode}`；对象 `from[mode] ?? from.prod`）→ `resolveSnapshotSource(project.repoPath, fromSpec, exclude)`：
   - 不含 `*`：相对仓库根解析，文件或目录必须存在（否则 `产物不存在: …` → `OUTPUT_MISSING`）；目录源整体递归拷贝；
   - 含 `*`：只支持**基名通配**（取 `dirname` 下条目，按转义后的基名正则 `*`→`.*` 匹配），按 `exclude` 对**文件名**做子串过滤，字典序取最大者；无命中 → `OUTPUT_MISSING`。`exclude` 不作用于非通配的目录拷贝内容。
   - `copySnapshotArtifact(source, releaseRoot, rule.to, versionDir)`（`versionDir` 仅 `versioned` 时有值：`dev` 模式恒 `'dev'`，其余为根 `releases[module]`）：
     - `versioned`：`to` 以 `/` 结尾或无扩展名视为目录型 → 目录源落 `<outDir>/<to>/<versionDir>/...`，文件源落 `<outDir>/<to>/<versionDir>/<源 basename>`；`to` 含扩展名视为文件型 → 落 `<outDir>/<dirname(to)>/<versionDir>/<basename(to)>`。在 `<to>`（目录型）或 `<dirname(to)>`（文件型）下创建 `current -> <versionDir>` 相对软链（先删已有）。多个规则时 manifest 的 `current` 记录**第一条**产生软链的路径（相对 `outDir`）。
     - `flat`：无版本目录/`current`；目录源直接落 `<to>`；文件源 + 目录型 `to` 落 `<to>/<源 basename>`；文件源 + 文件型 `to` 落精确 `<to>`。
   - 收集拷贝出的文件（目录递归 `walkFiles` 或单文件）→ manifest artifacts `{ path: 相对 outDir 的 POSIX 路径, size, sha256 }`，按 `path` 排序。成功后 `succeeded.push({ id: qualifiedId, version: 根 releases 版本, dir: project.root, current: versioned ? 首个 current 相对路径 : undefined, artifacts })`；`publishedVersions[qualifiedId] = version`（**即使 `mode=dev`，`version` 也是根 releases 版本，不是 `'dev'`**）。
   - 归档异常：message 以 `产物` 开头 → `OUTPUT_MISSING`，否则 `ARCHIVE_FAILED`；加入 `failedIds`；`--fail-fast` break，否则继续。**snapshot 不生成 `SHA256SUMS`**（只记 manifest 的 size/sha256）。
6. `status` 同上（success/partial/failed）；写 `manifest.json`（`strategy: 'snapshot'`，其余字段同 project；`versions` 仅成功工程；`repos` 为全部 participants 所属仓库状态；`toolchain: { node: process.version }`）。
7. 写 `release-info.json`：`{ schemaVersion: 1, releasedAt: createdAt, mode, versioned: layout === 'versioned', modules: { <target 模块键>: <根 releases 版本> } }`；`modules` 键来自**本次发布集 targets**（含因脏仓/失败未成功的模块，值为根 releases 版本；key 是模块键不是工程 id）。
8. 非 `dev`：写 `history/<releaseId>.json`（同 manifest）并把 `release-state-<mode>.json` 更新为 `{ versions: { ...previous?.versions, ...publishedVersions }, releaseId, updatedAt, schemaVersion: 1 }`。`dev`：不写 history、不写 `release-state-dev.json`、不改 prod state；human 额外提示 `dev 产物已写入共享 outDir（版本目录 dev）；正式发布请再执行一次 prod 模式（--yes）刷新 current 与状态`。
9. `finally` 释放 `release.lock`。无 `.orkit/tmp` 使用。

**输出与退出码**

- human：`--bump` 时打印 `root package.json releases 已升级（<type>；不自动 commit）：<module> from → to…`；逐工程 info `...归档完成：N 个文件`；`snapshot release 完成: X 成功 / Y 失败（status）` + `manifest: …` + `release-info: …`（+ dev 提示）；交互取消时打印 `已取消发布：未修改任何文件`（退出 130）。
- 真实运行 `data = { releaseId, strategy: 'snapshot', mode, layout, status, releaseRoot, manifestPath, releaseInfoPath, projects: succeeded, failures, dryRun: false, bumps? }`（`bumps: [{projectId,module,from,to}]`，仅 `--bump` 时）；无失败 `ok:true` 退出 0；有失败 `ok:false`、`error.code = 'RELEASE_FAILED'`、`details = failures`、退出 1（partial 同样 `ok:false`，CLI `--json` 不输出 `data`）。
- 失败码：`DIRTY_REPO`、`DEPENDENCY_FAILED`、`BUILD_FAILED`、`OUTPUT_MISSING`、`ARCHIVE_FAILED`；顶层 `RELEASE_FAILED` 等。

#### 3.11.3 发布交互（TTY）与仅打包（`--pack-only`）（`a1e29b8`，2026-12-25）

**交互式版本选择（真实键盘选择器，两层）**：仅当 `stdin.isTTY && stdout.isTTY`、非 `--json`、`CI` 未设、未传 `--no-prompt`、未显式 `--bump`/`--pack-only` 时，`release`（两策略）在策略选择后、发布集判定前弹出（`src/prompt.ts`：`selectTerminalOption` + `selectVersionMatrix`，raw mode 键盘事件）。

**① 顶层菜单**（`planMenuOptions()`；默认高亮第 1 项 `逐模块选择…`）：

| 按键 | 行为 |
| --- | --- |
| `↑` / `↓`（或 `k` / `j`） | 在 7 个选项间循环移动 `❯` 反显高亮 |
| `Enter` | 确认当前高亮项并执行 |
| `1`–`7` | 数字快选并确认（等价高亮对应项后 Enter） |
| `q` / `Esc` / `Ctrl+C` | 取消：退出 **130**、`RELEASE_CANCELLED`、打印 `已取消发布：未修改任何文件`，不改任何文件 |

| 选项 | 行为 |
| --- | --- |
| `1) 逐模块选择…`（默认） | 进入 ② 逐模块版本矩阵：每个模块独立选 patch/minor/major/不升 |
| `2) 全部模块统一 patch` | 所有未固定参与模块统一 patch（等价 `--bump patch`）；`release.version` 固定者不变 |
| `3) 全部模块统一 minor` | 同上，minor |
| `4) 全部模块统一 major` | 同上，major |
| `5) 不升版本` | 按当前声明版本发布（原行为；snapshot 无变化 → noop） |
| `6) 仅打包` | 进入仅打包（见下），不弹清空确认 |
| `7) 取消发布` | 同 `q`/`Esc`：退出 130、`RELEASE_CANCELLED`、不改任何文件 |

**② 逐模块版本矩阵**（`selectVersionMatrix`；选 1 后）：

| 按键 | 行为 |
| --- | --- |
| `↑` / `↓`（或 `k` / `j`） | 在模块行间循环移动 `❯` 反显高亮 |
| `1` / `2` / `3` | 给**当前高亮模块**设 patch / minor / major（行内即时显示 `版本 → 新版本 [级别]`） |
| `0` | 当前高亮模块清回「不升」 |
| `p` | 仅打包（退出矩阵） |
| `Enter` | 确认全部模块的级别并进入发布流程 |
| `q` / `Esc` / `Ctrl+C` | 取消（退出 130、`RELEASE_CANCELLED`） |

- 每行格式：`❯ web（self/web）  1.0.0 → 1.0.0  [不升]`；设级别后如 `❯ admin（self/web-admin）  0.2.0 → 0.3.0  [minor]`。`release.version` 固定的工程不可设级别（显示「固定」）。
- 选中后打印 `已选择：<摘要>`（如 `已选择：admin（self/web-admin） → minor 0.4.0`）或 `已选择：仅打包`；取消打印 `已取消`；清掉选项块，上方预览保留。
- **发布集结果**：只有设了级别的模块被升版（snapshot 改写 `releases[module]`；project 改写 versions/package.json）。snapshot `targets = bumpedIds ∪ 版本 diff 命中项`（被升版模块必进；从未发布/版本不同者仍入选；`--force`/`--project`/`dev` 仍全量）；project 策略本次 `participants` 收窄为「被选升级的工程」。全部不升 = 原「不升版本」行为。
- 实现细节：`readline.emitKeypressEvents(stdin)` + `stdin.setRawMode(true)`，结束时恢复原 raw 状态、移除 listener、`stdin.pause()`。**非 select 的 IO（测试 fake / 无 select 回退）走文本问答**：`parseReleaseVersionChoice` 接受序号 1–6 或选项名（`patch`/`minor`/`major`/`current`/`none`/`keep`/`pack`/`pack-only`/`cancel`/`q`），空回车 = 4，非法重问（仅统一级别，无矩阵）。
- `--bump` 非交互仍为统一级别（全部参与模块）；`--pack-only` 直接走仅打包。二者与交互菜单互斥（给了就不弹版本菜单）。
- **snapshot 清空确认**：见上「清空确认」；TTY 下为 `[y/N]`（回车/N 取消 130，且不写 bump）；非交互仍需 `--yes`。
- `--no-prompt`：TTY 下也禁用上述交互；`--json`/非 TTY/`CI` 自动禁用。
- 取消时 JSON（`--json` 不会交互，此分支只在测试/显式调用适合）：`{ok:false,error:{code:'RELEASE_CANCELLED',message}}`，退出 130。

**仅打包（`--pack-only`；或交互顶层选 6 / 矩阵按 p）**：`runPackOnly`（`src/pack-release.ts`），两策略均可用：

- 不读/校验/要求任何版本；不写 `versions.json`/`package.json`/`releases`；不写 release-state/history/release-info；不改 `current`；不触碰正式发布产物（`web/`、`jar/`、`manifest.json` 等）；只写 `<packOutDir>/<releaseId>/`（默认 `release/packages/<releaseId>/`，与正式发布共用 `release/` 根）；不检查脏仓；不弹清空确认。
- 仍执行构建（`tasks.build[mode]`；snapshot 在仓库根 cwd；project 默认 cwd；`--skip-build` 可跳过；`--fail-fast`/`--project`/`--mode` 有效；未启用工程显式选中 → `RELEASE_DISABLED`）。
- 输出目录 `packDir`：默认 `<release.packOutDir>/<releaseId>/`，`release.packOutDir` 默认 `<outDir>/packages`（即 `release/packages`，相对工作区根；`releaseId` 同规则）；`--pack-dir` 可单次指定（优先于配置）；`packOutDir` 不能等于工作区根/`outDir`/`devOutDir`（加载期 `RELEASE_DEFAULTS`），`--pack-dir` 不能为工作区根/`outDir`/`devOutDir`；已存在且非空需 `--yes`（不交互确认）；默认唯一目录无冲突。**正式发布清空 `release/` 时保留 `packOutDir`**；`snapshot` 仅在 `packOutDir` 之外存在可清空内容时才要求确认。
- 产物 flat：project → `stageOutputs` 到 `<packDir>/<project.id>/…`（不写 `SHA256SUMS` 文件）；snapshot → 按 `release.artifacts` 拷贝到 `<packDir>/<to>`（`to` 先渲染模板；`{version}` 在仅打包时报 `ConfigError ARTIFACT_TEMPLATE`；缺 artifacts → `SNAPSHOT_ARTIFACTS_MISSING`）。无版本目录、无 current。
- `<packDir>/manifest.json`：`{schemaVersion:1, packOnly:true, releaseId, strategy, mode, createdAt, status, configHash, repos, projects:[{id, dir, artifacts:[{path,size,sha256}]}], failures, toolchain}`（无 versions/layout/current）。
- **产物钩子（`afterPack`，若配置）**：在全部产物落盘后、pack manifest 写入前调用（`succeeded.length > 0` 且非 dry-run）；返回后重扫各成功工程产物根并更新 `projects[].artifacts`（`path/size/sha256`）；抛错 → `failures.push({ id:'release.hooks.afterPack', code:'HOOK_FAILED', message })`，manifest 仍写出，退出 1。
- 失败语义同 release（`BUILD_FAILED`/`OUTPUT_MISSING`/`ARCHIVE_FAILED`/`DEPENDENCY_FAILED`/`HOOK_FAILED`），partial/failed 也写 manifest、退出 1、`RELEASE_FAILED`（`--json` 失败只输出 error）。
- `--dry-run --pack-only`：打印计划，不建目录、不构建；`data = {dryRun:true,packOnly:true,strategy,mode,releaseId,packDir,status:'planned',targets:[{projectId,build,artifacts:[{from,to,target}]}]}`。
- 成功 `data = {releaseId, packOnly:true, strategy, mode, status, packDir, manifestPath, projects, failures, dryRun:false}`。
- `--pack-only` 与 `--bump` 互斥（`UsageError`）；`--force` 无意义。
- 人类输出：`仅打包完成: N 成功 / M 失败（status）`、`打包目录: <abs>`、`manifest: <abs>`、`仅打包：未改版本文件、未更新 current 软链、未写发布状态（release-state/history）`。
- 默认仅打包目录位于 `release/` 内，随 `release/` 一起被忽略；若自定义 `release.packOutDir`/`--pack-dir` 到别处，请自行忽略。

#### 3.11.4 manifest v1、`release-info.json`、`SHA256SUMS`、history 与 state

**`manifest.json`（`project` 与 `snapshot` 同构；`history/<releaseId>.json` 内容相同）**

```json
{
  "schemaVersion": 1,
  "releaseId": "20261224-175959-2201",
  "mode": "prod",
  "strategy": "project",
  "layout": "versioned",
  "createdAt": "2026-12-24 17:59:59",
  "status": "success",
  "configHash": "sha256:<configText 的 sha256 hex>",
  "versions": { "self/web": "0.1.0", "self/admin": "0.1.0", "self/server": "0.1.0" },
  "repos": {
    "self": { "commit": "482eaa0…", "branch": "main", "dirty": true }
  },
  "projects": [
    {
      "id": "self/web",
      "version": "0.1.0",
      "dir": "blog-web",
      "current": "web/current",
      "artifacts": [
        { "path": "web/0.1.0/index.html", "size": 1234, "sha256": "…" }
      ]
    }
  ],
  "failures": [],
  "toolchain": { "node": "v22.x.x" }
}
```

字段约束：

- `releaseId`：本地时间 `YYYYMMDD-HHmmss-<4 位 hex>`；`createdAt` 为**本地可读时间**（`YYYY-MM-DD HH:mm:ss`，如 `2026-12-25 14:49:47`；与 `releaseId` 的本地时间一致）；`mode` 为实际模式；`layout` 为 `project` 的发布集布局或 snapshot 的工作区 `release.layout`；`strategy` 显式写 `'project'` 或 `'snapshot'`（旧 manifest 缺省视为 `project`）。
- `status`：`success`（无 failures）/`partial`（有成功也有失败）/`failed`（全部失败）。
- `configHash`：`sha256:<hex>`，输入为配置文件原文（不含 `versions.json`）；`toolchain` 当前只有 `{ node: process.version }`（`"v22.x"` 形式）。
- `versions`：仅成功发布的工程，键为全限定 `repoId/projectId` → 版本（snapshot 下为根 releases 版本，dev 模式亦然）。
- `repos`：参与工程所属的唯一仓库 → `{ commit: string|null, branch: string|null, dirty: boolean }`；非 git 目录为 null/null/false；`dirty` 反映实际状态（即使 `--allow-dirty` 通过也如实记录）。
- `projects[]`：仅成功工程；`id` 全限定；`version` 为发布版本（snapshot dev 仍为根 releases 版本）；`dir` 为 `project.root`（相对仓库根）；`current`：`project` versioned 策略为 `<project.id>/current`（相对发布根），snapshot 为第一条产生软链的 `current` 相对 outDir 路径，`flat` 省略；`artifacts[]`：`path` **相对发布根**（`project` versioned 含 `<project.id>/<version>/`；`project` flat 为 `<project.id>/<rel>`；snapshot 为 `<to>/<versionDir>/…` 或 flat 的 `<to>` 下实际文件相对 outDir 路径），`size` 字节，`sha256` 小写 hex；不包含 `SHA256SUMS` 本身；snapshot 不含 `cacheKey` 字段。
- `failures[]`：`{ id: 全限定 id, code, message }`；code 见各策略。
- 无 `bump` 记录、无 `cacheKey`、无 `deploy` 字段。

**`release-info.json`（仅 snapshot，`outDir` 根）**

```json
{
  "schemaVersion": 1,
  "releasedAt": "2026-12-24 17:59:59",
  "mode": "prod",
  "versioned": true,
  "modules": { "web": "1.0.0", "admin": "0.2.1", "sdk": "1.0.0" }
}
```

`modules` 仅含本次 targets（发布集）的模块键；失败/脏仓未成功的模块也会出现且值仍为根 releases 版本；`dev` 模式 `mode: 'dev'`、`versioned` 按布局、`modules` 仍记根 releases 版本。`project` 策略不生成 `release-info.json`。

**`SHA256SUMS`**：仅 `project` 策略，在每个版本目录（versioned）或工程归档目录（flat）内；每行 `<sha256>  <相对该目录的产物路径>`（两空格），按路径排序，末尾换行；不含 `SHA256SUMS` 自身；`snapshot` 不生成（校验信息在 manifest 的 `artifacts[].sha256`）。

**`history/`**：`<releaseRoot>/history/<releaseId>.json`，内容为同一份 manifest；非 `dev` 的真实发布（`project` 与 `snapshot`）都写，`dev` 不写。**`state/release-state-<mode>.json`**：非 `dev` 写，`{ schemaVersion: 1, updatedAt, versions, releaseId }`；`project` 为 previous + 成功版本，`snapshot` 为 previous + 成功版本；`releaseId` 每次真实发布更新（含失败/partial）。`readReleaseState` 对 `prod` 在新文件不存在时回退读旧 `release-state.json`；其他模式不兜底。

#### 3.11.5 产物模板与产物钩子（自定义产物操作）

**路径模板（`release.artifacts[].to`，snapshot）**

- 支持占位符：`{project}`（`project.id`）、`{repo}`（`project.repoId`）、`{module}`（`release.module ?? project.id`）、`{mode}`、`{strategy}`、`{releaseId}`、`{version}`。
- `{version}` 可用性：仅 **flat 正式发布**；`versioned` 布局会自动追加 `<version>/`，`to` 模板使用 `{version}` 在加载期报 `ARTIFACT_TEMPLATE`；`--pack-only` 不解析版本，使用 `{version}` 在仅打包开始时 `ConfigError ARTIFACT_TEMPLATE`。未知占位符、非法花括号、绝对路径、`..` 越界同为 `ARTIFACT_TEMPLATE`。
- 渲染发生在 dry-run 目标展示与落盘拷贝之前；dry-run 的 `{releaseId}` 为预览 id。渲染后 `to` 仍按原规则判定目录/文件型（末段含 `.` 视为文件型；要落目录需末尾 `/`）。
- 实现：`src/artifact-template.ts`；配置校验在 `normalizeRelease`（占位符/路径）与 `validateSnapshotConfig`（versioned + `{version}`）。

**函数钩子（`release.hooks.afterPack` / `afterRelease`）**

- 配置：`release.hooks = { afterPack?: (ctx) => void | Promise<void>, afterRelease?: (ctx) => void | Promise<void> }`；只允许这两个键，非对象/未知键/非函数 → 加载期 `RELEASE_HOOKS`。
- 调用点：`afterPack` 仅在仅打包流程（`runPackOnly`）产物落盘后、pack manifest 写入前；`afterRelease` 在正式发布产物落盘后、manifest（及 release-info/history/状态）写入前——project 策略与 snapshot 策略都调用。
- 触发条件：仅当本次有成功产物（`succeeded.length > 0`）；`--dry-run` 不调用。若钩子抛错，记失败项 `id: 'release.hooks.afterRelease'` 或 `'release.hooks.afterPack'`、`code: 'HOOK_FAILED'`；仍继续写 manifest（status 可能 `partial`/`failed`），命令退出 1。
- 上下文（`ReleaseHookContext`）：`kind`（`pack`/`release`）、`workspaceRoot`、`dir`（产物根：packDir 或 releaseRoot/devOutDir/modeDir）、`releaseId`、`mode`、`strategy`、`layout`（仅打包恒 `flat`）、`status`（钩子前状态）、`manifestPath`、`releaseInfoPath?`（仅 snapshot 正式发布）、`projects`（成功工程摘要）、`artifacts`（钩子前扁平清单，含 `projectId/path/absolutePath/size/sha256`）、`log(message)`（走 orkit logger）。
- 重扫：钩子返回后，orkit 重扫各成功工程的产物根（snapshot：每条 artifact 的落点根，由 `copySnapshotArtifact` 结果得出；project：`<releaseRoot>/<project>/<version>` 或 flat `<releaseRoot>/<project>`；pack-only project：`<packDir>/<project>`），重新计算 manifest 的 `path/size/sha256`；project 正式发布重写 `SHA256SUMS`。钩子可在产物根内改名、增删、补文件、压缩等。
- 边界：不要改名/移动版本目录、`current` 软链、`manifest.json` 等元数据；在产物根外新增的文件不会进入 manifest；`to` 直接落在产物根的 file 型产物（`artifactScanRootForCopied` 的 `exactFile` 分支）改名不会被重扫到。
- 实现：`src/release-hooks.ts`（`artifactScanRootForCopied`、`rescanArtifactRoots`、`rescanProjectArchive`、`buildReleaseHookContext`、`invokeReleaseHook`）；测试 `test/release-hooks.test.ts`、`test/artifact-template.test.ts`。完整配置示例见 [user-guide.md](user-guide.md) §5.11「自定义产物」。

### 3.12 `doctor` — 体检与 L1 修复

```bash
orkit doctor [--fix[=L1|L2]] [--force] [--mode <name>] [--json]
```

- `--fix` 取值映射：未给 → 只读；`--fix` / `--fix=L1` / `--fix=<其他>` → L1；`--fix=L2` → 开头直接 `UsageError`（"Phase 0 尚未实现，目前只支持 L1"），退出 2。`--force` 被接受但当前未使用。`--mode` 默认 `prod`，**只影响归档校验的目录**（构建命令检查固定用 prod）。
- 载入配置（配置错误直接退出 2）；`config` 检查项恒 `ok`（"配置可加载: path"），旧字段告警每条作为 `config.legacy` WARN。
- 检查项（`checks[] = { id, level: 'ok'|'warn'|'error', message, fixable?, fixed? }`）：
  1. **版本**（`version.<qualifiedId>`）：仅 `release.enabled` 工程；`resolveVersion` 为空 → WARN（"未声明版本；release 会失败（release.version 或 versions.json）"）；不检查版本重复/覆盖等。
  2. **构建命令与目录**（`build.<id>` / `root.<id>`）：对每个工程用 `resolveCommand(project,'build','prod')`（**固定 prod**）；无命令时启用工程为 ERROR、未启用为 WARN；有命令记 OK。`root` 目录不存在记 ERROR（实际上加载期已拦截不存在目录）。
  3. **`.gitignore`**（`gitignore.<entry>`）：仅当工作区根存在 `.git` 目录时检查；要求 `.gitignore` 行（去首尾空白、去末尾 `/`）包含 `.orkit`（相对工作区根的状态目录名）、`release.outDir`、`release.devOutDir`；缺失项各一条 WARN（不感知 `modeDirs`/snapshot 共用 outDir；不检查 `deploy/nginx.conf`）。
  4. **端口租约与实例**：读 `state/ports.json` / `state/instances.json`（不持锁）。每个租约：`pid === null` 或进程不存活 → WARN（陈旧租约，`fixable:true`；L1 删除该租约）；存活 → 探测 `127.0.0.1:port` 是否可绑定：不可绑定（仍被监听）记 OK `由进程 N 监听`（不验证监听者是否即该 pid）；可绑定（无人监听）记 WARN（不修复）。每个实例：`pid === null` 或进程不存活 → WARN（实例记录已失效，`fixable:true`；L1 删除实例记录）；存活则不产出检查项。L1 删除后写回对应状态文件。
  5. **锁**（`lock.<file>`）：扫描 `.orkit/locks/*.lock`；`readLock` 无法解析或持有 pid 已退出 → WARN `陈旧锁`（L1 `rmSync`）；存活 → OK `锁由进程 N 持有`。
  6. **临时目录**（`tmp.<entry>`）：`.orkit/tmp` 下每个条目 → WARN `临时目录残留`（L1 递归删除）。
  7. **归档**（`archive.*`）：`releaseRoot = resolveReleaseRoot(workspace, mode)`（**不感知 strategy**）；无 manifest 则跳过。manifest 缺 `schemaVersion===1`/`repos`/`layout` → WARN `旧格式，跳过归档校验`。否则 `archive.manifest` OK（`发布清单 <releaseId>（<status>）`）；对 `manifest.projects[]` 每个 artifact：文件不存在 ERROR、size 不一致 ERROR、sha256 不一致 ERROR（每 artifact 至多报一条）。`layout === 'versioned'` 时校验 `current` 软链：**`manifest.strategy === 'snapshot' && project.current` 时按 `path.resolve(releaseRoot, project.current)` 解析（2026-12-25 修复）**；否则按 `project` 布局 `<releaseRoot>/<project.id 最后一段>/current`；`readlink` 目标须等于 `project.version`，否则 WARN（`current 软链异常: … -> …（期望 …）`）。`flat` 不校验 current；`SHA256SUMS` 不校验。
- `--fix=L1` 仅清理：陈旧端口租约（pid 空/已退出）、失效实例记录、陈旧/损坏锁、`.orkit/tmp` 条目；不修 `.gitignore`、不重建任何 current 软链、不杀进程、不删版本目录、不清理 `cache/tasks`（缓存未实现）。修复后的条目仍保持 WARN 并带 `fixed: true`（human 追加 `（已修复）`）。
- 输出：`data = { healthy: issues.length === 0, counts: { ok, warn, error }, checks }`（`issues` = level 非 ok）；human 每项 `OK  /WARN/ERR <message>[（已修复）]`，末尾 `体检通过` 或 `体检完成: N 个错误 / M 个警告`；有 warn/error → `ok:false`、`error.code = 'DOCTOR_ISSUES'`、`details = 非 ok 检查项`，退出 **1（即使已修复）**；无问题退出 0；配置/用法错误 2。

### 3.13 `micro plan` — 原生微前端只读诊断

```bash
orkit micro plan [--json]
```

- 只读取原生 `orkit.config.*`；**不再有 `--config` 参数**（传入 → 未知参数退出 2），不读 micro-devkit `dev.config.ts`，不读任何外部端口注册表。
- 载入配置后筛选 `runtime.role` 为 `master` 或 `micro` 的工程：无任何微前端工程 → `ConfigError MICRO_APPS_MISSING`；无 `master` → `ConfigError MICRO_MASTER_MISSING`（均退出 2）。`micro` 后缺 `plan` 或子命令非 `plan` → `UsageError`。
- 排序：master 固定第一；其余微前端工程按**全限定 id 字典序**（不是 `projects` 声明顺序；nginx 生成才按声明顺序）。
- 每行字段：`app`（qualifiedId）、`role`、`dir`（`project.root`）、`command` = `resolveCommand(dev,'dev')` ?? `resolveCommand(start,'dev')` ?? `'(无)'`（固定 dev 模式，与 `dev` 命令解析一致）、`prefix`（`entryPrefix ?? null`）、`plannedPort`（`fixed`/`preferred` 的声明值、`range` 区间起点；未声明端口 null）、`livePort`（`.orkit/state/ports.json` 中该工程租约的 `port`，仅当 `lease.pid !== null` 且进程存活；否则 null；不校验端口真的在监听、不区分 dev/start）、`entryUrl`（见下）。
- `ENTRY`：`masterPort = livePort(master) ?? plannedPort(master)`；master → `http://127.0.0.1:<masterPort><basePath>`；micro → `http://127.0.0.1:<masterPort><entryPath>`；`masterPort` 为 null 或无 `entryPath` 时 null（显示 `-`）。
- 只读：不探测端口、不写状态、不启动进程、不获取锁。
- 输出：human 打印配置路径（`source=native`）、端口说明、表 `APP / ROLE / DIR / COMMAND / PLANNED / LIVE / ENTRY`，旧字段告警作为 warn 打印；`--json`：`data = { source: 'native', configPath, root, apps: [{ app, role, dir, command, prefix, plannedPort, livePort, entryUrl }], warnings }`。退出 0/2。

### 3.14 `nginx` — 生成 nginx 部署配置

```bash
orkit nginx [--web-root <abs>] [--layout flat|versioned] [--listen <port>]
             [--server-name <name>] [--out <path>] [--stdout] [--json]
```

- 只读配置、只生成 nginx `server` 配置：不构建、不发布、不改 `.orkit` 状态、不执行同步/SSH、不运行 `nginx -t`、不 reload、不部署；没有 `--dry-run`（预览用 `--stdout` 或 `--out` 另存）。
- 参数：
  - `--web-root <abs>`：覆盖 `nginx.webRoot`；配置无 `nginx` 段时必须提供；缺失或值非绝对路径/含 `..` → `ConfigError NGINX_CONFIG`（退出 2）。
  - `--layout <flat|versioned>`：覆盖布局；默认取工作区 `release.layout`（默认 `versioned`）；与 `release.strategy`、`--mode` 无关；非法值 `UsageError`（退出 2）。
  - `--listen <port>`：覆盖 `nginx.listen`（默认 `80`）；必须 1–65535 整数，否则 `UsageError`（退出 2）。
  - `--server-name <name>`：覆盖 `nginx.serverName`（默认 `_`）；空值无效（CLI 值不能为空）。
  - `--out <path>`：输出路径，相对工作区根或绝对路径；默认 `deploy/nginx.conf`；父目录自动创建；文件已存在直接覆盖（`writeFileSync`）；`data.out` 为传入的原字符串（默认 `deploy/nginx.conf`），`data.outPath` 为 `path.resolve(workspace.root, out)` 的绝对路径。
  - `--stdout`：只把配置文本写到 stdout，不写文件；配置加载告警走 stderr；前后不混入日志；**忽略 `--json` 包装**（主流程因 `streamed` 不再输出 JSON；返回内部 data `{ stdout: true, layout, webRoot }` 不输出）。`--stdout` 与 `--out` 同给时只打印、不写文件。
  - `--json`（非 `--stdout`）：`data = { stdout: false, out, outPath, layout, webRoot, listen, serverName, microApps }`；`listen`/`serverName` 为 CLI 覆盖或配置值或默认；`microApps` 为配置中 `role=micro` 工程数。
- 配置加载时校验 `nginx` 段（见 schema 文档 §6.5）；告警（旧字段）通过 `logger.warn` 走 stderr。
- 生成规则（`renderNginxConf`，均纯渲染）：
  - 固定 3 行头注释：`# 由 orkit nginx 自动生成于 <ISO>`、`# 布局: versioned（发布/回滚 = 切换各目录下的 current 软链，本文件与 entry 前缀不变）` 或 `# 布局: flat（覆盖式部署）`、`# 重新生成: orkit nginx（参数见 --help）。请勿手工改写本文件的生成段。`；随后 `server { listen <listen>; server_name <serverName>; ... }`。
  - **API 代理**（仅当配置了 `apiUpstream`）：`client_max_body_size <clientMaxBodySize ?? '100m'>;`；`apiPrefix` 规整为 `/api/` 形式 → `location ^~ <prefix> { proxy_pass <upstream 去尾斜杠>/; ... }`（移除前缀）；`directProxyPrefixes` 每项规整为 `/xxx/` → `location ^~ <prefix> { proxy_pass <upstream 去尾斜杠>; ... }`（保留原始路径）；公共代理头：`proxy_http_version 1.1`、`Host $host`、`X-Real-IP $remote_addr`、`X-Forwarded-For $proxy_add_x_forwarded_for`、`X-Forwarded-Proto $scheme`、`proxy_buffering off`、`proxy_request_buffering off`、`proxy_connect_timeout 30s`、`proxy_send_timeout`/`proxy_read_timeout` 取 `proxyReadTimeoutSeconds ?? 600`。
  - **WebSocket**（`websocketRoutes` 按数组顺序，始终渲染，不依赖 `apiUpstream`）：`location ^~ <path 规整为 /xxx/>`；`stripPrefix` 默认 `true` → `proxy_pass <upstream 去尾斜杠>/;`（剥离前缀），`false` → `proxy_pass <upstream 去尾斜杠>;`（保留原始路径）；`readTimeoutSeconds ?? 3600` 作 send/read timeout；公共代理头 + `Upgrade $http_upgrade`、`Connection "upgrade"`、`proxy_buffering off`；`accessLog !== true` → 输出 `access_log off;`（`true` 不输出）。生成器按配置原样渲染，不判断路由是否仍在使用。
  - **基座**（`role=master`，取唯一/第一个）：无 master → `ConfigError MICRO_MASTER_MISSING`（退出 2）；`webDir` 缺省用工程 id 并在配置内输出 `# NOTE: 基座工程 "<id>" 未配置 runtime.webDir，已用工程 id "<id>" 作为目录名`；`versioned` → `root <webRoot>/<webDir>/current;`、`flat` → `root <webRoot>/<webDir>;`；`location / { try_files $uri $uri/ /index.html; }`、`location = /index.html { add_header Cache-Control "no-cache"; }`。
  - **微应用**（`role=micro`，按 `projects` 声明顺序）：缺 `entryPrefix` 跳过（加载期已要求 micro 必填）；缺 `webDir` → 输出 `# NOTE: 微应用 "<id>" 未配置 runtime.webDir，已跳过其 location 规则` 并跳过；否则 `location ^~ <entryPrefix>/ { alias <webRoot>/<webDir>[/current]/; try_files $uri $uri/ <entryPrefix>/index.html; }` 与 `location = <entryPrefix>/index.html { alias <webRoot>/<webDir>[/current]/index.html; add_header Cache-Control "no-cache"; }`；`versioned` 路径含 `/current/`，`flat` 不含。
  - **静态资源长缓存**（末尾）：`location ~* \.(?:js|css|woff2?|ttf|png|jpe?g|gif|svg|ico|webp)$ { expires 30d; add_header Cache-Control "public, immutable"; }`（仅对带 hash 文件名安全；微应用 `^~` 优先）。
- 输出：human（非 stdout）`nginx 配置已生成: <out>（layout=…，webRoot=…）` + `请同步到服务器后执行 nginx -t 校验并 reload；versioned 布局回滚 = 切换 current 软链`；`--json` 见上；`--stdout` 仅配置文本。退出 0/2（`NGINX_CONFIG`、`MICRO_MASTER_MISSING`、`USAGE`）。
- 输出文件仅写入仓库（默认 `deploy/nginx.conf`）；**未同步服务器、未执行 `nginx -t`/reload**，需自行同步并校验。

### 3.15 `deploy` / `rollback`（未实现）

尚未实现；调用报未知命令（退出 2）。`orkit nginx` 只生成配置，不执行部署；`deploy`/`rollback` 执行器、`deploy-state.json`、远端版本标记、适配器（`static-nginx`/`systemd-jar`/`docker-compose`/`ssh-script`）均未实现。

### 3.16 `config explain`（未实现）

尚未实现；调用报未知命令（退出 2）。当前 `env` 仅支持 `process.env` → 工程 `env.defaults` → 任务 `env` → 调用方注入 env 的合并与 `required` 检查，无最终环境解释命令、无 `generated/env` 落盘。

### 3.17 `cache gc` / `release gc` / `logs` / `new`（未实现）

- `cache gc`：未实现（无缓存、无 `cache/tasks` 条目写入；`.orkit/cache/tasks` 目录仅在 `ensureStateLayout` 时创建）。
- `release gc`：未实现（`release.keep` 只解析不 GC）。
- `logs`、`new`、`repo sync`：未实现。

---

## 4. 状态流转、锁与日志

### 4.1 目录结构（`.orkit/`）

```text
<workspace>/
├── orkit.config.* / versions.json / package.json(releases, snapshot)
├── deploy/nginx.conf                      # orkit nginx 默认输出（可由 --out 改；不属 .orkit 状态）
├── .orkit/
│   ├── state/
│   │   ├── tasks/<repo>__<project>__<task>.json      # 最近一次 runTask 记录（build/install/stop）
│   │   ├── install/<repo>__<project>.json            # install 安装戳
│   │   ├── ports.json                                # 唯一端口租约（dev 与 start 共用）
│   │   ├── instances.json                            # dev/start 实例记录（含 source/pgid/ps 采样）
│   │   └── release-state-<mode>.json                 # 非 dev 发布状态（读 prod 时兜底旧 release-state.json）
│   ├── logs/
│   │   ├── build/<repo>__<project>__build.log
│   │   ├── install/<repo>__<project>__install.log
│   │   ├── stop/<repo>__<project>__stop.log          # tasks.stop 执行时
│   │   ├── dev/<repo>__<project>.log                 # 前台 dev：截断写 + 终端聚合
│   │   └── start/<repo>__<project>.log               # 后台 start：截断写，不输出终端
│   ├── locks/{dev,instances,release}.lock            # 按命令获取；JSON { pid, createdAt }
│   ├── tmp/release-<releaseId>/<repo>__<project>/    # project 策略发布暂存；结束删除
│   ├── cache/tasks/                                  # ensureStateLayout 创建；当前不写入（缓存未实现）
│   ├── generated/env/                                # ensureStateLayout 创建；当前不写入（无 env 落盘）
│   └── run/                                          # ensureStateLayout 创建；当前不使用
└── release/ | release-dev/ | <modeDirs> | <outDir>-<mode>/   # 发布归档（snapshot 恒为 outDir）
```

说明：

- `.orkit` 布局由 `ensureStateLayout` 在 `dev`/`start`/`stop` 与 `project` 策略真实 `release` 时创建（`state/cache/tasks/logs/generated/env/locks/tmp/run` 等目录）；`install` 按需创建 `state/install`；`snapshot` 只确保 `.orkit` 与锁目录（不创建整套目录）；`plan`/`build`/`doctor`/`status`/`micro plan`/`nginx` 不创建布局。
- 全局**没有** `state/workspace.json`（`init` 未实现）、`state/repos.json`（`repo sync` 未实现）、`state/toolchain.json`、`state/deploy-state.json`、`state/cache-stats.json`；`generated/env/*.env` 不会生成；`cache/tasks` 不会有内容。旧草案中的这些文件均未实现。
- 状态 JSON 写入用临时文件 + `rename`（`atomicWriteJson` / manifest 写临时文件后 rename）；`release-state` 更新是「读取 → 合并 → 覆盖写」，不提供跨命令事务。

### 4.2 状态文件字段

| 文件 | 写入者 | 内容 |
| --- | --- | --- |
| `state/ports.json` | `dev`、`start`、`stop`、`doctor --fix` | `{ schemaVersion: 1, updatedAt, ports: { [qualifiedId]: { port, pid: number\|null, health: 'starting'\|'running', updatedAt } } }`（类型上还定义了 `conflict`/`stale` 两种健康态，但当前代码只写 `starting`/`running`；陈旧性由 pid 存活判断） |
| `state/instances.json` | `dev`、`start`、`stop`、`doctor --fix` | `{ schemaVersion: 1, updatedAt, instances: { [qualifiedId]: InstanceRecord } }`；`InstanceRecord = { projectId, pid: number\|null, port: number\|null, command, startedAt, health: 'starting'\|'running'\|…, source: 'dev'\|'start', mode: 'dev', logFile?, pgid?, psLstart?, psCommand? }` |
| `state/tasks/<nodeKey>.json` | `runTask`（install/build/stop） | `TaskRecord = { schemaVersion: 1, nodeId, task, command, status: 'succeeded'\|'failed', exitCode: number\|null, startedAt, durationMs, logFile }`；文件名为 `nodeKey(nodeId)`：`nodeId` 中的 `/` 与 `:` 都替换为 `__`（如 `self__web__build.json`；install 为 `self__web__install.json`，stop 为 `...__stop.json`） |
| `state/install/<repo>__<project>.json` | `install` | `{ schemaVersion: 1, stamp, command, lockfiles: [{ path, sha256: string\|null }], toolchain: { node }, updatedAt, result: 'succeeded'\|'failed' }` |
| `state/release-state-<mode>.json` | `release`（非 dev，project/snapshot） | `{ schemaVersion: 1, updatedAt, versions: { [qualifiedId]: version }, releaseId }`；仅成功版本并入；`releaseId` 每次真实发布更新 |
| `locks/*.lock` | `acquireLock` | `{ pid, createdAt }`；`wx` 独占创建；持有者存活则报 `LOCKED`；持有者已退出/文件损坏则接管；释放时若仍属本进程则删除 |
| `logs/**` | 各命令 | 见 §4.1；子进程输出文件；`-q` 不影响日志文件写入 |
| `tmp/release-<releaseId>/` | `project` 策略 `release` | 暂存目录；`finally` 递归清理；异常退出可能残留，`doctor --fix` 清理 |

### 4.3 生命周期状态流转

**端口租约与实例（`dev`）**

```text
分配端口（不写状态） → spawn 成功写 ports/instances: starting → 健康通过更新 running
  ├─ Ctrl+C/SIGTERM → 整组 SIGINT→6s→SIGKILL → 删除本次记录/租约 → exit 130
  ├─ 子进程运行期退出 → 删除该工程记录/租约 → 默认整组停止 exit 1（--keep-going 保留其余）
  └─ 启动失败/超时/重试耗尽 → 整组 shutdown(1) → 删除记录/租约 → exit 1
```

**端口租约与实例（`start` / `stop` / `restart`）**

```text
start: 已有存活记录?
  ├─ source=dev → already-running（--force → failed，不抢占）
  ├─ source=start → already-running（--force → stopInstance(force:false) 成功才重启；refused/failed → failed）
  └─ 无/已死 →（清理陈旧记录）→ 可选启动前构建 → 端口分配 → detached spawn → starting → running
                      （失败 → 杀组、删记录、条目 failed）
stop: 只处理 source=start；source=dev → skipped（不发信号）
  └─ pid 不存在 → cleaned；身份不符 → refused；tasks.stop 成功 → stopped；
     SIGTERM 6s → stopped；SIGKILL 2s → killed；仍存活 → failed
      清理：stopped/killed/cleaned 删除实例记录与租约；refused/failed 保留
```

- **陈旧记录**：`dev` 正常退出/失败退出会清理自身记录；进程被 `kill -9` 等异常死亡会残留 `starting`/`running` 实例与租约。`start` 遇到 pid 已死的记录会静默清理后再启动；`stop` 遇到会报 `cleaned` 并清理；`doctor` 把死 pid 的租约/实例记为 WARN，`--fix=L1` 清理；`micro plan` 的 `LIVE` 只看租约 pid 是否存活；`status` 仍会展示实例记录（不校验 pid），实例记录不存在时才展示租约（`source: 'lease'`）。
- **锁**：`dev.lock` 仅 `dev` 获取；`instances.lock` 由 `start`/`stop`/`restart` 各自阶段获取；`release.lock` 由 `release` 真实运行（project 与 snapshot）获取；`install`/`build`/`plan`/`status`/`doctor`/`nginx`/`micro plan` 不获取锁。`doctor` 不持锁检查/清理，`--fix` 与并发命令竞争时结果不保证。
- **发布状态**：真实 `release` 无论成功/partial/failed 都写 `manifest.json`（snapshot 另写 `release-info.json`）；非 dev 写 `history/<releaseId>.json` 并更新 `release-state-<mode>.json`；`dev` 不写 history/state。snapshot 在状态为 failed 时 outDir 仍已被清空重建。noop/dry-run/确认失败不触碰 outDir 或状态。
- **doctor 修复**：仅 L1 清理陈旧租约、失效实例记录、陈旧锁、`.orkit/tmp` 残留；不重建 current、不修复 `.gitignore`、不杀进程、不清理 `cache/tasks`。

---

## 5. 错误码汇总（命令/运行期）

| 错误码 | 来源/含义 |
| --- | --- |
| `USAGE` | 参数/命令用法错误（退出 2） |
| `CONFIG_INVALID` | 配置加载/校验失败（`details` 见 schema 文档 §7，退出 2） |
| `PROJECT_NOT_FOUND` / `PROJECT_AMBIGUOUS` | `--project`/任务选择找不到/短名歧义（ConfigError，2） |
| `GRAPH_CYCLE` / `RUNTIME_CYCLE` | 构建图/运行图成环（ConfigError，2） |
| `RUNTIME_MISSING` | `dev`/`start` 显式选了无 `runtime` 的工程或运行依赖无 `runtime`（ConfigError，2） |
| `RELEASE_DISABLED` | `release --project` 包含 `release.enabled: false` 工程（ConfigError，2） |
| `ARCHIVE_KEY_DUPLICATE` | project 发布集中短 id 重复（ConfigError，2） |
| `VERSION_MISSING` | release（project 无版本源 / bump 无版本；snapshot 根 package.json/releases 缺失、模块缺失或非 semver）或 PlanVersionBumps（ConfigError，2） |
| `VERSION_SOURCE` | snapshot 根 `package.json` 解析失败/非对象（ConfigError，2） |
| `VERSION_PINNED` / `VERSION_INVALID` | `release.version` 固定时 `--bump` / bump 时版本非 semver（ConfigError，2） |
| `NGINX_CONFIG` / `MICRO_MASTER_MISSING` | nginx 命令期 `webRoot` 缺失/非法、无 master（ConfigError，2）；加载期同类见 schema §7 |
| `MICRO_APPS_MISSING` | `micro plan` 无 `role=master|micro` 工程（ConfigError，2） |
| `ENV_MISSING` / `TASK_MISSING` | 必填 env 缺失 / 任务无可用命令（ExecutionError，1；`TASK_MISSING` 在 dev 启动阶段作为 failure.code） |
| `HEALTH_INVALID` | `health.http` 为相对路径但工程未声明/未分配到端口（`probeProject` 抛 `ConfigError`，运行期退出 2） |
| `PORT_CONFLICT` / `PORT_EXHAUSTED` | fixed 被占（分配期）/端口耗尽（`dev` 分配期抛错或 `start` 记 failed 后汇总 `START_FAILED`） |
| `HEALTH_TIMEOUT` / `DEV_EXITED` | `dev`/`start` 健康门禁超时或进程提前退出（dev 直接错误码或重试耗尽后的 failure.code；start 记入 failed 条目后汇总 `START_FAILED`） |
| `LOCKED` | 进程锁被存活进程持有（ExecutionError，1） |
| `INSTALL_FAILED` | install 有失败条目（`details` 失败条目，退出 1） |
| `BUILD_FAILED` | build 有失败（`details` failed，退出 1） |
| `RELEASE_FAILED` | release 有失败（`details` failures，退出 1；partial 也失败）；`--pack-only` 失败同样用此码 |
| `RELEASE_CANCELLED` | `release` 交互取消（顶层 7 / 矩阵 q / Ctrl+C / snapshot 清空确认 No；退出 130，不改任何文件） |
| `RELEASE_HOOKS` / `ARTIFACT_TEMPLATE` | 加载期配置错误（`CONFIG_INVALID` 的 `details[].code`）：`release.hooks` 非法 / `to` 模板非法或 versioned 使用 `{version}`；仅打包使用 `{version}` 在命令开始时报 `ConfigError`（`ARTIFACT_TEMPLATE`，退出 2） |
| `START_FAILED` / `STOP_FAILED` | start / stop（及 restart 相应阶段）有 failed/refused（`details` 失败条目，退出 1） |
| `DOCTOR_ISSUES` | doctor 有 warn/error（`details` 非 ok 检查项，退出 1，含已修复） |
| `DIRTY_REPO` / `VERSION_EXISTS` / `DEPENDENCY_FAILED` / `OUTPUT_MISSING` / `ARCHIVE_FAILED` | release 的 `failures[].code`（非顶层错误码） |
| `INTERNAL` | 未预期异常（退出 1） |

---

## 6. 实现状态、验收与限制

### 6.1 当前验收基线（0.3.0-beta.1，2026-12-25）

- 单元/集成测试：`pnpm test` **54/54**；`pnpm typecheck` 通过（orkit `feat/0.3.0`，包版本 `0.3.0-beta.1`）。
- `examples/micro-frontend`：`micro plan`、`dev`（1 基座 + 2 微应用、端口预分配/注入/顺延、Ctrl+C 130）、`start`/重复 `start` 幂等/`stop`/`restart`/`restart --project`、`stop` 清理被手动杀死实例、前台 `dev` 被 `stop` 跳过等均已实测（2026-12-24）。
- `examples/custom-modes`：custom mode（staging/canary）命令与归档目录、`--bump`、`start`/`stop` 已实测。
- blog-platform（工作区外）：v1 配置下 `plan`/`build`/`dev`（5173 被占时 admin 5174、web 5175）/`start`/`stop`/`release --mode=dev`（`release-dev/`）/`release --mode=prod --allow-dirty`（`release/`、history、state）/`status`/`doctor`/Spring jar `start --skip-build`/`stop` 全链路回归通过（2026-12-24）；`install` 未重跑、`restart` 未单独跑。
- 未单独实测/已知边界：snapshot `flat` 归档无单测；snapshot 单模块增量与缺产物 partial 由集成测试覆盖；`examples/multi-repo` 为模板（`versions.json` 仍混用短键/全限定键，待清理）；`examples/single-repo` 为模板。
- 未发布 npm；当前通过 GitHub 预发布 tarball、源码或 `file:` 依赖使用；Windows 不支持；未部署、未合并 `main`。

### 6.2 已知限制（按当前实现）

- **缓存与受影响集合**：无任务缓存、无 `cache gc`、`plan` 的 CACHE 恒 `unknown`、`build` 每次全量；`--affected`/`--since` 未实现（`plan`/`release --affected` 报错，`release --since` 静默忽略）；`--no-cache`/`--concurrency` 在 build 仅告警、`--continue` 无效果；`release --overwrite` 无效果。
- **deploy / rollback / init / logs / repo sync / config explain / new / release gc / cache gc / doctor L2/L3**：未实现。
- **`release.keep`**：未 GC。**`profiles`、`defaults.env`、`defaults.concurrency`、`toolchain` 约束、`policy`、`tags`、`env.secrets` 解析、`healthPolicy.retries`、`TaskOverrideObject` 的 `inputs/outputs/cache/retry/concurrencyGroup`**：仅接受/保留，不生效。
- **`--fix=L2`** 报错；`--fix=<其他>` 按 L1；`doctor --force` 无效果；`doctor` 的 build 命令检查固定按 prod 解析；`doctor`/`status` 的归档根按 `mode` 解析、不感知 snapshot 策略（snapshot 归档只在解析到 `outDir` 的模式下可被读取，通常为 `prod`）。
- **`dev` 重试耗尽错误码**：按健康检查失败原因返回 `HEALTH_TIMEOUT`/`DEV_EXITED`（不是 `PORT_CONFLICT`）；`start` 的端口分配失败表现为各 ready 条目 `failed` + 顶层 `START_FAILED`；`start` 不按 `runtimeDependsOn` 拓扑分层，按闭包顺序逐个启动。
- **`build` 跳过范围**：仅直接 `dependsOn` 已失败工程的工程被标记 `skipped`；被跳过的工程不会继续级联阻断其下游。
- **snapshot**：`outDir` 每次清空重建（未声明文件会丢失、不备份）；忽略 `devOutDir`/`modeDirs` 与工程级 `release.layout`；不写 `SHA256SUMS`；`status`/`doctor` 按 mode 找归档根（见上）；`release-info.modules` 含失败/脏仓目标；无 `--allow-missing-artifact` 降级（缺产物一律 `OUTPUT_MISSING`）。
- **选工程差异**：`status --project` 是宽松过滤（未知/歧义不报错）；`stop --project` 对配置中不存在的 id 原样作为状态 key 尝试；`release --project` 不接受未启用工程。
- **无模式级/工程级策略覆盖**：`overwrite`/`history` 等不可按模式配置；`modeDirs` 不能覆盖 `dev`/`prod`。
- **npm 发布**：P0-0 暂缓，未发 npm；`CHANGELOG`/provenance 未做、Windows 不支持、未部署。

---

## 7. 与早期 release 切片/Phase 0 草案的差异

| 项 | 早期切片/Phase 0 草案 | 当前实现（0.3.0-beta.1） |
| --- | --- | --- |
| 命令 | 仅 `release` 原型；草案列大量未实现命令 | 实际实现 `plan/install/build/dev/start/stop/restart/status/micro plan/nginx/release/doctor`；其余未实现并明确报错 |
| 配置 | `projects[].dir/type/version/build` | v1 `repos/projects[].root/kind/tasks/release`，旧字段兼容并告警；micro-devkit `dev.config.ts` 不加载 |
| release 策略 | 仅逐工程归档原型 | `project`（manifest/history/SHA256SUMS/current/--bump）+ `snapshot`（根 releases、清空重建、release-info、--force/--yes、`--bump`、TTY 交互、`--pack-only`） |
| manifest | 早期原型无 `repos/versions/status/strategy` | v1 含 `strategy`、`repos`、`versions`、`failures[].code`、`toolchain: { node }`；snapshot 另写 `release-info.json`；不写 `SHA256SUMS`（snapshot） |
| 归档 | `release-dev/<project>/<version>` + current | `project`：dev→`release-dev`、prod→`release`、自定义→`modeDirs`/`<outDir>-<mode>`；`snapshot`：所有模式共用 `outDir` |
| 构建 | 串行、无缓存、无图 | 按 `dependsOn` 拓扑串行（仍无缓存）；任务覆盖 `cwd/env/timeoutMs` 生效 |
| dev 编排 | 端口注册表/自领/两阶段轮询（已废弃） | 原生预分配 + `PORT`/`ORKIT_SERVICES` 注入 + 冲突检测/有界重试 + `./dev` helper；`start`/`stop`/`restart` 后台生命周期 |
| 发布锁/状态 | 草案含 `workspace.json`、`toolchain.json`、`cache-stats.json`、`generated/env` 等 | 实际只写 `ports.json`、`instances.json`、`tasks/`、`install/`、`release-state-<mode>.json`、`locks/*`、`tmp/`、`logs/**`；其余未实现 |
| 退出码 | 0/1/2/130 | 相同；`dev` Ctrl+C/SIGTERM 130；doctor/start/stop/release 失败 1；用法/配置 2 |
| 待办 | Phase 0/1/2 规划项 | 缓存/affected、deploy/rollback、init/logs/repo sync、doctor L2/L3 等未实现；P0-0 暂缓 |

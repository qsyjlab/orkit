# orkit · 决策台账（ADR）

> 状态：v1 已结案；**2026-12-25 增补 0.3.0 更新（D-030 起，见 §1 末尾与 §4）**
> 日期：2026-11-20（初版）；2026-12-25（0.3.0 校准）
> 作用：把 [design.md](design.md) 6.3 节的开放问题收敛为可执行结论，并记录 v0.2 之后因改名、release 原型验证、0.3.0 原生微前端 / 双发布 / 多语言回归 / 微前端试点产生的调整。
> 使用方式：实现与后续评审以本文为准；**0.3.0 现状以 user-guide.md、release-0.3.0.md、requirements-baseline.md 与源码为准**，旧条目保留历史正文，被 0.3.0 更新/修订的条目在末尾有「0.3.0 更新」段。
> 范围：只记录**影响架构或接口**的决策，不记录实现细节。
> 当前版本：`0.3.0-beta.1`（尚未发布到 npm；发布准备、GitHub tarball 与条件 npm 发布已完成，见 D-043）；主分支 `main`（原 `feat/0.3.0` 保留，2026-12-30，HEAD 见 git log）；测试 105/105；publish dist 62 项。
> **公开历史说明**：公开仓库 Git 历史于 2026-12-30 整理为干净的发布历史；文中早期 commit 短哈希为开发期记录，不再对应公开仓库对象。

---

## 0. 决策摘要

| 编号 | 主题 | 结论 | 阶段 |
| --- | --- | --- | --- |
| D-001 | 实现语言与运行时 | Node ≥ **22.12** + TypeScript（ESM）；Node 直接剥离类型运行，本地无构建产物；发布时 tsc 产 dist | Phase 0（0.3.0 校准） |
| D-002 | 配置形态 | `orkit.config.ts` 为规范格式 + `defineWorkspace()` 恒等类型入口；兼容 `.mjs` / `.js` / `.json`；**JSON Schema 导出尚未实现**；0.3.0 起不再加载 micro-devkit 的 `dev.config.ts` | Phase 0（0.3.0 校准） |
| D-003 | 状态目录 | `.orkit/`（替代 v0.2 的 `.orchestrator/`），工作区级，不入库；实际有 `state/`、`locks/`、`logs/`、`tmp/` | Phase 0 |
| D-004 | 多仓布局 | 引用与受管并存；默认引用，`managed: true` 才 clone 到 `repos/` | Phase 2 |
| D-005 | 工程标识 | 内部一律 `repoId/projectId`；CLI 短名仅在唯一时可用 | Phase 0 |
| D-006 | B 层自建深度 | 跨仓图/缓存自建；同仓优先委托 turbo/nx/moon 与 Maven reactor | Phase 1 |
| D-007 | 缓存索引 | v1 不建独立索引，`meta.json` 即索引；规模上来后再评估 sqlite | Phase 1 |
| D-008 | 版本事实源 | project 策略：`release.version` > `versions.json` > Node 工程 `package.json.version`；**snapshot 策略：根 `package.json.releases`（`release.module` 映射）** | Phase 0（0.3.0 增补） |
| D-009 | 发布粒度 | project（默认，逐工程版本化）与 **snapshot（整仓快照，微前端）** 双策略 `release.strategy`；release group 仍未实现 | Phase 0 → 0.3.0 |
| D-010 | 归档布局 | project：默认 `versioned`（`release/<project>/<version>/` + `current`），dev 走 `release-dev/`；**snapshot：dev/prod 共用 `outDir`，dev 版本目录恒 `dev`，每次清空重建（非空需 `--yes`）** | Phase 0 → 0.3.0 |
| D-011 | 部署边界 | v1 生成描述 + 本机/SSH 执行；k8s 后置 | Phase 3 |
| D-012 | 密钥来源 | 引用式 `secret://`；v1 支持环境变量与 macOS keychain | Phase 2 |
| D-013 | 运行图有环 | 构建图禁止；运行图允许但必须显式声明启动策略 | Phase 1 |
| D-014 | 单仓 affected | 原生工具优先，`git diff` 兜底 | Phase 1 |
| D-015 | 单仓/多仓混合 | 允许，同一 `Workspace → Repo → Project` 模型 | Phase 2 |
| D-016 | 平台支持 | v1 只保证 macOS / Linux；Windows 后置 | Phase 1 |
| D-017 | 多工作区端口 | **0.3.0 改为每次 dev 启动前统一预分配**（fixed / preferred 两轮 / range），不再读写持久端口注册表；启动冲突重分配并重试（fixed 不重试）；跨 dev 会话用 `dev.lock` 串行 | Phase 0 → 0.3.0 |
| D-018 | 单仓清单位置 | 仓库根，随仓入库 | Phase 0 |
| D-019 | 与 micro-devkit 关系 | 独立项目；借鉴其微前端/发布/nginx 实践，**0.3.0 起放弃兼容层**（移除 `./micro` 导出、旧 `dev.config.ts` 与端口注册表读取）；micro-devkit 源码保留、不共享代码、不删除 | Phase 0 → 0.3.0 修订 |
| D-020 | 产物路径模板 | `outputs` 支持 `{mode}`；不引入任意插值 | Phase 0 |
| D-021 | 发布 manifest | `schemaVersion: 1`，`release/manifest.json` 为当前事实 + `history/<releaseId>.json`（非 dev）；**0.3.0 起含 `strategy: project|snapshot`**；snapshot 另写 `release-info.json`、不写 `SHA256SUMS`（sha256 记在 manifest） | Phase 0 → 0.3.0 |
| D-022 | releaseId 格式 | `YYYYMMDD-HHmmss-<4 位 hex>` | Phase 0 |
| D-023 | 原型代码对齐 | 现有 release 切片保留为垂直验证，配置与 manifest 按本文迁移 | Phase 0 |
| D-024 | 命名 | 包名/命令/状态目录/配置统一 `orkit` 前缀 | Phase 0 |
| D-025 | JavaScript → TypeScript | 运行时全部重写为 TS；`packages/orkit/bin/orkit.mjs` 仅保留启动器；不保留双实现 | Phase 0 |
| D-026 | 模式（mode） | `--mode` 为 kebab-case 字符串，`dev`/`prod` 内置语义，其余自定义；project 策略按模式隔离归档目录；**snapshot 策略 dev/prod 共用 outDir（版本目录 `dev`）** | Phase 0 → 0.3.0 |
| D-027 | 仓库结构 | pnpm workspace；CLI 位于 `packages/orkit`；示例作为 workspace 包通过 `workspace:*` 引用 orkit | Phase 0 |
| D-028 | 版本与 bump | project 策略 `--bump` 同步 Node `package.json` 与 `versions.json`（原语义不变）；**snapshot 现已支持 `--bump`（D-040；改写根 `package.json` 的 `releases[module]`，并以新版本全量发布参与工程）** | Phase 0 → 0.3.0 |
| D-029 | npm 发布 | 包名 `orkit`；`pnpm build:publish` 本地可组装 `publish/`（dist 62 项）；~~P0-0 发布工程暂缓（2026-12-24 用户决定）~~ **2026-12-30 更新：发布准备、GitHub tarball 与条件 npm 发布已落地（D-043）；配置 `NPM_TOKEN` 后 tag 发布自动发布 npm** | Phase 0 → 发布准备完成（D-043） |

---

| D-030 | 放弃 micro-devkit 兼容层 | 原生模型取代 `./micro`、旧 `dev.config.ts` 与端口注册表；只保留 orkit 自身旧字段弃用映射 | 0.3.0（已生效） |
| D-031 | 原生微前端模型 | `runtime.role` master/micro、entryPrefix/entryPath/entryProject/webDir、`ORKIT_SERVICES` 注入、`orkit/dev` helper、`micro plan` | 0.3.0（已生效） |
| D-032 | 端口预分配与冲突重试 | 启动前两轮分配 fixed/preferred/range；启动期冲突重分配+重启非 fixed（默认 3 次，`--port-retries 0-20`） | 0.3.0（已生效） |
| D-033 | 后台常驻生命周期 | `start`/`stop`/`restart`：detached、健康门禁、日志、`source: dev|start|external` 身份校验、`instances.lock`、`tasks.stop`、只停 start 实例 | 0.3.0（已生效） |
| D-034 | 双发布策略 | `release.strategy: project（默认）|snapshot`；snapshot 根 `releases`、`release.module`、`artifacts`、版本 diff、清空重建 + `--yes`；**snapshot `--bump`/TTY 交互/仅打包见 D-040** | 0.3.0（已生效） |
| D-035 | nginx 配置生成 | 顶层 `nginx` 配置 + `orkit nginx`；基座/微应用/API/直连/WebSocket 渲染；只生成不部署 | 0.3.0（已生效） |
| D-036 | 多语言任务覆盖与 maven 默认 | 任务覆盖 `cwd/env/timeoutMs` 仅 `runTask` 路径生效；`maven-module` dev/start 默认 `spring-boot:run`（单模块）；install 仍无默认 | 0.3.0（已生效） |
| D-037 | 版本、许可与发布节奏 | 目标 `0.3.0-beta.1 → 0.3.0`；MIT；Node ≥22.12；npm 发布工程（P0-0）暂缓，优先功能 | 0.3.0（⏸ P0-0 暂缓） |
| D-038 | 验收基线与试点验证 | 以 `requirements-baseline.md` 为功能验收基线；在独立分支完成整链试点（未合并 main）；发现并修复 doctor snapshot current 误报；outDir 只放生成物 | 0.3.0（已完成） |
| D-039 | 文档分层与事实源 | user-guide/release-0.3.0/requirements-baseline 为现状权威；design 与参考文档同步并标注未实现规划 | 0.3.0（已生效） |
| D-040 | 发布交互与仅打包 | `release` 真实 TTY 交互选 patch/minor/major/不升/仅打包/取消（默认 4；取消 exit 130 `RELEASE_CANCELLED`）；snapshot 清空确认 y/N；snapshot `--bump` 改写根 `releases` 并全量发布；`--pack-only` 无版本 flat 打包到 `<outDir>/packages/<id>/`（默认 `release/packages/<id>/`）或 `--pack-dir`，不动 current/state/history/release-info；**2026-12-28 起与正式发布共用 `release/` 根，正式发布清空时保留（D-041）** | 0.3.0（已生效；D-041 修订） |
| D-041 | 发布根统一与产物自定义 | 仅打包默认并入 `release/packages/<releaseId>/`（`release.packOutDir` 默认 `<outDir>/packages`；正式发布清空 `outDir` 时保留；仅打包目录存在时无需 `--yes`）；`release.artifacts[].to` 支持路径模板 `{project}/{repo}/{module}/{mode}/{strategy}/{releaseId}/{version}`（`{version}` 仅 flat 正式发布）；新增 `release.hooks.afterPack` / `afterRelease` 函数钩子（产物落盘后、manifest 写入前执行；重扫产物根更新 manifest；project 重写 `SHA256SUMS`；失败 `HOOK_FAILED` 退出 1） | 0.3.0（已生效，2026-12-28） |
| D-042 | 项目更名 Orkit（原 devkit） | 品牌/包/CLI/配置/状态/环境变量统一为 Orkit：npm `orkit`、CLI `orkit`、`orkit.config.*`、`.orkit/`、`ORKIT_*`、`orkit/dev`、`OrkitConfig`；`micro-devkit` 保留原名；仓库目录与远程暂不改；试点工作区同步更名（配置/状态目录/脚本/文档与 nginx 配置） | 0.3.0（已生效，2026-12-30） |
| D-043 | 发布分发、npm 条件发布与公开仓库清理 | 移除 `publishConfig.directory`、补齐发布元数据；新增 `ci.yml`、`package.yml`（main artifact、`v*` tag Release tarball + SHA256SUMS、按 `NPM_TOKEN` 条件 `npm publish`）；删除 `publish.yml`；本地 `pnpm pack:tarball`；公开仓库清理内部引用并重置为干净发布历史、重建 Release/Actions；原 SHA-256 空仓库归档；npm 当前未发布 | 0.3.0（已生效，2026-12-30） |

## 1. 逐条记录

### D-001 实现语言与运行时

**背景**：v0.2 给出 Node+TS / Go / Rust 三个选项，推荐 Node+TS 以复用 micro-devkit 经验。

**决策**：Node ≥ 22，TypeScript + ESM。声明支持 **Node 22.12+**（技术下限 22.6，22.6–22.11 未纳入验证）。CLI 入口 `packages/orkit/bin/orkit.mjs`，通过 `node --experimental-strip-types` 加载 `packages/orkit/src/**/*.ts` 与用户配置，不设构建产物；发布到 npm 不在 v1 目标内。

**后果**：
- 迭代无「改完要 build」的时序问题；类型检查交给 `tsc --noEmit`。
- 不引入打包器；若将来需要发包，只补 dist 构建，API 不变。
- 依赖尽量为零，运行时只使用 Node 内置模块。
- **不支持 Node 14 / 16 / 18 / 20**：无编译产物，且使用 `fs.globSync`、`AbortSignal.timeout`、全局 `fetch` 等能力。若要支持旧版 Node，需要新增 tsc/esbuild 产物与兼容层，属于对本文的修订。

**替代方案**：Go/Rust 启动更快、单文件分发更好，但需要重写 micro-devkit 已验证的进程/端口/归档逻辑，且 TS 配置生态（Vite、jiti）接入成本更低。若必须兼容 Node 14/18，也可改为「源码 TS + 构建产物」模式，但这会放弃零构建步骤。

---

**0.3.0 更新（2026-12-25）**：`defineWorkspace()` 仍导出（`src/index.ts`，恒等类型入口，不做运行期校验）；加载期校验由 `loadWorkspace()` 完成。**JSON Schema 生成（`orkit.config.schema.json`）尚未实现，列为后续项**。配置加载为 Node 动态 import（`.ts` 用 strip-types，`.mjs/.js/.json` 直接读取）；**micro-devkit 的 `dev.config.ts` 不再被任何命令加载**（R0 已删除兼容层与旧注册表）。加载期校验错误以 `ConfigError` 报出（退出码 2），错误码表见 [user-guide.md §4.5](user-guide.md#45-校验与错误码)。
---

### D-002 配置形态

**背景**：TS 配置可计算、可类型校验；YAML 更适合非 JS 团队；原型用的是 `orkit.config.mjs`。

**决策**：
- 规范格式：`orkit.config.ts`，由 `defineWorkspace()` 提供类型与加载期 fail-fast 校验。
- 兼容格式：`orkit.config.mjs`、`orkit.config.js`、`orkit.config.json`，按上述顺序探测，命中即停。
- 从 schema 生成 JSON Schema（`orkit.config.schema.json`），供编辑器提示与 CI 校验。
- 同一工作区只允许一个配置文件；多份同时存在时报错，避免漂移。

**后果**：TS 用户获得完整类型；CI 或非 Node 环境可用 JSON；配置文件不参与缓存 key 的「源码输入」，只作为配置哈希的一部分。

**替代方案**：只支持 YAML 会丢失可计算能力；只支持 TS 会让原型与脚本化场景变重。

---

**0.3.0 更新（2026-12-25）**：实际落盘布局（以源码 `state.ts`/`lock.ts`/各命令为准）：
- `state/ports.json`（dev 会话端口租约，随 dev 会话生命周期）、`state/instances.json`（后台 start/stop 与 dev 实例登记，含 `source/pgid/logFile/health` 等）、`state/tasks/`（任务记录，供 status/doctor 用）、`state/release-state-<mode>.json`（各模式已发布版本与 releaseId）；
- `locks/`：`dev.lock`（同一工作区仅一个 dev 会话）、`instances.lock`（start/stop/restart 串行）、`release.lock`（发布串行）等（安装锁如存在以源码为准）；
- `logs/dev/`、`logs/start/`、`logs/build/` 等任务日志；`tmp/`（原子写临时文件等，`doctor --fix=L1` 清理残留）。
- `release-state` 仅非 dev 写入；snapshot 的 dev 构建不写 state、不写 history。`.orkit/` 必须加入 `.gitignore`（`doctor` 会检查）。
---

### D-003 状态目录

**背景**：v0.2 沿用旧项目名使用 `.orchestrator/`，但项目已改名 orkit。

**决策**：状态根统一为 `.orkit/`，布局沿用 v0.2：`state/`、`cache/`、`logs/`、`generated/`、`locks/`、`tmp/`、`run/`。单仓时位于仓库根，多仓时位于工作区根；必须写入对应 `.gitignore`。

**后果**：文档、代码、脚手架、doctor 的路径全部使用 `.orkit/`；不做旧路径兼容（项目尚无外部用户）。

---

### D-004 多仓布局

**决策**：`repos.<id>.path` 指向已有目录（引用），`managed: true` 时由 orkit clone 到 `repos/<id>` 并管理 fetch/checkout。默认引用，避免工具擅自创建目录结构。

**后果**：同一工作区可混合引用与受管仓；`repo sync` 只对受管仓执行写操作。单仓形态下 `repos.self.path = '.'`，不涉及该决策。

---

### D-005 工程标识

**决策**：内部数据结构、任务节点、缓存 key、manifest 一律使用 `repoId/projectId`。CLI 接受 `projectId`，仅当工作区内唯一；歧义时报错并列出候选。

**后果**：单仓下仍需携带 repo 维度（`self`），为将来拆仓保留稳定 key；短名解析集中在一处实现。

---

### D-006 B 层自建深度

**决策**：
- 自建：工作区级工程模型、跨仓依赖边、跨仓缓存 key、任务调度、发布集、生命周期。
- 委托：单个生态内部的依赖解析、编译、打包、文件级增量（Vite、Maven、pnpm）；同仓 JS 任务图可整体委托 turbo/nx，Maven 多模块用 reactor 一次性构建。

**后果**：不复制语言编译器能力；任务级缓存仍归 orkit，以保证跨语言统一语义。适配器只提供命令、输入输出与工具链指纹。

---

### D-007 缓存索引

**背景**：v0.2 设计 `cache/index.sqlite`，但 Node 22 的 `node:sqlite` 仍是实验特性，引入依赖会破坏「零依赖」取向。

**决策**：v1 不建独立索引。缓存条目目录名即 key，`meta.json` 记录 `createdAt` / `lastUsedAt` / 大小，GC 通过扫描目录完成；命中统计写入 `.orkit/state/cache-stats.json`。

**后果**：缓存命中路径无额外 IO；条目数量到万级后再评估 sqlite（P2），不影响 key 语义。

---

### D-008 版本事实源

**决策**：`versions.json` 是默认事实源，单仓放仓库根、多仓放工作区根；工程可用 `release.version` 显式覆盖（原型兼容）。不使用 git tag 作为 v1 的版本来源。

**后果**：版本变更可评审、可 diff；与 CI 的 tag 流程解耦。`release --bump` 只改 `versions.json`，不创建 commit。

---

**0.3.0 更新（2026-12-25）**：发布粒度由工作区 `release.strategy` 决定（CLI `--strategy` 可覆盖）：
- `project`（默认）：逐工程版本化归档，保留旧语义与 `SHA256SUMS`；manifest 现在显式写 `strategy: 'project'`；
- `snapshot`：整仓快照式发布（微前端场景），版本源为根 `package.json.releases`，发布集可按版本 diff 增量，但每次发布**清空重建 outDir**，只归档本次发布集。
release group（多工程共享版本与联合发布）仍只在 Phase 1 规划中，0.3.0 未实现。
---

### D-009 发布粒度

**决策**：默认一个 project 一个发布单元；`release.group` 字段预留，v1 只做校验与提示，不实现多工程共享版本的编排。

**后果**：单仓三工程各自版本、各自发布集；共享版本需求在 Phase 1 评估后再启用 group。

---

**0.3.0 更新（2026-12-25）**：
- **project 策略**保持不变：`versioned`（默认）→ `release/<projectId>/<version>/` + `<projectId>/current -> <version>` + `SHA256SUMS`；`flat` 直接落 `<outDir>/<projectId>/`；dev → `release-dev/`（`release.devOutDir`），自定义模式 → `release.modeDirs[name] ?? release-<name>/`。prod/自定义模式已存在版本目录拒绝覆盖（`VERSION_EXISTS`）；dev 允许覆盖；均不自动 GC（`release.keep` 未执行）。
- **snapshot 策略**（`release.strategy: 'snapshot'`）：dev/prod 及自定义模式**共用 `release.outDir`**（忽略 `devOutDir`/`modeDirs`）；`versioned` 产物落 `<outDir>/<to>/<version>/` 并建 `<to>/current -> <version>`（`to` 含扩展名视为文件型，落 `<to目录>/<version>/<文件名>`，current 在 `<to目录>/current`）；**dev 版本目录恒为 `dev`**，prod 用根 `releases[module]`；`flat` 直接落 `<to>` 无 current。**每次发布清空 outDir 重建**（非 dry-run 且非空时需 `--yes`/`-y`），因此 outDir 只能放生成物，手工文件会被删除且不备份（试点教训，见 D-038）。
- snapshot 元数据：`release-info.json`（`releasedAt/mode/versioned/modules`，兼容 micro-devkit 字段）+ `manifest.json`（含 strategy、各产物 sha256/size）+ 非 dev 的 `history/<releaseId>.json`；**不写 `SHA256SUMS`**（校验和记在 manifest）。
---

### D-010 归档布局

**背景**：原型已验证 `release-dev/<projectId>/<version>/` + `current` 软链；v0.2 的示例写成 `web/1.2.3`，与原型不一致。

**决策**：
- 默认 `versioned`：`release/<projectId>/<version>/`，`release/<projectId>/current` 指向版本目录；回滚只切软链。
- 可选 `flat`：`release/<projectId>/` 直接覆盖，不保留历史，不生成 `current`。
- dev 模式固定写 `release-dev/`，不碰版本，不参与回滚。

**后果**：归档路径不再包含仓库维度（单仓无歧义；多仓下 projectId 仍全局唯一，重名在加载期报错）。发布是「按 project 原子」而非「全局原子」，跨 project 的部分失败通过 manifest 的 `status: partial` 显式暴露。

**替代方案**：`release/<releaseId>/` 全局快照能保证全局原子，但不利于单工程独立回滚与增量发布；原型布局已被实际使用，成本更低。

---

### D-011 部署边界

**决策**：v1 只负责生成部署描述（nginx / systemd / compose）并记录状态；执行限定本机与 SSH；Kubernetes 后置。

**后果**：部署不重新构建，只消费 `release/`；远端只保留版本标记与 manifest 副本。

---

### D-012 密钥来源

**决策**：配置中只允许 `secret://<provider>/<key>` 引用；v1 provider 为 `env` 与 macOS `keychain`，解析结果写入 `generated/env/*.env`（0600），日志与 manifest 一律脱敏。

**后果**：密钥值不进入状态、缓存 key 与归档；CI 注入走环境变量。

---

### D-013 运行图有环

**决策**：构建图与产物图必须无环；运行图允许环，但环上每个 project 必须声明 `runtime.cyclePolicy: 'allow' | 'break'`，未声明即校验失败。

**后果**：循环依赖的服务可以启动，但顺序不确定；`dev` 只保证「无环边」的拓扑顺序，环内并行启动并依赖健康门禁。

---

### D-014 单仓 affected

**决策**：单仓优先使用原生工具的 affected 结果（turbo/nx、Maven `-pl` 变更分析）；无原生结果时用 `git diff --name-only <since>..HEAD` 映射到 project 输入 glob，再做反向依赖闭包。

**后果**：不重复实现语言级变更分析；`--since` 默认 `HEAD~1`，可显式指定 ref。

---

### D-015 单仓与多仓混合

**决策**：允许同一工作区混合引用仓与 `self` 仓；模型不变，只是 `repos` 成员不同。

**后果**：清单、状态、命令都不需要分支；跨仓边一律显式。

---

### D-016 平台支持

**决策**：v1 只保证 macOS / Linux。进程组、信号、软链、`lsof` 探测按 POSIX 实现；Windows 不承诺，遇到时给出明确报错。

**后果**：不引入跨平台抽象层；后续支持 Windows 时再补 `taskkill` 与 junction/hardlink 分支。

---

### D-017 多工作区端口

**决策**：v1 只做机器级**只读**探测（bind 试探 + `lsof` 提示），不做全局注册表；`orkit doctor` 可报告跨工作区冲突。

**后果**：不引入守护进程或机器级状态文件；两个工作区同时开发时，端口顺延可能互相影响，doctor 给出提示。

---

**0.3.0 端口模型更新（对应 D-017）**：R0（`f9b9d25`）已把「共享端口注册表」改为**启动前统一预分配 + 环境注入**：`dev` 在拉起任何进程前为全部选中 runtime 工程分配端口（`fixed` 被占即 `PORT_CONFLICT`；`preferred` 两轮：先保留空闲首选端口，被占者向上扫描 ≤ +100 且不挤占他人；`range` 取范围内空闲），并注入 `PORT`、`ORKIT_SERVICES`（qualifiedId → `{port, role, entryPrefix?, entryPath?, entryUrl?}`）、`ORKIT_BASE_PATH` 等。应用通过 `orkit/dev` 的 `devPort()` 等读取，不再调用 `registerDevApp`/`getLiveDevPort`。启动期发现端口被外部占用（非本 dev 会话的子进程监听，或 stderr 提示 EADDRINUSE）时：释放并重新分配非 fixed 工程、重启它们，默认重试 3 次（`--port-retries 0-20`，0 关闭）；fixed 工程永不重试，直接失败。同一工作区并发 dev 由 `locks/dev.lock` 拒绝；多工作区机器级全局注册表仍为后续（O-5），跨工作区靠实际端口探测避让。详见 D-031、D-032。
---

### D-018 单仓清单位置

**决策**：`orkit.config.ts` 放仓库根并随仓入库；仓库外的清单只作为本地临时用法，不写文档、不进模板。

**后果**：工程、清单、版本、发布窗口同 commit，评审可见。

---

### D-019 与 micro-devkit 关系

**决策（2026-11-20 初版）**：orkit 是独立项目，不依赖、不包装 micro-devkit；复用其已验证的做法（端口注册表三件套、进程组停止、版本 diff、四态体检、归档布局），按新模型重写。

**后果**：micro-devkit 保持现状服务既有消费方；orkit 不背历史配置兼容包袱。

**0.3.0 修订（2026-12-24 确认，R0 落地）**：**放弃对 micro-devkit 配置/接口的兼容层**。已移除 `./micro` 导出、`dev.config.ts` 加载、`.dev/port-registry.json` 读取与 micro 计划路径；native 模型（`runtime.role`、`entryPrefix/entryPath/webDir`、`devPort()/createDevProxies()` 等）是唯一入口。借鉴的做法以 orkit 自身模型重写（端口预分配取代注册表、双发布策略、nginx 渲染对齐等）。**micro-devkit 仓库保留、不删除、不修改其源码**；试点工作区仅在独立分支迁移（见 D-038）。这取代了初版"端口注册表三件套"的沿用表述。

---

### D-020 产物路径模板

**背景**：原型用 `.output/dist_{mode}` 解决同一工程 dev/prod 产物目录不同；真实工作区的配置也按 mode 区分 `from`。

**决策**：`outputs[].path` 与 `release.artifacts[].from` 支持 `{mode}` 占位符，发布/构建时替换为 `dev` / `prod`；不支持其他插值（版本号、环境变量），需要动态路径时用任务命令自行处理。

**后果**：模板替换发生在路径解析阶段，替换后必须是相对路径且位于工程目录内；未使用占位符的路径行为不变。

---

### D-021 发布 manifest

**决策**：`schemaVersion: 1`。`release/manifest.json` 描述**最近一次**发布事实；每次发布另写 `release/history/<releaseId>.json` 留痕（不覆盖）。字段见 [lifecycle-commands.md](lifecycle-commands.md#manifest-v1)。

**后果**：
- `status` 取值 `success` / `partial` / `failed`；部分失败不删除已成功归档，但整体退出码为 1。
- `repos` 记录参与发布的仓库 commit/dirty；单仓只有 `self` 一条。
- `artifacts` 按 project 分组，记录相对路径、大小、sha256。
- 原型 manifest 的 `projects[].dir/type/current` 保留为可选信息，不作为消费契约。

**替代方案**：`release/<releaseId>/manifest.json` 全局快照（v0.2）不利于单工程独立版本；已由 D-010 否决。

---

**0.3.0 更新（2026-12-25）**：manifest 字段扩展：
- 必填/常见：`schemaVersion: 1`、`releaseId`、`mode`、`layout`、`createdAt`、`status`、`configHash`、`versions`（全限定工程 id → 版本，仅成功项）、`repos`、`projects`（`id/version/dir/current?/artifacts[{path,size,sha256}]`）、`failures[{id,code,message}]`、`toolchain`；**`strategy: 'project' | 'snapshot'`**（缺省旧 manifest 视为 project，`doctor` 兼容）。
- **project 策略**：`history/<releaseId>.json` 写入非 dev 模式；`release-state-<mode>.json` 记录 versions；`SHA256SUMS` 仍写在每个版本目录内。
- **snapshot 策略**：manifest 额外带 `strategy: 'snapshot'`；`projects[].current` 记录 current 相对发布根的路径（如 `web/<app>/current`、`jar/current`、`sdk/current`）；artifacts `path` 相对发布根（含 to/version）；`doctor` 按 `project.current` 校验 versioned current 软链。非 dev 同样写 `history/` 与 `release-state-<mode>.json`，dev 不写。另在 `outDir` 根写 `release-info.json`（`{schemaVersion,releasedAt,mode,versioned,modules}`；`modules` 为模块键 → 根 releases 版本）。
- 发布失败语义：缺产物记 `OUTPUT_MISSING`（该模块失败，其余继续 → `partial`，退出 1）；脏仓非 dev 未 `--allow-dirty` 记 `DIRTY_REPO`；下游依赖失败记 `DEPENDENCY_FAILED`；`--fail-fast` 首个失败即停。
---

### D-022 releaseId 格式

**决策**：`YYYYMMDD-HHmmss-<4 位 hex>`（本地时间 + 随机后缀）。原型无后缀，统一补齐以避免同秒并发冲突。

**后果**：可排序、可读、可定位到发布时刻；hex 后缀只用于去重，不携带语义。

---

### D-023 原型代码对齐

**背景**：现有 `bin/`、`src/`（提交 `81a9a6a`）是 release 垂直切片，配置模型（`projects[].dir/type/version/build`）与 v0.2 设计（`repos` / `kind` / `tasks`）不一致。

**决策**：
- 保留该切片作为 release 行为的验证基线，不回退。
- 配置按 [workspace-config-schema.md](workspace-config-schema.md) 迁移；旧字段映射见该文第 10 节。
- manifest 按 D-021 扩展；`release-dev/` 布局保留。
- 未实现命令（plan/build/dev/status/doctor）按 [lifecycle-commands.md](lifecycle-commands.md) 补齐，不复制切片中的临时结构。

**后果**：迁移期间存在短窗口「文档 schema 已定、代码仍读旧字段」；以文档为准，代码跟随。

---

### D-024 命名

**决策**：包名、CLI/binary、配置文件名前缀、状态目录、环境变量前缀统一 `orkit`（`ORKIT_*`）。不再使用 `orchestrator` / `orch`。文档用中文，代码标识符用英文。

**后果**：涉及已发布文档与原型路径的一次性替换；无兼容层。

---

### D-025 JavaScript → TypeScript 迁移

**背景**：已提交的 release 切片（`81a9a6a`）是原生 JavaScript；D-001 已定 Node ≥ 22 + TypeScript ESM、不设构建产物。Phase 0 需要在不丢失已验证行为的前提下统一到 TS。

**决策**：

- **直接重写，不保留双实现**：`packages/orkit/src/**/*.ts` 成为唯一运行时实现；删除旧的 `src/config.js`、`src/fs-utils.js`、`src/release.js` 与旧入口 `bin/orkit.js`。
- **入口只做加载器**：`packages/orkit/bin/orkit.mjs` 仍是无类型依赖的启动器；检测到未开启类型剥离时，以 `node --experimental-strip-types` 重新执行 `packages/orkit/src/cli.ts`。
- **只使用可擦除语法**：strict + `verbatimModuleSyntax` + `allowImportingTsExtensions`；不使用 `enum` / `namespace` / 构造器参数属性，类型导入一律 `import type`，相对导入带 `.ts` 后缀。
- **不引入打包器与运行时依赖**：只使用 Node 内置模块（含 `fs.globSync`）；`tsc --noEmit` 仅做类型检查，不产出 dist。
- **保留的行为契约**：CLI 模式（`dev` / `prod`）、`--dry-run`、`--skip-build`、versioned 归档 + `current` 软链、`release-dev/` 布局、跨工程 partial 继续，全部保持；`release` 仍然是发布主流程。
- **重写的部分**：配置加载与校验（v1 字段 + 旧字段映射）、manifest v1、产物 exclude 改为结果集过滤（不再依赖 glob 回调）、release 接入依赖图 / 状态目录 / 进程锁 / 历史记录。
- **兼容边界**：旧配置字段继续读取并输出弃用告警；旧 manifest（无 `repos` / `layout`）由 `doctor` 识别为旧格式并跳过归档校验，下一次 release 写 v1。

**范围与影响**：

| 对象 | 处理 |
| --- | --- |
| `bin/orkit.js` | 删除，改为 `packages/orkit/bin/orkit.mjs` 启动器 |
| `src/config.js` | 重写为 `packages/orkit/src/config.ts`（v1 + legacy 映射） |
| `src/fs-utils.js` | 重写为 `packages/orkit/src/fs-utils.ts`（新增 SHA256SUMS、exclude 数组、原子写） |
| `src/release.js` | 重写为 `packages/orkit/src/commands/release.ts`（v1 manifest、history、锁、图顺序） |
| release 行为 | 保留，作为回归基线；不复用旧代码 |
| 旧配置 | 继续可用，带弃用警告；一个发布周期后移除 |
| 旧 manifest | 只读兼容，doctor 跳过校验；不迁移历史文件 |

**后果**：切片从「代码基线」降为「行为基线」，git 历史仍可回溯旧实现；新增命令只面向 TS 模型，不再出现 JS/TS 混写。验证方式：`tsc --noEmit`，以及在 `/tmp` 副本上对 blog-platform 执行 `plan` / `status` / `doctor` / `release --dry-run`，对本地 fixture 执行 `install` / `build` / `release` / `dev` / `doctor --fix=L1`。

---

### D-026 模式（mode）允许自定义

**背景**：原实现把 `--mode` 校验为 `dev | prod` 二选一，命令对象也只有 `dev` / `prod` 两个键。实际发布目标不只有生产与开发，常见 `staging`、`canary`、`preview` 等；写死会导致每新增一个环境都要改代码，也无法为不同模式配置不同构建命令与归档目录。

**决策**：

- **模式是数据，不是枚举**：`--mode` 接受 kebab-case 名称（`^[a-z0-9]+(?:-[a-z0-9]+)*$`），默认 `prod`；`dev` / `prod` 保留内置语义，其余按自定义模式处理。
- **命令按模式键覆盖**：`tasks.*` 的命令对象改为 `{ default?: string; [mode: string]: string }`，解析顺序 `command[mode] ?? command.default`。
- **产物占位符通用化**：`outputs[].path` 的 `{mode}` 替换为实际模式名，不再限制 dev/prod。
- **归档目录**：`dev` → `release.devOutDir`；`prod` → `release.outDir`；自定义 → `release.modeDirs[mode]`，未配置时 `<outDir>-<mode>`（如 `release-staging`）。
- **语义**：`dev` 保持可变语义（允许覆盖、不查 dirty、不写 history）；其余模式（含自定义）统一按 prod 的严格语义（dirty 需 `--allow-dirty`、拒绝覆盖版本目录、写 history 与 `state/release-state-<mode>.json`）。
- **状态隔离**：release-state 按模式分文件；`ORKIT_MODE` 注入实际模式名。
- **校验**：模式名必须 kebab-case；`modeDirs` 不允许覆盖 `dev`/`prod`；同一发布集仍不允许混合 `flat` / `versioned`。

**后果**：新增环境不需要改代码，只需传 `--mode` 并按需配置 `modeDirs` 与任务命令；不同模式的归档与发布状态互不覆盖。自定义模式暂不支持「允许覆盖」语义（需要时再引入模式级策略字段）。使用说明见 [modes.md](modes.md)。

---

**0.3.0 更新（2026-12-25）**：模式语义补充：`release --mode=dev` 的 task 命令取 `tasks.build` 的 `dev` 键（无则 `default`），prod 取 `prod` 键等；`--profile` 仅作为环境变量透传（默认等于 mode），不参与模式归档决策；`doctor --mode` 指定校验的归档模式（默认 prod）。**snapshot 策略下 dev/prod 共用 outDir，模式只决定版本目录（dev→`dev`，其他→根 releases 版本）、构建命令/产物来源（`{prod,dev?}` 或 `{mode}`）与是否写发布状态/history（dev 不写）**；project 策略仍按模式隔离目录。详见 [modes.md](modes.md)。
---

### D-027 pnpm monorepo 结构

**背景**：示例需要 `import { defineWorkspace } from 'orkit'` 并直接运行 `orkit` 命令。单包布局下只能靠 `npm link` 或 `file:` 依赖，示例无法「开箱即用」，也不利于后续拆子包。

**决策**：

- 根目录改为 pnpm workspace（`pnpm-workspace.yaml`），核心 CLI 移到 `packages/orkit`。
- `examples/custom-modes`、`examples/single-repo`、`examples/multi-repo` 作为 workspace 包，声明 `"orkit": "workspace:*"`；`pnpm install` 后通过 `node_modules` 链接直接使用 `orkit` 与 `.bin/orkit`。
- 根 `package.json` 只保留脚本（`orkit`、`typecheck`、`example:*`），不发布；包内继续 `exports: { ".": "./src/index.ts" }`、`bin: { orkit: "./bin/orkit.mjs" }`，仍无构建产物。
- 提交 `pnpm-lock.yaml`；`node_modules`、`.orkit`、`release*` 不入库。
- CLI 路径由 `bin/orkit.mjs` / `src/**` 变为 `packages/orkit/bin/orkit.mjs` / `packages/orkit/src/**`；根脚本 `pnpm orkit ...` 转发到该入口。

**后果**：

- 示例无需 link 即可 `import { defineWorkspace } from 'orkit'` 和运行 `orkit`；新增示例只需加入 workspace 并声明 `workspace:*`。
- 文档与脚本中的路径需同步到 `packages/orkit`；外部工作区仍通过 `file:` 依赖或 `npm link` 使用本包。
- 开发前需执行一次 `pnpm install`；类型检查由包内 `typescript` 提供（`pnpm typecheck`）。

**替代方案**：保持单包 + `file:` 依赖，示例要额外安装且 bin 链接不稳定；改用 npm workspaces，链接与过滤能力弱于 pnpm，故不采用。

---

### D-028 版本来源与 `--bump`

**背景**：Node 工程天然在 `package.json` 维护 `version`。只有 `versions.json` 会导致同一版本要在两处手改，容易漂移；而 `--bump` 原先未实现。

**决策**：

- **版本读取顺序**：`release.version` > `versions.json` > 工程根 `package.json` 的 `version`（仅 Node 包：`vite-app` / `node-lib` / `script` 且存在 `package.json`）。
- **`--bump patch|minor|major`**：
  - 对发布集（或 `--project` 选中的工程）计算新版本；
  - Node 包更新工程根 `package.json` 的 `version`；
  - `versions.json` 存在时同步更新对应键；
  - 没有 `versions.json` 时只有 Node 包可 bump（只改 `package.json`）；非 Node 工程必须先提供 `versions.json`，否则报版本缺失。
- **限制**：`release.version` 显式固定时拒绝 bump（避免“改了文件但发布仍用固定版本”）；`--dry-run` 只打印计划不写文件；脏仓检查在写文件之前，被 dirty 拦截的工程不 bump。
- **不做**：不自动 commit / tag，不修改 lockfile，不处理 prerelease 的递增语义（bump 时先按 semver 数值段递增）。

**后果**：Node 工程可以只维护 `package.json`；需要跨语言统一版本时继续使用 `versions.json`，两者在 bump 时保持一致。版本文件变更会留在工作区，交由用户评审与提交。

---

**0.3.0 更新（2026-12-25，P0-7 时点；其中 snapshot 限制已由下方 D-040 更新取代）**：版本与 `--bump` 现状：`--bump patch|minor|major` 仅适用于 **project 策略**（同步 Node `package.json` 版本与已有 `versions.json`；`release.version` 固定时拒绝 bump；`--dry-run` 不写文件；不自动 commit/tag）。**snapshot 策略当时暂不支持 `--bump`**：会报 `UsageError`（"snapshot 策略暂不支持 --bump；请直接更新根 package.json 的 releases（或用 --force 全量发布）"）——该限制已被 `a1e29b8` 取代，见下。snapshot 的版本唯一来源是根 `package.json.releases[module]`（`release.module` 映射；缺失/非 semver → `VERSION_MISSING`）。

**0.3.0 更新（2026-12-25，D-040）**：**snapshot 现已支持 `--bump patch|minor|major`**，此前“snapshot 策略暂不支持 --bump”的 `UsageError` 报错被取代（`a1e29b8`）。project `--bump` 语义不变（`versions.json`/Node `package.json`；`release.version` 固定 → `VERSION_PINNED`）。snapshot `--bump` 的作用范围是参与工程（全部启用工程或 `--project` 选中的启用工程）：对根 `package.json` 的 `releases[module]` 做 semver 数值段递增（不保留 prerelease），非 dry-run 时改写根 `package.json` 的 `releases[module]`（保持其它字段，**不自动 commit**），并以新版本全量发布这些参与工程（bump 时 targets = 全部参与工程，不走版本 diff；`release-info.modules`、manifest `versions`/`projects`、`current`、`release-state` 均用新版本）。`--bump --dry-run` 只预览，不写 `package.json`；非 dev 脏仓且未 `--allow-dirty` 时被 `DIRTY_REPO` 拦截的工程不写 bump；`--mode=dev` 允许 bump（改根 `releases`，产物目录仍 `dev`，不写 state/history）；非法 `--bump` 值报 `UsageError`。其余版本来源规则（根 `releases[module]` 缺失/非 semver → `VERSION_MISSING`）不变。详见 D-040。
---

### D-029 npm 发布

**背景**：需要把 CLI 发布到 npm。原方案是「无构建产物、直接运行 `src/**/*.ts`」，但 Node 拒绝为 `node_modules` 下的 `.ts` 剥离类型（`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`，已在 Node 22.12 实测），原样发布源码在消费端不可用。同时 npm 上的 `orkit`、`orkit-cli`、`@orkit/cli` 均已被占用，裸名无法发布。D-001 已预留「将来发包只补 dist 构建，API 不变」的路径。

**决策**：

- **包名**：npm 包为 `orkit`，bin 仍为 `orkit`；示例的 workspace 依赖键与 `orkit.config.ts` 导入同步改为 `orkit`。本地目录、命令名、配置前缀、状态目录仍为 `orkit`（补充 D-024）。
- **构建产物**：新增 `packages/orkit/tsconfig.build.json` 与 `scripts/build-publish.mjs`。tsc 输出 `dist/`（JS + `.d.ts`，`rewriteRelativeImportExtensions` 把 `.ts` 相对导入重写为 `.js`），并组装 `publish/`（`dist/` + `bin/` + 精简 `package.json`）。`dist/`、`publish/` 不入库。
- **发布路径**：源 `package.json` 的 `exports` 仍指向 `./src/index.ts`，本地开发与 workspace 解析不变；发布清单的 `exports` 指向 `./dist/*`，并配置 `publishConfig.directory: "publish"`、`publishConfig.access: "public"`。
- **启动器**：`bin/orkit.mjs` 按「存在 `src/cli.ts` 用源码，否则用 `dist/cli.js`」选择入口，发布包只有 dist。
- **流水线（历史设计）**：早期 `.github/workflows/publish.yml`，push `v*` tag 触发，`workflow_dispatch` 默认 dry-run；依赖 `NPM_TOKEN` secret，工作流权限只需 `contents: read`。2026-12-30 起 `publish.yml` 已删除，由 `package.yml` 在 tag 发布时按 `NPM_TOKEN` 条件执行 `npm publish`（见 D-043）。

**后果**：

- 本地开发仍是零构建：`pnpm orkit ...`、示例 `workspace:*` 引用行为不变。
- 发布闭包只含 `dist` 与 `bin`，不携带 `src`、devDependencies、workspace 字段。
- 包名带 scope，首次发布要求账号拥有 `orkit` 的发布权限；换 scope 时需要同步改 `packages/orkit/package.json` 与示例依赖键。

**替代方案**：继续发布 TS 源码——消费端会被 `node_modules` 类型剥离限制拦截，不可行；保持私有——不满足发布需求。

---

**0.3.0 更新（2026-12-25）**：**npm 发布工程（P0-0）按用户决定暂缓**（2026-12-24："版本不着急，现在还没发不到 npm 上面，优先功能"）。当前事实：
- 包版本 `0.3.0-beta.1`、`license: MIT`、`exports: { ".": "./src/index.ts", "./dev": "./src/dev-helper.ts" }`；`pnpm test` 105/105（2026-12-25 `a1e29b8` 后；P0-7 时点为 54/54）、`pnpm typecheck` 通过；
- `pnpm build:publish` 本地可组装 `packages/orkit/publish/`（dist 62 项，含 `./dev` 导出；`publish/`、`dist/` 为 gitignore 构建产物）；试点工作区以本地打包产物 `file:` 引用并实测可用；
- 早期 `publish.yml` 草稿（2026-12-30 已删除并由 `package.yml` 取代，见 D-043）；当时尚未打 tag、尚未发布到 npm、未做 `npm pack` + 临时消费者安装验证、未写发布方式/CI 收尾与 npm token 配置；CHANGELOG 仅为本轮新增草稿；
- 目标节奏：`0.3.0-beta.1 → 0.3.0`（先内部/试点验证，再决定发布工程）。发布方式（`npm publish ./publish` 或 `publishConfig.directory`）与 CI/tag/npm 发布留待 P0-0。
---

### D-030 放弃 micro-devkit 兼容层

**日期**：2026-12-24 确认；R0 提交 `f9b9d25` 落地。**状态**：✅ 已生效。

**背景**：orkit 定位为通用 npm 包（多项目复用），micro-devkit 只是早期消费者的旧实现；为其保留 `./micro`、旧 `dev.config.ts` 加载、端口注册表与兼容错误码会增加长期包袱。用户确认：**兼容性放弃**；micro-devkit 是历史私有项目，不删除其源码。

**决策**：删除 `packages/orkit/src/micro/*`、`./micro` 导出、旧 `dev.config.ts` 加载与 `.dev/port-registry.json` 读取、旧 `micro plan` 路径；仅保留 orkit 自身旧配置字段（`dir/type/version/build/release:boolean`）的弃用映射与告警（与 micro 无关）。原生模型是唯一入口。试点工作区在独立分支迁移（D-038），`dev.config.ts` 仅作为历史文件在试点分支删除。

**影响**：旧 `pnpm dev`（micro-devkit 注册表链路）和直接依赖 `orkit/micro` 的代码不再可用；迁移按原生模型重写配置（见 D-031）。micro-devkit 仓库（`master`）保持原状、未改源码、未删除。

---

### D-031 原生微前端模型

**日期**：2026-12-24（R0）。**状态**：✅ 已生效。

**决策**：
- 工程 `runtime.role: 'master' | 'micro'`；工作区**最多一个 master**（多个报 `MICRO_MASTER_MULTIPLE`）。微应用必填 `entryPrefix`（`/x` 形式、无尾斜杠、全局唯一；重复 `MICRO_ENTRY_PREFIX_DUPLICATE`）与 `entryPath`（`/...`）；微应用需能解析到唯一 master（显式 `entryProject` 或工作区唯一 master；无法确定/指向非 master 报 `MICRO_ENTRY_PROJECT`）；`webDir`（相对 webRoot 的静态目录名）供 nginx/归档约定使用，缺省时基座/微应用分别按 NOTE 回退或跳过（`orkit nginx`：无任何 master 报 `MICRO_MASTER_MISSING`）。
- 浏览器入口 = 基座地址 + `entryPath`；`dev` 只选微应用时自动补齐其 `entryProject`（`expandWithEntryProjects`），`--project` 显式选择亦然。
- 启动前注入 `PORT`、`ORKIT_SERVICES`（JSON：qualifiedId → `{port, role: 'master'|'micro'|'service', entryPrefix?, entryPath?, entryUrl?}`）、`ORKIT_BASE_PATH`（有基座时）、`ORKIT_MODE/PROFILE/PROJECT` 等。
- `orkit/dev` helper（`src/dev-helper.ts`，发布导出 `./dev`）：`devPort()`、`devServices()`、`devService(idOrRole)`、`createDevProxies(services?, {changeOrigin?, ws?})`（微应用 `entryPrefix` → `http://127.0.0.1:<port>`，默认 changeOrigin/ws 为 true）、`isOrkitDev()`、`parseDevServices()`；**只读环境变量**，非 orkit 环境下安全回退（undefined/空），不依赖 orkit 运行时。
- `orkit micro plan`：原生只读，列出 master/micro 工程、计划端口（preferred/fixed/range 起点）、live 租约、入口；无微前端工程报 `MICRO_APPS_MISSING`。
- `dev` 地址表含 PROJECT/ROLE/PORT/HEALTH/ENTRY/PID/LOG；`--open` 打开基座；`--json` 先输出地址 JSON 后保持运行；会话锁 `locks/dev.lock`；Ctrl+C 组 SIGINT → 6s → SIGKILL，退出 130。

**影响**：微应用接入需在 vite 配置读取 `devPort()`/`devService()`，并用 `createDevProxies()`（基座）或自己的代理；`registerDevApp`/`getLiveDevPort`/`createMicroAppProxies` 已移除。

---

### D-032 端口预分配与启动冲突重试

**日期**：2026-12-24。**状态**：✅ 已生效；实现 `src/dev-runtime.ts` / `src/health.ts` / `commands/dev.ts`，单测 `test/dev-runtime.test.ts`（18 项）。

**决策**：
- 端口声明 `runtime.port`：`{ fixed: number }`（占用即 `PORT_CONFLICT`，不重试）、`{ preferred: number }`、`{ range: [start, end] }`。
- 分配在 spawn 前完成，两轮：第一轮为 preferred 工程保留其空闲首选端口，被占者进入第二轮向上扫描（跨度 ≤ +100，不挤占已保留端口）；fixed 先校验；master 先于 micro；失败报 `PORT_CONFLICT`（固定/范围无可用）。无持久端口注册表；`.orkit/state/ports.json` 仅记录活跃 dev 会话租约供 `micro plan`/`status`/doctor 观察与清理。
- 启动期冲突：子进程退出/日志出现 EADDRINUSE（或端口被非本会话子进程监听）时，释放并重新分配**非 fixed** 工程并重启（含受影响下游），保留仍健康的 fixed 实例；默认重试 **3** 次（`--port-retries 0-20`，0 关闭）；fixed 永不重试；重试耗尽/非冲突失败 → `DEV_EXITED`/`HEALTH_TIMEOUT` 退出 1。`start` 无 bind-time 重试（固定分配即用）。

**影响**：应用必须监听注入的 `PORT`（或 vite 配置读 `process.env.PORT` 并 `strictPort`）；不读取 `PORT` 的应用会监听自身默认端口，导致地址表与实际不符——迁移时需改应用配置（试点工作区与 blog-platform 已改）。

---

### D-033 后台常驻生命周期（start / stop / restart）

**日期**：2026-12-24（`8ae9878`）。**状态**：✅ 已生效；实现 `commands/{start,stop,restart}.ts`、`process-info.ts`、`instance-ops.ts`；测试 `process-info.test.ts` 等。

**决策**：
- `start [--project] [--skip-build] [--force] [--json]`：detached 后台启动并写入 `.orkit/logs/start/<repo>__<project>.log`，健康检查通过后返回 0；幂等 `already-running`；显式 `tasks.start` 且存在 build 命令时默认先构建（`--skip-build` 复用产物；隐式回退 `tasks.dev` 时不在 start 外层重复构建）；`--force` 先停旧后台实例再启；**不抢占 dev 会话实例**（dev 运行中：普通为 already-running；`--force` 报错提示到 dev 会话 Ctrl+C，绝不发信号）；失败清理记录并退出 1（`START_FAILED`）。JSON `entries[{projectId,status,pid?,port?,log?,reason?}] + counts{started,alreadyRunning,failed}`。
- 实例记录（`.orkit/state/instances.json`）扩展 `source: 'dev'|'start'|'external'`、`mode`、`logFile`、`pgid`、`psLstart`、`psCommand`；`ps` 可用时按 pgid/lstart/command 判定 active/exited/mismatch，受限环境降级为 pid-alive。
- `stop [--project] [--force] [--json]`：只处理 `source=start` 实例；`source=dev` → `skipped`（不发信号）；已退出 → `cleaned`；身份不匹配 → `refused`；声明 `tasks.stop` 且非 `--force` 时先执行任务再等 6s；否则对进程组 SIGTERM → 6s → SIGKILL → 2s；结果 `stopped/killed/cleaned/skipped/refused/failed` 与 counts；清理实例与租约；有 refused/failed 退出 1（`STOP_FAILED`）。
- `restart`：先 stop 再 start；stop 非 0 中止；参数 `--skip-build/--force/--project/--json`。`start/stop/restart` 用 `locks/instances.lock` 串行；崩溃/被 kill 的实例由 `stop` 清理（`cleaned`）；`doctor --fix=L1` 清理陈旧租约/锁/tmp。
- 健壮性注意：`ps`/`lsof` 不可用（如受限沙箱）时身份校验与端口归属探测降级，可能无法区分陈旧 PID 复用。

---

### D-034 双发布策略（project / snapshot）

**日期**：2026-12-24（`032ebff`、`3330141`、`cfac771`）。**状态**：✅ 已生效；测试 `test/snapshot-release.test.ts`（8+1 项）等。

**决策**：工作区 `release.strategy: 'project' | 'snapshot'`（默认 `project`；CLI `--strategy` 覆盖）。
- **project**：保留既有逐工程版本化流程与 `SHA256SUMS`；manifest 显式写 `strategy: 'project'`；`--bump` 语义见 D-028。
- **snapshot**（微前端整仓快照，对齐 micro-devkit release 语义）：
  - 版本源：根 `package.json.releases[module]`（semver）；`release.module` 默认工程 id、映射唯一（重复 `SNAPSHOT_MODULE_DUPLICATE`）；`release.enabled !== false` 的工程均参与（无 artifacts 加载期 `SNAPSHOT_ARTIFACTS_MISSING`）。新增只构建的 `sdk` 类工程（kind script、无 runtime、tasks.build、artifacts）承载 Maven SDK jar。
  - 发布集：`--project` 显式 → 选中启用工程；否则 dev → 全部；`--force` → 全部；否则 **版本 diff**（根 releases 版本 vs `.orkit/state/release-state-<mode>.json` 的 `versions[qualifiedId]`，不同或从未发布 → 发布）。无变化 → `noop`（`data.status='noop'`，exit 0，不触碰 outDir）。
  - 归档：每次**清空重建 `outDir`**（`release.outDir`；非 dry-run、非空且未 `--yes`/`-y` → `UsageError` 退出 2；首建或空目录免确认）；`versioned`：`<to>/<version>/…` + `<to>/current -> <version>`（dev 版本目录 `dev`；`to` 文件型规则见 D-010）；`flat` 直接落 `<to>`。
  - 构建：命令 `tasks.build[mode]`（`command[mode] ?? command.default`；缺失 → `BUILD_FAILED`），**cwd = 仓库根**（`project.repoPath`，`runTask` 的 `cwd` 覆盖优先于任务级 `tasks.build.cwd`）；`--skip-build` 跳过。
  - 产物规则 `release.artifacts[{from,to,exclude?}]`：`from` 相对仓库根；字符串替换 `{mode}`，或对象 `{prod, dev?, [mode]?}`（缺失 mode 回退 prod）；含 `*` 仅基名通配（如 `client-sdk-*.jar`），按文件名子串排除 `exclude`，字典序取最大；无 `*` 时文件/目录必须存在，目录递归拷贝（exclude 不作用于目录内容）；缺产物 → 该模块 `OUTPUT_MISSING`（默认失败，其余继续 → `partial`，exit 1，`RELEASE_FAILED`）。
  - 脏仓检查只针对非 dev（`--allow-dirty` 放行）；`--fail-fast` 首败即停；依赖失败下游 `DEPENDENCY_FAILED`。
  - 元数据：`release-info.json`（`{schemaVersion,releasedAt,mode,versioned,modules}`；modules 为**模块键**→根 releases 版本，dev 也记版本号）；`manifest.json`（`strategy:'snapshot'`、versions 仅成功项、artifacts 相对 outDir 含 to/version、sha256/size、repos、failures、toolchain）；非 dev 写 `history/<id>.json` 与 `release-state-<mode>.json`（versions 合并）；**dev 不写 history/state**，结束提示改回 prod 刷新 current。`--dry-run` 打印模块/版本/构建/归档目标且不要求 `--yes`；`--bump` 在 P0-4 时点报错（已由 D-040 取代：现已支持，见下）；`--json` 形状见 user-guide。
  - 风险/边界：清空语义会删除 outDir 内未声明文件（手工产物不应放入 release/；迁移前整目录备份）。`--overwrite`/`--no-cache` 不适用于 snapshot；无 `--allow-missing-artifact`（缺产物即失败）。

---

**2026-12-25 更新（D-040，`a1e29b8`）**：snapshot 现已支持 `--bump patch|minor|major`（之前报 `UsageError`；`3330141` 时的限制被取代）：参与工程的新版本 = `bumpVersion(releases[module], type)`（semver 数值段递增，不保留 prerelease），非 dry-run 自动改写根 `package.json` 的 `releases[module]`（不自动 commit，保持其它字段），并以新版本**全量发布全部参与工程**（统一 `--bump` 时全部参与模块都升版 → targets 全量；逐模块矩阵时只升被选模块，见 D-040 决策段；`release-info.modules`、manifest `versions`/`projects`、`current`、`release-state` 均用新版本）；`--bump --dry-run` 仅预览（`bumps` 与带 `previousVersion/version/bumped` 的 targets）；非 dev 脏仓未 `--allow-dirty` 时被 `DIRTY_REPO` 拦截的工程不写 bump；`--mode=dev` 允许 bump（改根 releases、产物目录仍 `dev`、不写 state/history）。清空确认在真实 TTY 下交互化：非 dry-run、非空 `outDir`、未给 `--yes` 时在版本选择后询问 `[y/N]`，回车/N 取消（退出码 130、`RELEASE_CANCELLED`、不写 bump/不动文件），y 继续（等效 `--yes`）；非交互仍需 `--yes`（否则 `UsageError` 退出 2），`--dry-run` 与仅打包不询问。**仅打包（`--pack-only`）是独立于版本与发布状态的能力**：两策略均可用，不读/校验/要求版本，不写版本文件、不写 release-state/history/release-info、不动 `current`、不触碰正式发布产物、不做脏仓检查；flat 产物写入 `<release.packOutDir>/<releaseId>/`（默认 `release/packages/<releaseId>/`，D-041 起与正式发布共用 `release/` 根、清空时保留）或 `--pack-dir`，写 `packOnly:true` 的 pack manifest（无 `versions`/`layout`/`current`）。TTY 交互菜单（`--no-prompt`/`--json`/`CI`/非 TTY 关闭）、`--yes` 不跳过菜单与清空确认细节见 D-040。

---

### D-035 nginx 配置生成

**日期**：2026-12-24（`6bc1f2f`）。**状态**：✅ 已生效（只生成配置，不部署）；测试 `test/nginx.test.ts`（5 项）。

**决策**：
- 顶层 `nginx` 配置：`webRoot`（必填绝对路径、不含 `..`）、`listen`（默认 80）、`serverName`（默认 `_`）、`apiUpstream`、`apiPrefix`（默认 `/api`）、`directProxyPrefixes`、`clientMaxBodySize`（默认 `100m`）、`proxyReadTimeoutSeconds`（默认 600）、`websocketRoutes[{path, upstream, stripPrefix? 默认 true, readTimeoutSeconds? 默认 3600, accessLog? 默认 false}]`；未知字段 `UNKNOWN_FIELD`，其余非法 `NGINX_CONFIG`（加载期退出 2）。声明 `nginx` 段则 `webRoot` 加载期必填；整段可省、由 `--web-root` 提供。
- `orkit nginx [--web-root <abs>] [--layout flat|versioned] [--listen <port>] [--server-name <name>] [--out <path>] [--stdout] [--json]`：默认写 `deploy/nginx.conf`（相对工作区根）；`--layout` 默认取 `release.layout`（versioned → 各 `webDir` 下 `current` 软链；flat → 无 current）；`--stdout` 仅输出配置；只读配置与状态，不依赖发布策略（project/snapshot 均可）。
- 渲染（`src/deploy/nginx.ts`）：基座（唯一 master，`webDir` 缺省用工程 id 并 NOTE）→ `root <webRoot>/<webDir>[/current]`、`location / try_files $uri $uri/ /index.html`、`= /index.html` no-cache；微应用（声明顺序）→ `location ^~ <entryPrefix>/` alias `<webRoot>/<webDir>[/current]/` + SPA 回退 `<entryPrefix>/index.html` + `= <entryPrefix>/index.html` no-cache（缺 webDir 的微应用 NOTE 并跳过）；API：`client_max_body_size` + `location ^~ <apiPrefix>/ { proxy_pass <upstream>/; … }`（移除前缀）+ 每个 `directProxyPrefixes` `proxy_pass <upstream>;`（保留原路径），公共代理头（HTTP/1.1、Host/X-Real-IP/X-Forwarded-*、buffering off、30s connect、send/read 超时）；WS：`proxy_pass <upstream>[/]`（stripPrefix=true 带尾斜杠）、Upgrade/Connection、proxy_buffering off、`access_log off`（accessLog === true 时不写）；末尾静态资源长缓存正则（js/css/字体/图片 30d immutable）。
- 对齐与偏差：与 micro-devkit `devkit-nginx` 在相同参数下**正文逐字节一致**（含 WebSocket 路由；仅头注释工具名/时间戳不同）。试点中从原生配置移除了不再使用的 WebSocket 路由并重新生成 `deploy/nginx.conf`，因此与旧输出差一个 WS 块属预期。nginx 实际 `nginx -t`/reload/同步服务器不在本命令范围（试点未执行部署验证）。

---

### D-036 多语言任务覆盖与 maven-module 默认命令

**日期**：2026-12-24（`9438762`）。**状态**：✅ 已生效（部分字段仍仅解析）；测试 `test/tasks.test.ts`（4 项）。

**决策**：
- `tasks.<name>` 对象（`{ command, … }`）的有效字段：`command`、`cwd`（相对工程根解析，或绝对路径）、`env`（`EnvMap`：string|number|boolean|null；null 删除）、`timeoutMs`（正数毫秒，传给子进程执行器 SIGTERM→5s→SIGKILL）。优先级：调用方 options（`cwd`/`env`/`timeoutMs`）> 任务覆盖 > 工程默认；env 合并：`process.env` → `env.defaults` → 任务 env → 调用方注入 env（dev/start 的 PORT 等最高）。
- **生效范围**：`resolveTaskExecution` 仅由 `runTask` 调用 → `install`、`build`、`stop` 的 `tasks.stop`、`release`/snapshot 的构建、`start` 的启动前构建。**`dev`/`start` 的常驻进程仍以工程根为 cwd、用 `buildTaskEnv` 注入 env，不读取任务级 `cwd/env/timeoutMs`**（其 `command` 正常解析）。`inputs/outputs/cache/retry/concurrencyGroup` 仍只解析/校验、不生效。
- 校验：`PROJECT_TASKS`（加载期退出 2）：command 类型/空、按模式命令表值非字符串、cwd 非非空字符串、env 非对象/值非法、timeoutMs 非正数。
- `maven-module` 默认命令：`build` 仍 `mvn -B -DskipTests package`；新增 `dev`/`start` 默认 `mvn -B -DskipTests spring-boot:run`（面向单模块 Spring Boot）；`install` 仍无默认（跳过）。多模块聚合工程用 `tasks.start` 覆盖（如 blog-platform `java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev`）。注意 `resolveCommand` 中 kind 默认命令先于 `tasks.start` 回退：只配 `tasks.start` 时 `start` 用覆盖命令而 `dev` 仍解析为 `spring-boot:run`；需要前台 dev 的工程应显式写 `tasks.dev`。
- 验证：blog-platform 已迁 v1（新增 `orkit.config.ts`、`versions.json`，备份在 `/tmp/blog-platform-p06-backup-20261224-170813`，旧归档移到 `/tmp/blog-platform-legacy-release-20261224-175504`），回归 build（Maven jar 65,759,579 字节 / admin 54s / web 12s）、dev（5173 被外部占用 → admin 5174、web 顺延 5175；Ctrl+C 130）、start/status/stop（前端后台）、release dev/prod（manifest strategy project，admin 136 / web 60 / server 1 产物；doctor 体检通过）、Spring jar 后台启停（dev profile，约 24s 就绪，9002 释放）。未在 blog-platform 重跑 `install` 与单独 `restart`。

---

### D-037 版本、许可与发布节奏

**日期**：2026-12-24/25。**状态**：✅ 已确认；P0-0 ⏸ 暂缓。

**决策**：包版本先以 `0.3.0-beta.1` 推进开发（目标 `0.3.0`）；许可证 **MIT**（仓库已含 LICENSE）；运行基线 **Node ≥ 22.12**；**暂不发布到 npm**：不投入 P0-0（发布方式、CI、tag、npm token、`npm pack` 验证、CHANGELOG 发布日、版本号发布节奏）直至功能收尾，由用户决定何时发。版本号在未发布期间不变更。发布相关脚本保留现状（`pnpm build:publish` 可用，供 `file:` 消费者/试点）。

---

### D-038 验收基线与试点验证

**日期**：2026-12-25。**状态**：✅ 已完成（试点分支未合并 main）。

**决策/事实**：
- 以 `requirements-baseline.md` 作为 P0 功能与验收基线；在**独立分支**完成微前端工作区整链试点，不修改 `main` 与 micro-devkit 源码；是否合并由用户决定。试点覆盖原生 `orkit.config.ts`（`snapshot` 发布与 `nginx` 段）、`micro plan`、`plan`、`orkit dev` 整链（后端健康 → 基座 → 微应用，地址表与入口可用，Ctrl+C 退出 130 并清理）、snapshot 的 prod/dev/恢复 prod/noop、`nginx` 重新生成与 `doctor` 体检。
- **发现并修复的缺陷**：`doctor` 对 versioned `current` 校验硬编码 project 布局路径，snapshot 归档误报多个 WARN；修复为 snapshot 使用 `manifest.projects[].current`，新增 fixture 回归测试；`pnpm test`、`pnpm typecheck` 通过，试点工作区 `pnpm run doctor` 体检通过（0 错误 0 警告）。
- **教训与遗留**：snapshot 清空 `outDir` 重建时，旧 `release/` 中未在配置中声明的**手工文件**被删除且未做整目录备份（发布前仅记录清单与 `release-info.json` 副本）；`outDir` 只应放生成物，手工产物应移出或声明为模块 artifact，迁移/重发前应整目录备份。旧 micro-devkit 归档与旧 `deploy/nginx.conf` 早于配置变更、不能作为当前发布基线；不再使用的 `websocketRoutes` 应从配置移除后重新生成。未合并 `main`、未部署、未 `nginx -t`；`pnpm doctor` 会命中 pnpm 内置命令（用 `pnpm run doctor`/`pnpm exec orkit doctor`）；`release:pack`/`--skip-build`、`start`/`stop`/`restart` 未在试点工作区单独实跑；`flat` 归档布局仍无单测。

**2026-12-25 后续（未改试点结论）**：试点当时的测试数与构建产物规模为历史实测，当前测试数与 dist 项数以文末验证快照为准。当日仅对试点工作区做了**只读 dry-run 交互预览**（多模块预览，RC 0；`package.json` 与 `release/` 未改），**未实际 bump 或发布**；试点分支仍未合并 `main`、未部署。

---

### D-039 文档分层与事实源

**日期**：2026-12-25。**状态**：✅ 已生效（P0-7）。

**决策**：现状与行为以 **user-guide.md**（使用手册，含全部命令/字段/限制/FAQ）、**release-0.3.0.md**（范围/进度/决策/验收）、**requirements-baseline.md**（验收基线与实测数据）为准；**decisions.md**（本文）记录架构与接口决策；`design.md`、`workspace-config-schema.md`、`lifecycle-commands.md`、`modes.md` 同步到 0.3.0 现状并对未实现部分标注规划；`task-graph-and-cache.md` 为 Phase 1 设计稿（未实现）；兼容层历史清单为历史参考（已废弃）。新增/变更功能时同步更新 user-guide、release 进度、baseline 与对应参考文档；ADR 只在影响架构/接口时新增。

---

### D-040 发布交互（版本选择/清空确认）与仅打包（pack-only）/ snapshot --bump

**日期**：2026-12-25（`a1e29b8`）。**状态**：✅ 已生效；包版本仍 `0.3.0-beta.1`（未发布 npm，P0-0 暂缓）。

**背景**：用户要求发版时提供 interactive 选择 patch/minor/major（而不是每次手改版本或只能显式 `--bump`），并支持“不需要版本号、只想打包”的场景。原实现中 `release` 只能非交互地按现有版本发布或显式 `--bump`；snapshot 的 `--bump` 直接报 `UsageError`（`3330141` 时的限制）；清空 `outDir` 只能预先给 `--yes`；`--mode=dev` 或 `--force` 仍会改 `current`/写状态，无法满足“纯打包”。

**决策**：
- **交互式版本选择（`release`，仅真实 TTY；`a1e29b8` 引入，2026-12-25 二次修订为逐模块矩阵）**：仅当 `stdin.isTTY && stdout.isTTY`，且非 `--json`、非 `CI`、非 `--no-prompt`、未显式给 `--bump`/`--pack-only` 时，在发布前进入两层交互（raw mode 键盘：`↑`/`↓` 或 `j`/`k` 移动 `❯` 反显高亮，`Enter` 确认，数字快选，`q`/`Esc`/`Ctrl+C` 取消；结束还原 raw mode）。
  - **① 顶层菜单（7 项）**：`1) 逐模块选择…`（默认高亮）、`2) 全部模块统一 patch`、`3) 全部模块统一 minor`、`4) 全部模块统一 major`、`5) 不升版本（按当前声明版本发布）`、`6) 仅打包`、`7) 取消发布`。逐模块列出当前版本与 `patch/minor/major` 预览（`→ patch x / minor y / major z`；project 策略下 `release.version` 固定的工程标为固定、不能升级）。
  - **② 逐模块矩阵（选 1）**：每行一个模块，显示 `当前版本 → 升级后版本 [级别]`；`↑`/`↓` 选模块，`1` patch / `2` minor / `3` major / `0` 不升（只作用于高亮行，**不同模块可不同级别**），`p` 仅打包，`Enter` 确认，`q`/`Esc` 取消；`release.version` 固定的工程不可设级别。测试 fake 等无键盘 IO 回退文本问答（1–6 统一级别、空回车 = 4、非法重问）。
  - 选级别（统一或逐模块）会**自动改写版本文件**（project：`versions.json` 与 Node 工程 `package.json`；snapshot：根 `package.json` 的 `releases[module]`）并按新版本发布；**不自动 commit**；**只有设了级别的模块被升版并进入本次发布集**（snapshot `targets = bumpedIds ∪ 版本 diff 命中项`；`--force`/`--project`/`dev` 仍全量；project 本次 `participants` 收窄为被选升级的工程）。全部不升 = 原「不升版本」行为（project 按当前版本发布；snapshot 无变化 → noop）。
  - `5) 不升版本`：按当前声明版本发布（原行为）。`6) 仅打包`：进入仅打包（见下）。`7) 取消发布` / `q` / `Esc` / Ctrl+C / EOF：退出码 **130**、错误码 `RELEASE_CANCELLED`、消息「已取消发布：未修改任何文件」，不修改任何文件。
  - `--yes` 只确认清空，不跳过版本菜单；`--no-prompt` 禁用交互（TTY 下也走非交互路径）；`--json`、非 TTY、`CI` 永不提示。
- **snapshot 清空确认交互化**：真实 TTY、非 dry-run、`outDir` 非空、未给 `--yes` 时，在版本选择完成（顶层 2–5、或逐模块矩阵 Enter）之后询问 `snapshot 发布将清空并重建 <outDir>（其中未声明的手工文件也会被删除且不备份；仅打包目录 packages/ 会保留）；确认继续？ [y/N]`；回车/N → 取消（退出码 130、`RELEASE_CANCELLED`；不写 bump、不动文件）；`y` → 继续（等效 `--yes`）。非交互仍需 `--yes`，否则 `UsageError` 退出 2；`--dry-run` 不询问；顶层 6 / 矩阵 `p` 仅打包不询问。
- **snapshot `--bump patch|minor|major` 现已支持**（取代之前报 `UsageError` 的限制；`3330141` 时的旧限制不再适用）：对参与工程（全部启用工程，或 `--project` 选中的启用工程）计算 `bumpVersion(releases[module], type)`（semver 数值段递增，不保留 prerelease），非 dry-run 时自动改写根 `package.json` 的 `releases[module]`（不自动 commit，保持其它字段），并以新版本**全量发布这些参与工程**（bump 时 targets = 全部参与工程，不走版本 diff）；`release-info.modules`、manifest `versions`/`projects`、`current` 软链、`release-state` 均使用新版本。`--bump --dry-run` 只预览：data 含 `bumps:[{projectId,module,from,to}]`，targets 含 `previousVersion/version/bumped`，输出「版本升级（…，仅预览，dry-run 不写 package.json）」。非 dev 脏仓且未 `--allow-dirty` 时，被 `DIRTY_REPO` 拦截的工程不写 bump；`--mode=dev` 允许 bump（改根 `releases`；产物目录仍 `dev`；不写 state/history）；非法 `--bump` 值报 `UsageError`。project 策略 `--bump` 语义不变（`versions.json`/Node `package.json`；`release.version` 固定 → `VERSION_PINNED`）。
- **仅打包（`--pack-only`，非交互；或交互顶层选项 6 / 矩阵 `p`）**：两种策略均可用（`strategy` 决定产物来源与构建 cwd）。**不读、不校验、不要求版本**；不写版本文件、不 bump；不写 `release-state`/`history`/`release-info.json`，不改任何 `current`，不触碰正式发布产物；只写 `<packOutDir>/<releaseId>/`（D-041 起默认 `release/packages/<releaseId>/`，与正式发布共用 `release/` 根，正式发布清空时保留）；**不做脏仓检查**；不弹清空确认。仍执行构建（`tasks.build[mode]`；snapshot 在仓库根 cwd，project 默认工程 cwd；`--skip-build`/`--fail-fast`/`--project`/`--mode` 可用；显式选中未启用工程报 `RELEASE_DISABLED`）。
  - 产物 flat：project → `stageOutputs` 到 `<packDir>/<project.id>/…`（无 `SHA256SUMS` 文件）；snapshot → 按 `release.artifacts` 平铺到 `<packDir>/<to>`（无版本目录、`current`、`release-info.json`；缺 `artifacts` 声明报 `SNAPSHOT_ARTIFACTS_MISSING`）。
  - 输出目录：默认 `<release.packOutDir>/<releaseId>/`，`release.packOutDir` 默认 `<outDir>/packages`（即 `release/packages`，D-041 修订；原 `.release-packages` 弃用）；相对工作区根，`releaseId=YYYYMMDD-HHmmss-<4 位 hex>`；或 `--pack-dir <dir>`（相对/绝对）；`packOutDir` 不能等于工作区根/`outDir`/`devOutDir`（加载期 `RELEASE_DEFAULTS`）；`--pack-dir` 拒绝工作区根、`outDir`、`devOutDir`；自定义目录已存在且非空需 `--yes`（否则 `UsageError` 退出 2，不交互确认；默认唯一目录不会冲突）。默认目录位于 `release/` 内，随 `release/` 被忽略；自定义到别处请自行忽略，或将 `--pack-dir` 指向已忽略位置。
  - `<packDir>/manifest.json`：`{schemaVersion:1, packOnly:true, releaseId, strategy, mode, createdAt, status, configHash, repos, projects:[{id, dir, artifacts:[{path,size,sha256}]}], failures, toolchain}`；**无 `versions`/`layout`/`current` 字段**，不写 `release/manifest.json` 或 `release-info.json`。
  - 失败语义同 release（`BUILD_FAILED`/`OUTPUT_MISSING`/`ARCHIVE_FAILED`/`DEPENDENCY_FAILED`）；`partial`/`failed` 时 manifest 仍写出，退出 1，`ok:false`、`error.code='RELEASE_FAILED'`、`details=failures`（CLI `--json` 有失败只输出 error）。`--dry-run` 不构建、不建目录；data 为 `{dryRun:true, packOnly:true, strategy, mode, releaseId, packDir, status:'planned', targets:[{projectId, build, artifacts:[{from,to,target}]}]}`。成功 data 为 `{releaseId, packOnly:true, strategy, mode, status, packDir, manifestPath, projects, failures, dryRun:false}`；人类输出「仅打包完成…」「打包目录…」「manifest…」「仅打包：未改版本文件、未更新 current 软链、未写发布状态（release-state/history）」。`--pack-only` 与 `--bump` 互斥（`UsageError`）；`--force` 对仅打包无意义。
  - 与 `release --mode=dev` / `release --force` / `orkit build` 的区别：`--mode=dev` 仍走正式发布流程（project 写 `release-dev/<project>/<version>` 仍需版本；snapshot 共用 `release/` 版本目录 `dev`、`current→dev`、不写 state）；`--force` 不升版本但会更新 `current`/state；`--pack-only` 完全独立，无版本、不碰发布状态；`orkit build` 只构建、不归档。
- **CLI 新选项**：`release` 新增 `--bump patch|minor|major`（两策略均可用）、`--pack-only`、`--no-prompt`、`--pack-dir <dir>`，与原 `--mode`、`--strategy`、`--project`、`--force`、`--yes/-y`、`--dry-run`、`--skip-build`、`--allow-dirty`、`--fail-fast`、`--json` 组合使用；退出码新增 **130**（交互取消 / 清空确认 No），错误码 `RELEASE_CANCELLED`。

**影响与验证**：
- 发版时可在 TTY 中直接选 patch/minor/major，确认后自动改写版本文件并发布；不自动 commit/tag，版本文件变更留在工作区由用户评审提交。非 TTY/CI/`--json`/`--no-prompt` 保持纯非交互，脚本与既有调用向后兼容（默认回车为选项 4）。
- snapshot 可 `--bump` 自动升级根 `releases` 并全量发布参与工程；版本 diff 仅在不 bump 时使用。仅打包提供独立的“无版本归档”路径，不改版本、不动发布状态；D-041 起默认与正式发布共用 `release/` 根（`release/packages/`），随 `release/` 一起被忽略。
- **验证**：`pnpm test` **105/105**（`a1e29b8` 时 prompt 5 + snapshot bump/pack 6 + project bump/pack 6；键盘选择器增量 prompt +5；逐模块版本矩阵增量 prompt +5：`advanceVersionMatrix`、`askReleasePlan` 逐模块/统一/取消、`planMenuOptions`、`describeMatrixSelection`、`versionLevelTarget` 等）、`pnpm typecheck` 通过、`pnpm build:publish` dist **62 项**。**真实 iTerm2 终端**（2026-12-25）实操：`orkit release --allow-dirty` 显示 `❯ 4) 不升版本` 高亮 → 发送 ↑ 两次移至 `❯ 2) minor` → Enter → `[y/N]` 输入 y → releases 1.0.1/0.2.1/1.0.1 升为 1.1.0/0.3.0/1.1.0、current 更新；另一轮按 q → `已取消`、`EXIT=130`、无文件改动；此前一轮用数字 1 选 patch 也实测成功。非交互 CLI e2e：`release --bump patch --project web-admin --yes` → 仅 admin `0.2.0→0.2.1`；`--pack-only --pack-dir my-pack` → 3 工程 flat 文件、`package.json` 与 release manifest 哈希不变、pack manifest `{packOnly:true,status:'success',hasVersions:false}`。伪终端交互 e2e（snapshot fixture）：选 1 → portal 1.0.1 / admin 0.2.1 / sdk 1.0.1；选 1 + 确认 n → RC 130、无改动；选 5 → RC 0、仅打包 3 文件、版本与 release manifest 未变；选 2 + 确认 y → portal 1.1.0 / admin 0.3.0 / sdk 1.1.0、current 更新；TTY `--no-prompt --force` → 不弹菜单、exit 2 需 `--yes`。伪终端交互 e2e（project fixture）：选 1 → `versions.json` 与 app `package.json` 1.0.1、归档 `release/app/1.0.1/main.txt`、`current→1.0.1`；选 5 → `release/packages/<id>/app/main.txt`、release manifest 与版本不变。真实工作区只读 dry-run 交互：多模块预览正常；选 3 major 输出各模块目标版本；RC 0；`package.json` 与 `release/` 未改（**仅 dry-run，未实际 bump/发布**）。试点分支仍未合并 `main`、未部署。

**未做/限制**：仍不支持 prerelease 递增语义（bump 只递增 semver 数值段、不保留 prerelease）、不自动 commit/tag；交互仅真实 TTY（`--json`/CI/非 TTY 不提示）；仅打包不做脏仓检查。**D-041 进一步修订**：仅打包并入 release/，路径模板与产物钩子见 D-041。

**替代方案**：只保留 `--bump` 显式参数、不做交互——脚本友好，但发版仍需记忆并手输版本级别，不满足用户“发版时可选择 patch/minor/major”的要求；用 `--mode=dev` 代替仅打包——会覆盖共用 `outDir` 的 `current`/版本目录且仍要求版本，不适合“不要版本号只要产物”；git tag / CI 自动定版本仍为后续项，不在本次范围。


---

### D-041 发布根统一与产物自定义（路径模板 + 函数钩子，2026-12-28）

**背景**：2026-12-28 清理旧产物后，用户指出消费方工作区同时出现 `release/` 与 `.release-packages/` 两个发布文件夹（分别来自正式发布与 `--pack-only`）容易混淆；同时希望提供可自定义的产物操作能力，用来调整产物落点或对产物做改名/补文件/压缩/拷走等处理。

**决策**：

1. **发布根统一为 `release/`**：
   - 正式发布（snapshot）仍落 `release/web/...`、`release/jar/...`、`release/sdk/...` + `manifest.json` / `release-info.json` / `history/`；
   - 仅打包（`--pack-only`）默认落 **`<release.outDir>/packages/<releaseId>/`**（`release.packOutDir` 默认 `<outDir>/packages`，即 `release/packages`；`--pack-dir` 仍可单次覆盖；旧 `.release-packages/` 默认值弃用）；
   - snapshot 正式发布清空 `outDir` 时**保留 `release.packOutDir` 子树**（`clearReleaseRoot(releaseRoot, preserveRel)`）；若 `outDir` 中只有仅打包目录（没有可清空内容），正式发布无需 `--yes`，也不会丢失仅打包产物；存在其他可清空内容时仍需 `--yes`；
   - 校验：`release.packOutDir` 为空/非字符串或解析后等于工作区根/`outDir`/`devOutDir` → 加载期 `RELEASE_DEFAULTS`；`--pack-dir` 仍须拒绝工作区根/`outDir`/`devOutDir`。

2. **路径模板（声明式，`release.artifacts[].to`）**：
   - 占位符：`{project}`（`project.id`）、`{repo}`（`project.repoId`）、`{module}`（`release.module ?? project.id`）、`{mode}`、`{strategy}`、`{releaseId}`、`{version}`；
   - `{version}` 仅 flat 正式发布可用：`versioned` 布局会自动追加 `<version>/`，模板中使用在加载期报 `ARTIFACT_TEMPLATE`；`--pack-only` 不解析版本，使用在打包开始时 `ConfigError ARTIFACT_TEMPLATE`；
   - 未知占位符/非法花括号/绝对路径/`..` 越界 → 加载期 `ARTIFACT_TEMPLATE`；
   - 渲染在 dry-run 目标展示与落盘之前（dry-run 的 `{releaseId}` 为预览值）；`to` 目录/文件型判定沿用旧规则（末段含 `.` 视为文件型，要落目录需尾随 `/`）。

3. **函数钩子（`release.hooks.afterPack` / `afterRelease`）**：
   - `release.hooks` 可配置两个可选函数（仅允许这两个键，非对象/未知键/非函数 → 加载期 `RELEASE_HOOKS`）；`afterPack` 仅打包、`afterRelease` 正式发布（project / snapshot 通用）；
   - 调用时机：产物落盘后、manifest 写入前；仅当本次有成功产物；`--dry-run` 不调用；
   - 上下文（`ReleaseHookContext`）：`kind`（`pack`/`release`）、`workspaceRoot`、`dir`（产物根）、`releaseId`、`mode`、`strategy`、`layout`（仅打包恒 `flat`）、`status`（钩子前状态）、`manifestPath`、`releaseInfoPath?`、`projects`（成功工程摘要）、`artifacts`（钩子前扁平产物：`projectId/path/absolutePath/size/sha256`）、`log(message)`；
   - 返回后 orkit 重扫各成功工程产物根（snapshot 每条 artifact 落点；project `<project>/<version>` 或 flat `<project>/`；pack project `<packDir>/<project>`），重算 manifest 的 `path/size/sha256`；project 正式发布同时重写 `SHA256SUMS`；
   - 钩子抛错 → 追加失败项 `{ id: 'release.hooks.afterRelease' | 'release.hooks.afterPack', code: 'HOOK_FAILED', message }`；仍写出 manifest（status 为 `partial`/`failed`），命令退出 1；不静默；
   - 边界：不要改名/移动版本目录、`current`、`manifest.json` 等元数据；在产物根之外新增的文件不进入 manifest；`to` 直接落在产物根的 file 型产物被改名不会被重扫到。

**替代方案**：只在文档中说明两个目录的差异/把 pack-only 收进 `.orkit/packages/`（用户明确希望「在一块」，改为 `release/packages/`）；仅路径模板（无法压缩/补文件/拷走等任意操作）；仅函数钩子（简单路径调整也要写代码，声明式模板更安全且可校验）；引入通用插件/全生命周期钩子（超出 0.3.0 范围，design 原则仍为「声明式优先、钩子显式且失败不静默」）。

**影响与验证**：
- 测试 **105/105**（较 87 增加 18 项）：`test/artifact-template.test.ts` 3 项（占位符/版本门控/静态校验）；`test/release-hooks.test.ts` 8 项（snapshot afterRelease/afterPack 重扫与上下文、afterRelease/afterPack 失败 HOOK_FAILED、dry-run 不调用、project afterRelease（SHA256SUMS）与 afterPack、hooks 配置校验）；`snapshot-release.test.ts` +6（versioned 模板与 dry-run、flat `{version}`、模板校验、仅打包模板与 `{version}` 报错、嵌套 packOutDir 保留确认 1、`--strategy=snapshot` 运行期 `{version}` 守卫 1）；`release-pack.test.ts` 扩展 packOutDir 冲突/默认值校验；共享根保留测试 1 项；
- 真实工作区实测（2026-12-28）：旧 `release/` 与 `.release-packages/` 清理后，`release --mode=prod --force --allow-dirty --yes` 重建 `release/`（全部模块、产物文件与 `current` 软链）；`release --pack-only --skip-build` 默认落 `release/packages/<releaseId>/`（全部工程 success），正式 release 的 `web/`、`jar/`、`sdk/`、`manifest.json`、`release-info.json` 与 `current` 软链均保持不变；
- `pnpm typecheck` 通过；`pnpm build:publish` dist **62 项**。

**未做/限制**：模板仅作用于 snapshot `release.artifacts[].to`（project 策略仍按 `outputs` 落 `<project>/<version>`）；钩子仅有 `afterPack`/`afterRelease` 两个点，不提供 before 钩子或通用任务钩子；钩子运行在 orkit 进程内（同步/异步 Node 代码），无超时/沙箱/禁用开关（删除配置即可停用）；不自动为自定义 `packOutDir` 写 `.gitignore`。

### D-042 项目更名 Orkit（原 devkit，2026-12-30）

**背景**：用户指出 npm 已有同名 `devkit`（无关的 HTML5 游戏平台），且项目名称应更贴近「开发编排 / 流水线」；经过多轮命名讨论，用户先明确关键词——**开发编排**为主词、「工作区生命周期编排器」为正式描述、多仓/单仓 + 多语言 + 微前端为对象、允许一点漫风/代号感——最终选定 **Orkit**（`Orchestration Kit`，编排套件；6 个字母、带一点 orc/orbit 奇幻科技感、npm 未被占用）。备选（devkit-flow、pipeline-devkit、Bandleader、Showcaller、Taktly、Orkira 等）因撞名、过长或语义偏离而落选，详见 [migrations/rename-orkit.md](migrations/rename-orkit.md)。

**决策**：全仓统一更名（未发布 npm，无兼容层，干净切换）：

- 包/目录：npm `@devkit-tools/devkit` → `orkit`；`packages/devkit` → `packages/orkit`；`bin/devkit.mjs` → `bin/orkit.mjs`；CLI `devkit` → `orkit`；
- 配置/状态/环境：`devkit.config.*` → `orkit.config.*`；`.devkit/` → `.orkit/`；`DEVKIT_*` → `ORKIT_*`；helper `@devkit-tools/devkit/dev` → `orkit/dev`；类型 `DevkitConfig` → `OrkitConfig`，`isDevkitDev` → `isOrkitDev`；日志 `[devkit]` → `[orkit]`；nginx 头 `由 orkit nginx 自动生成`；
- 示例/文档：5 个示例配置改为 `orkit.config.ts`，包名 `orkit-example-*`，依赖 `orkit: workspace:*`；文档中除 `micro-devkit`（另一参考项目）、`devkit-nginx`（micro-devkit 的脚本）与历史提交信息外，全部改为 Orkit；
- 保留项：`micro-devkit` 原名；npm 上的 `devkit`（无关游戏平台）；本地 Git 仓库目录/远程暂留 `devkit`；历史提交信息不改；
- 试点工作区：`orkit.config.ts`；`.orkit/`（移动原 `.devkit/` 状态）；`orkit/dev`、`orkit` 依赖、scripts、`.gitignore`、预检脚本与文档同步；`deploy/nginx.conf` 由 `orkit nginx` 重生成；
- 不重建既有 release/pack 产物（其 manifest `configHash` 为更名前配置哈希；`status`/`doctor` 不校验该项，下一次发布/打包自动刷新）。

**替代方案**：保留 devkit 只加前缀（`devkit-flow` / `pipeline-devkit` 等——`devkit-flow` 已有同名开发工作流项目，`devkit` 本身也被占）；继续用正常英文角色名（Bandleader / Showcaller / Maestrina / Shikisha——撞名或品牌气质不符）；纯日语/代号（Orkira / Taktly / Taktis / Orkestron——部分已有 AI 编排类工具同名）。

**验证**：`pnpm typecheck` 通过；`pnpm test` **105/105**；`pnpm build:publish` → `publish/` dist **62 项**（`orkit@0.3.0-beta.1`）；`pnpm orkit -C examples/custom-modes plan` / `pnpm orkit --help` 正常；试点工作区：`orkit status`、`orkit plan`、`orkit release --pack-only --dry-run`、`node -e "import('orkit/dev')"` 通过，`orkit nginx` 重生成 `deploy/nginx.conf`；`.orkit/` 保留原 `.devkit/` 状态。

**未做/后续**：未发布 npm、未打 tag；Git 仓库目录/远程、GitHub org、域名、npm scope/商标尚未变更（公开前处理）；试点工作区改动未提交（留给用户）；运行中的外部进程未重启；既有 release/pack 产物未重建。

### D-043 发布分发、npm 条件发布与公开仓库清理（2026-12-30）

**背景**：用户先要求「npm 发布可以准备，但展示不考虑，能在 GitHub 仓库生成 tar 包就行」，随后补充「公开仓库不要保留内部项目引用」并明确 npm 发布策略——「如果配置了 `NPM_TOKEN` 就发 npm」。GitHub 仓库 `https://github.com/qsyjlab/orkit.git` 创建时为 **SHA-256** 对象格式，本地历史为 SHA-1，Git 无法跨算法推送/拉取；GitHub 也不支持原地切换算法（只能新建匹配仓库）。

**决策**：

- **公开仓库清理与历史重置**：删除内部迁移与历史清单文档，清除文档、示例、源码注释和测试中的内部项目引用，示例统一改为通用名称；公开分支与 tag 重置为单一干净初始提交。因 force-push 后 GitHub 仍可按 SHA 访问旧提交（旧对象缓存），进一步把旧仓库整体转为私有归档，并新建公开仓库推送干净历史，确保公开 URL、历史、Release 与 Actions 中均无内部引用残留。原历史仅在本地备份 bundle 中保留，不推送；公开仓库仅 `main`/`feat/0.3.0` 的 docs 验证提交 `d4085c0` 与 tag 指向的 `b0fe4be` 两个提交。远程 `LICENSE` 使用本仓库自身的 MIT LICENSE（`Copyright (c) 2026 orkit contributors`）。
- **GitHub 仓库**：原 SHA-256 空仓库改名为 `qsyjlab/orkit-sha256-backup` 并归档（仅含 GitHub 自动生成 LICENSE；当前凭据缺 `delete_repo` scope，无法通过 API 删除，留待网页手动删除）；随后为避免旧对象缓存，旧历史仓库转为私有归档 `qsyjlab/orkit-private-archive-20261230`（含其历史与运行记录，不公开；待手动删除）；公开仓库为新建的 SHA-1 仓库 `qsyjlab/orkit`：发布 tag `v0.3.0-beta.1` 指向单一初始提交 `b0fe4be`，`main` / `feat/0.3.0` 后续追加仅含验证记录的文档提交 `d4085c0`。
- **包元数据/安装**：`packages/orkit/package.json` 补 `author` / `repository` / `homepage` / `bugs`；移除 `publishConfig.directory`，让 workspace 示例链接回源码包、干净 checkout 的 `pnpm install --frozen-lockfile` 可用；发布从 `packages/orkit/publish/` 执行 `npm publish ./packages/orkit/publish --access public`，`build-publish.mjs` 将新增字段复制到发布清单。
- **tarball 分发**：根脚本 `pack:tarball` 与 `scripts/pack-tarball.mjs` 输出 `dist-package/orkit-<version>.tgz` + `SHA256SUMS.txt`。`package.yml`（workflow 名 `Release package`）在 push `main`/手动触发时上传 Actions artifact；推送 `v*` tag 时校验 tag 与包版本一致、创建 GitHub Release（含 `-` 的版本自动 prerelease）并附 `.tgz` 与校验和。`ci.yml` 以 Node 22.12 / 24 矩阵跑安装、typecheck、test、build:publish、自检和 tarball 布局检查。
- **npm 条件发布**：删除独立 `publish.yml`。`package.yml` 在 tag 完成 GitHub Release 后读取 `secrets.NPM_TOKEN`：非空且 `npm view orkit@<version>` 未命中 → 在步骤内写临时 npmrc（chmod 600、退出清理）并执行 `npm publish ./packages/orkit/publish --access public`；版本已存在则跳过；Secret 未配置则在 job summary 记录跳过，工作流仍成功。GitHub Actions 不能在触发层判断 Secret 是否存在，因此在发布步骤内通过环境变量判断。`provenance` 未配置，npm 页面展示暂不处理。

**验证（本地）**：`pnpm install` 更新 lockfile；`pnpm typecheck` 通过；`pnpm test` **105/105**；`pnpm build:publish`（dist 62 项，publish 90 文件）；`pnpm pack:tarball` 生成 `orkit-0.3.0-beta.1.tgz` 与 `SHA256SUMS.txt`；临时空项目安装 tarball 后 `orkit --help`、`import('orkit')`、`import('orkit/dev')`、配置导入 `defineWorkspace` 与 `orkit micro plan` 均通过；`pnpm publish:dry` 通过（dry-run，未发布）；`actionlint` 通过；公开文件与生成物无内部项目引用残留。

**验证（GitHub）**：
- CI run [`52674136488`](https://github.com/qsyjlab/orkit/actions/runs/52674136488) 成功，`Test (Node 22.12.0)` 与 `Test (Node 24.x)` 均通过。
- `Release package`（main）run [`52674141042`](https://github.com/qsyjlab/orkit/actions/runs/52674141042) 成功，上传 artifact `orkit-0.3.0-beta.1`（127531 字节 zip）；npm 步骤因未配置 `NPM_TOKEN` 跳过（记录在 job summary）。
- `Release package`（tag）run [`52674145451`](https://github.com/qsyjlab/orkit/actions/runs/52674145451) 成功；Release [`v0.3.0-beta.1`](https://github.com/qsyjlab/orkit/releases/tag/v0.3.0-beta.1)（id `503392393`，prerelease，published `2026-12-30T03:51:00Z`）资产 `orkit-0.3.0-beta.1.tgz`（127134 字节，SHA-256 `2ba7ae257f209f4cbe2d823395199f9e7a2ada3f22ced4a0da739d957e8e798b`）与 `SHA256SUMS.txt`；npm 发布步骤因未配置 `NPM_TOKEN` 跳过（日志确认）并保持工作流成功。
- 新公开仓库为全新 SHA-1 仓库，旧提交/旧 raw 文件在公开 URL 下不可访问；旧历史在私有归档 `qsyjlab/orkit-private-archive-20261230` 中。推送未自动触发 Actions 时，通过 `workflow_dispatch` 指定 `main` / `v0.3.0-beta.1` 触发。

**未做/后续**：npm 实际发布未执行（当前未配置 `NPM_TOKEN`；配置对 `orkit` 有发布权限的 token 后，重跑 tag 的 `Release package` 即会自动发布）；`provenance` 未配置；Node 24 仅经 CI 验证；私有归档 `qsyjlab/orkit-private-archive-20261230` 与空仓库 `qsyjlab/orkit-sha256-backup` 待手动删除；旧历史备份仅保存在本地。

## 2. 仍未结案的事项

以下不影响 Phase 0/1，保持开放，进入对应阶段前必须结案：

| # | 问题 | 最晚决策点 | 当前倾向 |
| --- | --- | --- | --- |
| O-1 | release group 的版本共享与发布编排 | Phase 1 末 | 版本共享、构建仍按 project |
| O-2 | 远程缓存协议与信任模型 | Phase 4 | 先只做本地，远程另行 ADR |
| O-3 | 运行图环的具体启动策略字段 | Phase 1 | `cyclePolicy` + 健康门禁 |
| O-4 | docker-compose 部署是否包含镜像构建 | Phase 3 | 不构建，只引用镜像 |
| O-5 | 多工作区全局端口注册表 | Phase 2 | 只读探测优先 |
| O-6 | Windows 支持范围 | 有真实需求时 | 暂不支持 |
| O-7 | `doctor` 退出码是否区分 1/2 | Phase 0 实现前 | 区分：1 问题、2 配置错误 |

---

## 3. 与 v0.2 相比的变更清单

| 项 | v0.2 | 现在 | 依据 |
| --- | --- | --- | --- |
| 状态目录 | `.orchestrator/` | `.orkit/` | D-003 |
| 配置文件 | `workspace.config.ts` | `orkit.config.ts` | D-002 |
| 归档路径 | `release/<releaseId>/…`、`web/1.2.3` | `release/<projectId>/<version>/` + `current` | D-010 |
| manifest 位置 | `release/<releaseId>/manifest.json` | `release/manifest.json` + `history/` | D-021 |
| 缓存索引 | `cache/index.sqlite` | 无索引，`meta.json` 扫描 | D-007 |
| releaseId | `20261120-1530-ab12cd` | `YYYYMMDD-HHmmss-<hex4>` | D-022 |
| 配置 schema | 字段名待定 | 冻结为 v1，见 schema 文档 | D-023 |

---

## 4. 0.3.0 修订索引（2026-12-25）

| 类型 | 条目 |
| --- | --- |
| 修订既有 ADR（条目末尾有「0.3.0 更新/修订」段） | D-001、D-002、D-003、D-009、D-010、D-017（端口模型见 D-031/D-032）、D-019（已修订）、D-021、D-026、D-028（D-040 更新：snapshot 支持 `--bump`）、D-029（P0-0 暂缓）、D-034（D-040 更新：snapshot `--bump`/交互/仅打包）、D-038（仅追加 2026-12-25 只读 dry-run 交互预览说明，试点结论不变） |
| 新增 ADR | D-030 放弃 micro-devkit 兼容层 · D-031 原生微前端模型 · D-032 端口预分配与冲突重试 · D-033 后台常驻生命周期 · D-034 双发布策略 · D-035 nginx 配置生成 · D-036 多语言任务覆盖与 maven 默认 · D-037 版本/许可/发布节奏 · D-038 验收基线与试点验证 · D-039 文档分层与事实源 · **D-040 发布交互（版本选择/清空确认）与仅打包（pack-only）/ snapshot --bump（2026-12-25，`a1e29b8`）** · **D-041 发布根统一与产物自定义（路径模板 + 函数钩子，2026-12-28）** · **D-042 项目更名 Orkit（原 devkit，2026-12-30）** |
| 仍未结案（原 §2） | O-1 release group、O-2 远程缓存、O-3 运行图环策略、O-4 docker-compose 镜像构建、O-5 多工作区全局端口注册表、O-6 Windows、O-7 doctor 退出码（当前已实现 1=有问题 / 2=配置错误，可视为已按倾向落地） |
| 已知文档边界 | `design.md` 等设计稿保留未来规划段落并标注「未实现」；实际可用能力以 user-guide 为准。npm 未发布（GitHub 预发布 `v0.3.0-beta.1` 仅提供 tarball，见 D-043）、未部署、试点未合并 main；试点仅做只读 dry-run 交互预览，未实际 bump/发布。 |
| 验证快照（2026-12-25 `a1e29b8` 后） | `pnpm test` **105/105**、`pnpm typecheck` 通过、`pnpm build:publish` dist **62 项**；包版本仍 `0.3.0-beta.1`，P0-0 暂缓不变。 |

> 最后更新：2026-12-30（D-043：公开仓库清理、历史重置、发布分发与 npm 条件发布；版本 `0.3.0-beta.1`，npm 尚未发布）。

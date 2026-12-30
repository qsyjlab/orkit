# 0.3.0 定版计划（范围 · 剩余项 · 发布门槛）

> 状态：**已确认（2026-12-21）**：先发 `0.3.0-beta.1`；License = MIT；`./dev` helper 随 0.3.0。
> 当前基线（2026-12-30 更新）：orkit 主分支 `main`（原 `feat/0.3.0` 保留）；包版本 `0.3.0-beta.1`；`pnpm test` **105/105**、`pnpm typecheck` 通过、publish dist 62 项；**2026-12-28 增量**：仅打包并入 `release/packages/`、`release.artifacts[].to` 路径模板、`release.hooks` 产物钩子（详见文末）；P0-7 文档/ADR/CHANGELOG 已完成（2026-12-25）；**`release` 增量已完成（2026-12-25，`a1e29b8`）**：TTY 交互选版本、snapshot `--bump`、`--pack-only` 仅打包；**2026-12-30 发布准备**：移除 `publishConfig.directory`、补齐 npm 元数据、新增 GitHub tarball/CI 工作流（`package.yml` 预发布 `v0.3.0-beta.1`），并在 tag 发布时按 `NPM_TOKEN` 是否存在自动决定是否发布 npm；公开仓库完成内部引用清理与历史重置，**npm 实际发布尚未执行**（详见 §9）。以下 §1–§6 为 2026-12-21 定版时记录，已按后续进展就地加注。<br>（历史基线：2026-12-21 定版时 orkit `24f9ec7`、包版本 `0.2.0`、`pnpm test` 42/42。）
>
> **0.3.0 的定位**：第一个"原生可用、可对外安装"的版本 —— 同时支撑**微前端**与**多语言**的 dev / start / stop / release / nginx；不再携带 micro-devkit 兼容层。

---

## 1. 相比上次盘点，新增的定版前置改造

| 工作包 | 状态 | 内容 | 预估 |
--- | --- | --- | --- |
| **R0 原生微前端模型（替代兼容层）** | ✅ 已完成（2026-12-21，`feat/0.3.0`） | 删除 `src/micro/*` 兼容 API 与 `./micro` 导出、`fromRegistry` 与两阶段轮询、legacy `dev.config.ts` 读取；`dev` 改为**端口预分配 + 注入 `PORT`/`ORKIT_SERVICES` + 冲突检测 + 有界重试**；新增薄 helper `orkit/dev`（`devPort/devServices/devService/createDevProxies`，仅读 env）；`micro plan` 仅保留 native；示例/测试/文档同步 | ~2 人日 |

**R0 落地结果**：删除 `src/micro/*` 与 `./micro` 导出；`dev` 改为端口预分配（`fixed`/`preferred` 两阶段/`range`）+ 注入 `PORT`/`ORKIT_SERVICES` + 启动期冲突检测与有界重试（保留 healthy `fixed` 工程；`--port-retries` 默认 3）+ 会话锁 `dev.lock`；新增 `orkit/dev`（`dev-helper.ts`）；`micro plan` 仅 native；`examples/micro-frontend` 改为 PORT 注入（无注册表）；测试 29/29；e2e：正常启动 / 占 5251 时 admin 自动到 5253 / Ctrl+C 130 无残留。

随 R0 作废的旧待办（不再做）：外部注册表只读适配、`fromRegistry` 两阶段、`module.register` legacy loader、`micro plan` legacy、`doctor` 合并注册表四态（原生模型下 orkit 自己的 `.orkit/state/ports.json` 租约就是唯一事实源）。

---

## 2. 定版前必须完成（除 R0 外）

| 工作包 | 状态 | 剩余内容 | 验收 | 预估 |
| --- | --- | --- | --- | --- |
| **P0-3 `start` / `stop` / `restart`** | ✅ 已完成（2026-12-24） | 已交付：detached 后台启动 + 实例记录（pid/cmdline/ports/health/mode/source、`logFile`/`pgid`/`psLstart`/`psCommand`）、幂等 start/`--force`/`--skip-build`；stop 身份校验（pid 存活 + `ps lstart` + `ps command`；原计划的"端口归属"未单独校验）、SIGTERM→6s→SIGKILL、可选 `tasks.stop`、默认停全部后台实例（`source=start`）不碰 `dev` 会话与外部进程；`status` 显示实例来源。未单独 e2e：`tasks.stop` 路径、显式 `tasks.start` 的启动前 build（P0-6 的 Spring jar 启停用 `--skip-build` 复用已有产物）；真实 Spring server 验收已由 P0-6 于 2026-12-24 完成 blog-platform 侧 | 示例 e2e 通过（幂等 start、不误杀、`dev` 会话不被停）；blog-platform 的 Spring jar 后台启停已由 P0-6 验收通过（2026-12-24） | ~1 人日 |
| **P0-4 snapshot 发布（双策略）** | ✅ 已完成（2026-12-24） | 已交付：`release.strategy: 'project' \| 'snapshot'`（默认 `project`；CLI `--strategy` 覆盖）；snapshot 版本源为根 `package.json.releases`（`release.module` 映射模块键，默认工程 id；启用工程缺 `artifacts` → 加载期 `SNAPSHOT_ARTIFACTS_MISSING`，模块键重复 → `SNAPSHOT_MODULE_DUPLICATE`；缺根 `package.json` / 缺 `releases` / 模块缺失或非 semver → `VERSION_MISSING`），发布集 = 版本 diff（`根 releases[module]` vs `.orkit/state/release-state-<mode>.json` 的 `versions[qualifiedId]`）+ `--force` / `--project` / dev 全量，清空 `outDir` 重建（非空需 `--yes`；首次为空无需）、`<to>/<version>` + `current`（`to` 含扩展名视为文件型；flat 直接落 `<to>`）、`release-info.json` + `manifest.json`（`strategy:'snapshot'`）+ 非 dev `history/` 与 state、dev/prod 共用 outDir 且版本目录 `dev`、不写状态/不碰版本；`release.artifacts[].from` 支持字符串 `{mode}` 与 `{prod,dev?}` 对象、`to`、`exclude` 子串过滤、glob 仅基名通配取字典序最大；构建取 `tasks.build`（按 mode 解析，`runTask` cwd 覆盖为仓库根）；`--bump` 在 snapshot 下报 `UsageError`；project 策略不使用 `release.module`/`release.artifacts`、行为保持；`--dry-run`/`--json` 对齐约定 | 临时 fixture 三模块（portal/admin/sdk）CLI 实跑：首次、增量（admin 0.2.0→0.2.1）、noop + `--force` + `--project`、dry-run、dev、缺产物 partial；`pnpm test` 44/44（新增 snapshot 集成测试 8 项，含清空确认与配置/版本校验）、`pnpm typecheck` 通过；`examples/custom-modes release --mode=staging --dry-run --allow-dirty`（project）输出不变；flat 布局未单测；单模块版本增量与缺产物 partial 由 fixture 集成测试覆盖 | ~2 人日 |
| **P0-5 nginx 生成** | ✅ 已完成（2026-12-24） | 已交付：`types.ts` / `config.ts` 解析校验顶层 `nginx{webRoot,listen,serverName,apiUpstream,apiPrefix,directProxyPrefixes,clientMaxBodySize,proxyReadTimeoutSeconds,websocketRoutes}` 与 `runtime.webDir`（`versioned`/`flat` 布局；基座 root / 微应用 alias / index no-cache / 静态长缓存、`/api` 去前缀、直连前缀透传、WebSocket 含 `stripPrefix`/`readTimeoutSeconds`/`accessLog` 默认值）；`src/deploy/nginx.ts` 渲染器（`versioned` 带 `current`、`flat` 不带）；`commands/nginx.ts` + CLI `orkit nginx [--web-root/--layout/--listen/--server-name/--out/--stdout/--json]`，默认写 `deploy/nginx.conf`；`pnpm test` 49/49、`pnpm typecheck` 通过；CLI e2e 与发布产物 `--stdout` 输出 127 行；**已与 micro-devkit 旧生成器在等价参数下对照通过**（均 127 行，第 4 行起正文逐字节一致，仅头注释工具名与时间戳不同） | 生成器与 micro-devkit 旧生成器在等价参数下正文对照通过（127 行）；`orkit nginx` 只生成配置，未同步服务器、未 `nginx -t`/reload（本机未安装 nginx，未部署） | ~1 人日 |
| **P0-6 多语言适配与回归** | ✅ 已完成（2026-12-24） | 已交付：`runTask` 经 `resolveTaskExecution` 让任务覆盖对象 `TaskOverrideObject` 的 `cwd`（相对工程根解析，也可绝对路径）、`env`（`EnvMap`：`string \| number \| boolean \| null`，`null` 删除；合并顺序 `process.env` → 工程 `env.defaults` → 任务 `env` → 调用方注入 env，调用方最高）、`timeoutMs`（正数毫秒，超时 SIGTERM→5s→SIGKILL）生效，调用方显式 `cwd`/`timeoutMs` 优先；`maven-module` 补 `dev`/`start` 默认命令 `mvn -B -DskipTests spring-boot:run`（面向单模块 Spring Boot 工程，多模块聚合用 `tasks.start` 如 `java -jar` 覆盖），`build` 仍 `mvn -B -DskipTests package`、`install` 仍无默认（跳过）；`PROJECT_TASKS` 加载期校验覆盖 `command`/`cwd`/`env`/`timeoutMs` 与按模式命令表；`project` 策略 manifest 显式写 `strategy: 'project'`；blog-platform 从旧 `orkit.config.mjs` 迁 v1 `orkit.config.ts` + `versions.json`（0.1.0）、两个 `vite.config.ts` 读取注入 `PORT`；`pnpm test` 53/53、`pnpm typecheck` 通过；未做：blog-platform 未重跑 `orkit install`、未单独跑 `restart`，`tasks.inputs/outputs/cache/retry/concurrencyGroup` 仍不生效 | blog-platform 全链路通过（`plan`/`build`/`dev`/`start`/`stop`/`release` dev+prod/`status`/`doctor`/Spring jar 后台启停，真实回归结果见 §8）；`pnpm test` 53/53、`pnpm typecheck` 通过 | ~1 人日 |
| **P0-0 打包与可安装** | ✅ 发布准备、GitHub tarball 与 npm 条件发布已落地（2026-12-30）；npm 实际发布待配置 `NPM_TOKEN` | 见 §3 发布工程清单与 §9：元数据、`publishConfig.directory` 移除、`ci.yml`/`package.yml`（tag 发布时按 `NPM_TOKEN` 条件 `npm publish`）、`npm pack` 干净安装验证、GitHub 预发布 tarball、公开仓库历史重置 | 本地与 tarball 验证通过；GitHub Actions CI 与 Release package 通过（见 §9） | ~1 人日 |
| **P0-7 文档 / ADR / CHANGELOG** | 未做 | README（进度/命令/安装/未实现清单）、`user-guide.md`、`decisions.md`（修 D-019；新增 ADR：放弃兼容、原生微前端契约、端口预分配与重试、双发布策略、Node 口径、发布暂缓→恢复）、`workspace-config-schema.md`、`lifecycle-commands.md`、`modes.md`、`design.md` 漂移回写、`CHANGELOG.md` | 文档与实现一致 | ~1 人日 |

**合计约 9–11 人日**（含 R0 的 2 人日）。

---

## 3. P0-0 发布工程清单（定版闸门）

- [ ] **发布方式二选一（推荐 A）**
  - A. 保留 `publish/` 组装，发布命令改 `npm publish ./publish`（或 `pnpm publish ./publish`）；**移除 `publishConfig.directory`**（pnpm 专有，且会让 workspace 链接到 gitignored 的 `publish/`，导致干净 checkout 下示例/CI 自检失败）；移除后 examples 链接回源码包，`pnpm install` 更新 lockfile 并回归示例脚本
  - B. 根包直接发布（`exports → dist`），dev 态另想办法保留 `src`（不推荐，复杂度高）
- [ ] 发布清单补全：`main`、`types`、`repository`、`homepage`、`license`、`author`、`README`、`LICENSE`（当前 `publish/package.json` 只有 name/version/description/type/bin/exports/files/engines/keywords/publishConfig，tarball 无 README/LICENSE）
- [ ] 导出面：删除 `./micro`；新增 `./dev`（若确认采用 helper）
- [ ] `bin/orkit.mjs`：保留 `--experimental-strip-types`（Node 22.12–22.17 加载 `.ts` 配置必须；dist 模式同样需要），在 README/文档说明；不支持的 Node 版本给清晰报错
- [ ] 版本号：`packages/orkit/package.json` 0.2.0 → **0.3.0**；打 tag `v0.3.0`（必须与包版本一致，CI 已校验）；建议先发 `0.3.0-beta.1` 预发试用
- [ ] `CHANGELOG.md`（0.3.0 条目：相对 0.2.0 的变化、破坏性变更/迁移说明：Node ≥22.12、`./micro` 不存在、配置 v1 兼容旧字段）
- [ ] LICENSE 文件 + `license` 字段（**待你拍板许可证类型**）
- [ ] `engines.node >= 22.12`、`packageManager pnpm@10.28.2` 保留；明确 Windows 不支持
- [x] CI：新增 `ci.yml`（push/PR：`pnpm install --frozen-lockfile` → typecheck → test）；发布流程并入 `package.yml`（干净 checkout 先 `build:publish`、tag/version 一致性校验、`npm pack` 与干净安装验证）；`NPM_TOKEN` 条件发布已准备（尚需在仓库配置 Secret 与确认 `orkit` 发布权限）
- [ ] `npm pack` 检查 tarball 清单 → 临时空项目中 `npm i <tarball>` → `npx orkit --help`、`import { defineWorkspace }`、`import { devPort } from 'orkit/dev'`、`orkit micro plan` 在示例工作区实测（Node 22.12 与 24 各一次）
- [ ] 清理：`examples/multi-repo/versions.json` 键改全限定；`.DS_Store` 不应入库

---

## 4. 0.3.0 发布门槛（Definition of Done）

1. `pnpm typecheck` 与 `pnpm test` 全绿；新增测试覆盖：端口分配（两阶段/`fixed`/`range` 耗尽/占用顺延）、启动期冲突判定与重试决策、`./dev` helper、start/stop 生命周期、snapshot 发布、nginx 渲染（含 websocketRoutes）。
2. `ci.yml` 在干净 checkout 上通过；`package.yml` 的 tarball 构建、干净安装与（配置 `NPM_TOKEN` 时）npm 发布步骤通过。
3. `npm pack` 产物仅含 `dist/ bin/ README LICENSE package.json`；临时消费者安装后 CLI 与两个子路径导入可用。
4. 示例 `examples/micro-frontend dev`：正常启动、**占用 5251 时 admin 自动顺延**、Ctrl+C 退出 130 无残留；`custom-modes` 回归通过。
5. 微前端工作区（基座 + 微应用 + 后端）验收：`orkit dev` 整链启动并核对地址表；`release --strategy=snapshot` 核对模块版本与 prod / dev / 恢复 prod / noop 流程；`nginx` 生成并与预期参数逐项对照（`orkit nginx` 只生成配置，未部署 / 未 `nginx -t`）。
6. blog-platform：v1 配置下 `plan/build/dev/release --strategy=project/status/doctor` 通过；Spring jar `start/stop` 通过。
7. 文档：README、使用手册、ADR、CHANGELOG 与实际一致；`docs/requirements-baseline.md` 状态更新。
8. 版本 0.3.0 与 tag、CHANGELOG 一致。

---

## 5. 不放进 0.3.0（历史后置清单）

> **2026-12-30 重排**：后续优先级与待办已改为「本地开发优先」，见 [roadmap.md](roadmap.md)。本节保留 0.3.0 定版时的后置清单作为历史记录；新的里程碑为 M1 本地开发可靠性 → M2 快循环（任务缓存/`--affected` 等）→ M3 接入与平台 → M4/M5 运维与生态。

- Phase 1：任务缓存、`--affected`、`cache gc`、任务级超时/重试
- 部署执行器：`deploy`（static-nginx 同步/SSH、systemd-jar、docker-compose）、`rollback`
- `init`/scaffold、`logs`、`repo sync`、`config explain`、doctor L2/L3
- 移动端 uni-app 一等公民、本地 infra（compose up/down）一等公民
- 已解析未生效字段：`profiles`、`defaults.env`、`toolchain`、`policy`、`tags`、`release.keep`、`TaskOverride` 的 inputs/outputs/cache/retry/concurrencyGroup、`secret://`（`cwd`/`env`/`timeoutMs` 已于 P0-6 生效，见 §8）
- 适配器插件 SDK、远程缓存、k8s、Windows、多仓 clone/sync
- 删除 micro-devkit（保持源码不动；0.3.0 只做到不再依赖其兼容层）
- 多语言 `maven-module` 的 `install` 自动默认（继续由 build 触发依赖下载）

---

## 6. 建议的发布节奏

| 版本 | 内容 | 预计 |
| --- | --- | --- |
| **0.3.0-beta.1**（可选，先试用） | R0 原生模型 + 端口重试 + P0-3 start/stop + P0-0 可安装（`npm publish ./publish` 或 tarball 分发）+ 必要文档；不含 snapshot release/nginx | ~4–5 人日后 |
| **0.3.0** | 上述 + P0-4 snapshot + P0-5 nginx + P0-6 多语言回归 + 文档/CHANGELOG/License + CI | 累计 ~9–11 人日 |
| **后续（候选 0.4.0 起）** | M1 本地开发可靠性 → M2 快循环（缓存/`--affected`）→ M3 接入与平台 → M4/M5 运维与生态 | 见 [roadmap.md](roadmap.md) |

## 7. 已确认决策（2026-12-21）

1. **版本与节奏**：先发 `0.3.0-beta.1`（R0 + P0-3 + P0-0 可安装 + 必要文档），之后补 P0-4/P0-5/P0-6 发 `0.3.0`。包版本已升至 `0.3.0-beta.1`（`feat/0.3.0` 分支）。
2. **License**：**MIT**（已加 `LICENSE` 与 `license` 字段；发布清单已带 `license/main/types`，并复制 `README`/`LICENSE` 进 `publish/`）。
3. **`./dev` helper**：随 0.3.0 提供（`orkit/dev`，新 API，非兼容）。
4. **验收对象**：0.3.0 以实际微前端工作区完整切换（dev + snapshot release + nginx）为验收对象；micro-devkit 源码保留但新工作区不再引用其脚本；**迁移验证在独立分支/worktree 进行，不动当前工作分支**。
5. **发布权限**：`orkit` scope 的 NPM_TOKEN / provenance 待 P0-0 发布时确认。

## 8. 当前进度（滚动）

| 项 | 状态 |
| --- | --- |
| R0 原生微前端模型 + 端口重试 + `./dev` helper + 示例/测试 | ✅ 2026-12-21 |
| LICENSE / 版本号 0.3.0-beta.1 / 发布清单字段 | ✅ |
| P0-3 start/stop/restart | ✅ 2026-12-24（`pnpm test` 36/36；e2e 见下） |
| P0-0 打包方式、CI、npm pack 安装验证 | ✅ 2026-12-30（发布准备 + GitHub tarball；npm 实际发布未执行，见 §9） |
| P0-4 snapshot 发布 | ✅ 2026-12-24（`pnpm test` 44/44；CLI e2e 见下） |
| P0-5 nginx 生成 | ✅ 2026-12-24（`pnpm test` 49/49；对照见下） |
| P0-6 多语言回归（blog-platform） | ✅ 2026-12-24（`pnpm test` 53/53；全链路回归见下） |
| P0-7 文档/ADR/CHANGELOG | ✅ 已完成（2026-12-25） |

**P0-3 落地结果（2026-12-24）**：新增 `start` / `stop` / `restart`（detached 后台、日志 `.orkit/logs/start/<repo>__<project>.log`、健康门禁通过后返回）；`InstanceRecord` 扩展 `source`/`mode`/`logFile`/`pgid`/`psLstart`/`psCommand`（`dev` 同步写入 `source=dev`）；`status` 的 INSTANCE 列显示来源（`:5250 running (start)` / `:5251 running (dev)`，JSON `projects[].instance.source` 为 `dev`/`start`/`lease`）；`stop` 只停 `source=start` 的后台实例（身份校验：pid 存活 + `ps lstart` + `ps command`；SIGTERM→6s→SIGKILL；可选 `tasks.stop`；`dev` 会话实例 `skipped`、陈旧记录 `cleaned`）；`start` 不做绑定期端口重试（只在分配期避让，`--port-retries` 只属于 `dev`）；`start` 命令解析 `tasks.start` ?? `tasks.dev`，显式 `tasks.start` 且有 build 命令时默认先以 `mode=dev` 构建一次（`--skip-build` 跳过）；`start`/`stop`/`restart` 由 `.orkit/locks/instances.lock` 串行。测试：`pnpm test` **36/36**（新增 `process-info` 测试 7 项：`evaluateInstance` 的 exited/active/mismatch/`--force`/旧记录、`sampleProcess`）。e2e：`examples/micro-frontend` `start` 3 个工程（master 5250 / admin 5251 / storage 5252）、重复 `start` 幂等、`stop` 全停、`stop --project`、`restart` 全部 PID 变化且端口不变、`restart --project admin`（admin 停止并重启，master `already-running`，storage 不动）；`examples/custom-modes` `start`/`stop`（api 19905 / web 15175）；前台 `dev` 会话被 `stop` 跳过且监听仍在；手动 SIGKILL 后台进程后 `stop` 报 `cleaned`；`--json` 形态符合约定。未单独 e2e：`tasks.stop` 优雅停路径、显式 `tasks.start` 的启动前 build；blog-platform 的真实 Spring server 验收由 P0-6 接续（已于 2026-12-24 完成，见下）。

**P0-4 落地结果（2026-12-24）**：新增 `packages/orkit/src/snapshot-release.ts`（snapshot 全流程：根 `releases` 版本源、发布集 diff、清空确认、按 `dependsOn` 构建/归档、元数据与失败语义）；工作区 `release.strategy: 'project' | 'snapshot'`（默认 `project`，非法值 `RELEASE_STRATEGY`），工程 `release.module`（默认工程 id）与 `release.artifacts`（`from` 字符串/按 mode 对象、`to`、`exclude`）；`release.strategy: 'snapshot'` 时加载期校验 `SNAPSHOT_MODULE_DUPLICATE` / `SNAPSHOT_ARTIFACTS_MISSING`；CLI `release` 新增 `--strategy` / `--force`，`--yes` 透传，`commands/release.ts` 按策略分派，snapshot 下 `--bump` 抛 `UsageError`（project 分支逻辑与输出不变）；`runTask` 新增 cwd 覆盖，snapshot 构建在仓库根（`project.repoPath`）执行；`release-info.json`（micro-devkit 兼容字段：`schemaVersion`/`releasedAt`/`mode`/`versioned`/`modules`）、`manifest.json`（含 `strategy: 'snapshot'`、产物 sha256/size、repos、failures）与非 dev `history/<releaseId>.json` + `.orkit/state/release-state-<mode>.json`（`versions` 合并）；dev 模式共用 outDir、版本目录 `dev`、`current -> dev`，不写 history/状态并提示再跑 prod 刷新；缺产物记 `OUTPUT_MISSING`（不跳过），部分成功 manifest `partial`、退出码 1（`RELEASE_FAILED`）。

测试与验证：`pnpm typecheck` 通过；`pnpm test` **44/44**（新增 `packages/orkit/test/snapshot-release.test.ts` 8 项集成测试：首次/增量/noop + `--force` + `--project`/dry-run/清空确认/dev/缺产物 partial/校验）。CLI e2e（临时 fixture 三模块 portal/admin/sdk）：`release --dry-run` 打印计划；首次 `release --yes` 产出 `release/web/portal/1.0.0/index.html`、`release/web/admin/0.2.0/main.js`、`release/sdk/1.0.0/client-sdk-1.0.0.jar`（glob 取最大 + exclude 掉 sources/-original）及各自 `current` 软链、`manifest.json`、`release-info.json`、`history/<id>.json`、`.orkit/state/release-state-prod.json`；根 releases admin 0.2.0→0.2.1 后再发仅 admin 发布，outDir 清空后 portal/sdk 目录不存在，`release-info.modules = { admin: '0.2.1' }`，state 合并；无变化再发 noop，`--force` 全 3 模块，`--project` 仅该模块；`--mode=dev` 版本目录 `dev`/`current -> dev`/`release-info.mode=dev`、无 history、不写 release-state-dev.json、prod state 不变；删 portal 产物后 `--force --skip-build` → portal `OUTPUT_MISSING`、其余成功、manifest `partial`、退出 1。兼容回归：`examples/custom-modes release --mode=staging --dry-run --allow-dirty`（project 策略）输出不变。**未做（P0-4 落地时）**：`flat` 布局未单测；`--bump` 不支持 snapshot（需直接改根 `package.json.releases`）；`--overwrite` 不适用 snapshot，缺产物无 `--allow-missing-artifact` 降级。

**P0-5 落地结果（2026-12-24）**：`types.ts` / `config.ts` 新增顶层 `nginx` 配置解析校验（`webRoot` 必填绝对路径且不含 `..`、`listen` 1–65535 整数、`serverName` 非空、`apiUpstream`/`apiPrefix`/`clientMaxBodySize` 非空、`directProxyPrefixes` 字符串数组、`proxyReadTimeoutSeconds` 正整数、`websocketRoutes` 数组且条目 `path`/`upstream` 必填、`stripPrefix`/`accessLog` 为布尔、`readTimeoutSeconds` 正整数；未知字段 `UNKNOWN_FIELD`，其余非法 `NGINX_CONFIG`，加载期收集报错退出 2；`nginx` 段可省）与 `runtime.webDir`（基座/微应用静态目录名，安全相对路径）；新增 `packages/orkit/src/deploy/nginx.ts` 渲染器与 `packages/orkit/src/commands/nginx.ts` + CLI `nginx` 子命令：`orkit nginx [--web-root <abs>] [--layout flat|versioned] [--listen <port>] [--server-name <name>] [--out <path>] [--stdout] [--json]`，默认写 `<工作区>/deploy/nginx.conf`（目录自动创建；`--out` 可改相对/绝对路径），`--web-root`/`--layout`/`--listen`/`--server-name` 逐项覆盖（`--layout` 默认取 `release.layout`），与 `release.strategy` 无关（`project` / `snapshot` 均可生成）。生成内容（对齐 micro-devkit `devkit-nginx`）：3 行头注释（ISO 生成时间、`versioned`/`flat` 布局说明、重新生成提示）；`server { listen; server_name; ... }`；配置 `apiUpstream` 时 `client_max_body_size`（默认 `100m`）、`/api/` 去前缀代理（`apiPrefix` 默认 `/api` → `proxy_pass <upstream>/`）、`directProxyPrefixes` 每前缀 `location ^~` 原样透传（`/assets`、`/actuator`）、公共代理头（`proxy_http_version 1.1`、`Host`、`X-Real-IP`、`X-Forwarded-For`、`X-Forwarded-Proto`、`proxy_buffering off`、`proxy_request_buffering off`、`proxy_connect_timeout 30s`、`proxy_send_timeout`/`proxy_read_timeout` 取 `proxyReadTimeoutSeconds` 默认 600）；`websocketRoutes` 按序渲染 `location ^~ <path>/`（`stripPrefix` 默认 `true` → `proxy_pass <upstream>/` 剥离前缀，`false` 保留原始路径；`readTimeoutSeconds` 默认 `3600`；`accessLog` 默认 `false` → `access_log off;`，`true` 不写；Upgrade/Connection）；基座 `root <webRoot>/<webDir>/current`（`flat` 不带 `current`）+ `try_files $uri $uri/ /index.html` + `location = /index.html` no-cache；微应用 `^~ <entryPrefix>/` alias + try_files + `= <entryPrefix>/index.html` no-cache（微应用按 `projects` 声明顺序；未配 `webDir` 输出 `# NOTE: ...` 并跳过其 location）；基座未配 `webDir` 用工程 id 并输出 NOTE；无 master → `ConfigError MICRO_MASTER_MISSING`；末尾静态资源正则（js/css/字体/图片等）`expires 30d` + `Cache-Control "public, immutable"`。`--stdout` 只把配置写 stdout（不写文件、前后不混日志、告警走 stderr、忽略 `--json` 包装）；`--json`（非 stdout）`data` 为 `{ stdout:false, out, outPath, layout, webRoot, listen, serverName, microApps }`；`--layout` 非 `flat|versioned` 或 `--listen` 非 1–65535 报 `UsageError`（退出 2）；缺 `webRoot` / 非绝对 / 含 `..` → `NGINX_CONFIG`，无 master → `MICRO_MASTER_MISSING`。

测试与验证：`pnpm typecheck` 通过；`pnpm test` **49/49**（新增 `packages/orkit/test/nginx.test.ts` 5 项：versioned 全量渲染含 API/直连/WebSocket 两种 `stripPrefix` 与 `accessLog`；flat 布局 + CLI 覆盖；基座无 `webDir` NOTE + 无 master 报错；`nginxCommand` 默认/自定义输出；缺 `webRoot` 与非法配置报错）。CLI e2e：默认写出 `deploy/nginx.conf`（4784 字节）；`--out ops/site.conf --web-root /data/web --listen 8001 --server-name x.test` 生效；`--json` 形态正确；发布产物（publish dist 50 项）`nginx --stdout` 输出 127 行。**与 micro-devkit 旧生成器对照（2026-12-24）**：在等价参数下 `micro-devkit` 输出 127 行，原生 `orkit nginx --stdout` 同为 127 行，**第 4 行起正文逐字节一致**，仅头注释工具名（`micro-devkit devkit-nginx` vs `orkit nginx`）与时间戳不同。**未做 / 限制**：`orkit nginx` **只提供生成器，不执行同步、不运行 `nginx -t`/reload、不部署/回滚**；`deploy`/`rollback` 仍未实现；生成器按配置原样渲染，不自动判断路由是否仍需要。

**P0-6 落地结果（2026-12-24）**：`tasks.ts` 新增 `resolveTaskExecution`（由 `runTask` 调用）：任务覆盖对象 `TaskOverrideObject`（`tasks.<name>` 为 `{ command, ... }`）的 `cwd`（相对工程根解析，也可写绝对路径；调用方显式 cwd 如 snapshot 在仓库根执行时优先）、`env`（`EnvMap`：`string | number | boolean | null`，`null` 删除；合并顺序 `process.env` → 工程 `env.defaults` → 任务 `env` → 调用方注入 env（dev/start 的 `PORT`/`ORKIT_SERVICES` 等，最高））、`timeoutMs`（正数毫秒，传给子进程执行器；超时 SIGTERM→5s→SIGKILL；调用方 `timeoutMs` 优先）真正生效，`runTask` 子进程实测覆盖后的 cwd 与 env；`inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` 仍仅解析/校验/忽略。`config.ts`：`PROJECT_TASKS` 加载期校验（退出 2）补全——`command` 为空/类型非法、按模式对象的模式值非字符串、`cwd` 非非空字符串、`env` 非对象或值类型非法、`timeoutMs` 非正数。`adapters.ts`：`maven-module` 的 `build` 仍 `mvn -B -DskipTests package`，`dev`/`start` 新增默认 `mvn -B -DskipTests spring-boot:run`（面向单模块 Spring Boot 工程），`install` 仍无默认（`orkit install` 记 `skipped`，适配器无 install 任务）；多模块聚合工程需用 `tasks.start` 覆盖（如 `java -jar …`）。`commands/release.ts`：`project` 策略 manifest 显式写 `strategy: 'project'`（`snapshot` 写 `strategy: 'snapshot'`；旧 manifest 缺省字段仍视为 `project`）。

**blog-platform 迁移与回归（2026-12-24，工作区外，不进 orkit 仓）**：删除旧 `orkit.config.mjs`（legacy `dir`/`type`/`version`/`build`/`release: true` 字段），新增 v1 `orkit.config.ts`：`schemaVersion: 1`、`repos: { self: { path: '.' } }`、`release: { outDir: 'release', devOutDir: 'release-dev', layout: 'versioned' }`；`admin`（root `blog-admin`、`vite-app`、outputs `['.output/dist_{mode}']`、tasks.build `{ dev: 'npx vite build --mode dev', prod: 'npm run build:prod' }`、runtime `port.preferred 5174` + `health: { http: '/' }` + `healthPolicy` 500/60000）、`web`（root `blog-web`、同样式 build 覆盖与 outputs、`port.preferred 5173` + `health: { http: '/' }`）、`server`（root `blog-server`、`maven-module`、outputs `['blog-web/target/blog-web-*.jar']`、tasks.build `'mvn -B -DskipTests package'`、tasks.start `'java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev'`（多模块用 `java -jar` 而非 `spring-boot:run`；显式 dev profile，默认 active 是 prod）、runtime `port.fixed 9002` + `health: { tcp: 9002 }`（无 actuator）+ `healthPolicy` 500/180000）；前端不设 `tasks.dev`/`tasks.start`，`start` 走 `tasks.dev` 回退（`pnpm run dev`，按 pnpm-lock 检测），避免显式 `tasks.start` 触发启动前 build。新增 `versions.json`（`admin`/`web`/`server` 均 `0.1.0`）；`.gitignore` 增加 `.orkit/`；两个 `vite.config.ts` 的 `server` 改为读注入的 `PORT`（`...(process.env.PORT ? { port: Number(process.env.PORT), strictPort: true } : {})` + 原 proxy；未注入时保持 Vite 默认，独立 `pnpm dev` 可用）；`git status`：两个 `vite.config.ts` modified，`orkit.config.ts`、`versions.json`、`.gitignore` untracked。**备份**：`/tmp/blog-platform-p06-backup-20261224-170813/`（旧 `orkit.config.mjs`、两个 `vite.config.ts`、`.gitignore`）；旧 legacy 归档（`release/`、`release-dev/` 旧 JSON 结构）整体移至 `/tmp/blog-platform-legacy-release-20261224-175504/`，新的 v1 归档已重建。

回归结果（真实执行）：`plan` 1 仓 3 工程，server build `mvn -B -DskipTests package`、admin/web build `npm run build:prod`，执行顺序 admin→server→web（同层按 id）；`build` server 成功（Reactor `blog-common`/`blog-web` SUCCESS，产出可执行 `blog-web/target/blog-web-0.0.1-SNAPSHOT.jar` 65,759,579 字节）、admin prod 成功（约 54s，136 产物）、web prod 成功（约 12s，60 产物）；`dev --project web --project admin` 实跑时 5173 被外部已有进程占用，orkit 分配期避让 → admin **5174**、web 自动顺延 **5175**，两地址 HTTP 200，实例 `source=dev`，Ctrl+C 退出 **130**、自有监听释放、外部 5173 未触碰；`start --project web --project admin` 后台 web 5175 / admin 5174 就绪返回 0，`status` 显示 `:5174 running (start)`、HTTP 200，`stop` → 2 stopped、instances 清空、端口释放；`release --mode=dev` 3 成功 / 0 失败，admin 136 产物、web 60 产物、server 1 产物（`server/0.1.0/blog-web-0.0.1-SNAPSHOT.jar`，65MB），各工程 `SHA256SUMS` + `current -> 0.1.0`，manifest v1 `strategy: project`、`mode: dev`、`status: success`；`release --mode=prod --allow-dirty` 3 成功，manifest releaseId `20261224-175959-2201`、`mode: prod`、`strategy: project`、`status: success`、`versions` 三项 0.1.0、`repos.self { commit: '482eaa0…', branch: 'main', dirty: true }`、`failures: []`，写 `release/history/<releaseId>.json` 与 `.orkit/state/release-state-prod.json`，`release/{admin,web,server}/{0.1.0}/` + `current` 结构刷新；`doctor`（prod）所有项 OK，`发布清单 20261224-175959-2201（success）`，`体检通过`，exit 0（v1 manifest + 归档大小/sha256/current 校验通过；此前旧 manifest 会 WARN 旧格式）；`status`（prod）各工程 `RELEASE 0.1.0`、`LAST BUILD succeeded`，`status --mode=dev` 也可读 dev 归档；Spring jar 后台启停：`start --project server --skip-build` 启动 `java -jar … --spring.profiles.active=dev`（dev profile，连接其 dev 配置的外部中间件），约 24–26s 就绪（日志 `Started BlogApplicationStarter in 23.961 seconds`），TCP 健康 9002 通过，`status` 显示 `self/server … :9002 running (start)`，随后 `stop --project server` → stopped、9002 释放、exit 0（仅短暂拉起后立即停止）。

测试与验证：`pnpm typecheck` 通过；`pnpm test` **53/53**（新增 `packages/orkit/test/tasks.test.ts` 4 项：`resolveTaskExecution` 优先级；`runTask` 子进程实测 cwd/env 生效；`maven-module` dev/start 默认命令；任务覆盖校验 `PROJECT_TASKS`）。**未做 / 限制**：`orkit install` 未在 blog-platform 重跑（依赖已就绪；Maven 无 install 默认）；`restart` 未在 blog-platform 单独跑（P0-3 示例已覆盖）；`tasks.inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` 仍不生效；任务覆盖的 `cwd`/`env`/`timeoutMs` 目前经 `runTask` 执行路径生效，`dev`/`start` 常驻进程仍固定工程根 cwd、由启动流程注入 env（不读取任务级 cwd/env/timeoutMs）；Spring 用 dev profile 短暂启动验证后已停止。**剩余**：P0-0 npm 发布按用户要求暂缓；P0-7 文档/ADR/CHANGELOG 已完成（2026-12-25，见下）。

**`doctor` 修复（2026-12-25）**：修复 `doctor` 对 snapshot versioned `current` 软链的误报（此前按工程 id 拼 `<releaseRoot>/<id>/current`，只适配 `project` 布局）；在 `manifest.strategy === 'snapshot' && project.current` 时改用 `path.resolve(releaseRoot, project.current)`，并在 `snapshot-release.test.ts` 新增 fixture 三工程 `current` 校验回归；`pnpm test` **54/54**、`pnpm typecheck` 通过、`pnpm build:publish` 重建（dist **50 项**）。另：`pnpm doctor`（不带 `run`）会命中 pnpm 内置命令，请用 `pnpm run doctor` / `pnpm exec orkit doctor`；`release` 带参数建议 `pnpm exec orkit release ...`（`pnpm release` 可能被 pnpm 自身解析）。

**剩余（2026-12-25，P0-7 完成后）**：**0.3.0-beta.1 的功能范围已全部收尾**（R0 + P0-3/4/5/6 + P0-7）；**P0-0 npm 发布工程暂缓**（未发布 npm、未打 tag、未验证发布 CI）；后续为 Phase 1（缓存/affected 等）与 deploy/rollback 等路线图项。

> 2026-12-25 增量（`a1e29b8`）：**release 交互式版本选择 / snapshot `--bump` / `--pack-only` 仅打包** 已完成并提交（`a1e29b8`）；`pnpm test` **105/105**、publish dist 62 项；详见文末「release 增量（`a1e29b8`）」。

---

**P0-7 落地结果（2026-12-25）**：决策台账 [decisions.md](decisions.md) 更新为 0.3.0 口径（D-019 修订；D-030~D-039 新增：放弃兼容层、原生微前端、端口预分配/重试、后台生命周期、双发布策略、nginx 生成、任务覆盖与 maven 默认、版本/许可/发布节奏、验收、文档分层；D-001/002/003/009/010/017/021/026/028/029 加「0.3.0 更新」）。参考文档同步：`design.md`（1204 行，新增实现状态对照，未实现部分标 ⏳）、`workspace-config-schema.md`、`lifecycle-commands.md`、`modes.md` 按源码重写；`README.md` 重写、`CHANGELOG.md` 新建（`[0.3.0-beta.1] - Unreleased`）；`task-graph-and-cache.md` 标明 Phase 1 设计稿未实现。手册同步修正源码核对出的偏差：dev 重试耗尽按最后失败原因（`HEALTH_TIMEOUT`/`DEV_EXITED`，非 `PORT_CONFLICT`）、`start` 不做拓扑分层（按依赖闭包顺序、请求工程在前）、build 仅跳过直接下游、release partial 的 JSON `ok:false`（仅输出 error）、`--keep` 非 release 参数（`release.keep` 配置不 GC）、`--since` 在 release 被忽略、`versions.json` 多仓键规则（全局唯一短键或全限定，禁止混用）、`ORKIT_SERVICES` 仅含分配到端口的工程、`env.required` 在任务 env 之前校验、snapshot 下 `status --mode=dev`/`doctor --mode=dev` 的归档读取边界、`status --project` 宽松过滤。**仍未做**：P0-0 发布工程（暂缓）；Phase 1 缓存/affected 与 deploy/rollback（路线图）。


---

**release 增量（`a1e29b8`，2026-12-25）**：在 P0-7 收尾后按用户要求补齐「发版时交互选 patch/minor/major」与「不需要版本号、只想打包」：

- **交互式版本选择（真实 TTY；逐模块，2026-12-25 二次修订）**：`orkit release` 先显示各模块当前版本与升级预览，再弹**顶层菜单**（`1) 逐模块选择…` 默认高亮 / `2–4) 全部模块统一 patch|minor|major` / `5) 不升版本` / `6) 仅打包` / `7) 取消发布`；选 1 进入**逐模块版本矩阵**：每行 `模块 当前版本 → 升级后版本 [级别]`，`↑`/`↓` 选模块，`1`/`2`/`3` 设 patch/minor/major，`0` 不升，`Enter` 确认，`q` 取消，`p` 仅打包——**不同模块可独立选级别**（例如只升 admin）。选级别自动改写版本文件（project：`versions.json`/Node `package.json.version`；snapshot：根 `package.json.releases[module]`）并发布，**不自动 commit**；**只有设了级别的模块被升版并进入本次发布集**（snapshot 发布集 = 升版 ∪ 版本 diff；project participants = 被选升级工程）。取消（顶层 7 / 矩阵 q / Ctrl+C）→ 退出 **130**、`RELEASE_CANCELLED`、不改任何文件；snapshot 非空 `outDir` 且无 `--yes` 时 TTY 下 `[y/N]` 清空确认（回车/N 取消 130，不写 bump；y 继续）
- **snapshot `--bump`**：此前报 `UsageError` 的限制被取代；自动改写根 `releases[module]` 并全量发布参与工程，`--dry-run` 仅预览，脏仓被拦工程不写 bump，`--mode=dev` 允许 bump（产物目录仍 `dev`、不写 state/history）。
- **`--pack-only` 仅打包（+ `--pack-dir <dir>` / `--no-prompt`）**：不读/校验/要求版本、不写版本文件、不写 release-state/history/release-info、不改 `current`、不触碰正式发布产物、不检查脏仓；仍构建（`--skip-build` 可跳过）；flat 输出到 `release/packages/<releaseId>/`（或 `--pack-dir`；2026-12-28 起与正式发布共用 `release/` 根，正式发布清空时保留）；pack manifest `packOnly:true`（无 versions/layout/current）；失败语义同 release；拒绝工作区根/outDir/devOutDir 作打包目录；非空自定义 pack-dir 需 `--yes`；与 `--bump` 互斥；默认 `release/packages/` 未自动 gitignore。
- **验证**：`pnpm test` **105/105**（`a1e29b8` 时新增 prompt 5、snapshot bump/pack 6、project bump/pack 6；键盘选择器增量 prompt +5；逐模块矩阵增量 prompt +5）；`pnpm typecheck`、`pnpm build:publish`（dist 62 项）；**真实 iTerm2 终端**实操通过：统一 minor（↑↑→Enter→`[y/N]` y）；q → `已取消`、`EXIT=130`；**逐模块**：顶层 Enter→矩阵选择模块→设级别→Enter→y → 只升并只发布所选模块；project 临时 fixture 同样验证只选 web patch → 只发 web 1.0.1（api 保持 1.0.0）。非交互 CLI e2e：`--bump patch --project web-admin --yes` → 仅 admin 0.2.0→0.2.1；`--pack-only --pack-dir my-pack` → 3 工程 flat 文件、`package.json` 与 release manifest 哈希不变。伪终端交互 e2e（snapshot 与 project 临时 fixture）：选 1/2 自动升级并归档、选 1+确认 n → 130 无改动、选 5 → 仅打包且版本/release manifest 不变、`--no-prompt` 回退非交互。
- **未做/限制**：不保留 prerelease 后缀、不自动 commit/tag、不从 git tag/CI 取版本；交互仅 TTY；仅打包不做脏仓检查。**P0-0 仍暂缓，未发布 npm**；其余 0.3.0-beta.1 范围与遗留同前。

**时间戳本地化修复与格式化（2026-12-25）**：`startedAt` / `createdAt` / `updatedAt` / `releasedAt` 等持久化时间由 UTC `…Z`（`Date.toISOString()`）改为**本地可读时间** `YYYY-MM-DD HH:mm:ss`（如 `2026-12-25 14:49:47`，与 `releaseId` 本地时间一致）；`status` 的 `LAST BUILD` 显示 `YYYY-MM-DD HH:mm:ss（相对时间） <status>`，表头注明本地时区 `UTC+08:00`。旧 `…Z` 数据仍可读并换算。新增 `src/time.ts`（含 `formatRelativeTime`、`timezoneLabel`）与 `test/time.test.ts`（5 项）；`pnpm test` **105/105**。**仍未发布 npm、P0-0 暂缓、未部署**。

---

**发布根统一与产物自定义增量（2026-12-28）**：按用户反馈把仅打包并入 `release/`，并提供声明式路径模板与函数钩子：

- **仅打包并入 `release/`**：`release.packOutDir` 默认改为 `<release.outDir>/packages`（即 `release/packages`；实际目录 `release/packages/<releaseId>/`；`--pack-dir` 仍可单次覆盖）；snapshot 清空 `release/` 时保留该目录（`clearReleaseRoot(releaseRoot, preserveRel)`）；`outDir` 中只有仅打包目录时正式发布无需 `--yes`，有正式产物/其他文件时仍需 `--yes`；`packOutDir` 为空/等于工作区根/`outDir`/`devOutDir` 加载期 `RELEASE_DEFAULTS`。外部工作区迁移后 `.gitignore` 只需保留 `release/` 忽略项（不再需要 `.release-packages/` 行）。
- **路径模板 `release.artifacts[].to`**：占位符 `{project}` `{repo}` `{module}` `{mode}` `{strategy}` `{releaseId}` `{version}`；`{version}` 仅 flat 正式发布可用（versioned 自动追加 `<version>/`，模板中使用在加载期报 `ARTIFACT_TEMPLATE`；仅打包不解析版本，使用在打包开始时 `ConfigError ARTIFACT_TEMPLATE`）；未知占位符/非法花括号/绝对路径/`..` 越界加载期 `ARTIFACT_TEMPLATE`；dry-run 渲染预览，正式/仅打包共用渲染。新增 `src/artifact-template.ts`。
- **产物钩子 `release.hooks.afterPack` / `afterRelease`**：仅允许这两个函数；`afterPack` 用于仅打包、`afterRelease` 用于正式发布（project/snapshot 均支持），在产物落盘后、manifest 写入前调用（仅成功产物且非 dry-run）；上下文含 `kind/dir/releaseId/mode/strategy/layout/status/manifestPath/releaseInfoPath?/projects/artifacts/log`；返回后 orkit 重扫各成功工程产物根并重算 manifest 的 `path/size/sha256`（project 策略重写 `SHA256SUMS`）；钩子抛错 → 失败项 `HOOK_FAILED`（id `release.hooks.afterRelease` / `release.hooks.afterPack`）、退出 1、manifest 仍按磁盘实际内容写出（partial/failed）；配置非法 `RELEASE_HOOKS`。新增 `src/release-hooks.ts`；导出 `ReleaseHookContext`/`ReleaseHooks` 等类型。
- **验证**：`pnpm test` **105/105**（新增 `test/artifact-template.test.ts` 3 项、`test/release-hooks.test.ts` 8 项、`snapshot-release.test.ts` +6（4 模板 e2e/校验 + 嵌套 packOutDir 保留确认 1 + `--strategy=snapshot` 运行期 `{version}` 守卫 1）、`release-pack.test.ts` packOutDir 冲突/默认值校验扩展、共享根保留 1 项）；`pnpm typecheck` 通过；`pnpm build:publish` dist **62 项**。
- **未做/限制**：模板仅用于 snapshot `release.artifacts[].to`；钩子仅有 `afterPack`/`afterRelease` 两个时点（无 before/任务/部署钩子），无超时/沙箱；不自动为自定义 `packOutDir` 写 `.gitignore`；钩子修改产物根之外的额外文件不会进入 manifest。

---

## 9. 2026-12-30 发布准备、GitHub tarball 与 npm 条件发布

**背景**：用户要求「npm 发布可以准备，但展示不考虑，能在 GitHub 仓库生成 tar 包就行」，随后补充：公开仓库不要保留内部项目引用；npm 发布做成条件判断——「如果配置了 `NPM_TOKEN` 就发 npm」。GitHub 仓库 `https://github.com/qsyjlab/orkit.git` 创建时为 SHA-256 对象格式，本地历史为 SHA-1，无法直接推送（GitHub 不支持原地切换算法；按 GitHub 文档以匹配 SHA-1 的新仓库替换空仓库）。

**已完成**：

- **公开仓库清理与历史重置**：删除内部迁移/历史清单文档，清除文档、示例、源码注释与测试中的内部项目引用并改用通用示例名称；公开分支与 tag 重置为单一干净初始提交 `b0fe4be`。因 force-push 后 GitHub 仍可按 SHA 访问旧提交（旧对象缓存），进一步把旧仓库转为私有归档，并新建公开仓库推送干净历史；旧仓库的旧 Release 与更早 Actions 运行记录在归档前已删除，公开仓库为全新 Release/Actions。原历史仅保存在本地备份 bundle，不推送；公开仓库只含 tag 指向的初始提交 `b0fe4be` 与后续文档更新提交。远端 `LICENSE` 使用本仓库自身的 MIT LICENSE（`Copyright (c) 2026 orkit contributors`）。
- **GitHub 仓库**：原 SHA-256 空仓库改名为 `qsyjlab/orkit-sha256-backup` 并归档（仅含 GitHub 自动生成的 LICENSE；当前凭据缺少 `delete_repo` scope，DELETE API 返回 403，可在 GitHub 网页删除）；旧历史仓库转为私有归档 `qsyjlab/orkit-private-archive-20261230`（private + archived，待手动删除）；公开仓库为新建的 SHA-1 仓库 `qsyjlab/orkit`，推送 `main`、`feat/0.3.0` 与预发布 tag `v0.3.0-beta.1`（tag 指向 `b0fe4be`；`main`/`feat/0.3.0` 之后追加文档更新提交）。
- **包元数据**：`packages/orkit/package.json` 新增 `author` / `repository`（`git+https://github.com/qsyjlab/orkit.git`，directory `packages/orkit`）/ `homepage` / `bugs`；移除 pnpm 专有的 `publishConfig.directory`（保留 `access: public`）。`scripts/build-publish.mjs` 将新增字段复制进 `publish/package.json`。
- **干净 checkout 可安装**：移除 `publishConfig.directory` 后，示例 workspace 依赖从 `packages/orkit/publish` 链回 `packages/orkit` 源码包，`pnpm install --frozen-lockfile` 在未构建 `publish/` 的干净 checkout 上可用；`pnpm-lock.yaml` 已刷新。外部 `file:` 消费者仍指向 `packages/orkit/publish`。
- **本地 tarball**：根脚本 `pnpm pack:tarball` 与 `scripts/pack-tarball.mjs` 生成 `dist-package/orkit-0.3.0-beta.1.tgz`（90 文件）与 `SHA256SUMS.txt`（已 gitignore）；`pnpm publish:dry` 为 `npm publish ./packages/orkit/publish --dry-run --access public`。
- **CI（`.github/workflows/ci.yml`）**：push `main`/`feat/0.3.0` + PR + 手动；Node `22.12.0` / `24.x` 矩阵；`pnpm install --frozen-lockfile` → typecheck → test → `build:publish` → 源码/产物自检 → `pack:tarball` 并校验 tarball 布局。
- **Release package 工作流（`.github/workflows/package.yml`，workflow 名 `Release package`）**：push `main` 或手动触发 → 构建并上传 `orkit-0.3.0-beta.1` Actions artifact；推送 `v*` tag（或手动选择 tag ref）→ 校验 tag 与 `packages/orkit/package.json` 版本一致 → 创建/更新 GitHub Release（含 `-` 的版本自动 `--prerelease`）并附 `.tgz` + `SHA256SUMS.txt`；发布前做临时空项目的干净安装 smoke test（`orkit --help`、`import('orkit')`、`import('orkit/dev')`、配置导入 `defineWorkspace`、`orkit -C examples/micro-frontend micro plan`）。
- **npm 条件发布**：删除独立 `publish.yml`。`package.yml` 在 tag 完成 GitHub Release 后读取 `secrets.NPM_TOKEN`：非空且 `npm view orkit@<version>` 未命中 → 写临时 npmrc（chmod 600、退出清理）并执行 `npm publish ./packages/orkit/publish --access public`；该版本已存在则跳过；Secret 未配置则在 job summary 记录跳过，工作流仍成功。GitHub Actions 不能在触发层判断 Secret 是否存在，判断在发布步骤内通过环境变量完成。`provenance` 未配置，npm 页面/README 展示未处理。
- **手动补跑**：在 Actions → `Release package` → Run workflow，ref 选择 `main`（只产出 artifact）或对应 tag（如 `v0.3.0-beta.1`，重建 Release 资产并按 `NPM_TOKEN` 判断是否发布 npm）。

**验证（本地）**：`pnpm install`（链接更新）；`pnpm typecheck` 通过；`pnpm test` **105/105**；`pnpm build:publish`（dist 62 项，publish 90 文件）；`pnpm pack:tarball` 生成 `dist-package/orkit-0.3.0-beta.1.tgz` + `SHA256SUMS.txt`；临时空项目 `npm install <tgz>` 后 CLI `--help`、`import('orkit')`、`import('orkit/dev')`、配置导入 `defineWorkspace` 与 `orkit micro plan` 通过；`pnpm publish:dry` 通过（未发布）；`actionlint` 通过；全仓与生成物扫描无内部项目引用残留；Node 22.12 本地验证。

**验证（GitHub）**：

- **CI**：run [`52674136488`](https://github.com/qsyjlab/orkit/actions/runs/52674136488) 成功；`Test (Node 22.12.0)` 与 `Test (Node 24.x)` 两个 job 全部步骤通过。
- **Release package（main）**：run [`52674141042`](https://github.com/qsyjlab/orkit/actions/runs/52674141042) 成功，上传 Actions artifact `orkit-0.3.0-beta.1`（127531 字节 zip，含 `.tgz` 与 `SHA256SUMS.txt`）；npm 发布步骤因未配置 `NPM_TOKEN` 跳过（记录在 job summary）。
- **Release package（tag）**：run [`52674145451`](https://github.com/qsyjlab/orkit/actions/runs/52674145451) 成功；创建预发布 Release [`v0.3.0-beta.1`](https://github.com/qsyjlab/orkit/releases/tag/v0.3.0-beta.1)（id `503392393`，`prerelease: true`，published `2026-12-30T03:51:00Z`），资产 `orkit-0.3.0-beta.1.tgz`（127134 字节，SHA-256 `2ba7ae257f209f4cbe2d823395199f9e7a2ada3f22ced4a0da739d957e8e798b`）与 `SHA256SUMS.txt`。公网下载 `.tgz` 后校验通过，且与本地 `dist-package/orkit-0.3.0-beta.1.tgz` 逐字节一致。
- **npm 条件发布**：tag 运行日志确认输出「NPM_TOKEN 未配置：跳过 npm 发布，仅保留 GitHub Release tarball。」，工作流仍成功；真实 `npm publish` 尚未执行（本地 `pnpm publish:dry` 通过）。
- **公开访问检查**：新公开仓库历史仅初始提交 `b0fe4be` 与后续文档更新提交；旧提交/旧 raw 文件在公开仓库 URL 下不可访问；旧历史仓库 `qsyjlab/orkit-private-archive-20261230` 为私有归档（网页/raw 返回 404）。
- **触发方式说明**：本次会话中 push 未自动产生 GitHub Actions 运行记录（GitHub 后端未投递 push 触发；两个 workflow 经 `actionlint` 校验无错误，`workflow_dispatch` 正常），因此以 `workflow_dispatch` 指定 ref 手动触发验证。后续若 push/tag 未自动触发，可在 Actions 页面 Run workflow 并选择对应 ref 手动补跑。

**未做/限制**：未发布到 npm（当前未配置 `NPM_TOKEN`；配置对 `orkit` 有发布权限的 token 后，重跑 tag 的 `Release package` 即自动发布）；未配置 provenance；未处理 npm 页面/README 展示；Node 24 仅经 CI 验证（本地为 22.12）；`qsyjlab/orkit-sha256-backup` 与私有归档 `qsyjlab/orkit-private-archive-20261230` 待有 `delete_repo` 权限时手动删除；旧历史备份仅保存在本地。

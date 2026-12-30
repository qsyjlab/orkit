# orkit 需求基线与 P0 范围

> 状态：**已对齐（2026-12-03）**。本文是 P0 设计与实现的验收基线；与 `design.md`（长期设计）、`decisions.md`（ADR）冲突时，以本文的**范围决策**为准，字段级细节回到 `design.md` / schema 文档并补 ADR。
> **2026-12-28 增补**：仅打包并入 `release/packages/`、`to` 路径模板与 `release.hooks` 产物钩子（见文末增量）；`pnpm test` 105/105、publish dist 62 项。
> **2026-12-21 修订（R0）**：P0-1/P0-2 的 micro-devkit 兼容层方案已**废弃**，由「原生微前端模型」取代——删除 `src/micro/*`、`./micro` 导出、`port.fromRegistry`、legacy `dev.config.ts` 读取与 `.dev/port-registry.json` 适配；`dev` 改为端口预分配 + 注入 `PORT`/`ORKIT_SERVICES` + 启动期冲突重试；新增 `orkit/dev` helper。下文涉及兼容层/fromRegistry/legacy（含历史兼容层清单与迁移说明）的旧描述仅作历史记录，以 §10 末尾「R0 原生微前端模型」为准。
>
> 已确认的三个口径：
> 1. **生命周期**：`dev` 为前台调试会话；`start` / `stop` / `restart` 为后台常驻生命周期。
> 2. **发布**：双策略——`project`（逐工程版本，保持现状）与 `snapshot`（整仓快照，微前端）。
> 3. **P0 边界**：微前端 dev + snapshot 发布 + nginx 生成；多语言 dev / build / start / stop；移动端（uni-app）与本地 infra（compose）后置。

---

## 0. 一句话

一个 CLI、一套配置模型、一套命令面，同时支撑**微前端工作区**（qiankun 基座 + 微应用 + 多语言后端）与**多语言工作区**（Vite / Maven / Node / 跨仓）的安装、构建、开发、启停、发布与部署配置生成；微前端契约与 micro-devkit 兼容，多语言契约与现有 v1 配置兼容。

## 1. 目标与非目标

**目标（P0）**

- 微前端：一条命令拉起「后端 + 基座 + N 微应用」，端口自动协调、入口地址可读、整组停止干净。
- 多语言：同一套命令完成 Vite + Spring/Maven + Node 的构建与启停，不按语言写分支。
- 发布：微前端整仓快照发布（根版本源 + `to/<version>` + `current` + `release-info`）；多语言逐工程版本化发布（manifest + history + 校验和）。
- 部署配置：由同一份配置生成 nginx server 配置，布局与 release 的 `current` 一致。
- 兼容：micro-devkit 在等价物完成前不删除，双链路可对照（0.3.0 已由原生模型取代，见 R0）。

**非目标（P0 不做）**

- 远程缓存、`--affected`、`cache gc`（Phase 1 独立任务）。
- k8s、Windows、多租户、远程状态。
- 完整 deploy 执行器（SSH / systemd 远端执行）、移动端一等公民、本地 compose 一等公民（P0 用 `script` 兜底）。

## 2. 两类工作区

### 2.1 微前端

基准形态（P0 必须支持；0.3.0 R0 起以原生微前端模型为准，见 §10）：

| 项 | 要求 |
| --- | --- |
| 基座 | 单个 `role: master` 工程，Vite；端口用 `preferred`，可顺延 |
| 微应用 | 多个 `role: micro` 工程；各自声明 `entryPrefix` / `entryPath` / `webDir`，端口由 orkit 预分配 |
| 端口 | 启动前统一预分配并注入 `PORT` / `ORKIT_SERVICES`（R0 起不再读写外部端口注册表） |
| 入口 | `entryPrefix`（Vite base/代理前缀）与 `entryPath`（qiankun activeRule）分离 |
| 代理 | 基座 `vite.config.ts` 通过 `orkit/dev` 的 `createDevProxies` 按注入的实际端口生成代理，路径不改写 |
| 后端 | 至少一个后端服务（如 Spring Boot），端口固定、声明健康检查，由 runtime 任务启动 |
| 发布 | 根 `package.json.releases` 为版本源，`release.artifacts` 声明产物；`outDir` 每次清空重建，`to/<version>` + `current`，写 `release-info.json` |
| nginx | 由同一配置生成（全部微应用前缀 + API 去前缀 + 直连前缀原样代理） |
| 配置 | 原生 `orkit.config.ts`（早期兼容期的 `dev.config.ts` 只读方案已废弃，见 R0） |

**不变量**：端口分配与注入契约稳定；固定端口不漂移；entry 前缀与 nginx 一致；应用接入只改配置与少量 helper 调用，不改业务逻辑；`.orkit/` 不入库。

### 2.2 多语言（基准：blog-platform，及未来跨仓）

| 项 | 要求 |
| --- | --- |
| 工程类型 | `vite-app` / `maven-module` / `node-lib` / `script`，可扩展 |
| 构建 | 按 `dependsOn` 拓扑；工具链按工程检测（pnpm / Maven / Node） |
| 启停 | 一次性任务（install/build）与常驻任务（dev/start）区分；Spring jar 支持后台启停 |
| 任务 cwd | 默认工程根，支持 `tasks.*.cwd` 覆盖（构建在仓根、dev 在模块目录） |
| 发布 | 逐工程版本 + `versions.json`/工程 `package.json`，manifest v1 + `SHA256SUMS` + `history/` |
| 部署 | P0 仅生成静态/nginx 配置；systemd-jar 等执行器 P1 |

## 3. 命令面与生命周期语义

| 命令 | 语义 | P0 状态 |
| --- | --- | --- |
| `plan` / `install` / `build` | 现状语义不变 | 已有 |
| `dev` | **前台**调试会话：聚合日志、健康门禁、Ctrl+C 整组停止、退出码 130；微前端为两阶段启动 | 扩展 |
| `start` | **后台常驻**：detached 启动、写实例/PID/端口、立即返回；已运行则幂等提示（`--force` 重启） | 新增 |
| `stop` | 按实例记录停止：pid 存活 + 命令行匹配 + 端口归属三重校验；SIGTERM → 6s → SIGKILL；可选 `tasks.stop` | 新增 |
| `restart` | `stop` + `start` | 新增 |
| `status` | 工程/版本/实例/端口/健康/发布；实例来源区分 dev 会话 / start 后台 / 外部进程 | 扩展 |
| `release` | `--strategy=project|snapshot`，见 §4 | 扩展 |
| `nginx` | 由配置与发布布局生成 nginx server 配置 | 新增 |
| `micro plan` | 兼容期只读：解析 `dev.config.ts` + 注册表，输出应用清单/端口/入口对照 | 新增 |
| `doctor` | 合并注册表四态（running/starting/conflict/stale）、僵尸监听、陈旧锁；`--fix=L1` | 扩展 |
| `logs` / `deploy` | P1 | 后置 |

**退出码**：`0` 成功（含幂等跳过）、`1` 执行失败、`2` 用法/配置错误、`130` 中断。

**start/stop 细则**

- `start` 只接受声明 `runtime` 的工程；`--project` 可重复；`--skip-build` 复用已有产物。
- 实例记录字段至少：`projectId`、`pid`、`cmdline`、`ports`、`health`、`startedAt`、`mode`、`source`。
- `stop` 默认停全部由 orkit 启动的实例；不触碰外部进程（只报告）。
- 误杀防护：pid 复用检测（cmdline 或启动时间不符则拒绝并提示 `--force`）。

## 4. 发布：双策略

| 维度 | `project`（现状） | `snapshot`（微前端） |
| --- | --- | --- |
| 版本源 | `versions.json` > 工程 `package.json` | 工作区根 `package.json.releases`（可扩展 `versions.json`） |
| 发布集 | `release.enabled` + `--project` | 版本 diff（`releases` vs `release-state`）+ `--force` + `--project` |
| 目录布局 | `outDir/<project>/<version>/` + 每工程 `current` | `outDir/<to>/<version>/` + 每个 `to` 一条 `current` |
| 覆盖语义 | 已存在版本拒绝覆盖 | 每次清空 `outDir` 重建（非 TTY 需 `--yes`） |
| 元数据 | `manifest.json` + `history/` + `SHA256SUMS` | `release-info.json`（仍写 manifest 作为增强） |
| dev 模式 | `release-dev/`，不写历史，严格语义 | 共用 `outDir`，版本目录 `dev` |
| 构建 | 逐工程 `tasks.build[mode]` | 同左，模块构建命令支持按 mode 对象 |
| 产物规则 | `outputs`（glob/`{mode}`/exclude） | `release.artifacts[].from`（支持按 mode 对象）+ `to` + `exclude` |

**共用**：artifacts 解析、大小/SHA256 记录、`current` 软链、nginx 布局、失败语义（缺产物默认失败，`--allow-missing-artifact` 可降级为警告）。

## 5. 配置口径（P0 拟新增字段）

微前端（`orkit.config.ts`，兼容期从 `dev.config.ts` 只读映射）：

```ts
runtime: {
  role?: 'master' | 'micro'            // 缺省为普通服务
  entryPrefix?: string                 // /admin；role=micro 必填
  entryPath?: string                   // /admin；role=micro 必填
  entryProject?: string                // 缺省取唯一 role=master
  port?: { fromRegistry: string }      // 不分配、不注入 PORT，两阶段启动
  webDir?: string                      // nginx 静态目录名，如 admin
}
release: {
  strategy?: 'project' | 'snapshot'    // 工作区级，默认 project
}
nginx?: { webRoot, serverName, apiUpstream, apiPrefix, directProxyPrefixes, clientMaxBodySize, proxyReadTimeoutSeconds }
```

校验：`role=master` 最多一个；`entryPrefix` 以 `/` 开头、不以 `/` 结尾且全局唯一；`entryProject` 必须存在；同一工作区 `fromRegistry` 的 key 不重复；`snapshot` 策略下每个工程必须有 `release.artifacts.to`。

> 字段命名以 ADR 定稿为准；`schemaVersion` 保持 1，采用增量可选字段（不破坏现有配置），并在 `decisions.md` 记录「冻结口径调整为增量兼容」。

## 6. P0 工作包与依赖

| 包 | 内容 | 主要文件（写范围） | 依赖 | 验收 |
| --- | --- | --- | --- | --- |
| **P0-1** 只读兼容层 | `micro plan`、注册表适配器、`dev.config.ts` 读取与映射、`./micro` 子路径导出 | `src/micro/**`、`src/commands/micro-plan.ts`、`cli.ts`、`package.json`、发布脚本 | — | 输出与 micro-devkit 地址表逐项一致；既有微前端工作区零改动 |
| **P0-2** dev 两阶段 + 入口 | `fromRegistry`、两阶段启动、不注入 PORT、入口地址表/`--open`、校验 | `commands/dev.ts`、`tasks.ts`、`config.ts`、`types.ts` | P0-1 | 微前端全链路可起停；老链路不破 |
| **P0-3** start/stop/restart | 后台常驻生命周期、实例记录、安全停止 | `commands/start.ts`、`commands/stop.ts`、`state.ts`、`cli.ts` | — | blog-platform server 与微前端后端 server 可启停 |
| **P0-4** 双发布策略 | `project` 保持、`snapshot` 新增、artifacts `from` 支持 mode 对象、`to` 布局 | `commands/release.ts`、`types.ts`、`config.ts`、`fs-utils.ts`、`version.ts`、`state.ts` | P0-1（字段） | 微前端 snapshot 发布与 blog-platform 回归 |
| **P0-5** nginx 生成 | 配置解析 + 渲染 + 与 release 布局对齐 | `commands/nginx.ts`、`src/deploy/nginx.ts`、`types.ts`、`config.ts` | P0-4 | 生成的 conf 覆盖全部微应用前缀 + `/api` 去前缀 + 直连前缀 |
| **P0-6** 多语言适配与回归 | `maven-module` dev/start 默认、`tasks.cwd`、blog-platform 回归 | `adapters.ts`、`tasks.ts`、`config.ts` | — | blog-platform dev/build/release 回归通过 |
| **P0-7** 文档与 ADR | D-019 修正、D-030+ 新 ADR、README/设计文档同步 | `docs/**`、`README.md` | 各包落地 | 文档与实现一致 |

**关键路径**：P0-1 → P0-2 →（P0-4 → P0-5）；P0-3、P0-6 可并行。

## 7. P0 验收清单

1. 微前端工作区 `orkit micro plan --json`：应用清单、前缀、首选/live 端口、入口 URL 完整；与 micro-devkit 地址表一致。
2. 微前端工作区 `orkit dev`：后端健康 → 基座 → 微应用就绪；地址表打印各入口 URL；Ctrl+C 无残留、租约清理、退出码 130。
3. 既有微前端工作区接入改写后，`pnpm dev:web` 与 `orkit dev` 均可用，无逻辑修改。
4. 微前端工作区 `orkit release --strategy=snapshot --mode=prod`：全部模块、根 `releases` 版本、`web/*` + `jar/` + `sdk/` 布局、current、release-info；`--mode=dev` 版本目录 `dev` 且不碰版本。
5. 微前端工作区 `orkit nginx`：覆盖全部微应用前缀 + API + 直连前缀，与 `deploy/nginx.conf` 对照。
6. `orkit -C blog-platform dev`：Vite + Maven 健康后输出入口；`build` 拓扑正确。
7. `orkit start server` → `status` 显示实例 → `stop` 后端口释放、实例清除；重复 start 幂等；不做误杀。
8. `release --strategy=project` 在 blog-platform 产出 manifest/history/SHA256SUMS/current，与现状一致。
9. 不变量：固定端口不漂移；入口前缀与 nginx 一致；`.orkit/` 不入库。
10. 质量门禁：`typecheck` + 新增 dev-runtime/config/release 双策略测试通过；Node ≥ 22.12；CLI 运行时零新增依赖。

## 8. 风险与待决

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| 两套注册表（`.dev` 与 `.orkit/state`）事实源冲突 | 端口/状态漂移 | `.dev` 为 dev 端口事实源；`.orkit` 仅镜像与审计；清理只走 `doctor --fix` |
| 双配置源（`dev.config.ts` 与 `orkit.config.ts`） | 字段不一致、entryPath 缺失 | 兼容期只读 `dev.config.ts`；`entryPath` 等新增字段写 `orkit.config.ts`；P1 再定合并方案 |
| snapshot 发布清空 `outDir` | 误删历史产物 | 非 TTY 强制 `--yes`；先写 `.orkit/tmp` 校验后 rename；保留 manifest |
| micro-devkit 契约细节偏离 | 联调失败 | P0-1 以「与旧地址表逐项对照」为验收 |
| 验证工作区工作树 dirty 且部分 dev 进程在跑 | 基线不稳 | 验收前 `doctor` + 固定端口占用检查；测试用临时端口范围 |

**待决（P0 内拍板即可，不阻塞开工）**：`fromRegistry` 最终字段名；`webDir` 挂 `runtime` 还是 `release`；snapshot 的 root `releases` 字段名是否复用。

## 9. 需要同步的文档

- `docs/decisions.md`：修正 D-019（独立 → 合并/最终替代）；新增 D-030 微前端角色模型、D-031 外部端口注册表、D-032 release 双策略、D-033 schema 增量兼容口径。
- `docs/workspace-config-schema.md`：新增字段与校验规则。
- `docs/lifecycle-commands.md`：`start`/`stop`/`restart`/`nginx`/`micro plan` 契约与退出码。
- `README.md`：命令表、未实现清单、示例。
- `docs/modes.md`：snapshot 模式下的 mode 语义（dev 版本目录 `dev`）。

## 10. 实施状态（滚动更新）

### P0-1 只读兼容层（2026-12-03 完成）

**交付**

- 新增 `packages/orkit/src/micro/`：`types.ts`（兼容配置/注册表类型）、`config.ts`（defineConfig / validateConfig / devAppEntries / locateMicroConfig / adaptToProjects）、`registry.ts`（注册表读写、mkdir 锁、三栈探测、登记、四态判定、清理）、`compat.ts`（`registerDevApp` / `getLiveDevPort` / `resolveDevPort`）、`proxy.ts`（`createMicroAppProxies`）、`loader.mjs` + `legacy-loader.ts`（legacy 配置加载）、`index.ts`（`./micro` 子路径导出）。
- 新增 `packages/orkit/src/commands/micro-plan.ts` 与 CLI `micro plan [--config]`。
- orkit 原生配置扩展：`runtime.role/entryPrefix/entryPath/entryProject/webDir`、`port.fromRegistry`，含跨工程校验（master 唯一、entryPrefix 与注册表 key 全局唯一、entryProject 可解析）；`dev` 对 `fromRegistry` 显式报 P0-2 待实现。
- 发布链路：`package.json` 增加 `./micro` 导出；`build-publish.mjs` 拷贝 `loader.mjs` 并生成 `./micro` 发布导出。
- 测试：`packages/orkit/test/micro/{registry,config,micro-plan}.test.ts`（node:test，32 项）+ `pnpm test` / 根脚本。

**验证**

- `pnpm typecheck` 通过；`pnpm test` 32/32 通过。
- `orkit micro plan --json`：应用清单（master + 微应用）、首选端口、入口 URL 正确；stale 告警与 micro-devkit `doctor` 判定一致；stderr 无噪音、退出码 0。
- 发布产物（`publish/bin/orkit.mjs`）同样可执行 `micro plan`。

**与 checklist 的差异（记录）**

- 不引入 jiti：用 `module.register` 钩子把 `../micro-devkit/src` 重定向到 orkit 兼容入口，配置由 Node strip-types 直接解析（发布产物同样适用）。
- 注册表函数改为显式 `root` 参数（不依赖模块级 cwd 缓存），并增加 10s 锁总超时（`REGISTRY_LOCK_TIMEOUT_MS` 仍为 5000）。
- `micro plan` 目前只支持 `dev.config.ts`；原生 `orkit.config.ts` 的微前端读取在 P0-2 实现（`NATIVE_MICRO_PENDING`）。

**未做**

- 与运行中的 micro-devkit 地址表逐项对照（避免启动进程；P0-2 实跑 `orkit dev` 时完成）。
- README / 设计文档全量同步（P0-7）。

### P0-2 dev 两阶段 + 入口地址（2026-12-03 完成）

**交付**

- `dev` 支持 `runtime.port.fromRegistry`：spawn 后**不注入 PORT/ORKIT_PORT**，轮询外部注册表拿实际端口，再走健康检查（两阶段）；超时 `REGISTRY_PORT_TIMEOUT`、提前退出 `DEV_EXITED`。
- 地址表改用「浏览器入口」：`role=master` → 自身端口；`role=micro` → `入口工程实际端口 + entryPath`；新增 `ROLE` 列，直连端口仅标注调试用；`--open` 优先打开基座入口。
- 新增 `resolveEntryProject()`（全限定/同仓短名/唯一 master 兜底）与 `dev-runtime.ts`（端口来源识别、注册表轮询、入口地址纯函数）。
- `micro plan` 支持**原生 `orkit.config.ts`**（source=native）：从 `role/entryPrefix/entryPath/entryProject/fromRegistry` 生成应用清单；legacy 模式保留作迁移对照。
- 新增可运行示例 `examples/micro-frontend/`（原生配置 + 1 基座 + 2 微应用 + 注册表契约最小实现），纳入 pnpm workspace。
- 迁移说明（原生配置、前置条件、验证步骤与迁移期边界）并入使用手册与设计文档（P0-7 统一整理）。

**验证**

- `pnpm typecheck` 通过；`pnpm test` 42/42 通过（新增 dev-runtime 与 native micro plan 用例）。
- 示例端到端：`orkit -C examples/micro-frontend dev` → 3 进程启动、端口来自注册表（5250/5251/5252）、健康通过、ENTRY 为 `:5250/admin-page` 等；Ctrl+C 退出码 130、无残留监听、`instances` 清空。
- 非微前端回归：`orkit -C examples/custom-modes dev` 仍按旧路径分配端口（19905/15175）并注入 PORT，退出码 130、清理干净。

**修正**

- **基座（master）同样使用 `fromRegistry`**：基座的 vite 配置也调用 `registerDevApp` 自领端口，orkit 不替任何前端分配端口；早前草案里的 `{ range: [5175, 5199] }` 作废（会在注册表之外重复占端口）。
- 注册表轮询超时暂复用 `healthPolicy.timeoutMs`（微前端默认 60s / 后端 180s），后续如需独立配置再加字段。

**后续（2026-12-03 已推进到真实工作区迁移）**

- 迁移工作区已落地：新增 `orkit.config.ts`、多处 import 切到 `orkit/micro`、`file:` 依赖与 `dev:orkit` / `micro:plan` 脚本。
- 整链 `orkit dev` 尚未实跑：迁移时机器上旧 dev 进程占用相关端口，避免抢端口；停掉旧进程后可验证完整地址表。
- `doctor` 尚未合并注册表四态检查（当前由 `micro plan` 告警兜底）。

### R0 原生微前端模型（2026-12-21 完成；取代 P0-1/P0-2 兼容层）

**决策**：不做 micro-devkit 兼容（不冻结旧 API / 注册表 / 锁协议）；原生契约 = 环境变量 `PORT` + `ORKIT_SERVICES`，并随包提供薄 helper `orkit/dev`。理由与选项对比见对话记录与 `docs/release-0.3.0.md`。

**交付**

- 删除 `packages/orkit/src/micro/*`、`./micro` 导出与发布导出、legacy loader、`fromRegistry` 端口类型/两阶段轮询、`micro plan` legacy 分支；兼容层历史清单归档为已废弃。
- `dev-runtime.ts` 重写：多栈探测、`allocatePorts`（两阶段：`fixed` 保留 → `preferred` 首选空闲保留 → `range` → 被占 `preferred` 向上顺延；`fixed` 不重试）、`buildDevServices`（`ORKIT_SERVICES`：projectId → `{port, role, entryPrefix?, entryPath?, entryUrl?}`）、`detectPortConflict`、`findListenerPid`/`processGroupOf`、入口地址。
- `dev`：启动前一次性分配全部端口；所有 runtime 工程注入 `PORT`/`ORKIT_PORT`/`ORKIT_SERVICES`；启动期端口冲突（外部进程占用或 EADDRINUSE/BindException）自动重新分配并重启非 fixed 工程（保留健康 fixed 工程），默认重试 3 次（`--port-retries 0-20`）；会话锁 `.orkit/locks/dev.lock`；选中微应用自动带上 `entryProject`。
- 新增 `src/dev-helper.ts`（`orkit/dev`）：`devPort/devServices/devService/createDevProxies/isOrkitDev/parseDevServices`，只读 env，非兼容。
- `micro plan`：仅 native，列 `APP/ROLE/DIR/COMMAND/PLANNED/LIVE/ENTRY`；LIVE 来自 `.orkit/state/ports.json` 存活租约。
- `examples/micro-frontend`：改为 PORT 注入（无注册表、无 shared/dev-registry）；`preferred` 5250/5251/5252。
- 版本 `0.3.0-beta.1`、License MIT（LICENSE/字段/发布清单 main+types+README+LICENSE）。

**验证**

- `pnpm typecheck` 通过；`pnpm test` **29/29** 通过（dev-helper 8、dev-runtime 18、micro-plan 3）。
- e2e：示例正常启动（master 5250 / admin 5251 / storage 5252，ENTRY 正确），Ctrl+C 退出 130、无残留；占住 5251 时 admin 自动到 **5253**、storage 仍 5252；`examples/custom-modes dev` 回归通过。
- 未做：绑定期竞态的真实进程 e2e（由 `detectPortConflict`/allocation 单测 + 代码路径覆盖，后续可在试点中验证）。

**后续**：P0-3 start/stop → P0-0 → P0-4 → P0-5 → P0-6 → 微前端独立分支试点 → P0-7/发布。详见 `docs/release-0.3.0.md` §8。

### P0-3 start/stop/restart（2026-12-24 完成）

**交付**

- 新增命令文件：`packages/orkit/src/commands/start.ts`（detached 后台启动 + 健康门禁 + 幂等/`--force`/`--skip-build`）、`commands/stop.ts`（只停后台实例：`stopped`/`killed`/`cleaned`/`skipped`/`not-running`/`refused`/`failed`）、`commands/restart.ts`（`stop` + `start`）。
- 新增 `packages/orkit/src/instance-ops.ts`：`stopInstance`（单实例停止：身份校验 → 可选 `tasks.stop` → 进程组 SIGTERM 6s → SIGKILL 2s；`stop` 与 `start --force` 共用）。
- 新增 `packages/orkit/src/process-info.ts`：`sampleProcess`（`ps -o pgid=,lstart=,command=` 采样）、`evaluateInstance`（`exited` / `active` / `mismatch`；`--force` 跳过身份比对；无采样字段的旧记录按存活判定）、`signalGroupOrPid`（先进程组、失败回退单 pid）、`waitForProcessExit`。
- 新增 `packages/orkit/src/health.ts`：`waitForProjectHealth` 从 `dev` 抽离，`dev`（子进程退出检测）与 `start`（pid 存活检测）共用同一健康门禁。
- `types.ts`：`InstanceRecord` 扩展 `source: 'dev' | 'start'`、`mode`、`logFile`、`pgid`、`psLstart`、`psCommand`；`dev` 与 `start` 均写入（`dev` 其余行为不变：前台、聚合日志、Ctrl+C 130）；`start` 另写 `.orkit/state/ports.json` 租约与 `.orkit/logs/start/<repo>__<project>.log`（日志不输出到终端）。
- `commands/status.ts`：INSTANCE 列显示实例来源（`:5250 running (start)` / `:5175 running (dev)`）；`--json` 的 `projects[].instance` 增加 `source`（`dev` / `start` / `lease`）。
- 并发：`start` / `stop` 通过 `.orkit/locks/instances.lock` 串行（`restart` 顺序调用两者）；与前台 `dev` 会话的实例互不抢占（`stop` 跳过 `source=dev`、`start` 报 `already-running`）。
- CLI/help：`cli.ts` 注册 `start` / `stop` / `restart` 子命令与参数（`--project` / `--skip-build` / `--force` / `--json`），`--help` 增加三行命令说明与 dev/start 区别。
- 测试：新增 `packages/orkit/test/process-info.test.ts` 7 项（`evaluateInstance`：exited / active / mismatch(lstart) / mismatch(command) / `--force` / 无采样字段旧记录；`sampleProcess`：当前进程与不存在 pid）；合计 `pnpm test` 36/36。

**验证**

- `pnpm typecheck` 通过；`pnpm test` **36/36** 通过（原 29 + process-info 7）。
- e2e（2026-12-24）：
  - `examples/micro-frontend` `start`：3 个后台实例全部启动（master 5250 / admin 5251 / storage 5252），健康后返回、退出 0，日志写 `.orkit/logs/start/`；
  - 重复 `start`：幂等 `already-running`，退出 0，不重复启动；
  - `stop`：全部后台实例停止，实例记录与端口租约清理；
  - `stop --project <id>`：只停止指定工程；
  - `restart`（`start` 之后）：3 个工程全部停止并重新启动，PID 全部变化、端口不变；
  - `restart --project admin`：admin 停止并重启；master 报 `already-running`；storage 不动；
  - `examples/custom-modes`：`start` / `stop` 正常（api 19905 / web 15175）；
  - 前台 `dev` 会话进行中执行 `stop`：dev 实例 `skipped`（不发信号，监听仍在）；
  - 手动 SIGKILL 后台进程后再 `stop`：报 `cleaned` 并清理陈旧记录；
  - `--json` 形态：`start` / `stop` 为 `{ok, command, data:{entries, counts}}`；`restart` 的 `data` 为 `{stop, start}`。

**已确认语义**

- `stop` 只停 `source: 'start'` 的后台实例；`source: 'dev'` 的前台 `dev` 会话实例由所在终端 Ctrl+C 管理：`stop` 报 `skipped` 且不发信号，`start` 报 `already-running`，`--force` 也不会抢占 `dev` 实例；外部进程不在记录内、不触碰。
- `start` 不做绑定期端口冲突重试（只在分配期避让：`fixed` 被占直接失败、`preferred` 两阶段顺延、`range` 取空闲）；`--port-retries` 只属于 `dev`。
- `start` 构建规则：命令解析 `tasks.start` ?? `tasks.dev`；仅当工程显式声明 `tasks.start` 且存在 build 命令时，默认先执行一次 build（`mode=dev`，日志/任务记录同 build），`--skip-build` 跳过；只有 `tasks.dev` 的工程不额外构建。
- 幂等与失败：已有存活后台实例 → `already-running`（`--force` 先停旧后台实例再启动）；健康超时 / 进程提前退出 → 终止该进程组、清理记录、记 `failed`（退出 1，`START_FAILED`）；构建失败也记 `failed`。
- 身份校验：pid 存活 + `ps lstart` 启动时间 + `ps command` 命令行与记录一致才动手；不一致 → `refused`（保留记录、提示 `--force`）；进程已不存在 → `cleaned`；`--force` 跳过身份校验（同时不执行 `tasks.stop`，直接按信号停止；不用于停 `dev` 会话实例）。
- 停止顺序：`tasks.stop`（声明且未 `--force`，`mode=dev`）→ 等进程退出 ≤6s → 回退向进程组（`pgid`）SIGTERM → ≤6s → SIGKILL → ≤2s → 仍存活记 `failed`；成功记 `stopped`，SIGKILL 才退出记 `killed`；成功后删除实例记录与端口租约。
- `restart` = `stop` + `start`：停止阶段有 `refused` / `failed` 则中止不启动；`--skip-build` 透传到启动阶段；启动阶段固定 `force: false`；`--force` 透传给停止阶段（跳过身份校验与 `tasks.stop`），仍不会去停 `dev` 会话实例。
- 退出码：`start` 0（全部成功含 `already-running`）/ 1（有 `failed`，`START_FAILED`）；`stop` 0（含 `skipped` / `cleaned` / `not-running`）/ 1（有 `refused` / `failed`，`STOP_FAILED`）；`restart` 停止阶段失败为 1，否则取 `start`。`--json`：`start` / `stop` 的 `data` 为 `{entries, counts}`；`restart` 为 `{stop: <stop data>, start: <start data>}`（停止阶段失败并中止时只有 `stop`）。

**未做 / 限制**

- `ps` 不可用的受限环境：`sampleProcess` 降级为仅按 pid 存活判定（无 `lstart` / `command` 采样，身份比对自动跳过）。
- `tasks.stop` 优雅停路径：已实现（`instance-ops.ts`，`mode=dev`；`--force` 时不执行），但**未单独 e2e**（示例与 custom-modes 均未声明 `tasks.stop`，也无对应单测）。
- 显式 `tasks.start` + 启动前 build / `--skip-build` 路径：代码已实现，本次 e2e 未单独覆盖（示例只声明 `tasks.dev`）。
- 身份校验未实现原基线的"端口归属"一项：实际为 pid 存活 + `ps lstart` + `ps command`；端口租约随实例记录在成功停止后一并删除。
- 反向并发未覆盖：`dev` 不获取 `instances.lock`，启动时也不检查同工程是否已有后台 `start` 实例；「互不抢占」指 `start` / `stop` / `restart` 不抢占、不停 `dev` 会话实例（已有 `dev` 会话 → `stop` 报 `skipped`、`start` 报 `already-running`）。先 `start` 再 `dev` 的场景本次未 e2e（代码上 `dev` 会按自身端口分配逻辑启动并写入 `source=dev` 的实例记录）。
- blog-platform 真实 Spring server 的 `start` / `stop` 验收在 P0-3 落地时未做（当时 `maven-module` 尚未提供默认 `dev` / `start` 命令，需显式 `tasks.dev` / `tasks.start`）；blog-platform 侧已由 P0-6（2026-12-24）完成（见下）；微前端后端侧试点只跑 `orkit dev` 整链（server 由 `dev` 拉起），未单独跑 `start`/`stop`/`restart`。

**后续**：P0-0 → P0-4 → P0-5 → P0-6 → 微前端独立分支试点 → P0-7/发布。详见 `docs/release-0.3.0.md` §8。

### P0-4 snapshot 发布（2026-12-24 完成）

**交付**

- 新增 `packages/orkit/src/snapshot-release.ts`：snapshot 策略全流程（读取根 `package.json.releases`、发布集判定、清空确认、仓库状态、按 `dependsOn` 构建与归档、`release-info.json` / `manifest.json` / 非 dev `history/` 与发布状态、dev 提示）。
- `types.ts` / `config.ts`：工作区 `release.strategy: 'project' | 'snapshot'`（默认 `project`，非法值 `RELEASE_STRATEGY`）；工程 `release.module`（默认工程 id）与 `release.artifacts`（`from` 字符串或 `{ prod, dev?, [mode]? }`、`to` 必填、`exclude` 字符串数组）；`release.strategy: 'snapshot'` 时加载期校验启用工程：模块键重复 → `SNAPSHOT_MODULE_DUPLICATE`，缺少 `release.artifacts` → `SNAPSHOT_ARTIFACTS_MISSING`。
- `cli.ts` / `commands/release.ts`：`release` 新增 `--strategy=<project|snapshot>`（覆盖配置）与 `--force`（snapshot 全量发布），全局 `--yes`/`-y` 透传给 snapshot；按策略分派 `runSnapshotRelease`；snapshot 下 `--bump` 抛 `UsageError`（"snapshot 策略暂不支持 --bump；请直接更新根 package.json 的 releases（或用 --force 全量发布）"）——**P0-4 时点行为；2026-12-25 `a1e29b8` 后 snapshot 已支持 `--bump`，见文末“release 交互式版本选择 / snapshot --bump / 仅打包”小节**；`project` 分支逻辑与输出保持不变。
- `tasks.ts`：`runTask` 新增 `cwd` 覆盖；snapshot 构建以仓库根（`project.repoPath`）为 cwd 执行 `tasks.build[mode]`。
- 测试：新增 `packages/orkit/test/snapshot-release.test.ts` 8 项集成测试（首次 / 增量 / noop + `--force` + `--project` / dry-run / 清空确认 / dev / 缺产物 partial / 校验）；`dev-runtime.test.ts` 的 `RELEASE_DEFAULTS` 补 `strategy: 'project'`；`pnpm test` 合计 **44/44**。

**验证**

- `pnpm typecheck` 通过；`pnpm test` **44/44** 通过。
- CLI e2e（临时 fixture 三模块 portal / admin / sdk，2026-12-24）：
  - `release --dry-run` 打印计划（不构建、不清空、不写状态）；
  - 首次 `release --yes`：`release/web/portal/1.0.0/index.html`、`release/web/admin/0.2.0/main.js`、`release/sdk/1.0.0/client-sdk-1.0.0.jar`（glob 取字典序最大 + `exclude` 掉 `sources` / `-original`）与各自 `current` 软链皆落盘；`manifest.json`、`release-info.json`、`history/<id>.json`、`.orkit/state/release-state-prod.json` 均写出；
  - 根 `releases` admin 0.2.0 → 0.2.1 后再发：仅 admin 发布；outDir 清空重建后 portal / sdk 目录不存在；`release-info.modules = { admin: '0.2.1' }`；state 合并保留其余模块版本；
  - 无变化再发 → noop（退出 0、不触碰 outDir）；`--force` → 全 3 模块；`--project` 显式 → 仅该模块；
  - `--mode=dev` → 全部启用工程、版本目录 `dev`、`current -> dev`、`release-info.mode=dev`、不写 history、不写 `release-state-dev.json`、prod state 不变；
  - 删除 portal 产物后 `--force --skip-build` → portal `OUTPUT_MISSING`、其余成功、manifest `partial`、退出 1、错误码 `RELEASE_FAILED`、`details=failures`；
- project 策略兼容回归：`examples/custom-modes release --mode=staging --dry-run --allow-dirty` 输出不变。

**语义**

- 版本源：snapshot 版本取工作区根 `package.json.releases[release.module ?? 工程 id]`；缺根 `package.json` / 缺 `releases` / 模块缺失或非 semver → `ConfigError`（`VERSION_MISSING`；根 `package.json` 无法解析或非对象为 `VERSION_SOURCE`）。`--bump` 不支持，需直接更新根 `releases`。
- 发布集：`--project` 显式指定 → 选中的启用工程；`dev` → 全部启用工程；`--force` → 全部启用工程；否则版本 diff：`根 releases[module]` 与上次发布状态 `.orkit/state/release-state-<mode>.json` 的 `versions[qualifiedId]` 比较，不同或从未发布过 → 发布。无变化：human 打印 `snapshot: 无模块需要发布（根 releases 版本较上次发布无变化）；可用 --force 全量发布`；JSON `data.status='noop'`、`targets: []`；退出 0，不触碰 outDir。
- 清空确认：非 dry-run 且发布集非空、outDir 已存在且非空、未传 `--yes`/`-y` → `UsageError`（退出 2），提示加 `--yes`（或先 `--dry-run`）；首次发布 outDir 不存在/为空无需 `--yes`；`--dry-run` 不清空、不构建、不写状态、不需要 `--yes`。
- 布局：每次清空 outDir 重建；`versioned`：目录型 `to` → `<outDir>/<to>/<version>/...` 并在 `<to>/current` 建软链 `current -> <version>`；`to` 含扩展名视为文件型（如 `jar/app.jar` → `<to目录>/<version>/<文件名>`，`current` 在 `<to目录>/current`）；dev 版本目录恒为 `dev`，prod/其他模式为根 `releases[module]`；`flat`：直接落 `<to>`（目录源），文件源 + 目录型 `to` 落 `<to>/<basename src>`，文件源 + 文件型 `to` 落精确 `<to>`，无版本目录/current。
- artifacts：`from` 相对仓库根（`project.repoPath`）：字符串可含 `{mode}`；或按模式对象 `{ prod, dev?, [mode]? }`，其他 mode 取 `from[mode] ?? from.prod`。含 `*` 仅支持基名通配（如 `client-sdk-*.jar`）：读 dirname 下文件，按文件名子串排除 `exclude`，字典序取最大者；不含 `*` 时文件或目录必须存在；目录源整体递归拷贝（`exclude` 只作用于通配文件名筛选）。`to` 相对 outDir，`exclude` 为字符串数组。
- 元数据：`release-info.json`（`schemaVersion: 1`、`releasedAt`、`mode`、`versioned`、`modules`：仅本次发布集模块键 → 根 releases 版本或 null；key 是模块键不是工程 id；dev 值仍记根 releases 版本）；`manifest.json`（`strategy: 'snapshot'`、`releaseId`、`layout`、`status`、`configHash`、`versions` 仅成功、`repos`、`projects[].version/dir/current?/artifacts[path,size,sha256]`、`failures`、`toolchain`）；非 dev 另写 `history/<releaseId>.json` 并合并 state（`versions` 合并，`releaseId`）；dev 不写 history / 发布状态，结束时提示"dev 产物已写入共享 outDir（版本目录 dev）；正式发布请再执行一次 prod 模式（--yes）刷新 current 与状态"。
- 失败语义：非 dev 未 `--allow-dirty` → 仓库脏的工程记 `DIRTY_REPO` 失败并跳过（dev 不检查）；缺 build 命令/构建失败 → `BUILD_FAILED`；依赖失败的下游 → `DEPENDENCY_FAILED`；缺产物 → `OUTPUT_MISSING`（默认失败，不跳过）；默认其余工程继续，`--fail-fast` 遇首个失败即停；manifest `success|partial|failed`；有失败退出 1，`ok: false`、错误码 `RELEASE_FAILED`、`details=failures`（不输出 `data`）。
- `--dry-run`：计划含每模块 `projectId/module/version/versionDir/build/artifacts[{from,to,target}]`；JSON `{ dryRun: true, strategy: 'snapshot', mode, layout, releaseRoot, status: 'planned', targets: [...] }`。`--json` 真实运行成功/部分成功：`data = { releaseId, strategy: 'snapshot', mode, layout, status, releaseRoot, manifestPath, releaseInfoPath, projects, failures, dryRun: false }`。

**未做 / 限制**

- 真实 snapshot 发布（多模块）与 micro-devkit 旧归档对照在 P0-4 落地时尚未实测（当时仅临时 fixture 三模块 + 集成测试）；**已由 2026-12-25 试点完成**（prod/dev/恢复 prod/noop 整链；旧归档差异可由配置变更与重新构建解释；见文末「试点验证与缺陷修复」）；单模块版本增量与缺产物 partial 未在真实工作区单独实跑（由 fixture 集成测试覆盖）。
- `--bump` 不支持 snapshot（显式报 `UsageError`）；版本需直接改根 `package.json.releases`。
- `--overwrite` 不适用于 snapshot（每次清空重建）；`--no-cache` / `--concurrency` 无实际作用（构建无缓存）；无 `--allow-missing-artifact` 降级，缺产物一律 `OUTPUT_MISSING`；`exclude` 仅作用于通配文件名，不作用于目录递归内容；`from` 通配仅支持基名 `*`。
- `flat` 布局已实现但**无单测、无 CLI e2e**。
- 版本源仅根 `package.json.releases`，未扩展 `versions.json`；`project` 策略不使用 `release.module` / `release.artifacts`，保持原行为。
- 与本项无关的 `ps` 采样/实例身份校验属于 P0-3；`project` 回归只跑了 `examples/custom-modes` dry-run；blog-platform 全链路回归在 P0-4 落地时尚未执行，已由 P0-6（2026-12-24）完成（见下）。

### P0-5 nginx 生成（2026-12-24 完成）

**交付**

- `types.ts` / `config.ts`：顶层 `nginx?: NginxConfig`（可省；`{ webRoot, listen?, serverName?, apiUpstream?, apiPrefix?, directProxyPrefixes?, clientMaxBodySize?, proxyReadTimeoutSeconds?, websocketRoutes? }`）与 `runtime.webDir`（服务器 `webRoot` 下的静态目录名，供 nginx 生成用，须为安全相对路径且不含 `..`，非法值 `PROJECT_WEB_DIR`）。`parseNginx` 加载期解析校验：`nginx` 必须是对象，`webRoot` 必填（绝对路径、不含 `..`），`listen` 1–65535 整数，`serverName` 非空，`apiUpstream` / `apiPrefix` / `clientMaxBodySize` 非空，`directProxyPrefixes` 字符串数组，`proxyReadTimeoutSeconds` 正整数，`websocketRoutes` 为数组且条目 `path` / `upstream` 必填、`stripPrefix` / `accessLog` 为布尔、`readTimeoutSeconds` 为正整数；未知字段 `UNKNOWN_FIELD`，其余非法值 `NGINX_CONFIG`；加载期一次性收集报错退出 2，命令期缺 `webRoot` / `webRoot` 非法报 `ConfigError NGINX_CONFIG`，无 master 报 `ConfigError MICRO_MASTER_MISSING`。
- 新增 `packages/orkit/src/deploy/nginx.ts`：`renderNginxConf(workspace, options)` 纯渲染（基座 root / 微应用 alias、API、直连代理、WebSocket、静态缓存；`webRoot` / `layout` / `listen` / `serverName` 可覆盖；`versioned` 带 `current`、`flat` 不带；无 master 抛 `MICRO_MASTER_MISSING`）。
- 新增 `packages/orkit/src/commands/nginx.ts` 与 CLI `nginx` 子命令：`orkit nginx [--web-root <abs>] [--layout flat|versioned] [--listen <port>] [--server-name <name>] [--out <path>] [--stdout] [--json]`；默认读配置写 `<工作区>/deploy/nginx.conf`（目录自动创建；`--out` 可改相对/绝对路径），`--web-root` / `--layout` / `--listen` / `--server-name` 逐项覆盖（`--layout` 默认取工作区 `release.layout`）；`--stdout` 只写配置（不写文件、不混日志、告警走 stderr、忽略 `--json` 包装）；`--json`（非 stdout）`data = { stdout: false, out, outPath, layout, webRoot, listen, serverName, microApps }`。`--layout` 非 `flat|versioned`、`--listen` 非 1–65535 整数报 `UsageError` 退出 2。与 `release.strategy` 无关：只读配置与 `release.layout`，不改状态；`project` / `snapshot` 策略均可生成。
- 测试：新增 `packages/orkit/test/nginx.test.ts` 5 项（versioned 全量渲染含 API / 直连 / WebSocket 两种 `stripPrefix` 与 `accessLog`；flat 布局 + CLI 覆盖；基座无 `webDir` NOTE + 无 master 报错；`nginxCommand` 默认 / 自定义输出；缺 `webRoot` 与非法配置报错）；`pnpm test` 合计 **49/49**。

**验证**

- `pnpm typecheck` 通过；`pnpm test` **49/49** 通过。
- CLI e2e（2026-12-24）：默认写出 `deploy/nginx.conf`（4784 字节）；`--out ops/site.conf --web-root /data/web --listen 8001 --server-name x.test` 生效；`--json` 形态正确（`stdout:false`、`out`、`outPath`、`layout`、`webRoot`、`listen`、`serverName`、`microApps`）；发布产物（publish dist 50 项）`nginx --stdout` 输出 127 行。
- 与 micro-devkit 真实对照（2026-12-24）：在迁移前的配置参数下分别运行 micro-devkit `devkit-nginx` 与等价原生配置的 `orkit nginx --stdout`，两者行数一致、**第 4 行起正文逐字节一致**，仅头注释工具名（`micro-devkit devkit-nginx` vs `orkit nginx`）与时间戳不同；WebSocket 路由块（Upgrade / Connection / `access_log off;` / 3600s / `proxy_pass`）一致。

**语义**

- 布局：`--layout` 默认取工作区 `release.layout`（默认 `versioned`）；`versioned` 基座 `root <webRoot>/<webDir>/current`、微应用 `alias <webRoot>/<webDir>/current/`（发布/回滚只切各目录 `current` 软链，本文件与 entry 前缀不变）；`flat` 直接 `<webRoot>/<webDir>`（覆盖式部署，不带 `current`）。
- 基座与微应用：基座取唯一 `role=master` 工程并固定在前；微应用（`role=micro`）按 `projects` 声明顺序渲染 location，需要 `entryPrefix`（必填已有）与 `webDir`。基座未配置 `runtime.webDir` 时用工程 id 作为目录名并输出 `# NOTE: 基座工程 "<id>" 未配置 runtime.webDir，已用工程 id "<id>" 作为目录名`；微应用未配置 `webDir` 输出 `# NOTE: 微应用 "<id>" 未配置 runtime.webDir，已跳过其 location 规则` 并跳过（不生成其 location）；无 master → `ConfigError MICRO_MASTER_MISSING`（退出 2）。
- 渲染内容：3 行头注释（`# 由 orkit nginx 自动生成于 <ISO>`、`# 布局: versioned（发布/回滚 = 切换各目录下的 current 软链，本文件与 entry 前缀不变）` 或 `# 布局: flat（覆盖式部署）`、`# 重新生成: orkit nginx（参数见 --help）。请勿手工改写本文件的生成段。`）；`server { listen <listen>; server_name <serverName>; ... }`（默认 `80` / `_`）；基座 `# 主应用（基座）：<id>` + `root` + `location / { try_files $uri $uri/ /index.html; }` + `location = /index.html { add_header Cache-Control "no-cache"; }`；微应用 `# 微前端：<id>（<entryPrefix>/ → <webDir>[/current]）` + `location ^~ <entryPrefix>/ { alias <webRoot>/<webDir>[/current]/; try_files $uri $uri/ <entryPrefix>/index.html; }` + `location = <entryPrefix>/index.html { alias <webRoot>/<webDir>[/current]/index.html; add_header Cache-Control "no-cache"; }`；末尾静态资源 `location ~* \.(?:js|css|woff2?|ttf|png|jpe?g|gif|svg|ico|webp)$ { expires 30d; add_header Cache-Control "public, immutable"; }`（仅对带 hash 的产物安全；微应用 `^~` 前缀优先于该正则）。
- API（配置 `apiUpstream` 时）：`client_max_body_size <clientMaxBodySize ?? '100m'>;`；`location ^~ <apiPrefix 规整为 /api/> { proxy_pass <apiUpstream 去尾斜杠>/; 公共代理头 }`（`apiPrefix` 默认 `/api`，转发时移除该前缀）；`directProxyPrefixes` 每项 `location ^~ <prefix 规整为 /xxx/> { proxy_pass <apiUpstream 去尾斜杠>; 公共代理头 }`（保留原始路径）；公共代理头：`proxy_http_version 1.1`、`proxy_set_header Host $host`、`X-Real-IP $remote_addr`、`X-Forwarded-For $proxy_add_x_forwarded_for`、`X-Forwarded-Proto $scheme`、`proxy_buffering off`、`proxy_request_buffering off`、`proxy_connect_timeout 30s`、`proxy_send_timeout <proxyReadTimeoutSeconds>s`、`proxy_read_timeout <proxyReadTimeoutSeconds>s`（`proxyReadTimeoutSeconds` 默认 `600`）。
- WebSocket（按 `websocketRoutes` 顺序）：注释 `# WebSocket：<prefix> → <upstream>（剥离前缀）` 或 `（保留原始路径）`；`location ^~ <prefix> { proxy_pass <target>; 公共代理头（readTimeoutSeconds ?? 3600）; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; proxy_buffering off; access_log off;（accessLog !== true 时） }`；`stripPrefix` 默认 `true` → 目标为 `<upstream 去尾斜杠>/`（剥离浏览器侧前缀），`false` → `<upstream 去尾斜杠>`（保留原始路径）；`readTimeoutSeconds` 默认 `3600`；`accessLog` 默认 `false` → 输出 `access_log off;`，`accessLog: true` 不写该行。路由按配置原样渲染，不判断是否仍在使用。
- 命令输出：人类模式 `[orkit] nginx 配置已生成: deploy/nginx.conf（layout=versioned，webRoot=...）` + 提示 `请同步到服务器后执行 nginx -t 校验并 reload；versioned 布局回滚 = 切换 current 软链`；`--stdout` 时 stdout 只有配置文本（告警走 stderr、前后不混入日志、忽略 `--json`）；`--json`（非 stdout）`data = { stdout:false, out, outPath, layout, webRoot, listen, serverName, microApps }`（`microApps` = `role=micro` 工程数）。

**未做 / 限制**

- `orkit nginx` **只生成配置**：不执行同步/SSH、不运行 `nginx -t`、不 reload、不部署、不执行发布/回滚；`deploy` / `rollback` 仍未实现（后置，见发布计划）。
- 迁移前 `deploy/nginx.conf` 可能是旧文件（未含新增的 websocket 路由）；P0-5 只提供生成器，需在独立分支/工作区重新生成（默认写 `deploy/nginx.conf`，会覆盖旧文件；`--out` 可另存、`--stdout` 只预览）。配置中的 `nginx.websocketRoutes` 是否仍在使用由迁移方确认；生成器按配置原样渲染，不会自动判断。
- P0-5 落地时已与 micro-devkit 在相同参数下完成正文对照；**2026-12-25 试点已完成整链切换**：确认一条 WebSocket 路由已由独立项目自行代理并从配置移除 `websocketRoutes`，重新生成 `deploy/nginx.conf`，`doctor` 切到 orkit 并修复 snapshot `current` 校验缺陷后通过；未同步服务器、未 `nginx -t`/reload（本机未安装 nginx）；P0-6 多语言回归已于 2026-12-24 完成（见上），详见文末「试点验证与缺陷修复」。

### P0-6 多语言适配与回归（2026-12-24 完成）

**交付**

- `packages/orkit/src/tasks.ts`：新增 `resolveTaskExecution(project, task, options)`，由 `runTask` 调用；任务覆盖对象 `TaskOverrideObject`（`tasks.<name>` 为 `{ command, ... }`）的 `cwd`（相对工程根解析为 `path.resolve(project.absRoot, override.cwd)`，也可写绝对路径；调用方显式 `options.cwd` 优先，如 snapshot 在仓库根执行）、`env`（`EnvMap`：`string | number | boolean | null`，`null` 删除该变量；合并顺序 `process.env` → 工程 `env.defaults` → 任务 `env` → 调用方注入 `options.env`（最高））、`timeoutMs`（正数毫秒，`options.timeoutMs ?? override.timeoutMs`，传给 `runShell` 子进程执行器；超时先 SIGTERM，5s 后 SIGKILL）真正生效；`runTask` 子进程实测覆盖后的 cwd 与 env。`inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` 仍仅解析/校验/忽略。
- `packages/orkit/src/config.ts`：任务覆盖加载期校验（`PROJECT_TASKS`，退出 2）补全——任务值三种形态（字符串 / 不含 `command` 的按模式命令表，值必须是字符串 / 含 `command` 的 `TaskOverrideObject`）、`command` 为空或类型非法、按模式对象的模式值非字符串、`cwd` 非非空字符串、`env` 非对象或其值不是 `string | number | boolean | null`、`timeoutMs` 非正数（或非有限数字）。
- `packages/orkit/src/adapters.ts`：`maven-module` 默认命令补全——`build` 仍 `mvn -B -DskipTests package`；`dev`/`start` 新增默认 `mvn -B -DskipTests spring-boot:run`（面向单模块 Spring Boot 工程）；`install` 仍无默认（`orkit install` 记 `skipped`，适配器无 install 任务）；多模块聚合工程用 `tasks.start` 覆盖（如 `java -jar …`）。
- `packages/orkit/src/commands/release.ts`：`project` 策略 manifest 显式写 `strategy: 'project'`（`snapshot` 写 `strategy: 'snapshot'`；旧 manifest 缺省字段仍视为 `project`，`Manifest.strategy` 可选）。
- `packages/orkit/test/tasks.test.ts`（新增）：4 项测试——`resolveTaskExecution` 优先级（options > override > 工程默认）；`runTask` 子进程实测 cwd/env 生效；`maven-module` dev/start 默认命令；任务覆盖校验 `PROJECT_TASKS`。
- blog-platform（工作区外验证对象，不在 orkit 仓）：删除旧 `orkit.config.mjs`，新增 v1 `orkit.config.ts`、`versions.json`（`admin`/`web`/`server` 均 `0.1.0`）；`.gitignore` 增加 `.orkit/`；两个 `vite.config.ts` 的 `server` 读取注入的 `PORT`。配置要点：`schemaVersion: 1`、`repos: { self: { path: '.' } }`、`release: { outDir: 'release', devOutDir: 'release-dev', layout: 'versioned' }`；`admin`（root `blog-admin`、`vite-app`、outputs `['.output/dist_{mode}']`、tasks.build `{ dev: 'npx vite build --mode dev', prod: 'npm run build:prod' }`、runtime `port.preferred 5174` + `health: { http: '/' }` + `healthPolicy` 500/60000）、`web`（root `blog-web`、同样式 build 覆盖与 outputs、`port.preferred 5173` + `health: { http: '/' }` + `healthPolicy` 500/60000）、`server`（root `blog-server`、`maven-module`、outputs `['blog-web/target/blog-web-*.jar']`、tasks.build `'mvn -B -DskipTests package'`、tasks.start `'java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev'`（多模块用 `java -jar` 而非 `spring-boot:run`；显式 dev profile，默认 active 是 prod）、runtime `port.fixed 9002` + `health: { tcp: 9002 }`（无 actuator）+ `healthPolicy` 500/180000）；前端不设 `tasks.dev`/`tasks.start`，`start` 走 `tasks.dev` 回退（`pnpm run dev`，按 pnpm-lock 检测），避免显式 `tasks.start` 触发启动前 build；两个 `vite.config.ts` 的 `server` 为 `...(process.env.PORT ? { port: Number(process.env.PORT), strictPort: true } : {})` + 原 proxy（未注入 `PORT` 时保持 Vite 默认，独立 `pnpm dev` 可用）。

**验证**

- `pnpm typecheck` 通过；`pnpm test` **53/53** 通过（原 49 + 新增 `tasks.test.ts` 4）。
- blog-platform 真实回归（2026-12-24）：
  - `plan`：1 仓 3 工程；`server` build `mvn -B -DskipTests package`，`admin`/`web` build `npm run build:prod`；执行顺序 admin → server → web（同层按 id）。
  - `build`：`server` 成功（Reactor `blog-common`/`blog-web` SUCCESS，产出可执行 `blog-web/target/blog-web-0.0.1-SNAPSHOT.jar` 65,759,579 字节）；`admin` prod 成功（约 54s，136 产物）；`web` prod 成功（约 12s，60 产物）。
  - `dev --project web --project admin`：实跑时 5173 被外部已有进程占用，orkit 分配期避让 → `admin` **5174**、`web` 自动顺延 **5175**；两地址 HTTP 200；instances `source=dev`；Ctrl+C 退出 **130**，自有监听释放，外部 5173 未触碰。
  - `start --project web --project admin`（后台）：`web` 5175 / `admin` 5174 就绪返回 0；`status` 显示 `:5174 running (start)`；HTTP 200；`stop` → 2 stopped、instances 清空、端口释放。
  - `release --mode=dev`：3 成功 / 0 失败；`admin` 136 产物、`web` 60 产物、`server` 1 产物（`server/0.1.0/blog-web-0.0.1-SNAPSHOT.jar`，65MB）；各工程 `SHA256SUMS` + `current -> 0.1.0`；manifest v1 `strategy: project`、`mode: dev`、`status: success`。
  - `release --mode=prod --allow-dirty`：3 成功；manifest `releaseId: 20261224-175959-2201`、`mode: prod`、`strategy: project`、`status: success`、`versions` 三项 `0.1.0`、`repos.self { commit: '482eaa0…', branch: 'main', dirty: true }`、`failures: []`；写 `release/history/<releaseId>.json` 与 `.orkit/state/release-state-prod.json`；`release/{admin,web,server}/{0.1.0}/` + `current` 结构刷新。
  - `doctor`（prod）：所有项 OK，`发布清单 20261224-175959-2201（success）`，`体检通过`，exit 0（v1 manifest + 归档大小/sha256/current 校验通过；此前旧 manifest 会 WARN 旧格式）。
  - `status`（prod）：各工程 `RELEASE 0.1.0`、`LAST BUILD succeeded`；`status --mode=dev` 也可读 dev 归档。
  - Spring jar 后台启停：`start --project server --skip-build` 启动 `java -jar … --spring.profiles.active=dev`（dev profile，连接其 dev 配置的外部中间件），约 24–26s 就绪（日志 `Started BlogApplicationStarter in 23.961 seconds`），TCP 健康 9002 通过，`status` 显示 `self/server … :9002 running (start)`；随后 `stop --project server` → stopped、9002 释放、exit 0。仅短暂拉起后立即停止。

**语义**

- 任务覆盖优先级：`options > override > 工程默认`。`cwd`：调用方显式 `options.cwd`（如 snapshot 固定仓库根）优先，否则 `override.cwd` 相对工程根解析（`path.resolve(project.absRoot, override.cwd)`；绝对路径也可），否则工程根；任务在覆盖目录执行。`env`：`process.env` → 工程 `env.defaults` → 任务 `env`（`null` 删除该变量，其余值转字符串）→ 调用方注入 `options.env`（dev/start 的 `PORT`/`ORKIT_SERVICES` 等，最高）。`timeoutMs`：`options.timeoutMs ?? override.timeoutMs`（未设置不超时）；传给子进程执行器，超时向子进程发 SIGTERM，5s 后仍未退出则 SIGKILL。`mode`/`profile` 仅用于注入 `ORKIT_MODE`/`ORKIT_PROFILE`。
- 生效范围（当前实现）：任务覆盖的 `cwd`/`env`/`timeoutMs` 经 `runTask` 执行路径生效——`install`、`build`、`stop`（`tasks.stop`）、`release` 构建（含 `snapshot`）以及 `start` 的启动前构建；`dev`/`start` 的常驻进程仍直接以 `project.absRoot` 为 cwd、由 `buildTaskEnv` 注入 `PORT`/`ORKIT_SERVICES` 等，不读取任务级 `cwd`/`env`/`timeoutMs`（`command` 正常解析）。`start` 的启动前构建经 `runTask(..., 'build', 'dev')`，因此任务级 `tasks.build.cwd/env/timeoutMs` 对其生效。
- `maven-module` 默认命令：`build` → `mvn -B -DskipTests package`；`dev`/`start` → `mvn -B -DskipTests spring-boot:run`（单模块 Spring Boot）；`install` → 无（`skipped`）。命令解析：`start` 优先 `tasks.start`，否则回退 `tasks.dev`/kind 默认；`dev` 优先 `tasks.dev`，否则回退 `tasks.start`/kind 默认；显式 `tasks.start` 且存在 build 命令时 `start` 默认先以 `mode=dev` 构建一次，`--skip-build` 跳过。注意 `vite-app`/`maven-module` 自带默认 `dev` 命令、`maven-module` 自带默认 `start` 命令：对 `maven-module`，`tasks.start` 只覆盖 `start`、`tasks.dev` 只覆盖 `dev`；只声明 `tasks.start` 时 `dev` 仍走默认 `spring-boot:run`（blog-platform 的 Spring 启停走 `start --project server`，未用 `dev --project server`）。多模块聚合工程（父 pom 聚合、可执行模块在子模块）不能用默认 `spring-boot:run`，需 `tasks.start` 覆盖为 `java -jar …`。
- `project` 策略 manifest 显式写 `strategy: 'project'`；`snapshot` 写 `strategy: 'snapshot'`；旧 manifest 缺省字段仍视为 `project`。

**未做 / 限制**

- `orkit install` 未在 blog-platform 重跑（依赖已就绪；Maven 无 install 默认，`orkit install` 对其 skipped）；`restart` 未在 blog-platform 单独跑（P0-3 示例已覆盖）。
- `tasks.inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` 仍不生效；任务覆盖的 `cwd`/`env`/`timeoutMs` 不作用于 `dev`/`start` 常驻进程（见上）。
- 显式 `tasks.start` 的启动前构建路径在 blog-platform 回归中用 `--skip-build` 跳过，未单独 e2e（P0-3 已知项延续）。
- Spring jar 仅用 dev profile 短暂拉起验证后立即停止（连接其 dev 配置的外部中间件）；未做长时间运行、prod profile 或微前端侧验收。
- 备份与归档：旧 `orkit.config.mjs`、两个 `vite.config.ts`、`.gitignore` 备份在 `/tmp/blog-platform-p06-backup-20261224-170813/`；旧 legacy 归档（`release/`、`release-dev/` 旧 JSON 结构）整体移至 `/tmp/blog-platform-legacy-release-20261224-175504/`，新 v1 归档已重建（版本 `0.1.0`，`strategy: project`）。blog-platform `git status`：两个 `vite.config.ts` modified；`orkit.config.ts`、`versions.json`、`.gitignore` untracked（验证对象工作区，不在 orkit 仓）。
- P0-6 状态回写时（2026-12-24）微前端试点尚未做；**2026-12-25 已完成**（见下节）。P0-0 npm 发布按用户要求暂缓；P0-7 文档/ADR/CHANGELOG 仍未做。

---

### 试点验证与缺陷修复（2026-12-25）

> 本节为微前端工作区试点的最终实测口径，取代上文 P0-3 / P0-4 / P0-5 / P0-6 各小节中“试点待做 / 仍未做 / 尚未实测”的状态。

**范围与结果**

- 试点在独立分支进行，不修改 `main` 与 micro-devkit 源码；采用原生 `orkit.config.ts`（含 `snapshot` 发布与 `nginx` 段），完成 `micro plan`、`plan`、`orkit dev` 整链（后端健康 → 基座 → 微应用，地址表与入口可用，Ctrl+C 退出 130 并清理）、snapshot 的 prod/dev/恢复 prod/noop、`nginx` 配置重新生成与 `doctor` 体检。**未合并 `main`、未部署**。
- 真实 snapshot 发布与 micro-devkit 旧归档对照完成：旧归档早于配置变更，差异可由配置变化与重新构建解释，不能作为当前发布基线；旧 `deploy/nginx.conf` 与旧归档存在不一致风险。
- 试点后环境自检：`doctor` 按 `manifest.projects[].current` 校验 snapshot `current` 软链，体检通过（0 错误 0 警告）。

**缺陷与修复：`doctor` 对 snapshot `current` 软链误报**

- 修复前：`doctor` 校验 versioned `current` 用 `path.join(releaseRoot, project.id.split('/').pop(), 'current')`，只适配 `project` 布局；对 snapshot 归档误报多个 WARN（`sdk` 因路径偶合通过）。
- 修复：`packages/orkit/src/commands/doctor.ts` 在 `manifest.strategy === 'snapshot' && project.current` 时改用 `path.resolve(releaseRoot, project.current)`；`packages/orkit/test/snapshot-release.test.ts` 新增 fixture 快照多工程的 `current` 校验回归（无 `archive.*` 问题且软链确实存在）。
- 验证：`pnpm test`、`pnpm typecheck` 通过，`pnpm build:publish` 重建；试点工作区 `pnpm run doctor` → `体检通过` exit 0（0 错误 0 警告）。

**遗留与注意事项**

1. **`outDir` 被清空重建，未声明的手工文件丢失且未做整目录备份**：发布前只记录了旧树清单与 `release-info.json` 副本，没有复制旧文件本体；旧 `release/` 中未在配置中声明的手工产物（说明文档、校验和、分发包、SQL 等）被移除。**教训**：`outDir` 是每次发布清空重建的生成目录，手工产物不应放在其中（或应声明为模块 artifact）；迁移/重发前应整目录备份。下一轮若还要保留手工产物，建议纳入配置的 `artifacts` 或移出 `outDir`。
2. **旧归档过期**：micro-devkit 最后一次 release 产物早于配置变更，不能作为当前版本发布基线；直接部署旧 `deploy/nginx.conf` 存在不一致风险；orkit snapshot 已按当前根 `releases` 重建模块。
3. **不再使用的 `websocketRoutes` 应从配置移除**：生成器按配置原样渲染，不会自动判断路由是否仍在使用；移除后重新生成 `deploy/nginx.conf`。
4. **命令易错点**：`pnpm doctor`（不带 `run`）会命中 pnpm 内置命令，请用 `pnpm run doctor` 或 `pnpm exec orkit doctor`；release 带参数建议 `pnpm exec orkit release --dry-run --force`（`pnpm release --dry-run` 可能被 pnpm 自身解析）。
5. **未做 / 未验证**：未合并 `main`、未部署/同步服务器、未 `nginx -t`/reload（本机未安装 nginx）；`release:pack`/`--skip-build`、`start`/`stop`/`restart`、绑定期端口冲突重试、snapshot 单模块版本增量与缺产物 partial 未在试点工作区单独实跑（由单测、示例 e2e 或集成测试覆盖）；`flat` 归档布局仍无单测；旧工具文档的历史命令文字未全面重写；`.dev/` 旧 port-registry/release-state 保留；`agents/checks/preflight-release.sh` 只改引用，脚本原有 macOS bash 3.2 报错未修。

### P0-7 文档 / ADR / CHANGELOG 收尾（2026-12-25 完成）

**背景**：R0、P0-3/4/5/6 与微前端试点落地后，`decisions.md`（D-019 仍为旧关系、缺 0.3.0 决策）、`design.md`、`workspace-config-schema.md`、`lifecycle-commands.md`、`modes.md`、`README.md` 仍大量停留在 Phase 0 设计态；无 CHANGELOG。

**交付**：
- `docs/decisions.md`：D-019 修订为「放弃兼容层，micro-devkit 源码保留」；新增 D-030~D-039（放弃兼容层、原生微前端模型、端口预分配与冲突重试、后台常驻生命周期、双发布策略、nginx 生成、多语言任务覆盖与 maven 默认、版本/许可/发布节奏、验收基线与试点验证、文档分层与事实源）；D-001/002/003/009/010/017/021/026/028/029 追加「0.3.0 更新」段并更新摘要表；新增 §4 修订索引；明确 D-002 JSON Schema 未实现、D-029 npm 发布暂缓（未发布/未打 tag/CI 未验证）。
- `docs/design.md`：1011 → 1204 行；新增「实现状态对照（0.3.0-beta.1）」；按源码重写定位/与 micro-devkit 关系、产物与状态目录、功能清单（✅/◐/⏳/⏸）、工程模型、依赖图/任务、端口与实例（R0 预分配 + start/stop/restart）、双发布策略、nginx 生成、doctor 与 snapshot `current` 校验修复；缓存/profile/插件/deploy 等未来设计保留并标注 ⏳ 未实现。
- `docs/workspace-config-schema.md`、`docs/lifecycle-commands.md`、`docs/modes.md`：按 `types.ts`/`config.ts`/`adapters.ts`/`cli.ts`/各命令源码重写为 0.3.0-beta.1 口径（全字段与生效状态、nginx/snapshot/start-stop/微前端模型、12 个已实现命令的选项/输出/退出码、状态与锁/日志、manifest v1 + release-info、project 与 snapshot 两套 mode 语义）；标注解析但未生效字段与未实现命令。
- `README.md`：重写为 259 行（当前状态、定位边界、特性、Node ≥22.12、未上 npm 的安装方式、仓库结构、可实测的 project 与 snapshot+nginx 快速开始、命令速查、P0-0 暂缓说明、示例表、验证对象与试点摘要、文档索引、已知限制、本地开发约定）。
- `CHANGELOG.md`：新建（`[0.3.0-beta.1] - Unreleased（开发中，未发布 npm）`；Added/Changed/Removed/Fixed/Documentation/Deferred，附提交与实测数据，不编造发布事实）。
- `docs/task-graph-and-cache.md`：文首标注 Phase 1 设计稿、截至 0.3.0-beta.1 未实现；兼容层历史清单：横幅更新为历史参考（R0 已移除兼容层，微前端已在独立分支试点）。
- 手册 `docs/user-guide.md` 同步修正参考文档核对出的源码偏差（见 release-0.3.0「P0-7 落地结果」）：dev 重试耗尽错误码并非 `PORT_CONFLICT`（按最后失败原因 `HEALTH_TIMEOUT`/`DEV_EXITED`；`PORT_CONFLICT` 仅分配期 fixed；`PORT_EXHAUSTED` 为 range 耗尽）；`start` 按依赖闭包顺序逐个启动、不做拓扑分层（请求工程在前）；build 只跳过直接下游、不级联；release partial 的 `--json` 为 `ok:false` 且仅输出 error；`--keep` 非 release 参数（`release.keep` 不 GC），`release --since` 被忽略，build `--continue`/doctor `--force` 无效果；`versions.json` 多仓规则（全局唯一短键或全限定，禁止混用；`examples/multi-repo` 模板仍为已知待修）；`ORKIT_SERVICES` 仅含分配到端口的工程；`env.required` 在任务级 env 注入前校验；snapshot 下 `status --mode=dev`/`doctor --mode=dev` 读不到共享 outDir 的 dev 归档；`status --project` 过滤宽松；doctor build 检查固定按 prod 解析。

**验证**：`pnpm test` **54/54**、`pnpm typecheck` 通过（文档改动未改源码逻辑；doctor snapshot `current` 校验修复已在试点阶段提交并回归）；`git diff --check` 通过；文档相对链接存在性、代码围栏配对与表格列数由各子任务检查；README 中两段快速开始配置分别在临时工作区实跑通过（单仓 project：`plan` 3 节点、`release --dry-run` 3 工程；微前端 snapshot：`micro plan` 2 应用、`nginx --stdout` 78 行、`release --dry-run --json` 3 targets）。

**未做 / 边界**：P0-0 npm 发布工程按用户要求暂缓（未发布 npm、未打 tag、发布 CI 未验证、未做 npm pack 干净安装验证）；微前端试点未合并 `main`、未部署、未 `nginx -t`；缓存/affected/concurrency、deploy/rollback、init/logs/repo sync 等仍为路线图；`examples/multi-repo` 模板版本键与单测覆盖缺口（flat 布局）等历史限制仍在；旧 `release/` 中未声明的手工文件丢失事项（见试点小节）无新增恢复进展。**至此 0.3.0-beta.1 的功能范围（R0 + P0-3/P0-4/P0-5/P0-6 + 微前端试点 + P0-7）收尾；余下仅 P0-0（暂缓）与后续阶段路线图。**


### release 交互式版本选择 / snapshot `--bump` / 仅打包 `--pack-only`（2026-12-25，`a1e29b8` 完成）

**背景**：用户提出两点：发版时应可交互选择 `patch` / `minor` / `major`（而不是只能手改版本或显式 `--bump`）；以及“不需要版本号、只想打包”时需要有办法（`release --mode=dev` 仍走正式流程、`--force` 会更新 current/state，均不合适）。另外 P0-4 时 snapshot 的 `--bump` 直接报 `UsageError`，也是缺口。

**交付**：
- `packages/orkit/src/prompt.ts`：交互辅助（`canPrompt`、`parseReleaseVersionChoice`、`renderReleaseVersionMenu`、`askReleaseVersionChoice`、`askConfirm`、`cancelledRelease`、`createPromptSession`）；仅真实 TTY + 非 `--json`/`CI`/`--no-prompt` 时启用；使用 `node:readline/promises`，无新依赖。
- `packages/orkit/src/pack-release.ts`：`runPackOnly` 仅打包（两策略）；`packages/orkit/src/snapshot-artifacts.ts`：从 `snapshot-release.ts` 抽出的产物解析/拷贝（两处共用）。
- `snapshot-release.ts`：TTY 版本选择、清空确认 `[y/N]`、`--bump`（改写根 `package.json.releases[module]`、bump 时全量发布参与工程）、`bumps` 输出、`bump` 的 `--dry-run` 计划、脏仓跳过 bump、`writeRootReleases`；`commands/release.ts`：project 交互选择、`--pack-only` 分流、`--bump` 两策略、snapshot bump 不再报错；`cli.ts`：release 新增 `--pack-only`、`--pack-dir <dir>`、`--no-prompt`。
- `packages/orkit/test/prompt.test.ts`（5）、`test/release-pack.test.ts`（6，project + 仅打包）以及 `test/snapshot-release.test.ts` 新增 6 项（snapshot `--bump` patch/minor/dry-run/非法值，仅打包 snapshot，仅打包互斥）；共 **105/105**。

**语义摘要**：
- 交互（**2026-12-25 二次修订：逐模块矩阵**）：真实 TTY 先显示逐模块当前版本与升级预览，再弹**顶层菜单**（`1) 逐模块选择…` 默认 / `2–4) 全部模块统一 patch|minor|major` / `5) 不升版本` / `6) 仅打包` / `7) 取消发布`）；↑/↓ + Enter、数字快选、q/Esc 取消。选 1 进入**逐模块矩阵**：↑/↓ 选模块，`1` patch / `2` minor / `3` major / `0` 不升（作用于高亮行，**不同模块可不同级别**），`p` 仅打包，`Enter` 确认，`q` 取消；`release.version` 固定者不可设级别。选级别自动改写版本文件（不自动 commit）并**只升被选模块、只把它们纳入本次发布集**（snapshot：被升版 ∪ 版本 diff 命中项；`--force`/`--project`/`dev` 仍全量；project：participants 收窄为被选升级工程）；全部不升 = 原「不升版本」行为。选中打印 `已选择：<摘要>`；取消（顶层 7 / 矩阵 q / Ctrl+C）退出 **130**、`RELEASE_CANCELLED`、不改任何文件；`--yes` 只确认清空、不跳过菜单；`--no-prompt`/`--json`/非 TTY/`CI` 不提示；显式 `--bump`/`--pack-only` 跳过版本菜单；无键盘 IO 回退文本问答（1–6 统一级别、空回车=4、非法重问）；统一 `--bump` 仍对全部参与模块同一级别。
- snapshot 清空确认：TTY 下非空 `outDir` 且无 `--yes` 时 `[y/N]`（回车/N 取消 130，不写 bump；y 继续）；非交互仍需 `--yes`（`UsageError` 退出 2）；`--dry-run` 与仅打包不询问。
- snapshot `--bump`：参与工程（全部启用或 `--project` 选中）`bumpVersion(releases[module], type)`（semver 数值段递增、不保留 prerelease），改写根 `package.json.releases[module]`（不自动 commit）；统一 `--bump` 时全部参与模块都升版 → 全量发布；逐模块矩阵只升被选模块 → 发布集 = 被升版模块 ∪ 版本 diff 命中项；`--dry-run` 预览（`bumps`、targets `previousVersion/version/bumped`）；非 dev 脏仓被拦工程不写 bump；`--mode=dev` 允许 bump；非法值 `UsageError`。
- 仅打包（2026-12-28 起默认并入 `release/packages/`；见下文增量）：不读/不校验/不要求版本、不写版本文件、不写 `release-state`/`history`/`release-info.json`、不改 `current`、不触碰正式发布产物、不做脏仓检查；仍构建（`tasks.build[mode]`；snapshot 仓库根 cwd；`--skip-build` 可跳过）；project → `stageOutputs` 到 `<packDir>/<project.id>/…`（无 SHA256SUMS 文件）；snapshot → `release.artifacts` flat 到 `<packDir>/<to>`；默认 `<workspace>/release/packages/<releaseId>/`，`--pack-dir <dir>` 可改（拒绝工作区根/outDir/devOutDir；非空自定义目录需 `--yes`，不交互确认）；`<packDir>/manifest.json` 含 `packOnly:true`、无 `versions`/`layout`/`current`；失败语义同 release（partial/failed 仍写 manifest、退出 1、`RELEASE_FAILED`）；`--pack-only` 与 `--bump` 互斥；`--force` 无意义；默认 `release/packages/` 未自动 gitignore。

**验证**：`pnpm test` **105/105**（P0-7 时点 54/54；`a1e29b8` 时 71；键盘选择器 +5 → 76；逐模块矩阵 +5 → 81）、`pnpm typecheck` 通过、`pnpm build:publish` 重建（dist **62 项**）。非交互 CLI e2e（临时 fixture）：`release --bump patch --project web-admin --yes` → 仅 admin 0.2.0→0.2.1（release-info `{admin:'0.2.1'}`）；`release --pack-only --pack-dir my-pack` → 3 工程 flat 文件（`web/portal/index.html`、`web/admin/main.js`、`sdk/client-sdk-1.0.0.jar`），`package.json` 与 release manifest 哈希不变，pack manifest `{packOnly:true,status:'success',hasVersions:false}`。伪终端交互 e2e（snapshot fixture）：选 1 → portal 1.0.1 / admin 0.2.1 / sdk 1.0.1；选 1 + 确认 n → RC 130、package.json 与 release manifest 未变；选 5 → RC 0、仅打包 3 文件到 `release/packages/<id>/`、版本与 release manifest 未变；选 2 + 确认 y → portal 1.1.0 / admin 0.3.0 / sdk 1.1.0、current 更新；TTY `--no-prompt --force` → 不弹菜单、退出 2 提示需 `--yes`。伪终端交互 e2e（project fixture）：选 1 → versions.json 与 app package.json 1.0.0→1.0.1、`release/app/1.0.1/main.txt`、current→1.0.1、manifest self/app 1.0.1；选 5 → 仅打包 `release/packages/<id>/app/main.txt`、release manifest 与版本不变。真实工作区只读 dry-run 交互：多模块预览正常；选 3 major 输出各模块目标版本；RC 0；`package.json` 与 `release/` 未改（**仅 dry-run，未实际 bump/发布**）。
**未做/限制**：不保留 prerelease 后缀、不自动 commit/tag、不从 git tag/CI 取版本；交互仅真实 TTY；仅打包不做脏仓检查；真实工作区仅做只读交互预览，未实际 bump/发布；`--pack-only` 未在真实工作区实跑（2026-12-28 已实跑 `--pack-only --skip-build`，见下文增量）。其余 0.3.0-beta.1 范围/遗留不变；P0-0 仍暂缓，未发布 npm。

### 逐模块版本选择（2026-12-25，`a1e29b8` 后二次修订）

**背景**：用户指出交互是「统一版本」——选 patch/minor/major 会把全部参与模块按同一级别升版。snapshot 各模块版本独立，应支持逐模块独立设级别，并且只升/只发被选模块。

**交付**（`src/prompt.ts`、`src/snapshot-release.ts`、`src/commands/release.ts`、`test/prompt.test.ts`）：
- 交互改为两层：**顶层菜单** `1) 逐模块选择…`（默认）/ `2–4) 全部模块统一 patch|minor|major` / `5) 不升版本` / `6) 仅打包` / `7) 取消发布`；**逐模块矩阵**（选 1）：每行 `模块 当前版本 → 升级后版本 [级别]`，`↑/↓` 选模块，`1` patch / `2` minor / `3` major / `0` 不升作用于高亮行（**不同模块可不同级别**），`p` 仅打包，`Enter` 确认，`q` 取消；`release.version` 固定者不可设级别（显示「固定」）；选中打印 `已选择：<摘要>`（如 `admin（self/web-admin） → minor 0.4.0`），取消打印 `已取消`。
- 新增纯函数/IO：`planMenuOptions`、`versionLevelTarget`、`createVersionMatrixState`、`advanceVersionMatrix`、`describeMatrixSelection`、`selectVersionMatrix`、`askReleasePlan`；`PromptIO` 增加可选 `matrix`（真实 TTY = `selectVersionMatrix`）；`askReleaseVersionChoice` 保留为无键盘回退（文本问答：1–6 统一级别、空回车=4）。
- **发布集**：`--bump`（统一级别，非交互或顶层 2–4）→ 全部参与模块升版 → targets 全量（与原语义一致）。逐模块矩阵 → 只有设了级别的模块被升版并进入发布集：snapshot `targets = bumpedIds ∪ 版本 diff 命中项`（被升版必进；从未发布/版本不同者仍入选；`--force`/`--project`/`dev` 仍全量）；project 策略将本次 `participants` 收窄为被选升级的工程（未选工程不发布，避免 `VERSION_EXISTS` 等冲突）。全部不升 = 原「不升版本」行为。
- 仍不自动 commit；snapshot 清空 `[y/N]` 确认、`--no-prompt`/`--json`/非 TTY/`CI` 非交互、`--pack-only` 与 `--bump` 互斥等不变。

**验证**：`pnpm test` **105/105**（prompt 测试 15 项，新增 `advanceVersionMatrix` 移动/设级别/pinned/动作、`planMenuOptions`、`describeMatrixSelection`、`askReleasePlan` 逐模块/统一/不升/仅打包/取消路径及文本回退）、`pnpm typecheck` 通过、`pnpm build:publish`（dist 62 项）。伪终端 e2e（snapshot）：顶层 Enter→矩阵 ↓ 到 admin→按 1(patch)→Enter→y → `admin 0.2.0→0.2.1` 且**只发布 admin**（portal/sdk 保持 1.0.0，release-info 仅 `{admin:'0.2.1'}`，state 合并保留其它）；统一 minor（顶层 ↓↓→Enter→y）→ 三模块全升并全发；矩阵 `q` → 130 无改动；矩阵 `p` → 仅打包且版本/release manifest 不变。伪终端 e2e（project）：矩阵 Enter→1(patch) → 只升 web 1.0.0→1.0.1 并只归档 `release/web/1.0.1`，api 保持 1.0.0、archive 不变、manifest 仅 `self/web:1.0.1`。**真实 iTerm2 终端**（osascript 驱动）：顶层 Enter→矩阵 ↓ 到 admin→按 2 → 行内 `admin 0.3.0 → 0.4.0 [minor]`→Enter→y → `root package.json releases 已升级（逐模块；不自动 commit）：admin 0.3.0 → 0.4.0`，`release-info.modules` 仅 `{"admin":"0.4.0"}`，manifest 仅 `self/web-admin:0.4.0`；`portal`/`sdk` 仍 1.1.0。
**未做/限制**：矩阵仅 TTY 可用；非交互的「逐模块」需要 `--project <id> --bump <type>` 多次执行或手工改 `releases`（未新增 `--bump module=type` 语法）；`--bump` 统一级别语义不变；仍不自动 commit/tag、不保留 prerelease 后缀。

### 时间戳本地化修复（2026-12-25，随后经二次修订为人类可读格式，见下）

**问题**：用户指出 `.orkit/state/tasks/…json` 的 `"startedAt": "2026-12-25T06:49:47.501Z"` 比本地时间（14:49）少 8 小时；`status` 的 `LAST BUILD` 也直接截取 UTC 字符串（`2026-12-25 06:49:47`）显示。

**根因**：所有持久化时间用 `new Date().toISOString()`（UTC，`Z` 结尾），而 `releaseId`/`makeReleaseId` 用本地时间；`status.ts` 以 `startedAt.replace('T',' ').slice(0,19)` 直接截取 UTC 字段。二者不一致 → 看起来“少了 8 小时”。

**修复**：新增 `src/time.ts`：`toLocalIsoString()`（`YYYY-MM-DDTHH:mm:ss.SSS+08:00`，本地时区偏移 ISO 8601）、`formatLocalDateTime()`（`YYYY-MM-DD HH:mm:ss`）、`formatLocalDateTimeWithOffset()`（`YYYY-MM-DD HH:mm:ss +08:00`）、`timezoneOffset()`。全部 18 处持久化时间戳（`state.ts` 4、`deploy/nginx.ts` 1、`lock.ts` 1、`snapshot-release.ts` 3、`commands/dev.ts` 3、`commands/install.ts` 1、`commands/start.ts` 3、`commands/release.ts` 2、`pack-release.ts` 1、`tasks.ts` 1）由 `toISOString()` 改为 `toLocalIsoString()`；`status.ts` 的 `LAST BUILD` 用 `formatLocalDateTimeWithOffset(startedAt)` 显示本地时间 + 时区偏移。旧数据中 `…Z` 仍可被 `new Date()` 解析并有测试覆盖旧串转换为本地显示。

**新增测试**（`test/time.test.ts`，5 项）：`toLocalIsoString` 本地时间+偏移并可回解析；`timezoneOffset` 与 `getTimezoneOffset` 一致；`formatLocalDateTime(+WithOffset)`；旧 UTC `…Z` 兼容与非法输入；默认参数/毫秒补齐。`test/tasks.test.ts` 增加 `record.startedAt` 非 `Z`、带 `±HH:MM` 偏移、与当前时间相差 <60s 的断言。`pnpm test` **105/105**、`pnpm typecheck` 通过、`pnpm build:publish`（dist 62 项）。

**验证**：`/tmp/orkit-pm-e2e` 新旧混存时 `status` 把旧 UTC 串换成 `2026-12-25 15:03:39 +08:00` 显示；新 `release --no-prompt --force --yes` 后 manifest `createdAt: 2026-12-25T15:16:03.585+08:00`、`releaseId: 20261225-151603-e94f`、release-info `releasedAt` 同格式、task `startedAt: 2026-12-25T15:16:03.717+08:00`、state `updatedAt: 2026-12-25T15:16:03.777+08:00`、`status` LAST BUILD 为 `2026-12-25 15:16:03 +08:00 succeeded`，与本地时钟一致。**未**迁移既有工作区的旧状态文件（旧 `…Z` 仍可读）；格式约定见 `lifecycle-commands.md` §1.2.1 与 `user-guide.md` FAQ。

### 时间格式二次调整：人类可读本地时间（2026-12-25）

**背景**：用户反馈带偏移 ISO（`2026-12-25T14:49:47.501+08:00`）仍「不方便看」——`T`、毫秒、`+08:00` 干扰阅读。

**调整**：
- `src/time.ts` 重写：持久化与输出统一为**本地可读时间** `YYYY-MM-DD HH:mm:ss`（`toLocalDateTimeString()`，默认取当前时间）；新增 `formatRelativeTime()`（刚刚 / N 分钟前 / N 小时前 / N 天前）与 `timezoneLabel()`（`UTC+08:00`）；`formatLocalDateTime()` 支持 Date、新格式串、旧 `…Z` / `+08:00` ISO，非法原样返回。旧的 `toLocalIsoString` / `formatLocalDateTimeWithOffset` 移除。
- 全部 18 处写入改用 `toLocalDateTimeString()`：task `startedAt`、实例/端口 `updatedAt`、锁 `createdAt`、install 戳、project/snapshot/pack manifest `createdAt`、`release-info.releasedAt`、`release-state` `updatedAt`、nginx 生成头。
- `status`：`LAST BUILD` = `${formatLocalDateTime(startedAt)}（${formatRelativeTime(startedAt)}） ${status}`（如 `2026-12-25 15:26:32（刚刚） succeeded`、`14:49:47（36 分钟前） succeeded`）；首行追加 `时间均为本地时间（UTC+08:00）`。`--json` 的 `startedAt` 即可读字符串。
- 旧数据兼容：`…Z` / `+08:00` ISO 仍可解析并按本地时间显示（`formatLocalDateTime` 内部 `new Date()` + 对空格格式回退 `T`）。

**验证**：`pnpm test` **105/105**（`test/time.test.ts` 5 项改写：`toLocalDateTimeString` 19 字符可读串/可回解析、`timezoneOffset`/`timezoneLabel`、`formatLocalDateTime` 对 Date/新格式/旧 Z 的兼容、`formatRelativeTime` 刚刚/分钟/小时/天/未来/非法、默认参数；`tasks` 测试断言 `startedAt` 匹配 `^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$` 且非 Z）；typecheck 通过；`build:publish`（dist 62 项）。e2e（`/tmp/orkit-pm-e2e`）：新 release → manifest `createdAt: 2026-12-25 15:26:32`、`releaseId: 20261225-152632-8110`；task `startedAt: 2026-12-25 15:26:32`、state `updatedAt: 2026-12-25 15:26:32`；`orkit status` 表头 `…；时间均为本地时间（UTC+08:00）`、LAST BUILD `2026-12-25 15:26:32（刚刚） succeeded`。既有旧 `…Z` 记录只读 `status` 显示为正确本地时间。**未**改写既有状态文件（旧 `…Z` 继续可读）。

**未做/限制**：时间粒度到秒（毫秒不再写入可读串；`durationMs` 仍保留毫秒精度）；不记录每条记录所属时区（统一为写入时运行环境本地时间；时区在 `status` 表头注明）；旧文件时间格式保持旧样，只有新写入/新展示采用新格式。

### 发布根统一与产物自定义：仅打包并入 `release/packages` + 路径模板 + 产物钩子（2026-12-28）

**背景**：用户在清理旧产物并重建工作区后指出 `release/` 与 `.release-packages/` 两个发布文件夹并存容易混淆；并要求「pack-only 也在一块」，同时提供自定义项（模板或函数）来操作产物。经确认选择「模板 + 函数钩子」。

**交付**：
- **统一发布根**：
  - `ReleaseDefaults.packOutDir` 默认改为 `<outDir>/packages`（即 `release/packages`；实际输出 `<packOutDir>/<releaseId>/`）；`--pack-dir` 仍单次覆盖；`packOutDir` 为空/非字符串、或解析后等于工作区根/`outDir`/`devOutDir` → 加载期 `RELEASE_DEFAULTS`。
  - `snapshot-release.ts` 新增 `clearReleaseRoot(releaseRoot, preserveRel)`：清空 `outDir` 重建时保留 `packOutDir` 子树（默认 `packages/`）；新增 `hasClearableEntries()`：`outDir` 中只有仅打包目录时正式发布不需要 `--yes`，存在其他内容时仍需确认；TTY/错误提示注明仅打包目录保留。
  - 消费方工作区 `.gitignore` 移除 `.release-packages/`（`release/` 已忽略）；旧 `.release-packages`/旧 `release` 清理后重打见验证。
- **路径模板** `src/artifact-template.ts`：`ARTIFACT_TEMPLATE_VARS` = `{project}` `{repo}` `{module}` `{mode}` `{strategy}` `{releaseId}` `{version}`；`artifactTemplateVars`、`usesVersionPlaceholder`、`validateArtifactTargetTemplate`（未知占位符/非法花括号/绝对路径/`..` 越界）、`renderArtifactTarget`。配置校验：`normalizeRelease` 校验静态模板（`ARTIFACT_TEMPLATE`）；`validateSnapshotConfig` 拒绝 versioned 布局在 `to` 中使用 `{version}`。snapshot dry-run/正式归档、pack-only dry-run/打包均先渲染 `to`；dry-run 的 `{releaseId}` 为预览值；pack-only 对 `{version}` 提前报 `ConfigError ARTIFACT_TEMPLATE`。
- **产物钩子** `src/release-hooks.ts`：`release.hooks.afterPack` / `afterRelease` 可选函数（配置非法报 `RELEASE_HOOKS`）；`artifactScanRootForCopied`、`rescanArtifactRoots`、`rescanProjectArchive`、`buildReleaseHookContext`、`invokeReleaseHook`；上下文 `ReleaseHookContext`（含 `kind`、`workspaceRoot`、`dir`、`releaseId`、`mode`、`strategy`、`layout`、`status`、`manifestPath`、`releaseInfoPath?`、`projects`、`artifacts[{projectId,path,absolutePath,size,sha256}]`、`log`）；在产物落盘后、manifest 写入前调用（仅成功产物、非 dry-run）；返回后重扫成功工程产物根并更新 manifest（project 策略重写 `SHA256SUMS`）；钩子抛错追加 `HOOK_FAILED` 失败项（id `release.hooks.afterRelease` / `release.hooks.afterPack`），命令退出 1，manifest 仍写出（partial/failed）。
- **类型与导出**：`OrkitConfig.release` 补充 `strategy`/`packOutDir`/`hooks`；`ReleaseDefaults.hooks`；`ReleaseHook`/`ReleaseHooks`/`ReleaseHookContext`/`ReleaseHookArtifact`/`ReleaseHookProject` 从 `src/index.ts` 导出。
- **接入**：`pack-release.ts`（afterPack + 重扫快照/工程产物根）、`snapshot-release.ts`（afterRelease + 重扫 + 模板）、`commands/release.ts`（project afterRelease + 重扫归档目录 + 重写 `SHA256SUMS`）；`types.ts`、`config.ts`、`index.ts`；`prompt.ts`/`cli.ts` 文案更新为 `release/packages`。
- **测试**：`test/artifact-template.test.ts`（3 项：占位符/版本门控/静态校验）；`test/release-hooks.test.ts`（8 项：snapshot afterRelease/afterPack、失败语义×2、dry-run 不调用、project afterRelease（SHA256SUMS）/afterPack、hooks 配置校验）；`test/snapshot-release.test.ts` +6（versioned 模板/dry-run、flat `{version}`、模板校验、仅打包模板与 `{version}` 报错、嵌套 packOutDir 保留确认 1、`--strategy=snapshot` 运行期 `{version}` 守卫 1）+1 共享根保留（另在 `release-pack.test.ts` 扩展 packOutDir 冲突/默认值断言）；`test/release-pack.test.ts` 扩展 packOutDir 冲突/默认值断言。

**验证**：
- `pnpm test` **105/105**（2026-12-25 为 87/87；本次 +18）、`pnpm typecheck` 通过、`pnpm build:publish` dist **62 项**（原 58 项，新增 `artifact-template` / `release-hooks` 的 js+d.ts 共 4 项）。
- 真实工作区实测（2026-12-28）：旧 `release/` 与旧 `.release-packages/` 清除后重新 `release --mode=prod --force --allow-dirty --yes` → `release/` 重建（全部模块、产物文件与 `current` 软链、`manifest.createdAt` 与 `release-info.releasedAt` 更新）；`release --pack-only --skip-build` → `release/packages/<releaseId>/`（全部工程 success、`packOnly:true`）；正式 `release/` 的 `web/`、`jar/`、`sdk/`、`manifest.json`、`release-info.json` 与 `current` 软链保持不变；`.gitignore` 仅 `release/` 一项即可忽略两者。
- 模板/钩子 e2e 测试（临时 fixture）：versioned 模板 `{module}/{mode}/{project}/{releaseId}` 落位与 current；flat `{version}`；pack-only 模板；afterRelease/afterPack 对产物改名、补文件后 manifest 重扫；project 策略重写 `SHA256SUMS`；钩子抛错 `HOOK_FAILED` 与退出 1；dry-run 不调用。

**未做/限制**：模板仅作用于 snapshot `release.artifacts[].to`；钩子仅 `afterPack`/`afterRelease` 两个时点，无 before/任务/部署钩子、无超时/沙箱/自动禁用开关（删除配置即停用）；不可修改版本目录/`current`/manifest 元数据；产物根外新增文件不进入 manifest；`to` 直接落在产物根的 file 型产物改名不会被重扫；不自动为自定义 `packOutDir` 写 `.gitignore`；仍不发布 npm（P0-0 暂缓）。

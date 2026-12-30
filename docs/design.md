# orkit · 通用工程管理工具（多仓 / 单仓）· 设计文档

> 状态：**0.3.0-beta.1 现状回写版（2026-12-28）**；分支 `feat/0.3.0`（P0-7 时点 `b80a593`，当前见 git log）；`pnpm test` **105/105**（P0-7 时点 54/54）、`pnpm typecheck` 通过；publish dist 62 项。2026-12-28 增量：仅打包并入 `release/packages/`、`to` 路径模板、`release.hooks` 产物钩子。
> 文档性质：Phase 0 设计稿的同步回写。**已实现**部分按源码与 [user-guide.md](user-guide.md) 校正；**未实现**部分保留为 Phase 1/后续设计，并在节首或行内标注「⏳ 规划/未实现（截至 0.3.0-beta.1）」。字段级现状以 [user-guide.md](user-guide.md) 为准，本文给出定位、模型、产物、边界与演化路线。
> 定位：通用工作区级生命周期编排器，以 npm 包 `orkit` 分发（CLI `orkit`；导出 `orkit` 与 `orkit/dev`）。微前端在独立工作区完成验收，**blog-platform** 是多语言（Vite + Maven）验证对象。
> 与 `micro-devkit` 的关系：两者是不同项目，**借鉴实践、不共享代码**；0.3.0 起**放弃兼容层**（D-019 修订 / D-030）——`./micro` 导出、legacy `dev.config.ts` 读取与 `.dev/port-registry.json` 适配均已删除；micro-devkit 源码保留、不修改、不删除，微前端试点在独立分支迁移。
> 许可与运行环境：**MIT**；**Node ≥ 22.12**；pnpm 10.x（`packageManager: pnpm@10.28.2`）；macOS / Linux（Windows 暂不支持）。
> 发布状态：`0.3.0-beta.1` **尚未发布到 npm**；发布准备与 GitHub tarball 已完成（2026-12-30，D-043）；当前可通过 GitHub 预发布 `v0.3.0-beta.1` tarball、源码或 `file: packages/orkit/publish` 使用。

**配套文档：**

| 文档 | 内容 | 状态 |
| --- | --- | --- |
| [user-guide.md](user-guide.md) | 当前可用版使用手册：命令、配置字段、状态目录、退出码、限制与 FAQ | **权威（0.3.0-beta.1）** |
| [release-0.3.0.md](release-0.3.0.md) | 0.3.0 定版范围、工作包进度、门槛、实测与遗留 | **权威（2026-12-25）** |
| [requirements-baseline.md](requirements-baseline.md) | P0 范围与验收基线；R0 / P0-3 / P0-4 / P0-5 / P0-6 / 微前端试点实测 | **权威** |
| [decisions.md](decisions.md) | ADR：D-001 ~ D-029（含 0.3.0 修订段）、D-030 ~ D-039；未结案 O-1 ~ O-7 | 已更新（2026-12-25） |
| **design.md（本文）** | 定位、模型、产物、边界、阶段计划；已按 0.3.0-beta.1 标注现状与规划 | 现状回写版 |
| [workspace-config-schema.md](workspace-config-schema.md) | 工作区清单与工程模型：字段、校验、适配器默认、单/多仓示例、旧字段迁移 | 0.3.0-beta.1 实现口径（2026-12-25 按源码校订） |
| [task-graph-and-cache.md](task-graph-and-cache.md) | 图构建、任务调度、缓存 key、affected、GC | ⏳ Phase 1 设计稿（文首已标注未实现） |
| [lifecycle-commands.md](lifecycle-commands.md) | 命令面、参数、状态流转、锁/日志、退出码、manifest v1 与发布元数据 | 0.3.0-beta.1 实现口径（2026-12-25 按源码校订） |
| [modes.md](modes.md) | 模式语义、自定义模式、`project`/`snapshot` 双策略下的归档与状态差异 | 0.3.0-beta.1 实现口径（2026-12-25 按源码校订） |
| [CHANGELOG.md](../CHANGELOG.md) | 0.3.0-beta.1 相对 0.2.x 的变更记录 | 已建立；`[0.3.0-beta.1] - Unreleased`（未发布 npm；`v0.3.0-beta.1` 仅 GitHub tarball 预发布） |

---

## 实现状态对照（0.3.0-beta.1）

> 帮助快速区分「现在真的有什么」与「未来计划」。✅ 已实现并可用；◐ 部分实现；⏳ 规划/未实现；⏸ 暂缓。

| 能力 | 状态 | 说明（详见章节） |
| --- | --- | --- |
| 配置模型 `orkit.config.ts`（v1）+ 加载期校验 | ✅ | Workspace → Repo → Project；`.ts`/`.mjs`/`.js`/`.json`；旧字段 `dir/type/version/build/release:boolean` 仍可读并告警（§4.2） |
| `plan` | ✅ | 工程图、命令、依赖、输入数、执行顺序、graphHash；`CACHE` 恒 `unknown`（§4.3） |
| `install` | ✅ | 按仓分组（同仓串行、跨仓并行）+ 安装戳跳过；`maven-module` 无默认 install（§4.4） |
| `build` | ✅ | `dependsOn` 拓扑分层、层内及层间**串行**；失败工程的下游跳过；**每次全量、无缓存**（§4.4） |
| `dev`（前台会话） | ✅ | R0 原生模型：启动前两轮预分配端口 + 注入 `PORT`/`ORKIT_SERVICES`/`ORKIT_BASE_PATH`、启动期冲突检测与有界重试、健康门禁、`dev.lock`、Ctrl+C 整组停止退出 130（§4.7） |
| `orkit/dev` helper | ✅ | `devPort/devServices/devService/createDevProxies/isOrkitDev/parseDevServices`；只读 env，原生 helper，**不是兼容层**（§4.7） |
| `micro plan` | ✅ | 仅原生配置的只读诊断：`PLANNED / LIVE / ENTRY`；不读 legacy 配置、不读注册表（§4.7） |
| `start` / `stop` / `restart` | ✅ | P0-3：detached 后台启动、健康后返回、日志落盘、实例记录 `source: dev / start`、身份校验、SIGTERM→6s→SIGKILL、可选 `tasks.stop`、`instances.lock`；不抢占 `dev` 实例（§4.7） |
| `status` | ✅ | 工程/版本/最近构建/实例来源/发布版本；`DEPLOY` 恒 `-`（§4.10） |
| `release` · `project` / `snapshot` 策略 | ✅ | 逐工程版本化 / 整仓快照；TTY 交互选版本（patch/minor/major/不升/仅打包/取消）；`--bump` 两策略均支持；`--pack-only` 仅打包（无版本输出）（§4.8） |
| `release` · `snapshot` 策略 | ✅ | P0-4：根 `package.json.releases`、`release.module`、`release.artifacts`、版本 diff、清空 `outDir` 重建 + `--yes`、`release-info.json`、dev 共用 `outDir`（§4.8） |
| `nginx`（配置生成） | ✅ | P0-5：按 `nginx`/`runtime.role`/`entryPrefix`/`webDir`/`release.layout` 渲染同源 server 配置，默认写 `deploy/nginx.conf`；**只生成，不部署、不 reload**（§4.9） |
| 多语言适配（内置 4 种 kind） | ✅ | `vite-app`、`maven-module`、`node-lib`、`script`；P0-6：任务覆盖 `cwd`/`env`/`timeoutMs` 在 `runTask` 路径生效，`maven-module` 补 `dev`/`start` 默认命令（§4.2、§4.4） |
| `doctor` | ✅ | 只读体检 + `--fix`/`--fix=L1` 清理陈旧租约/实例/锁/tmp；归档含 snapshot `current` 校验；L2/L3 未做（§4.11） |
| 任务缓存 / `--affected` / `--since` / `cache gc` / `--concurrency` | ⏳ Phase 1 | 未实现：`build` 每次全量串行；`plan` 的 CACHE 恒 `unknown`；`--affected`/`--since` 未实现（`plan` 对二者、`release` 对 `--affected` 报 `UsageError`；`release --since` 仅被解析、不生效）；`--no-cache`/`--concurrency` 仅告警 |
| env profile 分层 / `--set` / secret 解析 / `config explain` | ⏳ | 未实现：`--profile` 仅透传为 `ORKIT_PROFILE`；实际环境变量 = `process.env` + `env.defaults` + 任务 `env` + 调用方注入；`env.required` 已检查（§4.6） |
| `init` / `scaffold` / `logs` / `repo sync` / `config explain` | ❌ | 未实现；缺配置时报错提示 `orkit init` 但该命令不存在，请手动创建配置 |
| `deploy` / `rollback` 执行器（静态同步、SSH、systemd-jar、docker-compose） | ❌ | 未实现；0.3.0 只有 `orkit nginx` 配置生成（§4.9） |
| 插件 SDK / 外部任务引擎（turbo/nx/moon）/ 远程缓存 / 通用生命周期钩子 / 新增语言 | ⏳ Phase 2+ | 未实现；当前仅内置 4 种 kind，扩展需改源码或使用 `script`（§5.2）；**例外**：2026-12-28 已实现 `release.hooks.afterPack/afterRelease` 产物钩子（§4.8） |
| 多仓完整生命周期 | ◐ | 配置模型、显式跨仓 `dependsOn`、状态、发布、nginx 均支持多仓；**没有 clone/fetch/sync**；`managed: true` 只跳过目录存在性检查（§1.2、§6） |
| npm 发布（P0-0） | ⏸ 暂缓 | 包版本 `0.3.0-beta.1` 未发布；无 tag、无已验证的发布 CI |

**验证对象现状（2026-12-25）：** 微前端试点已完成（独立分支，**未合并 `main`**，未部署）；blog-platform 已迁 v1 并完成全链路回归。详见 §6.2。

---

## 0. 摘要

- **一句话定位**：面向「一个或多个 git 仓 + 多种语言工程」的工作区级生命周期编排器；上层管仓库与交付（A 层），下层管任务图与增量缓存（B 层），语言生态内部尽量委托现成工具。
- **两种一等形态**：多仓工作区（多个独立 git 仓）和单仓多工程（一个 git 仓内多个子目录工程，如 `blog-platform` 一仓三工程、微前端工作区一仓多工程）共用同一套 `Repo → Project` 模型；0.3.0 的验证对象均为单仓多工程，多仓目前验证到配置/图/发布模型，仓库获取尚未实现。
- **A 层（编排层）— 0.3.0 已交付主体**：声明式配置与校验、`install`、`build`（显式依赖拓扑）、`dev`（端口预分配与环境注入）、`start`/`stop`/`restart` 后台生命周期、`release`（`project` / `snapshot` 双策略）、`nginx` 配置生成、`status`、`micro plan`、`doctor`（只读 + L1）。
- **B 层（任务图/缓存层）— 仅部分落地**：当前只有显式 `dependsOn` 的拓扑串行与 `plan` 展示；任务级缓存、`--affected`、并发调度、重试、`cache gc` 属于 **Phase 1 规划（未实现）**。
- **核心取舍**：跨仓/跨工程、跨语言、跨生命周期的部分自建；单个语言内部的编译、打包、依赖解析、文件级增量，优先委托给 Vite、Maven、pnpm 等原生工具。
- **首个切片与扩展**：最初以单仓三工程（两个 Vite 前端 + 一个 Maven 后端）验证「一条命令开发、一条命令发布、一条命令体检」；0.3.0 扩展为「微前端 + 多语言（blog-platform）」双验收对象，并补齐后台常驻、snapshot 发布、nginx 生成。
- **当前状态**：`0.3.0-beta.1`（未发布 npm；发布准备与 GitHub tarball 已完成，D-043）；R0、P0-3、P0-4、P0-5、P0-6、微前端试点、doctor 修复、P0-7 文档收尾与发布准备均已完成；其余为 Phase 1/deploy 路线图。

---

## 1. 定位与边界

### 1.1 问题域

目标用户通常有两种组织方式：

- **多仓**：前端、后端、SDK、移动端、部署脚本各自独立 git 仓，独立权限、独立发布节奏；
- **单仓多工程**：一个产品一个 git 仓，仓内按目录拆多个工程，例如 `blog-platform` 一仓三工程（`web`、`admin`、`server`），或一个微前端工作区一仓内含基座、若干微应用、Spring Boot 后端与 SDK 模块。

两种形态当前都靠手工维护：

- 手工 clone / 切换分支 / 记安装命令；
- 多个终端分别启动，端口靠人记，冲突靠人改；
- 发布靠手工 build + 拷贝 + 改 nginx；
- 说不清「当前本机跑的是哪个版本、上次发了什么、缓存为什么没命中」。

本工具把这些收敛为**一个工作区清单 + 一套状态目录 + 一组生命周期命令**；单仓与多仓使用同一套模型和命令。

**目标范围（含后续阶段）：**

- 多仓的获取、同步与状态汇总；单仓的仓库状态与分支检查（⏳ 仓库获取/同步未实现，当前只检查目录存在性并读取 git 状态）；
- 跨仓或同仓多工程的依赖图与任务编排（✅ 显式 `dependsOn` 拓扑；⏳ 自动发现/推断、并行调度、缓存）；
- 开发态多进程启动、端口/实例登记、日志聚合（✅ 原生预分配模型）；
- 构建与增量缓存（任务级，不替代语言内部的文件级增量）（⏳ 缓存未实现，当前每次全量构建）；
- 发布归档、版本判定、清单与回滚（✅ 双策略归档与清单；⏳ 回滚命令、`release gc` 未实现）；
- 部署描述生成与部署状态记录（◐ 仅 `orkit nginx` 生成配置；⏳ 部署执行器与状态记录未实现）；
- 环境 profile 的分层解析（⏳ 未实现，`--profile` 仅透传）；
- 体检与安全自愈（✅ 只读检查 + L1 清理；⏳ L2/L3）。

**明确不做：**

- 不替代 CI/CD 平台、容器编排、代码托管、包仓库；
- 不实现通用远程执行框架；
- 不重新实现 Maven/npm 的依赖解析与编译；
- 不做 IDE、不做代码托管平台插件；
- 这个工具是给个人或团队自己用的：不做对外托管服务，也不做多团队隔离、账号体系、计费与配额；
- v1 不做图形化控制台；不做 k8s、Windows 暂不支持。

### 1.2 两种一等形态：多仓工作区与单仓多工程

**统一模型：** `Workspace → Repo → Project`。工作区是编排边界，Repo 是版本控制边界，Project 是构建/运行/发布边界。单仓多工程只是 `repos` 只有一个成员（默认 `self: { path: '.' }`）；多仓工作区是 `repos` 有多个成员。核心模型、命令、状态结构一致，差异集中在「清单放哪、图怎么来、发布记录多少」。

| 维度 | 多仓工作区 | 单仓多工程 |
| --- | --- | --- |
| **典型场景** | 前端、后端、SDK、部署脚本各自独立仓，独立权限与发布节奏 | 一个产品一个仓，`web` / `admin` / `server` 同 commit、同发布节奏（如 `blog-platform`） |
| **配置文件位置** | 工作区根 `orkit.config.ts`，不隶属任何业务仓；可单独版本化 | 仓库根 `orkit.config.ts`，随该仓入库，与工程同 commit |
| **仓库获取** | ⏳ 目标：clone / fetch / checkout 多个 repo 并记录 `url/ref/commit`；**当前未实现**：只校验目录存在（`managed: true` 跳过存在性检查），不执行任何 git 获取 | 无获取阶段；只校验仓库根存在 |
| **工程标识** | 全限定 `repoId/projectId`；多仓建议键也写全限定（短 id 重名时未加限定的键会报 `PROJECT_AMBIGUOUS`） | 同样使用 `repoId/projectId`，`repoId` 通常为 `self`；短名通常唯一 |
| **依赖图** | ✅ 跨仓边必须显式 `dependsOn` / `runtimeDependsOn`；⏳ 不由适配器推断 | ✅ 同仓边同样显式声明；⏳ Maven reactor / package workspace / turbo/nx 推断未实现 |
| **缓存 key** | ⏳ 规划：含 `repoId` + repo scope（根锁文件、工具链、仓级配置） | ⏳ 规划：同样含 `repoId` + repo scope；当前无缓存 |
| **发布归档** | ✅ `project` / `snapshot` 均支持多仓 manifest（`repos` 多条目）；显式 `--project` 选发布集；⏳ `--affected` 未实现 | ✅ 单仓多工程；`project` 策略 manifest 的 `repos` 只有一条；`snapshot` 以根 `package.json.releases` 为版本源、按模块发布 |
| **状态目录** | 工作区根 `.orkit/` | 仓库根 `.orkit/`，需加入该仓 `.gitignore` |
| **适用** | 仓之间独立演进、权限隔离、不同发布节奏 | 多应用共享提交、共享版本与发布窗口 |

**关键结论：**

- 不把单仓当成「简化模式」：单仓同样需要依赖图、发布清单与端口/实例登记（缓存为 Phase 1 目标）。
- 不把多仓做成另一套架构：多仓只是 repo 维度多几个成员，跨仓依赖必须显式声明。
- 单仓清单放在仓库根是标准做法；放到仓库外只作为本地临时用法，不入库、不作为团队约定。
- 单仓与多仓可以在同一个工作区里混合：清单里既有 `repos` 为 `self` 的仓，也有外部仓；`Repo → Project` 模型天然支持。多仓的 clone/sync 与 `managed` 语义属于后续阶段。
- 0.3.0 的现实边界：多仓的**配置、显式跨仓依赖、状态、发布归档、nginx 生成**已按同一模型工作；`repo clone/sync`、多仓缓存、`--affected` 仍未实现（见 §6）。

### 1.3 A/B 两层的关系

```text
┌─────────────────────────────────────────────────────┐
│ A 层：工作区编排（0.3.0 主体已交付）                  │
│  ✅ install → dev/start/stop → build → release        │
│  ✅ nginx 配置生成 · status · micro plan · doctor(L0/L1)│
│  ⏳ repo sync → deploy/rollback · init/scaffold       │
└───────────────────────┬─────────────────────────────┘
                        │ 调用
┌───────────────────────▼─────────────────────────────┐
│ B 层：任务图与缓存（0.3.0 仅显式依赖拓扑）            │
│  ✅ project 模型 → 显式 dependsOn/runtimeDependsOn    │
│  ✅ plan 展示 · build 拓扑串行 · install 戳           │
│  ⏳ 任务级缓存 · 并发调度 · affected · GC · 重试       │
└───────────────────────┬─────────────────────────────┘
                        │ 委托
┌───────────────────────▼─────────────────────────────┐
│ 语言/工具生态：Vite、Maven、pnpm、npm/yarn、tsc…      │
└─────────────────────────────────────────────────────┘
```

- A 层负责「什么时候、对哪些仓、按什么顺序、产出什么交付物」。
- B 层负责「哪些任务可以跳过、为什么可以跳过、如何复现」——**这一层目前只有图与顺序，跳过/缓存尚未实现**；因此 `plan` 的 `CACHE` 列恒为 `unknown`，`build` 每次全量执行。
- 长期看 B 层可单独使用（如只跑 `plan` / `build`），不依赖发布与部署能力；现有实现中 `plan` / `build` 也确实不依赖 release 配置。

### 1.4 与 turbo / lerna / nx / moon 的分工

> ⏳ **规划/未实现（截至 0.3.0-beta.1）**：下表是长期分工与「自建 vs 委托」原则。0.3.0 **没有接入**任何外部任务引擎或图适配器（无 turbo/nx/moon 读取、无仓内任务委托）；同仓/跨仓依赖都来自显式声明，所有构建由 orkit 按内置适配器命令串行调用原生工具完成。

| 工具 | 它擅长什么 | 本工具如何对待（目标） | 不委托的原因 |
| --- | --- | --- | --- |
| **turbo** | 单仓 JS/TS 任务图、任务缓存、远程缓存 | 作为 JS 子工程的**仓内任务引擎适配器**，读取其任务结果或直接调用（⏳ 未实现） | 不解决跨 git 仓、非 JS 工程、端口/进程、发布归档、部署 |
| **nx** | 单仓工程图、插件/Executor、受影响分析 | 作为 JS/TS 仓的图与任务来源之一，适配其 project graph（⏳ 未实现） | 绑定其插件模型与 daemon 生命周期；不适合作为跨仓编排内核 |
| **lerna** | npm 包版本与发布 | 仅作为 JS 包**版本/发布策略**的可选参考或适配（⏳ 未实现） | 不是生命周期工具，不覆盖构建、部署、运行期 |
| **moon** | 多语言单仓任务图、工具链管理、缓存 | B 层最接近的竞品；可作为**可选后端**评估（⏳ 未实现） | 仍是「单工作区根」模型；不覆盖多独立仓、发布归档、部署与运行期状态 |

**单仓与多仓的委托差异（目标）：**

- 单仓多工程：将来可把**同仓**的工程图与任务缓存委托给 turbo/nx/moon，本工具只补生命周期与跨语言统一入口；Maven 多模块继续用 reactor。
- 多仓工作区：跨仓依赖图、跨仓缓存 key、跨仓发布清单没有现成工具负责，是本工具的主要自建增量。

**判断原则（自建 vs 委托）：**

1. **跨仓边界与工作区状态**：没有现成工具负责，自建。
2. **语言生态内部**（编译、依赖解析、打包、文件级增量）：有成熟工具，委托。
3. **生命周期强耦合**（端口、实例、发布、部署、运行期）：现成工具不覆盖，自建薄层。
4. **有稳定机器可读接口**（如 turbo/nx 的图与缓存）：优先适配，不重写（待实现）。
5. **引入重依赖会绑架用户技术栈**：自建轻实现，或做成可选适配器（待实现）。

### 1.5 参考实现的抽象映射

| 参考实现 | 已验证的具体做法 | 0.3.0 的落地 | 剥离/变化 |
| --- | --- | --- | --- |
| micro-devkit `dev.ts` | 多进程并行、独立进程组、着色聚合、日志落盘、地址表 | ✅ `commands/dev.ts`：进程组、`[repo/project]` 前缀聚合、日志落盘、地址表、组信号 | **不再做微前端角色注册/两阶段轮询**；改为启动前端口预分配 + 注入 `PORT`/`ORKIT_SERVICES`（R0） |
| micro-devkit `port.ts` | 注册表 + 物理探测、进程锁、合并写、顺延 | ◐ 仅借鉴「物理探测 + 顺延」：`dev-runtime.ts` 一次性预分配 `fixed`/`preferred`（两轮）/`range`，启动期冲突检测 + 有界重试 | **不沿用外部注册表与自领协议**；`.orkit/state/ports.json` 是唯一端口租约；无 `fromRegistry` / `registerDevApp` |
| micro-devkit `release.ts` / `artifacts.ts` / `versions.ts` | 版本状态驱动发布集、flat/versioned、current 软链、release-info | ✅ `project` 策略（orkit 自有版本源与 manifest v1）+ `snapshot` 策略（根 `package.json.releases`、`release-info.json` 兼容字段、`current`、清空重建） | 根 `package.json.releases` 仅用于 `snapshot`；`project` 策略使用 `release.version` / `versions.json` / 工程 `package.json.version` |
| micro-devkit `doctor.ts` | 四态健康判定、默认只读、`--fix` 自愈 | ◐ `commands/doctor.ts`：配置/版本/build/目录/gitignore/端口租约/实例/锁/tmp/归档；`--fix`=L1 清理 | **不合并外部注册表四态**；L2/L3 未实现；pid 存活替代四态判定 |
| micro-devkit `nginx.ts` | 由登记表生成同源部署配置 | ✅ `deploy/nginx.ts` + `commands/nginx.ts`：配置驱动渲染，API 去前缀、直连透传、WebSocket、静态长缓存 | 去掉 qiankun 硬编码；由 `nginx` 配置 + `runtime.role`/`entryPrefix`/`webDir` + `release.layout` 驱动；正文对照一致（§4.9） |
| micro-devkit `scaffold.ts` | 模板生成 + 相对路径计算 + 登记行提示 | ❌ 未实现（`init`/脚手架后置） | — |
| 旧 `dev.config.ts` 工作区 | 一份配置声明主应用、微应用、发布、nginx | ❌ **不再作为输入**：legacy `dev.config.ts` 读取已删除；试点工作区改为原生 `orkit.config.ts`（`dev.config.ts` 已从试点分支删除） | `master`/`microApps`/固定派生顺序改为 `projects` + `runtime.role`/`entryPrefix`/`entryPath`/`webDir` + `release.module`/`artifacts` |

> **D-019 修订（0.3.0）**：orkit 与 micro-devkit 是不同项目；orkit 借鉴 micro-devkit 在 dev 编排、发布归档、nginx 生成、doctor 上的实践，但**不共享代码、不兼容旧接口**。0.3.0 删除 `src/micro/*`、`./micro` 导出、legacy `dev.config.ts` 与 `.dev/port-registry.json` 读取；micro-devkit 源码保留不动。抽象后的 `repo / project / task / artifact / runtime` 通用模型同时服务单仓与多仓，不再保留「注册表自领端口」「微前端专用入口」等旧契约。

## 2. 全流程产物说明

### 2.1 工作区目录布局（0.3.0 实际）

清单与状态目录永远在**同一个工作区根**：单仓时工作区根就是仓库根，多仓时工作区根是各仓的上级/公共目录。下面的目录树以单仓为例；多仓只把 `repos` 换成多个仓库路径并共用同一个 `.orkit/`、`release*/`、`deploy/`。

```text
<workspace>/                              # 单仓：仓库根 = 工作区根
├── orkit.config.ts                      # 工作区清单（入库；.mjs/.js/.json 也可，.ts 为规范形态）
├── versions.json                         # project 策略版本源之一（入库，可选）；snapshot 策略不读它
├── package.json                          # 根包：snapshot 策略的 releases 版本源（入库；仅 snapshot 需要）
├── .gitignore                            # 忽略 .orkit/、release/、release-dev/ 等（入库；doctor 会检查）
├── deploy/
│   └── nginx.conf                        # orkit nginx 生成的 nginx 配置（默认路径；可入库评审，不自动同步）
├── .orkit/                              # 本机状态根（不入库；dev/start/stop 与 project release 调 ensureStateLayout 建骨架）
│   ├── state/
│   │   ├── tasks/<repo>__<project>__<task>.json   # 最近一次任务记录（经 runTask：install/build/tasks.stop 等）
│   │   ├── install/<repo>__<project>.json         # 安装戳（命令 + 锁文件 sha256 + Node 版本）
│   │   ├── ports.json                             # 端口租约（dev / start 共用，唯一端口事实源）
│   │   ├── instances.json                         # 运行实例（source: dev | start；external 仅类型预留）
│   │   └── release-state-<mode>.json              # 各模式上次成功发布版本（非 dev；project/snapshot 共用）
│   ├── logs/
│   │   ├── dev/<repo>__<project>.log              # 前台 dev 会话日志
│   │   ├── start/<repo>__<project>.log            # 后台 start 日志
│   │   └── <task>/<repo>__<project>__<task>.log   # 通用任务日志（build/install/stop…）
│   ├── locks/
│   │   ├── dev.lock                               # dev 会话锁（同工作区同时只允许一个 dev）
│   │   ├── instances.lock                         # start / stop / restart 互斥锁
│   │   └── release.lock                           # 发布互斥锁（project / snapshot 共用）
│   ├── tmp/release-<releaseId>/                   # project 策略发布暂存（结束清理；失败残留由 doctor 报）
│   ├── cache/tasks/                               # 目录骨架（空；Phase 1 缓存预留，当前无写入方）
│   ├── generated/env/                             # 目录骨架（空；profile 解析输出预留，未实现）
│   └── run/                                       # 目录骨架（空；pid 文件预留，未实现）
├── apps/web/ · apps/admin/ · server/ …           # 工程目录（由 projects.<id>.root 声明）
├── release/                                       # 归档根（不入库）；project 策略的 prod / snapshot 的共享 outDir
│   ├── manifest.json                              #   最近一次发布清单；snapshot 另有 release-info.json
│   ├── release-info.json                          #   仅 snapshot（micro-devkit 兼容字段）
│   ├── history/<releaseId>.json                   #   仅非 dev 发布
│   ├── <project>/<version>/... + current          #   project 策略 versioned（另有 SHA256SUMS）
│   ├── <to>/<version>/... + current               #   snapshot 策略（如 web/<app>/<version>、jar/<version>）
│   └── packages/<releaseId>/...                   #   仅打包（--pack-only，flat；snapshot 清空时保留，默认 release.packOutDir）
├── release-dev/                                   # project 策略的 dev 归档（不入库）；snapshot 不产生此目录
└── release-<mode>/                                # project 策略自定义模式归档（或 release.modeDirs 指定）
```

**多仓工作区（0.3.0 实际）：**

```text
my-workspace/
├── orkit.config.ts                  # repos: { web: { path: '../web-app' }, api: { path: '../api-service' } }
├── versions.json                     # 可选；多仓必须全部使用全限定键（如 "web/web": "0.1.0"），不能与短键混用
├── package.json                      # snapshot 策略的根 releases（多仓同样放工作区根）
├── .gitignore
├── .orkit/                          # 与单仓相同的状态根（整个工作区共用）
├── deploy/nginx.conf                 # 可选；orkit nginx 默认输出
├── release/ · release-dev/ · release-<mode>/
└── ../web-app/ · ../api-service/     # 已有仓库目录（相对工作区根配置 path；也可放在工作区内如 repos/ 下，布局自定）
```

> **0.3.0 的仓库布局边界**：`repos.<id>.path` 必须指向已存在的目录（除非 `managed: true`，此时只跳过存在性检查）；**没有 clone/fetch/sync**，`repos/` 受管布局与 `managed` 的完整语义属于 Phase 2。`repoId` 不参与 `.orkit` 路径（整个工作区一份状态），但参与全限定工程 id、任务记录、租约、实例、manifest 的 `versions`/`projects[].id` 与 `repos` 键。`project` 策略归档目录使用工程短 id（`<project.id>`），多仓短 id 重名时发布会报 `ARCHIVE_KEY_DUPLICATE`；`snapshot` 策略使用 `release.artifacts[].to` 作为归档目录，不依赖短 id。

### 2.2 各阶段产物（0.3.0 实际）

| 阶段 | 主要动作 | 产物（文件/目录） | 位置 | 是否入库 | 说明 |
| --- | --- | --- | --- | --- | --- |
| **配置加载** | 查找并加载清单、校验、解析版本 | `orkit.config.ts` | 工作区根（单仓 = 仓库根） | 入库 | 唯一入口配置；从 cwd/`-C` 向上查找；同目录多份报错；字段校验失败退出 2 |
| | | `versions.json` | 工作区根 | 入库 | 可选；`project` 策略版本源之一（`release.version` > `versions.json` > 工程 `package.json.version`）；短键/全限定键不可混用 |
| | | 根 `package.json` 的 `releases` | 工作区根 | 入库 | `snapshot` 策略的版本源（模块键 → semver）；`project` 策略不读 |
| | | `.gitignore` | 工作区根 | 入库 | 需忽略 `.orkit/`、`release.outDir`、`release.devOutDir`（如 `release/`、`release-dev/`）；`doctor` 对 git 工作区给出 WARN |
| **依赖安装** | 调原生包管理器，记录安装戳 | `state/install/<repo>__<project>.json` | `.orkit/state/install/` | 不入库 | `InstallState`：安装戳、命令、各锁文件 sha256、工具链（node）、`updatedAt`、结果；仅当工程有 install 命令（适配器默认或 `tasks.install`）时写；安装戳未变且上次成功 → `skipped` |
| | | `logs/install/<repo>__<project>__install.log` | `.orkit/logs/install/` | 不入库 | 经 `runTask` 的通用任务日志 |
| | | `node_modules/`、`target/`、`~/.m2` | 工程内 / 工具全局 | 不入库 | 原生依赖目录 |
| **构建** | 按 `dependsOn` 拓扑串行构建（无缓存） | `dist/`、`target/*.jar` 等 | 各工程内 | 不入库 | 原生构建输出；由工程 `outputs` 声明（默认由 kind 提供） |
| | | `state/tasks/<repo>__<project>__build.json` | `.orkit/state/tasks/` | 不入库 | `TaskRecord`：`nodeId`、`task`、`command`、`status`（succeeded/failed）、`exitCode`、`startedAt`、`durationMs`、`logFile`；节点键由 `repoId/projectId:task` 把 `/` 与 `:` 替换为 `__` |
| | | `logs/build/<repo>__<project>__build.log` | `.orkit/logs/build/` | 不入库 | 每次执行覆盖写 |
| **开发启动（`dev`）** | 预分配端口、注入 env、健康门禁、聚合日志 | `state/ports.json` | `.orkit/state/` | 不入库 | `PortsState`：`schemaVersion:1`、`updatedAt`、`ports[qualifiedId] = { port, pid, health, updatedAt }`；`health` 运行时只写 `starting`/`running`，退出/停止后删除条目（`conflict`/`stale` 仅类型预留） |
| | | `state/instances.json` | `.orkit/state/` | 不入库 | `InstancesState`：`instances[qualifiedId] = InstanceRecord`；`dev` 写 `source:'dev'`、`mode:'dev'`、`logFile`、`pgid`、`psLstart`、`psCommand`、`health` |
| | | `logs/dev/<repo>__<project>.log` | `.orkit/logs/dev/` | 不入库 | 每次启动截断写（`flags:'w'`）；同时带 `[repo/project]` 前缀输出到 stderr/终端并写 JSON 地址表（`--json`） |
| | | `locks/dev.lock` | `.orkit/locks/` | 不入库 | 内容 `{pid, createdAt}`；`wx` 创建；持锁进程已退出时自动接管；同一工作区第二个 `dev` 报 `LOCKED` |
| **后台常驻（`start`）** | detached 启动、健康后返回、写实例/租约 | `state/instances.json`、`state/ports.json` | `.orkit/state/` | 不入库 | `source:'start'`、`mode:'dev'`、`health: starting → running`，含 `logFile`/`pgid`/`psLstart`/`psCommand`；失败时清理记录 |
| | | `logs/start/<repo>__<project>.log` | `.orkit/logs/start/` | 不入库 | 后台进程 stdout/stderr 全部重定向到该文件（截断写），不输出到终端 |
| | | `locks/instances.lock` | `.orkit/locks/` | 不入库 | `start` / `stop` / `restart` 串行互斥 |
| | | `state/tasks/...build.json`、`logs/build/...` | `.orkit/` | 不入库 | 仅当工程**显式声明** `tasks.start`、存在 build 命令且未 `--skip-build`：启动前按 `mode=dev` 先构建一次，走 `runTask`（覆盖 `cwd`/`env`/`timeoutMs` 生效） |
| **发布归档 · `project`** | 逐工程构建、暂存、校验和、原子归档、写清单 | `<releaseRoot>/manifest.json` | `releaseRoot` | 不入库 | 最近一次发布事实（manifest v1，`strategy:'project'`）；`releaseRoot`：dev→`devOutDir`（默认 `release-dev`），prod→`outDir`（默认 `release`），自定义→`modeDirs[mode]` 或 `<outDir>-<mode>` |
| | | `<releaseRoot>/history/<releaseId>.json` | 同 | 不入库 | 仅非 dev；同 manifest 内容 |
| | | `<releaseRoot>/<project>/<version>/...` + `SHA256SUMS` | 同 | 不入库 | `versioned`（默认）；`flat` 直接落 `<releaseRoot>/<project>/...`（无版本目录/current；非 dev 归档前会删除该工程旧目录） |
| | | `<releaseRoot>/<project>/current -> <version>` | 同 | 不入库 | 仅 `versioned`；符号链接 |
| | | `state/release-state-<mode>.json` | `.orkit/state/` | 不入库 | 仅非 dev：`versions` 合并（全限定 id → 版本）、`releaseId`、`updatedAt`；读取时 prod 兼容旧 `release-state.json` |
| | | `locks/release.lock`、`tmp/release-<releaseId>/` | `.orkit/` | 不入库 | 发布互斥；暂存按 `repoId__projectId` 分目录，结束 `finally` 清理（异常残留由 `doctor` 报告/清理） |
| **发布归档 · `snapshot`** | 按版本 diff 选模块、清空 `outDir`、构建并拷贝产物 | `<outDir>/release-info.json` | `outDir`（固定 `release.outDir`，默认 `release/`） | 不入库 | `{schemaVersion:1, releasedAt, mode, versioned, modules}`；`modules` 仅含本次发布集模块键 → 根 `releases` 版本（dev 也记根版本） |
| | | `<outDir>/manifest.json` | 同 | 不入库 | `strategy:'snapshot'`、`status`、`versions`（仅成功，全限定 id→版本）、`repos`、`projects[].artifacts[].path`（相对 outDir）、`failures`、`toolchain` |
| | | `<outDir>/<to>/<version>/...` 或 `<to目录>/<version>/<文件名>` | 同 | 不入库 | `versioned`；`dev` 模式版本目录恒为 `dev`；`to` 含扩展名视为文件型；`flat` 直接落 `<to>`（无版本/current） |
| | | `<outDir>/<to>/current -> <version>`（文件型在 `<to目录>/current`） | 同 | 不入库 | 仅 `versioned`；每次发布先清空整个 `outDir` 重建，**不保留未声明文件、不备份** |
| | | `<outDir>/history/<releaseId>.json` | 同 | 不入库 | 仅非 dev |
| | | `state/release-state-<mode>.json` | `.orkit/state/` | 不入库 | 仅非 dev；`versions` 合并、`releaseId`；dev 不写 |
| | | `locks/release.lock` | `.orkit/locks/` | 不入库 | 与 `project` 策略共用；snapshot 不使用 `tmp/release-*` 暂存，也不写 `SHA256SUMS` |
| **nginx 配置生成** | 按配置渲染同源 `server` 配置 | `deploy/nginx.conf` | 工作区根 `deploy/`（`--out` 可改相对/绝对） | 可入库评审 | 仅 `orkit nginx` 生成物；手工改写会被下次生成覆盖；不自动同步到服务器、不 `nginx -t`/reload、不改 `.orkit` 状态；非 `.orkit` 状态、不在归档内 |
| **状态观测（`status`）** | 读取配置/任务/租约/实例/manifest | 不产生文件 | — | — | 数据来源：`resolveVersion`（配置）、`state/tasks/<...>:build.json`、`instances.json`、`ports.json`（仅有租约无实例时 `source:'lease'`）、目标 mode 的 `manifest.json` 与 `current`；`DEPLOY` 列恒 `-` |
| **体检（`doctor`）** | 只读检查；`--fix`/`--fix=L1` 清理 | 不新增产物 | — | — | `--fix=L1` 仅原地改写/删除：陈旧端口租约、失效实例记录、陈旧 `locks/*.lock`、`.orkit/tmp/*`；其他检查只报告 |
| **运行期状态（预留）** | 统一视图/健康落盘/部署漂移 | `state/health.json`、`state/deploy-state.json`、`logs/runtime/`、`run/` | — | — | ⏳ **未实现**，0.3.0 不产生这些产物（`run/` 仅空目录骨架；健康态在 `dev`/`start` 进程内即时计算并写入 `ports.json`/`instances.json`） |

**设计目标但 0.3.0 不会产生的产物（⏳ 规划/未实现）：**

- 状态/缓存：`state/repos.json`、`state/health.json`、`state/deploy-state.json`、`state/cache-stats.json`、`cache/tasks/<key>/{meta.json,outputs/,task.log}`、`cache/deps/`、`state/install` 之外的安装缓存；
- 生成物：`generated/env/<project>.<profile>.env`、`generated/proxy/*.conf`、`generated/deploy/<target>/...`、`run/<instance>.pid`；
- 日志：`logs/repo/`、`logs/deploy/`、`logs/runtime/`；
- 锁：`locks/workspace.lock`、`locks/ports.lock`、`locks/install.lock`、`locks/deploy.<target>.lock`——0.3.0 实际只有 `dev.lock`、`instances.lock`、`release.lock`；
- 部署：`deploy/systemd/*.service`、`deploy/docker-compose.yml`、远端 `manifest.json`/版本标记（只有 `deploy/nginx.conf` 由 `orkit nginx` 生成）；
- `release/<project>/<version>` 形式的 snapshot 归档（snapshot 用 `release.artifacts[].to` 自行指定目录，如 `web/...`、`jar/`、`sdk/`）。

### 2.3 产物分类与生命周期

| 类别 | 例子 | 是否入库 | 可删除性 | 重建方式 |
| --- | --- | --- | --- | --- |
| **声明/配置** | `orkit.config.ts`、`versions.json`、根 `package.json.releases`、`deploy/nginx.conf`（生成物，可评审后入库） | 入库 | 不可随意删 | 人工维护；nginx 配置由 `orkit nginx` 重新生成 |
| **本机状态** | `state/tasks/`、`state/install/`、`ports.json`、`instances.json`、`release-state-<mode>.json` | 不入库 | 可删，但会丢历史/安装戳/发布基线 | 重新运行任务/安装/发布；陈旧项由 `doctor --fix=L1` 清理 |
| **缓存** | `cache/tasks/`（仅空目录骨架） | 不入库 | 可删 | ⏳ 缓存未实现，当前无内容 |
| **日志** | `.orkit/logs/**`（dev/start/<task>） | 不入库 | 可按保留策略清理 | 每次启动/任务覆盖写，不可重建旧日志，仅审计 |
| **归档** | `release*/`（project/snapshot） | 不入库 | 按保留策略（`release gc`/`keep` ⏳ 未实现） | 重新发布；snapshot 每次清空 `outDir` 重建 |
| **外部工具产物** | `node_modules/`、`target/`、`~/.m2` | 不入库 | 可删 | 原生工具重装/重建 |

### 2.4 状态目录的不变量（0.3.0 实际遵守情况）

1. **单一写入口（基本遵守）**：本机状态经 `state.ts`（`writeStateJson`/`writeTaskRecord`/`writePorts`/`writeInstances`/`writeReleaseState`）写入；适配器/命令不直接拼状态 JSON。发布归档元数据（`manifest.json`、`release-info.json`、`history/`）由 `release.ts`/`snapshot-release.ts` 经 `atomicWriteJson` 原子写，属于归档产物而非 `.orkit/state`。
2. **原子写（已实现）**：状态 JSON 先写临时文件再 `rename`（`atomicWriteJson`，临时名带 pid）；`manifest.json` 同样临时文件 + `rename`。
3. **进程锁（按资源分锁，非全局合并写）**：`dev.lock` 保证同工作区单 `dev` 会话；`instances.lock` 串行化 `start`/`stop`/`restart`；`release.lock` 串行化发布（project 与 snapshot 共用）。`ports.json`/`instances.json` 采用「读 → 改 → 整文件原子写」，不做锁内重读合并：`dev` 不取 `instances.lock`，`start`/`stop` 不取 `dev.lock`；互不抢占依赖实例记录检查（`start` 识别 `source=dev` 并报 `already-running`、`stop` 跳过 `source=dev`）。**已知限制**：先 `start` 再 `dev` 的反向并发未加锁保护（`dev` 不检查已有后台实例），也未单独做 e2e，见 `requirements-baseline.md` P0-3「未做/限制」。`install`/`build` 不使用文件锁（同仓 install 在单进程内串行、build 全程串行）。
4. **schema 版本（已带版本，迁移未做）**：`TaskRecord`、`PortLease`/`InstancesState`、`InstallState`、`ReleaseState`、`ReleaseManifest`、`release-info.json` 均带或属于 `schemaVersion: 1`；`versions.json` 可带 `schemaVersion: 1`。尚无自动迁移命令；旧 manifest 缺 v1 字段时 `doctor` 只发 WARN 并跳过归档校验，旧 prod `release-state.json` 可被兼容读取。
5. **不落密钥（原则，密钥功能未实现）**：状态、日志、归档、清单不写密钥值；当前 `env.secrets` 只做格式校验（`secret://provider/key`），不解析、不注入，因此也谈不上脱敏。
6. **可重建优先**：`ports.json`、`instances.json`、`state/tasks/`、安装戳都可由重新运行重建；`release-state-<mode>.json` 可删但会让 snapshot 下次视为「从未发布」而全量发布，或让 project 的 diff 失去基线。
7. **单仓同仓忽略**：单仓形态下 `.orkit/`、`release.outDir`、`release.devOutDir` 应写入该仓库 `.gitignore`（`doctor` 在检测到工作区根有 `.git` 时检查并告警）；`release.modeDirs` 的自定义归档目录不在 `doctor` 必查项内，需自行忽略。

---

## 3. 能做到的功能清单（0.3.0-beta.1）

> 状态：✅ 已实现可用；◐ 部分实现；❌ 未实现（⏳ 为 Phase 1+ 规划）。A = 编排层；B = 任务图/缓存层；A/B = 两层协作。

| 模块 | 能力 | 层 | 状态 | 现状 / 复用与委托 |
| --- | --- | --- | --- | --- |
| 工作区清单 | 声明仓库、工程、运行、发布、nginx、环境与部署字段；加载期一次性校验 | A | ✅ | `config.ts`：严格未知字段 `UNKNOWN_FIELD`、退出 2；`profiles`/`deploy`/`policy` 可写但未生效；旧字段 `dir/type/version/build/release:boolean` 可读并告警 |
| 工作区形态 | 多仓 / 单仓多工程统一 `Repo → Project` 模型 | A | ✅ | 单仓省略 `repos` 即 `self: '.'`；多仓配置/图/发布可用；仓库获取未实现 |
| 仓库生命周期 | clone / fetch / checkout；状态汇总与分支漂移 | A | ❌ | `repo sync`/`init` 未实现；只检查仓库目录存在（`managed: true` 跳过），不执行 git 获取；发布时读取当前分支/commit/dirty |
| 工程模型 | 描述 kind、依赖、输入输出、任务、运行、环境、发布 | A/B | ✅ | 内置 4 种 kind；各字段生效范围见 §4.2；`toolchain`/`policy`/`deploy`/`tags` 仅存储 |
| 工程发现 | 从清单显式声明；自动发现（workspace/pom） | B | ❌ | 只支持显式声明；无自动发现/推断 |
| 依赖图 | 构建图、运行图、产物图的构建与校验 | B | ◐ | ✅ 构建图=显式 `dependsOn`（`GRAPH_CYCLE`）；✅ 运行图=显式 `runtimeDependsOn`（环上节点须 `runtime.cyclePolicy`，否则 `RUNTIME_CYCLE`）；❌ 产物图、适配器推断、turbo/nx 图适配 |
| 任务编排 | 任务模板、拓扑调度、并发控制、失败传播、取消 | B | ◐ | ✅ 拓扑分层；`build` 实际全程串行；失败工程的下游跳过、无关分支继续；`--fail-fast`（release）；❌ 同层并行、并发上限、重试、`--continue` 额外语义、任务级取消；安装同仓串行/跨仓并行 |
| 增量与缓存 | 任务级 key、本地缓存、命中恢复、GC | B | ❌ | ⏳ Phase 1：`plan` 的 CACHE 恒 `unknown`；`build` 每次全量；`--no-cache`/`--concurrency` 仅告警；`--affected`/`--since` 未实现（`plan` 对二者、`release` 对 `--affected` 报 `UsageError`；`release --since` 仅被解析、不生效）；`cache gc` 未实现 |
| 依赖安装 | 按工程/仓调度安装，记录安装戳 | A | ✅ | `install`：同仓串行、跨仓并行；安装戳=命令+锁文件 sha256+Node 版本，未变 `skipped`；`--force`；无 install 命令（如 `maven-module`）显示 `skipped（适配器无 install 任务）` |
| 开发编排 | 多进程启动、聚合日志、日志落盘、地址表、整组停止 | A | ✅ | `dev` 原生模型（§4.7）：预分配端口、注入环境、按 `runtimeDependsOn` 分层并行启动、健康门禁、Ctrl+C 组信号退出 130、`--keep-going`/`--no-health`/`--open` |
| 端口/实例 | 固定/首选/区间分配、物理探测、租约、健康态、状态表 | A | ✅ | `fixed`/`preferred`（两轮 ≤+100）/`range`；启动期冲突检测 + 有界重试（默认 3，`--port-retries 0-20`）；`ports.json`/`instances.json`；`status`/`micro plan` 读取；`external` 来源仅类型预留、无写入方 |
| 后台生命周期 | 后台常驻、幂等、停止、重启、防误杀 | A | ✅ | `start`/`stop`/`restart`（P0-3）：detached、日志 `logs/start/`、健康门禁、`instances.lock`、身份校验、`tasks.stop`、SIGTERM→6s→SIGKILL、只停 `source: start`、不抢占 `dev`（§4.7） |
| 微前端原生模型 | `role`/`entryPrefix`/`entryPath`/`entryProject`/`webDir`、helper、`micro plan` | A | ✅ | R0：`orkit/dev`（只读 env）；`micro plan` 仅原生；`./micro` 与旧注册表已删除；qiankun 运行时/`base`/应用名仍由应用自身配置 |
| 环境 profile | 多层合并、插值、必填校验、来源解释、`--set` | A | ❌（仅 env 基础合并） | `--profile` 仅透传为 `ORKIT_PROFILE`；实际合并 `process.env` → 工程 `env.defaults` → 任务 `env` → 调用方注入；`env.required` 缺失报 `ENV_MISSING`；profile 分层、`${VAR}` 插值、`--set`、`config explain` 未实现 |
| 构建/打包 | 按图构建、收集产物、产出交付物 | A/B | ✅ | `build` 按 `dependsOn` 串行调用原生命令；归档时按 `outputs`（project）或 `release.artifacts`（snapshot）收集；`tasks.package`/`archive` 无命令入口 |
| 版本与发布集 | 版本事实源、diff 发布集、受影响发布、显式发布 | A/B | ◐ | ✅ `project`：`release.version` > `versions.json` > Node 工程 `package.json.version`，`enabled`/`--project` 选集，`--bump`；✅ `snapshot`：根 `releases` 版本 diff、`--force`/`--project`/dev 全量、`--bump`（改写根 releases）；✅ TTY 交互选版本；❌ `--affected`/`--since`、git tag 版本源、release group |
| 发布归档 | flat/versioned、manifest、校验和、原子归档、回滚 | A | ◐ | ✅ 双策略、manifest v1（显式 `strategy`）、`release-info.json`、`history/`、`SHA256SUMS`（project）、`current`、原子 rename（project）；❌ `rollback` 命令、`release gc`/`keep` 清理；回滚目前 = 手工切 `current` 软链或重新发布（不重新构建的手工操作） |
| 部署 | 生成 nginx/systemd/compose 描述；推送与切换；记录状态 | A | ◐ | ✅ `orkit nginx` 仅生成 nginx 配置（P0-5，§4.9）；❌ systemd-jar/docker-compose 生成、推送、SSH、`nginx -t`/reload、部署状态、`deploy`/`rollback` |
| 运行期状态 | 实例、健康、版本、日志定位、状态表 | A | ◐ | ✅ `status`（版本/最近构建/实例来源/发布版本）；✅ 健康检查（http/tcp/exec，`healthPolicy` 的 intervalMs/timeoutMs）；❌ `state/health.json`、统一运行视图、部署漂移、`logs` 命令、`--json` 事件流 |
| 体检与自愈 | 配置、端口、锁、归档、缓存、部署等检查；分级修复 | A/B | ◐ | ✅ 只读体检 + `--fix`/`--fix=L1`（陈旧租约/实例/锁/tmp）；❌ 仓库/工具链/缓存/部署/资源检查；L2/L3 未实现；`--fix=L2` 报 `UsageError`；`--force` 解析但未使用 |
| 脚手架 | 新工程/新仓骨架、生成登记片段、`init` | A | ❌ | `init`/`scaffold` 未实现；缺配置时提示 `orkit init` 但命令不存在，需手写 `orkit.config.ts` |
| 适配器/插件 | 语言适配、任务引擎适配、部署适配、SDK | A/B | ◐ | ✅ 内置 4 种 kind（`vite-app`/`maven-module`/`node-lib`/`script`）的默认 inputs/lockfiles/outputs/命令；❌ 可注册适配器接口与插件 SDK、外部任务引擎适配、部署适配器 |
| 可观测性 | 结构化日志、`--json`、执行耗时、缓存命中率 | A/B | ◐ | ✅ 12 个已实现命令（含 `micro plan`）均支持 `--json`（人类日志走 stderr）、`-v/-q`、`--no-color`；任务耗时/退出码/日志路径落 `state/tasks/`；❌ 缓存命中率、结构化事件流、部署事件 |
| 密钥处理 | 引用式密钥、日志脱敏、0600 env | A | ❌ | 仅校验 `env.secrets` 值的 `secret://` 前缀格式；不解析 provider、不注入、不脱敏、不生成 env 文件 |

**0.3.0 不做（历史后置清单，与 `release-0.3.0.md` §5 一致；当前优先级见 [roadmap.md](roadmap.md)）：** 任务缓存、`--affected`、`--since`、`--concurrency`、`cache gc`、任务级重试/并发组、`deploy`/`rollback` 执行器、`init`/scaffold、`logs`、`repo sync`、`config explain`、`doctor` L2/L3、env profile 分层、`secret://` 解析、插件/适配器 SDK、外部任务引擎、远程缓存、k8s、Windows、多仓 clone/sync、npm 发布（P0-0 暂缓）。

## 4. 功能设计

### 4.1 分层结构（0.3.0 实际实现）

```text
┌──────────────────────────────────────────────────────────────┐
│ CLI / 包导出层                                                │
│  cli.ts：plan · install · build · dev · start · stop · restart │
│  · status · micro plan · nginx · release · doctor             │
│  index.ts（defineWorkspace + 类型）· dev-helper.ts（./dev）    │
└──────────────────────┬───────────────────────────────────────┘
┌──────────────────────▼───────────────────────────────────────┐
│ 命令编排层 commands/*（参数 → 服务/领域 → 状态与输出）         │
│  plan install build dev start stop restart status micro-plan  │
│  nginx release doctor                                          │
└──────────────────────┬───────────────────────────────────────┘
┌──────────────────────▼───────────────────────────────────────┐
│ 领域/服务模块（可单测的纯逻辑优先）                            │
│  config · graph · tasks · adapters · version · snapshot-release│
│  dev-runtime · health · process-info · instance-ops · deploy/nginx│
│  mode · state · lock                                           │
│  ⏳ 规划：CacheKey/CacheStore/Plan、ProfileResolver、DeployService│
└──────────────────────┬───────────────────────────────────────┘
┌──────────────────────▼───────────────────────────────────────┐
│ 基础设施 / 副作用隔离                                          │
│  process（runShell）· fs-utils · hash · output · state · lock  │
└──────────────────────────────────────────────────────────────┘
```

`packages/orkit/src/**` 是唯一实现（Node 直接运行 TS；发布时由 `pnpm build:publish` 产出 `dist/`）。**分层规则（现状核对）：**

- CLI 只做参数解析、分派、退出码与 JSON 包装；命令文件做薄编排（读配置 → 分配/执行 → 写状态/归档 → 输出结果）。`commands/release.ts`、`snapshot-release.ts` 较长（两个发布策略的流程与归档逻辑），`start.ts`/`dev.ts` 含进程生命周期编排，不是纯领域函数。
- 可单测的纯逻辑/半纯逻辑已独立：`graph.ts`（分层、闭包、图哈希）、`dev-runtime.ts`（分配、冲突判定、入口地址）、`version.ts`（bump 计算/应用）、`process-info.ts`（实例身份判定）、`health.ts`、`deploy/nginx.ts`（渲染器）、`adapters.ts`。
- 适配器目前不是插件：`adapters.ts` 只是内置 4 种 kind 的默认 inputs/lockfiles/outputs/命令表；不向上暴露语言细节，也不写状态。
- 路径/命令/env 解析集中在 `config.ts`、`tasks.ts`（`resolveCommand`、`resolveTaskExecution`、`buildTaskEnv`）、`mode.ts`、`state.ts`，命令文件不各自拼解析规则。
- 单仓与多仓共用同一套 `Workspace/Repo/Project` 规范化模型与 `repoId/projectId` 全限定 id，没有单仓分支逻辑。
- 与设计目标的差异：尚无 `CacheKey`/`Plan`/`CacheStore`、`ProfileResolver`、`DeployService` 模块；`doctor` 检查逻辑直接在 `commands/doctor.ts`。

### 4.2 工程模型（Project）

**基本单位：**

- **Workspace**：编排边界，持有清单、状态目录与一个或多个 repo；工作区根 = 清单文件所在目录。
- **Repo**：版本控制边界，一个 git 仓。单仓工作区只有一个（默认 `self: { path: '.' }`）；多仓工作区有多个（`repos.<id>` 必须显式声明）。
- **Project**：可构建、可运行、可发布的最小寻址单位，位于某个 repo 内；`root` 相对仓库根，不能越出仓库且目录必须存在；一个 repo 可以有多个 project。
- **Release Unit**：0.3.0 **没有独立的 release group**：`project` 策略以单个 Project 为发布与版本单位；`snapshot` 策略以根 `package.json.releases` 的**模块**为单位（`release.module` 把工程映射到模块键，默认取工程 id）。跨工程 release group 仍未引入（O-1）。

**字段表（v1 实际，`types.ts` / `config.ts` / `adapters.ts` 核对）：**

| 分组 | 字段 | 0.3.0 行为 |
| --- | --- | --- |
| 身份 | `repo` | 所属仓库 id；单仓可省（默认唯一 repo）；多仓必须显式声明，或工程键写成全限定 `repoId/projectId`（两者同时出现须一致）。未声明/不存在报 `PROJECT_REPO` |
| | `root` | **必填**，相对仓库根的工程目录；不能越出仓库、目录必须存在（`PROJECT_ROOT`） |
| | `kind` | **必填**，`vite-app` / `maven-module` / `node-lib` / `script` 之一（`PROJECT_KIND`） |
| 图 | `dependsOn` | 构建期依赖（工程 id / 全限定 id）；解析为全限定 id（同仓优先、再全局唯一短名；缺失 `PROJECT_DEP_MISSING`、歧义 `PROJECT_AMBIGUOUS`）；决定 `plan`/`build`/`release` 顺序与失败跳过 |
| | `runtimeDependsOn` | 运行期依赖；`dev` 据此分层并在每层健康通过后启动下一层；`start` 据此做启动闭包并逐个拉起；不参与 build/release 顺序 |
| | `tags` | 字符串数组，**仅存储**；无命令或图逻辑消费（Phase 1 选择器预留） |
| 输入 | `inputs` | 源码/配置 glob；默认由 kind 提供，`script` **必须显式声明**（`PROJECT_INPUTS`）；当前仅用于 `plan` 统计匹配文件数（`INPUTS` 列），不参与缓存 |
| | `lockfiles` | 参与 **install 戳** 的锁文件；默认由 kind 提供（`script` 为空数组）；文件不存在时哈希记 `null` |
| 输出 | `outputs` | `Array<string \| { id?, path, type?: 'dir'\|'file'\|'glob', exclude? }>`；默认由 kind 提供，`script` **必须显式声明**（`PROJECT_OUTPUTS`）；`path` 相对工程根、支持 `{mode}` 占位；`id` 缺省取 path 的 basename（`{mode}` 视为 `dev`），同工程唯一（`PROJECT_OUTPUT_ID`）；跨工程路径重叠报 `PROJECT_OUTPUT_OVERLAP`；`node_modules`/`.git` 隐式排除。**project 策略归档与（未来）缓存的共同基础；snapshot 策略归档不使用 `outputs`，但加载期仍校验它** |
| 任务 | `tasks` | 任务覆盖，键必须是内置任务名：`install`、`build`、`test`、`lint`、`package`、`archive`、`start`、`stop`、`healthcheck`、`dev`（**没有 `deploy` 任务名**）。三种形态：① 字符串；② 按模式命令表（不含 `command` 的对象，值必须是字符串，解析为 `spec[mode] ?? spec.default`）；③ `TaskOverrideObject`：`command` 必填（字符串或按模式对象），可选 `cwd`（相对工程根解析，也可绝对路径）、`env`（`string \| number \| boolean \| null`，`null` 删除）、`timeoutMs`（正数毫秒）。**有效字段**：`command`、`cwd`、`env`、`timeoutMs`（在 `runTask` 路径生效，见 §4.4）；`inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` **仅解析/存储、不生效**；未知任务名/非法值报 `PROJECT_TASKS`（退出 2）。无 `tasks` 时用适配器默认命令 |
| 工具链 | `toolchain` | 可声明，未进入规范化模型、不生效；仅顶层 `defaults.toolchain` 参与 `manifestHash` |
| 环境 | `env` | `{ required?: string[], defaults?: EnvMap, secrets?: Record<string,string> }`；`defaults` 在任务/常驻启动时注入（`null` 删除）；`required` 缺失报 `ENV_MISSING`；`secrets` 仅校验 `secret://` 前缀，不解析（`PROJECT_ENV`） |
| 运行 | `runtime` | 端口、健康检查、健康策略、`basePath`、`cyclePolicy`、微前端角色与入口字段；见 §4.7。未声明 `runtime` 的工程不参与 `dev`/`start` |
| 发布 | `release` | `enabled`（默认 `true`；`false` 时 build/dev 仍可用，但不参与发布）；`version`（semver；`project` 策略固定版本，与 `--bump` 冲突报 `VERSION_PINNED`）；`layout`（工程级覆盖，只在 project 策略生效；同一发布集混用 flat/versioned 报错）；`module`（snapshot 模块键，默认工程 id）；`artifacts`（snapshot 必填：`from` 字符串/按模式对象、`to` 相对 `outDir`、`exclude` 字符串数组）。非法报 `PROJECT_RELEASE`；`project` 策略不使用 `module`/`artifacts` |
| 部署 | `deploy` | 可声明但未进入规范化模型、不生效（`deploy`/`rollback` 未实现） |
| 策略 | `policy` | 可声明但不生效（超时/并发分组预留） |
| 旧字段 | `dir` / `type` / `version` / `build` / `release: boolean` | 仍可读取并打印弃用告警：`dir → root`（与 `root` 不能同时出现）、`type → kind`（`vite → vite-app`、`maven → maven-module`、`node → node-lib`、`script → script`）、`version → release.version`（与 `release.version` 不能同时出现；须 semver）、`build → tasks.build`（与 `tasks.build` 不能同时出现）、`release: true/false → release.enabled`；省略 `repos` 等价单仓 `self: '.'`。**与 micro-devkit 的 `dev.config.ts` 无关，不读取该文件** |

**顶层字段（`OrkitConfig`）：** `schemaVersion`（仅支持 `1`）、`repos`（默认 `{ self: { path: '.' } }`，每项 `{ path, url?, ref?, managed? }`）、`projects`（必填非空）、`release`（`strategy?: 'project'|'snapshot'` 默认 `project`；`layout?` 默认 `versioned`；`outDir?` 默认 `release`；`devOutDir?` 默认 `release-dev`；`modeDirs?`；`keep?` 默认 5 但未执行 GC；`packOutDir?` 默认 `<outDir>/packages`（仅打包输出根，清空时保留）；`hooks?` 产物钩子 `afterPack`/`afterRelease`）、`nginx`（§4.9）、`defaults`（`concurrency?`/`env?`/`toolchain?`；仅 `toolchain` 参与 `manifestHash`，其余不生效）、`profiles`（可写、未生效）、`deploy`（可写、未生效）。`release.modeDirs` 不能为 `dev`/`prod`；自定义模式目录必须相对路径。

**工程标识规则（已实现）：**

- 内部与状态文件一律使用全限定 `repoId/projectId`：任务记录、端口租约、实例、manifest 的 `versions`/`projects[].id` 都带 repo 维度；任务记录文件名用 `<repo>__<project>__<task>.json`。
- CLI `--project` 可接受全限定或短 `projectId`；短名仅在当前工作区唯一时可用，有歧义报 `PROJECT_AMBIGUOUS` 并列出候选；`--project` 可重复或逗号分隔。
- 多仓中短 id 重名时，未加限定的工程键会在加载期报 `PROJECT_AMBIGUOUS`（相关工程键必须写全限定）；`dependsOn`/`runtimeDependsOn` 短名歧义同样报错。
- 单仓下短名通常唯一，但底层仍保留 `repoId/` 前缀；`versions.json` 的键可写短名（单仓）或全限定（多仓），**不可混用**（`VERSIONS_MIXED`）。

**单仓示例（`blog-platform` 式，v1 实际写法，节选）：**

```ts
// <repo>/orkit.config.ts（随仓库入库）
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { outDir: 'release', devOutDir: 'release-dev', layout: 'versioned' },
  // snapshot 策略示例：release: { strategy: 'snapshot', outDir: 'release', layout: 'versioned' },
  projects: {
    web: {
      repo: 'self', root: 'blog-web', kind: 'vite-app',
      outputs: ['.output/dist_{mode}'],
      tasks: { build: { dev: 'npx vite build --mode dev', prod: 'npm run build:prod' } },
      runtime: { port: { preferred: 5173 }, health: { http: '/' }, healthPolicy: { intervalMs: 500, timeoutMs: 60000 } },
      release: { enabled: true },
    },
    server: {
      repo: 'self', root: 'blog-server', kind: 'maven-module',
      outputs: ['blog-web/target/blog-web-*.jar'],
      tasks: {
        build: 'mvn -B -DskipTests package',
        // 多模块聚合工程不能用默认 spring-boot:run，用 tasks.start 覆盖为 java -jar
        start: 'java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev',
      },
      runtime: { port: { fixed: 9002 }, health: { tcp: 9002 }, healthPolicy: { intervalMs: 500, timeoutMs: 180000 } },
      release: { enabled: true },
    },
  },
}
```

配套 `versions.json`（单仓短键）：`{ "schemaVersion": 1, "projects": { "web": "0.1.0", "server": "0.1.0" } }`。

**snapshot 示例（节选）：**

```ts
// 工作区根 package.json 需有 "releases": { "portal": "1.2.0", "admin": "0.4.0", "sdk": "1.0.0" }
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { strategy: 'snapshot', outDir: 'release', layout: 'versioned' },
  nginx: { webRoot: '/srv/www/example-app', serverName: 'app.example.com', apiUpstream: 'http://127.0.0.1:8080' },
  projects: {
    admin: {
      root: 'micro-apps/admin', kind: 'script', inputs: ['micro-apps/admin/build.mjs'], outputs: ['dist'],
      tasks: { build: { prod: 'pnpm run build:admin:prod', dev: 'pnpm run build:admin' } },
      runtime: { port: { preferred: 5180 }, role: 'micro', entryPrefix: '/admin', entryPath: '/admin',
                 entryProject: 'portal', webDir: 'admin', health: { http: '/' } },
      release: { module: 'admin', artifacts: [{ from: { prod: 'micro-apps/admin/.output/dist_prod', dev: 'micro-apps/admin/.output/dist_production' }, to: 'web/admin' }] },
    },
    sdk: {
      root: '.', kind: 'script', inputs: ['sdk/**'], outputs: ['sdk/target'],
      tasks: { build: 'pnpm run build:sdk' },
      release: { module: 'sdk', artifacts: [{ from: 'sdk/target/client-sdk-*.jar', to: 'sdk', exclude: ['sources', '-original'] }] },
    },
  },
}
```

**多仓示例（`examples/multi-repo` 模板，v1 实际写法，节选）：**

```ts
export default {
  schemaVersion: 1,
  repos: {
    web: { path: '../web-app' },
    api: { path: '../api-service', managed: true, url: 'git@example.com:api.git', ref: 'main' },
  },
  projects: {
    web: { repo: 'web', root: '.', kind: 'vite-app', dependsOn: ['api/sdk'], runtime: { port: { preferred: 5175 } } },
    'api/sdk': { repo: 'api', root: 'sdk', kind: 'maven-module', outputs: [{ id: 'sdk-jar', path: 'target/client-sdk-*.jar', type: 'glob', exclude: ['*-sources.jar'] }] },
    'api/server': { repo: 'api', root: 'server', kind: 'maven-module', dependsOn: ['api/sdk'], runtime: { port: { fixed: 9005 } } },
  },
}
```

> 多仓边界（0.3.0）：`managed: true` 只跳过目录存在性检查，**不 clone/fetch**；未受管仓库目录必须真实存在；跨仓依赖必须显式写 `dependsOn`；`versions.json` 多仓须全部用全限定键（如 `"web/web"`、`"api/sdk"`，模板里的短键需自行改正，否则 `VERSIONS_MIXED`）；`project` 策略归档目录按工程短 id，重名报 `ARCHIVE_KEY_DUPLICATE`。

**设计要点：**

- 工程描述「依赖什么、产出什么、怎么验证、怎么运行」，不描述「内部怎么编译」。
- `outputs` 是 `project` 策略归档（以及未来缓存）的共同基础；没有声明输出的任务不参与产物归档。`snapshot` 策略用 `release.artifacts` 显式声明来源与落点，不读 `outputs`。
- `dependsOn` 与 `runtimeDependsOn` 分离：前者决定构建/发布顺序，后者只决定 `dev` 启动分层与门禁、`start` 的闭包拉起，二者互不替代。
- 单仓多工程与多仓共用同一模型：单仓只是 `repos` 只有一个成员，`repoId` 仍参与任务节点、状态键与 manifest。
- 依赖只认显式声明：适配器推断、Maven reactor / pnpm workspace / turbo/nx 图推断属于后续阶段，0.3.0 未实现。
- 字段的实际生效范围以本节与 §4.4 为准；`tags`、`toolchain`、`policy`、`deploy`、`profiles`、`defaults.env`、`defaults.concurrency` 目前不生效。

### 4.3 依赖图构建

**节点与边（0.3.0 实际）：**

| 图 | 节点 | 边 | 0.3.0 用途与状态 |
| --- | --- | --- | --- |
| 构建图 | `repoId/projectId:build`（`plan --tasks` 可列出其他任务名的节点，但依赖边固定指向依赖工程的 `:build`） | 显式 `dependsOn` → `<dep>:build` | ✅ `plan` 展示与分层；`build` 展平后串行执行；`release` 按其顺序构建；❌ 无缓存、无 affected、无并行调度 |
| 产物图 | — | — | ❌ 未实现；不解析 producer→consumer，只做 `outputs` 路径重叠校验（`PROJECT_OUTPUT_OVERLAP`） |
| 运行图 | `repoId/projectId` | 显式 `runtimeDependsOn` | ✅ `dev` 的 Kahn 分层 + 健康门禁；`start` 用同一字段做闭包拉起；`plan`/`build`/`release` 不读运行图 |

**同仓边 vs 跨仓边（0.3.0）：** 两者来源相同——**都只能显式声明**（`dependsOn` / `runtimeDependsOn`）。短名解析：先同仓 `repoId/short`，再工作区唯一短名；否则报错。没有「Maven reactor / package workspace / turbo/nx 自动推断」，也没有「经产物声明」的隐式边。

**实际构建步骤：**

1. `loadWorkspace` 载入清单：解析 repos/projects、合并适配器默认值（inputs/lockfiles/outputs/命令）、规范化全限定 id、解析依赖、校验微前端/输出重叠/snapshot/nginx/versions，计算 `configHash`（配置文件原文 sha256）与 `manifestHash`（`{ configHash, versions, adapters: ADAPTER_VERSION('1'), defaults.toolchain }` 的 sha256）。
2. 选目标：`--project` 显式工程；未指定时为全部工程（`plan`/`build`）；`release` 再按 `release.enabled` 过滤。
3. `buildLayers(workspace, selected)`：先对 `dependsOn` 做传递闭包（选中工程会自动带上其构建依赖），再 Kahn 分层；同层按 `qualifiedId` 字典序排序；存在无法排序的节点 → `ConfigError` `GRAPH_CYCLE`。
4. 运行图：`runtimeLayers(workspace, selected)`：对 `runtimeDependsOn` 做闭包 + Kahn 分层；若有环，则环上所有节点都必须声明 `runtime.cyclePolicy`（`allow` 或 `break`），否则 `RUNTIME_CYCLE`；已声明时整个剩余集合作为最后一层放行（**两种取值目前不区分具体启动策略**）。
5. 任务节点：`makeNode(project, task, mode)` → `nodeId = qualifiedId:task`、`command = resolveCommand(...)`（可为 `null`）、`dependsOn = project.dependsOn.map(id => id + ':build')`、`inputsCount = countInputs(project)`（按 `inputs` glob 统计匹配文件数，排除 `node_modules`/`.git`）。`plan` 默认任务 `['build']`，`--tasks` 可列其它任务名（仅展示与解析命令；除 build 外的任务不会被 `plan`/`build` 执行）。
6. `plan`：输出节点表（NODE/COMMAND/DEPENDS/INPUTS/CACHE=`unknown`）、分层执行顺序、排除原因（`未选中`）、`graphHash`、`manifestHash`。`build`：把 `buildLayers(...).flat()` 展平后**逐个串行**执行；同层也是串行。
7. `release`（两种策略）：用 `buildLayers(workspace, participants).flat()` 的顺序构建/归档；失败工程的下游记 `DEPENDENCY_FAILED`（不依赖它的工程继续）；`--fail-fast` 时在构建/归档循环内遇首个失败即 `break`（脏仓与依赖失败的跳过不计入此 break）。
8. `dev`/`start` 的工程选择：显式选中的工程 → `expandWithEntryProjects`（每个 `role=micro` 自动加入其入口工程 `entryProject`/唯一 `master`）→ `dependencyClosure(..., 'runtimeDependsOn')`。`dev` 再按 `runtimeLayers` 分层逐层启动；`start` 不做分层，直接按闭包集合的迭代顺序（请求顺序 + 依赖入队顺序）逐个启动并在每个工程健康后再继续。

**校验规则（0.3.0 实际）：**

- `dependsOn` 成环 → `GRAPH_CYCLE`；`runtimeDependsOn` 成环且环节点未声明 `cyclePolicy` → `RUNTIME_CYCLE`。
- 依赖必须存在且可解析（`PROJECT_DEP_MISSING` / `PROJECT_AMBIGUOUS`）；跨仓依赖的 repo 必须已声明；仓库目录必须存在（`managed: true` 除外，`REPO_MISSING`）。
- 同工程 `outputs` 的 `id` 唯一（`PROJECT_OUTPUT_ID`）；不同工程输出路径不得重叠（`PROJECT_OUTPUT_OVERLAP`，按 path 前缀比较，对 `dev`/`prod`/`modeDirs` 声明的模式分别检查）。
- 全限定工程键合法、短 id 重名时未限定键报 `PROJECT_AMBIGUOUS`；`projects` 非空（`PROJECTS_EMPTY`）。
- 微前端：`role=master` 最多一个（`MICRO_MASTER_MULTIPLE`）；`role=micro` 必须有 `entryPrefix`/`entryPath`（`PROJECT_ENTRY`）且能解析到 `role=master` 的 `entryProject`（`MICRO_ENTRY_PROJECT`）；`entryPrefix` 全局唯一（`MICRO_ENTRY_PREFIX_DUPLICATE`）；`runtime.webDir` 须为安全相对路径（`PROJECT_WEB_DIR`）。
- `snapshot` 配置（工作区 `release.strategy: 'snapshot'` 时加载期校验）：启用工程缺少 `release.artifacts` → `SNAPSHOT_ARTIFACTS_MISSING`；模块键重复 → `SNAPSHOT_MODULE_DUPLICATE`。若用 `--strategy=snapshot` 临时覆盖，则在发布开始时校验。
- `versions.json`：键混用/非 semver/工程不存在→ `VERSIONS_MIXED` / `VERSIONS_SEMVER` / `VERSIONS_PROJECT`（短名歧义 `VERSIONS_AMBIGUOUS`）；`nginx` 配置独立校验（§4.9）。
- 尚未实现：产物生产者唯一性、产物消费关系、版本冲突检测、仓 ref 漂移检查。

**确定性：**

- 拓扑同层按 `repoId/projectId` 字典序排序（`qualifiedId.localeCompare`），计划、日志与归档顺序可复现。
- `graphHash = sha256(stableStringify(nodes.map(({nodeId, command, dependsOn})).sort(by nodeId)))`，只覆盖任务节点、命令与依赖，不包含输入内容、环境变量、绝对路径或时间；`plan` 输出用于审计。
- `manifestHash` 包含 `configHash`、`versions`、适配器版本常量与 `defaults.toolchain`，出现在 `plan` 数据与 release `--dry-run` 数据中；归档 `manifest.json` 记录的是 `configHash`。
- ⏳ 缓存 key（若实现）另行包含输入内容、工具链指纹、依赖输出 key 等（§4.5），与 `graphHash` 无关。

### 4.4 任务模型与调度

**任务名（内置，`TaskName`）：** `install`、`build`、`test`、`lint`、`package`、`archive`、`start`、`stop`、`healthcheck`、`dev`（无 `deploy`）。0.3.0 实际被命令执行的任务/入口：`install`（`install` 命令）、`build`（`build` 命令、`release` 构建、`start` 启动前构建）、`tasks.stop`（`stop` 的可选优雅停）、常驻 `dev`/`start`（直接 spawn，不经 `runTask`）。`test`/`lint`/`package`/`archive`/`healthcheck` 仅可作为 `tasks` 键解析命令；没有对应 CLI 入口（健康检查由 `runtime.health` 在 `dev`/`start` 实现，不走 `tasks.healthcheck`）。

**任务覆盖（`tasks.<name>`）三种形态：**

- 字符串：所有模式共用；
- 按模式命令表：`{ default?: string, [mode]: string }`，解析为 `command[mode] ?? command.default`；
- `TaskOverrideObject`：`{ command, cwd?, env?, timeoutMs?, inputs?, outputs?, cache?, retry?, concurrencyGroup? }`。

**命令解析 `resolveCommand(project, task, mode)`：** 若 `tasks[task]` 存在且解析出非空命令（字符串或 `command[mode] ?? command.default`），用它；否则回退到适配器默认命令（即便 `tasks[task]` 存在但当前 mode 无命令，也会回退默认）。`kind` 默认值（`adapters.ts`）：

| kind | `install` | `build` | `dev` | `start` | 默认 `outputs` |
| --- | --- | --- | --- | --- | --- |
| `vite-app` | 按工程目录锁文件检测：`pnpm-lock.yaml`→`pnpm install`；`yarn.lock`→`yarn install`；`package-lock.json`→`npm ci`；都没有→`npm install` | pnpm→`pnpm run build`；yarn→`yarn build`；npm/无锁→`npm run build` | pnpm→`pnpm run dev`；yarn→`yarn dev`；npm/无锁→`npm run dev` | 无默认（`start` 取 `tasks.start` ?? `tasks.dev`，最终仍可回退默认 dev 命令） | `dist/`（dir） |
| `node-lib` | 同 `vite-app` | 同 `vite-app` | 无（不参与 dev） | 无 | `dist/`（dir） |
| `maven-module` | **无**（`orkit install` 显示 skipped，依赖由 build 触发下载） | `mvn -B -DskipTests package` | `mvn -B -DskipTests spring-boot:run`（单模块 Spring Boot） | 同 `dev` 默认（`mvn -B -DskipTests spring-boot:run`） | `target/*.jar`（glob，排除 `*-sources.jar`、`*-original.jar`） |
| `script` | 无 | 无 | 无 | 无 | 无默认，**必须显式声明 `outputs` 与 `inputs`** |

默认 `inputs` / `lockfiles`：`vite-app` → inputs `src/**`、`index.html`、`vite.config.*`、`package.json`、`tsconfig*.json`、`.env*`、`public/**`；lockfiles `pnpm-lock.yaml`、`package-lock.json`、`yarn.lock`、`package.json`。`node-lib` → inputs `src/**`、`tsconfig*.json`、`package.json`、`build.config.*`；lockfiles 同上。`maven-module` → inputs `src/**`、`pom.xml`；lockfiles `pom.xml`。`script` → 无默认 inputs；lockfiles `[]`。

**实际执行路径与环境合并：**

| 路径 | 触发 | cwd | env | timeoutMs |
| --- | --- | --- | --- | --- |
| `runTask`（一次性任务） | `install`；`build`；`release` 两种策略的构建；`start` 的启动前构建；`stop` 的 `tasks.stop` | `options.cwd`（调用方显式，最高）→ `override.cwd`（相对工程根 `path.resolve`，也可绝对路径）→ 工程根 `absRoot` | `process.env` → 工程 `env.defaults`（`null` 删除）→ `required` 检查（缺失 `ENV_MISSING`）→ 注入 `ORKIT_MODE`/`ORKIT_PROFILE`/`ORKIT_PROJECT` → `override.env`（`null` 删除，其余转字符串）→ `options.env`（调用方注入，最高） | `options.timeoutMs ?? override.timeoutMs`；未设置不超时；超时向子进程 `SIGTERM`，5s 后仍存活 `SIGKILL` |
| `dev` 常驻进程 | `dev` 命令 | 固定 `project.absRoot`（不读 `override.cwd`） | `process.env` → `env.defaults` → `required` 检查 → `ORKIT_MODE=dev`、`ORKIT_PROFILE=context.profile`、`ORKIT_PROJECT` → 调用方注入 `PORT`/`ORKIT_PORT`（有端口时）、`ORKIT_SERVICES`、`ORKIT_BASE_PATH`（有 `runtime.basePath` 时）。**不读 `override.env`** | 不读 `override.timeoutMs`；由 `healthPolicy.timeoutMs` 控制健康门禁 |
| `start` 常驻进程 | `start` 命令 | 固定 `project.absRoot` | 同 `dev`（mode 固定 `dev`；命令解析 `tasks.start` ?? `tasks.dev` ?? 默认；注入同 `dev` 的 `PORT`/`ORKIT_PORT`/`ORKIT_SERVICES`/`ORKIT_BASE_PATH`） | 同上 |
| `tasks.stop` | `stop`（未 `--force` 且工程声明了 `tasks.stop`） | `runTask` 同左 | `runTask` 同左 | `runTask` 同左；`stopInstance` 额外等进程退出 ≤6s |

优先级总结：**调用方显式 options（`cwd`/`env`/`timeoutMs`）> 任务覆盖（`TaskOverrideObject`）> 工程默认**；`env` 是分层合并而非整表覆盖，`null` 在对应层删除变量；`command` 始终由 `resolveCommand` 解析。`runTask` 每次执行写 `state/tasks/<nodeKey>.json`（`TaskRecord`：`nodeId`、`task`、`command`、`status: succeeded|failed`、`exitCode`、`startedAt`、`durationMs`、`logFile`）并写 `.orkit/logs/<task>/<repo>__<project>__<task>.log`；终端按 `[repo/project]` 前缀输出（`--quiet` 时只写文件）。

**`install`（已实现）：** 选中的工程按 `repoId` 分组；组内按选择顺序串行，组间并行（`Promise.all`）。每个工程解析 `install` 命令：无命令（如 `maven-module`、未配 `tasks.install` 的 `script`）→ `skipped（适配器无 install 任务）`，不写安装戳。安装戳 `computeInstallStamp` = sha256(stableStringify({ command, lockfiles: [{path, sha256|null}], toolchain: { node: process.version } }))；若上次记录 `result === 'succeeded'` 且戳相同且未 `--force` → `skipped（安装戳未变）`；否则 `runTask` 执行并写 `state/install/<repo>__<project>.json`。失败汇总 `INSTALL_FAILED`，退出 1。`--mode` 只影响命令解析（install 通常与 mode 无关）。

**`build`（已实现，无缓存）：** `buildLayers(selected).flat()` 展平后逐个串行 `runTask(project, 'build', mode)`（不带 `cwd`/`env` 覆盖，因此任务级 `cwd`/`env`/`timeoutMs` 生效）。某工程失败或抛错 → 记入 `failed`；其依赖它的工程（`dependsOn` 直接或间接被 `failedIds` 命中）标记 `skipped（依赖失败: …）`，不执行；无关分支继续。`--continue` 被接受但无额外效果（总是继续无关分支）；`--no-cache` 打印告警（无缓存可跳）；`--concurrency` 在 CLI 层打印告警（当前按拓扑串行）。结果 `{ succeeded, failed, skipped, counts }`；有失败退出 1，错误码 `BUILD_FAILED`。

**`start` 的启动前构建（已实现）：** 仅当工程**显式声明了 `tasks.start`**（`project.tasks.start !== undefined`）、存在可用的 `build` 命令、且未传 `--skip-build` 时，在分配端口/启动之前以 `runTask(project, 'build', 'dev')` 构建一次（日志与任务记录同普通 build）。失败 → 该工程 `failed`，不启动；只有 `tasks.dev` 的工程不额外构建（如 `examples/micro-frontend`）。

**构建顺序（`release`）：** `project` 策略：按 `buildLayers(participants).flat()` 顺序，逐工程 `runTask(..., 'build', mode)`（不传 cwd → 任务级 cwd/env/timeoutMs 生效）；`snapshot` 策略：按 `buildLayers(participants).flat()` 顺序，`runTask(..., 'build', mode, { cwd: project.repoPath })`，**构建固定在仓库根执行**（调用方 cwd 优先于任务覆盖的 `cwd`），命令通常来自根 `package.json` 脚本；缺 build 命令或失败 → `BUILD_FAILED`。

**任务状态与调度（当前 vs 规划）：** 当前 `state/tasks` 只记录 `succeeded`/`failed`；`skipped` 只出现在命令结果的 `entries`/`skipped` 列表，不写任务记录。以下为 ⏳ **规划/未实现（Phase 1）**：

- DAG 拓扑执行、同层可并行；并发上限：全局（`defaults.concurrency`）、按 repo、按 `concurrencyGroup`；当前 `build` 实际全程串行，`--concurrency` 仅告警。
- 任务状态 `pending` / `running` / `succeeded` / `failed` / `skipped` / `cached` 与 `cached` 命中；当前无缓存。
- 失败默认 fail-fast、`--continue` 继续无关分支——当前 build 固定「失败下游跳过、其余继续」；`release` 默认跨工程继续、`--fail-fast` 提前停止；`dev` 默认子进程退出即整组停止、`--keep-going` 保留其余。
- 取消/超时：`runTask` 子进程超时用 `SIGTERM → 5s → SIGKILL`（仅进程，不升级到进程组）；`dev`/`stop` 常驻进程按进程组发信号（`dev`：`SIGINT → 6s → SIGKILL`；`start` 失败清理/`stop`：`SIGTERM → 6s → SIGKILL → 2s`）。
- 重试（`retry`）、幂等性、任务级 `cache` 策略、结构化事件 `--json`：未实现。

### 4.5 缓存 key 设计

> ⏳ **规划/未实现（截至 0.3.0-beta.1）**：本节是 Phase 1 的目标设计，**当前没有缓存模块、没有 CacheKey 计算、没有缓存命中**。`build` 每次全量执行；`plan` 的 `CACHE` 列恒 `unknown`；`cache/tasks/` 只是 `ensureStateLayout` 创建的空目录；`state/tasks/` 仅保存最近一次任务记录；`--no-cache` 只告警；`cache gc`、`--affected`、`--since`、`--concurrency` 未实现；`tasks.<name>.inputs/outputs/cache/retry/concurrencyGroup` 不生效。以下保留为 Phase 1 实现目标。

**目标：** 任务级增量，保证「同样的输入 + 同样的工具链 + 同样的依赖输出 → 同一个 key」。

```text
key = sha256(
  cacheSchemaVersion
  + repoId + projectId + projectKind
  + adapterId + adapterVersion
  + taskName + normalizedCommand
  + hash(projectInputs)           // 工程内声明的源码/配置 glob
  + hash(repoScopeInputs)         // 仓级共享输入：根锁文件、工具链配置、仓级构建配置
  + hash(dependencyOutputKeys)    // 递归、稳定排序
  + toolchainFingerprint          // Node/pnpm/JDK/Maven 等版本
  + hash(envAllowlist)            // 仅声明的变量，值参与哈希
  + platform + arch
)
```

**repo scope 在两种形态下的含义：**

| 形态 | `repoScopeInputs` 包含 | 影响范围 |
| --- | --- | --- |
| 多仓 | 该 repo 的根锁文件、根配置、工具链版本 | 只影响该 repo 内的 project，其他仓不受影响 |
| 单仓 | 同一个 repo 的根锁文件、根配置、工具链版本 | 共享根文件变化会影响该仓所有 project；源码变化仍只按 `projectInputs` 影响对应 project |

> 单仓里修改 `apps/web/src` 不应让 `server` 缓存失效，除非它被声明为 `server` 的输入或存在依赖边；但根 `pnpm-lock.yaml` 变化会影响同仓所有 JS 工程。保留 `repoId` 是为了同名工程跨仓不碰撞，也为将来拆仓保留稳定的 key 维度。

**明确排除：** 绝对路径、工作区路径、主机名、用户名；当前时间、git commit（除非显式声明为输入）；未声明的环境变量；同仓兄弟工程中未被声明为输入的文件；密钥值（只允许以「是否设置」参与，或完全不参与）。

**目标缓存条目布局（当前不存在）：**

```text
cache/tasks/<key前2位>/<key>/
├── meta.json          # key、输入摘要、命令、耗时、退出码、工具链
├── outputs/           # 输出快照（目录/文件）
└── task.log           # 该次执行日志
```

**命中流程（目标）：** ① 计算 key 并查索引；② 命中则校验输出快照完整性（存在性 + 校验和）；③ 恢复到声明的输出路径并标记任务 `cached`；④ 未命中则执行任务，成功后写入快照与索引；⑤ 缓存损坏或版本不兼容 → 视为未命中并清理。

**边界：** 缓存的是**任务输出**，不是编译器中间对象；文件级增量仍交给 Vite/Maven/turbo。远程缓存属 Phase 4（O-2，签名/信任模型未定）。`cache gc` 与保留策略规划为后续能力。

### 4.6 环境 profile 的多层来源

> ⏳ **规划/未实现（截至 0.3.0-beta.1）**：profile 分层合并、`${VAR}` 插值、`profiles` 配置消费、`--set`、`generated/env` 输出、`config explain`、`secret://` 解析与脱敏**均未实现**。当前实际：`--profile <name>`（默认 `dev`）只被写入 `ORKIT_PROFILE` 并出现在 `plan` 输出/`ORKIT_PROFILE` 环境变量中，不读取 `profiles` 字段；变量只来自 `process.env`、工程 `env.defaults`、任务覆盖 `env` 与调用方（`dev`/`start`）注入；`env.required` 会检查；`env.secrets` 只校验格式（见 §4.4）。下表为 Phase 2+ 目标设计。

**层级（低 → 高，规划）：**

| 层 | 来源 | 是否入库 | 说明 |
| --- | --- | --- | --- |
| L1 | 工作区默认值 | 入库 | `profiles.base` / `defaults.env`（⏳ 未消费） |
| L2 | repo 级配置 | 入库 | 仓库通用变量（⏳ 模型未定义） |
| L3 | project 级配置 | 入库 | `env.defaults`（当前已生效，但不是分层合并的一部分） |
| L4 | profile 覆盖 | 入库 | `profiles.<name>.env`：`dev` / `test` / `staging` / `prod`（⏳ 未实现） |
| L5 | 本机覆盖 | 不入库 | `.orkit/local.env` 或 `orkit.local.ts`（⏳ 未实现） |
| L6 | 进程环境 | 运行时 | 当前实际最高层（`process.env` 先加载，可被 `env.defaults`/任务 `env`/调用方注入覆盖）；规划为仅白名单变量参与 |
| L7 | CLI `--set` | 运行时 | ⏳ 未实现（CLI 无此参数） |

**合并语义（目标）：** 标量高优先级覆盖低优先级；对象深合并；数组整体替换；显式 `null` 删除该键；`${VAR}` 在合并后统一解析并检测循环引用与未定义变量。

**校验与解释：** ✅ 必填变量缺失在任务执行/常驻启动前失败（`ENV_MISSING`，当前通过 `env.required`）；⏳ `config explain <project> --profile dev` 未实现；⏳ 解析结果写 `generated/env/<project>.<profile>.env`（0600）未实现（`generated/env/` 仅为空目录）。

**密钥（目标）：** 配置中只允许 `secret://<provider>/<key>` 引用；解析时从系统 keychain / 环境变量 / 外部 provider 取值；日志、错误、manifest、归档中统一脱敏；provider 列表与回退顺序待定（D-012）。当前只做 `secret://` 前缀格式校验，不解析、不注入、不脱敏、不落盘。

### 4.7 端口与实例登记（R0 原生模型）

> **0.3.0 现状：** 不再有 micro-devkit 时代的「端口注册表 / 应用自领端口 / `fromRegistry` / 两阶段轮询」。`.dev/port-registry.json` 不读不写；`orkit` 自己也不维护跨工作区注册表。端口由 `orkit` 在 spawn 之前**一次性预分配**，通过 `PORT`/`ORKIT_PORT`/`ORKIT_SERVICES`/`ORKIT_BASE_PATH` 注入；应用侧用 `orkit/dev` helper 读取。`.orkit/state/ports.json` 是唯一端口租约，`.orkit/state/instances.json` 是实例记录；`micro plan` 的 `LIVE`、`status` 的 `INSTANCE` 都读它们。

**数据模型（实际）：**

```ts
// .orkit/state/ports.json（dev 与 start 共用）
interface PortsState {
  schemaVersion: 1
  updatedAt: string
  ports: Record<string /* qualifiedId */, {
    port: number
    pid: number | null
    health: 'running' | 'starting' | 'conflict' | 'stale'   // 运行时只写 starting → running
    updatedAt: string
  }>
}

// .orkit/state/instances.json（dev 与 start 共用）
interface InstancesState {
  schemaVersion: 1
  updatedAt: string
  instances: Record<string /* qualifiedId */, {
    projectId: string
    pid: number | null
    port: number | null
    command: string
    startedAt: string
    health: 'running' | 'starting' | 'conflict' | 'stale' | 'stopped'
    source?: 'dev' | 'start' | 'external'   // 当前写入方只有 dev / start；external 仅类型预留
    mode?: string                            // 运行期固定 'dev'
    logFile?: string                         // 相对工作区根
    pgid?: number | null                     // detached 启动，通常等于 pid
    psLstart?: string                        // 启动时 ps lstart 采样（stop 身份校验）
    psCommand?: string                       // 启动时 ps command 采样（stop 身份校验）
  }>
}
```

> health 说明：旧设计中的「四态健康判定」（running/starting/conflict/stale）在当前实现中不再是注册表四态表——`dev`/`start` 只写 `starting` → `running`，退出/停止后**删除**租约与实例记录；`conflict`/`stale`/`stopped` 仅保留在类型里。陈旧租约由 `doctor` 按「pid 是否存活 / 端口是否仍被监听」即时判定并报告（`--fix=L1` 清理），`micro plan` 的 `LIVE` 按租约 pid 存活判定。

**端口配置：** `runtime.port` 三选一（未声明则不分配、不注入端口）：`{ fixed: number }`、`{ preferred: number }`、`{ range: [start, end] }`（闭区间，`start <= end`）；端口必须为 1–65535 的整数（`PROJECT_PORT`）。不写 `runtime.port` 的工程仍可参与 `dev`/`start`（不注入 `PORT`；健康检查不写时视为通过，`health.http` 无端口则必须是绝对 URL，否则 `HEALTH_INVALID`）。

**启动前两轮预分配（`dev-runtime.ts#allocatePorts`）：** 候选为本次会话中声明了 `runtime.port` 的工程，按角色优先级（`master` → `micro` → `service`）再按 `qualifiedId` 排序。物理探测 `isPortFreeMultiStack(port)`：分别尝试默认双栈、`127.0.0.1`、`::1` 绑定；`EADDRINUSE`/`EACCES` 视为被占；不支持该地址族（`EAFNOSUPPORT`/`EADDRNOTAVAIL` 等）跳过该栈；全部不冲突才算空闲。

1. **`fixed`**：先校验并保留。已被占用（或已被本会话其它工程保留）→ 直接 `ExecutionError PORT_CONFLICT`，**不重试、不顺延**（提示释放端口或改用 `preferred`/`range`）。
2. **`preferred` 第一轮**：首选端口在 1–65535、未被保留、物理探测空闲 → 直接分配并保留。这样所有空闲的首选都先被各自的工程锁定，不会被别人的顺延扫描挤走。
3. **`range`**：在 `[start, end]` 内取第一个未被保留且物理空闲的端口；耗尽 → `PORT_EXHAUSTED`。
4. **`preferred` 第二轮**：第一轮未拿到首选的工程，从首选值向上扫描到 `min(preferred + 100, 65535)`，取第一个未被保留且物理空闲的端口；找不到 → `PORT_EXHAUSTED`（提示 preferred 已占满）。

> 分配发生在 spawn 之前、一次性为本次会话全部 runtime 工程完成；没有「先到先得」「应用自领」「注册表轮询」。`start` 复用同一 `allocatePorts`（同样 `fixed` 失败、`preferred` 两轮、`range`），但**不做绑定期的冲突重试**。不同工作区之间不共享登记：并发时靠物理探测避让；机器级全局注册表（O-5）属后续规划。

**环境变量注入（`dev` 与 `start` 一致，常驻子进程）：**

- `PORT`、`ORKIT_PORT`：分配到的端口；未声明端口/未分配到端口的工程**不注入**；
- `ORKIT_SERVICES`：JSON 对象字符串，键为全限定 `qualifiedId`，值为 `{ port, role: 'master' | 'micro' | 'service', entryPrefix?, entryPath?, entryUrl? }`（本次会话中已分配端口的工程；无 `basePath` 时 `entryUrl` 不带路径；`micro` 的 `entryUrl = http://127.0.0.1:<入口工程端口><entryPath>`，入口工程未分配端口时省略）；
- `ORKIT_BASE_PATH`：仅当工程配置了 `runtime.basePath`；
- `ORKIT_MODE=dev`、`ORKIT_PROFILE`（`--profile`，默认 `dev`）、`ORKIT_PROJECT=<qualifiedId>`（`buildTaskEnv` 统一注入）；
- 此外合并 `process.env` 与工程 `env.defaults`（`null` 删除），并做 `env.required` 检查；调用方注入值优先级最高，不读取任务级 `env`/`cwd`/`timeoutMs`。

**应用侧 helper `orkit/dev`（`src/dev-helper.ts`，原生、无第三方依赖、只读 env）：**

| 导出 | 行为 |
| --- | --- |
| `devPort(env?)` | 读 `PORT ?? ORKIT_PORT`；缺失/非法（非 1–65535 整数）返回 `undefined`，应用回退自身默认端口 |
| `parseDevServices(raw)` | 解析 `ORKIT_SERVICES` 字符串为 `DevService[]`；缺失/损坏/条目非法安全跳过，不抛错 |
| `devServices()` | `parseDevServices(process.env.ORKIT_SERVICES)` |
| `devService(idOrRole, services?)` | 先全限定 id 精确匹配 → 短名（`projectId` 最后一段）唯一匹配 → 角色匹配（`'master' \| 'micro' \| 'service'`；多个时取第一个） |
| `createDevProxies(services?, options?)` | 只为 `role === 'micro'` 且声明了 `entryPrefix` 的服务生成代理：key=`entryPrefix`，`target = http://127.0.0.1:<port>`，默认 `changeOrigin: true`、`ws: true`（可覆盖） |
| `isOrkitDev(env?)` | `ORKIT_SERVICES` 是否为非空字符串 |

`DevService = { projectId, port, role: 'master' | 'micro' | 'service', entryPrefix: string | null, entryPath: string | null, entryUrl: string | null }`。**没有** `registerDevApp` / `getLiveDevPort` / `resolveDevPort` / `defineConfig` / `createMicroAppProxies`；`orkit/micro` 子路径与 `src/micro/` 已删除。未通过 `orkit dev`/`start` 启动（无 env）时全部安全降级：`devPort()` 为 `undefined`、`devServices()` 为 `[]`、`createDevProxies()` 为 `{}`。应用应在 `vite.config.ts` 里用 `server: { port: devPort(), strictPort: true }`（或 `process.env.PORT`）快速失败，让 orkit 在绑定期冲突时换端口重试，而不要自己顺延。

**`dev` 前台会话（`commands/dev.ts`）：**

- **选择与闭包：** 只启动声明 `runtime` 的工程；未指定 `--project` 取全部 runtime 工程；显式选中无 runtime 的工程报 `RUNTIME_MISSING`（ConfigError）；没有任何 runtime 工程报 `UsageError`。选中微应用时 `expandWithEntryProjects` 自动带上入口工程（`role=master`）；再按 `runtimeDependsOn` 闭包加入运行依赖（依赖工程未声明 runtime 也报 `RUNTIME_MISSING`）。按 `runtimeLayers` 分层：同层工程并行 `Promise.all` 启动，等该层全部健康通过后再进入下一层。
- **命令：** `tasks.dev` 可解析命令优先（`resolveCommand(project, 'dev', 'dev')`），否则回退 `resolveCommand(project, 'start', 'dev')`；由于 `vite-app`/`maven-module` 自带默认 `dev` 命令，仅声明 `tasks.start` 时 `dev` 仍走默认 dev 命令（要改 dev 启动命令请写 `tasks.dev`）。无命令报 `TASK_MISSING`。`dev` 永远以 `dev` 模式执行，不接受 `--mode`，也不执行 `start` 的「显式 `tasks.start` 先构建」规则。
- **启动与日志：** `spawn(command, { shell: true, detached: true, cwd: project.absRoot, env, stdio: ['ignore','pipe','pipe'] })`；stdout/stderr 同时写入 `.orkit/logs/dev/<repo>__<project>.log`（每次启动覆盖）与终端（`[qualifiedId]` 前缀），并保留最后 4KB 输出（`recentOutput`）用于端口冲突判定。spawn 后写入租约/实例（`health: starting`，`source: dev`），健康通过后更新为 `running` 并采样 `pgid`/`psLstart`/`psCommand`。
- **健康门禁：** `waitForProjectHealth`（`health.ts`，`dev`/`start` 共用）：每 `intervalMs`（默认 500）探测一次，总超时 `timeoutMs`（默认 30000）；`--no-health` 只等端口可连。探测期间 `isAlive` 为假 → `DEV_EXITED`；超时 → `HEALTH_TIMEOUT`。`health` 三种：`http`（`expectStatus` 精确匹配，否则 2xx/3xx；相对路径拼 `http://127.0.0.1:<port>`；单次 fetch 超时 3s）、`tcp`（连接 `127.0.0.1:<tcp>`，500ms 超时）、`exec`（shell 命令在工程根执行，5s 超时，退出 0 为健康）；未声明 `health` 时：有端口则等端口可连接，无端口视为通过。`healthPolicy.retries` 解析但不生效。
- **启动期端口冲突判定与重试：** 某工程启动失败（健康检查抛错/提前退出）后，且其分配来源不是 `fixed` 时：`findListenerPid(port)`（`lsof -nP -iTCP:<port> -sTCP:LISTEN -t`）+ `processGroupOf(pid)`（`ps -o pgid=`）得到监听者；`detectPortConflict` 判定：① 监听者存在且其 pgid 与失败工程子进程的 pgid 不同（被本进程组之外的进程监听）；或 ② 子进程最近输出尾部匹配 `EADDRINUSE|address already in use|port N is already in use|BindException`。若冲突且 `attempt < maxRetries`（默认 3，`--port-retries <n>` 0–20，0 关闭）：`attempt++` → 停止并移除所有**非 fixed**句柄（含已健康的；保留已健康的 fixed 工程并保留其端口）→ 以保留的 fixed 端口为 `reserved` 重新 `allocatePorts` 并为新分配重建 `ORKIT_SERVICES` → 重新逐层启动（已保留的 fixed 句柄不重启，其余重新 spawn）。重试耗尽、冲突判定不成立、失败工程为 `fixed`、或分配阶段就抛错（如 `PORT_CONFLICT`/`PORT_EXHAUSTED`）→ `shutdown(1)` 并返回错误（`HEALTH_TIMEOUT`/`DEV_EXITED`/`PORT_CONFLICT` 等），退出 1。`fixed` 工程在分配期被占即失败，启动期也不重试。
- **会话锁：** 进入启动流程前 `acquireLock(.orkit/locks/dev.lock)`；锁文件存在且持有 pid 存活 → `ExecutionError LOCKED`（退出 1）；持有进程已死则自动接管；`finally` 中释放。`dev` **不**获取 `instances.lock`，也不检查是否已有后台 `start` 实例（已知限制）。
- **地址表：** 所有句柄就绪后计算并输出列 `PROJECT / ROLE / PORT / HEALTH / ENTRY / PID / LOG`（`HEALTH` 恒 `running`）。`ROLE` 为 `runtime.role ?? 'service'`；`ENTRY`：`master`/普通服务 = `http://127.0.0.1:<自身端口><basePath>`，`micro` = `http://127.0.0.1:<入口工程端口><entryPath>`（`entryProject` 或唯一 master）；入口工程缺失/未分配端口时告警并将 `ENTRY` 置 `-`。微应用直连端口仅供调试。`--open` 优先打开 `role=master` 的 ENTRY（否则首个有 ENTRY 的），macOS 用 `open`、其他用 `xdg-open`。`--json` 时启动完成后先向 stdout 输出一次 `{ ok: true, command: 'dev', data: { workspace, addresses: [{ projectId, role, port, health, basePath, entryUrl, entryProject, url, pid, logFile }] } }`，随后继续常驻。
- **子进程退出与停止：** 启动阶段（`starting=true`）的退出统一由失败处理接管。就绪后某子进程退出：删除其实例/租约记录，`--keep-going` 为假则整组 `shutdown(1)`；`--keep-going` 为真且仍有句柄则保留其余（全部退出时也 `shutdown(1)`）。`Ctrl+C`（`SIGINT`）或 `SIGTERM` → `shutdown(130)`：向每个子进程组发 `SIGINT`（`process.kill(-pid)`，失败回退单 pid）→ 等 6s → 仍存活的 `SIGKILL` → 关闭日志流 → 删除全部实例/租约条目 → 原子持久化 → 释放 `dev.lock` → 退出 130。`dev` 退出时自动释放租约；日志与租约清理在同一 `shutdown` 内完成。

**后台常驻生命周期（P0-3，`start` / `stop` / `restart`）：**

**`start`（`commands/start.ts`）：**

- 只接受声明 `runtime` 的工程（同 `dev` 的校验与 `RUNTIME_MISSING`）；选择 = 请求工程 → `expandWithEntryProjects` → `runtimeDependsOn` 闭包；不按层并行，按闭包迭代顺序逐个启动。
- `acquireLock(.orkit/locks/instances.lock)` 后：① **已有实例处理**：读 `instances.json`；有 `pid` 且进程存活时——`source === 'dev'`：普通模式记 `already-running`（原因「正在前台 dev 会话中运行」），`--force` 记 `failed`（提示先到该终端 Ctrl+C，**绝不抢占 dev 实例**）；`source === 'start'`（或其它非 dev）：未 `--force` → `already-running`；`--force` → 先 `stopInstance(force: false)` 停旧后台实例（做身份校验、执行 `tasks.stop`），`refused`/`failed` 则记 `failed` 不重启，否则删除记录继续。pid 已不存在 → 清理陈旧实例/租约后继续。② **启动前构建**：仅显式 `tasks.start` + 有 build 命令 + 未 `--skip-build` → `runTask(project,'build','dev')`；失败记 `failed`、不进入启动。③ **端口预分配**：对 `ready` 工程调用 `allocatePorts`；分配失败（`PORT_CONFLICT`/`PORT_EXHAUSTED`）→ 所有 `ready` 工程记 `failed`（reason 为错误消息），不再启动。④ **逐个启动 + 健康门禁**：命令 `tasks.start` ?? `tasks.dev` ?? 适配器默认（无则 `failed`）；日志 `.orkit/logs/start/<repo>__<project>.log`（截断写，fd 同时作为 stdout/stderr，不输出到终端）；`spawn(command, { shell: true, detached: true, cwd: project.absRoot, env, stdio: ['ignore', fd, fd] })` + `unref()`；写实例（`source:'start'`、`health:'starting'`、`mode:'dev'`）与租约（`starting`）；`waitForProjectHealth`（`isAlive` 为 pid 存活）通过后更新 `health:'running'`、重新采样 `pgid`/`psLstart`/`psCommand`、租约 `running`，记 `started`。健康失败/提前退出 → 向进程组 `SIGTERM` → 6s → `SIGKILL` → 2s，删除实例/租约，记 `failed`，继续下一个工程。`start` **不做**绑定期冲突重试（分配后被外部进程抢占不会自动换端口重来；`--port-retries` 只属于 `dev`）。
- 输出：entries 按闭包顺序排序，`counts: { started, alreadyRunning, failed }`；有 `failed` → `ok:false`、`START_FAILED`、退出 1；否则退出 0。`--json` 的 `data.entries[]` 含 `projectId,status,pid?,port?,log?,reason?`。无 `--mode` 参数（运行期与命令固定 `dev` 模式，注入 `ORKIT_MODE=dev`）。

**`stop`（`commands/stop.ts` + `instance-ops.ts`）：**

- 取 `instances.lock`；目标：`--project` 解析（配置中存在用 `qualifiedId`；短名唯一则解析；配置中已不存在的 id 原样作为 key 尝试），未指定时为 `instances.json` 的全部键。
- 无记录 → `not-running`；`source === 'dev'` → `skipped`（原因「属于前台 dev 会话，请到该终端按 Ctrl+C 停止」，不发信号）。其它（`start`）走 `stopInstance`：
  1. `sampleProcess(pid)`：pid 不存在/已退出 → `exited`；`evaluateInstance`：`--force` 直接视为 `active`；否则 `psLstart` 与记录不一致 → `mismatch`，`psCommand` 与记录不一致 → `mismatch`；无采样字段或 `ps` 不可用（采样为 null）时降级为仅按 pid 存活判定，视为 `active`。`exited` → `cleaned`（清理记录）；`mismatch` → `refused`（保留记录，提示 `--force`）。
  2. 若工程声明了 `tasks.stop` 且未 `--force`：`resolveCommand(project,'stop','dev')` 有命令则 `runTask(workspace, project, 'stop', 'dev', …)`（任务级 `cwd/env/timeoutMs` 生效）；执行异常只告警并回退信号；随后等进程退出最多 6s，退出则 `stopped`（原因 `tasks.stop 已停止进程`）；否则告警并回退。
  3. `signalGroupOrPid(pid, info.pgid ?? record.pgid ?? null, 'SIGTERM')`（优先 `kill(-pgid)`，失败回退单 pid）→ 等 6s → 仍存活发 `SIGKILL` → 等 2s → 仍存活 `failed`；SIGTERM 阶段退出 `stopped`；SIGKILL 才退出 `killed`。
- 清理：结果不是 `refused`/`failed` 时删除实例记录与端口租约并立即持久化；`refused`/`failed` 保留记录。汇总 `counts: { stopped, killed, cleaned, skipped, refused, failed }`（`stopped` 含 `killed`）；有 `refused`/`failed` → `STOP_FAILED`，退出 1；`skipped`/`cleaned`/`not-running` 不算失败（退出 0）。`--force` 跳过身份校验并同时不执行 `tasks.stop`，直接按信号停止；仍不会停 `dev` 会话实例。外部进程不在记录内、不触碰。身份校验不含「端口归属」一项（实际为 pid 存活 + `ps lstart` + `ps command`）。

**`restart`（`commands/restart.ts`）：** 先 `stopCommand(context, { projects, force })`；停止阶段退出码非 0（有 `refused`/`failed`）→ 直接返回失败（`data: { stop }`，不执行启动；错误码沿用 `STOP_FAILED`）。否则 `startCommand(context, { projects, skipBuild, force: false })`——`--force` 只作用于停止阶段（跳过身份校验与 `tasks.stop`），不用于抢占 `dev`；仍存活的 `dev` 会话实例在启动阶段报 `already-running`。返回 `data: { stop, start }`，退出码取 start；`--json` 失败时只输出 `error`（与其它命令一致）。`--skip-build` 透传到启动阶段。

**状态读取（`status` / `micro plan`）与已知边界：**

- `status`：`instance` 优先取 `instances.json`（`source: 'dev' | 'start'`，缺省按 `'dev'` 兜底）；无实例但 `ports.json` 有租约 → `{ port, health, pid, source: 'lease' }`；都没有 → `null`。`INSTANCE` 列显示 `:5250 running (start)` 等。
- `micro plan`：只读；列 `APP / ROLE / DIR / COMMAND / PLANNED / LIVE / ENTRY`；`PLANNED` 取 `fixed`/`preferred` 值或 `range[0]`；`LIVE` 取 `ports.json` 租约中 `pid` 存活的端口；`ENTRY`：`masterPort = LIVE(master) ?? PLANNED(master)`，基座 `http://127.0.0.1:<masterPort><basePath>`，微应用 `http://127.0.0.1:<masterPort><entryPath>`；`COMMAND` 取 `resolveCommand(dev,'dev') ?? resolveCommand(start,'dev') ?? '(无)'`；无 `role=master/micro` 工程报 `MICRO_APPS_MISSING`，无 master 报 `MICRO_MASTER_MISSING`；不探测端口、不写状态、不启动进程。
- **已知边界：** ① `start` 只在分配期避让，无绑定期重试；② `start` 逐工程串行启动，不做运行图分层并行；③ `runtime.cyclePolicy` 只放行、不区分 `allow`/`break`；④ `dev` 与 `start` 的反向并发（先 `start` 后 `dev`）无锁保护、未 e2e；⑤ `tasks.stop` 优雅停路径与显式 `tasks.start` 启动前构建路径已实现，但示例 e2e 未单独覆盖（blog-platform 的 `start --skip-build` 走的是已有产物）；⑥ `external` 来源仅类型预留，没有外部进程导入/发现；⑦ 无多工作区全局注册表（O-5），跨工作区靠物理探测避让；⑧ `stop` 身份校验不校验端口归属；⑨ `--port-retries` 只属于 `dev`，`start` 不接受该参数。

### 4.8 发布归档与版本策略

**双策略总览（P0-4，2026-12-24）：** 工作区级 `release.strategy: 'project' | 'snapshot'`，默认 `project`；CLI `--strategy=<project|snapshot>` 可临时覆盖（非法值分别报 `RELEASE_STRATEGY` 加载期错误 / `UsageError` 退出 2）。两个策略共用 `--mode`、`--project`、`--dry-run`、`--skip-build`、`--allow-dirty`、`--fail-fast`、`--json`、`--bump`（2026-12-25 起两策略均支持）；`--force`、`--yes`/`-y` 仅对 `snapshot` 生效；`--pack-only`（+ `--pack-dir`）仅打包、`--no-prompt` 关闭 TTY 交互（`a1e29b8`）；`--affected` 在 `release` 中报 `UsageError`（Phase 1）；`--since` 未实现；`--overwrite`、`--no-cache` 被解析但**不生效**（`--overwrite` 未参与任何分支）；缺产物无 `--allow-missing-artifact` 降级。

| 维度 | `project`（默认；逐工程版本化） | `snapshot`（整仓快照，对齐 micro-devkit 语义） |
| --- | --- | --- |
| 版本源 | `release.version`（固定）> `versions.json[qualifiedId]` > Node 类 kind（`vite-app`/`node-lib`/`script`）工程根 `package.json.version` | 工作区根 `package.json` 的 `releases[release.module ?? 工程 id]`（semver） |
| 发布集 | 未指定 `--project`：全部 `release.enabled !== false` 的工程；`--project` 显式指定且含未启用工程 → `RELEASE_DISABLED` | 优先 `--project` → `dev` 模式全部启用 → `--force` 全部启用 → 版本 diff（根 `releases[module]` vs `.orkit/state/release-state-<mode>.json` 的 `versions[qualifiedId]`，不同或从未发布）；模块键重复 → `SNAPSHOT_MODULE_DUPLICATE`；启用工程缺 `release.artifacts` → `SNAPSHOT_ARTIFACTS_MISSING`（`release.strategy: 'snapshot'` 时加载期报，`--strategy` 临时覆盖时发布开始时报） |
| 归档根 | dev → `devOutDir`；prod → `outDir`；自定义 → `modeDirs[mode]` ?? `<outDir>-<mode>` | **所有模式共用 `release.outDir`**（忽略 `devOutDir`/`modeDirs`） |
| 覆盖语义 | 非 dev 且 versioned：目标版本目录已存在 → `VERSION_EXISTS` 失败不覆盖；`dev` 可覆盖。`flat`：归档前删除该工程旧目录（含非 dev） | 发布集非空、非 dry-run、`outDir` 中存在可清空内容（仅打包目录除外）且未 `--yes`/`-y` → `UsageError`（退出 2）；确认后**整个 `outDir` 清空重建（保留 `release.packOutDir`，默认 `release/packages/`）** |
| 布局 | 复用 `release.layout`（工作区默认，工程可覆盖；同一发布集混用 flat/versioned 报错）；versioned → `<project.id>/<version>/` + `SHA256SUMS` + `<project.id>/current`；flat → `<project.id>/` | 取工作区 `release.layout`（工程级忽略）；versioned → `<to>/<version>/` + `<to>/current`；flat → `<to>`；`dev` 版本目录恒为 `dev`；不用 `SHA256SUMS` |
| 产物规则 | 工程 `outputs`（`{mode}` 占位、dir/file/glob、`exclude`；`type` 缺省 dir） | 工程 `release.artifacts[]`：`from` 相对**仓库根**（字符串含 `{mode}`，或按模式对象 `{prod, dev?, [mode]?}`，缺失 mode 回退 `prod`）、`to` 相对 `outDir` 且支持模板 `{project}/{repo}/{module}/{mode}/{strategy}/{releaseId}/{version}`（`{version}` 仅 flat 正式发布）、`exclude` 字符串数组；两策略均支持 `release.hooks`（`afterPack`/`afterRelease`） |
| 构建 | 逐工程 `tasks.build`（按 mode 解析），工程根或任务覆盖 `cwd` | 逐工程 `tasks.build`（按 mode 解析），**固定在仓库根（`project.repoPath`）执行** |
| 元数据 | `manifest.json`（`strategy:'project'`）、非 dev `history/<releaseId>.json` + `state/release-state-<mode>.json` | `release-info.json` + `manifest.json`（`strategy:'snapshot'`）、非 dev `history/` + `state/release-state-<mode>.json`；dev 只写 `manifest.json`/`release-info.json` |
| dev 模式 | 归档到 `devOutDir`；不检查脏仓；不写 history/状态；versioned 允许覆盖 | 共用 `outDir`；版本目录 `dev`、`current → dev`；全量发布；不检查脏仓；不写 history/状态 |
| `--bump` | 支持 `patch / minor / major`（见下） | **支持**（`a1e29b8`）：改写根 `package.json.releases[module]`（不自动 commit）并全量发布参与工程；`--dry-run` 仅预览；脏仓被拦工程不写 bump |
| `--dry-run` | 打印计划（含 bump 预览），不构建、不写文件 | 打印每模块 `projectId/module/version/versionDir/build/artifacts[{from,to,target}]`；不构建、不清空、不写状态、不需要 `--yes` |
| 失败语义 | 缺产物/为空 → `OUTPUT_MISSING`（或 `ARCHIVE_FAILED`）；默认跨工程继续，`--fail-fast` 遇首个构建/归档失败即停；`partial`/`failed`，退出 1 `RELEASE_FAILED` | 缺产物 → 该模块 `OUTPUT_MISSING`（不跳过）；构建失败 `BUILD_FAILED`；依赖失败 `DEPENDENCY_FAILED`；脏仓 `DIRTY_REPO`；默认其余继续，`--fail-fast` 提前停；`partial`/`failed`，退出 1 `RELEASE_FAILED` |

> **时间戳（2026-12-25 修复并格式化）**：所有持久化时间戳（`startedAt`/`createdAt`/`updatedAt`/`releasedAt` 等）统一为**本地可读时间** `YYYY-MM-DD HH:mm:ss`（如 `2026-12-25 14:49:47`），与 `releaseId` 的本地时间一致；`status` 的 `LAST BUILD` 显示 `YYYY-MM-DD HH:mm:ss（相对时间） <status>`（如 `2026-12-25 15:26:32（刚刚） succeeded`），表头注明本地时区 `UTC+08:00`。旧 UTC `…Z` / 带偏移 ISO 数据仍可读并换算。此前直接用 `toISOString()` 导致比本地“少 8 小时”。工具在 `src/time.ts`。

**`project` 策略细节（行为保持；manifest 显式写 `strategy: 'project'`）：**

- **版本与 `--bump`：** `--bump patch|minor|major` 先计算并（非 dry-run 时）应用版本升级：`release.version` 已固定的工程禁止 bump（`VERSION_PINNED`）；版本取自 `versions.json` 或 Node 工程 `package.json.version`，都没有 → `VERSION_MISSING`。升级会改写存在的 `versions.json`（保持短键/全限定键风格）与 Node 类工程的 `package.json.version`（不自动 git commit、不回滚）；仓库脏而被 `DIRTY_REPO` 拦下的工程跳过 bump。`--dry-run` 只打印 bump 预览。
- **脏仓：** 非 `dev` 模式且未 `--allow-dirty`：参与工程的所属仓库有未提交改动 → 该仓全部参与工程记 `DIRTY_REPO` 失败并跳过（不构建/不归档/不 bump）；`dev` 不检查。仓库信息（commit/branch/dirty）通过 `git -C <repo> rev-parse/status` 读取；非 git 目录记 `commit/branch: null, dirty: false`。
- **流程（按 `buildLayers(participants).flat()` 顺序）：** ① 被依赖失败影响 → `DEPENDENCY_FAILED`；② 非 dev 且 versioned 且版本目录已存在 → `VERSION_EXISTS`；③ 未 `--skip-build` → `runTask(project,'build',mode)`（不传 cwd → 任务级 `cwd/env/timeoutMs` 生效），失败 `BUILD_FAILED`；④ 产物暂存到 `.orkit/tmp/release-<releaseId>/<repo>__<project>/`：按 `outputs` 解析（`{mode}` 替换、dir/file/glob、`exclude`、`node_modules`/`.git` 隐式排除），写 `SHA256SUMS`；⑤ `rmSync` 目标目录后 `rename` 暂存目录到最终位置（versioned：`<releaseRoot>/<project.id>/<version>/`；flat：`<releaseRoot>/<project.id>/`）；⑥ versioned 更新 `<project.id>/current -> <version>`；⑦ 记录成功工程的 manifest 条目（`artifacts[].path` 在 versioned 相对 releaseRoot 为 `<project.id>/<version>/<rel>`，flat 为 `<project.id>/<rel>`）；⑧ 全部完成后写 `manifest.json`（先临时文件再 `rename`）；非 dev 写 `history/<releaseId>.json` 并合并 `release-state-<mode>.json`（`versions` 取旧值合并本次成功版本，更新 `releaseId`）。`finally` 清理 `tmp/release-<releaseId>/` 并释放 `release.lock`。
- **产物钩子（`afterRelease`）：** 全部工程归档后、manifest 写入前调用（`succeeded.length > 0`）；返回后重扫各成功工程归档目录（`<project>/<version>` 或 flat `<project>/`）、重写 `SHA256SUMS`、更新 `succeeded[].artifacts`；钩子抛错记 `HOOK_FAILED`（id `release.hooks.afterRelease`）并继续写 manifest（status 可能 partial）。
- **manifest v1 字段（`project`）：** `schemaVersion: 1`、`releaseId`（本地时间 `YYYYMMDD-HHmmss-<hex4>`）、`mode`、`strategy: 'project'`、`layout`、`createdAt`、`status: success|partial|failed`、`configHash: sha256:<hex>`、`versions`（仅成功工程：全限定 id → 版本）、`repos`（参与仓库：`{commit, branch, dirty}`）、`projects: [{ id, version, dir, current?, artifacts: [{path, size, sha256}] }]`、`failures: [{id, code, message}]`、`toolchain: { node }`。旧归档缺省 `strategy` 的 manifest 仍视为 `project`（`doctor`/`status` 兼容）。
- **归档布局（project）：**

```text
release/                         # dev: release-dev/；staging: release.modeDirs.staging 或 release-staging/
├── manifest.json
├── history/<releaseId>.json     # 仅非 dev
├── <project>/<version>/...      # versioned：产物 + SHA256SUMS
├── <project>/current -> <version>
└── <project>/...                # flat：无版本目录/current；非 dev 归档前先删除该工程旧目录
```

  `flat` 生产请谨慎（会覆盖并删除旧目录）；同一发布集不支持混用 flat 与 versioned。多仓同短 id 报 `ARCHIVE_KEY_DUPLICATE`。`--dry-run` 输出 `{ dryRun: true, mode, layout, releaseRoot, manifestHash, projects: [{ id, version, dir, build, outputs, target }], bumps }`。

**`snapshot` 策略细节（P0-4；2026-12-25 真实工作区整链实测通过）：**

> **⚠️ `outDir` 每次清空重建（仅打包目录除外），只能放生成物**：每次真实发布都会清空 `outDir` 再重建，**未在配置中声明的手工文件会被删除且不备份**；**唯一保留的是 `release.packOutDir`（默认 `<outDir>/packages`，即 `release/packages/`）及其下仅打包产物**。真实工作区试点（2026-12-25）中，旧 `release/` 内未在配置中声明的手工产物（说明文档、校验和、分发包、SQL 等）已因此丢失且未备份（详见 `requirements-baseline.md` 试点小节）。手工产物请移出 `outDir` 或声明为模块 artifact；迁移/重发前先整目录备份。此外，**增量发布只归档本次目标模块**，清空后非目标模块的旧目录不会保留（`release-info.modules`、`manifest.versions` 也只含本次目标/成功项），需要完整归档时用 `--force` 全量发布。

- **版本源与校验：** 根 `package.json` 的 `releases` 对象（模块键 → semver）。缺少根 `package.json` → `VERSION_MISSING`；解析失败/内容非对象 → `VERSION_SOURCE`（均 `ConfigError` 退出 2）；缺少 `releases`/非对象、模块缺失或非 semver → `VERSION_MISSING`。`release.module` 映射模块键（默认工程 id），同一发布集内模块键必须唯一（`SNAPSHOT_MODULE_DUPLICATE`）；每个启用工程必须声明至少一条 `release.artifacts`（`SNAPSHOT_ARTIFACTS_MISSING`）。
- **发布集判定顺序：** `--project` 显式指定（必须为启用工程）→ `mode === 'dev'` 全部启用工程 → `--force` 全部启用工程 → 版本 diff（`readReleaseState(workspace, mode)?.versions[qualifiedId] !== releases[module]`，或从未发布）。目标顺序沿用 `buildLayers(participants).flat()` 的拓扑顺序（受 `dependsOn` 约束）。
- **noop：** 目标为空时不发布：human 打印 `snapshot: 无模块需要发布（根 releases 版本较上次发布无变化）；可用 --force 全量发布`；JSON `data = { dryRun, strategy:'snapshot', mode, layout, releaseRoot, status:'noop', targets: [], projects: [], failures: [] }`；退出 0，不触碰 `outDir`，不需要 `--yes`。noop 判定在 dry-run 之前，因此无变化时 `--dry-run` 也返回 `status: 'noop'`。
- **dry-run：** `data = { dryRun:true, strategy:'snapshot', mode, layout, releaseRoot, status:'planned', targets: [{ projectId, module, version, versionDir, build, artifacts: [{from,to,target}] }] }`；`versionDir` 在 flat 下为 `null`，`dev` 模式恒为 `'dev'`，其余为模块版本；`build` 为解析后的 build 命令或 `'(未配置)'`/`'(skip-build)'`。不构建、不清空、不写状态、不需要 `--yes`；`outDir` 尚不存在时 human 输出额外提示。
- **清空确认：** 在 noop/dry-run 之后、任何构建之前检查：`outDir` 存在且存在可清空内容（`packOutDir` 之外）且未 `--yes` → `UsageError`（退出 2），提示加 `--yes` 或先 `--dry-run`。首次发布（`outDir` 不存在/为空/只有仅打包目录）无需 `--yes`；**`--yes` 确认的是整个 `outDir` 的清空重建（保留 `packOutDir`）**，不只是本次模块目录。
- **脏仓：** 非 `dev` 且未 `--allow-dirty`：按目标工程逐个检查所属仓库；脏仓工程的每个目标记 `DIRTY_REPO` 失败并跳过（`dev` 不检查）。随后 `acquireLock(.orkit/locks/release.lock)`，`rmSync(outDir)` + 重建空目录。
- **构建与归档（逐目标工程，拓扑顺序）：** 被依赖失败影响 → `DEPENDENCY_FAILED`；未 `--skip-build` → `resolveCommand(project,'build',mode)` 为空记 `BUILD_FAILED`，否则 `runTask(workspace, project, 'build', mode, { cwd: project.repoPath, … })`（**重定向到仓库根**，调用方 cwd 优先于任务覆盖的 `cwd`；任务级 `env`/`timeoutMs` 仍生效），失败/抛错 `BUILD_FAILED`；按 `release.artifacts[]` 逐条解析来源并拷贝，单条失败使该模块记 `OUTPUT_MISSING`（消息以「产物」开头：产物不存在/无匹配）或 `ARCHIVE_FAILED`，该模块记为失败并停止处理其剩余规则。`--fail-fast` 时在循环内 `break`（已成功的保留）。
- **产物解析规则（`release.artifacts[]`）：** `from` 相对**仓库根**（`project.repoPath`）：字符串做 `{mode}` 替换；按模式对象取 `from[mode] ?? from.prod`。不含 `*` 时路径必须存在（文件或目录）；含 `*` 时**仅支持基名通配**（如 `client-sdk-*.jar`）：读 dirname 下文件名，用 `* → .*` 的正则匹配基名，按 `exclude` 子串过滤文件名，字典序排序取**最大**者；无匹配视为产物不存在。`exclude` 只作用于通配文件名筛选，不作用于目录递归内容。`to` 相对 `outDir`；`to` 以 `/` 结尾或 `path.extname(to) === ''` 视为目录型，否则为文件型。
- **落盘布局（`copySnapshotArtifact`）：**
  - `versioned`（`layout === 'versioned'`）：目录型 `to` → `<outDir>/<to>/<version>/...`，`current` 建在 `<outDir>/<to>/current -> <version>`；文件型 `to`（如 `jar/app.jar`）→ `<outDir>/<to目录>/<version>/<文件名>`，`current` 在 `<outDir>/<to目录>/current`；文件源 + 目录型 `to` → `<to>/<version>/<basename src>`。`version` = `mode === 'dev' ? 'dev' : 根 releases[module]`。`current` 软链以相对版本名创建（`symlinkSync(version, link)`），先删旧链接。`manifest.projects[].current` 记录**第一条产生 current 的 artifact 的链接相对 outDir 路径**（如 `web/<app>/current`、`jar/current`）。
  - `flat`：目录源 → `<outDir>/<to>`；文件源 + 目录型 `to` → `<outDir>/<to>/<basename src>`；文件源 + 文件型 `to` → `<outDir>/<to>`；无版本目录、无 `current`。已实现但**无单测、无 CLI e2e**。
- **元数据：** `release-info.json`（`atomicWriteJson`，先写）`{ schemaVersion: 1, releasedAt, mode, versioned: layout === 'versioned', modules: { <模块键>: 根 releases 版本或 null } }`，`modules` 仅含本次发布集（targets）的模块键（含失败/脏仓目标；`dev` 也记根 releases 版本）。`manifest.json`（`strategy:'snapshot'`）字段同 project 策略的公共部分：`schemaVersion:1`、`releaseId`、`mode`、`strategy`、`layout`、`createdAt`、`status`、`configHash`、`versions`（仅成功工程，全限定 id → 模块版本）、`repos`、`projects[].artifacts[].path`（相对 `outDir`，按路径排序）、`failures`、`toolchain`。**非 dev**：再写 `history/<releaseId>.json` 并合并 `state/release-state-<mode>.json`（保留旧 versions 中其它模块，写入本次成功版本，`releaseId`）。**dev**：不写 history/状态，结束时提示 `dev 产物已写入共享 outDir（版本目录 dev）；正式发布请再执行一次 prod 模式（--yes）刷新 current 与状态`。
- **dev 模式与恢复：** 全部启用工程为目标、共用 `outDir`、版本目录 `dev`、`current -> dev`、`release-info.mode=dev`、`modules` 仍记根 releases 版本；不检查脏仓；不写 history 与 `release-state-dev.json`，prod 状态不变；**会覆盖共享 `outDir`**。由于 dev 不更新发布状态，若随后 prod 没有版本变化会被判 noop、不会自动把 `current` 恢复为 prod 版本；需要 `--force` 重新发布 prod（试点即以 `--mode=prod --force --allow-dirty --yes` 恢复 prod）。正式发布前建议先跑 prod，或恢复时带 `--force`。
- **失败与输出：** 缺产物/为空 → `OUTPUT_MISSING`（默认失败）；构建/归档失败按上述错误码；`manifest` 始终写出（即使全失败，`status: 'failed'`、`versions: {}`、`projects: []`），`release-info.json` 同样写出（`outDir` 已被清空重建）。`status = failures.length === 0 ? 'success' : succeeded.length > 0 ? 'partial' : 'failed'`。JSON 真实运行成功/部分成功时 `{ ok: true, command: 'release', data: { releaseId, strategy: 'snapshot', mode, layout, status, releaseRoot, manifestPath, releaseInfoPath, projects, failures, dryRun: false, bumps? } }`；有失败时 `ok: false`、退出 1、`error: { code: 'RELEASE_FAILED', message, details: failures }`（不输出 `data`）。**`--bump`（`a1e29b8` 起支持）**：对参与工程按 semver 数值段递增并改写根 `package.json.releases[module]`（不自动 commit），bump 时 targets = 全部参与工程、不再走版本 diff；`bumps` 为 `[{projectId,module,from,to}]`；`--dry-run` 仅预览（targets 带 `previousVersion/version/bumped`）；脏仓被 `DIRTY_REPO` 拦截的工程不写 bump；`--mode=dev` 允许 bump（产物目录仍 `dev`、不写 state/history）；非法值 `UsageError`；`--pack-only` 与 `--bump` 互斥。缺根版本源/模块版本 → `ConfigError`（退出 2）。
- **发布交互（TTY，逐模块；`a1e29b8` 引入、2026-12-25 二次修订）：** 仅 `stdin.isTTY && stdout.isTTY` 且非 `--json` / `CI` / `--no-prompt`、未显式 `--bump`/`--pack-only` 时，`release` 先显示版本预览与**顶层菜单**（`1) 逐模块选择…` 默认 / `2–4) 全部模块统一 patch|minor|major` / `5) 不升版本` / `6) 仅打包` / `7) 取消发布`）；选 1 进入**逐模块矩阵**：每行 `模块 当前版本 → 升级后版本 [级别]`，`↑`/`↓` 选模块，`1` patch / `2` minor / `3` major / `0` 不升作用于高亮行（**不同模块可不同级别**），`p` 仅打包，`Enter` 确认，`q`/`Esc` 取消；`release.version` 固定者不可设级别。选中级别自动改写版本文件（不 commit）；**只有设了级别的模块被升版并进入本次发布集**（snapshot `targets = bumpedIds ∪ 版本 diff 命中项`；`--force`/`--project`/`dev` 仍全量；project 本次 participants = 被选升级工程）；全部不升 = 原「不升版本」行为。取消（顶层 7 / 矩阵 q / Ctrl+C）→ 退出 130、`RELEASE_CANCELLED`、不改文件。snapshot 非空 `outDir` 且无 `--yes` 时在版本选择后 `[y/N]` 确认清空（回车/N 取消 130，不写 bump；y 继续）；非交互仍需 `--yes`；`--dry-run` 与仅打包不询问。`--yes` 只确认清空、不跳过菜单。`--bump` 非交互仍对全部参与模块统一级别；无键盘 IO 回退文本问答。
- **仅打包 `--pack-only`（`a1e29b8`；两策略均可用；交互顶层选 6 / 矩阵 `p` 等价）：** 不读/不校验/不要求版本、不写版本文件、不写 `release-state`/`history`/`release-info.json`、不改任何 `current`、不触碰正式发布产物、不做脏仓检查；仅写 `<release.packOutDir>/<releaseId>/`（默认 `release/packages/<releaseId>/`，与正式发布共用 `release/` 根，正式发布清空时保留）；仍构建（`tasks.build[mode]`，snapshot 仓库根 cwd、project 默认 cwd；`--skip-build` 可跳过）；flat 产物 → 默认 `release/packages/<releaseId>/` 或 `--pack-dir <dir>`：project 用 `stageOutputs` 到 `<packDir>/<project.id>/…`（无 SHA256SUMS 文件），snapshot 按 `release.artifacts` 平铺 `<packDir>/<to>`；写 `<packDir>/manifest.json`（`packOnly:true`、`strategy`、`mode`、`projects[].artifacts[{path,size,sha256}]`，**无 versions/layout/current**）；失败语义同 release（partial/failed 仍写 manifest、退出 1）；拒绝工作区根/outDir/devOutDir 作打包目录；非空自定义 pack-dir 需 `--yes`（不交互确认）；与 `--bump` 互斥；`--force` 无意义；默认 `release/packages/` **未自动加入 `.gitignore`**。`--dry-run` 只给计划、不建目录不构建（`to` 模板渲染预览；钩子不调用）。
- **未做/限制：** `--overwrite` 不适用（每次清空）；无 `--allow-missing-artifact`；`exclude` 仅通配文件名；`from` 通配仅基名 `*`；`flat` 无单测/无 CLI e2e；真实工作区未单独实跑单模块版本增量与缺产物 partial（由 fixture 集成测试覆盖）；`release:pack`/`--skip-build` 未在真实工作区单独实跑；`--bump` 不保留 prerelease 后缀、不自动 commit/tag、不从 git tag/CI 取版本；交互仅 TTY；仅打包默认位于 `release/` 内，随 `release/` 被忽略；模板/钩子边界见 §4.8 与 D-041。

**版本事实源与发布集（汇总）：**

- `project` 策略：版本源 `release.version` > `versions.json` > Node 工程 `package.json.version`；`dev` 发布到 `devOutDir`，非 dev 发布到 `outDir`/`modeDirs`；发布集是全部启用工程（或 `--project`），不是版本 diff；重复发布同版本会因 `VERSION_EXISTS` 被拒（需升版本）。
- `snapshot` 策略：版本源只有根 `package.json.releases`；发布集是版本 diff（或 `--force`/`--project`/dev 全量）；`.orkit/state/release-state-<mode>.json` 记录上次成功发布版本用于 diff；`versions.json` 不参与 snapshot。
- `[待定]` git tag 作为版本源、`release group`（O-1）、`release gc`/`keep` 清理、回滚命令均未实现。`versions.json` 的短键/全限定键与多仓全限定要求见 §4.2。

### 4.9 部署

> **现状：** `deploy` / `rollback` 执行器**未实现**（后置到 0.4.0/P1）。0.3.0 交付的只有 **`orkit nginx` 配置生成器（P0-5，2026-12-24）**：按配置渲染同源部署的 nginx `server` 配置，默认写 `deploy/nginx.conf`。它**只生成配置**——不构建、不发布、不同步到服务器、不执行 `nginx -t` 或 reload、不改 `.orkit` 状态、不修改 `current`、不部署/回滚；生成器按配置原样渲染，不判断路由是否仍在使用。

**配置字段（`types.ts` / `config.ts` 实际校验）：**

| 位置 | 字段 | 说明 / 默认 / 校验 |
| --- | --- | --- |
| 顶层 `nginx`（可省） | `webRoot` | **必填**（声明了 `nginx` 段时）：服务器静态资源根目录，绝对路径且不含 `..`；否则 `NGINX_CONFIG` |
| | `listen` | 默认 `80`；1–65535 整数 |
| | `serverName` | 默认 `_`；非空字符串 |
| | `apiUpstream` | 可选；配置后生成 API 代理（如 `http://127.0.0.1:9005`）；非空字符串 |
| | `apiPrefix` | 默认 `/api`；非空；渲染时规整为 `/api/`（去首尾斜杠再包 `/…/`），转发时移除该前缀 |
| | `directProxyPrefixes` | 字符串数组（项非空）；每项渲染一个保留原始路径的直连 `location`；仅配置 `apiUpstream` 时输出 |
| | `clientMaxBodySize` | 默认 `100m`；非空；仅配置 `apiUpstream` 时输出 `client_max_body_size` |
| | `proxyReadTimeoutSeconds` | 默认 `600`；正整数（秒）；API 与直连代理的 `proxy_send_timeout`/`proxy_read_timeout` |
| | `websocketRoutes[]` | 数组；条目 `path`、`upstream` 必填（非空），`stripPrefix?` 布尔默认 `true`，`readTimeoutSeconds?` 正整数默认 `3600`，`accessLog?` 布尔默认 `false`（`false` 时输出 `access_log off;`，`true` 不写） |
| 顶层 `release.layout` | `layout` | nginx 布局默认取 `release.layout`（默认 `versioned`）；`--layout` 可覆盖；只读这一项，与 `release.strategy` 无关 |
| `projects.<id>.runtime` | `role` | `master`（基座，唯一）或 `micro`（微应用）；nginx 只用这两种角色 |
| | `entryPrefix` | 微应用必填；`/` 开头、不以 `/` 结尾；全局唯一；渲染为 `location ^~ <entryPrefix>/` |
| | `webDir` | 服务器 `webRoot` 下的静态目录名（安全相对路径，无 `..`，`PROJECT_WEB_DIR`）；基座/微应用均可用；`versioned` 下实际指向 `<webRoot>/<webDir>/current` |
| | `entryPath`/`entryProject`/`port`/`health` | 不参与 nginx 渲染（`entryPath`/`entryProject` 用于 dev 地址表与 `micro plan`） |

**CLI：**

```text
orkit nginx [--web-root <abs>] [--layout flat|versioned] [--listen <port>]
             [--server-name <name>] [--out <path>] [--stdout] [--json]
```

| 参数 | 行为 |
| --- | --- |
| `--web-root <abs>` | 覆盖 `nginx.webRoot`（整段 `nginx` 省略时必须提供）；须为绝对路径且不含 `..`，否则 `ConfigError NGINX_CONFIG` |
| `--layout flat\|versioned` | 覆盖布局；其他值 `UsageError`（退出 2） |
| `--listen <port>` | 覆盖 `nginx.listen`；须为 1–65535 整数，否则 `UsageError` |
| `--server-name <name>` | 覆盖 `nginx.serverName` |
| `--out <path>` | 相对工作区根或绝对路径；默认 `deploy/nginx.conf`；父目录自动创建 |
| `--stdout` | 只把配置文本写到 stdout，不写文件；告警走 stderr；忽略 `--json` 包装（`streamed`） |
| `--json` | 非 `--stdout` 时 `data = { stdout:false, out, outPath, layout, webRoot, listen, serverName, microApps }`（`microApps` 为 `role=micro` 工程数）；`listen`/`serverName` 回显生效值（CLI 覆盖或配置/默认） |

**渲染规则（`deploy/nginx.ts#renderNginxConf`，纯函数，顺序即输出顺序）：**

1. **3 行头注释：** `# 由 orkit nginx 自动生成于 <ISO>`、`# 布局: versioned（发布/回滚 = 切换各目录下的 current 软链，本文件与 entry 前缀不变）` 或 `# 布局: flat（覆盖式部署）`、`# 重新生成: orkit nginx（参数见 --help）。请勿手工改写本文件的生成段。`
2. `server { listen <listen>; server_name <serverName>; … }`（默认 80 / `_`）。
3. **API 代理（仅配置 `apiUpstream` 时）：** 先输出 `client_max_body_size <clientMaxBodySize ?? '100m'>;`；`location ^~ <apiPrefix 规整为 /api/> { proxy_pass <upstream 去尾斜杠>/; … }`（去掉前缀转发）；`directProxyPrefixes` 每项 `location ^~ <prefix 规整为 /xxx/> { proxy_pass <upstream 去尾斜杠>; … }`（保留原始路径）。两块都附加公共代理头：`proxy_http_version 1.1`、`Host $host`、`X-Real-IP $remote_addr`、`X-Forwarded-For $proxy_add_x_forwarded_for`、`X-Forwarded-Proto $scheme`、`proxy_buffering off`、`proxy_request_buffering off`、`proxy_connect_timeout 30s`、`proxy_send_timeout`/`proxy_read_timeout` 取 `proxyReadTimeoutSeconds`（默认 600）。
4. **WebSocket（按 `websocketRoutes` 声明顺序，与 `apiUpstream` 无关）：** `location ^~ <path 规整>`；`stripPrefix` 默认 `true` → `proxy_pass <upstream 去尾斜杠>/;`（剥离前缀），`false` → `proxy_pass <upstream 去尾斜杠>;`（保留原始路径）；公共代理头（读超时取 `readTimeoutSeconds ?? 3600`）+ `proxy_set_header Upgrade $http_upgrade;` + `proxy_set_header Connection "upgrade";` + `proxy_buffering off;` + `access_log off;`（`accessLog !== true` 时）。
5. **基座（`role=master`）：** 无 master → `ConfigError MICRO_MASTER_MISSING`（退出 2）；取唯一个 master 固定渲染在前；`webDir` 缺省用工程 id，并输出 `# NOTE: 基座工程 "<id>" 未配置 runtime.webDir，已用工程 id "<id>" 作为目录名`；输出 `# 主应用（基座）：<id>`、`root <webRoot>/<webDir>[/current]`、`location / { try_files $uri $uri/ /index.html; }`、`location = /index.html { add_header Cache-Control "no-cache"; }`。
6. **微应用（`role=micro`，按 `projects` 声明顺序）：** 缺 `entryPrefix` 跳过；缺 `runtime.webDir` 输出 `# NOTE: 微应用 "<id>" 未配置 runtime.webDir，已跳过其 location 规则` 并跳过（不生成 location，不算错误）；否则输出 `# 微前端：<id>（<entryPrefix>/ → <webDir>[/current]）`、`location ^~ <entryPrefix>/ { alias <webRoot>/<webDir>[/current]/; try_files $uri $uri/ <entryPrefix>/index.html; }`、`location = <entryPrefix>/index.html { alias <webRoot>/<webDir>[/current]/index.html; add_header Cache-Control "no-cache"; }`。
7. **静态资源长缓存（末尾）：** `location ~* \.(?:js|css|woff2?|ttf|png|jpe?g|gif|svg|ico|webp)$ { expires 30d; add_header Cache-Control "public, immutable"; }`（仅对文件名带 hash 的产物安全；微应用 `^~` 前缀优先于该正则）。

**布局语义：** `versioned` → 基座 `root …/current`、微应用 `alias …/current/`；发布/回滚只切各目录的 `current` 软链，nginx 配置与 entry 前缀不变。`flat` → 直接 `<webRoot>/<webDir>`（覆盖式部署，不带 `current`）。`--layout` 只决定生成内容，实际服务器目录布局要与发布时的 `release.layout` 一致。

**与 micro-devkit `devkit-nginx` 的对照及试点（2026-12-25）：**

- 迁移前参数下（含 WebSocket 路由）：`node ../micro-devkit/bin/nginx.mjs --stdout` 与等价原生配置下 `orkit nginx --stdout` 行数一致，**第 4 行起正文逐字节一致**，仅头注释的工具名（`micro-devkit devkit-nginx` vs `orkit nginx`）与生成时间戳不同。
- 试点确认一条 WebSocket 路由已由独立项目自行代理，原配置中的 `websocketRoutes` 属于拆分残留，已从试点工作区原生配置移除并重新生成 `deploy/nginx.conf`：生成内容含全部微应用 location、`/api/` 去前缀、直连前缀透传、root 指向 `current`；与 micro-devkit 旧输出的 diff 仅头注释工具名/时间戳 + 删除的 WS 块。
- **未执行：** 同步服务器、`nginx -t`、reload、部署（本机未安装 nginx）；若日后仍需该路径反代，须显式加回 `websocketRoutes` 并重新生成。改 `nginx`/`runtime.webDir`/`entryPrefix`/`release.layout` 后必须重跑 `orkit nginx`。

**⏳ 部署执行器（规划，未实现）：** 本工具的长期边界是「生成可部署物 + 期望状态描述 + 记录实际状态」，远端执行由部署适配器完成。目标适配器（P1）：`static-nginx`（生成/同步 nginx 配置，静态目录指向 `current`）、`systemd-jar`（生成 unit、推送 jar、重启服务）、`docker-compose`（生成 compose 与镜像引用，O-4 待定是否构建镜像）。幂等（以产物哈希 + releaseId 判断）、部署前记录当前 releaseId、失败保留现场不自动回滚（需 `deploy rollback`）、`state/deploy-state.json`、远端 manifest/版本标记、`logs/deploy/`、`locks/deploy.<target>.lock` 均为规划内容；当前**没有** `deploy`、`rollback`、`static-nginx` 同步、`systemd-jar`、`docker-compose` 实现，`deploy` 配置字段不参与任何行为。

### 4.10 运行期状态与可观测性

**已实现：**

- **`status`（工程总览）：** `orkit status [--project <id...>] [--mode <name>] [--json]`；列 `PROJECT / KIND / VERSION / LAST BUILD / INSTANCE / RELEASE / DEPLOY`。`VERSION` 来自 `resolveVersion`；`LAST BUILD` 读 `state/tasks/<qualifiedId>:build.json`（显示 startedAt + status；JSON 给 `status/startedAt/durationMs/logFile`）；`INSTANCE` 优先 `instances.json`（`:port health (source)`，source 为 `dev` 或 `start`，旧记录缺省 `dev`），否则 `ports.json` 租约（source=`lease`），否则 `-`；`RELEASE` 取目标 mode 的 `manifest.json` 中 `projects[].id === qualifiedId` 的版本，缺失时回退读 `<releaseRoot>/<project.id>/current` 软链目标；`DEPLOY` 恒 `-`（部署未实现）。`--mode` 决定读取哪个归档根（默认 `prod`）；snapshot 归档在 `outDir`。`--json` 的 `data = { workspace, mode, release: { releaseId, mode, status, createdAt } | null, projects: [{ projectId, kind, version, lastBuild, instance: { port, health, pid, source } | null, release, deploy }] }`。注意 `--project` 对 `status` 只做精确/短 id 精确匹配，不报错也不做依赖闭包。
- **健康检查（已实现，`health.ts`）：** `http`/`tcp`/`exec` 与 `--no-health` 语义、`healthPolicy.intervalMs/timeoutMs`、默认策略见 §4.7；`dev` 与 `start` 共用同一门禁，但 `isAlive` 分别为子进程退出检测与 pid 存活检测；**不落盘**健康历史（无 `state/health.json`、无 `logs/runtime/`）。
- **地址表与 `micro plan`：** 见 §4.7（`dev` 地址表 7 列；`micro plan` 只读 `APP/ROLE/DIR/COMMAND/PLANNED/LIVE/ENTRY`）。
- **日志：** 本地分类落盘：`.orkit/logs/dev/`、`logs/start/`、`logs/<task>/`（build/install/stop 等经 `runTask`）；每次启动/任务覆盖写，无轮转/保留策略；`dev` 同时聚合到终端，`start` 只落盘。部署/远端日志未实现。
- **`--json` 与退出码：** 已实现的 12 个命令（`plan`、`install`、`build`、`dev`、`start`、`stop`、`restart`、`status`、`micro plan`、`nginx`、`release`、`doctor`）全部支持 `--json`；人类日志写 stdout，`--json` 时写 stderr，stdout 只有 JSON；`dev --json` 在就绪后先输出一次地址 JSON 再继续常驻（`streamed`）；`nginx --stdout` 只输出配置文本（告警走 stderr，忽略 `--json`）。成功 `{ ok: true, command, data }`；失败 `{ ok: false, command, error: { code, message, details? } }`（`release` 失败时只有 `error` 无 `data`）。退出码：`0` 成功（含幂等/跳过/noop/`already-running`/`not-running`）；`1` 执行失败（构建/安装/发布/启动/停止/健康检查/体检有问题；`LOCKED` 等 `ExecutionError`）；`2` 用法或配置/校验错误（`UsageError`/`ConfigError`）；`130` `dev` 被 Ctrl+C 中断。稳定错误码示例：`CONFIG_INVALID`、`BUILD_FAILED`、`INSTALL_FAILED`、`RELEASE_FAILED`、`START_FAILED`、`STOP_FAILED`、`DOCTOR_ISSUES`、`PORT_CONFLICT`、`PORT_EXHAUSTED`、`HEALTH_TIMEOUT`、`DEV_EXITED`、`LOCKED`、`USAGE`。
- **可观测性现状：** `-v/--verbose`（展开细节，如哈希、跳过原因）、`-q/--quiet`；任务耗时/退出码/日志路径落在 `state/tasks/` 与 `state/install/`；`plan --json` 含 `graphHash`、`manifestHash`；`release --dry-run --json` 含计划。**没有**缓存命中率、结构化事件流、统一运行视图、部署漂移、远端状态。

**⏳ 规划（未实现）：** `state/health.json` 健康历史；`instances.json` 与部署实例的统一运行期视图；`logs` 命令与日志保留策略；`--json` 事件流（任务开始/结束、缓存命中、部署切换）；`deploy`/`rollback` 状态记录；远端日志定位。

### 4.11 体检与自愈（Doctor）

**实际检查项（`commands/doctor.ts`；默认只读）：**

| 类别 | 检查项（实际） | 级别 | `--fix`/`--fix=L1` 行为 |
| --- | --- | --- | --- |
| 配置 | `loadWorkspace` 可加载；旧字段/遗留告警逐条列出 | OK / 加载失败直接退出 2（不产出体检表）；告警 WARN | 不修复 |
| 版本 | 每个 `release.enabled !== false` 的工程：`resolveVersion` 为空 | WARN（`release` 会失败） | 不修复；未启用工程跳过 |
| 构建命令 | 每个工程 `resolveCommand(project,'build','prod')`：无命令时启用工程 ERROR、未启用工程 WARN；有命令 OK（显示命令） | ERROR/WARN/OK | 不修复 |
| 工程目录 | `project.absRoot` 是否存在（一般加载期已拦截） | ERROR | 不修复 |
| `.gitignore` | 仅当工作区根存在 `.git`：要求包含 `.orkit`（stateRoot 相对路径）、`release.outDir`、`release.devOutDir`（按去尾斜杠后的行匹配） | 缺失 WARN | 不修复（不改 `.gitignore`）；`modeDirs` 不检查 |
| 端口租约 | `ports.json` 每条：pid 为空/已退出 → 陈旧租约 WARN（fixable）；pid 存活且端口不可绑定 → OK「由进程 pid 监听」；pid 存活但端口当前可绑定 → WARN「租约指向端口，但当前无人监听」（**不自动清理**） | WARN/OK | L1 删除 pid 已退出的租约条目并写回 `ports.json` |
| 实例记录 | `instances.json` 每条：pid 为空/已退出 → 失效 WARN（fixable） | WARN | L1 删除失效记录并写回 `instances.json`（不做身份校验） |
| 陈旧锁 | `.orkit/locks/*.lock`：内容不可读或持有 pid 已退出 → `陈旧锁: <name>` WARN；pid 存活 → OK | WARN/OK | L1 `rmSync` 删除陈旧锁 |
| tmp 残留 | `.orkit/tmp/` 下每个条目 → `临时目录残留` WARN | WARN | L1 递归删除该目录下**所有**条目 |
| 归档（目标 mode） | 目标归档根无 `manifest.json` → 不检查；旧格式（`schemaVersion !== 1` 或缺少 `repos`/`layout`）→ WARN「旧格式，跳过归档校验」；正常 → OK「发布清单 <releaseId>（<status>）」；逐个 `projects[].artifacts[]`：文件缺失 → ERROR；大小不符 → ERROR；sha256 不符 → ERROR；`layout === 'versioned'` 时校验 `current` 软链目标等于 `project.version`，不等/缺失 → WARN | OK/WARN/ERROR | 不修复归档（无重建软链） |

**归档 `current` 校验（含 snapshot 修复，2026-12-25）：** `project` 布局按 `<releaseRoot>/<工程短 id>/current` 读取软链；`snapshot` 布局在 `manifest.strategy === 'snapshot' && project.current` 时改用 `path.resolve(releaseRoot, project.current)`（manifest 记录的第一条产物 `current` 相对 `outDir` 路径，如 `web/<app>/current`、`jar/current`、`sdk/current`）。修复前硬编码短 id 路径，只适配 project 布局，对 snapshot 归档误报多个 `current` WARN（路径偶合的 `sdk` 除外）；修复后加 fixture 快照多工程 `current` 回归校验，`pnpm test` 105/105，试点工作区 `pnpm run doctor` 体检通过（0 错误 0 警告）。旧 manifest 缺省 `strategy` 仍按 project 处理。

**修复分级（实际）：**

- **L0 只读（默认）：** 任何 `orkit doctor` 不传 `--fix`；只报告。
- **L1 安全清理（已实现）：** `--fix` 或 `--fix=L1`：清理 pid 已退出的端口租约、失效实例记录、陈旧 `.lock`、`.orkit/tmp/*`；不杀进程、不改 git、不重建归档/软链/缓存。清理后本次检查项仍保留为 WARN 并标 `fixed: true`（`（已修复）`），退出码仍为 1（只要本次运行发现过问题）。
- **L2 状态重建（⏳ 未实现）：** 目标是重建索引、重建 `current` 软链、重新生成图/任务记录等。当前 `--fix=L2` 直接 `UsageError`（退出 2，提示目前只支持 L1）。`--fix=<其它值>` 在 CLI 层被当作 L1。
- **L3 破坏性（⏳ 未实现）：** 杀进程、删版本目录、强制解锁，需要 `--force` + 明确目标；当前 `--force` 被 CLI 解析并传入，但 `doctor` 未使用（无任何 L3 行为，也无需 `--force`）。

**输出与退出码（实际）：** 人类模式每条 `OK/WARN/ERR` + 消息 + `（已修复）`，最后 `体检通过` 或 `体检完成: N 个错误 / M 个警告`；`--json` 输出 `data = { healthy, counts: { ok, warn, error }, checks: [{ id, level, message, fixable?, fixed? }] }`，有问题时 `ok: false`、`error.code = 'DOCTOR_ISSUES'`。退出码：`0` 健康；`1` 有问题（即使已修复也仍为 1）；`2` 用法/配置错误（如 `--fix=L2`、配置加载失败）。默认不杀未知进程；`doctor` 不探测未知端口、不读外部注册表，只读 `.orkit/state/ports.json` 与 `instances.json`。

**目标检查矩阵（⏳ 规划/未实现）：**

| 类别 | 规划检查项 | 目标行为 / 修复级别 |
| --- | --- | --- |
| 仓库 | 多仓缺失、ref 漂移；单仓 detached/dirty/分支状态；submodule | 报告；不碰 git |
| 工具链 | Node/JDK/Maven 版本、锁文件漂移 | 报告；不自动修复 |
| 运行期 | 四态健康、僵尸监听、进程身份校验 | 报告 / L3 清理（需明确目标与 `--force`） |
| 缓存 | 索引与文件不一致、损坏条目、超限 | ⏳ Phase 1 缓存落地后：删除损坏条目 / GC |
| 归档 | 重建 `current` 软链、修复旧 manifest | L1/L2（当前仅报告，不修） |
| 部署 | 本地期望 vs 远端实际版本漂移 | 报告；提示重新部署（部署执行器落地后） |
| 资源 | 磁盘空间、临时目录残留 | 报告；L1 清 tmp（tmp 清理已实现） |

**未做/限制：** 不检查仓库/dirty/ref、工具链版本、锁文件漂移、缓存、部署、资源；不重建软链/索引；不杀进程；`--force` 无效；`doctor --mode=dev` 对 snapshot 归档仍按 `resolveReleaseRoot` 的 dev 目录（`devOutDir`）查找，而 snapshot 的 dev 归档实际在共享 `outDir`（使用 `--mode=dev` 体检 snapshot dev 归档时读不到 manifest，按无归档跳过）——这是已知实现细节，正常发布体检使用 prod。

## 5. 扩展与自由度

### 5.1 新增一个工程（0.3.0 实际流程）

**目标：不改核心代码，只加声明（必要时加少量配置）。**

1. 确认 repo 已在清单中：单仓默认 `self: { path: '.' }` 无需声明；多仓需在 `repos` 中登记且目录已存在（`managed: true` 仅跳过目录存在性检查；当前没有 clone）。
2. 在 `projects` 中新增条目：`root`（相对仓库根、目录已存在）、`kind`（`vite-app` / `maven-module` / `node-lib` / `script` 之一）；需要时写 `repo` 或全限定键 `repoId/projectId`。
3. 按需声明 `dependsOn`（构建/发布顺序）与 `runtimeDependsOn`（`dev` 分层/`start` 闭包）。
4. 检查默认 `outputs` 是否合适（`vite-app`/`node-lib` 默认 `dist/`、`maven-module` 默认 `target/*.jar`）；`script` 必须显式声明 `inputs` 与 `outputs`。
5. 若适配器默认命令不适用，覆盖 `tasks.build`/`tasks.install`/`tasks.dev`/`tasks.start`/`tasks.stop`（或 `TaskOverrideObject` 的 `cwd`/`env`/`timeoutMs`）。
6. 需要 `dev`/`start` 时声明 `runtime`（端口 `fixed`/`preferred`/`range`、`health`/`healthPolicy`、`basePath`）；微前端工程加 `role`、`entryPrefix`/`entryPath`/`entryProject`、`webDir`。
7. 需要发布时配置 `release`：`project` 策略用版本源 + `enabled`；`snapshot` 策略需 `release.module` 与 `release.artifacts`，并在根 `package.json.releases` 加模块版本。需要 nginx 时配置顶层 `nginx` 与 `runtime.webDir`。
8. 运行 `orkit plan` / `orkit doctor` 验证图、命令与配置；运行 `build`、`dev`/`start`、`release`、`nginx` 验证实际链路。`init`/`scaffold` 未实现，没有骨架生成或自动登记。

**单仓与多仓的差异：** 单仓新增工程只改清单与目录，不涉及仓库获取；多仓需先在 `repos` 中登记仓库（目录已存在或稍后由外部工具 clone），再声明工程。

**验收（0.3.0 可用标准）：** `plan` 能看到正确拓扑；`build` 能产出声明的 outputs；`dev`/`start` 能分配端口并健康启动（应用需读取 `PORT` 或使用 `./dev` helper）；`release` 按策略产出归档与元数据；`doctor` 通过。

### 5.2 新增一种语言/工具

> ⏳ **规划/未实现（截至 0.3.0-beta.1）**：当前没有可注册的插件化 `LanguageAdapter` 接口/适配器 SDK。内置 4 种 kind 在 `adapters.ts` 中硬编码为 `defaultInputs` / `defaultLockfiles` / `defaultOutputs` / `defaultCommand` 四张 switch 表；`types.ts` 的 `Kind` 是字面量联合，`config.ts` 的 `REGISTERED_KINDS` 固定为 `['vite-app','maven-module','node-lib','script']`。**当前新增语言的可行路径**：① 临时用 `kind: 'script'` + 显式 `inputs`/`outputs` + `tasks.*` 任意 shell 命令；或 ② 改源码：`types.ts`（Kind）、`adapters.ts`（默认表 + `ADAPTER_VERSION` 变更）、`config.ts`（`REGISTERED_KINDS`）并补测试。下面的接口是 Phase 2+ 目标设计，尚未落地。

```ts
// ⏳ 目标设计（未实现）
interface LanguageAdapter {
  id: string
  version: string

  /** 识别一个目录是否属于本适配器，返回工程描述 */
  detect(ctx: DetectContext): Promise<ProjectDescriptor[] | null>

  /** 工具链指纹，参与缓存 key */
  toolchainFingerprint(project: ProjectDescriptor): Promise<string>

  /** 生成默认任务（命令、输入、输出、缓存策略） */
  resolveTasks(project: ProjectDescriptor): Promise<TaskSpec[]>

  /** 可选：推断依赖（package.json、pom、import 等） */
  inferDependencies?(project: ProjectDescriptor): Promise<DependencyRef[]>
}
```

**可选能力接口（规划，均未实现）：**

- `DevCapable`：自定义启动命令、健康检查、端口注入方式（当前端口注入固定为 `PORT`/`ORKIT_SERVICES` 约定）。
- `ReleaseCapable`：产物收集、版本读取（当前由 `outputs` 与 `release.version`/`versions.json`/`package.json`、`release.artifacts` 声明驱动）。
- `DeployCapable`：部署描述生成（当前只有内置 nginx 渲染器）。
- `TaskEngineAdapter`：把仓内任务图委托给 turbo/nx/moon，返回任务与缓存结果（未实现）。

**边界（规划原则）：** 适配器只描述「这个工程怎么构建/运行」，不决定工作区级顺序、发布集、部署目标；不得直接写 `.orkit/state`，通过上下文 API 读写；适配器 API 有版本号（当前仅内部常量 `ADAPTER_VERSION = '1'` 参与 `manifestHash`，无对外兼容承诺）。

### 5.3 插件/适配层的边界

> ⏳ **规划/未实现（截至 0.3.0-beta.1）**：0.3.0 只有「清单声明 + 内置适配器（默认值表）」，**没有**插件加载机制、外部任务引擎适配、部署适配器、通用生命周期钩子或适配器 SDK；**例外**：2026-12-28 新增 `release.hooks.afterPack/afterRelease` 发布/打包产物钩子（有限扩展，见 §4.8 与 D-041）。下表是长期分层边界设计。

| 层次 | 能做什么（目标） | 不能做什么 | 0.3.0 现状 |
| --- | --- | --- | --- |
| **声明（manifest）** | 描述工程、依赖、任务、env、运行、发布、nginx | 执行任意逻辑 | ✅ 已实现（`orkit.config.ts`；`profiles`/`deploy` 等字段未生效） |
| **语言适配器** | 识别工程、生成任务、推断依赖、提供工具链指纹 | 改全局状态、改工作区图、访问密钥 | ◐ 仅内置 4 种 kind 的默认值表；无插件接口 |
| **任务引擎适配器** | 调用 turbo/nx/moon，返回图与缓存结果 | 绕过本工具的任务状态与日志 | ❌ 未实现 |
| **部署适配器** | 生成配置、推送、切换、回读版本 | 重新构建、修改 release 归档 | ❌ 未实现（仅内置 nginx 渲染器） |
| **钩子** | 发布/打包产物钩子 `release.hooks.afterPack` / `afterRelease`（2026-12-28 已实现，有限扩展：产物落盘后、manifest 写入前调用，重扫产物根更新 manifest；失败不静默）；其他生命周期钩子（`beforeTask`/`afterTask`/`onRelease` 等） | 任意改写核心流程 / 插件机制 | ◐ 仅 release 产物钩子；其余未实现（P2） |

**原则（仍适用）：** 优先声明式，其次适配器，最后才是钩子；钩子必须显式注册、可禁用、失败不静默；插件不直接读状态文件，避免 schema 耦合。

### 5.4 逃生舱

- **任意命令覆盖（已实现）：** 任一任务可用 `tasks.<name>` 的 `command` 覆盖为任意 shell 命令；`TaskOverrideObject` 的 `cwd`/`env`/`timeoutMs` 在 `runTask` 路径生效（`dev`/`start` 常驻进程只读命令、不读 `cwd`/`env`/`timeoutMs`）。
- **`script` 类型（已实现）：** 无默认命令/输出时用 `kind: 'script'` 接入任意语言或构建脚本；必须显式声明 `inputs` 与 `outputs`（`outputs` 是 project 策略归档所必需）；当前不支持自动推断依赖或缓存。
- **自定义模式（已实现）：** `--mode` 接受任意 kebab-case 名称；`tasks` 命令表按模式解析；`release.modeDirs` 自定义 project 归档目录；snapshot 只认 dev 与根 `releases`。
- **自定义构建/发布脚本（已实现）：** snapshot 的 `tasks.build` 可直接调用根 `package.json` 脚本；`release.artifacts.from` 指向任意已存在产物路径或基名通配。
- **自定义产物布局与操作（2026-12-28 已实现）：** 声明式 `release.artifacts[].to` 路径模板（`{project}/{repo}/{module}/{mode}/{strategy}/{releaseId}/{version}`）；函数钩子 `release.hooks.afterPack`/`afterRelease`（产物落盘后、manifest 写入前执行，重扫产物根更新 manifest；project 策略重写 `SHA256SUMS`；失败 `HOOK_FAILED` 退出 1）。
- **外部任务引擎模式（⏳ 未实现）：** 整仓交给 turbo/nx/moon、本工具只做跨仓/跨工程编排是 Phase 3 目标。
- **`--no-cache` / `cache: never`（⏳ 未生效）：** 当前无缓存，`--no-cache` 在 `build` 仅告警，`cache` 字段仅解析不生效；排查缓存正确性的能力待 Phase 1。
- **手工发布/部署（0.3.0 现实做法）：** 用原生工具构建或 `release --skip-build`；`orkit nginx` 生成配置后人工同步服务器并 `nginx -t`/reload；`current` 软链可人工切换以回滚，但**没有** `rollback` 命令保证原子性/一致性。

### 5.5 版本与兼容

- **包与版本（实际）：** `orkit` 版本 `0.3.0-beta.1`（主分支 `main`，原 `feat/0.3.0` 保留），**未发布到 npm**；GitHub 预发布 `v0.3.0-beta.1` 提供 tarball。当前消费方式：GitHub Release tarball、源码运行（`node packages/orkit/bin/orkit.mjs` / `pnpm orkit`）或 `pnpm build:publish` 后 `file: .../packages/orkit/publish`（`file:` 是快照，更新源码后需重新构建并在消费方 `pnpm install --force`）。
- **运行要求：** Node ≥ 22.12（`engines.node`；`bin/orkit.mjs` 保留 `--experimental-strip-types` 直接运行 TS 源码/`.ts` 配置；发布产物同样需要）；仓库开发用 pnpm 10.x（`packageManager: pnpm@10.28.2`）；macOS / Linux，Windows 不支持。License MIT（`LICENSE` + `license` 字段）。
- **导出面：** `orkit`（`defineWorkspace` + 类型）；`orkit/dev`（原生 helper，`dev-helper.ts`）。**`orkit/micro` 与 `src/micro/*` 已删除，不做兼容层**；不提供旧函数（`registerDevApp`/`getLiveDevPort`/`resolveDevPort`/`defineConfig`/`createMicroAppProxies`）。
- **配置兼容：** `orkit.config.ts`（规范）/`.mjs`/`.js`/`.json`；`schemaVersion` 只支持 `1`；增量可选字段。**仅保留 orkit 自身旧字段**（`dir`/`type`/`version`/`build`/`release: boolean`）的弃用映射与告警；micro-devkit 的 `dev.config.ts` 不是输入，不再读取。
- **状态与归档兼容：** 状态/清单 `schemaVersion: 1`；暂无自动迁移命令；旧 manifest 缺 v1 字段由 `doctor` WARN 并跳过归档校验；旧 prod `release-state.json` 可兼容读取；缺省 `strategy` 的 manifest 视为 `project`；`release-info.json` 保留 micro-devkit 兼容字段名（`releasedAt`/`mode`/`versioned`/`modules`）。
- **适配器/缓存版本：** `ADAPTER_VERSION = '1'` 参与 `manifestHash`；尚无适配器 API 语义化版本或兼容范围声明；`cacheSchemaVersion` 与缓存失效策略属于 ⏳ Phase 1。
- **状态损坏：** `readJsonFile` 遇到损坏 JSON 返回 `null`（视为无状态/陈旧），`doctor` 可报告并清理陈旧租约/实例/锁；状态文件损坏不会阻塞阶段检查之外的命令。`.orkit/` 可整体删除重建（会丢安装戳/发布基线/任务记录/日志）。

---

## 6. 下一步计划

> 2026-12-30：后续优先级已按「本地开发优先」重排为 [roadmap.md](roadmap.md) 的 M1–M5（M1 本地开发可靠性 → M2 快循环 → M3 接入与平台 → M4/M5 运维与生态）；下方阶段表与 0.3.0 工作包记录保留为原设计/验收历史。

### 6.1 分阶段落地（截至 2026-12-25）

| 阶段 | 目标 | 主要交付 | 0.3.0-beta.1 实际状态 |
| --- | --- | --- | --- |
| **Phase 0：单仓切片**（已交付，范围经 R0 调整） | 证明「单仓多工程 + 混合语言」可被一份清单驱动；后续扩展微前端与后台生命周期 | 清单/工程模型、Vite + Maven + Node + script 适配、dev 编排（原生预分配）、端口/实例、`start`/`stop`/`restart`、release 归档（project + snapshot）、nginx 生成、doctor 只读+L1、`status`/`micro plan` | ✅ **已完成**：R0（兼容层改为原生模型）、P0-3、P0-4、P0-5、P0-6、微前端试点、doctor 修复、P0-7 文档收尾、`a1e29b8` release 交互 / snapshot `--bump` / 仅打包；`pnpm test` 105/105、typecheck 通过。**P0-0（npm 发布/CI）暂缓** |
| **Phase 1：B 层核心**（未开始） | 任务图与本地缓存可用（单仓先跑通，多仓复用） | 任务缓存 key/本地缓存/命中恢复、`--affected`/`--since`、并发调度与 `--concurrency`、`cache gc`、任务重试/幂等；install 戳、doctor 基础版已提前在 Phase 0 落地 | ⏳ **未实现**：`build` 每次全量串行；`plan` 的 CACHE 恒 `unknown`；`--affected`/`--since` 未实现（`plan` 对二者、`release` 对 `--affected` 报 `UsageError`；`release --since` 仅被解析、不生效）；`--no-cache`/`--concurrency` 仅告警；`cache/tasks` 为空骨架 |
| **Phase 2：多仓扩展**（部分落地） | 在多个独立仓上复用同一模型 | repo clone/sync/status、受管/引用布局、跨仓图与跨仓缓存、env profile、密钥引用、发布清单补全 | ◐ 配置模型、显式跨仓依赖、多仓 manifest、`versions.json` 全限定键已支持；❌ clone/fetch/sync、跨仓缓存、profile 分层、密钥解析；`managed` 仅跳过存在性检查 |
| **Phase 3：复用与部署**（部分落地） | 接入现成工具与真实部署 | turbo/nx 适配、nginx/systemd/compose 部署适配、回滚、CI `--json` | ◐ nginx **配置生成**已提前交付（P0-5）；`--json`/退出码已可用；❌ 外部任务引擎、systemd/compose、`deploy`/`rollback`、SSH/同步、CI 工作流（P0-0 暂缓） |
| **Phase 4：生态化**（未开始） | 降低扩展成本 | 自动发现、插件 SDK、远程缓存、运行期守护、更多语言 | ⏳ 未实现；当前仅内置 4 种 kind，无插件/远程缓存/自动发现/守护进程 |

**0.3.0-beta.1 工作包完成情况：**

| 工作包 | 状态 | 结果摘要 |
| --- | --- | --- |
| R0 原生微前端模型 | ✅ 2026-12-21 | 删除 `src/micro/*`、`./micro` 导出、legacy `dev.config.ts` 加载与 `fromRegistry`；`dev` 改为预分配 + 注入 `PORT`/`ORKIT_SERVICES` + 启动期冲突重试 + `dev.lock`；新增 `orkit/dev`；`micro plan` 仅 native；`examples/micro-frontend` 改 PORT 注入 |
| P0-3 `start` / `stop` / `restart` | ✅ 2026-12-24 | detached 后台启动、`logs/start/`、实例记录 `source`/`pgid`/`ps` 采样、幂等/`--force`/`--skip-build`、`instances.lock`、身份校验（pid + `ps lstart` + `ps command`，无采样或 `ps` 不可用降级为 pid）、`tasks.stop`、SIGTERM→6s→SIGKILL→2s、`restart`=stop+start、不抢占 `dev` 会话；`status` 显示来源 |
| P0-4 snapshot 发布（双策略） | ✅ 2026-12-24 | `release.strategy: 'project' \| 'snapshot'`、根 `package.json.releases`、`release.module`/`artifacts`、版本 diff、清空 `outDir` + `--yes`、`release-info.json` + manifest + history/state、`OUTPUT_MISSING`；project 行为保持并显式写 `strategy:'project'`。2026-12-25 `a1e29b8` 增量：snapshot `--bump`、TTY 交互选版本/清空确认、`--pack-only` 仅打包 |
| P0-5 nginx 生成 | ✅ 2026-12-24 | `nginx` 配置 + `runtime.webDir` 校验；`deploy/nginx.ts` 渲染器；`orkit nginx [--web-root/--layout/--listen/--server-name/--out/--stdout/--json]`；与 micro-devkit 正文对照一致；只生成不部署 |
| P0-6 多语言适配与回归 | ✅ 2026-12-24 | `TaskOverrideObject` 的 `cwd`/`env`/`timeoutMs` 经 `runTask` 生效；`maven-module` 补 `dev`/`start` 默认 `mvn -B -DskipTests spring-boot:run`、`install` 仍无默认；blog-platform 迁 v1 + 全链路回归 |
| 微前端试点 + 整链对照 | ✅ 2026-12-25 | 独立分支试点（**未合并 `main`**；micro-devkit 源码未动）：`dev` 整链、snapshot prod/dev/恢复/noop、nginx 重生成、doctor 切换；发现并修复 doctor snapshot `current` 误报 |
| 发布根统一与产物自定义 | ✅ 2026-12-28 | 仅打包默认并入 `release/packages/<releaseId>/`（`release.packOutDir` 默认 `<outDir>/packages`；snapshot 清空 `outDir` 时保留；只有仅打包目录时无需 `--yes`）；`release.artifacts[].to` 路径模板（`{project}/{repo}/{module}/{mode}/{strategy}/{releaseId}/{version}`）；`release.hooks.afterPack/afterRelease` 产物钩子（重扫产物根、更新 manifest、project 重写 `SHA256SUMS`；失败 `HOOK_FAILED`）；测试 **105/105**、dist **62** |
| 测试与门禁 | ✅ | `pnpm test` **105/105**、`pnpm typecheck` 通过（2026-12-28；P0-7 时点 54/54）；覆盖：端口分配/冲突重试/helper、start-stop 生命周期、snapshot 发布、nginx 渲染、任务覆盖与 maven 默认、snapshot `current` 校验回归、release 交互 prompt、project/snapshot `--bump` 与 `--pack-only` |
| P0-0 打包与可安装（npm 发布/CI/tag） | ✅ 发布准备 + GitHub tarball + npm 条件发布（2026-12-30） | 包版本 `0.3.0-beta.1`；元数据补齐、`publishConfig.directory` 移除；`ci.yml`/`package.yml`；`pnpm pack:tarball` 与 GitHub 预发布 tarball；`npm pack` 干净安装验证通过；tag 发布时按 `NPM_TOKEN` 是否存在决定是否 `npm publish`（当前未配置，尚未发布 npm）。详见 `release-0.3.0.md` §9 |
| P0-7 文档 / ADR / CHANGELOG | ✅ 已完成（2026-12-25） | `user-guide.md`、`release-0.3.0.md`、`requirements-baseline.md`、`decisions.md`（D-019 修订、D-030~D-039）、`CHANGELOG.md`（`[0.3.0-beta.1] - Unreleased`）、`README.md`、`workspace-config-schema.md`、`lifecycle-commands.md`、`modes.md` 已同步/建立；本文（design.md）本轮回写；`task-graph-and-cache.md` 已标注 Phase 1 未实现；发布工程相关文档事项随 P0-0 暂缓 |

### 6.2 验证对象现状

**A. 微前端验证对象（试点完成，未合并 main、未部署）**

- **验证范围：** 在独立分支上以原生 `orkit.config.ts` 完成整链试点：`micro plan`、`plan`、`dev` 整链（后端健康 → 基座 → 微应用，地址表与入口可用，Ctrl+C 退出 130 并清理）、snapshot 的 prod/dev/恢复/noop、`nginx` 配置重新生成与 `doctor` 体检；未同步服务器、未 `nginx -t`/reload、未部署。
- **发现并修复：** `doctor` 对 snapshot 归档的 `current` 软链误报（硬编码 project 布局路径）；改为按 `manifest.projects[].current` 解析并加 fixture 回归（§4.11）。
- **教训：** snapshot 清空 `outDir` 重建会删除未在配置中声明的手工文件且不备份；`outDir` 只能放生成物，迁移/重发前应整目录备份（§4.8）。旧归档早于配置变更时不能作为当前发布基线；不再使用的 `websocketRoutes` 应从配置移除后重新生成（§4.9）。
- **命令易错点：** `pnpm doctor` 会命中 pnpm 内置命令，请用 `pnpm run doctor` 或 `pnpm exec orkit doctor`；release 带参数建议 `pnpm exec orkit release …`。

**B. 多语言验证对象：blog-platform（已迁 v1 + 全链路回归，工作区外）**

- **迁移（2026-12-24）：** 删除旧 `orkit.config.mjs`（legacy `dir/type/version/build/release:true`），新增 v1 `orkit.config.ts`（`schemaVersion: 1`、`repos: { self: { path: '.' } }`、`release: { outDir:'release', devOutDir:'release-dev', layout:'versioned' }`；`admin` root `blog-admin`、`vite-app`、outputs `['.output/dist_{mode}']`、`tasks.build { dev:'npx vite build --mode dev', prod:'npm run build:prod' }`、`port.preferred 5174` + `health: { http:'/' }` + `healthPolicy` 500/60000；`web` 同构、`port.preferred 5173`；`server` root `blog-server`、`maven-module`、outputs `['blog-web/target/blog-web-*.jar']`、`tasks.build 'mvn -B -DskipTests package'`、`tasks.start 'java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev'`（多模块聚合用 `java -jar` 覆盖默认 `spring-boot:run`；显式 dev profile）、`port.fixed 9002` + `health: { tcp: 9002 }` + `healthPolicy` 500/180000）；前端不设 `tasks.dev`/`tasks.start`（`start` 回退 `tasks.dev` 默认 `pnpm run dev`，避免显式 `tasks.start` 触发启动前 build）；新增 `versions.json`（三个工程均 `0.1.0`）；`.gitignore` 增 `.orkit/`；两个 `vite.config.ts` 的 `server` 读取注入的 `PORT`（未注入时保持 Vite 默认，独立 `pnpm dev` 可用）。备份：`/tmp/blog-platform-p06-backup-20261224-170813/`；旧 legacy 归档移至 `/tmp/blog-platform-legacy-release-20261224-175504/`，v1 归档重建。工作树状态：两个 `vite.config.ts` modified，`orkit.config.ts`、`versions.json`、`.gitignore` untracked。
- **回归结果（2026-12-24，真实执行）：** `plan` 1 仓 3 工程，server build `mvn -B -DskipTests package`、admin/web build `npm run build:prod`，顺序 **admin → server → web**；`build`：server 成功（Reactor `blog-common`/`blog-web` SUCCESS，产出 `blog-web/target/blog-web-0.0.1-SNAPSHOT.jar` 65,759,579 字节）、admin prod 成功（约 54s、136 产物）、web prod 成功（约 12s、60 产物）；`dev --project web --project admin`：实跑时 5173 被外部已有进程占用 → 分配期避让，admin **5174**、web 顺延 **5175**，两地址 HTTP 200，实例 `source=dev`；Ctrl+C 退出 **130**、自有监听释放、外部 5173 未触碰；`start --project web --project admin` 后台 web 5175 / admin 5174 就绪返回 0，`status` 显示 `:5174 running (start)`，HTTP 200，`stop` → 2 stopped、instances 清空、端口释放；`release --mode=dev` 3 成功 / 0 失败（admin 136、web 60、server 1 产物；各工程 `SHA256SUMS` + `current -> 0.1.0`；manifest v1 `strategy:project`、`mode:dev`、`status:success`）；`release --mode=prod --allow-dirty` 3 成功（releaseId `20261224-175959-2201`、`mode:prod`、`strategy:project`、`status:success`、versions 三项 0.1.0、`repos.self { commit:'482eaa0…', branch:'main', dirty:true }`、failures []；写 history 与 `.orkit/state/release-state-prod.json`；`release/{admin,web,server}/{0.1.0}/` + `current` 刷新）；`doctor`（prod）所有项 OK、`发布清单 20261224-175959-2201（success）`、`体检通过` exit 0；`status`（prod）各工程 `RELEASE 0.1.0`、`LAST BUILD succeeded`，`status --mode=dev` 也可读 dev 归档；Spring jar 后台启停：`start --project server --skip-build` 启动 `java -jar … --spring.profiles.active=dev`，约 **24–26s** 就绪（日志 `Started BlogApplicationStarter in 23.961 seconds`），TCP 健康 9002 通过，`status` 显示 `self/server … :9002 running (start)`，`stop --project server` → stopped、9002 释放、exit 0（仅短暂拉起后立即停止）。
- **未做/范围：** `orkit install` 未在 blog-platform 重跑（依赖已就绪；Maven 无 install 默认，`install` 对其 skipped）；`restart` 未在 blog-platform 单独跑（P0-3 示例已覆盖）；`tasks.inputs/outputs/cache/retry/concurrencyGroup` 不生效；显式 `tasks.start` 的启动前构建在 blog 回归中用 `--skip-build` 跳过、未单独 e2e；Spring 仅 dev profile 短暂拉起后停止（未做长时运行/prod profile）。旧字段仍可读并告警，但 blog 已不再使用。

**C. 首个切片验收项对照（原设计 §6.2 的 6 条）：**

| 原验收项 | 0.3.0 结果 |
| --- | --- |
| 端口被占用时自动顺延，前端代理仍指向实际端口 | ✅ 顺延符合原生模型（`examples/micro-frontend` 占 5251 → admin 5253、storage 5252；blog `dev` 5173 被占 → admin 5174、web 5175）；代理目标来自预分配后的 `ORKIT_SERVICES`/`devService('master')` 注入，不再是注册表动态刷新 |
| 改 `web` 源码后 `build` 只重建 `web`，`admin`/`server` 命中缓存 | ❌ 未实现（Phase 1）；当前每次全量构建全部工程，无缓存命中 |
| 发布目录含 `manifest.json`、校验和、版本目录、`current`；`repos` 只有 `self` | ✅ `project` 策略（blog-platform：manifest v1 + `SHA256SUMS` + `current` + `repos.self`）；`snapshot` 策略改为 `manifest.json` + `release-info.json` + `to/<version>` + `current`（不写 `SHA256SUMS`） |
| `doctor` 识别陈旧端口记录并 `--fix` 清理 | ✅ 只读识别 pid 已退出的租约/实例/陈旧锁/tmp；`--fix`/`--fix=L1` 清理；归档校验含 snapshot `current` |
| 仓库 dirty 时 prod 发布被拒绝（或提示 `--allow-dirty`） | ✅ 已实现（`DIRTY_REPO`；`project`/`snapshot` 非 dev 均检查）；两个验证对象发布时均 dirty，实测走 `--allow-dirty` 放行（未单独做无 `--allow-dirty` 的失败路径 e2e） |
| 多仓形态在 Phase 2 用同一套命令再验一遍 | ⏳ 未验证：配置/图/发布模型支持多仓，`examples/multi-repo` 为模板（需补兄弟仓）；无 clone/sync，未做真实多仓回归 |

### 6.3 开放问题的结案

- v0.2 列出的 18 项开放问题已在 [decisions.md](decisions.md) 结案（D-001 ~ D-018）；D-019 已按 0.3.0 修订（放弃兼容层、不共享代码）；**D-030 ~ D-039** 记录 0.3.0 的决策：D-030 放弃 micro-devkit 兼容层、D-031 原生微前端模型、D-032 端口预分配与冲突重试、D-033 后台常驻生命周期、D-034 双发布策略、D-035 nginx 配置生成、D-036 多语言任务覆盖与 maven 默认、D-037 版本/许可/发布节奏（P0-0 暂缓）、D-038 验收基线与试点验证、D-039 文档分层与事实源。新增决策按 ADR 追加。
- **关键结论速览：**
  - 运行时 Node ≥ 22.12（`engines.node`）、MIT；TypeScript 源码直接由 Node strip-types 运行；配置 `orkit.config.ts` + `defineWorkspace()`（同时兼容 `.mjs`/`.js`/`.json`）。
  - 状态根 `.orkit/`，工作区级；单仓即仓库根；端口租约 `.orkit/state/ports.json`、实例 `.orkit/state/instances.json`。
  - 发布双策略：`project` 默认逐工程版本化（`versions.json`/`package.json` + `<project>/<version>` + `SHA256SUMS` + `current`），`snapshot` 整仓快照（根 `package.json.releases` + `release.module`/`artifacts` + 清空重建 + `release-info.json` + `current` + `--yes`）。
  - 微前端：放弃 micro-devkit 兼容层；原生契约 = `runtime.role`/`entryPrefix`/`entryPath`/`entryProject`/`webDir` + 启动前预分配 + 注入 `PORT`/`ORKIT_SERVICES` + `orkit/dev` helper；`micro plan` 只读原生。
  - 任务缓存、`--affected`、并发调度仍为 Phase 1 规划，**不是现状**；`deploy`/`rollback` 仍未实现。
  - 0.3.0-beta.1 未发布 npm；GitHub 预发布 `v0.3.0-beta.1` 仅提供 tarball；微前端试点在独立分支，未合并 `main`、未部署。
- **仍未结案（decisions.md §2，O-1 ~ O-7）：** O-1 release group 的版本共享与发布编排（Phase 1 末）；O-2 远程缓存协议与信任模型（Phase 4）；O-3 运行图环的具体启动策略字段（`cyclePolicy` + 健康门禁，当前只放行不区分）；O-4 docker-compose 部署是否包含镜像构建（倾向不构建）；O-5 多工作区全局端口注册表（当前靠物理探测）；O-6 Windows 支持范围（暂不支持）；O-7 `doctor` 退出码是否区分 1/2（当前已按 1 问题、2 配置错误实现）。

### 6.4 下一步

**已完成（截至 2026-12-25）：**

- 0.3.0 功能工作包：R0（2026-12-21）、P0-3 / P0-4 / P0-5 / P0-6（2026-12-24）、blog-platform 迁移与全链路回归（2026-12-24）。
- 微前端试点与整链对照（2026-12-25，独立分支，未合并 `main`）；doctor snapshot `current` 修复；`pnpm test` 105/105、`pnpm typecheck` 通过。
- `a1e29b8`（2026-12-25）：`release` 交互式版本选择/清空确认、snapshot `--bump`、`--pack-only` 仅打包；随后键盘选择器增量（真实 TTY：`↑/↓` + Enter、数字快选、q/Esc 取消）与**逐模块版本矩阵增量**（顶层菜单 + 每模块独立 patch/minor/major/不升；只升被选模块并只发它们；prompt 测试 15 项）；测试 **105/105**、publish dist 56；试点工作区仅只读 dry-run 交互预览，未实际 bump/发布。
- 2026-12-28 增量：仅打包默认并入 `release/packages/<releaseId>/`（`release.packOutDir` 默认 `<outDir>/packages`；正式发布清空 `release/` 时保留；仅打包目录存在时无需 `--yes`）；`release.artifacts[].to` 支持路径模板；新增 `release.hooks.afterPack`/`afterRelease` 产物钩子（重扫产物根、更新 manifest、重写 `SHA256SUMS`，失败 `HOOK_FAILED`）；`pnpm test` **105/105**、publish dist **62 项**；试点工作区已删除旧 `.release-packages/` 并把仅打包产物重建到 `release/packages/`。
- 文档同步：`user-guide.md`（权威使用手册）、`release-0.3.0.md`、`requirements-baseline.md`、`decisions.md`（D-030~D-040）、`README.md`、`CHANGELOG.md`、`workspace-config-schema.md`、`lifecycle-commands.md`、`modes.md` 已按 0.3.0-beta.1 校订/建立；`task-graph-and-cache.md` 标注 Phase 1 未实现；本文 `design.md` 按 0.3.0-beta.1 现状回写（`a1e29b8` 后已同步 release 交互/仅打包增量）。

**剩余 / 暂缓：**

1. **P0-7 文档收尾**：本文与各权威文档已对齐；`CHANGELOG.md` 已建立（`[0.3.0-beta.1] - Unreleased`，未发布状态如实标注）；`workspace-config-schema.md`、`lifecycle-commands.md`、`modes.md` 已按 0.3.0-beta.1 实现口径校订。发布工程相关项（README/LICENSE 入 tarball、CI、tag 等）随 P0-0 暂缓；`release-0.3.0.md` §3/§4 中的正式 `0.3.0` tag、CHANGELOG 发布日期与发布验证未做。
2. **P0-0 发布工程（按用户要求暂缓）**：npm 发布方式、发布清单补全、CI、`npm pack`/临时项目安装验证、tag `v0.3.0` 等，见 `release-0.3.0.md` §3；当前 `0.3.0-beta.1` 未发布。
3. **试点工作区上线动作（未做，需单独决定）**：试点分支合并 `main`、同步服务器、`nginx -t`/reload、部署、补回/恢复丢失的手工文件；`start`/`stop`/`restart` 未在试点工作区单独实跑。
4. **0.3.0 后下一阶段（未排期/未实现）：**
   - Phase 1（B 层核心）：任务缓存（key、本地缓存、命中恢复、`cacheSchemaVersion`）、`--affected`/`--since`、`--concurrency`/并行与并发组、`cache gc`、任务重试/幂等；`plan` 的 CACHE 列才有意义。
   - Deploy：`deploy`/`rollback` 执行器、`static-nginx` 同步/SSH、`systemd-jar`、`docker-compose`、部署状态与远端版本标记（Phase 3）。
   - 其它后置：`init`/scaffold、`logs`、`repo sync`/多仓 clone、`config explain`、profile 分层与 `--set`、`secret://` 解析/脱敏、doctor L2/L3、`release gc`/`keep`、git tag 版本源、适配器插件 SDK、外部任务引擎、自动发现、远程缓存、k8s、Windows。
   - 已知待结案：O-1 ~ O-7（见 §6.3）；`runtime.cyclePolicy` 的 `allow`/`break` 具体策略；`release-state-<mode>.json` 在 snapshot 增量发布/多模式下的完整语义；`flat` 归档布局补单测与 e2e。

---

## 附录 A：与参考实现的能力对照（0.3.0 现实）

| 参考能力 | 参考位置 | 0.3.0 本工具归属与落地 | 抽象要点 / 现状差异 |
| --- | --- | --- | --- |
| dev 多进程编排 | micro-devkit `src/dev.ts` | ✅ A 层 `commands/dev.ts` + `dev-runtime.ts` + `health.ts` | 进程组、聚合日志、地址表、组信号、健康门禁；**去掉微前端角色注册**，改为启动前预分配端口 + 注入 `PORT`/`ORKIT_SERVICES`/`ORKIT_BASE_PATH`；地址表 `PROJECT/ROLE/PORT/HEALTH/ENTRY/PID/LOG` |
| 端口注册与探测 | micro-devkit `src/port.ts` | ◐ `dev-runtime.ts` 的物理探测（双栈/`127.0.0.1`/`::1`）与 `allocatePorts`；`state/ports.json` 租约 | **不沿用注册表、不共享代码、不自领**；`fixed`/`preferred`（两轮）/`range`；启动期冲突检测 + 重试（默认 3 次）；`preferred` 向上顺延 ≤ +100 |
| 发布集与归档 | micro-devkit `src/release.ts` 等 | ✅ A/B 层 `commands/release.ts`（project）+ `snapshot-release.ts`（snapshot） | `project`：orkit 自有版本源 + `VERSION_EXISTS` + `SHA256SUMS` + manifest v1；`snapshot`：根 `releases` 版本 diff、清空 `outDir` + `--yes`、`to/<version>` + `current`、`release-info.json` 兼容字段、`OUTPUT_MISSING` |
| 环境体检 | micro-devkit `src/doctor.ts` | ◐ A/B 层 `commands/doctor.ts` | 只读 + L1；检查配置/版本/build/目录/gitignore/端口租约/实例/锁/tmp/归档；**不合并注册表四态**；snapshot `current` 按 manifest `projects[].current` 校验；L2/L3 未做 |
| nginx 生成 | micro-devkit `src/nginx.ts` | ✅ `deploy/nginx.ts` 渲染器 + `commands/nginx.ts` | 配置驱动（`nginx` 段 + `runtime.role`/`entryPrefix`/`webDir` + `release.layout`）；API 去前缀、直连透传、WebSocket、静态长缓存；与 micro-devkit 正文对照一致；**只生成，不同步不部署** |
| 脚手架 | micro-devkit `src/scaffold.ts` | ❌ 未实现 | `init`/`scaffold` 后置 |
| 单仓统一配置 | 旧 `dev.config.ts` 工作区 | ❌ 不再读取；改为原生 `orkit.config.ts`（试点工作区已删除 `dev.config.ts`） | `repos`/`projects`/`runtime`/`release`/`nginx`；`release.module`/`artifacts`、`runtime.role`/`entryPrefix`/`entryPath`/`entryProject`/`webDir`；旧 micro-devkit 字段不做映射 |
| 单仓多工程 | 微前端一仓内含基座、微应用、Spring 后端、SDK 工程 | ✅ 单仓形态的一等验证对象（blog-platform 多语言 + 微前端） | 清单放仓库根；同仓多工程共享 commit 与发布窗口；基座/微应用/后端/SDK 可分别映射发布模块 |
| 本机状态与归档布局 | 旧 `.dev/`、`release/` 工作区 | ✅ 状态根改为 `.orkit/`（`state`/`logs`/`locks`/`tmp` 等）；归档 `release/`（project）/ snapshot 共享 `outDir` | 状态不入库、归档可追溯、`current` 软链；`.dev/` 旧目录不再由 orkit 读写（试点保留未删）；snapshot 清空 `outDir` 的教训见 §4.8 |

> 结论：单仓多工程 + 微前端与 blog-platform 单仓多语言（Vite + Maven）均已完成验收试点。micro-devkit 的实践（进程组/日志/地址表、版本驱动发布、nginx 渲染对齐）被借鉴并以 orkit 自身模型重写，**不共享代码、不保留兼容层**；其源码保留未动。`release`/`nginx`/`doctor` 均已由 orkit 在试点分支实测通过（`doctor` 修复 snapshot `current` 校验），但未合并 `main`、未部署。

## 附录 B：术语表

| 术语 | 含义（0.3.0-beta.1） |
| --- | --- |
| orkit / `orkit` | 本工具；CLI 命令 `orkit`；npm 包名（0.3.0-beta.1 未发布）；导出 `orkit`（`defineWorkspace` + 类型）与 `orkit/dev`（原生 helper）；`./micro` 已不存在 |
| Workspace | 编排边界：配置文件所在目录 = 工作区根；持有清单、`.orkit/` 状态根与一个或多个仓库；单仓时工作区根 = 仓库根 |
| Repo | 版本控制边界：一个 git 仓库；单仓默认 `self: { path: '.' }`；多仓在 `repos` 显式声明；0.3.0 只校验目录存在，不 clone/sync |
| Project | 可构建/运行/发布的最小工程单位，位于某个 repo 内，由 `root` + `kind` 声明 |
| 全限定工程 ID | `repoId/projectId`（如 `self/admin`）；用于任务记录、租约、实例、manifest 的 `versions`/`projects[].id` 与日志/状态文件名 |
| Repo Scope | ⏳ 缓存设计概念（仓级共享输入：根锁文件、工具链、根配置）；0.3.0 无缓存、无 repo scope 计算 |
| Release Unit | 发布与版本单位：`project` 策略 = 单个 Project；`snapshot` 策略 = 根 `releases` 的模块（`release.module`，默认工程 id）；跨工程 release group 未引入（O-1） |
| Task | 任务名，如 `self/web:build`；内置任务名 `install/build/test/lint/package/archive/start/stop/healthcheck/dev`；当前被命令执行的主要是 `install`/`build`/`dev`/`start`/`stop` |
| TaskOverrideObject | 任务覆盖对象 `{ command, cwd?, env?, timeoutMs?, inputs?, outputs?, cache?, retry?, concurrencyGroup? }`；`command`/`cwd`/`env`/`timeoutMs` 在 `runTask` 路径生效；其余仅解析不生效；`dev`/`start` 常驻进程不读 `cwd`/`env`/`timeoutMs` |
| Artifact / Outputs | 产物：工程 `outputs` 声明（`{id?, path, type?, exclude?}` 或字符串，支持 `{mode}`），用于 `project` 策略归档；`release.artifacts`（`from`/`to`/`exclude`）用于 `snapshot` 策略归档 |
| Build Graph | 构建期依赖图：节点 `<qualifiedId>:build`，边来自显式 `dependsOn`；0.3.0 只用于排序/展示，无缓存与 affected |
| Runtime Graph | 运行期依赖图：节点为工程，边来自显式 `runtimeDependsOn`；`dev` 据此分层与健康门禁，`start` 据此闭包拉起，环节点须 `runtime.cyclePolicy` 才放行 |
| Profile | 环境 profile 名（`--profile`，默认 `dev`）；分层合并未实现，当前只透传为 `ORKIT_PROFILE` |
| Mode | 构建/发布目标：`dev`、`prod`（默认）、任意 kebab-case 自定义（`staging`、`canary`）；命令可按 mode 解析（`spec[mode] ?? spec.default`）；`project` 策略归档根 dev→`devOutDir`、prod→`outDir`、自定义→`modeDirs`/`<outDir>-<mode>`；`snapshot` 共用 `outDir`，dev 版本目录恒为 `dev` |
| Lease | 端口租约：`ports.json` 中 `qualifiedId → { port, pid, health, updatedAt }`；`dev`/`start` 共用；退出/停止后删除；`micro plan` 的 `LIVE`、`status` 的 `INSTANCE`（无实例时 source=`lease`）读取它 |
| InstanceRecord | 实例记录：`instances.json` 中 `qualifiedId → { projectId, pid, port, command, startedAt, health, source: dev\|start, mode, logFile, pgid, psLstart, psCommand }`；`external` 仅类型预留 |
| `source: dev` / `source: start` | 实例来源：`dev` 前台调试会话；`start` 后台常驻（`orkit start`）；`stop` 只停 `start`，`dev` 会话实例只提示 `skipped`；`start` 不会抢占 `dev` 实例 |
| R0 原生微前端模型 | 已完成（2026-12-21）：`runtime.role`（`master`/`micro`）、`entryPrefix`/`entryPath`/`entryProject`/`webDir`；`dev` 启动前预分配端口、注入 `PORT`/`ORKIT_PORT`/`ORKIT_SERVICES`/`ORKIT_BASE_PATH`、启动期冲突重试（默认 3，`--port-retries 0-20`）；`orkit/dev` helper；`micro plan` 仅原生只读；替代 P0-1/P0-2 兼容层 |
| `ORKIT_SERVICES` / `ORKIT_BASE_PATH` | `dev`/`start` 注入的环境变量：`ORKIT_SERVICES` 为 JSON（`qualifiedId → { port, role, entryPrefix?, entryPath?, entryUrl? }`）；`ORKIT_BASE_PATH` 为配置了 `basePath` 的工程的挂载前缀 |
| `orkit/dev` helper | 原生 helper（`src/dev-helper.ts`）：`devPort`、`devServices`、`devService`、`createDevProxies`、`isOrkitDev`、`parseDevServices`；只读 `PORT`/`ORKIT_SERVICES`，无环境变量时安全降级；**不是 micro-devkit 兼容层** |
| `start` / `stop` / `restart` | 后台常驻生命周期（P0-3）：`start` detached 启动、日志写 `.orkit/logs/start/`、健康门禁通过后返回、幂等/`--force`/`--skip-build`、实例 `source: start`；`stop` 只停后台实例（身份校验 + 可选 `tasks.stop` + SIGTERM→6s→SIGKILL→2s；`--force` 跳过身份校验与 `tasks.stop`；`dev` 会话 `skipped`）；`restart` = stop + start（停止失败不启动；`--force` 只作用于停止阶段）；由 `instances.lock` 串行 |
| 产物模板 / 产物钩子 | `release.artifacts[].to` 路径模板（`{project}` `{repo}` `{module}` `{mode}` `{strategy}` `{releaseId}` `{version}`；`{version}` 仅 flat 正式发布）；`release.hooks.afterPack` / `afterRelease` 函数（产物落盘后、manifest 写入前执行；重扫产物根更新 manifest；project 重写 `SHA256SUMS`；失败 `HOOK_FAILED` 退出 1） |
| Release Manifest (`manifest.json`) | 发布清单 v1：`schemaVersion`、`releaseId`、`mode`、`strategy`（`'project'`/`'snapshot'`，显式写入；旧 manifest 缺省视为 `'project'`）、`layout`、`createdAt`、`status`、`configHash`、`versions`、`repos`、`projects[].artifacts[{path,size,sha256}]`、`failures[]`、`toolchain` |
| `release-info.json` | `snapshot` 发布的元数据（`outDir` 根，字段名兼容 micro-devkit）：`schemaVersion`、`releasedAt`、`mode`、`versioned`、`modules`（本次发布集模块键 → 根 `releases` 版本；dev 也记根版本）；见 §4.8 |
| `project` 策略 / `snapshot` 策略 | `project`（默认）：逐工程版本化，版本源 `release.version` > `versions.json` > Node 工程 `package.json.version`，归档到 `<outDir>/<project>/<version>/` + `SHA256SUMS` + `current`，支持 `--bump`；`snapshot`：整仓快照，根 `package.json.releases[release.module]` 版本源，`release.artifacts` 声明产物，版本 diff 选集，清空 `outDir` 重建 + `--yes`，`<to>/<version>` + `current`，`release-info.json`，`--bump`（改写根 releases）| 另有 TTY 交互选版本、`--pack-only` 仅打包（无版本，默认输出 `release/packages/<releaseId>/`，与正式发布共用 `release/` 根且清空时保留）|
| `current` 软链 | 版本化归档的当前版本指针：`project` 为 `<releaseRoot>/<project>/current -> <version>`；`snapshot` 为 `<outDir>/<to>/current -> <version>`（文件型 `to` 在 `<to目录>/current`）；`dev` 时 snapshot 的 `current -> dev`；`orkit nginx` 的 `versioned` 基座 `root`/微应用 `alias` 指向 `current`；回滚 = 切换 `current`（当前需手工，无 `rollback` 命令） |
| `outDir` / `devOutDir` / `modeDirs` / `packOutDir` | `project` 策略的归档根配置：prod→`outDir`（默认 `release`）、dev→`devOutDir`（默认 `release-dev`）、自定义→`modeDirs[mode]` 或 `<outDir>-<mode>`；`snapshot` 忽略 `devOutDir`/`modeDirs`，所有模式共用 `outDir` 且每次清空重建（只放生成物）；`packOutDir` 默认 `<outDir>/packages`，仅打包输出 `<packOutDir>/<releaseId>/`，`snapshot` 清空 `outDir` 时保留它 |
| `nginx` / `orkit nginx` | nginx 配置生成（P0-5）：顶层 `nginx` 段 + `runtime.role`/`entryPrefix`/`webDir` + `release.layout` → 同源 `server` 配置（基座/微应用、`/api` 去前缀、直连透传、WebSocket、静态资源 30d 长缓存）；默认写 `deploy/nginx.conf`，`--stdout` 只打印；`versioned` 对齐 `current`，`flat` 覆盖式；**只生成，不同步、不 `nginx -t`/reload、不部署/回滚** |
| `runtime.webDir` | 服务器 `nginx.webRoot` 下的静态目录名（安全相对路径）；基座（`role=master`）缺省用工程 id 并输出 NOTE；微应用（`role=micro`）缺省输出 NOTE 并跳过其 location；例如基座 `portal`，微应用 `admin`/`files`/`viewer` |
| Doctor | 体检命令：默认只读（L0），`--fix`/`--fix=L1` 清理陈旧租约/实例/锁/tmp；检查配置告警、版本、build 命令、目录、gitignore、租约/实例、锁、tmp、目标 mode 归档（`current` 按策略解析，snapshot 按 `manifest.projects[].current` 校验）；L2/L3 未实现；退出 0 健康 / 1 有问题 / 2 配置或用法错误 |
| micro-devkit | 历史私有参考工具（源码保留、未改动、不删除）；0.3.0 不依赖也不兼容它：不读取其 `dev.config.ts`，不使用其端口注册表，不共享代码；试点工作区已切到 orkit（`dev.config.ts` 已删、脚本改写、nginx 重新生成），但**未合并 `main`、未部署** |
| blog-platform | 多语言验证对象（单仓 Vite + Maven；工作区外）：2026-12-24 迁 v1 `orkit.config.ts` + `versions.json`（0.1.0），完成 plan/build/dev/start/stop/release（dev+prod）/status/doctor 与 Spring jar 后台启停回归；见 §6.2 |
| P0-1 / P0-2（已作废） | 旧的 micro-devkit 兼容层方案（只读兼容层 / `fromRegistry` 两阶段与注册表），已被 R0 原生模型取代；0.3.0 不保留兼容 |
| 状态根 `.orkit/` | 本机状态与日志根（不入库）：`state/`（tasks、install、ports.json、instances.json、release-state-<mode>.json）、`logs/{dev,start,<task>}/`、`locks/{dev,instances,release}.lock`、`tmp/`；`cache/tasks`、`generated/env`、`run` 为目录骨架（当前无写入方） |
| `PORT` / `ORKIT_PORT` | `dev`/`start` 预分配后注入的端口环境变量；应用必须读取并在被占时快速失败（`strictPort`），才能配合启动期冲突重试 |

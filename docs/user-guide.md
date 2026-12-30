# Orkit 使用手册（当前可用版）

> 名称：**Orkit**（原 devkit；2026-12-30 更名，`Orchestration Kit` / 开发编排套件）。包名/CLI/配置/状态目录/环境变量映射见 [migrations/rename-orkit.md](migrations/rename-orkit.md)。

> 适用版本：`orkit@0.3.0-beta.1` 源码（R0 原生微前端模型已完成 2026-12-21；P0-3 `start`/`stop`/`restart` 后台常驻启停已完成 2026-12-24；P0-4 `release.strategy: 'project' | 'snapshot'` 双策略已完成 2026-12-24；P0-5 `orkit nginx` nginx 配置生成已完成 2026-12-24（只生成配置，不执行同步/reload）；P0-6 多语言适配与回归已完成 2026-12-24：任务覆盖 `cwd`/`env`/`timeoutMs` 生效、`maven-module` 补 `dev`/`start` 默认命令、blog-platform 迁 v1 配置并完成全链路回归；**2026-12-25 `release` 增量**（提交 `a1e29b8`）：TTY 交互式版本选择（patch/minor/major/不升版本/仅打包/取消）、snapshot 策略 `--bump`、仅打包 `--pack-only`（不动版本/current/发布状态）；`pnpm test` **105/105**，publish dist 62 项；2026-12-28 增量：仅打包默认并入 `release/packages/<releaseId>/`（正式发布清空时保留）、`release.artifacts[].to` 路径模板、`release.hooks.afterPack/afterRelease` 产物钩子（见 §5.11「自定义产物」）。
> 本手册只写**已经能用**的功能，未实现的能力统一列在 §9「已知限制」。
> 设计背景见 [design.md](design.md)、[decisions.md](decisions.md)；需求基线见 [requirements-baseline.md](requirements-baseline.md)。

## 目录

1. [它是什么、能解决什么问题](#1-它是什么能解决什么问题)
2. [5 分钟快速开始](#2-5-分钟快速开始)
3. [核心概念](#3-核心概念)
4. [配置文件怎么写](#4-配置文件怎么写)
5. [命令参考](#5-命令参考)
6. [使用场景示例](#6-使用场景示例)
7. [状态目录与产物](#7-状态目录与产物)
8. [退出码、JSON 输出与 CI 用法](#8-退出码json-输出与-ci-用法)
9. [已知限制与常见问题](#9-已知限制与常见问题)
10. [示例索引与术语表](#10-示例索引与术语表)

---

## 1. 它是什么、能解决什么问题

orkit 是一个**工作区级生命周期编排器**：用一份 `orkit.config.ts` 描述你的仓库和工程，然后：

- **单仓多语言**：一个仓库里同时有 Vite 前端、Maven/Spring 后端、Node 库 → 按依赖顺序构建、发布归档、体检；
- **微前端（qiankun 类）**：基座 + N 个微应用 + 后端 → 一条命令启动全部、端口自动协调、打印浏览器入口地址表；
- **多仓**（配置模型支持，模板见 `examples/multi-repo`）；
- 没覆盖到的语言/框架：`kind: 'script'` 用任意 shell 命令接入。

它**不做**什么：不替代 Maven/pnpm/Vite 的编译打包，不做 CI/CD 平台，不做容器编排；跨仓/跨语言/跨生命周期的"编排、状态、归档"才是它负责的。

### 当前能力一览（2026-12）

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| `plan` 看图/顺序 | ✅ | 缓存列恒 `unknown` |
| `install` 依赖安装 + 安装戳 | ✅ | 按适配器默认命令或 `tasks.install` |
| `build` 拓扑构建 | ✅ | 无条件串行；失败工程的**直接下游**（`dependsOn` 直接引用失败工程）标记跳过；被跳过的工程不再级联传递到更下游 |
| `dev` 开发态启动 | ✅ | 启动前端口预分配（`fixed`/`preferred`/`range`）+ 注入 `PORT`/`ORKIT_SERVICES`、启动期冲突检测与重试、健康门禁、聚合日志、Ctrl+C 整组停止；只做前台会话（实例 `source: 'dev'`） |
| `status` 总览 | ✅ | 版本/最近构建/实例（含来源 `start` / `dev`）/发布版本 |
| `release` 构建 + 归档 | ✅（`project` + `snapshot` 双策略；TTY 交互选版本；仅打包） | `project`：manifest、history、SHA256SUMS、current、`--bump`；`snapshot`：根 `package.json.releases` 版本源、清空 `outDir` 重建、`<to>/<version>` + current、`release-info.json`、`--strategy`/`--force`/`--yes`/`--bump`；**TTY 下交互选择 patch/minor/major/不升版本/仅打包/取消**（`--no-prompt` 关闭）；**仅打包 `--pack-only`** 不升版本、不碰 current/发布状态，默认输出 `release/packages/<releaseId>/`（与正式发布共用 `release/` 根；`--pack-dir` 可改）；**`outDir` 每次清空重建（保留仅打包目录），只能放生成物，手工文件会被删除且不备份**；`to` 支持路径模板，`release.hooks.afterPack/afterRelease` 可自定义产物操作（§5.11）；见 §5.11 |
| `doctor` 体检 + L1 修复 | ✅ | 端口租约/实例/锁/tmp/归档校验 |
| `micro plan` 微前端只读诊断 | ✅ | 仅原生 `orkit.config.ts`：`PLANNED / LIVE / ENTRY`（不读 legacy 配置、不读注册表） |
| `orkit/dev` helper（原生） | ✅ | `devPort/devServices/devService/createDevProxies/isOrkitDev/parseDevServices`；只读 `dev` 注入的 `PORT`/`ORKIT_SERVICES`，不是兼容层 |
| `start` / `stop` / `restart` 后台常驻启停 | ✅（P0-3，2026-12-24） | `start` detached 后台启动、健康门禁通过后返回；`stop` 只停后台实例（身份校验 + SIGTERM→6s→SIGKILL，可选 `tasks.stop`）；`restart` = stop + start；见 §5.5–5.7 |
| nginx 配置生成 | ✅（P0-5，2026-12-24） | `orkit nginx`：按配置生成 server 配置（基座/微应用/API/直连代理/WebSocket/静态资源长缓存），默认写 `deploy/nginx.conf`，`--stdout` 只打印；只生成配置，不执行同步/reload；见 §5.10 |
| 任务缓存 / `--affected` | ❌ Phase 1 | 每次全量构建 |
| `deploy` / `rollback` / `init` / `logs` / `repo sync` | ❌ | 见 §9 |
| 发布到 npm | ⏸ 暂缓 | 目前通过源码或 `file:` 依赖使用（见 §2） |

---

## 2. 5 分钟快速开始

### 2.1 环境要求

| 项 | 要求 |
| --- | --- |
| Node | **≥ 22.12**（22 LTS / 24 LTS 可用；不支持 18/20） |
| pnpm | 10.x（仓库 `packageManager: pnpm@10.28.2`） |
| 系统 | macOS / Linux（Windows 暂不支持） |

### 2.2 运行 CLI 的三种方式（npm 尚未发布）

**方式 A：在 orkit 仓库内直接跑源码（推荐先这样体验）**

```bash
cd /path/to/orkit
pnpm install
node packages/orkit/bin/orkit.mjs --help
# 或：pnpm orkit --help
```

`bin/orkit.mjs` 优先运行 `src/cli.ts`（Node 直接剥离 TS 类型），所以仓库内**改完代码即生效、无需构建**。

**方式 B：不安装，指向别人的项目（加 `-C` 指定工作区）**

```bash
node /path/to/orkit/packages/orkit/bin/orkit.mjs -C /path/to/your-project plan
node /path/to/orkit/packages/orkit/bin/orkit.mjs -C /path/to/your-project status
```

**方式 C：作为依赖装进别的项目（模拟 npm 安装）**

```bash
# 1) 先在 orkit 里生成发布产物 packages/orkit/publish/
cd /path/to/orkit && pnpm build:publish

# 2) 在使用方项目里加 file: 依赖（注意指向 publish/ 目录）
cd /path/to/your-project
pnpm add -D "orkit@file:/path/to/orkit/packages/orkit/publish"

# 3) 使用
pnpm exec orkit --help
```

> ⚠️ `file:` 安装的是**快照**：orkit 源码更新后需要在使用方重新 `pnpm install --force`。
> 正式发 npm 后会变成升级版本号；当前发布流程仍在 P0-0 待办中。
> 代码里也可以 `import { defineWorkspace } from 'orkit'` 或
> `import { devPort, devServices, devService, createDevProxies } from 'orkit/dev'`
> （原生 dev helper，供应用在 `vite.config.ts` 等位置读取 `orkit dev` 注入的环境变量；走发布产物 dist）。

### 2.3 第一条命令：看一个真实工作区

```bash
cd /path/to/orkit

# 看自定义模式示例的工程图与执行顺序
node packages/orkit/bin/orkit.mjs -C examples/custom-modes plan
```

真实输出：

```text
[orkit] 工作区 .../examples/custom-modes（1 个仓库 / 2 个工程）
[orkit] 配置 .../examples/custom-modes/orkit.config.ts；profile=dev；mode=prod
[orkit] 节点:
NODE            COMMAND         DEPENDS         INPUTS  CACHE
self/api:build  node build.mjs  -               5       unknown
self/web:build  node build.mjs  self/api:build  6       unknown
[orkit] 执行顺序:
[orkit]   1. self/api
[orkit]   2. self/web
```

再体会一下微前端：

```bash
# 只读：基座 + 2 个微应用，端口/入口一览
node packages/orkit/bin/orkit.mjs -C examples/micro-frontend micro plan

# 真正启动：3 个进程 + 入口地址表；按 Ctrl+C 停止
node packages/orkit/bin/orkit.mjs -C examples/micro-frontend dev

# 后台常驻（健康门禁通过后返回），之后用 status 查看、stop 停止
pnpm orkit -C examples/micro-frontend start
pnpm orkit -C examples/micro-frontend status   # INSTANCE 列 :5250 running (start)
pnpm orkit -C examples/micro-frontend stop
```

---

## 3. 核心概念

```text
Workspace（工作区 = 配置文件所在目录）
├── Repo（git 仓；单仓默认 self: '.'，可多个）
│   └── Project（工程：root + kind；id 全局唯一，内部用 repoId/projectId 全限定）
│       ├── tasks（install / build / dev ... 的命令覆盖）
│       ├── outputs（产物声明）→ build 产物 / release 归档
│       ├── dependsOn（构建依赖，决定 build 顺序与发布跳过）
│       ├── runtime（dev / start 用：端口 / 健康检查 / 微前端角色；role/entryPrefix/webDir 亦供 nginx 生成）
│       └── release（是否参与发布、版本、布局、归档规则）
├── versions.json（可选；版本事实源之一）
└── 状态：.orkit/（orkit 自己的状态与日志）
```

| 概念 | 一句话 | 例子 |
| --- | --- | --- |
| Workspace | 配置文件所在目录就是工作区根 | `examples/custom-modes` |
| Repo | 一个 git 仓库；单仓不用写，默认 `{ self: { path: '.' } }` | `repos: { self: { path: '.' } }` |
| Project | 可构建/运行/发布的单位；`root` 相对仓库根 | `{ root: 'apps/web', kind: 'vite-app' }` |
| kind | 适配器：决定默认 inputs/outputs/命令 | `vite-app` / `maven-module` / `node-lib` / `script` |
| 全限定 id | 内部/状态/发布一律 `repoId/projectId`；CLI 短名唯一时可用 | `self/api` 可写 `api` |
| task | 工程上的动作：`install/build/dev/start/stop/...` | `tasks: { build: 'pnpm run build' }` |
| mode | 构建/发布目标：`dev`、`prod`（默认）、任意 kebab-case 自定义（`staging`、`canary`） | 不同 mode 可有不同命令、不同归档目录 |
| outputs | 产物声明：字符串或 `{ id, path, type: 'dir'\|'file'\|'glob', exclude? }`；支持 `{mode}` 占位 | `['.output/dist_{mode}']` |
| runtime | 运行期配置（`dev` / `start` 共用）：端口、健康检查、微前端角色/入口；`role`/`entryPrefix`/`webDir` 也供 `nginx` 配置生成 | 见 §4.4 |
| release | 发布配置：是否参与、显式版本、布局、归档规则 | `release: { enabled: true }` |

**mode 的语义**（`dev` 与其他模式不同）：

- 归档根（`project` 策略）：`dev` → `release-dev/`；`prod` → `release/`；自定义 → `release.modeDirs[name]` 或 `release-<mode>/`；
- 命令解析：任务命令可写字符串（所有模式共用）或对象 `{ default: '...', staging: '...' }` → `command[mode] ?? command.default`；
- 严格度（`project` 策略）：`dev` 允许覆盖、不检查脏仓、不写 history/状态；`prod` 与自定义模式默认严格（脏仓需 `--allow-dirty`、已存在版本拒绝覆盖、写 history）。

> `snapshot` 策略的 mode 语义不同：所有模式共用 `release.outDir`（忽略 `devOutDir`/`modeDirs`），每次清空重建（仅打包目录 `<packOutDir>` 默认 `release/packages/` 保留）；`dev` 版本目录恒为 `dev`、不写 history/发布状态（仍写 `manifest.json` 与 `release-info.json`）。详见 §5.11。

**kind 默认值速查**：

| kind | install | build | dev | 默认 outputs |
| --- | --- | --- | --- | --- |
| `vite-app` | 按锁文件：pnpm/yarn/npm | `pnpm run build` 等 | `pnpm run dev` 等 | `dist/` |
| `node-lib` | 同上 | 同上 | 无（不参与 dev） | `dist/` |
| `maven-module` | 无（跳过） | `mvn -B -DskipTests package` | `mvn -B -DskipTests spring-boot:run`（单模块 Spring Boot；`start` 同此默认；多模块聚合用 `tasks.start` 覆盖） | `target/*.jar`（排除 sources/original） |
| `script` | 无 | 无 | 无 | **必须显式声明** `inputs` 与 `outputs` |

> 包管理器检测看**工程目录下**的锁文件（`pnpm-lock.yaml` → pnpm；`yarn.lock` → yarn；`package-lock.json` → npm）；都没有则回退 `npm install`。
>
> **`maven-module` 默认命令（P0-6，2026-12-24）**：`build` 仍为 `mvn -B -DskipTests package`；`dev`/`start` 新增默认 `mvn -B -DskipTests spring-boot:run`（面向单模块 Spring Boot 工程；`dev` 取 `tasks.dev`，`start` 取 `tasks.start`，覆盖后优先）；`install` **仍无默认**——`orkit install` 对该类工程显示 `skipped`（适配器无 install 任务），依赖由 build 触发下载，需要时可显式配置 `tasks.install`。多模块聚合工程（如 blog-platform 的 `blog-server`：父 pom 聚合 `blog-common`/`blog-web`，可执行模块是 `blog-web`）不能直接用默认 `spring-boot:run`，需用 `tasks.start` 覆盖（如 `java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev`，见 §6 场景 A）。

---

## 4. 配置文件怎么写

### 4.1 文件位置与格式

- 文件名优先级：`orkit.config.ts` → `.mjs` → `.js` → `.json`；同一目录多份会报错；
- 从当前目录（或 `-C` 目录）**向上查找**，找到的第一个即工作区根；
- `.ts` 由 Node 直接加载，**不需要构建**；不写 import 的纯对象也可以：

```ts
// 最小示例：一个 Vite 前端
export default {
  schemaVersion: 1,
  projects: {
    web: {
      root: 'apps/web',
      kind: 'vite-app',
      release: { enabled: true },
      runtime: { port: { preferred: 5173 }, health: { http: '/' } },
    },
  },
}
```

> 写成 `import { defineWorkspace } from 'orkit'` 也可以（只提供类型提示 + 恒等返回）；外部项目没装包时直接用 `export default { ... }` 即可。

### 4.2 顶层字段

| 字段 | 说明 |
| --- | --- |
| `schemaVersion` | 固定 `1`（可省） |
| `repos` | 仓库表；默认 `{ self: { path: '.' } }`。每项 `{ path, url?, ref?, managed? }` |
| `projects` | **必填**，工程表；键可写短 id（单仓/全局唯一）或 `repoId/projectId`（多仓推荐全限定） |
| `release` | 全局发布默认：`{ strategy?: 'project' \| 'snapshot', layout?: 'versioned' \| 'flat', outDir?: 'release', devOutDir?: 'release-dev', modeDirs?: { staging: 'release-staging' }, keep?: 5, packOutDir?: '<outDir>/packages', hooks?: { afterPack?: (ctx) => void \| Promise<void>, afterRelease?: (ctx) => void \| Promise<void> } }`。`strategy` 默认 `project`；`snapshot` 下所有模式共用 `outDir`（忽略 `devOutDir`/`modeDirs`），`layout` 仍取工作区 `release.layout`（默认 `versioned`，`flat` 也支持）；`packOutDir` 默认 `<outDir>/packages`（即 `release/packages`，实际目录 `<packOutDir>/<releaseId>/`），`snapshot` 清空 `outDir` 时保留它；`hooks` 见 §5.11「自定义产物」；`keep` 暂未生效 |
| `nginx` | 可省；`orkit nginx` 的生成参数：`{ webRoot: '/var/www/example.com', listen?: number, serverName?: string, apiUpstream?: string, apiPrefix?: string, directProxyPrefixes?: string[], clientMaxBodySize?: string, proxyReadTimeoutSeconds?: number, websocketRoutes?: Array<{ path: string, upstream: string, stripPrefix?: boolean, readTimeoutSeconds?: number, accessLog?: boolean }> }`。默认值：`listen` 80、`serverName` `_`、`apiPrefix` `/api`、`clientMaxBodySize` `100m`（仅配置 `apiUpstream` 时输出）、`proxyReadTimeoutSeconds` 600；`websocketRoutes` 条目 `stripPrefix` 默认 `true`、`readTimeoutSeconds` 默认 `3600`、`accessLog` 默认 `false`（输出 `access_log off;`）。一旦声明 `nginx` 段，`webRoot` 必填（服务器静态资源根目录，绝对路径且不含 `..`）；整段省略时 `orkit nginx` 需 `--web-root`（否则 `NGINX_CONFIG`）。未知字段 `UNKNOWN_FIELD`，其余非法值 `NGINX_CONFIG`；见 §5.10 |
| `defaults` | `{ concurrency?, env?, toolchain? }`（目前仅 `toolchain` 参与 manifestHash，其余未生效） |
| 其他 | `profiles`、`deploy` 可写但当前不生效 |

### 4.3 工程字段

| 字段 | 说明 |
| --- | --- |
| `repo` | 所属仓库 id；单仓可省；多仓必须 |
| `root` | **必填**，工程目录（相对仓库根，不能越出仓库；目录必须存在） |
| `kind` | **必填**，`vite-app` / `maven-module` / `node-lib` / `script` |
| `dependsOn` | 构建依赖（工程 id 或 `repo/project`）；决定 `plan`/`build` 的顺序与 release 跳过 |
| `runtimeDependsOn` | 运行期依赖：影响 `dev` 的启动分层、健康门禁与闭包拉起；`start` 只按依赖闭包逐个启动（不做拓扑分层，见 §5.5） |
| `inputs` / `lockfiles` | 输入 glob（`plan` 统计输入数）、参与 install 戳的锁文件；默认由 kind 提供；`script` 必须声明 `inputs` |
| `outputs` | 产物声明数组；默认由 kind 提供；`script` 必须声明 |
| `tasks` | 任务覆盖：`install/build/dev/start/stop/...`，值有三种形态：① 字符串（所有模式通用的命令）；② 不含 `command` 的对象：按模式命令表 `{ default: '...', staging: '...' }`，值必须是字符串；③ 含 `command` 的对象 `TaskOverrideObject`（示例见下）。**有效字段**：`command`、`cwd`（相对工程根解析，也可写绝对路径）、`env`（`EnvMap`：`string \| number \| boolean \| null`，`null` 删除该变量；合并顺序 `process.env` → 工程 `env.defaults` → 任务 `env` → 调用方注入 `env`，调用方最高）、`timeoutMs`（正数毫秒，传给子进程执行器：超时 SIGTERM → 5s 后 SIGKILL；调用方 `timeoutMs` 优先）；`inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` 仍仅解析、不生效。`start` 用 `tasks.start` ?? `tasks.dev`，`stop` 可选 `tasks.stop`（见 §5.5–5.7） |
| `env` | `{ required?: string[], defaults?: Record<string, string\|number\|boolean\|null>, secrets? }`；`defaults` 在任务启动时注入、`null` 表示删除该变量；`required` 缺失会报错（**在任务级 `env` 与 `ORKIT_*` 注入之前校验**，因此任务级 `env` 不能用来满足 `required`，需由 `process.env` / `env.defaults` / 外部环境提供）；`secrets` 只校验格式不解析 |
| `runtime` | 见 §4.4 |
| `release` | `{ enabled?: boolean, version?: string, layout?: 'flat'\|'versioned', module?: string, artifacts?: Array<{ from: string \| { prod: string; dev?: string; [mode]?: string }, to: string, exclude?: string[] }> }`；`enabled` 默认 `true`；`version` 必须 semver（`project` 策略版本源）；`module` 对应工作区根 `package.json.releases` 的模块键（默认工程 id）；`artifacts` 仅在 `snapshot` 策略生效（`project` 策略不使用 `module`/`artifacts`）：`from` 相对仓库根（字符串可含 `{mode}`，或按模式对象、缺失 mode 回退 `prod`）、`to` 必填且相对 `outDir`（支持模板 `{project}` `{repo}` `{module}` `{mode}` `{strategy}` `{releaseId}` `{version}`，见 §5.11）、`exclude` 为字符串数组（仅通配文件名子串排除） |

**旧字段仍可读取**（会输出弃用告警）：`dir → root`、`type → kind`（`vite → vite-app`、`maven → maven-module`）、`version → release.version`、`build → tasks.build`、`release: true/false → release.enabled`、省略 `repos` 等价单仓 `self`。

**`TaskOverrideObject` 示例**（`tasks.<name>` 为含 `command` 的对象，可带 `cwd`/`env`/`timeoutMs`）：

```ts
// orkit.config.ts（节选）
projects: {
  api: {
    // root/kind/outputs 等略
    env: { defaults: { NODE_ENV: 'production', LEGACY_FLAG: '1' } },
    tasks: {
      // ① 字符串：build: 'node build.mjs'
      // ② 不含 command 的对象（按模式命令表）：build: { default: 'node build.mjs', staging: 'node build.mjs --variant=staging' }
      // ③ 含 command 的对象（TaskOverrideObject）：
      build: {
        command: { default: 'node build.mjs', staging: 'node build.mjs --variant=staging' }, // command：字符串或按模式对象
        cwd: '../shared',              // 相对工程根解析（也可写绝对路径）；默认工程根
        env: { NODE_ENV: 'development', DEBUG: 1, LEGACY_FLAG: null }, // 覆盖 env.defaults；null 删除该变量
        timeoutMs: 120000,             // 正数毫秒；超时 SIGTERM → 5s 后 SIGKILL
      },
    },
  },
}
```

> **生效范围（按当前实现）**：任务覆盖的 `cwd`/`env`/`timeoutMs` 在 `runTask` 执行路径生效——`install`、`build`、`stop`（`tasks.stop`）、`release` 构建（含 `snapshot`）以及 `start` 的启动前构建；调用方显式 `cwd` 优先（如 `snapshot` 构建固定在仓库根执行）。`dev`/`start` 的**常驻进程**目前仍以工程根为 cwd、由启动流程注入 `PORT`/`ORKIT_SERVICES` 等，不读取任务级 `cwd`/`env`/`timeoutMs`（`command` 仍正常解析）。`env` 合并优先级：`process.env` → 工程 `env.defaults` → 任务 `env`（`null` 删除）→ 调用方注入 `env`（最高）。

### 4.4 `runtime`（dev / start / nginx 用）

```ts
runtime: {
  // 端口（三选一；不写则不分配端口）
  port: { fixed: 8080 }            // 固定；被占直接失败 PORT_CONFLICT，不重试
     | { preferred: 3000 }         // 首选；首选空闲即保留，被占的从首选向上顺延（≤ +100，不挤走其他工程的首选）
     | { range: [4000, 4099] },    // 区间内取第一个空闲；耗尽报 PORT_EXHAUSTED
  // 健康检查（不写则只等端口可连；无端口视为通过）
  health: { http: '/actuator/health', expectStatus?: 200 }
     | { tcp: 5432 }
     | { exec: 'curl -fsS http://127.0.0.1:8080/health' },
  healthPolicy: { intervalMs: 500, timeoutMs: 30000 }, // 轮询间隔/总超时（retries 未生效）
  basePath: '/api',                // 仅用于拼接展示地址与 ORKIT_BASE_PATH
  cyclePolicy: 'allow' | 'break',  // 运行依赖成环时：只有声明了该字段的环节点会被放行（未完全实现启动策略）

  // —— 微前端角色（原生模型，可选）——
  role: 'master' | 'micro',        // master=基座（浏览器入口）；micro=微应用
  entryPrefix: '/admin',           // 微应用必填：Vite base / 同源代理前缀（/ 开头、不以 / 结尾、全局唯一）
  entryPath: '/admin',             // 微应用必填：浏览器入口路由（qiankun activeRule）
  entryProject: 'web',             // 入口工程；缺省取唯一 role=master 的工程
  webDir: 'web-admin',             // 服务器静态目录名（nginx 生成用：基座/微应用在 webRoot 下的目录名；须为安全相对路径）
}
```

**`runtime.webDir` 与 nginx 生成**：`webDir` 是 `nginx.webRoot` 下的静态目录名（相对路径、不含 `..`，如 `web` / `web-admin`）。
- 基座（`role: 'master'`）：`webDir` 决定基座静态根目录；未配置时 `orkit nginx` 用工程 id 作为目录名，并在生成的配置里输出 `# NOTE: 基座工程 "<id>" 未配置 runtime.webDir，已用工程 id "<id>" 作为目录名`；
- 微应用（`role: 'micro'`）：需要 `entryPrefix`（必填）与 `webDir`；未配置 `webDir` 时输出 `# NOTE: 微应用 "<id>" 未配置 runtime.webDir，已跳过其 location 规则` 并跳过该微应用（不生成其 location）；
- 顺序：基座取唯一的 `role=master` 工程，微应用按 `projects` 声明顺序渲染 location；没有 master 时 `orkit nginx` 报 `MICRO_MASTER_MISSING`。`versioned` 布局下 `root`/`alias` 指向 `<webRoot>/<webDir>/current`（回滚只切 `current` 软链）；`flat` 布局直接指向 `<webRoot>/<webDir>/`。

**`dev` 如何决定启动顺序**：按 `runtimeDependsOn` 分层（Kahn），同层并行；每层内所有工程健康检查通过后才启动下一层。`dev` 只启动声明了 `runtime` 的工程。
`dev` 永远使用 `dev` 模式执行命令，不需要也不接受 `--mode`。

`start` 复用同一套 `runtime`、端口预分配与 `PORT` / `ORKIT_SERVICES` 注入，但**不做绑定期端口冲突重试**（只在分配期避让；`--port-retries` 只属于 `dev`）；命令解析与启动前构建规则见 §5.5。

**`dev` 的端口分配与环境变量注入**（0.3.0 原生模型）：

- **分配时机**：`orkit dev` 在 spawn 子进程**之前**一次性为本次会话的全部 runtime 工程分配端口 —— `fixed` 先校验并保留（被占直接 `PORT_CONFLICT`，不重试）；`preferred` 两阶段（首选空闲即保留；被占的从首选向上扫描 ≤ +100 顺延，不会挤走其他工程的首选）；`range` 取区间内第一个空闲（耗尽 `PORT_EXHAUSTED`）。没有再分配、自领或注册表。
- **注入所有 runtime 子进程的环境变量**：
  - `PORT`、`ORKIT_PORT`：分配到的端口（未声明端口的工程不注入）；
  - `ORKIT_SERVICES`：JSON 对象，全限定 projectId → `{ port, role: 'master'|'micro'|'service', entryPrefix?, entryPath?, entryUrl? }`（本次会话中**分配到端口的工程**；未声明 `runtime.port` 的工程不在其中；`start` 只包含通过启动前构建的已就绪工程）；
  - `ORKIT_BASE_PATH`：若配置了 `runtime.basePath`；
  - `ORKIT_MODE` / `ORKIT_PROFILE` / `ORKIT_PROJECT`。
- **应用约定**：`server: { port: Number(process.env.PORT), strictPort: true }` —— 拿不到端口快速失败，由 orkit 换端口重试；**不要**像 Vite 默认那样在被占时自己顺延。应用侧可用 `orkit/dev` 的 helper 读取（见 §6 场景 C）。
- **启动期端口冲突重试**（分配后、bind 前被外部进程抢占）：orkit 判定（分配端口被本进程组之外的进程监听，或输出含 `EADDRINUSE` / `Port N is already in use` / `BindException`）→ 重新分配并重启所有非 `fixed` 工程（健康的 `fixed` 工程如后端 8080 保留不重启）；默认最多重试 3 次，可用 `--port-retries <n>`（0-20，0 关闭）调整；`fixed` 工程冲突不重试；重试耗尽后按**最后一次失败原因**报错（通常 `HEALTH_TIMEOUT` 或 `DEV_EXITED`）、退出 1（`PORT_CONFLICT` 仅用于分配期 `fixed` 被占；`range` 无可用端口为 `PORT_EXHAUSTED`）。
- **会话锁**：同一工作区同一时刻只允许一个 dev 会话（`.orkit/locks/dev.lock`）。

### 4.5 校验与报错

加载期一次性收集全部错误并退出（退出码 2），常见错误码：

| 错误码 | 含义 |
| --- | --- |
| `UNKNOWN_FIELD` | 出现未声明的字段（严格模式） |
| `PROJECT_ROOT` / `PROJECT_KIND` / `PROJECT_TASKS` | 工程目录/类型不合法；`PROJECT_TASKS`：`tasks` 非对象、未知任务名、任务值既非字符串也非对象、`command` 为空/类型非法（含按模式对象的模式值非字符串）、`cwd` 非非空字符串、`env` 非对象或其值不是 `string \| number \| boolean \| null`、`timeoutMs` 非正数（或非有限数字）；加载期一次性收集报错，退出 2 |
| `PROJECT_PORT` / `PROJECT_HEALTH` | runtime 端口/健康检查配置非法 |
| `PROJECT_ENTRY` / `PROJECT_ROLE` / `MICRO_ENTRY_PROJECT` / `MICRO_MASTER_MULTIPLE` / `MICRO_ENTRY_PREFIX_DUPLICATE` / `PROJECT_WEB_DIR` | 微前端角色/入口配置问题；`runtime.webDir` 非法（须为安全相对路径且不含 `..`）报 `PROJECT_WEB_DIR` |
| `NGINX_CONFIG` / `MICRO_MASTER_MISSING` | `nginx` 段非法（`webRoot` 非绝对路径或含 `..`、`listen` 非 1–65535 整数、`serverName`/`apiUpstream`/`apiPrefix`/`clientMaxBodySize` 为空、`directProxyPrefixes` 非字符串数组、`proxyReadTimeoutSeconds` 非正整数、`websocketRoutes` 非数组或条目 `path`/`upstream` 缺失、`stripPrefix`/`accessLog` 非布尔、`readTimeoutSeconds` 非正整数）→ `NGINX_CONFIG`；`orkit nginx` 缺 `webRoot`（配置无 `nginx` 段且未传 `--web-root`）或 `webRoot` 非绝对路径/含 `..` → `NGINX_CONFIG`；生成时没有 `role=master` 工程 → `MICRO_MASTER_MISSING`（两者均 `ConfigError` 退出 2） |
| `GRAPH_CYCLE` | `dependsOn` 成环 |
| `PROJECT_OUTPUT_OVERLAP` | 两个工程的产物路径重叠 |
| `VERSIONS_MIXED` / `VERSIONS_SEMVER` / `VERSIONS_PROJECT` | `versions.json` 键混用/版本非 semver/工程不存在 |
| `RELEASE_STRATEGY` / `PROJECT_RELEASE` | 工作区 `release.strategy` 非法 / 工程 `release.module`、`release.artifacts` 字段不合法 |
| `SNAPSHOT_MODULE_DUPLICATE` / `SNAPSHOT_ARTIFACTS_MISSING` | `snapshot` 策略下启用工程的模块键重复 / 缺少 `release.artifacts`（`release.strategy: 'snapshot'` 时加载期报出） |

> 找不到配置文件时报错会提示"请运行 orkit init"——`init` 尚未实现，请手动创建 `orkit.config.ts`。

---

## 5. 命令参考

**全局参数**（所有命令可用）：

| 参数 | 说明 |
| --- | --- |
| `-C, --cwd <dir>` | 起始目录（仍会向上找配置文件） |
| `--json` | 机器可读输出到 stdout，人类日志写 stderr |
| `--no-color` | 禁用 ANSI 颜色 |
| `-v, --verbose` | 展开细节（哈希、跳过的原因等） |
| `-q, --quiet` | 只保留最终结果与错误 |
| `-y, --yes` | 确认清空重建 `outDir`（仅 `snapshot` 发布：非 dry-run、发布集非空且 `outDir` 已存在且非空时需要；其他命令仍无交互确认）。清空会删除 `outDir` 内未声明的手工文件且不备份，`outDir` 只能放生成物；仅打包目录 `<packOutDir>`（默认 `release/packages/`）保留（见 §5.11） |
| `--profile <name>` | 环境 profile 名（默认 `dev`；仅透传为 `ORKIT_PROFILE`，分层合并未实现） |
| `-h, --help` | 打印帮助 |
| `--project <id...>` | 多数命令支持，可重复或逗号分隔；短名需全局唯一 |
| `--mode <name>` | `plan/install/build/status/release/doctor` 支持，默认 `prod` |

### 5.1 `plan` — 看工程图与执行顺序

```text
orkit plan [--project <id...>] [--tasks build] [--mode <name>] [--json]
```

- 输出节点表（NODE / COMMAND / DEPENDS / INPUTS / CACHE）、分层执行顺序、graphHash；
- `CACHE` 恒为 `unknown`（缓存未实现）；`--affected` / `--since` 会直接报错（Phase 1）。

### 5.2 `install` — 安装依赖并记录安装戳

```text
orkit install [--project <id...>] [--mode <name>] [--force]
```

- 按仓库分组：**同仓串行、跨仓并行**；
- 安装戳 = 安装命令 + 锁文件内容 + Node 版本；未变化则 `skipped`（`--force` 强制重装）；
- 没有 install 命令的工程（如 `maven-module`、未配 tasks.install 的 `script`）显示 `skipped（适配器无 install 任务）`；
- 结果写入 `.orkit/state/install/<repo>__<project>.json`。

### 5.3 `build` — 按依赖图构建

```text
orkit build [--project <id...>] [--mode <name>] [--json]
```

- 按 `dependsOn` 拓扑分层、层内串行执行；
- 某工程失败 → 其**直接下游**（`dependsOn` 直接引用该失败工程）标记 `skipped（依赖失败）`，无关分支继续；被跳过的工程不计入失败集合，因此**不会级联跳过**更下游（已知边界）；
- 每次全量执行（无缓存）；`--no-cache`、`--concurrency` 只给告警，`--continue` 无额外效果；
- 失败返回 1；日志在 `.orkit/logs/build/<repo>__<project>__build.log`。

### 5.4 `dev` — 前台开发态启动

```text
orkit dev [--project <id...>] [--open] [--no-health] [--keep-going] [--port-retries <n>] [--json]
```

- 只启动声明 `runtime` 的工程（不指定 `--project` 时选全部）；显式指定未声明 runtime 的工程会报错；
- 自动把 `runtimeDependsOn` 的依赖工程一起拉起（闭包）；
- **选择微应用（`role=micro`）时自动带上其入口工程（`role=master`）**，保证基座被拉起、地址表 ENTRY 可计算；
- **命令解析**：任务覆盖优先——`tasks.dev` ?? `tasks.start`；否则用 kind 的默认 `dev` 命令（`vite-app`：按锁文件检测的 `pnpm run dev` 等；`maven-module`：`mvn -B -DskipTests spring-boot:run`，面向单模块 Spring Boot 工程）。注意：`vite-app` / `maven-module` 自带默认 `dev` 命令，只声明 `tasks.start` 时 `dev` 仍走默认 `dev` 命令（要改 `dev` 启动命令请写 `tasks.dev`）；`dev` 是前台会话，不执行 `start` 的「显式 `tasks.start` 先构建」规则（见 §5.5）；
- **端口预分配**：spawn 之前一次性为本次会话的全部 runtime 工程分配端口：`fixed`（被占直接失败 `PORT_CONFLICT`，不重试）/ `preferred`（两阶段：首选空闲即保留；被占的从首选向上扫描 ≤ +100 顺延，不挤走其他工程的首选）/ `range`（区间内第一个空闲，耗尽报 `PORT_EXHAUSTED`）；没有再分配、自领或注册表；
- **环境变量注入**：所有 runtime 子进程都会拿到 `PORT`、`ORKIT_PORT`（分配到的端口；未声明端口的工程不注入）、`ORKIT_SERVICES`（全限定 projectId → `{ port, role, entryPrefix?, entryPath?, entryUrl? }`；仅含分配到端口的工程，未声明 `runtime.port` 的工程不在其中）、配置了 `basePath` 时的 `ORKIT_BASE_PATH`，以及 `ORKIT_MODE` / `ORKIT_PROFILE` / `ORKIT_PROJECT`；应用侧用 `server: { port: Number(process.env.PORT), strictPort: true }` 快速失败，由 orkit 换端口重试（不要自己顺延）；
- **启动期端口冲突重试**：分配后、bind 前被外部进程抢占时，orkit 判定（分配端口被本进程组之外进程监听，或输出含 `EADDRINUSE` / `Port N is already in use` / `BindException`）→ 重新分配并重启所有非 `fixed` 工程（健康的 `fixed` 工程保留不重启）；默认最多 3 次，`--port-retries <n>`（0-20，0 关闭）可调；`fixed` 工程冲突不重试；重试耗尽后按**最后一次失败原因**报错（通常 `HEALTH_TIMEOUT` 或 `DEV_EXITED`），退出 1（`PORT_CONFLICT` 仅用于分配期 `fixed` 被占；`range` 耗尽为 `PORT_EXHAUSTED`）；
- **会话锁**：同一工作区同一时刻只允许一个 dev 会话（`.orkit/locks/dev.lock`）；
- 健康检查：`http` / `tcp` / `exec`；`--no-health` 只等端口可连；
- 日志：同时写 `.orkit/logs/dev/<repo>__<project>.log` 并带 `[repo/project]` 前缀输出到 stderr；
- 实例记录：写入 `.orkit/state/instances.json` 的字段增强为 `source: 'dev'`、`mode: 'dev'`、`logFile`、`pgid`、`psLstart` / `psCommand`（`ps` 采样，用于停止时身份校验）；其余行为不变（仍是前台会话、聚合日志、Ctrl+C 退出 130）；
- 地址表列：`PROJECT / ROLE / PORT / HEALTH / ENTRY / PID / LOG`；
  - `role=master` 或普通服务：ENTRY = `http://127.0.0.1:<自身端口><basePath>`；
  - `role=micro`：ENTRY = `http://127.0.0.1:<入口工程端口><entryPath>`（不是微应用直连端口）；
  - `--open` 优先打开基座入口（macOS 用 `open`，Linux 用 `xdg-open`）；
- 停止：`Ctrl+C`（SIGINT）→ 向各子进程组发 SIGINT → 6s 未退升级 SIGKILL → 清理 `.orkit/state` 租约/实例 → 退出码 **130**；
- 某个子进程提前退出：默认整组停止并退出 1；`--keep-going` 保留其余；`--json` 启动完成后先输出一次地址 JSON（随后继续常驻）。
- 健康超时：`HEALTH_TIMEOUT`（退出 1）；进程提前退出：`DEV_EXITED`；启动期端口冲突重试耗尽：返回最后一次失败原因（`HEALTH_TIMEOUT` 或 `DEV_EXITED`，退出 1）；分配期 `fixed` 被占才是 `PORT_CONFLICT`，`range` 耗尽为 `PORT_EXHAUSTED`。

### 5.5 `start` — 后台常驻启动

```text
orkit start [--project <id...>] [--skip-build] [--force] [--json]
```

- **只启动声明 `runtime` 的工程**：未指定 `--project` 时为全部声明 `runtime` 的工程；显式指定未声明 `runtime` 的工程会报错；
- **工程选择**：与 `dev` 一致 —— 选中微应用（`role=micro`）自动带上入口工程（`role=master`）；按 `runtimeDependsOn` 闭包一起启动（如微前端工程会带上其后端服务）。**顺序差异（已知）**：`start` 按 `dependencyClosure` 顺序逐个启动并等健康——请求工程在前、依赖工程追加在后，**不做 `dev` 的拓扑分层**（也不检测运行图环）；因此多依赖工程如需「后端先于前端」请显式按依赖顺序传 `--project` 或使用 `orkit dev`；
- **后台常驻**：detached 启动，日志写 `.orkit/logs/start/<repo>__<project>.log`（不输出到终端）；健康门禁通过后立即返回（退出 0），进程留在后台，之后用 `orkit stop` / `orkit restart` 管理、`orkit status` 查看；
- **端口**：与 `dev` 相同的启动前统一预分配（`fixed` 被占直接失败、不顺延；`preferred` 两阶段顺延；`range` 取空闲），并注入 `PORT` / `ORKIT_PORT` / `ORKIT_SERVICES` / `ORKIT_BASE_PATH`（以及 `ORKIT_MODE` 等任务环境变量）。**`start` 不做绑定期冲突重试**：只在分配期避让，分配后被外部进程抢占不会自动换端口重来；`--port-retries` 只属于 `dev`；
- **命令解析**：任务覆盖优先——`tasks.start` ?? `tasks.dev`；未覆盖时回退 kind 默认命令（`maven-module`：`dev`/`start` 默认均为 `mvn -B -DskipTests spring-boot:run`，面向单模块 Spring Boot 工程，多模块聚合工程用 `tasks.start` 覆盖为 `java -jar …`，如 §6 场景 A 的 blog-platform `server`；`vite-app` 无默认 `start`，回退 `tasks.dev` 或默认 `dev` 命令）。注意：`maven-module` 自带默认 `start` 命令，只声明 `tasks.dev` 时 `start` 仍走默认 `spring-boot:run`（要换启动命令请显式写 `tasks.start`）。当工程显式声明了 `tasks.start` 且存在 build 命令时，默认先执行一次 build（`mode=dev`，日志/任务记录同 build），`--skip-build` 跳过；只有 `tasks.dev` 的工程不额外构建；
- **实例记录**：写入 `.orkit/state/instances.json`（`source: 'start'`、`health: 'running'`、`pid`、`port`、`command`、`startedAt`、`mode: 'dev'`、`logFile`、`pgid`、`psLstart` / `psCommand`（`ps` 采样，用于停止时身份校验）），并在 `.orkit/state/ports.json` 写端口租约；
- **幂等**：已有存活的后台实例 → 状态 `already-running`（不重复启动，退出 0）；`--force` 先停旧后台实例再启动。若该工程正在前台 `dev` 会话中运行 → 普通模式报 `already-running`（原因：正在前台 dev 会话中运行），`--force` 报 `failed` 并提示先到该终端 Ctrl+C（**不会抢占 `dev` 实例**）；
- **失败**：健康超时或进程提前退出 → 终止该进程组、清理记录，记为 `failed`；构建失败也记 `failed`；有 `failed` 时退出码 1（错误码 `START_FAILED`）；
- **并发**：`start` / `stop` / `restart` 通过 `.orkit/locks/instances.lock` 串行；不会抢占前台 `dev` 会话的实例；
- **`--json`**：成功时 `{ok:true, command:'start', data:{entries:[{projectId, status:'started'|'already-running'|'failed', pid?, port?, log?, reason?}], counts:{started, alreadyRunning, failed}}}`；有 `failed` 时 `ok:false`，`error.code` 为 `START_FAILED`（`details` 为失败条目）；
- **退出码**：`0` 全部成功（含 `already-running`）；`1` 有 `failed`；`2` 用法或配置错误。

`examples/micro-frontend` 的 `start` 真实输出（节选，storage 行略）：

```text
[orkit] self/master 后台启动: node server.mjs (port 5250)（pid 5729，日志 .orkit/logs/start/self__master.log）
[orkit] self/master 已就绪（port 5250），pid 5729；停止请用 orkit stop
[orkit] PROJECT       STATUS   PID   PORT  LOG / REASON
self/master   started  5729  5250  .orkit/logs/start/self__master.log
self/admin    started  5754  5251  .orkit/logs/start/self__admin.log
[orkit] start 完成: 3 启动 / 0 已在运行（后台实例用 orkit stop 停止）
```

### 5.6 `stop` — 停止后台实例

```text
orkit stop [--project <id...>] [--force] [--json]
```

- **只停后台实例**：只处理 `instances.json` 中 `source: 'start'`（由 `orkit start` 启动）的实例；未指定 `--project` 时停全部后台实例；`--project` 支持全限定 id / 唯一短名（配置里已不存在的 id 原样作为 key 尝试）；
- **不碰 `dev` 会话与外部进程**：`source: 'dev'`（前台 `dev` 会话）的记录 → 状态 `skipped`（原因"属于前台 dev 会话，请到该终端按 Ctrl+C 停止"，不发信号）；外部进程不在记录内，不触碰。`--force` 仅用于跳过身份校验（同时不执行 `tasks.stop`），**不会**去停 `dev` 会话实例；
- **身份校验（防 pid 复用误杀）**：pid 存活 + `ps lstart` 启动时间 + `ps command` 命令行与记录一致才动手；不一致 → `refused`（保留记录、提示 `--force`）；进程已不存在 → `cleaned`（清理陈旧记录）；没有采样字段的旧记录按 pid 存活判定；`ps` 不可用的受限环境会降级为仅按 pid 存活判定；
- **停止顺序**：工程声明了 `tasks.stop` 且未 `--force` → 先执行 `tasks.stop`（`runTask`，`mode=dev`），等进程退出最多 6s；否则/失败回退：向进程组（`pgid`）发 `SIGTERM` → 最多等 6s → 仍存活发 `SIGKILL` → 等 2s → 仍存活记 `failed`。成功停止记 `stopped`，SIGKILL 才退出的记 `killed`；
- **清理**：停止成功（`stopped` / `killed` / `cleaned`）后删除实例记录与端口租约；`refused` / `failed` 保留记录；
- **并发**：与 `start` / `restart` 通过 `.orkit/locks/instances.lock` 串行；
- **`--json`**：成功时 `{ok:true, command:'stop', data:{entries:[{projectId, status:'stopped'|'killed'|'cleaned'|'skipped'|'not-running'|'refused'|'failed', pid?, reason?}], counts:{stopped, killed, cleaned, skipped, refused, failed}}}`；`counts.stopped` 统计成功停止数（含 `killed`）；`--project` 指向无实例记录的工程记 `not-running`；有 `refused` / `failed` 时 `ok:false`，`error.code` 为 `STOP_FAILED`；
- **退出码**：`0` 全部成功（含 `skipped` / `cleaned` / `not-running`）；`1` 有 `refused` / `failed`；`2` 用法或配置错误。

示例输出：每个实例一行 `[orkit] self/master: stopped（pid 5729）`，随后是 `PROJECT / STATUS / PID / REASON` 表格，最后 `[orkit] stop 完成: 3 停止 / 0 清理`。

- 重复 `stop`（已无后台实例）：只输出 `stop 完成: 0 停止 / 0 清理`，退出 0；
- 后台实例已被手动杀死：`self/storage: cleaned（pid 6956） — 进程已不存在，已清理陈旧记录`，退出 0；
- 有 `skipped`（`dev` 会话实例）时汇总追加 `/ N 跳过（dev 会话）`（退出码仍为 0）。

### 5.7 `restart` — 重启后台实例

```text
orkit restart [--project <id...>] [--skip-build] [--force] [--json]
```

- **= `stop` + `start`**：先执行停止阶段（只停后台实例：跳过 `dev` 会话实例、做身份校验、`--force` 透传给 `stop`），再执行启动阶段；停止阶段有 `refused` / `failed` 时**中止、不启动**（退出 1）；
- **只重启后台实例**：前台 `dev` 会话的实例请回原终端 `Ctrl+C` 后重新 `orkit dev`；`restart` 不会停它 —— `--project` 选中时 `start` 阶段报 `already-running`，未选中则完全不动；
- 启动阶段等价于 `orkit start`：`--skip-build` 透传；`start` 以 `force: false` 运行（旧后台实例已在停止阶段停掉；仍存活的 `dev` 会话实例保持 `already-running`）；`--force` 只作用于停止阶段（跳过身份校验，也不执行 `tasks.stop`），不用于抢占 `dev` 实例；
- **`--json`**：成功时 `{ok:true, command:'restart', data:{stop: <stop data>, start: <start data>}}`（两阶段各自的 `entries` / `counts`）；停止阶段失败并中止时 `ok:false`、`error.code` 为 `STOP_FAILED`；启动阶段有 `failed` 时 `ok:false`、`error.code` 为 `START_FAILED`（失败时与其它命令一样只输出 `error`，不含 `data`）；
- **退出码**：停止阶段失败为 1；否则取 `start` 的退出码（0 成功含 `already-running`；1 有 `failed`）；`2` 用法或配置错误。

实测（`examples/micro-frontend`）：`start` 后 `restart` → 3 个工程全部停止并重新启动（PID 全部变化，端口不变）；`restart --project admin` → admin 停止并重启，master 报 `already-running`、storage 不动。

### 5.8 `status` — 工程总览

```text
orkit status [--project <id...>] [--mode <name>] [--json]
```

列：`PROJECT / KIND / VERSION / LAST BUILD / INSTANCE / RELEASE / DEPLOY`。`INSTANCE` 显示实例来源：`:5250 running (start)`（`orkit start` 的后台实例）、`:5173 running (dev)`（前台 `dev` 会话）；`--json` 的 `projects[].instance` 增加 `source` 字段（`dev` / `start` / `lease`，`lease` 表示只有端口租约、没有实例记录）。数据来源：`.orkit/state/tasks`、`ports.json`、`instances.json`、目标 mode 的 `manifest.json` 与 `current` 软链。`DEPLOY` 列恒为 `-`（部署未实现）。
- **`--project` 过滤较宽松**：按全限定 id 或短 id 过滤，未知或歧义不报错（多个匹配全部显示）；
- **snapshot 策略的 mode 边界**：snapshot 归档固定在 `release.outDir`（没有 `release-dev/`），因此 `status --mode=dev` 读不到 snapshot 的 dev 归档（RELEASE 显示 `-`）；查看 snapshot 发布结果请用默认 `--mode=prod`（或读到同一 outDir 的模式）；project 策略仍按模式目录正常显示。

### 5.9 `micro plan` — 微前端只读诊断（原生）

```text
orkit micro plan [--json]
```

- 只支持原生 `orkit.config.ts`：不再有 `--config` 参数，不读 micro-devkit 的 legacy 配置，也不读任何注册表；
- 只列 `runtime.role` 为 `master` / `micro` 的工程，输出 `APP / ROLE / DIR / COMMAND / PLANNED / LIVE / ENTRY`：
  - `PLANNED`：配置声明的端口（`fixed` / `preferred` 为声明值，`range` 为区间起点；未声明端口为 `-`）；
  - `LIVE`：`.orkit/state/ports.json` 租约中 pid 存活的端口（无运行中的 `dev` / `start` 实例为 `-`）；
  - `ENTRY`：浏览器入口 —— 基座 = `http://127.0.0.1:<master 端口><basePath>`，微应用 = `http://127.0.0.1:<master 端口><entryPath>`（master 端口优先取 LIVE，否则取 PLANNED）；
- 只读：不探测端口、不写状态、不启动进程；没有微前端工程（无 `role=master/micro`）报 `MICRO_APPS_MISSING`。

### 5.10 `nginx` — 生成 nginx 部署配置（P0-5）

```text
orkit nginx [--web-root <abs>] [--layout flat|versioned] [--listen <port>]
             [--server-name <name>] [--out <path>] [--stdout] [--json]
```

按 `orkit.config.ts` 生成同源部署的 nginx `server` 配置：微前端基座 + 微应用静态站点、API 去前缀代理、直连前缀透传、WebSocket 长连接与静态资源长缓存。**只生成配置**：不构建、不发布、不改 `.orkit` 状态，不执行同步/SSH、`nginx -t` 或 reload。

| 参数 | 说明 |
| --- | --- |
| `--web-root <abs>` | 覆盖 `nginx.webRoot`（服务器静态资源根目录）；须为绝对路径且不含 `..`，否则 `ConfigError NGINX_CONFIG`（退出 2） |
| `--layout <flat\|versioned>` | 覆盖布局；默认取工作区 `release.layout`（默认 `versioned`）；其他值报 `UsageError`（退出 2） |
| `--listen <port>` | 覆盖 `nginx.listen`（默认 `80`）；须为 1–65535 整数，否则报 `UsageError`（退出 2） |
| `--server-name <name>` | 覆盖 `nginx.serverName`（默认 `_`） |
| `--out <path>` | 输出路径：相对工作区根，或绝对路径；默认 `deploy/nginx.conf`；父目录自动创建 |
| `--stdout` | 只把配置文本写到 stdout，不写文件；前后不混入日志（配置加载告警写 stderr）；忽略 `--json` 包装 |
| `--json` | 非 `--stdout` 时输出 `{ ok: true, command: 'nginx', data: { stdout, out, outPath, layout, webRoot, listen, serverName, microApps } }`（`microApps` 为 `role=micro` 工程数） |

- **配置来源与覆盖**：`webRoot` 取 `nginx.webRoot` 或 `--web-root`（`nginx` 段省略时必须传 `--web-root`，否则 `NGINX_CONFIG`）；`--layout` 默认取 `release.layout`；`--listen` / `--server-name` 逐项覆盖配置值（`nginx.listen` / `nginx.serverName`）；其余参数只来自配置。
- **与 release 策略无关**：只读配置与 `release.layout`；`project` 与 `snapshot` 策略均可生成，不依赖是否已发布。
- **布局对应**：`versioned` → 基座 `root <webRoot>/<webDir>/current`、微应用 `alias <webRoot>/<webDir>/current/`；发布/回滚只切各目录的 `current` 软链，本文件与 entry 前缀不变。`flat` → 直接 `<webRoot>/<webDir>[/index.html]`（覆盖式部署，不带 `current`）。
- **基座与微应用**：基座取唯一 `role=master` 工程并固定渲染在前；微应用（`role=micro`）按 `projects` 声明顺序渲染，需要 `entryPrefix`（必填已有）与 `runtime.webDir`。基座未配置 `webDir` → 用工程 id 作目录名，配置内输出 `# NOTE: 基座工程 "<id>" 未配置 runtime.webDir，已用工程 id "<id>" 作为目录名`；微应用未配置 `webDir` → 输出 `# NOTE: 微应用 "<id>" 未配置 runtime.webDir，已跳过其 location 规则` 并跳过（不生成其 location）；没有 master → `ConfigError MICRO_MASTER_MISSING`（退出 2）。
- **API 代理（仅配置 `apiUpstream` 时输出）**：
  - `client_max_body_size <clientMaxBodySize ?? '100m'>;`；
  - `location ^~ <apiPrefix 规整为 /api/>`，`proxy_pass <apiUpstream 去尾斜杠>/;`（`apiPrefix` 默认 `/api`，转发时移除该前缀）；
  - `directProxyPrefixes` 每项一个 `location ^~ <prefix 规整为 /xxx/>`，`proxy_pass <apiUpstream 去尾斜杠>;`（保留原始路径）；
  - 公共代理头（API 与直连）：`proxy_http_version 1.1`、`Host $host`、`X-Real-IP $remote_addr`、`X-Forwarded-For $proxy_add_x_forwarded_for`、`X-Forwarded-Proto $scheme`、`proxy_buffering off`、`proxy_request_buffering off`、`proxy_connect_timeout 30s`、`proxy_send_timeout` / `proxy_read_timeout` 取 `proxyReadTimeoutSeconds`（默认 `600`）。
- **WebSocket（按 `websocketRoutes` 顺序）**：`location ^~ <path 规整为 /xxx/>`；`stripPrefix` 默认 `true` → `proxy_pass <upstream 去尾斜杠>/;`（剥离浏览器侧前缀），`false` → `proxy_pass <upstream 去尾斜杠>;`（保留原始路径）；`readTimeoutSeconds` 默认 `3600`（`proxy_send_timeout` / `proxy_read_timeout`）；`accessLog` 默认 `false` → 输出 `access_log off;`（`true` 不写该行）；同样输出公共代理头，并追加 `proxy_set_header Upgrade $http_upgrade;`、`proxy_set_header Connection "upgrade";`。路由按配置原样渲染，生成器不判断是否仍在使用（如已下线的路由需在迁移时确认）。
- **基座/微应用标签**：基座 `# 主应用（基座）：<id>` + `location / { try_files $uri $uri/ /index.html; }` + `location = /index.html { add_header Cache-Control "no-cache"; }`；微应用 `# 微前端：<id>（<entryPrefix>/ → <webDir>[/current]）` + `location ^~ <entryPrefix>/ { alias <webRoot>/<webDir>[/current]/; try_files $uri $uri/ <entryPrefix>/index.html; }` + `location = <entryPrefix>/index.html { alias <webRoot>/<webDir>[/current]/index.html; add_header Cache-Control "no-cache"; }`。
- **静态资源长缓存**（末尾）：`location ~* \.(?:js|css|woff2?|ttf|png|jpe?g|gif|svg|ico|webp)$ { expires 30d; add_header Cache-Control "public, immutable"; }`（仅对文件名带 hash 的产物安全；微应用 `^~` 前缀优先于该正则）。

**配置示例（节选）**：

```ts
// orkit.config.ts
export default {
  schemaVersion: 1,
  release: { strategy: 'snapshot', layout: 'versioned' }, // strategy 不影响生成；nginx 只读 release.layout
  nginx: {
    webRoot: '/var/www/example.com',        // 必填：服务器静态资源根目录（绝对路径、不含 ..）
    listen: 80,                             // 默认 80
    serverName: 'example.com',              // 默认 '_'
    apiUpstream: 'http://127.0.0.1:8080',   // 配置后生成 API 反向代理
    apiPrefix: '/api',                      // 默认 '/api'；转发时移除该前缀
    directProxyPrefixes: ['/assets', '/actuator'], // 保留原始路径转发（仅配置 apiUpstream 时输出）
    clientMaxBodySize: '100m',              // 默认 '100m'（仅配置 apiUpstream 时输出）
    proxyReadTimeoutSeconds: 600,           // API/直连代理超时，默认 600
    websocketRoutes: [
      // path/upstream 必填；stripPrefix 默认 true；readTimeoutSeconds 默认 3600；accessLog 默认 false（输出 access_log off;）
      { path: '/ws/', upstream: 'http://127.0.0.1:8081', stripPrefix: true },
    ],
  },
  projects: {
    web: {
      // ... root/kind/tasks 等略
      runtime: { role: 'master', webDir: 'web' /* port / health 略 */ },
    },
    'web-admin': {
      // ...
      runtime: {
        role: 'micro', entryPrefix: '/admin', entryPath: '/admin',
        entryProject: 'web', webDir: 'web-admin', /* port / health 略 */
      },
    },
  },
}
```

```bash
pnpm orkit -C ../web-workspace nginx                  # 写 <web-workspace>/deploy/nginx.conf
pnpm orkit -C ../web-workspace nginx --stdout | head  # 只预览，不写文件（stdout 只有配置）
pnpm orkit -C ../web-workspace nginx --out ops/site.conf --web-root /data/web --listen 8001 --server-name x.test
pnpm orkit -C ../web-workspace nginx --json --out ops/site.conf --listen 8001 --server-name x.test
```

人类模式真实输出（`--out ops/site.conf --listen 8001 --server-name x.test`）：

```text
[orkit] nginx 配置已生成: ops/site.conf（layout=versioned，webRoot=/var/www/example.com）
[orkit] 请同步到服务器后执行 nginx -t 校验并 reload；versioned 布局回滚 = 切换 current 软链
```

`--json` 的 `data` 形态（临时 fixture 实测；`outPath` 为工作区根下绝对路径，`microApps` 随配置而变）：

```json
{
  "stdout": false,
  "out": "ops/site.conf",
  "outPath": "/path/to/web-workspace/ops/site.conf",
  "layout": "versioned",
  "webRoot": "/var/www/example.com",
  "listen": 8001,
  "serverName": "x.test",
  "microApps": 1
}
```

真实生成片段（节选；`versioned`；`...` 为省略的重复代理头/其余微应用块）：

```text
# 由 orkit nginx 自动生成于 2026-12-24 16:23:45
# 布局: versioned（发布/回滚 = 切换各目录下的 current 软链，本文件与 entry 前缀不变）
# 重新生成: orkit nginx（参数见 --help）。请勿手工改写本文件的生成段。
server {
    listen 80;
    server_name example.com;
    client_max_body_size 100m;

    # 前端统一 API 前缀：/api/，转发时移除该前缀
    location ^~ /api/ {
        proxy_pass http://127.0.0.1:8080/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_connect_timeout 30s;
        proxy_send_timeout 600s;
        proxy_read_timeout 600s;
    }

    # 对外后端入口：保留 /assets/ 原始路径
    location ^~ /assets/ {
        proxy_pass http://127.0.0.1:8080;
        ...（同上公共代理头）
    }

    # WebSocket：/ws/ → http://127.0.0.1:8081（剥离前缀）
    location ^~ /ws/ {
        proxy_pass http://127.0.0.1:8081/;
        ...（公共代理头；proxy_send_timeout / proxy_read_timeout 3600s）
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_buffering off;
        access_log off;
    }

    # 主应用（基座）：web
    root /var/www/example.com/web/current;
    location / {
        try_files $uri $uri/ /index.html;
    }
    location = /index.html {
        add_header Cache-Control "no-cache";
    }

    # 微前端：web-admin（/admin/ → web-admin/current）
    location ^~ /admin/ {
        alias /var/www/example.com/web-admin/current/;
        try_files $uri $uri/ /admin/index.html;
    }
    location = /admin/index.html {
        alias /var/www/example.com/web-admin/current/index.html;
        add_header Cache-Control "no-cache";
    }
    ...
}
```

**配置校验与错误**（`nginx` 段可省；写了则加载期一次性收集报错，退出 2）：未知字段 → `UNKNOWN_FIELD`；`nginx` 非对象、`webRoot` 缺失/非绝对路径/含 `..`、`listen` 非 1–65535 整数、`serverName` 空、`apiUpstream`/`apiPrefix`/`clientMaxBodySize` 空、`directProxyPrefixes` 非字符串数组（或含空字符串）、`proxyReadTimeoutSeconds` 非正整数、`websocketRoutes` 非数组或条目 `path`/`upstream` 缺失、`stripPrefix`/`accessLog` 非布尔、`readTimeoutSeconds` 非正整数 → `NGINX_CONFIG`。命令期：缺 `webRoot`（无 `nginx` 段且未传 `--web-root`）或 `--web-root` 非绝对/含 `..` → `ConfigError NGINX_CONFIG`；无 master → `ConfigError MICRO_MASTER_MISSING`；`--layout` 非 `flat|versioned` / `--listen` 非 1–65535 整数 → `UsageError`；均为退出 2。

### 5.11 `release` — 构建并归档（`project` / `snapshot` 双策略）

```text
orkit release [--mode=<name>] [--strategy=<project|snapshot>] [--project <id...>]
               [--bump <patch|minor|major>] [--pack-only] [--pack-dir <dir>]
               [--no-prompt] [--force] [--yes|-y] [--dry-run] [--skip-build]
               [--allow-dirty] [--fail-fast] [--json]
```

- **策略选择**：`--strategy=project|snapshot` 覆盖配置的 `release.strategy`；未传时取配置（默认 `project`）；其他值报用法错误（退出 2）。
- 两个策略共用 `--mode` / `--project` / `--dry-run` / `--skip-build` / `--allow-dirty` / `--fail-fast` / `--json` / `--bump`（两策略均支持，见下）/ `--pack-only`；`--force`、`--yes`/`-y` 仅对 `snapshot` 生效。
- **新增选项（2026-12-25，`a1e29b8`）**：`--pack-only`（仅打包，不升版本/不写版本文件/不改 current/不写发布状态；见下）、`--pack-dir <dir>`（仅打包输出目录，默认 `release/packages/<releaseId>/`）、`--no-prompt`（禁用 TTY 交互）、`--bump`（snapshot 也已支持）。
- **退出码**：`0` 成功（含 noop）；`1` 有失败（`partial`/`failed`）；`2` 用法/配置错误；**`130` 取消**（交互选「取消发布」/Ctrl+C/清空确认选 No，错误码 `RELEASE_CANCELLED`）。

#### 版本选择交互（真实 TTY）

仅当 **`stdin.isTTY && stdout.isTTY`**、未传 `--json`、未设 `CI` 环境变量、未传 `--no-prompt`、未显式给 `--bump` 或 `--pack-only` 时，`orkit release` 会在发布前进入交互版本选择（`--force` 不会跳过它；`--yes` 只确认清空，不跳过菜单）。

**① 顶层菜单** —— 选发布方式（`↑`/`↓` 或 `j`/`k` 移动 `❯` 高亮，`Enter` 确认；数字 `1`–`7` 快选；`q`/`Esc`/`Ctrl+C` 取消；初始高亮第 1 项）：

```text
[orkit] 发布版本选择（snapshot 策略：版本源为根 package.json 的 releases（release.module 映射））
  当前版本与升级预览：
    web（self/web）              1.0.0  → patch 1.0.1 / minor 1.1.0 / major 2.0.0
    admin（self/web-admin）      0.2.0  → patch 0.2.1 / minor 0.3.0 / major 1.0.0
    ...
❯ 1) 逐模块选择…（每个模块独立选 patch / minor / major / 不升）
  2) 全部模块统一 patch
  3) 全部模块统一 minor
  4) 全部模块统一 major
  5) 不升版本（按当前声明版本发布）
  6) 仅打包（不升版本、不改 current/发布状态；输出到 release/packages/<releaseId>/）
  7) 取消发布
```

- **`1) 逐模块选择…`（默认高亮）**：进入逐模块版本矩阵（见 ②）。每个模块独立设 patch / minor / major / 不升——适合各模块版本独立的仓库（snapshot 的 `releases`：web 1.0.0 / admin 0.2.0 / sdk 1.0.0 …）。
- **`2/3/4) 全部模块统一 patch/minor/major`**：对所有**未固定**的参与模块按同一级别升级（等价 `--bump <类型>`）；`release.version` 固定的工程保持原版本。
- **`5) 不升版本`**：按当前声明版本发布（project 照常；snapshot 按版本 diff，无变化则 noop）。
- **`6) 仅打包`**：等价 `--pack-only`（不升版本、不写版本文件、不改 current/发布状态）。
- **`7) 取消发布`** / `q` / `Esc` / `Ctrl+C`：退出 **130**、`RELEASE_CANCELLED`、不改任何文件。
- 选中后打印 `已选择：<选项>`（取消打印 `已取消`）。

**② 逐模块版本矩阵**（选 1 后）：

```text
  逐模块选择：↑/↓（j/k）移动 · 1 patch · 2 minor · 3 major · 0 不升 · p 仅打包 · Enter 确认并发布 · q 取消
❯ web（self/web）           1.0.0 → 1.0.0  [不升]
  admin（self/web-admin）   0.2.0 → 0.2.0  [不升]
  sdk（self/sdk）           1.0.0 → 1.0.0  [不升]
```

- `↑`/`↓`（或 `j`/`k`）移动 `❯` 高亮；对高亮模块按 `1` patch / `2` minor / `3` major / `0` 不升，行内即时变化（如 `admin 0.2.0 → 0.3.0 [minor]`）；**可给不同模块设不同级别**（如 web→minor、admin→patch、sdk 不升）。
- `release.version` 固定的工程（project 策略）不能设级别，行内显示「固定」。
- `Enter` 确认：**只有设了级别的模块会被升版并进入本次发布集**；其余模块保持原版本。snapshot 发布集 = 被升版模块 ∪ 版本 diff 命中模块（从未发布过等仍会入选；`--force`/`--project`/`dev` 仍全量）；project 策略本次发布集 = 被选升级的工程。全部「不升」再 Enter = 同「不升版本」。
- `p` 仅打包；`q`/`Esc`/`Ctrl+C` 取消（退出 130）。
- 确认后打印摘要，如 `已选择：admin（self/web-admin） → minor 0.4.0`。

**其他交互行为**：

- **snapshot 清空确认交互化**：真实 TTY 下完成版本选择后，若 `outDir` 非空且未传 `--yes`，会询问 `snapshot 发布将清空并重建 <outDir>（其中未声明的手工文件也会被删除且不备份；仅打包目录 packages/ 会保留）；确认继续？ [y/N]`；回车/N → 取消（退出 130，**连 bump 也不写**）；`y` → 继续（等效 `--yes`）。非交互（非 TTY / `--json` / `CI` / `--no-prompt`）仍需 `--yes`，否则 `UsageError` 退出 2；`--dry-run` 与仅打包不询问。
- `--no-prompt`：TTY 下也禁用版本选择与清空确认，走非交互逻辑（snapshot 非空 `outDir` 仍需 `--yes`）；`--json`、非 TTY、`CI` 永久不提示。脚本/CI 行为与之前完全一致（默认不交互）。
- **非键盘 IO 回退**：无 `select`/`matrix` 的 IO（测试注入的 fake IO）回退为文本问答（`1` patch / `2` minor / `3` major / `4` 不升 / `5` 仅打包 / `6` 取消，空回车 = 4；仅支持统一级别）。`--bump` 非交互时仍是对全部参与模块统一级别。

#### 仅打包（`--pack-only`）——不涉及版本号

不想升版本、不想写版本文件、不想动 `current`/发布状态，只想构建并拿产物时使用（两种策略均可用；交互顶层菜单选 `6) 仅打包` 等价）：

```bash
orkit release --pack-only                 # → release/packages/<releaseId>/（releaseId = YYYYMMDD-HHmmss-hex4）
orkit release --pack-only --pack-dir dist-out   # 自定义目录（相对工作区根或绝对路径）
orkit release --pack-only --dry-run       # 只看计划：不构建、不建目录
```

- **完全不涉及版本与发布状态**：不读取/不校验/不要求任何版本（不读 `release.version` / `versions.json` / 根 `releases`）；不写任何版本文件；不 bump；不写 `.orkit/state/release-state-*`、不写 `history/`、不写 `release-info.json`、**不改任何 `current` 软链**；只写 `<packOutDir>/<releaseId>/`（默认 `release/packages/<releaseId>/`，与正式发布共用 `release/` 根），不触碰正式发布的 `web/`、`jar/`、`manifest.json` 等；**不做脏仓检查**（可打包 WIP）；不弹清空确认。
- **仍执行构建**（`tasks.build[mode]`；snapshot 在仓库根执行，project 用任务/工程默认 cwd；`--skip-build` 跳过；`--fail-fast`、`--project`、`--mode` 可用；默认全部启用工程，显式选未启用工程报 `RELEASE_DISABLED`），然后按策略取产物并 **flat** 落盘（无版本目录、无 `current`）：
  - `project`：`stageOutputs` → `<packDir>/<project.id>/…`（保持 `outputs` 相对结构；不写 `SHA256SUMS` 文件，sha256 记在 manifest）；
  - `snapshot`：按 `release.artifacts` → `<packDir>/<to>`（目录源落 `<to>/…`；文件源与 `to` 的组合同 flat 归档；缺 `release.artifacts` 报 `SNAPSHOT_ARTIFACTS_MISSING`；不写 `release-info.json`）。
- **输出目录**：默认 `<release.packOutDir>/<releaseId>/`，`release.packOutDir` 默认 `<release.outDir>/packages`（即 `release/packages/<releaseId>/`，相对工作区根）；`--pack-dir <dir>` 可单次指定（相对/绝对，优先于配置）。`packOutDir` 不能等于工作区根、`release.outDir`、`release.devOutDir`（加载期 `RELEASE_DEFAULTS`）；`--pack-dir` 不能是工作区根、`outDir`、`devOutDir`（`UsageError`）；自定义打包目录已存在且非空时必须 `--yes` 才会清空重建（**不交互确认**），否则 `UsageError` 退出 2；默认目录每次 releaseId 唯一、不复用，无需 `--yes`。**正式发布清空 `release/` 时保留 `packOutDir`（默认 `release/packages/`）**；因此仅打包产物不会因正式发布而被删除。
- **`<packDir>/manifest.json`**：`{ schemaVersion: 1, packOnly: true, releaseId, strategy, mode, createdAt, status: success|partial|failed, configHash, repos, projects: [{ id, dir, artifacts: [{ path, size, sha256 }] }], failures, toolchain }`；**没有 `versions` / `layout` / `current` 字段**，也不写 `release/manifest.json` 或 `release-info.json`。
- **失败语义**：同 release（`BUILD_FAILED` / `OUTPUT_MISSING` / `ARCHIVE_FAILED` / `DEPENDENCY_FAILED`）；部分成功 manifest `partial`、全失败 `failed`，退出 1，`ok:false`、`error.code='RELEASE_FAILED'`、`details=failures`（`--json` 有失败只输出 error；manifest 仍写出）。`--pack-only` 与 `--bump` 互斥（`UsageError`）；`--force` 对仅打包无意义。
- **输出**：人类模式打印 `仅打包完成: N 成功 / M 失败（status）`、`打包目录: <abs>`、`manifest: <abs>` 与「仅打包：未改版本文件、未更新 current 软链、未写发布状态（release-state/history）」。`--json` 成功时 `data = { releaseId, packOnly: true, strategy, mode, status, packDir, manifestPath, projects, failures, dryRun: false }`；dry-run 时 `data = { dryRun: true, packOnly: true, strategy, mode, releaseId, packDir, status: 'planned', targets: [{ projectId, build, artifacts: [{ from, to, target }] }] }`（不建目录、不构建）。
- **注意**：直接 `orkit release`（未传任何选项）在 TTY 下也会先弹菜单（默认逐模块 → 直接 Enter = 不升版本；顶层菜单选 5 = 不升版本）；在脚本/CI/`--json` 中不弹菜单，行为与以前一致。默认仅打包目录位于 `release/` 内，随 `release/` 一起被工作区 `.gitignore` 忽略；若自定义 `release.packOutDir`/`--pack-dir` 到别处，请自行忽略。
- **与相近方式区别**：

| 方式 | 版本 | 版本文件 | `current` / 发布状态 | 输出 | 适用 |
| --- | --- | --- | --- | --- | --- |
| `release`（不升版本 / 无 `--bump`） | 当前声明版本 | 不改 | 更新 | `release/`（或 project 的 `release-dev/` 等） | 正常发布 |
| `release --bump X`（或交互 1/2/3） | 自动升级 | 改写（不 commit） | 更新 | 同上 | 正常发布并升版 |
| `release --mode=dev` | 仍需版本 | 不改 | project 写 `release-dev/<project>/<version>`；snapshot 共用 `release/` 的 `dev`、`current→dev`、不写 state | 归档目录 | 用 dev 模式构建产物 |
| `release --force`（snapshot） | 不升版本、强制全量 | 不改 | **会更新** current/state | `release/` | 重发当前版本 |
| **`release --pack-only`** | **不读、不要求** | **不改** | **完全不碰**（不改 current/发布状态） | `release/packages/<releaseId>/` 或 `--pack-dir`（flat、无版本目录/current；与正式发布共用 `release/` 根） | 只要产物：交付、CI artifact、手工部署、试打包 |
| `orkit build` | — | 不改 | 不碰 | 工程自身 `outputs` 位置 | 只构建 |


#### `project` 策略（逐工程版本化，默认；行为保持不变）

- 发布集：未指定 `--project` 时为所有 `release.enabled !== false` 的工程；显式指定了未启用工程会报错；
- 版本来源：`release.version`（固定） > `versions.json` > 工程根 `package.json.version`（仅 Node 类 kind 且存在 `package.json`）；缺失则报错退出 2；
- `--bump patch|minor|major`：先升版本（同步 `package.json` 与存在的 `versions.json`；`release.version` 固定时禁止 bump）；project 与 snapshot **两策略均支持**（TTY 顶层菜单选「全部模块统一 …」等价于 `--bump`；「逐模块选择」可对不同模块用不同级别）；
- 脏仓检查：非 `dev` 模式若仓库有未提交改动，该工程记 `DIRTY_REPO` 失败（需 `--allow-dirty`）；`dev` 不检查；
- 非 `dev` 且 `layout=versioned`：目标版本目录已存在 → `VERSION_EXISTS` 失败，不覆盖；
- 流程：逐工程构建（`--skip-build` 跳过）→ 产物复制到 `.orkit/tmp/release-<id>/` → 写 `SHA256SUMS` → 原子 rename 到 `<outDir>/<project>/<version>/` → 更新 `<project>/current` 软链 → 写 `manifest.json`（非 dev 另写 `history/<releaseId>.json` 与 `.orkit/state/release-state-<mode>.json`）；
- 失败语义：默认跨工程继续，manifest `status` 为 `partial`（全失败 `failed`），退出码 1；`--fail-fast` 遇首个失败即停；
- **manifest**：`project` 策略的 `manifest.json` 现在显式写 `strategy: 'project'`（`snapshot` 策略写 `strategy: 'snapshot'`）；旧归档中缺省 `strategy` 的 manifest 仍视为 `project`（`doctor` / `status` 兼容读取）；
- 产物缺失/为空按失败处理（`OUTPUT_MISSING`）；
- `--dry-run`：只打印计划（含 bump 预览），不构建、不写文件；`--overwrite` 已解析但**未生效**；`--affected`/`--since` 报错；
- `release.artifacts` / `release.module` 在 `project` 策略下不参与发布（保持原行为）；
- 归档布局（versioned）：

```text
release/  (dev: release-dev/; staging: release.modeDirs.staging 或 release-staging/)
├── manifest.json
├── history/<releaseId>.json          # 仅非 dev
├── <project>/<version>/...           # 产物 + SHA256SUMS
└── <project>/current -> <version>
```

- `flat` 布局：产物直接落在 `release/<project>/`（无版本目录/current）；非 dev 的 flat 会先删除该工程归档目录——生产请谨慎。

#### `snapshot` 策略（整仓快照，对齐 micro-devkit release 语义；P0-4，2026-12-24）

> **⚠️ `outDir` 每次清空重建（仅打包目录除外），只能放生成物**：每次真实发布都会清空并重建 `release.outDir`，其中未在配置里声明的手工文件会被删除且**不备份**。**唯一例外**：`release.packOutDir`（默认 `<outDir>/packages`，即 `release/packages/`）及其下 `--pack-only` 产物会保留；其他手工产物请移出 `outDir` 或声明为模块 artifact；迁移/重发前请先整目录备份。

- **版本源**：工作区根 `package.json` 的 `releases` 对象（模块键 → semver 版本）；可用 `--bump` 或 TTY 交互自动改写（见下），也可手工改。工程的模块键取 `release.module`，缺省取工程 id；映射必须唯一，否则报 `SNAPSHOT_MODULE_DUPLICATE`；snapshot 下启用的工程必须声明 `release.artifacts`（否则 `SNAPSHOT_ARTIFACTS_MISSING`）。工作区 `release.strategy: 'snapshot'` 时这两项校验在加载期报出（仅用 `--strategy=snapshot` 临时覆盖时在发布开始时校验）。运行期缺根 `package.json`、缺 `releases`、模块缺失或非 semver → `ConfigError`（`VERSION_MISSING`；根 `package.json` 无法解析/不是对象为 `VERSION_SOURCE`）。
- **发布集**（按优先级）：`--project` 显式指定 → 选中的启用工程；`dev` 模式 → 全部启用工程；`--force` → 全部启用工程；否则按**版本 diff**：`根 releases[module]` 与上次发布状态 `.orkit/state/release-state-<mode>.json` 的 `versions[qualifiedId]` 比较，不同或从未发布过 → 进入发布集。无变化时不发布：human 模式打印 `snapshot: 无模块需要发布（根 releases 版本较上次发布无变化）；可用 --force 全量发布`，JSON 的 `data.status='noop'`、`targets: []`，退出 0，不触碰 `outDir`。
- **`--bump patch|minor|major`（2026-12-25 起支持；2026-12-25 交互增强）**：对参与工程（未指定 `--project` → 全部启用工程；指定 → 选中工程）计算 `releases[module]` 的 semver 数值段递增（不保留 prerelease 后缀），非 dry-run 时自动改写根 `package.json` 的 `releases[module]`（保持其它字段，**不自动 commit**），并以新版本**全量发布这些参与工程**（统一 `--bump` 时全部参与模块都升版 → 全部进入发布集，效果与原语义一致）。**交互「逐模块选择」**可只给部分模块设级别（如只把 admin 0.2.0→0.2.1）：只有被升版的模块会进发布集，其余仍按版本 diff 判断（从未发布过的也会入选）；`--force`/`--project`/`dev` 仍全量；`release-info.modules`、manifest `versions`/`projects`、`current` 软链、`release-state` 均用新版本。`--bump --dry-run` 只预览（data 含 `bumps:[{projectId,module,from,to}]`，targets 含 `previousVersion/version/bumped`）；非 dev 脏仓未 `--allow-dirty` 时被 `DIRTY_REPO` 拦截的工程不写 bump；`--mode=dev` 也允许 bump（改根 `releases`；产物目录仍 `dev`；不写 state/history）；非法值报 `UsageError`。顶层菜单选「全部模块统一 patch/minor/major」等价于 `--bump`；逐模块矩阵可选不同级别；`--pack-only` 与 `--bump` 互斥。
- **清空确认**：非 dry-run 且发布集非空、`outDir` 中存在可清空内容（仅打包目录 `<packOutDir>` 之外）、未传 `--yes`/`-y` → 真实 TTY 下询问 `[y/N]`（回车/N 取消 → 退出 130；y 继续；提示中会注明仅打包目录保留）；非交互（非 TTY / `--json` / `CI` / `--no-prompt`）→ `UsageError`，退出 2，提示加 `--yes`（或先 `--dry-run`）；首次发布时 `outDir` 不存在/为空（或只有仅打包目录）无需确认；`--dry-run` 不需要 `--yes`、也不询问。**`--yes` 确认的是整个 `outDir` 的清空重建（保留 `packOutDir`）：不仅其他模块的旧目录，未声明的手工文件和子目录也会被删除，且不做备份（见本节开头警告）。**
- **脏仓**：非 `dev` 且未传 `--allow-dirty` → 仓库有未提交改动的工程记 `DIRTY_REPO` 失败并跳过（同 `project` 策略）；`dev` 不检查。
- **构建**：命令来自各工程 `tasks.build`，按 `mode` 解析（`command[mode] ?? command.default`），**在仓库根（`project.repoPath`）执行**（对齐根 `package.json` 脚本，如 `pnpm run build:web:prod`）；`--skip-build` 跳过；缺 build 命令/构建失败 → `BUILD_FAILED`；依赖失败的下游 → `DEPENDENCY_FAILED`；`--fail-fast` 遇首个失败即停；默认其余工程继续。
- **产物来源（`release.artifacts[]`）**：`from` 相对**仓库根**（`project.repoPath`）：字符串可含 `{mode}` 占位，或按模式对象 `{ prod, dev? }`（其他 mode 取 `from[mode] ?? from.prod`）；`to` 必填、相对 `outDir`（如 `web/web`、`jar/`、`sdk`），支持路径模板 `{project}` `{repo}` `{module}` `{mode}` `{strategy}` `{releaseId}` `{version}`（见本节「自定义产物」）；`exclude` 为字符串数组。含 `*` 时仅支持基名通配（如 `client-sdk-*.jar`）：读 dirname 下文件，按文件名子串排除 `exclude`，字典序取最大者；不含 `*` 时文件或目录必须存在；目录源整体递归拷贝（`exclude` 只作用于通配文件名筛选）。
- **归档布局**：每次**清空 `outDir` 重建**（保留 `packOutDir`，默认 `release/packages/`）。
  - `versioned`（默认；`layout` 取工作区 `release.layout`）：目录型 `to` → `<outDir>/<to>/<version>/...`，并建 `<to>/current -> <version>` 软链；`to` 含扩展名时视为文件型（如 `jar/app.jar`），落 `<to目录>/<version>/<文件名>`，`current` 在 `<to目录>/current`。`dev` 模式版本目录恒为 `dev`，prod/其他模式为根 `releases[module]`。
  - `flat`：目录源直接落 `<to>`；文件源 + 目录型 `to` 落 `<to>/<basename src>`，文件源 + 文件型 `to` 落精确 `<to>`；无版本目录/current。
- **元数据（`outDir` 根）**：
  - `release-info.json`（micro-devkit 兼容字段）：`{ schemaVersion: 1, releasedAt, mode, versioned: boolean, modules: { <模块键>: <根 releases 中的版本或 null> } }`；`modules` 仅含本次发布集的模块键（key 是 `release.module` 的模块键，不是工程 id；`dev` 模式值仍记根 `releases` 版本）。
  - `manifest.json`：`schemaVersion: 1`、`releaseId`（`YYYYMMDD-HHmmss-hex4`）、`mode`、`strategy: 'snapshot'`、`layout`、`createdAt`、`status: success|partial|failed`、`configHash: sha256:<hex>`、`versions: { 全限定工程id: 模块版本 }`（仅成功）、`repos: { repoId: { commit, branch, dirty } }`、`projects: [{ id, version, dir, current?, artifacts: [{ path, size, sha256 }] }]`（`path` 相对 `outDir`，如 `web/admin/0.2.1/main.js`）、`failures: [{ id, code, message }]`、`toolchain: { node }`。
  - 非 `dev`：另写 `history/<releaseId>.json`（同 manifest），并更新 `.orkit/state/release-state-<mode>.json`（`versions` 合并，`releaseId`）。`dev`：不写 history / 发布状态，结束时提示 `dev 产物已写入共享 outDir（版本目录 dev）；正式发布请再执行一次 prod 模式（--yes）刷新 current 与状态`。
- 配置了 `release.hooks.afterRelease` 时，钩子在产物落盘后、manifest 写入前执行；orkit 重扫产物根后写 manifest（详见本节「自定义产物」）。
- **`dev` 模式**：全部启用工程（不过滤）；与 prod 共用 `release.outDir`，版本目录恒为 `dev`、`current -> dev`；`release-info.mode=dev`；不写 history / `release-state-dev.json`，prod 状态不变；**会覆盖共享 `outDir`**，正式发布前需再跑一次 prod（`--yes`）刷新 current 与状态。
- **失败语义**：缺产物 → 该模块 `OUTPUT_MISSING`（默认失败，不会跳过）；部分成功 → manifest `partial`，全部失败 → `failed`；退出码 1，错误码 `RELEASE_FAILED`、`details=failures`；`--fail-fast` 遇首个失败即停。
- **`--dry-run`**：打印发布计划（每模块：`projectId`、`module`、`version`（含 bump 后的新版本）、`versionDir`、构建命令，以及每条 artifacts 的 `from` → 落盘目标）；不构建、不清空、不写状态、不需要 `--yes`、也不写版本文件（`--bump --dry-run` 仅预览）。JSON：`{ dryRun: true, strategy: 'snapshot', mode, layout, releaseRoot, status: 'planned', bumps, targets: [{ projectId, module, version, previousVersion, bumped, versionDir, build, artifacts: [{ from, to, target }] }] }`（`bumps` 在 `--bump` 时非空）。
- **`--json`**：**全部成功**时 `{ ok: true, command: 'release', data: { releaseId, strategy: 'snapshot', mode, layout, status, releaseRoot, manifestPath, releaseInfoPath, projects, failures, dryRun: false, bumps? } }`（`bumps` 在 `--bump` 时附带）；只要有失败（含 `status: partial`）→ `ok: false`、退出码 1、仅输出 `error: { code: 'RELEASE_FAILED', message, details: [failures] }`（**不输出 `data`**；已成功的模块见 `release/manifest.json`）。`project` 策略同理：`ok = failures.length === 0`，partial 也是 `ok:false`。

#### snapshot 配置示例

工作区根 `package.json`：

```json
{
  "name": "my-workspace",
  "private": true,
  "releases": { "web": "1.0.0", "admin": "0.2.0", "sdk": "1.0.0" }
}
```

`orkit.config.ts`（节选；`release.enabled` 默认 `true`，`enabled: false` 的工程不参与 snapshot 发布，也不要求 `artifacts`）：

```ts
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { strategy: 'snapshot', outDir: 'release', layout: 'versioned' },
  projects: {
    web: {
      root: 'apps/web', kind: 'script', inputs: ['build.mjs'], outputs: ['dist'],
      tasks: { build: { prod: 'pnpm run build:web:prod', dev: 'pnpm run build:web' } },
      release: {
        module: 'web',
        artifacts: [{ from: { prod: 'apps/web/dist_prod', dev: 'apps/web/dist_dev' }, to: 'web/web' }],
      },
    },
    admin: {
      root: 'apps/web-admin', kind: 'script', inputs: ['build.mjs'], outputs: ['dist'],
      tasks: { build: { prod: 'pnpm run build:admin:prod', dev: 'pnpm run build:admin' } },
      release: { module: 'admin', artifacts: [{ from: 'apps/web-admin/dist_{mode}', to: 'web/admin' }] },
    },
    sdk: {
      root: '.', kind: 'script', inputs: ['sdk/**'], outputs: ['sdk/target'],
      tasks: { build: 'pnpm run build:sdk' },
      release: {
        module: 'sdk',
        artifacts: [{ from: 'sdk/target/client-sdk-*.jar', to: 'sdk', exclude: ['sources', '-original'] }],
      },
    },
  },
}
```

```bash
# 先看发布计划（不构建、不清空、不需要 --yes）
pnpm orkit release --strategy=snapshot --dry-run
# 首次发布到空 outDir（无需 --yes）；之后 outDir 非空时必须加 --yes 确认清空重建
pnpm orkit release --strategy=snapshot --yes
# 某个模块版本变化后增量发布（仅版本有变化的模块）；无变化为 noop
pnpm orkit release --strategy=snapshot --yes
# 全量发布 / 指定模块
pnpm orkit release --strategy=snapshot --yes --force
pnpm orkit release --strategy=snapshot --yes --project self/admin
```

> 提示：升版本可用交互菜单（TTY 下选「逐模块选择」逐模块设级别，或选统一级别），或 `release --bump patch|minor|major`（两策略均支持；不自动 commit），也可手工改根 `package.json.releases` 后再发布；`--pack-only` 则完全不涉及版本（见上）。

#### 自定义产物：路径模板（`to`）与钩子（`release.hooks`）

**1) `release.artifacts[].to` 路径模板（snapshot）**

`to` 支持以下占位符（`{name}`）：

| 占位符 | 值 | 示例 |
| --- | --- | --- |
| `{project}` | 工程短 id（`project.id`） | `web` |
| `{repo}` | 仓库 id（`project.repoId`） | `self` |
| `{module}` | 发布模块键（`release.module ?? project.id`） | `web` |
| `{mode}` | 当前模式 | `prod` |
| `{strategy}` | 发布策略 | `snapshot` |
| `{releaseId}` | 本次发布/打包 id | `20261224-175959-2201` |
| `{version}` | 模块版本（仅 `flat` 正式发布可用） | `1.0.0` |

```ts
artifacts: [
  { from: 'apps/web/dist_prod', to: 'web/{module}' },
  { from: 'apps/web-admin/dist_prod', to: 'web/{module}-{mode}' },
  { from: 'sdk/target/client-sdk-*.jar', to: 'sdk/{module}-{releaseId}/' },
  // flat 正式发布时可显式带版本：
  // { from: 'apps/web/dist_prod', to: 'web/{module}/{version}' },
]
```

- **`{version}` 的边界**：`versioned` 布局会自动在 `to` 下追加 `<version>/`，模板中**不能**再写 `{version}`（加载期 `ARTIFACT_TEMPLATE`；否则会出现 `<version>/<version>`）；`flat` 正式发布可用；`--pack-only` 不解析版本，模板使用 `{version}` 会在仅打包开始时 `ConfigError`（`ARTIFACT_TEMPLATE`）。
- 未知占位符、非法花括号、绝对路径、`..` 越界 → 加载期 `ConfigError`（`ARTIFACT_TEMPLATE`）。
- `--dry-run` 会渲染模板预览目标（`{releaseId}` 为预览值）；正式发布与仅打包共用同一渲染逻辑。
- 文件型产物判定沿用原规则：`to` 含扩展名时视为文件（如 `jar/app.jar`）；末段形如 `1.0.0` 会被误认为扩展名 → 要落目录请加尾随 `/`（如 `sdk/{module}/{version}/`）。

**2) 产物钩子 `release.hooks.afterPack` / `afterRelease`（函数）**

`orkit.config.ts` 可配置可选函数钩子；仅在配置了函数时调用，`--dry-run` 不调用：

```ts
import fs from 'node:fs'
import path from 'node:path'

export default {
  // ...
  release: {
    strategy: 'snapshot',
    outDir: 'release',
    layout: 'versioned',
    packOutDir: 'release/packages', // 默认值（可省）；与正式发布共用 release/ 根
    hooks: {
      // 仅打包：产物落盘后、写 pack manifest 前
      afterPack: async (ctx) => {
        // ctx.dir = 本次 packDir；ctx.artifacts 为钩子前的产物清单
        fs.writeFileSync(path.join(ctx.dir, 'web', 'admin', 'README.txt'), 'packed')
      },
      // 正式发布：产物落盘后、写 manifest/release-info/history/状态前（project / snapshot 通用）
      afterRelease: async (ctx) => {
        // 例：拷走/压缩产物，或在产物目录内改名、补文件
        // ctx.artifacts[i] = { projectId, path, absolutePath, size, sha256 }
        // ctx.projects[i] = { id, version?, dir, current? }
        // ctx.log('...') 走 orkit 日志（--json 时进 stderr）
      },
    },
  },
}
```

`ReleaseHookContext`（类型从 `orkit` 导出）：

| 字段 | 说明 |
| --- | --- |
| `kind` | `'pack'`（仅打包）/ `'release'`（正式发布） |
| `dir` | 产物根：仅打包为 `packDir`；正式发布为 `releaseRoot` / `devOutDir` / 自定义 mode 目录 |
| `releaseId` / `mode` / `strategy` | 本次发布/打包 id、模式、策略 |
| `layout` | `flat` / `versioned`；仅打包恒为 `'flat'` |
| `status` | 钩子执行前状态（`success` / `partial` / `failed`）；钩子失败后最终 manifest 可能为 `partial` |
| `manifestPath` / `releaseInfoPath?` | 即将写入的 manifest（及 snapshot 的 release-info）路径 |
| `projects` / `artifacts` | 钩子前的成功工程摘要与扁平产物清单（`artifacts[].absolutePath`） |
| `log(message)` | 通过 orkit logger 输出（`--json` 时进 stderr） |

- **重扫与 manifest**：钩子返回后，orkit 重扫各成功工程的产物根（snapshot 按每条 artifact 落点；project 为 `<project>/<version>` 或 flat `<project>/`），重算 manifest 的 `path` / `size` / `sha256`；project 策略同时重写 `SHA256SUMS`。因此钩子可在产物目录内改名、增删、补文件、压缩等，manifest 以钩子后的磁盘内容为准。
- **边界**：不要改名/移动 orkit 管理的版本目录、`current` 软链或 `manifest.json` 等元数据（这些在钩子之后写入或已建立）；在产物根之外新增的文件不会进入 manifest；`to` 直接落在产物根的 file 型产物被改名时不会被重扫到。
- **失败语义**：钩子抛错/返回 rejected Promise → 追加失败项 `{ id: 'release.hooks.afterRelease' | 'release.hooks.afterPack', code: 'HOOK_FAILED', message }`，命令退出 1（`RELEASE_FAILED`）；manifest 仍按磁盘实际内容写出，status 为 `partial`/`failed`（不会静默吞错）。
- **调用时机**：仅当本次有成功产物时调用；`--dry-run` 不调用。钩子函数不会写入状态文件，但函数体变化会改变 `configHash`（配置原文哈希）。
- **配置校验**：`release.hooks` 只允许 `afterPack` / `afterRelease` 函数；非对象、未知键、非函数 → 加载期 `ConfigError`（`RELEASE_HOOKS`）。

### 5.12 `doctor` — 体检

```text
orkit doctor [--fix[=L1]] [--mode <name>] [--json]
```

检查项：配置可加载/旧字段告警、缺失版本（warn）、各工程 build 命令是否可用（发布工程缺失为 error）、工程目录、`.gitignore`（是否忽略 `.orkit/`、`release/`、`release-dev/`）、端口租约与实例、陈旧 `.lock`、`.orkit/tmp` 残留、目标 mode 的归档（产物存在/大小/sha256/current 软链）。

- 默认只读；`--fix` 或 `--fix=L1` 清理陈旧端口/实例记录、陈旧锁、tmp 残留；
- 注意：原生模型不再有外部端口注册表；端口租约只看 `.orkit/state/ports.json`（`dev` 退出时自动释放；`start` 的租约在 `stop` 成功停止或清理陈旧记录后释放），`micro plan` 的 `LIVE` 即来自该租约的 pid 存活判定；
- `doctor` 对 snapshot 归档的 `current` 软链按 manifest 的 `projects[].current` 解析（2026-12-25 修复）：修复前硬编码 `<releaseRoot>/<project.id>/current`，只适配 `project` 布局，会对 snapshot 的 `web/*/current`、`jar/current` 等误报 WARN；`project` 布局行为不变；
- **`--mode` 的边界**：`doctor --mode` 只影响归档校验目录；各工程 build 命令检查固定按 `prod` 解析。snapshot 归档固定在 `release.outDir`，故 `doctor --mode=dev` 对 snapshot 会按 `release-dev/` 查找而跳过归档校验（project 策略的 dev 归档在 `release-dev/` 正常校验）；
- 退出码：0 健康、1 有问题（即使已修复也仍返回 1）、2 配置错误；`--fix=L2` 报错未实现；`--fix=其他值` 会按 L1 处理。

---

## 6. 使用场景示例

### 场景 A：单仓多语言（Vite + Maven）— blog-platform 真实回归（P0-6，2026-12-24）

`blog-platform`（工作区外，不在 orkit 仓内）是 P0-6 的真实验证对象：单仓三工程 `admin` / `web` / `server`。2026-12-24 已从旧 `orkit.config.mjs` 迁到 v1 `orkit.config.ts`，并完成 plan / build / dev / start / stop / release（dev+prod）/ status / doctor / Spring jar 后台启停全链路回归。配置要点（节选；通用模板见 `examples/single-repo/orkit.config.ts`）：

```ts
// blog-platform/orkit.config.ts（节选）
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { outDir: 'release', devOutDir: 'release-dev', layout: 'versioned' },
  projects: {
    admin: {
      repo: 'self', root: 'blog-admin', kind: 'vite-app',
      outputs: ['.output/dist_{mode}'],
      tasks: { build: { dev: 'npx vite build --mode dev', prod: 'npm run build:prod' } },
      runtime: {
        port: { preferred: 5174 }, health: { http: '/' },
        healthPolicy: { intervalMs: 500, timeoutMs: 60000 },
      },
    },
    web: {
      repo: 'self', root: 'blog-web', kind: 'vite-app',
      outputs: ['.output/dist_{mode}'],
      tasks: { build: { dev: 'npx vite build --mode dev', prod: 'npm run build:prod' } },
      runtime: {
        port: { preferred: 5173 }, health: { http: '/' },
        healthPolicy: { intervalMs: 500, timeoutMs: 60000 },
      },
    },
    server: {
      repo: 'self', root: 'blog-server', kind: 'maven-module',
      // Maven 多模块中真正可运行的是 blog-web（Spring Boot 可执行 jar）
      outputs: ['blog-web/target/blog-web-*.jar'],
      tasks: {
        build: 'mvn -B -DskipTests package',
        // 多模块聚合（父 pom 聚合 blog-common / blog-web，可执行模块是 blog-web）：
        // 不能用默认 spring-boot:run，用 java -jar 覆盖；显式 dev profile（默认 active 是 prod）
        start: 'java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev',
      },
      runtime: {
        port: { fixed: 9002 },
        health: { tcp: 9002 }, // 不使用 actuator（pom 中已注释），以端口可连作为就绪条件
        healthPolicy: { intervalMs: 500, timeoutMs: 180000 },
      },
    },
  },
}
```

要点：

- 前端 `admin` / `web` 只配 `tasks.build` 按模式覆盖（`dev` → `npx vite build --mode dev`，`prod` → `npm run build:prod`），**不设 `tasks.dev` / `tasks.start`**：`start` 走 `tasks.dev` 回退（`pnpm run dev`，按 pnpm-lock 检测），避免显式 `tasks.start` 触发启动前 build；
- `server` 用 `tasks.start` 覆盖多模块启动（`java -jar … --spring.profiles.active=dev`，dev profile 连接其 dev 配置的外部中间件）；`build` 仍为 `mvn -B -DskipTests package`；端口 `fixed: 9002`、健康 `{ tcp: 9002 }`（无 actuator）、`healthPolicy` 180s；
- 前端端口一律 `preferred`（`web` 5173、`admin` 5174），`health: { http: '/' }`，`healthPolicy` 为 500ms / 60000ms。

配套 `versions.json`（单仓用短键；版本源，三个工程均为 `0.1.0`）：

```json
{ "schemaVersion": 1, "projects": { "admin": "0.1.0", "web": "0.1.0", "server": "0.1.0" } }
```

两个 `vite.config.ts`（`blog-admin`、`blog-web`）的 `server` 读取注入的 `PORT`（其余配置与原有 proxy 不变；未注入 `PORT` 时保持 Vite 默认，独立 `pnpm dev` 仍可用）：

```ts
// vite.config.ts 片段
server: {
  // orkit dev/start 注入 PORT 时：监听该端口并 strictPort；未注入时（单独 pnpm dev）保持 Vite 默认行为
  ...(process.env.PORT ? { port: Number(process.env.PORT), strictPort: true } : {}),
  proxy: { /* 原有 proxy（blog-platform 为 createProxy(viteEnvs.SERVER_PROXY_LIST)）保持不变 */ },
},
```

> 为什么必须读 `process.env.PORT`：`orkit dev` / `start` 预分配端口后通过环境变量注入；应用不读取就会绑到 Vite 默认端口，分配结果与健康检查对不上（见 §9.2 FAQ）。

常用命令（真实回归所用命令）：

```bash
D=/path/to/orkit/packages/orkit/bin/orkit.mjs
B=/path/to/blog-platform

node $D -C $B plan                                   # 1 仓 3 工程；执行顺序 admin→server→web
node $D -C $B build                                  # 按 dependsOn 构建；server 产出可执行 jar
node $D -C $B dev --project web --project admin      # 前台会话；Ctrl+C 退出 130
node $D -C $B start --project web --project admin    # 后台常驻（日志 .orkit/logs/start/）；健康后返回 0
node $D -C $B status                                 # INSTANCE 列显示 :5174 running (start) 等
node $D -C $B stop --project web --project admin     # 停后台实例并释放端口
node $D -C $B start --project server --skip-build    # 复用已构建 jar 启动 Spring Boot（约 24–26s 就绪）
node $D -C $B stop --project server                  # 停后台 Spring Boot；9002 释放
node $D -C $B release --mode=dev                     # 归档到 release-dev/（v1；0.1.0）
node $D -C $B release --mode=prod --allow-dirty      # 归档到 release/（v1；0.1.0）
node $D -C $B status --mode=dev                      # 也可读 dev 归档
node $D -C $B doctor                                 # 体检（prod manifest + 归档校验）
```

**真实回归结果（2026-12-24）**：

- `plan`：1 仓 3 工程；`server` build `mvn -B -DskipTests package`，`admin`/`web` build `npm run build:prod`；执行顺序 **admin → server → web**（同层按 id）。
- `build`：`server` 成功（Reactor `blog-common` / `blog-web` SUCCESS，产出可执行 `blog-web/target/blog-web-0.0.1-SNAPSHOT.jar`，65,759,579 字节）；`admin` prod 成功（约 54s，136 产物）；`web` prod 成功（约 12s，60 产物）。
- `dev --project web --project admin`：实跑时 **5173 被外部已有进程占用**，orkit 分配期避让 → `admin` **5174**、`web` 自动顺延 **5175**；两地址 HTTP 200；实例 `source=dev`；Ctrl+C 退出 **130**，自有监听释放，外部 5173 进程未触碰。
- `start --project web --project admin`（后台）：`web` 5175 / `admin` 5174 就绪后返回 0；`status` 显示 `:5174 running (start)`；HTTP 200；`stop` → 2 stopped、instances 清空、端口释放。
- `release --mode=dev`：3 成功 / 0 失败；`admin` 136 产物、`web` 60 产物、`server` 1 产物（`server/0.1.0/blog-web-0.0.1-SNAPSHOT.jar`，65MB）；各工程 `SHA256SUMS` + `current -> 0.1.0`；manifest v1 `strategy: project`、`mode: dev`、`status: success`。
- `release --mode=prod --allow-dirty`：3 成功；manifest `releaseId: 20261224-175959-2201`、`mode: prod`、`strategy: project`、`status: success`、`versions` 三项 `0.1.0`、`repos.self { commit: '482eaa0…', branch: 'main', dirty: true }`、`failures: []`；写 `release/history/<releaseId>.json` 与 `.orkit/state/release-state-prod.json`；`release/{admin,web,server}/{0.1.0}/` + `current` 结构刷新。
- `doctor`（prod）：所有项 OK，`发布清单 20261224-175959-2201（success）`，`体检通过`，exit 0（v1 manifest + 归档大小/sha256/current 校验通过；此前旧 manifest 会 WARN 旧格式）。
- `status`（prod）：各工程 `RELEASE 0.1.0`、`LAST BUILD succeeded`；`status --mode=dev` 也可读 dev 归档。
- Spring jar 后台启停：`start --project server --skip-build` 启动 `java -jar … --spring.profiles.active=dev`（dev profile，连接其 dev 配置的外部中间件），约 **24–26s** 就绪（日志 `Started BlogApplicationStarter in 23.961 seconds`），TCP 健康 9002 通过，`status` 显示 `self/server … :9002 running (start)`；随后 `stop --project server` → stopped、9002 释放、exit 0。仅短暂拉起后立即停止。

> **迁移与备份（工作区外，不在 orkit 仓）**：旧 `orkit.config.mjs`、两个 `vite.config.ts`、`.gitignore` 备份在 `/tmp/blog-platform-p06-backup-20261224-170813/`；旧 legacy 归档（`release/` 与 `release-dev/` 的旧 JSON 结构）整体移到 `/tmp/blog-platform-legacy-release-20261224-175504/`；新的 v1 归档（版本 `0.1.0`）已在 `release/` 与 `release-dev/` 重建。`.gitignore` 已增加 `.orkit/`；blog-platform `git status`：`blog-web/vite.config.ts`、`blog-admin/vite.config.ts` modified；`orkit.config.ts`、`versions.json`、`.gitignore` untracked。
>
> **未做 / 范围**：`orkit install` 未在 blog-platform 重跑（依赖已就绪；Maven 无 install 默认）；`restart` 未在 blog-platform 单独跑（P0-3 示例已覆盖）；`tasks.inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` 仍不生效；Spring 仅用 dev profile 短暂启动验证后已停止。
>
> 老配置（`dir/type/version/build/release: true`）仍可直接读取并打印弃用告警；blog-platform 已迁到 v1，不再使用旧字段（通用迁移对照见 §4.3）。

### 场景 B：自定义模式（staging / canary）— 不同模式不同命令与归档目录

可直接运行 `examples/custom-modes` 体验（完整配置见该目录 `orkit.config.ts`）：

```ts
release: { outDir: 'release', devOutDir: 'release-dev',
           modeDirs: { staging: 'release-staging', canary: 'release-canary' } },
projects: {
  api: { root: 'api', kind: 'script', inputs: [...], outputs: ['.output/dist_{mode}'],
         tasks: { build: 'node build.mjs', dev: 'node server.mjs' },
         runtime: { port: { fixed: 19905 }, health: { http: '/health', expectStatus: 200 } } },
  web: { root: 'web', kind: 'script', dependsOn: ['api'], runtimeDependsOn: ['api'], ...
         tasks: { build: { default: 'node build.mjs', staging: 'node build.mjs --variant=staging',
                           canary: 'node build.mjs --variant=canary' }, dev: 'node server.mjs' } },
}
```

```bash
cd /path/to/orkit
pnpm orkit -C examples/custom-modes plan
pnpm orkit -C examples/custom-modes build --mode=staging
pnpm orkit -C examples/custom-modes release --mode=staging --allow-dirty
pnpm orkit -C examples/custom-modes status --mode=staging

# 先看升级计划（不写文件）：
pnpm orkit -C examples/custom-modes release --mode=staging --bump patch --dry-run --allow-dirty
# 真实执行：会改写各工程 package.json 版本再构建发布
pnpm orkit -C examples/custom-modes release --mode=staging --bump patch --allow-dirty

# 本机开发：api 固定 19905，web 首选 15175（被占顺延），web 等 api 健康后再起
pnpm orkit -C examples/custom-modes dev

# 后台常驻：健康门禁通过后返回；status 查看（INSTANCE 列显示 (start)），stop 停止
pnpm orkit -C examples/custom-modes start
pnpm orkit -C examples/custom-modes status
pnpm orkit -C examples/custom-modes stop
```

预期：`release-staging/manifest.json` 的 `mode=staging`；`release-staging/web/0.2.0/...` 与 `current`；`release-canary/` 同构。

### 场景 C：微前端（原生模型）— 一条命令启动基座 + 微应用

可直接运行 `examples/micro-frontend`（1 基座 + 2 微应用，零第三方依赖）。要点：

- **端口由 orkit 预分配并注入**：`runtime.port` 只写 `preferred`（示例为 master 5250、admin 5251、storage 5252）；`orkit dev` 在 spawn 之前一次性分配本次会话全部 runtime 工程的端口，再注入 `PORT` / `ORKIT_PORT`（分到的端口）与 `ORKIT_SERVICES`（本次会话中分配到端口的工程映射；未声明端口的工程不在其中）。应用不登记、不自领，**没有端口注册表**；
- `role: 'master'` 是基座；`role: 'micro'` 需 `entryPrefix`（Vite base/同源代理前缀）、`entryPath`（浏览器路由）、`entryProject`（入口工程）；
- 真实应用在 `vite.config.ts` 里用 `orkit/dev` helper 读取注入值；示例的 `apps/*/server.mjs` 直接监听 `Number(process.env.PORT ?? 默认端口)`。

```ts
// examples/micro-frontend/orkit.config.ts（节选）
projects: {
  master: {
    root: 'apps/master', kind: 'script', inputs: ['server.mjs'], outputs: ['dist'],
    tasks: { dev: 'node server.mjs' },
    runtime: { port: { preferred: 5250 }, role: 'master', webDir: 'master',
               health: { http: '/' }, healthPolicy: { intervalMs: 200, timeoutMs: 15000 } },
  },
  admin: {
    root: 'apps/admin', kind: 'script', inputs: ['server.mjs'], outputs: ['dist'],
    tasks: { dev: 'node server.mjs' },
    runtime: { port: { preferred: 5251 }, role: 'micro',
               entryPrefix: '/admin', entryPath: '/admin-page', entryProject: 'master',
               webDir: 'admin', health: { http: '/' },
               healthPolicy: { intervalMs: 200, timeoutMs: 15000 } },
  },
  // storage 同构（preferred 5252，entryPrefix /storage，entryPath /storage-page）
}
```

`orkit/dev` 的导出（**原生 helper，不是兼容层**；只读环境变量，无第三方依赖）：

| 导出 | 作用 |
| --- | --- |
| `devPort(env?)` | 读 `PORT` / `ORKIT_PORT` 得到本工程被分配的端口；缺失/非法返回 `undefined`（独立启动时回退应用默认端口） |
| `devServices()` | 解析 `ORKIT_SERVICES` 为 `DevService[]`；缺失/损坏返回 `[]` |
| `devService(idOrRole, services?)` | 查找服务：全限定 id → 短名（projectId 最后一段，唯一）→ 角色（`'master' \| 'micro' \| 'service'`） |
| `createDevProxies(services?, options?)` | 只为 `role=micro` 且有 `entryPrefix` 的工程生成代理：key = `entryPrefix`，target = `http://127.0.0.1:<port>`，默认 `changeOrigin: true`、`ws: true` |
| `isOrkitDev(env?)` / `parseDevServices(raw)` | 是否处于 `orkit dev` 会话；解析原始 `ORKIT_SERVICES` |

`DevService = { projectId, port, role, entryPrefix: string | null, entryPath: string | null, entryUrl: string | null }`。
没有 `registerDevApp` / `getLiveDevPort` / `resolveDevPort` / `defineConfig` / `createMicroAppProxies`，`orkit/micro` 子路径与 `src/micro/` 已删除。

```bash
cd /path/to/orkit
pnpm orkit -C examples/micro-frontend micro plan   # 只读：基座/微应用/声明端口/入口
pnpm orkit -C examples/micro-frontend dev          # 预分配端口，启动 3 个进程 + 地址表；Ctrl+C 停止

# 后台常驻（健康门禁通过后立即返回；日志写 .orkit/logs/start/，不输出到终端）
pnpm orkit -C examples/micro-frontend start        # 启动 3 个后台实例（5250 / 5251 / 5252）
pnpm orkit -C examples/micro-frontend status       # INSTANCE 列：:5250 running (start) 等
pnpm orkit -C examples/micro-frontend restart      # 重启：PID 全部变化，端口不变
pnpm orkit -C examples/micro-frontend stop         # 停止后台实例
```

- **`dev` 与 `start` 的分工**：`dev` 是前台调试会话（聚合日志到终端、Ctrl+C 整组停止、退出码 130）；`start` 是后台常驻（detached、日志落盘、健康门禁通过后返回退出 0），用 `stop` / `restart` 管理；`status` 的 `INSTANCE` 列用 `(dev)` / `(start)` 标出来源。正在前台 `dev` 会话中运行的工程不会被 `start` 抢占（报 `already-running`）也不会被 `stop` 停止（报 `skipped`、不发信号）—— 要停 `dev` 请到该终端按 `Ctrl+C`；
- 本示例只声明 `tasks.dev`，`start` 直接复用、不额外构建；`start --force` 先停旧后台实例再启动；`restart --project admin` 只重启 admin（master 报 `already-running`、storage 不动）。完整语义见 §5.5–5.7。

`micro plan` 真实输出（节选；无运行中会话时 `LIVE` 为 `-`）：

```text
[orkit] APP           ROLE    DIR           COMMAND          PLANNED  LIVE  ENTRY
self/master   master  apps/master   node server.mjs  5250     -     http://127.0.0.1:5250
self/admin    micro   apps/admin    node server.mjs  5251     -     http://127.0.0.1:5250/admin-page
self/storage  micro   apps/storage  node server.mjs  5252     -     http://127.0.0.1:5250/storage-page
```

`dev` 真实输出（节选，正常无占用）：

```text
[orkit] self/admin 启动: node server.mjs (port 5251，preferred 分配)
[orkit] self/master 启动: node server.mjs (port 5250，preferred 分配)
[orkit] self/storage 启动: node server.mjs (port 5252，preferred 分配)
[orkit] 地址表:
PROJECT       ROLE    PORT  HEALTH   ENTRY                               PID    LOG
self/admin    micro   5251  running  http://127.0.0.1:5250/admin-page    ...
self/master   master  5250  running  http://127.0.0.1:5250              ...
self/storage  micro   5252  running  http://127.0.0.1:5250/storage-page  ...
[orkit] 微应用直连端口仅供调试；浏览器入口见 ENTRY 列
[orkit] 按 Ctrl+C 停止全部实例
```

**端口被占时**：先占用 5251 再 `dev`，`admin` 自动顺延到 **5253**，`storage` 仍为 5252（它不会挤走其他工程的首选），`ENTRY` 不变仍走基座端口 5250：

```text
self/admin    micro   5253  running  http://127.0.0.1:5250/admin-page    ...
self/master   master  5250  running  http://127.0.0.1:5250              ...
self/storage  micro   5252  running  http://127.0.0.1:5250/storage-page  ...
```

真实微前端项目的 `vite.config.ts`（基座）：

```ts
import { defineConfig } from 'vite'
import { devPort, createDevProxies } from 'orkit/dev'

export default defineConfig(async ({ command }) => {
  const port = command === 'serve' ? devPort() : undefined
  return {
    server: { ...(port ? { port, strictPort: true } : {}), proxy: { ...createDevProxies() } },
  }
})
```

微应用：

```ts
// 微应用 vite.config.ts（其余 base / qiankun 名称等仍由应用自身配置）
import { defineConfig } from 'vite'
import { devPort, devService } from 'orkit/dev'

export default defineConfig(({ command }) => {
  const port = command === 'serve' ? devPort() : undefined
  const master = devService('master')
  process.env.VITE_PORTAL_BASE_URL ||= `http://localhost:${master?.port ?? 5250}/`
  return {
    base: '/admin/', // 各应用保留自身的 base 与 qiankun 名称
    server: { ...(port ? { port, strictPort: true } : {}) },
  }
})
```

> 说明：`base: '/admin/'`、qiankun 名称、`strictPort: true` 等仍由应用自身配置；独立启动单应用（无 env）时 `devPort()` 为 `undefined`（回退默认端口），`devServices()` 返回 `[]`，`createDevProxies()` 返回 `{}`。

### 场景 D：从旧配置迁移到原生微前端模型（通用步骤）

若已有基于旧 `dev.config.ts` 或外部端口注册表的微前端工作区，迁移到原生模型时可按以下顺序进行：

1. **新建 `orkit.config.ts`**：为基座声明 `runtime.role: 'master'`，为微应用声明 `role: 'micro'`、`entryPrefix`、`entryPath`、`entryProject` 与 `runtime.webDir`；端口统一改为 `fixed`/`preferred`/`range` 预分配，不再自领或登记；按需补 `health` / `healthPolicy` 与 `runtimeDependsOn`。
2. **改写前端 `vite.config.ts`**：用 `orkit/dev` 的 `devPort()` / `devService()` / `createDevProxies()` 读取注入值；仅在拿到注入端口时启用 `strictPort`，无注入（独立启动）时回退应用默认端口。
3. **改写根 `package.json`**：添加 `orkit` 依赖（本地可用 `file:`），把 `dev`、`micro plan`、`release`、`doctor`、`nginx` 等脚本切到 `orkit` 命令；旧脚本名可保留为兼容别名。
4. **清理旧配置**：移除 `dev.config.ts` 及对旧 `micro-devkit/src` 的 import，更新 `tsconfig` include 与发布前检查脚本；旧工具源码可保持不动。
5. **切换发布**：按需配置 `release.strategy: 'snapshot'`、`release.module`、`release.artifacts` 与根 `package.json.releases`，构建命令从仓库根执行；先在分支上以 `release --dry-run`、`release --mode=dev` 验证，再跑正式发布。
6. **验证与回滚**：依次运行 `micro plan`、`dev`、`doctor`、`release --dry-run`、`nginx --stdout`；迁移改动保留在独立分支。`snapshot` 的 `outDir` 每次发布清空重建，只能放生成物，动手前先备份旧 `release/`。

> 命令易错点：`pnpm doctor`（不带 `run`）会命中 pnpm 内置命令，请用 `pnpm run doctor` / `pnpm exec orkit doctor`；release 带参数建议 `pnpm exec orkit release --dry-run --force`。

### 场景 E：多仓工作区（模板）

`examples/multi-repo/orkit.config.ts` 演示：`repos: { web: { path: '../web-app' }, api: { path: '../api-service', managed: true } }`，工程键用全限定 `web/web`、`api/sdk`、`api/server`，`dependsOn: ['web/web']` 跨仓依赖。

- 目前**没有** `repo sync`/clone：`managed: true` 只跳过目录存在性检查；未受管仓库目录必须真实存在；
- `versions.json` 多仓推荐**全部使用全限定键**（如 `"web/web": "0.1.0"`）；短键仅在其于工作区内全局唯一时可用；**短键与全限定键不能混用**（否则报 `VERSIONS_MIXED`）。示例模板里 `web` 短键与 `api/*` 混用，需把 `web` 改为 `web/web`；
- 多仓同名短 id 不允许（归档目录按短 id，重名发布报 `ARCHIVE_KEY_DUPLICATE`）。

### 场景 F：版本升级（`--bump`，仅 Node 类工程）

```bash
# 预览
node $D -C examples/custom-modes release --mode=staging --bump patch --dry-run --allow-dirty
# 输出：
# [orkit] bump self/api: 0.1.0 -> 0.1.1（package.json） [dry-run]
# [orkit] bump self/web: 0.2.0 -> 0.2.1（package.json） [dry-run]
# [orkit] self/api 0.1.1 -> .../release-staging/api/0.1.1；build=node build.mjs
# [orkit] self/web 0.2.1 -> .../release-staging/web/0.2.1；build=node build.mjs --variant=staging
```

注意：`--bump` 会在构建**之前**改写版本文件且不回滚；`release.version` 显式固定的工程禁止 bump。版本升级不会自动 git commit。

### 场景 G：CI / 脚本集成（`--json` + 退出码）

```bash
node $D -C /path/to/project plan --json | jq '.data.nodes[] | {nodeId, command}'
node $D -C /path/to/project build --json > build.json; echo "exit=$?"
# 成功：{ "ok": true, "command": "plan", "data": { ... } }
# 失败：{ "ok": false, "command": "build", "error": { "code": "BUILD_FAILED", "message": "...", "details": [...] } }
```

退出码：`0` 成功（含安装戳跳过）；`1` 执行失败（构建/安装/发布/健康检查/体检有问题）；`2` 用法或配置错误；`130` Ctrl+C 中断。
`--json` 时人类日志全部走 stderr，stdout 只有 JSON（`dev --json` 例外：启动完成后先输出一个地址 JSON，然后继续常驻直到 Ctrl+C）。

### 场景 H：生成 nginx 部署配置（P0-5，微前端同源部署）

`orkit nginx` 把原生微前端配置渲染成同源 nginx `server` 配置：基座与微应用静态站点（与 `release.layout` 的 `current` 对应）、`/api` 去前缀代理、`/assets`、`/actuator` 等直连透传、WebSocket 长连接、静态资源长缓存。**只生成配置**：不构建、不发布、不改状态，也不执行同步/SSH、`nginx -t` 或 reload。

**1) 配置片段**（`orkit.config.ts`）：

```ts
export default {
  schemaVersion: 1,
  release: { strategy: 'snapshot', layout: 'versioned' }, // 只读 release.layout；project 策略同样可生成
  nginx: {
    webRoot: '/var/www/example.com', // 必填：服务器静态资源根目录（绝对路径、不含 ..）
    listen: 80,
    serverName: 'example.com',
    apiUpstream: 'http://127.0.0.1:8080',
    apiPrefix: '/api',
    directProxyPrefixes: ['/assets', '/actuator'],
    clientMaxBodySize: '100m',
    proxyReadTimeoutSeconds: 600,
    websocketRoutes: [{ path: '/ws/', upstream: 'http://127.0.0.1:8081', stripPrefix: true }],
  },
  projects: {
    web: {
      // ...
      runtime: { role: 'master', webDir: 'web' /* port / health 略 */ },
    },
    'web-admin': {
      // ...
      runtime: { role: 'micro', entryPrefix: '/admin', entryPath: '/admin',
                 entryProject: 'web', webDir: 'web-admin' /* port / health 略 */ },
    },
    // 其余微应用同构：role: 'micro' + entryPrefix + runtime.webDir
  },
}
```

`nginx` 段可省；整段省略时必须用 `--web-root` 提供服务器静态根。`runtime.webDir` 是 `webRoot` 下的目录名：如上例基座为 `web`，微应用为 `web-admin`（其余微应用同理各用一个安全相对路径）。

**2) 生成 / 预览**（`nginx` 没有 `--dry-run`；预览用 `--stdout`，或用 `--out` 写到其他路径）：

```bash
cd /path/to/orkit

# 预览：不写文件，stdout 只有配置（告警走 stderr）；可管道 head 或落到临时文件
pnpm orkit -C ../web-workspace nginx --stdout | head -40
pnpm orkit -C ../web-workspace nginx --stdout > /tmp/web-workspace.nginx.conf

# 重新生成：默认写 <web-workspace>/deploy/nginx.conf（会覆盖旧文件）；--out 可改路径
pnpm orkit -C ../web-workspace nginx
pnpm orkit -C ../web-workspace nginx --out deploy/nginx.next.conf   # 另存一份再 diff，避免直接覆盖
pnpm orkit -C ../web-workspace nginx --layout flat --stdout         # 预览 flat（覆盖式）布局；默认取 release.layout

# 可选：与 micro-devkit 对照（在其旧配置所在目录运行，读取其当前 dev.config.ts）
(cd ../web-workspace && node ../micro-devkit/bin/nginx.mjs --stdout) > /tmp/micro.nginx.conf
diff <(tail -n +4 /tmp/micro.nginx.conf) <(tail -n +4 /tmp/web-workspace.nginx.conf)
```

- **布局与回滚**：`versioned` 下配置指向 `<webRoot>/<webDir>/current`（微应用 `alias .../current/` 与 `.../current/index.html`），发布/回滚只切换各目录的 `current` 软链，nginx 配置与 entry 前缀不变；`flat` 是覆盖式部署（不带 `current`）。`--layout` 只决定生成的配置；实际目录布局要与 `release.layout` 及服务器同步方式一致。
- **改配置后**：修改 `nginx` / `runtime.webDir` / `entryPrefix` / `release.layout` 后**重新执行 `orkit nginx`**（旧文件不会自动更新），再把新配置同步到服务器、执行 `nginx -t` 校验并 reload。`orkit nginx` 不执行同步、不执行 `nginx -t`/reload，也不修改 `current`。
- **与 micro-devkit `devkit-nginx` 对照**：从旧工具迁移时，可在同一组 `webRoot`/`serverName`/API/WebSocket 参数下分别生成配置，跳过前 3 行头注释做 diff；两者渲染规则一致（`versioned` 对齐 `current`，`flat` 覆盖式），差异应只来自配置本身。`websocketRoutes` 按配置原样渲染，不再使用的路由请在迁移时从配置移除并重新生成。

---

## 7. 状态目录与产物

```text
<workspace>/
├── orkit.config.ts / versions.json
├── deploy/nginx.conf                  # orkit nginx 生成的 nginx 部署配置（默认路径；可入库评审，不自动同步）
├── .orkit/                          # orkit 状态（应加入 .gitignore）
│   ├── state/tasks/<repo>__<project>__<task>.json     # 最近一次任务记录（命令/退出码/耗时/日志路径）
│   ├── state/install/<repo>__<project>.json           # 安装戳
│   ├── state/ports.json                               # dev / start 端口租约（唯一端口租约）
│   ├── state/instances.json                           # dev / start 实例记录（含 source、pgid、ps 采样）
│   ├── state/release-state-<mode>.json                # 各模式上次成功发布版本
│   ├── logs/{build,install,dev,start}/...             # 日志（后台实例：logs/start/<repo>__<project>.log）
│   ├── locks/release.lock                             # 发布互斥锁
│   ├── locks/dev.lock                                 # dev 会话锁（同一工作区同一时刻只允许一个 dev 会话）
│   ├── locks/instances.lock                           # start / stop / restart 后台实例操作互斥锁（串行）
│   └── tmp/release-<id>/                              # 发布暂存（结束会清理）
└── release/ | release-dev/ | release-<mode>/           # 发布归档
    ├── manifest.json
    ├── history/<releaseId>.json
    ├── <project>/<version>/... + SHA256SUMS
    ├── <project>/current -> <version>
    └── packages/<releaseId>/...                       # 仅打包（--pack-only，flat；正式发布清空时保留）
```

`deploy/nginx.conf` 由 `orkit nginx` 生成（默认路径；`--out` 可改，相对路径相对工作区根或绝对路径），内容由配置决定，手工改写会在下次生成时被覆盖；可入库评审后人工同步到服务器（见 §5.10、§6 场景 H）。它不属于 `.orkit/` 状态，也不在 `release/` 归档内。

`.orkit/state/ports.json` 是**唯一端口租约**：`orkit dev` 与 `orkit start` 预分配端口后写入，分别在 `dev` 退出、`stop` 成功停止（或清理陈旧记录）后释放；`status` / `doctor` 读取它，`micro plan` 的 `LIVE` 也来自它（按租约 pid 是否存活判定）。`.orkit/state/instances.json` 记录实例来源 `source`：`dev`（前台 `dev` 会话）/ `start`（后台 `orkit start`）——`stop` 只停 `start`，`dev` 会话实例只提示 `skipped`；`start` / `stop` / `restart` 由 `.orkit/locks/instances.lock` 串行，不阻塞 `dev` 会话。原生模型不再使用任何外部端口注册表。

`manifest.json` 关键字段：`schemaVersion(1)`、`releaseId`（`YYYYMMDD-HHmmss-<hex4>`）、`mode`、`strategy`（`'project'` 或 `'snapshot'`，显式写入；旧 manifest 缺省 `strategy` 仍视为 `'project'`）、`layout`、`createdAt`、`status`（`success|partial|failed`）、`configHash`、`versions`（全限定 id → 版本）、`repos`（commit/branch/dirty）、`projects[].artifacts`（相对发布根的 path/size/sha256）、`failures[]`、`toolchain`（node）。

`snapshot` 策略（见 §5.11）的归档根固定为 `release.outDir`（所有模式共用），`outDir` 根另有 `release-info.json`；其 `manifest.json` 写 `strategy: 'snapshot'`（`project` 策略写 `strategy: 'project'`，旧 manifest 缺省字段仍视为 `project`），`projects[].artifacts[].path` 相对 `outDir`（如 `web/admin/0.2.1/main.js`）。非 dev 同样写 `history/<releaseId>.json` 与 `.orkit/state/release-state-<mode>.json`；dev 不写 history / 发布状态。

---

## 8. 退出码、JSON 输出与 CI 用法

| 退出码 | 含义 |
| --- | --- |
| 0 | 成功（含被跳过/幂等：安装戳未变、发布无变化、`start` 的 `already-running`、`stop` 的 `skipped`/`cleaned`/`not-running` 及重复 `stop` 无事可做等） |
| 1 | 执行失败：构建/安装/发布/健康检查/doctor 发现问题；`start` 有 `failed`（`START_FAILED`）、`stop` 有 `refused`/`failed`（`STOP_FAILED`）、`restart` 任一阶段失败 |
| 2 | 用法错误或配置/校验错误 |
| 130 | Ctrl+C 中断（`dev`） |

- 人类模式：日志写 stdout（`--json` 时写 stderr），错误信息带 `[orkit] 错误:` 前缀与 `路径: 消息 (错误码)`；
- 错误对象含稳定 `code`（如 `CONFIG_INVALID`、`BUILD_FAILED`、`INSTALL_FAILED`、`RELEASE_FAILED`、`START_FAILED`、`STOP_FAILED`、`DOCTOR_ISSUES`、`USAGE`）与 `details`；
- `start` / `stop` / `restart` 的 `--json` 成功时输出 `{ok:true, command, data:{entries, counts}}`（`restart` 为 `data:{stop, start}`），失败时输出 `{ok:false, command, error:{code, message, details}}`；形态详见 §5.5–5.7。

---

## 9. 已知限制与常见问题

> 后续计划与优先级见 [roadmap.md](roadmap.md)；本章记录当前版本的实现边界。

### 9.1 尚未实现（会报错或静默无效）

| 项 | 现状 |
| --- | --- |
| `deploy` / `rollback` | 未实现（部署执行器与回滚仍后置）；`orkit nginx` 只生成配置，不执行同步/SSH、`nginx -t` 或 reload，也不执行发布/回滚；不会自动决定是否保留 `websocketRoutes`（按配置原样渲染） |
| 任务缓存、`--affected`、`--since`、`cache gc` | 未实现，`plan` 的 CACHE 恒 `unknown`，`build` 每次全量 |
| `init`、`logs`、`repo sync`、`config explain`、doctor L2/L3 | 未实现 |
| 无效/未生效的选项与字段 | `release.keep` 配置已解析但**不执行 GC**；`--keep` 不是 CLI 参数（release 未知参数退出 2）；`release --since` 被解析但被忽略；`release --overwrite`、`release --no-cache` 被接受但不生效；`build --continue`、`doctor --force` 无实际效果；`--affected` 会报错（Phase 1）；`--yes` 已用于 snapshot 清空确认（见 §5.11） |
| `tasks` 对象的 `cwd/env/timeoutMs/inputs/outputs/cache/retry/concurrencyGroup` | `cwd`/`env`/`timeoutMs` **已生效**（经 `runTask` 执行路径：`install`/`build`/`stop`/`release` 构建与 `start` 的启动前构建；超时 SIGTERM → 5s → SIGKILL；调用方显式 `cwd`/`timeoutMs` 与注入 env 优先）；`inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` **仍未生效**（仅解析/校验）。`dev`/`start` 常驻进程仍以工程根为 cwd、由启动流程注入 env，不读取任务级 `cwd`/`env`/`timeoutMs` |
| `profiles`、`defaults.env`、`toolchain`、`policy`、`tags`、`env.secrets` 解析、`runtime.healthPolicy.retries` | 未生效（`tag`/`toolchain` 仅存字段） |
| `maven-module` 的 `install` / `dev` / `start` 默认命令 | `dev`/`start` **已补默认** `mvn -B -DskipTests spring-boot:run`（P0-6，面向单模块 Spring Boot 工程）；`install` **仍无默认**（`orkit install` 显示 `skipped`，依赖由 build 触发下载）；多模块聚合工程（如 blog-platform 的 `blog-server`）不能用默认 `spring-boot:run`，需 `tasks.start` 覆盖（如 `java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev`，见 §6 场景 A） |
| Windows、npm 正式发布、provenance/CHANGELOG | Windows 未支持；npm 正式发布（P0-0）按用户要求暂缓；provenance/CHANGELOG 未做（P0-7） |

- 交互式版本选择/清空确认**仅在真实 TTY** 生效（`--json`、非 TTY、`CI`、`--no-prompt` 一律不提示；`--yes` 只确认清空、不跳过版本菜单）；取消（顶层选 7 / 矩阵 q / Ctrl+C / 清空确认 No）退出码 **130**、`RELEASE_CANCELLED`，不改任何文件；
- `--pack-only`（仅打包）：不读/校验/要求版本、不写版本文件、不写 state/history/release-info、不改 `current`、不做脏仓检查；输出 flat 到 `<release.packOutDir>/<releaseId>/`（`packOutDir` 默认 `<outDir>/packages`，即 `release/packages`；`--pack-dir` 可覆盖）；默认目录随 `release/` 被忽略（在 `.gitignore` 中忽略 `release/` 即可），自定义到别处请自行忽略；自定义非空 pack-dir 需 `--yes`（不交互确认）；与 `--bump` 互斥；
- `--bump` 只做 semver 数值段递增（不保留 prerelease 后缀），不会自动 commit/tag；snapshot 支持 `--bump` 后仍保留手工改 `releases` 的方式；
- `project` 策略不使用 `release.artifacts` / `release.module`（保持原行为）；`snapshot` 下 `--overwrite`、`--no-cache` 不适用（每次清空重建、构建无缓存），缺产物一律 `OUTPUT_MISSING` 失败（无 `--allow-missing-artifact` 降级）；
- `snapshot` 的 `flat` 归档布局已实现但**无单测**（nginx 渲染的 `flat` 已有单测）；单模块版本增量与缺产物 `partial` 由集成测试覆盖。`orkit nginx` 只生成配置，不执行同步、`nginx -t` 或 reload。`doctor` 对 snapshot `current` 软链按 manifest `projects[].current` 解析（2026-12-25 修复并加回归测试；`project` 布局行为不变）。
- P0-6 多语言回归的未做项：blog-platform 未重跑 `orkit install`（依赖已就绪；Maven 无 install 默认）、未单独跑 `restart`（P0-3 示例已覆盖）；Spring jar 仅用 dev profile 短暂启动验证后已停止；`tasks.inputs/outputs/cache/retry/concurrencyGroup` 仍不生效。

> 说明：R0（2026-12-21）落地了**原生 dev 模型**（端口预分配 + 注入 `PORT`/`ORKIT_SERVICES` + `orkit/dev` helper + `micro plan` 原生只读）；P0-3（2026-12-24）补齐后台常驻 `start` / `stop` / `restart`（见 §5.5–5.7）；P0-4（2026-12-24）新增 `snapshot` 发布策略（`release.strategy: 'project' | 'snapshot'`，见 §5.11），与既有 `project` 策略并存；P0-5（2026-12-24）新增 `orkit nginx` nginx 配置生成（见 §5.10；只生成配置，不执行同步/reload）；P0-6（2026-12-24）完成多语言适配与 blog-platform 真实回归（任务覆盖 `cwd`/`env`/`timeoutMs` 生效、`maven-module` 补 `dev`/`start` 默认命令、blog-platform 迁 v1 并跑通全链路，见 §6 场景 A 与 §4.3）。尚未实现的是上表各项（`deploy`/`rollback`、任务缓存、`init`/`logs`/`repo sync` 等）；P0-7 文档/ADR/CHANGELOG 已完成（2026-12-25）；`release` 交互式版本选择 / snapshot `--bump` / `--pack-only` 仅打包已完成（2026-12-25，`a1e29b8`，`pnpm test` 105/105，publish dist 56）；P0-0 npm 发布按用户要求暂缓。`dev` 的 `--no-health`、`--keep-going`、`--open`、`--port-retries <n>`（0-20，默认 3，0 关闭）均可用；**`start` 不做绑定期端口重试（只在分配期避让），`--port-retries` 只属于 `dev`**。micro-devkit 兼容层已删除，不做兼容。

### 9.2 常见问题（FAQ）

**Q：`orkit dev` 为什么一直不退出？**
A：`dev` 是前台调试会话，正常现象；`Ctrl+C` 停止（退出码 130）。需要后台常驻请用 `orkit start`：detached 启动、日志写 `.orkit/logs/start/<repo>__<project>.log`（不输出到终端）、健康门禁通过后立即返回（退出 0），之后用 `orkit status` 查看、`orkit stop` / `orkit restart` 管理（见 §5.5–5.7）。

**Q：怎么停后台实例？`stop` 和 `Ctrl+C` 有什么区别？**
A：`orkit stop` 停止由 `orkit start` 启动的后台实例：不带 `--project` 停全部，`stop --project <id...>` 只停指定工程；`orkit restart` = `stop` + `start`（`--project` 选中微应用时会自动带上入口工程，例如 `restart --project admin` 会同时处理 master）。前台 `dev` 会话的实例不归 `stop` 管：`stop` 报 `skipped` 且不发信号，需到该终端按 `Ctrl+C`；`start` 对正在 `dev` 会话中的工程报 `already-running`，`--force` 也不会抢占 `dev` 实例。`stop --force` 跳过 pid 身份校验（同时不执行 `tasks.stop`，直接用信号停止）。后台实例的日志在 `.orkit/logs/start/`，`status` 的 `INSTANCE` 列显示 `:5250 running (start)` 或 `(dev)`。

**Q：`stop` 报 `refused`，或后台实例已被手动杀死，怎么办？**
A：`refused` 表示 pid 仍存活但启动时间/命令行与实例记录不一致（pid 可能已被复用），orkit 不会动它并保留记录；确认是旧实例后可 `orkit stop --force` 跳过身份校验。进程已不存在的陈旧记录，`stop` 会自动清理并报 `cleaned`（退出 0）；`start` 遇到已退出进程的旧记录也会先清理再启动；也可用 `orkit doctor --fix` 清理 `.orkit` 内的陈旧记录。

**Q：`orkit --help` 里没有子命令的单独帮助？**
A：全局 `-h/--help` 打印总帮助；各命令参数见本手册 §5 或 `cli.ts`。

**Q：`status` 里 RELEASE 为 `-`，但明明发布过？**
A：`status` 默认看 `prod` 模式的 manifest；staging/canary 请加 `--mode=staging` 等。`project` 策略下 `dev` 发布在 `release-dev/`；`snapshot` 策略所有模式共用 `release.outDir`（`dev` 写入版本目录 `dev` 并把 `current` 指向 `dev`）。

**Q：`release` 报 `DIRTY_REPO`？**
A：`project` 与 `snapshot` 两种策略的非 dev 模式默认都要求仓库干净（`snapshot` 按工程所属仓库逐个记 `DIRTY_REPO` 失败并跳过）；提交后发布，或加 `--allow-dirty`（示例仓库自带未提交改动，所以示例脚本都带）；`dev` 模式不检查脏仓。

**Q：`release` 报 `VERSION_EXISTS`？**
A：只出现在 `project` 策略：非 dev 的 versioned 布局拒绝覆盖已有版本目录；升版本（`--bump` 或改 `versions.json`/`package.json`）再发，或手动清理旧目录（谨慎）。`snapshot` 策略不会报 `VERSION_EXISTS`：它每次清空 `outDir` 重建，版本源是根 `package.json.releases`，非空 `outDir` 需加 `--yes` 确认（见下）。

**Q：`snapshot` 每次都会清空 `release/` 吗？**
A：是——**唯一保留的是仅打包目录**（`release.packOutDir`，默认 `release/packages/`）。`snapshot` 每次真实发布都会先清空并重建 `release.outDir`（即使增量只发布版本有变化的模块，outDir 里其他模块的旧目录也会被移除）；仅打包目录及其 `--pack-only` 产物保留。非 dry-run、发布集非空、`outDir` 中存在可清空内容时，未传 `--yes`/`-y` 会报 `UsageError`（退出 2）并提示确认——首次发布到不存在/为空（或只有仅打包目录）的 `outDir` 无需 `--yes`，`--dry-run` 不清空、不需要 `--yes`，无版本变化（noop）也不触碰 `outDir`。`dev` 模式与 prod 共用同一 `outDir`：全部启用工程写入版本目录 `dev`、`current -> dev`，**会覆盖共享 `outDir`**（不写 history / 发布状态），正式发布前需再执行一次 prod 模式（`--yes`）刷新 `current` 与状态。**注意：清空是整个 `outDir`，只能放生成物——手工放入的文件（如 README、校验和、SQL、临时归档等）会被删除且不备份**。手工产物请移出 `outDir` 或声明为模块 artifact，迁移/重发前先整目录备份。

**Q：`snapshot` 下怎么升版本？**
A：三种方式：① 在真实 TTY 下直接 `orkit release`，在菜单选 `1) patch / 2) minor / 3) major`；② 非交互 `orkit release --bump patch [--project <id>] --yes`（自动改写根 `package.json.releases[module]`，不自动 commit，bump 后全量发布参与工程）；③ 手工改根 `package.json.releases` 里对应模块的 semver，再 `release --strategy=snapshot --yes`——此时按版本 diff 只发布变化模块（`--force` 全量）。`--bump --dry-run` 可先预览。

**Q：发版时怎么选 patch / minor / major？**
A：在真实终端下直接执行 `orkit release`（可带 `--mode`/`--project`/`--strategy`），先出现顶层菜单（`1) 逐模块选择…` 默认高亮 / `2-4) 全部模块统一 patch|minor|major` / `5) 不升版本` / `6) 仅打包` / `7) 取消发布`），用 `↑`/`↓` 移动、`Enter` 确认（也可数字 `1`–`7` 快选；`q`/`Esc` 取消）。选 1 进入逐模块矩阵：`↑`/`↓` 选模块，`1` patch / `2` minor / `3` major / `0` 不升，`Enter` 确认；**每个模块可独立设级别**（例如只给 admin 设 minor，其它不升）。也可非交互 `--bump patch|minor|major`（对全部参与模块统一）或 `--project <id> --bump patch`（只升某工程）。选级别会改写版本文件但不自动 commit；取消（顶层 7 / 矩阵 q / Ctrl+C）退出 130、不改任何文件；snapshot 非空 `outDir` 还会再问一次 `[y/N]` 清空确认（回车/N 也取消）。`--json`/CI/非 TTY/`--no-prompt` 不弹菜单（保持非交互）。

**Q：不需要版本号，只想打包怎么办？**
A：`orkit release --pack-only`（交互顶层菜单选 6 等价），或 `--pack-only --pack-dir <dir>`。它不读/不要求版本、不写版本文件、不写 `release-state`/`history`/`release-info.json`、不改任何 `current`、不做脏仓检查；仍会构建（`--skip-build` 可跳过），产物 flat 落到默认 `release/packages/<releaseId>/`（与正式发布共用 `release/` 根；`--pack-dir` 可改），带 `manifest.json`（`packOnly:true`，无 versions），失败语义同 release。`--mode=dev` 仍走正式发布流程（会覆盖/写 `current`），`--force` 会更新 current/state，二者都不同于仅打包；`orkit build` 只构建不归档。默认位于 `release/` 内，随 `release/` 被忽略；若自定义 `packOutDir`/`--pack-dir` 到别处，请自行忽略。

**Q：为什么 `startedAt` / `createdAt` 之类的时间“少了 8 小时”？**
A：旧版用 `Date.toISOString()`（UTC，`…Z` 结尾），而 `releaseId` 用本地时间、`status` 又直接截取 UTC 字符串显示，所以会“少 8 小时”。**现已修复并格式化**：所有持久化时间戳改为本地可读时间 `YYYY-MM-DD HH:mm:ss`（如 `2026-12-25 14:49:47`，与 `releaseId` 一致）；`status` 的 `LAST BUILD` 显示本地时间 + 相对时间，如 `2026-12-25 15:26:32（刚刚） succeeded`，表头注明本地时区（`UTC+08:00`）。旧数据里的 `…Z`/带偏移 ISO 仍能读取并换算为本地时间，无需手工迁移。

**Q：`release` 交互里选了取消会怎样？**
A：退出码 130、错误码 `RELEASE_CANCELLED`、提示「已取消发布：未修改任何文件」——不写版本、不清空 outDir、不构建。非交互下（`--json`/CI/非 TTY/`--no-prompt`）没有菜单；snapshot 非空 outDir 必须 `--yes`，否则 `UsageError` 退出 2。

**Q：`dev` 报"没有声明 runtime 的工程"？**
A：`dev` 只启动带 `runtime` 的工程；给工程加 `runtime`，或只用 `build`/`release`。

**Q：微应用的 ENTRY 显示 `-`？**
A：`role=micro` 的入口依赖入口工程（`entryProject` 或唯一 `role=master`）已启动并拿到端口；检查基座是否健康通过。`dev` 选择微应用时会自动带上其入口工程并预分配端口；若入口工程未运行或未分配端口，ENTRY 置空（`-`）。

**Q：`micro plan` 能看 micro-devkit 的旧 `dev.config.ts` 吗？**
A：不能。0.3.0 起 `micro plan` 只读原生 `orkit.config.ts`，`--config` 参数与 legacy 加载已移除；旧 `dev.config.ts` 仅由 micro-devkit 自己的命令读取（迁移步骤见 §6 场景 D）。

**Q：`nginx` 配置怎么更新/回滚？**
A：改 `orkit.config.ts`（`nginx`、`runtime.webDir` / `entryPrefix`、`release.layout` 等）后重新执行 `orkit nginx`（默认覆盖 `deploy/nginx.conf`；可 `--stdout` 预览或 `--out` 另存），把新配置同步到服务器，再执行 `nginx -t` 校验并 reload。`versioned` 布局的发布/回滚只切各静态目录的 `current` 软链，nginx 配置与 entry 前缀不变；`flat` 为覆盖式部署。`orkit nginx` 只生成配置，不同步、不 reload、不执行发布/回滚。

**Q：`orkit nginx` 报 `NGINX_CONFIG` / `MICRO_MASTER_MISSING`（没有 webRoot / 没有 master）？**
A：没有 `webRoot`：在 `nginx.webRoot` 配置绝对路径且不含 `..`（声明了 `nginx` 段就必须写），或整段省略 `nginx` 后用 `--web-root /abs/path`。`--layout` 非 `flat|versioned`、`--listen` 非 1–65535 整数报 `UsageError`；其余非法配置（`listen` 越界、`serverName`/`apiUpstream` 等为空、路由缺 `path`/`upstream`、超时非正整数等）在加载期报 `NGINX_CONFIG`，均退出 2。`MICRO_MASTER_MISSING`：配置里没有任何 `runtime.role: 'master'` 工程，需为基座声明 `role: 'master'`；微应用缺 `webDir` 不报错，而是输出 `# NOTE: ...` 并跳过其 location（补 `runtime.webDir` 后重新生成即可）。

**Q：端口被占用怎么办？**
A：`dev` 启动前一次性分配：`fixed` 被占直接失败 `PORT_CONFLICT`（不重试）；`preferred` 首选空闲即保留，被占的从首选向上顺延（≤ +100，不挤走其他工程的首选）；`range` 取区间内第一个空闲，耗尽报 `PORT_EXHAUSTED`。若分配后、bind 前被外部进程抢占，orkit 自动重新分配并重启非 `fixed` 工程（默认最多 3 次，`--port-retries <n>` 调整；`fixed` 不重试；重试耗尽后按最后一次失败原因报错——通常 `HEALTH_TIMEOUT` 或 `DEV_EXITED`、退出 1；`PORT_CONFLICT` 仅指分配期 `fixed` 被占，`PORT_EXHAUSTED` 指 `range` 无可用端口）。同一工作区同一时刻只允许一个 dev 会话（`.orkit/locks/dev.lock`）。`start` 使用同一套分配规则（`fixed` 被占直接失败、`preferred` 顺延、`range` 取空闲），但**不做绑定期冲突重试**：分配后被外部进程抢占不会自动换端口重来，`--port-retries` 只属于 `dev`；`start` / `stop` / `restart` 由 `.orkit/locks/instances.lock` 串行，与 `dev` 会话互不抢占。

**Q：多模块 Maven / Spring Boot 工程怎么 `start`？**
A：`maven-module` 的默认 `dev`/`start` 命令 `mvn -B -DskipTests spring-boot:run` 只适合**单模块** Spring Boot 工程；多模块聚合工程（如 blog-platform 的 `blog-server`：父 pom 聚合 `blog-common` / `blog-web`，可执行模块是 `blog-web`）在父 pom 目录跑 `spring-boot:run` 起不来，需在配置里用 `tasks.start` 覆盖为 `java -jar`，例如 `tasks: { start: 'java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev' }`（`java -jar` 相对工程根执行）。显式声明 `tasks.start` 且有 build 命令时，`orkit start` 默认会先以 `mode=dev` 构建一次；已有产物时加 `--skip-build` 复用（如 `orkit start --project server --skip-build`，实测约 24–26s 就绪，TCP 健康检查 9002 通过后返回；`orkit stop --project server` 停止并释放端口）。profile 按需显式指定：blog-platform 默认 active 是 `prod`，所以 `tasks.start` 里显式写了 `--spring.profiles.active=dev` 连接 dev 配置的中间件。`tasks.start` 只影响 `start`（`dev` 对 `maven-module` 仍走自己的 `tasks.dev` 或默认 `dev` 命令）。

**Q：为什么注入的 `PORT` 没生效（应用没监听 orkit 分配的端口）？**
A：`orkit dev` / `start` 只是把预分配端口通过环境变量 `PORT`（以及 `ORKIT_PORT`）注入子进程；应用自己的启动配置必须读取它才会监听该端口。Vite 工程要在 `vite.config.ts` 的 `server` 里读 `process.env.PORT`，例如 `...(process.env.PORT ? { port: Number(process.env.PORT), strictPort: true } : {})`（blog-platform 的 `blog-admin` / `blog-web` 已加上；未注入时保持 Vite 默认，独立 `pnpm dev` 仍可用）；也可用 `orkit/dev` 的 `devPort()` helper。若配置写死端口或不读 `PORT`，orkit 分配的端口上没有监听，健康检查会超时/失败（`HEALTH_TIMEOUT`），或与占用分配端口的外部进程冲突；此时检查应用日志里实际监听的端口。注意 `PORT` 由启动流程注入、优先级最高，不要依赖任务级 `env` 去改 `dev` / `start` 的监听端口（`dev` / `start` 常驻进程目前也不读取任务级 `cwd` / `env` / `timeoutMs`）。

**Q：怎么清理陈旧端口/实例/锁？**
A：后台实例记录：`orkit stop` 会自动清理进程已不存在的陈旧记录（`cleaned`）及其端口租约；`orkit doctor --fix` 清理 `.orkit` 内的陈旧端口租约/实例记录、陈旧锁与 tmp 残留。`dev` 正常退出（Ctrl+C）时自动清理本次会话的租约；`stop` 成功停止后台实例后也会删除实例记录与租约。`.orkit/state/ports.json` 是唯一端口租约（`dev` 与 `start` 共用），`micro plan` 的 `LIVE` 按租约 pid 是否存活显示。

**Q：为什么 `examples/single-repo`、`examples/multi-repo` 直接 `plan` 失败？**
A：它们是**模板**，缺少目标目录（`blog-*`、兄弟仓）；复制到真实仓库并补齐目录/版本文件后用。`examples/custom-modes`、`examples/micro-frontend` 可直接运行；`examples/frameworks` 需先装好子工程依赖。

**Q：`examples` 里 `pnpm plan` 这类脚本在干净 clone 后报找不到 `orkit`？**
A：示例通过 workspace 链接指向 `packages/orkit`；在 orkit 仓根先 `pnpm install`，若提示找不到包，先 `pnpm build:publish` 再试，或直接用 `pnpm orkit -C examples/...`（走源码）。

---

## 10. 示例索引与术语表

### 10.1 示例（`examples/`）

| 示例 | 能直接跑？ | 演示什么 |
| --- | --- | --- |
| `custom-modes/` | ✅ | 自定义模式 dev/prod/staging/canary、按模式覆盖命令、`modeDirs`、`bump`、健康门禁与发布归档；`start`/`stop` 后台常驻 |
| `micro-frontend/` | ✅ | 原生微前端模型：`role`、`entryPrefix/entryPath`、`preferred` 预分配端口 + 注入 `PORT`/`ORKIT_SERVICES`、入口地址表（1 基座 + 2 微应用）；`dev` 前台会话与 `start`/`stop`/`restart` 后台常驻 |
| `frameworks/` | ✅（装依赖后） | `vite-app` / `script`（webpack）/ `node-lib` 三种工程 |
| `single-repo/` | 📄 模板 | 单仓三工程（Vite + Maven）配置、`versions.json` |
| `multi-repo/` | 📄 模板 | 多仓 `repos`、全限定 id、跨仓 `dependsOn`（需补兄弟仓；`versions.json` 用全限定键） |

`examples/README.md` 有更详细的运行说明与预期输出。

> 真实验证对象 `blog-platform`（单仓 Vite + Maven，工作区外）不在 `examples/` 内：P0-6 已迁 v1 配置并完成全链路回归，见 §6 场景 A。

### 10.2 术语表

| 术语 | 含义 |
| --- | --- |
| orkit / `orkit` | 本工具；CLI 命令 `orkit`；npm 包名；`./dev` 为原生 dev helper 子路径（`orkit/dev`：`devPort/devServices/devService/createDevProxies` 等，只读 `dev` 注入的环境变量） |
| `TaskOverrideObject` | 任务覆盖对象（`tasks.<name>` 为 `{ command, ... }`；P0-6，2026-12-24）：`command`、`cwd`（相对工程根解析）、`env`（`EnvMap`，`null` 删除；合并顺序 `process.env` → 工程 `env.defaults` → 任务 `env` → 调用方注入 env）、`timeoutMs`（正数毫秒；超时 SIGTERM→5s→SIGKILL）已生效；`inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` 仍仅解析不生效。`cwd`/`env`/`timeoutMs` 目前经 `runTask` 执行路径生效（`dev` / `start` 常驻进程仍用工程根与启动流程注入的 env）；见 §4.3 |
| `start` / `stop` / `restart` | 后台常驻生命周期（P0-3，2026-12-24）：`start` detached 启动、日志写 `.orkit/logs/start/`、健康门禁通过后返回（实例 `source: 'start'`）；`stop` 只停后台实例（身份校验 + SIGTERM→6s→SIGKILL，可选 `tasks.stop`；`dev` 会话实例 `skipped`）；`restart` = `stop` + `start`；与前台 `dev` 会话互不抢占 |
| micro-devkit | 历史参考工具（源码保留、未改动）；orkit 0.3.0 不依赖也不兼容它，旧配置与脚本不再被 orkit 读取；迁移思路见 §6 场景 D |
| `blog-platform` | P0-6 真实验证对象（单仓 Vite + Maven；工作区外，不属于 orkit 仓）：2026-12-24 从旧 `orkit.config.mjs` 迁 v1 `orkit.config.ts` + `versions.json`（0.1.0），完成 `plan`/`build`/`dev`/`start`/`stop`/`release` dev+prod/`status`/`doctor`/Spring jar 后台启停全链路回归；见 §6 场景 A |
| 微前端 / master / micro | qiankun 类架构：基座（浏览器入口）+ 子应用；`entryPrefix` 为资源/代理前缀，`entryPath` 为浏览器路由 |
| 端口注册表 | micro-devkit 时代的外部端口登记表；原生模型不再使用，orkit 0.3.0 不读写任何外部注册表——端口由 `orkit dev` 预分配并注入 `PORT`/`ORKIT_SERVICES`，`.orkit/state/ports.json` 是唯一端口租约 |
| install 戳 | 安装命令+锁文件+Node 版本的哈希，未变则跳过安装 |
| manifest | 发布清单 `manifest.json`：版本、仓库状态、产物大小/sha256、失败项等；`strategy` 显式标记策略（`project` 策略为 `'project'`，`snapshot` 为 `'snapshot'`；旧 manifest 缺省字段仍视为 `project`） |
| `release-info.json` | `snapshot` 发布的 micro-devkit 兼容元数据（`outDir/release-info.json`）：`schemaVersion`、`releasedAt`、`mode`、`versioned`、`modules`（仅本次发布集的模块键 → 根 `releases` 版本；`dev` 也记根版本）；见 §5.11 |
| `current` 软链 | `<to>/current -> <version>`（`project` 策略为 `<project>/current`；文件型 `to` 时在 `<to 目录>/current`），发布/回滚切换指针；`orkit nginx` 的 `versioned` 布局基座 `root` / 微应用 `alias` 即指向该 `current`（`flat` 不经过它），见 §5.10 |
| `nginx` / `orkit nginx` | nginx 部署配置生成（P0-5，2026-12-24）：按顶层 `nginx`、`runtime.role/entryPrefix/webDir` 与 `release.layout` 渲染同源 `server` 配置（基座/微应用静态站点、`/api` 去前缀、直连透传、WebSocket、静态资源 30d 长缓存）；默认写 `deploy/nginx.conf`，`--stdout` 只打印；`versioned` 对齐 `current`（回滚只切软链），`flat` 覆盖式；**只生成配置，不同步、不 reload、不部署**；渲染规则与 micro-devkit `devkit-nginx` 一致，见 §5.10、§6 场景 H |
| `webDir`（`runtime.webDir`） | 服务器 `nginx.webRoot` 下的静态目录名（安全相对路径、不含 `..`），供 nginx 生成用；基座（`role=master`）未配置时用工程 id 并输出 NOTE，微应用（`role=micro`）未配置时输出 NOTE 并跳过其 location；`versioned` 下实际路径再拼 `current`。例如基座 `web`，微应用 `web-admin` / `web-storage` |
| mode / profile | mode=构建发布目标（dev/prod/staging…）；profile=环境配置层（当前未实现合并） |
| 仅打包（pack-only） | `release --pack-only` / 交互顶层选项 6（2026-12-25，`a1e29b8`）：不读/写版本、不改 `current`、不写发布状态，flat 输出到 `release/packages/<releaseId>/`（或 `--pack-dir`；正式发布清空时保留），写 `packOnly:true` 的 pack manifest（无 versions/layout/current）；与 `--bump` 互斥；见 §5.11 |
| `RELEASE_CANCELLED` / 退出码 130 | 交互取消（顶层选 7 / 矩阵 q / Ctrl+C / snapshot 清空确认 No）：不改任何文件，`release` 的 JSON 模式输出 `{ok:false,error:{code:'RELEASE_CANCELLED',message}}`；见 §5.11 |
| `project` 策略 / `snapshot` 策略 | `project`：逐工程独立版本（默认；`versions.json`/工程 `package.json` + `release.version`，归档到 `<outDir>/<project>/<version>/`）；`snapshot`：整仓快照式发布（P0-4，2026-12-24）：版本源为根 `package.json.releases`、发布集按版本 diff（`--force`/`--project`/dev 全量）、每次清空 `outDir` 重建、`<to>/<version>` + `current`、`release-info.json`；见 §5.11 |
| 产物模板 / 产物钩子 | `snapshot` 的 `release.artifacts[].to` 支持 `{project}` `{repo}` `{module}` `{mode}` `{strategy}` `{releaseId}` `{version}` 占位符（`{version}` 仅 flat 正式发布）；`release.hooks.afterPack` / `afterRelease` 为 config 中的可选函数，在产物落盘后、manifest 写入前调用，返回后 orkit 重扫产物根并更新 manifest（project 策略重写 `SHA256SUMS`）；失败记 `HOOK_FAILED`（退出 1）；见 §5.11 |
| P0-1 / P0-2（已被取代） | 旧的 micro-devkit 兼容层方案（只读兼容层 / dev 两阶段与入口地址），已被 R0 原生微前端模型取代；不保留兼容 |
| R0 原生微前端模型 | 已完成（2026-12-21）：`dev` 预分配端口 + 注入 `PORT`/`ORKIT_SERVICES` + 启动期冲突重试；`orkit/dev` helper；`micro plan` 仅原生只读。P0-3 `start`/`stop`/`restart`、P0-4 `snapshot` 发布、P0-5 `nginx` 配置生成、P0-6 多语言适配与 blog-platform 回归均已完成（2026-12-24）；P0-7 文档/ADR/CHANGELOG 已完成（2026-12-25）；`release` 交互式版本选择 / snapshot `--bump` / `--pack-only` 仅打包已完成（2026-12-25，`a1e29b8`，`pnpm test` 105/105）；P0-0 npm 发布按用户要求暂缓，见需求基线 |

---

*手册随实现更新；未实现能力完成并验收后，会同步更新本文件的「当前能力一览」与对应章节。*

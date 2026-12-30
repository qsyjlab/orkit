# Orkit

**Orkit**（原 devkit）— 开发编排套件（Orchestration Kit）：通用工作区生命周期编排器：用一份 `orkit.config.ts` 描述多仓 / 单仓、多语言（Vite、Maven、Node、任意脚本）与微前端（基座 + 微应用）工程，统一完成安装、构建、开发启停、发布归档与 nginx 配置生成。npm 包名 `orkit`，提供 `orkit` CLI 以及 `orkit`、`orkit/dev` 两个 helper 子路径。GitHub 仓库：[qsyjlab/orkit](https://github.com/qsyjlab/orkit)。

> **名称说明**：项目原名 **devkit**，自 2026-12-30 起更名为 **Orkit**（`Orchestration Kit`，开发编排套件）。npm 上的 `devkit` 是无关的 HTML5 游戏平台；`micro-devkit` 是另一个参考项目，不属于 Orkit。包名/CLI/配置/状态目录/环境变量的对应关系见 [docs/migrations/rename-orkit.md](docs/migrations/rename-orkit.md)。
>
> 新手请先读 **[docs/user-guide.md](docs/user-guide.md)**——当前可用版的权威使用手册，含完整命令参考、配置字段、场景与已知限制。本文只做概览与入门。

## 当前状态（2026-12-30）

- 版本 **`0.3.0-beta.1`**，主分支 `main`（原开发分支 `feat/0.3.0` 保留）；**尚未发布到 npm**；GitHub 预发布 [`v0.3.0-beta.1`](https://github.com/qsyjlab/orkit/releases/tag/v0.3.0-beta.1) 提供 tarball 下载；npm 发布采用条件判断：推送 `v*` tag 时若仓库配置了 `NPM_TOKEN` Secret 且该版本尚未发布，则在 Release 后自动执行 `npm publish`，未配置则跳过（当前未配置，因此尚未发布 npm）；GitHub Actions CI（Node 22.12 / 24）与 tarball 打包已实测通过。`pnpm test` **105/105**、`pnpm typecheck` 通过、`pnpm build:publish` → publish dist **62 项**；时间戳统一为本地可读时间 `YYYY-MM-DD HH:mm:ss`（如 `2026-12-25 14:49:47`），`status` 的 LAST BUILD 显示本地时间 + 相对时间（如 `2026-12-25 15:26:32（刚刚） succeeded`）并注明本地时区；`packages/orkit/src/**/*.ts` 是唯一实现，Node 直接运行源码，仅发布时用 tsc 生成 `dist/`。
- 已实现命令：`plan`、`install`、`build`、`dev`、`start`、`stop`、`restart`、`status`、`micro plan`、`nginx`、`release`（`project` + `snapshot` 双策略；TTY 交互选版本；`snapshot --bump`；`--pack-only` 仅打包；`to` 路径模板与 `release.hooks` 产物钩子）、`doctor`。R0 原生微前端模型、后台常驻生命周期、snapshot 发布、nginx 配置生成、多语言适配（P0-6）、P0-7 文档收尾与 `release` 交互/仅打包增量（`a1e29b8`）均已完成。
- 验证对象：`blog-platform` 已迁 v1 并完成全链路回归。详见 [验证对象](#验证对象)。
- 2026-12-30：项目更名为 **Orkit**（原 devkit）；包名 `orkit`、CLI `orkit`、配置 `orkit.config.ts`、状态目录 `.orkit/`、环境变量 `ORKIT_*`、helper `orkit/dev`；测试仍 105/105、publish dist 62 项。详见 [migrations/rename-orkit.md](docs/migrations/rename-orkit.md)。
- 2026-12-30 发布准备：移除 `publishConfig.directory`（干净 checkout 可直接 `pnpm install`）；发布清单补齐 `repository` / `homepage` / `bugs` / `author`；新增 `ci.yml`（Node 22.12 / 24）与 `package.yml`（tarball artifact + tag Release，tag 时按 `NPM_TOKEN` 条件自动发布 npm）；本地 `pnpm pack:tarball` → `dist-package/orkit-0.3.0-beta.1.tgz` + `SHA256SUMS.txt`。
- 下一步：2026-12-28 增量已完成：仅打包默认并入 `release/packages/<releaseId>/`（`release.packOutDir` 默认 `<outDir>/packages`，正式发布清空 `release/` 时保留）、`release.artifacts[].to` 路径模板、`release.hooks.afterPack`/`afterRelease` 产物钩子（`pnpm test` **105/105**，publish dist **62 项**；见 [CHANGELOG](CHANGELOG.md) 与 [user-guide](docs/user-guide.md) §5.11「自定义产物」）。**0.3.0 功能范围已收尾**；GitHub tarball 分发已就绪，npm 实际发布由 tag 的 `Release package` 按 `NPM_TOKEN` 条件自动执行（未配置则跳过；若 push 未触发 Actions 则手动选 tag 补跑）；之后按「本地开发优先」推进：先做本地开发可靠性与快循环（任务缓存、`--affected` 等），再做接入/平台，`deploy` / `rollback` 等运维能力后置，见 [docs/roadmap.md](docs/roadmap.md)。

## 这是什么 / 边界

- **A 层（编排，已交付）**：跨仓 / 跨工程、跨语言、跨生命周期的部分由 orkit 负责——仓库状态、依赖安装、开发与后台启停、构建顺序、发布归档、nginx 配置生成。
- **B 层（任务图 / 缓存）**：目前只有 `plan` 的工程图与执行顺序、`build` 的拓扑串行；任务缓存与增量调度是 Phase 1 设计稿（[docs/task-graph-and-cache.md](docs/task-graph-and-cache.md)），**尚未实现**。
- **语言内部委托原生工具**：Vite、Maven、pnpm / npm / yarn、tsc 等仍负责编译、打包、依赖解析与文件级增量。orkit 不是另一个 Vite 或微前端框架：qiankun 运行时、微应用 `base` / name 等仍由应用自身配置，orkit 只做进程编排、端口与环境变量注入、健康门禁、归档与 nginx 配置。它也不做 CI/CD 平台、容器编排、部署执行器（`deploy` / `rollback` 未实现）与 Windows（当前仅 macOS / Linux）。
- **与 micro-devkit 的关系**：两者是不同项目。orkit 借鉴了 micro-devkit 的实践，但 0.3.0 已**放弃兼容层**（不再提供 `./micro` 导出，不读取 legacy `dev.config.ts`，不读写 `.dev/port-registry.json`）；micro-devkit 保留为参考项目，源码未动。

## 特性一览

- **原生微前端 dev**：启动前一次性统一预分配端口——`fixed`（被占直接失败，不重试）、`preferred`（首选空闲即保留；被占从首选向上顺延 ≤ +100，不挤占其他工程首选）、`range`（区间首个空闲，耗尽报 `PORT_EXHAUSTED`）；向全部 runtime 子进程注入 `PORT` / `ORKIT_PORT` / `ORKIT_SERVICES`（及 `ORKIT_MODE` / `ORKIT_PROFILE` / `ORKIT_PROJECT`）。分配后被外部进程抢占会重新分配并重启非 `fixed` 工程（`--port-retries`，默认 3，0–20，0 关闭）；`dev` 会话锁 `.orkit/locks/dev.lock`。`orkit/dev` helper 导出 `devPort`、`devServices`、`devService`、`createDevProxies`、`isOrkitDev`、`parseDevServices`；`micro plan` 只读输出 `PLANNED / LIVE / ENTRY`（仅原生配置）。
- **前台 dev / 后台 start · stop · restart**：`dev` 是前台会话（聚合日志、健康门禁、Ctrl+C 整组停止，退出码 130）；`start` detached 启动、健康门禁通过后返回、日志写 `.orkit/logs/start/`（实例 `source: 'start'`，支持 `--skip-build` / `--force`，幂等）；`stop` 做身份校验（pid 存活 + `ps lstart` + `ps command`）后 SIGTERM → 6s → SIGKILL，可先执行 `tasks.stop`，**只停后台实例，不碰 `dev` 会话与外部进程**（`--force` 跳过身份校验）；`restart` = `stop` + `start`。
- **双发布策略**：`project`（默认）逐工程版本化，版本来自 `release.version` > `versions.json` > Node 工程 `package.json.version`，产物落 `<outDir>/<project>/<version>/` + `SHA256SUMS` + `current`，写 `manifest.json` + `history/` + 发布状态，支持 `flat` / `versioned` 与 `--bump`。`snapshot` 以根 `package.json.releases` 为版本源，`release.module` 映射模块键、`release.artifacts` 声明产物来源；按版本 diff 发布（`--force` / `--project` / dev 全量），每次清空重建 `outDir`（非空需 `--yes`），产出 `<to>/<version>` + `current`、`release-info.json`、`manifest.json`（`strategy: 'snapshot'`）、`history/` 与发布状态；`dev` 版本目录恒为 `dev` 且不写 history / 状态。`snapshot` 支持 `--bump`（改写根 `releases[module]`，不自动 commit；bump 后全量发布参与工程）。**交互式版本选择（逐模块）**：真实 TTY 下 `orkit release` 先显示各模块当前版本与升级预览，弹出顶层菜单（`1) 逐模块选择…` 默认高亮 / `2–4) 全部模块统一 patch|minor|major` / `5) 不升版本` / `6) 仅打包` / `7) 取消发布`）；选 1 进入逐模块矩阵——`↑`/`↓` 选模块、`1`/`2`/`3` 设 patch/minor/major、`0` 不升、`Enter` 确认，**每个模块可独立设级别**（只升被选模块并只发它们）；`--json`/CI/非 TTY/`--no-prompt` 不提示；snapshot 非空 `outDir` 的清空确认在 TTY 下为 `[y/N]`（回车默认 No），取消退出 **130**（`RELEASE_CANCELLED`）。**仅打包**：`orkit release --pack-only`（或交互顶层选 6 / 矩阵 `p`）不读/写版本、不改 `current`、不写 state/history/release-info，只构建并 flat 输出到 `release/packages/<releaseId>/`（`--pack-dir` 可改，带 `packOnly:true` 的 manifest）。
- **统一发布根与自定义产物（2026-12-28）**：正式发布与仅打包共用 `release/` 根——`release/` 下为 `web/`、`jar/`、`sdk/`、`manifest.json`、`release-info.json`、`history/`，仅打包默认在 `release/packages/<releaseId>/`（`release.packOutDir` 默认 `<outDir>/packages`，正式发布清空 `release/` 时保留；`--pack-only` 不写版本/状态/current）。`release.artifacts[].to` 支持模板占位符 `{project}` `{repo}` `{module}` `{mode}` `{strategy}` `{releaseId}` `{version}`（`{version}` 仅 flat 正式发布）；`release.hooks.afterPack` / `afterRelease` 函数在产物落盘后、manifest 写入前执行，返回后重扫产物根并更新 manifest（project 策略重写 `SHA256SUMS`），失败 `HOOK_FAILED` 退出 1；详见 [user-guide](docs/user-guide.md) §5.11「自定义产物」。
- **多语言**：`vite-app`、`maven-module`、`node-lib`、`script` 四类适配器；`maven-module` 的 `dev` / `start` 默认 `mvn -B -DskipTests spring-boot:run`（单模块 Spring Boot），`build` 默认 `mvn -B -DskipTests package`，`install` 无默认（显示 `skipped`）。任务覆盖对象 `{ command, cwd, env, timeoutMs }` 的 `cwd` / `env` / `timeoutMs` 在 `runTask` 路径生效（`install`、`build`、`release` 构建、`stop` 的 `tasks.stop`、`start` 的启动前构建；超时 SIGTERM → 5s → SIGKILL）；`inputs` / `outputs` / `cache` / `retry` / `concurrencyGroup` 仅解析不生效。
- **nginx 生成**：`orkit nginx` 按顶层 `nginx` 配置（`webRoot`、`listen`、`serverName`、`apiUpstream`、`apiPrefix`、`directProxyPrefixes`、`clientMaxBodySize`、`proxyReadTimeoutSeconds`、`websocketRoutes`）、`runtime.role` / `entryPrefix` / `webDir` 与 `release.layout` 生成同源部署 `server` 配置：基座与微应用静态站点（`versioned` 指向 `current`，`flat` 直指）、API 去前缀代理、直连前缀透传、WebSocket、静态资源长缓存；默认写 `deploy/nginx.conf`，`--stdout` 只预览。**只生成配置**：不同步服务器、不执行 `nginx -t` / reload、不部署。
- **doctor**：只读体检配置、构建命令、工程目录、`.gitignore`、端口租约 / 实例、陈旧锁 / tmp 残留、归档（产物大小、sha256、`current` 软链；snapshot 按 manifest `projects[].current` 校验）。`--fix` / `--fix=L1` 清理陈旧端口租约 / 实例记录、陈旧锁与 tmp 残留；L2 / L3 未实现。退出码 0 健康 / 1 有问题 / 2 配置错误。
- **自定义模式与旧字段兼容**：`--mode` 接受任意 kebab-case 名称（如 `staging`、`canary`）；任务命令可写 `{ default: '…', staging: '…' }`，解析为 `command[mode] ?? command.default`；`project` 策略的归档目录可用 `release.modeDirs` 指定，否则 `release-<mode>/`。旧 orkit 字段 `dir`、`type`（`vite` / `maven`）、`version`、`build`、`release: true` 仍可读取，加载时输出弃用告警；新配置请直接用 `root` / `kind` / `release.version` / `tasks.build` / `release.enabled`。

## Node 版本

| 范围 | 版本 | 说明 |
| --- | --- | --- |
| 支持 | **Node >= 22.12** | 22 LTS 基线；24 LTS 同样可用；`engines.node` 声明 `>=22.12` |
| 技术下限 | 22.6 | `--experimental-strip-types` 自 22.6 提供；22.6–22.11 未验证，不推荐 |
| 不支持 | 14 / 16 / 18 / 20 | 见下 |

本项目没有「把 TypeScript 编译成低版本 JavaScript」的构建步骤：`bin/orkit.mjs` 让 Node 直接剥离 TS 类型运行 `src/**/*.ts` 与 `.ts` 配置，并依赖 `fs.globSync`、`AbortSignal.timeout`、全局 `fetch` 等现代运行时能力；只有 `pnpm build:publish` 发布时才用 tsc 编译 `dist/`。TypeScript 语法本身不绑定 Node 14，但当前运行方式绑定现代 Node；若必须支持旧版 Node，需要额外引入 tsc / esbuild 产物与 glob / fetch 兼容层，会改变「无构建产物」的决策（D-001），当前未实现。仓库开发另需 pnpm 10.x（`packageManager: pnpm@10.28.2`）。

## 安装与运行（npm 尚未发布；GitHub tarball 可用）

`0.3.0-beta.1` 还没发布到 npm；可以从 GitHub 预发布下载 tarball，或在仓内直接运行源码：

```bash
# 1) 从 GitHub Release 安装 tarball（无需 npm 发布）
npm install -D https://github.com/qsyjlab/orkit/releases/download/v0.3.0-beta.1/orkit-0.3.0-beta.1.tgz
pnpm exec orkit --help
# 2) 在 orkit 仓内直接用源码（改完即生效，无需构建）
pnpm install
pnpm orkit --help
node packages/orkit/bin/orkit.mjs -C /path/to/workspace plan
# 3) 本地组装 publish/ 后以 file: 指向它（安装的是本地快照）
pnpm build:publish
pnpm add -D "orkit@file:/path/to/orkit/packages/orkit/publish"
pnpm exec orkit --help
```

- 方式 1 的 tarball 由 `package.yml` 在推送 `v*` tag 时生成并附到 GitHub Release，包含 `dist/`、`bin/orkit.mjs`、`README.md`、`LICENSE`、`package.json`；校验和见 Release 的 `SHA256SUMS.txt`。npm 正式发布前推荐用这种方式安装；等实际发布到 npm **之后**才可用 `pnpm add -D orkit`。
- 方式 3 的 `file:` 必须指向 `packages/orkit/publish/`（由 `pnpm build:publish` 生成，`dist/` 与 `publish/` 均已 gitignore）。orkit 源码更新后需重新 `pnpm build:publish`，并在消费方 `pnpm install --force` 刷新链接。
- 仓库内示例通过 pnpm workspace（`workspace:*`）引用 `packages/orkit`，`pnpm install` 后可直接 `pnpm orkit -C examples/...`。外部工作区不装包时，配置可直接 `export default { ... }`；`import { defineWorkspace } from 'orkit'` 只是可选的类型包装（恒等返回，不做运行期校验）。
- 配置文件名优先级：`orkit.config.ts` > `.mjs` > `.js` > `.json`；从当前目录（或 `-C`）向上查找，命中所在目录即工作区根；同一目录多份会报错。

## 仓库结构

```text
orkit/
├── packages/orkit/                 # npm 包 orkit（CLI 唯一实现）
│   ├── bin/orkit.mjs               # 启动器：仓内运行 src/cli.ts；publish 中运行 dist/cli.js
│   ├── src/ · test/                 # TypeScript 源码（commands/、deploy/ 等）与 node --test 测试（105 项）
│   ├── scripts/build-publish.mjs    # 仅发布时：tsc → dist/ 并组装 publish/（含 README、LICENSE）
│   ├── dist/ · publish/             # 本地发布组装产物（.gitignore；仅用于 tarball / file: 安装）
│   └── package.json                 # 版本 0.3.0-beta.1；exports "." 与 "./dev"
├── .github/workflows/               # ci.yml（测试）、package.yml（tarball / GitHub Release；tag 时按 NPM_TOKEN 条件发布 npm）
├── scripts/pack-tarball.mjs         # 从 publish/ 生成 dist-package/*.tgz 与 SHA256SUMS.txt
├── examples/ · docs/                # 五类示例（micro-frontend、custom-modes、frameworks、single-repo、multi-repo）；手册、计划、ADR、实测、设计稿
└── pnpm-workspace.yaml · pnpm-lock.yaml · LICENSE   # workspace 定义、锁文件、MIT
```

## 快速开始

以下以源码方式为例：`pnpm orkit -C <工作区>`（等价于 `node packages/orkit/bin/orkit.mjs -C <工作区>`，在 orkit 仓根先 `pnpm install`）。装成依赖后直接用 `orkit -C <工作区>`。

### (a) 单仓多语言 · `project` 策略（Vite + Maven/Spring）
`orkit.config.ts`（取自 blog-platform 实跑 v1 配置，三个工程 `admin` / `web` / `server`；放在目标仓根）：

```ts
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { outDir: 'release', devOutDir: 'release-dev', layout: 'versioned' },
  projects: {
    admin: {
      repo: 'self', root: 'blog-admin', kind: 'vite-app', outputs: ['.output/dist_{mode}'],
      tasks: { build: { dev: 'npx vite build --mode dev', prod: 'npm run build:prod' } },
      runtime: { port: { preferred: 5174 }, health: { http: '/' }, healthPolicy: { intervalMs: 500, timeoutMs: 60000 } },
    },
    web: {
      repo: 'self', root: 'blog-web', kind: 'vite-app', outputs: ['.output/dist_{mode}'],
      tasks: { build: { dev: 'npx vite build --mode dev', prod: 'npm run build:prod' } },
      runtime: { port: { preferred: 5173 }, health: { http: '/' }, healthPolicy: { intervalMs: 500, timeoutMs: 60000 } },
    },
    server: {
      repo: 'self', root: 'blog-server', kind: 'maven-module', outputs: ['blog-web/target/blog-web-*.jar'],
      // 多模块聚合不能用默认 spring-boot:run：用 java -jar 覆盖 tasks.start，并显式 dev profile
      tasks: { build: 'mvn -B -DskipTests package', start: 'java -jar blog-web/target/blog-web-0.0.1-SNAPSHOT.jar --spring.profiles.active=dev' },
      runtime: { port: { fixed: 9002 }, health: { tcp: 9002 }, healthPolicy: { intervalMs: 500, timeoutMs: 180000 } },
    },
  },
}
```

配套 `versions.json`（单仓用短键；版本源之一）：`{ "schemaVersion": 1, "projects": { "admin": "0.1.0", "web": "0.1.0", "server": "0.1.0" } }`

- `project` 是默认策略：`release` 默认写 `release/`、`--mode=dev` 写 `release-dev/`；`versioned` 归档为 `<project>/<version>/` + `SHA256SUMS` + `current`，并写 `manifest.json`（显式 `strategy: 'project'`）与 `history/`；`--bump patch|minor|major` 会同步 Node 工程 `package.json` 与存在的 `versions.json`（不回滚、不自动提交）。
- `dev` / `start` 把预分配端口注入环境变量；前端 `vite.config.ts` 必须读取 `PORT`（例如 `...(process.env.PORT ? { port: Number(process.env.PORT), strictPort: true } : {})`）才会监听 orkit 分配的端口。

```bash
pnpm orkit -C /path/to/blog-platform plan                 # 工程图与执行顺序（实际为 admin → server → web）
pnpm orkit -C /path/to/blog-platform dev --project web --project admin
pnpm orkit -C /path/to/blog-platform start --project web --project admin
pnpm orkit -C /path/to/blog-platform release --mode=prod --allow-dirty   # 仅脏仓需要 --allow-dirty
```

### (b) 微前端 · `snapshot` 发布 + nginx 生成
根 `package.json` 至少含 `releases`（snapshot 版本源，替换为实际版本）以及下面 `tasks` 引用的根脚本（`build:*` / `dev:api`，按实际项目提供）：`{ "name": "my-micro-workspace", "private": true, "releases": { "web": "1.0.0", "web-admin": "0.2.0", "api": "0.0.14" } }`

`orkit.config.ts`（节选：1 基座 + 1 微应用 + 1 后端）：

```ts
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { strategy: 'snapshot', outDir: 'release', layout: 'versioned' },
  nginx: {
    webRoot: '/www/wwwroot/app.example.com', // 服务器静态资源根目录：绝对路径、不含 ..，按实际替换
    serverName: 'app.example.com', apiUpstream: 'http://127.0.0.1:9000',
    apiPrefix: '/api', directProxyPrefixes: ['/assets', '/actuator'],
  },
  projects: {
    api: {
      repo: 'self', root: '.', kind: 'script', inputs: ['api/**'], outputs: ['api/target'],
      tasks: { dev: 'pnpm run dev:api', build: 'pnpm run build:api' },
      runtime: { port: { fixed: 9000 }, health: { http: '/actuator/health' }, healthPolicy: { intervalMs: 1000, timeoutMs: 180000 } },
      release: { module: 'api', artifacts: [{ from: 'api/target/app.jar', to: 'jar/app.jar' }] },
    },
    web: {
      repo: 'self', root: 'apps/web', kind: 'vite-app',
      tasks: { build: { dev: 'pnpm run build:web', prod: 'pnpm run build:web:prod' } },
      runtime: { port: { preferred: 5173 }, role: 'master', webDir: 'web', health: { http: '/' }, healthPolicy: { intervalMs: 500, timeoutMs: 60000 } },
      runtimeDependsOn: ['api'],
      release: { module: 'web', artifacts: [{ from: 'apps/web/dist', to: 'web/web' }] },
    },
    'web-admin': {
      repo: 'self', root: 'apps/web-admin', kind: 'vite-app',
      tasks: { build: { dev: 'pnpm run build:web-admin', prod: 'pnpm run build:web-admin:prod' } },
      runtime: { port: { preferred: 5174 }, role: 'micro', entryPrefix: '/admin', entryPath: '/admin', entryProject: 'web', webDir: 'web-admin', health: { http: '/admin/' }, healthPolicy: { intervalMs: 500, timeoutMs: 60000 } },
      runtimeDependsOn: ['api'],
      release: { module: 'web-admin', artifacts: [{ from: 'apps/web-admin/dist', to: 'web/web-admin' }] },
    },
  },
}
```

`tasks.build` / `tasks.dev` 中的 `pnpm run build:*` / `dev:api` 是根 `package.json` 的脚本，按实际项目提供（也可换成任意命令）。`snapshot` 构建在**仓库根**执行，`release.artifacts[].from` 相对仓库根、`to` 相对 `outDir`；若 dev / prod 产物目录不同，`from` 可写 `{ prod: '…', dev: '…' }`。

```bash
pnpm orkit -C /path/to/my-micro-workspace micro plan     # 只读：基座 / 微应用、声明端口、入口
pnpm orkit -C /path/to/my-micro-workspace dev            # 预分配端口，拉起 api 后再起基座与微应用；Ctrl+C 停止
pnpm orkit -C /path/to/my-micro-workspace release --mode=prod --allow-dirty --yes
pnpm orkit -C /path/to/my-micro-workspace nginx          # 写 deploy/nginx.conf；--stdout 只预览
```

- **版本与清空风险**：`snapshot` 的版本源是根 `package.json.releases`（**不是** `versions.json`；后者只用于 `project` 策略）。每次真实发布都会**清空并重建 `outDir`**，再按版本 diff 归档（无变化则 noop 退出 0；`--force` 全量；`--project` 指定模块）；`outDir` 已存在且非空时必须 `--yes` / `-y` 确认。**`outDir` 只能放生成物**：未在配置中声明的手工文件会被删除且**不备份**。手工产物请移出 `outDir` 或声明为模块 artifact；迁移 / 重发前先整目录备份。
- `--dry-run` 只打印计划，不构建、不清空、不需要 `--yes`；首次发布到不存在 / 为空的 `outDir` 无需 `--yes`。`--mode=dev` 与 prod 共用 `outDir`，全部启用工程写入版本目录 `dev` 且 `current -> dev`、不写 history / 状态，并会覆盖当前 `outDir`——正式发布前需再跑一次 prod 刷新 `current` 与状态。`snapshot` 支持 `--bump patch|minor|major`：自动改写根 `package.json.releases[module]`（不自动 commit）并以新版本全量发布参与工程；也可手工改根 `releases` 后按版本 diff 发布（`--force` 全量）。TTY 下 `orkit release` 的交互菜单可选 patch/minor/major/不升版本/仅打包/取消（详见 [docs/user-guide.md](docs/user-guide.md) §5.11）。`orkit nginx` 只读顶层 `nginx`、`runtime.role` / `entryPrefix` / `webDir` 与 `release.layout` 生成 `deploy/nginx.conf`（不会自动同步到服务器，也不执行 `nginx -t` / reload；`webRoot` 下的 `<webDir>/current` 需由你同步发布产物）；`versioned` 布局回滚 = 切换各目录的 `current` 软链，`flat` 为覆盖式。

## 命令速查

```text
orkit plan [--project <id...>] [--tasks build] [--mode <name>]
orkit install [--project <id...>] [--mode <name>] [--force]
orkit build [--project <id...>] [--mode <name>] [--continue]
orkit dev [--project <id...>] [--open] [--no-health] [--keep-going] [--port-retries <n>]
orkit start [--project <id...>] [--skip-build] [--force]
orkit stop [--project <id...>] [--force]
orkit restart [--project <id...>] [--skip-build] [--force]
orkit status [--project <id...>] [--mode <name>]
orkit micro plan
orkit nginx [--web-root <abs>] [--layout <flat|versioned>] [--listen <port>] [--server-name <name>]
             [--out <path>] [--stdout]
orkit release [--mode=<name>] [--strategy=<project|snapshot>] [--project <id...>] [--bump <patch|minor|major>]
               [--pack-only] [--pack-dir <dir>] [--no-prompt] [--force] [--yes|-y] [--dry-run]
               [--skip-build] [--allow-dirty] [--fail-fast]
orkit doctor [--fix[=L1]] [--mode <name>]

全局：-C/--cwd <dir>、--profile <name>、--json、--no-color、-v/--verbose、-q/--quiet、-y/--yes、-h/--help
```

- `--mode` 默认 `prod`（`plan` / `install` / `build` / `status` / `release` / `doctor` 支持）；`dev` 永远使用 `dev` 模式、不接受 `--mode`。`--project` 可重复或逗号分隔，短名需全局唯一。
- `plan` 的 `CACHE` 恒为 `unknown`；`build` 每次全量、失败工程的下游自动跳过（`--continue` 无额外效果）；`install` 按仓库串行（同仓）/ 并行（跨仓），安装戳未变则 `skipped`。
- `release`：`--strategy` 覆盖配置的 `release.strategy`（默认 `project`）；`--force` / `--yes|-y` 仅 `snapshot` 生效；`--bump patch|minor|major` **两策略均支持**（project 改 `versions.json`/Node `package.json.version`；snapshot 改根 `package.json.releases[module]`；均不自动 commit）；`--pack-only`（+ `--pack-dir <dir>`）仅打包：不读/写版本、不动 `current`/发布状态，输出 `release/packages/<releaseId>/`；`--no-prompt` 关闭 TTY 交互（`--json`/非 TTY/`CI` 自动关闭）；`--dry-run` 只打印计划；`--allow-dirty` 仅非 `dev` 模式需要；`--fail-fast` 遇首个失败即停。**真实 TTY 下 `release` 先进入键盘版本选择（顶层：逐模块选择（默认）/全部统一 patch|minor|major/不升版本/仅打包/取消；逐模块矩阵：↑/↓ 选模块、1/2/3 设级别、0 不升、Enter 确认；数字快选、q/Esc 取消）；`--yes` 只确认清空，不跳过菜单。**`--json` 时 stdout 只有 JSON（`dev --json` 启动后先输出一次地址 JSON 再常驻）。
- 退出码：`0` 成功（含幂等跳过、noop）；`1` 执行失败（构建 / 发布 / 健康检查 / doctor 有问题）；`2` 用法或配置错误；`130` 取消（`dev` 的 Ctrl+C；`release` 交互选取消 / 清空确认 No，错误码 `RELEASE_CANCELLED`）。
- **未实现 / 不生效**：任务缓存、`--affected`、`--since`、`cache gc`、`release gc`；`--concurrency`、`--no-cache` 仅告警；`--overwrite`、`--continue`（build）、`doctor --force` 无实际效果；`release.keep` 未生效；`init`、`logs`、`repo sync`、`deploy`、`rollback`、`config explain`、`doctor` L2 / L3。仅打包默认输出位于 `release/` 内，随 `release/` 被忽略。完整列表与语义见 [docs/user-guide.md](docs/user-guide.md) §9。

## 发布与分发（GitHub tarball；npm 条件发布）

- **npm 尚未发布（按 `NPM_TOKEN` 自动判断）**：`0.3.0-beta.1` 尚未发布到 npm。推送 `v*` tag（或在 Actions 手动对 tag ref 运行 `package.yml`）时，`package.yml`（workflow 名 `Release package`）在创建 GitHub Release 之后检查仓库 Secret `NPM_TOKEN`：
  - 已配置且该版本尚未在 npm 上 → 自动执行 `npm publish ./packages/orkit/publish --access public`；版本已存在则跳过；
  - 未配置 → 明确跳过 npm 发布，只保留 GitHub Release tarball，工作流仍成功。
  GitHub Actions 不能在触发层读取 Secret 是否存在，判断在发布步骤内通过环境变量完成；`provenance` 未配置，npm 页面展示未处理。
- **配置 npm 发布**：在仓库 Settings → Secrets and variables → Actions 新建 `NPM_TOKEN`（对 `orkit` 有发布权限的 npm token；建议 automation token 以避免交互式 2FA）。配置后重跑/推送 `v*` tag 即自动发布；移除 Secret 即恢复为只发 tarball。
- **本地生成 tarball**：
  ```bash
  pnpm pack:tarball     # build:publish 并生成 dist-package/orkit-0.3.0-beta.1.tgz 与 SHA256SUMS.txt
  pnpm publish:dry      # 等价于 npm publish ./packages/orkit/publish --dry-run --access public（不会发布）
  ```
- **GitHub Actions**：`ci.yml` 在 push `main`/`feat/0.3.0` 与 PR 上以 Node 22.12 / 24 跑 install（`--frozen-lockfile`）→ typecheck → test → build:publish → 源码/产物自检 → tarball 布局检查；`package.yml` 在 push `main` 或手动触发时上传 `orkit-0.3.0-beta.1` artifact，推送 `v*` tag 时校验 tag 与包版本一致、创建 GitHub Release（含 `-beta` 的版本自动标 prerelease）并附 `.tgz` 与 `SHA256SUMS.txt`，随后按 `NPM_TOKEN` 条件发布 npm。**2026-12-30 实测**：CI Node 22.12.0 / 24.x 通过；`package.yml` 在 `main`（artifact）与 `v0.3.0-beta.1`（Release；未配置 `NPM_TOKEN` 时跳过 npm 发布）通过；Release 资产 [orkit-0.3.0-beta.1.tgz](https://github.com/qsyjlab/orkit/releases/download/v0.3.0-beta.1/orkit-0.3.0-beta.1.tgz) 下载后与本地构建字节一致，SHA-256 见 `SHA256SUMS.txt`。
- **手动补跑**：本次会话中 push 未自动产生 GitHub Actions 运行记录（疑似 GitHub 后端 push 事件未投递；`actionlint` 校验通过、`workflow_dispatch` 正常），已通过 Actions 页面/API 指定 ref 手动触发完成验证。若后续 push/tag 未自动触发：在 Actions → **Release package** → **Run workflow**，ref 选 `main`（只产出 artifact）或选对应 tag（如 `v0.3.0-beta.1`，重生成/更新 Release 资产并按 `NPM_TOKEN` 判断是否发布 npm）；CI 选 `main`。
- **发布清单**：`packages/orkit/package.json` 补齐 `repository` / `homepage` / `bugs` / `author`，并移除 pnpm 专有的 `publishConfig.directory`（发布仍用 `build:publish` 组装的 `packages/orkit/publish/`）；`publish/package.json` 由脚本复制这些字段。
- 发版时的版本号：在真实终端下 `orkit release` 会列出各模块当前版本与 `patch/minor/major` 预览，选一个即自动改写版本文件并发布（不自动 commit）；非交互用 `--bump patch|minor|major`。只想拿产物、不需要版本号时用 `release --pack-only`（输出 `release/packages/<releaseId>/`，不写版本/状态）。
- 已验证：本地 `pnpm pack:tarball` → `orkit-0.3.0-beta.1.tgz`（90 个文件，约 128 kB）；临时空项目安装后 `orkit --help`、`import('orkit')`、`import('orkit/dev')`、配置导入 `defineWorkspace` 与 `orkit micro plan` 可用；GitHub Release 资产校验一致。原 SHA-256 空仓库已归档为 `qsyjlab/orkit-sha256-backup`（仅含自动生成的 LICENSE；当前凭据无 `delete_repo` 权限，可在网页删除）。详见 [docs/release-0.3.0.md](docs/release-0.3.0.md) §9。

## 示例

示例均按 v1 配置编写；先在 orkit 仓根 `pnpm install`，再按 [examples/README.md](examples/README.md) 运行：

| 示例 | 能否直接运行 | 用途 |
| --- | --- | --- |
| [`micro-frontend`](examples/micro-frontend/README.md) | 是（零第三方依赖） | 原生微前端：1 基座 + 2 微应用，`role` / `entryPrefix` / `entryPath` / `webDir` / `port.preferred`，`PORT` / `ORKIT_SERVICES` 注入；`micro plan`、`dev`、`start` / `stop` / `restart` |
| [`custom-modes`](examples/custom-modes/orkit.config.ts) | 是（除 orkit 外无第三方依赖） | 自定义模式 dev / prod / staging / canary、按模式覆盖命令、`modeDirs`、`--bump`、健康门禁、归档与后台启停 |
| [`frameworks`](examples/frameworks/README.md) | 需先安装子工程依赖 | `vite-app`、`script`（Webpack）、`node-lib` 三种工程、端口与模式命令、产物 |
| [`single-repo`](examples/single-repo/orkit.config.ts) | 否（模板） | 单仓三工程（Vite + Maven）配置 + `versions.json`；复制到含 `blog-admin` / `blog-web` / `blog-server` 的目标仓根后按实际调整 |
| [`multi-repo`](examples/multi-repo/orkit.config.ts) | 否（模板） | 多仓 `repos`、全限定 id、跨仓 `dependsOn`；需准备兄弟仓。**已知待修**：`versions.json` 中 `"web"` 与 `"api/sdk"`、`"api/server"` 混用短键 / 全限定键，按当前校验会报 `VERSIONS_MIXED`，应改为 `"web/web"` |

`examples/micro-frontend` 只声明 `tasks.dev`、`release.enabled: false`，用极简 Node 服务验证编排与端口注入，不含 qiankun 运行时；真实微前端的 `vite.config.ts` 用 `orkit/dev` 的 `devPort()` / `devService()` / `createDevProxies()`（见 [examples/micro-frontend/README.md](examples/micro-frontend/README.md)）。`custom-modes` 与 `micro-frontend` 可直接运行（如 `pnpm orkit -C examples/micro-frontend dev`），其余见 [examples/README.md](examples/README.md)。

## 验证对象

- **blog-platform**（单仓 Vite + Maven，工作区外）：已从旧 `orkit.config.mjs` 迁到 v1 `orkit.config.ts` + `versions.json`（三工程 `0.1.0`，旧配置已删除）；`build`、`dev`、`start` / `stop`（含 Spring jar 后台启停）、`release --mode=dev|prod`（`project` 策略，manifest `strategy: 'project'`）、`status`、`doctor` 均实测通过；旧配置与旧归档备份在 `/tmp/...`（临时目录，可能丢失，不在仓库内）。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [docs/user-guide.md](docs/user-guide.md) | 使用手册（**权威**）：安装、命令参考、配置字段、场景、退出码与已知限制 |
| [docs/roadmap.md](docs/roadmap.md) | 后续路线图与待办清单（**本地开发优先**，2026-12-30 重排） |
| [docs/release-0.3.0.md](docs/release-0.3.0.md) | 0.3.0 范围、工作包进度、已确认决策、发布门槛与后置项 |
| [docs/requirements-baseline.md](docs/requirements-baseline.md) | 需求基线与 P0 验收基线（含各工作包与实测记录） |
| [docs/decisions.md](docs/decisions.md) | 架构决策台账（ADR） |
| [docs/workspace-config-schema.md](docs/workspace-config-schema.md) | 工作区清单与工程模型字段、校验规则、示例与迁移 |
| [docs/lifecycle-commands.md](docs/lifecycle-commands.md) | 生命周期命令契约、状态流转、manifest 与退出码 |
| [docs/modes.md](docs/modes.md) | 模式与自定义模式：命名、命令解析、归档目录与状态隔离 |
| [docs/design.md](docs/design.md) | 定位、边界、两种形态、A / B 两层、领域模型与阶段计划（长期设计） |
| [docs/task-graph-and-cache.md](docs/task-graph-and-cache.md) | Phase 1 任务图 / 缓存 / affected 设计稿（**未实现**，仅设计参考） |
| [CHANGELOG.md](CHANGELOG.md) | `0.3.0-beta.1`（Unreleased）相对 `0.2.x` 的变更记录 |

## 已知限制 / 未实现

- **缓存与增量未实现**：无任务缓存；`--affected`、`--since`、`cache gc` 未实现（`plan` 的 `CACHE` 恒 `unknown`，`build` 每次全量）；`--concurrency`、`--no-cache` 仅告警；`--overwrite`、`--continue`（build）、`doctor --force` 无实际效果；`release.keep` 未生效。
- **其它命令未实现 / npm 尚未发布**：`deploy` / `rollback`、`init`、`logs`、`repo sync`、`config explain`、`doctor` L2 / L3、`release gc` 未实现（`status` 的 `DEPLOY` 列恒为 `-`）；npm 尚未发布（未配置 `NPM_TOKEN`、无 provenance；配置后 tag 发布自动发布）；当前通过 GitHub 预发布 tarball、源码或 `file: packages/orkit/publish` 使用。
- **release 交互边界**：版本选择器（真实键盘 `↑/↓` + Enter，非数字输入表单）与清空确认**只在真实 TTY** 出现（`--json`、非 TTY、`CI`、`--no-prompt` 不提示；无键盘选择的测试 IO 回退文本问答）；`--yes` 只确认清空、不跳过菜单；交互取消退出 130（`RELEASE_CANCELLED`）且不改任何文件；`--bump` 只做 semver 数值段递增（不保留 prerelease），不自动 commit/tag。
- **仅打包（`--pack-only`）边界**：不读/要求版本、不改 `current` / 发布状态 / 版本文件、不做脏仓检查；输出 flat 到 `release/packages/<releaseId>/`（`release.packOutDir` 默认 `<outDir>/packages`，与正式发布共用 `release/` 根且正式发布清空时保留；或 `--pack-dir`）；默认目录随 `release/` 被忽略；自定义非空 pack-dir 需 `--yes`（不交互确认）；与 `--bump` 互斥；仍写 pack manifest（`packOnly:true`）。
- **产物模板与钩子边界**：`to` 模板仅用于 snapshot `release.artifacts[]`（`{version}` 仅 flat 正式发布；versioned 使用会报 `ARTIFACT_TEMPLATE`；仅打包不解析版本，不能使用 `{version}`）；`release.hooks` 仅 `afterPack`/`afterRelease` 两个函数钩子（无 before/任务/部署钩子、无超时/沙箱）；钩子不可改版本目录/`current`/manifest 元数据，产物根外新增文件不进 manifest；
- **snapshot 边界**：每次真实发布清空重建 `outDir`（唯一保留 `release.packOutDir`，默认 `release/packages/`），未声明的手工文件会被删除且不备份；`--mode=dev` 与 prod 共用 `outDir` 并覆盖 `current`，正式发布前需重跑 prod；`flat` 归档布局已实现但无单测；缺产物一律 `OUTPUT_MISSING` 失败（无 `--allow-missing-artifact` 降级）；`--overwrite`、`--no-cache` 不适用；`release.artifacts` / `release.module` 在 `project` 策略下不参与发布。
- **dev / start 常驻进程不读任务级 `cwd` / `env` / `timeoutMs`**（`command` 仍生效）：固定工程根 cwd，由启动流程注入 `PORT` / `ORKIT_SERVICES` 等；`inputs` / `outputs` / `cache` / `retry` / `concurrencyGroup` 仅解析不生效；`profiles`、`defaults.env`、`toolchain`、`policy`、`tags`、`env.secrets`、`healthPolicy.retries`、`release.keep` 等字段也未生效（`toolchain` 仅入 manifest 哈希）。
- **maven-module、平台与多仓**：`dev` / `start` 默认 `spring-boot:run` 只适合单模块 Spring Boot，多模块聚合需用 `tasks.start` 覆盖（如 `java -jar`）；只配 `tasks.start` 时 `dev` 仍走默认 `spring-boot:run`（要改 dev 启动命令需 `tasks.dev`）；`install` 无默认（`skipped`，依赖由 build 触发下载）。Windows 未支持；多仓仅模板级验证（无 clone / sync，`managed: true` 只跳过目录存在性检查）；`multi-repo` 模板的 `versions.json` 键待修（见示例表）。
- **`stop` 的身份校验**：依赖 `ps` 采样的 `lstart` / `command`；`ps` 不可用的受限环境降级为仅按 pid 存活判定；`--force` 跳过身份校验且不执行 `tasks.stop`；端口归属未单独校验；正在 `dev` 会话中的实例 `stop` 报 `skipped`、`start` 报 `already-running`（`--force` 也不抢占）。
- **发布 / 部署侧**：`orkit nginx` 只生成配置，不同步服务器、不 `nginx -t` / reload、不部署；blog-platform 未重跑 `install`、未单独跑 `restart`。

> 上述限制按当前版本记录；下一步优先级与排期见 [docs/roadmap.md](docs/roadmap.md)（M1 本地开发可靠性 → M2 快循环 → M3 接入与平台 → M4/M5 运维与生态）。

## 贡献 / 本地开发

```bash
pnpm install          # 安装 workspace 依赖（示例通过 workspace:* 链接 packages/orkit）
pnpm test             # node --test --experimental-strip-types --disable-warning=ExperimentalWarning test/*.test.ts；当前 105/105
pnpm typecheck        # tsc --noEmit（packages/orkit）
pnpm build:publish    # 仅在需要发布产物 / 给 file: 消费者使用时：tsc → dist/ 并组装 publish/
pnpm pack:tarball     # 构建 publish/ 并生成 dist-package/orkit-0.3.0-beta.1.tgz + SHA256SUMS.txt
```

- 改源码后：仓内与示例直接生效（无构建步骤）；**给使用 `file:` 依赖的消费者用时**，需在 orkit 仓根 `pnpm build:publish` 重建 `publish/`（`dist/` 与更新后的 `README.md` 等），再到消费方 `pnpm install --force` 刷新链接。
- 文档约定：`docs/user-guide.md` 是使用手册的权威来源；行为变化先改手册与相关设计 / ADR，再同步本 README 与 [CHANGELOG.md](CHANGELOG.md)。[docs/task-graph-and-cache.md](docs/task-graph-and-cache.md) 保留为 Phase 1 设计稿，不代表已交付能力；npm 尚未发布，CHANGELOG 保持 `Unreleased`，不编造 npm 发布日期或链接；`v0.3.0-beta.1` tag 用于 GitHub Release（并可触发条件 npm 发布）。公开仓库历史已于 2026-12-30 整理为干净的发布历史，文中早期 commit 短哈希仅为开发期记录。许可证：[MIT](LICENSE)。

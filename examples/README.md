# orkit 示例

本目录提供可直接运行或复制使用的示例。所有示例都按 v1 配置编写。

## Node 版本要求

| 范围 | 说明 |
| --- | --- |
| 支持 | **Node >= 22.12**（22 LTS 基线；24 LTS 也可） |
| 技术下限 | 22.6（`--experimental-strip-types`），但 22.6–22.11 未纳入验证范围 |
| 不支持 | Node 14 / 16 / 18 / 20 |

这里没有「把 TypeScript 编译成低版本 JavaScript」的构建步骤：CLI 由 Node 直接剥离类型后运行，并使用了 `fs.globSync`、`AbortSignal.timeout`、全局 `fetch` 等 22.x 才具备或才稳定的能力。因此语法层面虽然都是标准 TS/ESM，运行层面不能落在 14/16/18/20。

如果必须支持旧版 Node，需要额外引入 tsc/esbuild 产物与 glob/fetch 兼容层，这会改变「无构建产物」的决策，当前未实现。

## 目录

| 示例 | 是否可直接运行 | 说明 |
| --- | --- | --- |
| [`custom-modes/`](custom-modes/) | 是 | workspace 包，通过 `orkit: workspace:*` 使用 CLI；除 orkit 外无第三方依赖，演示 dev / prod / staging / canary、命令覆盖、`modeDirs`、健康检查与归档 |
| [`micro-frontend/`](micro-frontend/) | 是 | 原生微前端配置：`role=master/micro`、`entryPrefix/entryPath`、`port.preferred`（orkit 启动前预分配端口并注入 `PORT`/`ORKIT_SERVICES`）、入口地址表；1 基座 + 2 微应用，无第三方依赖 |
| [`frameworks/`](frameworks/) | 是（pnpm install 后） | Vite、Webpack、Node 库三种工程的配置示例，演示 kind 选择、模式命令、端口与产物 |
| [`single-repo/`](single-repo/) | 否（模板） | 单仓三工程（Vite + Maven）配置，复制到目标仓根使用 |
| [`multi-repo/`](multi-repo/) | 否（模板） | 多仓工作区配置，演示 `repos`、全限定 id、跨仓 `dependsOn` |

## 运行 custom-modes

示例是 pnpm workspace 包，先在 orkit 仓根安装一次：

```bash
cd /path/to/orkit
pnpm install
```

然后进入示例目录，脚本会通过 `node_modules/.bin/orkit` 调用工作区内的 CLI：

```bash
cd examples/custom-modes

# 1. 计划：默认 prod 模式，web 依赖 api
pnpm plan

# 2. staging 构建：web 使用 staging 专用命令
pnpm build:staging

# 3. staging 发布：归档到 release-staging/
pnpm release:staging

# 4. canary 发布：归档到 release-canary/
pnpm release:canary

# 5. 查看 staging 归档
pnpm status:staging

# 6. 本机开发：api 固定 19905，web 优先 15175；Ctrl+C 停止
pnpm dev
```

版本升级（示例的两个工程都从各自 `package.json` 读取版本）：

```bash
# 先看计划：0.1.0 -> 0.1.1、0.2.0 -> 0.2.1，不写文件
pnpm exec orkit release --mode=staging --bump patch --allow-dirty --dry-run

# 实际 bump：会改写 api/package.json 与 web/package.json，然后发布
pnpm exec orkit release --mode=staging --bump patch --allow-dirty
```

也可以从仓根直接指定目录：

```bash
pnpm orkit -C examples/custom-modes plan
pnpm orkit -C examples/custom-modes build --mode=staging
```

预期结果：

- `release-staging/web/0.2.0/index.html`、`release-staging/web/current`、`SHA256SUMS`；
- `release-staging/manifest.json` 的 `mode` 为 `staging`；
- `release-canary/` 结构相同；
- `dev` 先启动 `api`，健康通过后再启动 `web`；
- 版本来自 `api/package.json`（0.1.0）与 `web/package.json`（0.2.0），本示例没有 `versions.json`。

说明：

- 示例使用 `script` 适配器，没有 `install` 任务，`orkit install` 会显示 skipped；
- `staging` / `canary` 为自定义模式，默认按 prod 的严格语义，重复发布同一版本会拒绝覆盖；
- 示例位于 orkit 仓库内，运行时仓库通常有未提交改动，因此 `release*` 脚本带 `--allow-dirty`；复制到独立仓库后可去掉；
- `dev` 模式允许覆盖，写入 `release-dev/`。

## 运行 micro-frontend

原生微前端配置示例（不依赖 micro-devkit、不使用端口注册表，零第三方依赖），演示 `role` / `entryPrefix` /
`entryPath` / `port.preferred` 与 orkit 启动前的端口预分配：

```bash
pnpm orkit -C examples/micro-frontend plan        # 3 个工程
pnpm orkit -C examples/micro-frontend micro plan  # 只读：基座 / 微应用 / 声明端口 / 入口
pnpm orkit -C examples/micro-frontend dev         # 预分配端口，拉起 1 基座 + 2 微应用，Ctrl+C 停止
```

- `orkit.config.ts` 用 `preferred` 声明端口：master 5250、admin 5251、storage 5252。`orkit dev` 在 spawn
  之前一次性为本次会话的全部 runtime 工程分配端口：首选空闲即保留；被占的从首选向上扫描（≤ +100）顺延，
  不会挤走其他工程的首选；
- 分配结果注入所有 runtime 子进程：`PORT` / `ORKIT_PORT`（分到的端口）、`ORKIT_SERVICES`（本次会话全部服务映射）
  以及 `ORKIT_MODE` / `ORKIT_PROFILE` / `ORKIT_PROJECT`。示例的 `apps/*/server.mjs` 直接监听
  `Number(process.env.PORT ?? 默认端口)`，不写任何注册表；
- 真实项目的基座/微应用在 `vite.config.ts` 里用 `orkit/dev` 的 `devPort()` / `devService('master')` /
  `createDevProxies()` 读取注入的端口与服务（见 [`micro-frontend/README.md`](micro-frontend/README.md)）；
- 地址表 `PORT` 列是直连端口（调试用），`ENTRY` 列是浏览器入口（基座端口 + `entryPath`）；
- 占用演示：先占住 5251 再 `dev`，admin 自动拿到 5253，storage 仍为 5252；
- 启动期端口被外部进程抢占时，orkit 自动重新分配并重启非 `fixed` 工程（默认最多 3 次，`--port-retries` 可调；`fixed` 不重试）；
- Ctrl+C 后进程组退出、`.orkit/state` 清理，退出码 130。

## 模板用法

### single-repo

复制 [`single-repo/orkit.config.ts`](single-repo/orkit.config.ts) 与 [`single-repo/versions.json`](single-repo/versions.json) 到目标仓根。配置中的 `root` 按示例仓库结构（`blog-admin` / `blog-web` / `blog-server`）填写，需按实际目录调整。

### multi-repo

复制 [`multi-repo/orkit.config.ts`](multi-repo/orkit.config.ts) 与 [`multi-repo/versions.json`](multi-repo/versions.json) 到工作区根，并修改 `repos.*.path` 指向真实仓库目录。跨仓依赖必须显式写 `dependsOn`。

模板中的 `orkit.config.ts` 已经使用 `import { defineWorkspace } from 'orkit'`。在本仓内由 pnpm workspace 解析；复制到外部工作区时，需要从 npm 安装该包（或加为 `file:` 依赖），否则无法解析该导入。

模板使用 `versions.json`；其中的 Node 工程同样可以在 `--bump` 时同步各自的 `package.json`。

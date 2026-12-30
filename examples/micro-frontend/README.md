# micro-frontend 示例：基座 + 微应用（原生配置）

演示 **orkit 原生微前端模型**（0.3.0，不依赖 micro-devkit，不使用端口注册表）：

- `orkit.config.ts`：
  - `runtime.role: 'master' | 'micro'` 区分基座与子应用；
  - `runtime.entryPrefix`（Vite base / 同源代理前缀）与 `runtime.entryPath`（浏览器入口路由）分离；
  - `runtime.entryProject` 指定微应用的入口工程；
  - `runtime.port: { preferred: 5250 }`：**端口由 orkit 在启动前统一分配**，被占自动顺延。
- `orkit dev` 给每个子进程注入：
  - `PORT`（分配结果，示例服务直接监听它；真实项目写 `port: Number(process.env.PORT), strictPort: true`）；
  - `ORKIT_SERVICES`（本次会话全部服务映射，真实项目通过 `orkit/dev` 的
    `devPort()` / `devServices()` / `devService('master')` / `createDevProxies()` 读取）。
- `apps/<app>/server.mjs`：零依赖的极简 HTTP 服务，读 `process.env.PORT`（未在 orkit 下启动时回退默认端口）。
- **启动期端口被外部进程抢占**时：orkit 自动重新分配端口并重启非 `fixed` 工程（默认最多 3 次，`--port-retries` 可调）；
  `fixed` 端口（硬约定）被占直接失败、不重试。

## 运行

```bash
# 在 orkit 仓根安装依赖后
pnpm orkit -C examples/micro-frontend micro plan   # 只读：应用/角色/计划端口/入口
pnpm orkit -C examples/micro-frontend dev          # 启动 3 个进程 + 入口地址表，Ctrl+C 停止

# 演示端口被占用自动顺延：先占住 5251
node -e "require('node:net').createServer().listen(5251, '127.0.0.1')" &
pnpm orkit -C examples/micro-frontend dev
# 预期：admin 拿到 5253（storage 仍为 5252），地址表 ENTRY 不变
```

预期（无占用时）：

```text
PROJECT       ROLE    PORT  HEALTH   ENTRY
self/master   master  5250  running  http://127.0.0.1:5250
self/admin    micro   5251  running  http://127.0.0.1:5250/admin-page
self/storage  micro   5252  running  http://127.0.0.1:5250/storage-page
```

- 微应用的 `PORT` 列是直连端口（调试用）；浏览器入口见 `ENTRY` 列。
- Ctrl+C 向进程组发 SIGINT，6 秒后升级 SIGKILL；`.orkit/state` 清理，退出码 130。
- 真实项目的 vite 配置示例（基座）：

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
import { devPort, devService } from 'orkit/dev'
const port = command === 'serve' ? devPort() : undefined
const masterPort = devService('master')?.port ?? 5175
process.env.VITE_PORTAL_BASE_URL ||= `http://localhost:${masterPort}/`
```

### 后台常驻（`start` / `stop` / `restart`）

`dev` 是前台会话（聚合日志输出到终端，`Ctrl+C` 停止）；`start` 是后台常驻（detached 启动、日志写 `.orkit/logs/start/<repo>__<project>.log`、健康门禁通过后返回），用 `stop` / `restart` 管理。正在前台 `dev` 会话中运行的实例不会被 `start` 抢占（报 `already-running`）或 `stop` 停止（报 `skipped`，不发信号），两者实例互不抢占 —— 要停 `dev` 请到该终端按 `Ctrl+C`。

```bash
# 在 orkit 仓根执行（先 pnpm install）
pnpm orkit -C examples/micro-frontend start   # 后台常驻启动（健康后返回）
pnpm orkit -C examples/micro-frontend status  # INSTANCE 列 :5250 running (start)
pnpm orkit -C examples/micro-frontend stop    # 停止后台实例
pnpm orkit -C examples/micro-frontend restart # 重启（PID 变化，端口不变）
```

- `start` 未指定 `--project` 时启动全部声明 `runtime` 的工程（本示例 3 个：master 5250 / admin 5251 / storage 5252）；本示例只声明 `tasks.dev`，`start` 直接复用、不额外构建；重复 `start` 幂等（`already-running`，退出 0），`start --force` 先停旧后台实例再启动；
- `stop` 只停后台实例（`source: 'start'`）：SIGTERM → 等 6s → SIGKILL；手动杀掉的后台实例再 `stop` 会报 `cleaned` 并清理陈旧记录；`restart` = `stop` + `start`，停止阶段失败则不启动；
- 后台实例的日志不输出到终端，见 `.orkit/logs/start/self__master.log` 等；`status` 的 INSTANCE 列用 `(start)` / `(dev)` 标出来源；`--json` 可拿到结构化结果。完整语义见主手册 `docs/user-guide.md` §5.5–5.7。

## 说明

- 示例服务是极简 HTTP server（任意路径返回 200），只用于验证编排/健康门禁/入口地址；
  不包含 qiankun 运行时；真实微前端请把 `tasks.dev` 换成对应应用的 dev 命令。
- `release.enabled: false`：本示例只演示 dev 编排，发布能力见 P0-4/P0-5。

# 框架配置示例

本目录演示不同生态的工程如何映射到 orkit 的适配器与任务：

| 工程 | kind | 为什么这样配 | build | dev | 产物 |
| --- | --- | --- | --- | --- | --- |
| `vite-app/` | `vite-app` | 官方适配器，默认提供 build / dev / 输出 | `pnpm run build`（staging 用 `pnpm run build:staging`） | `pnpm run dev` | `dist/` |
| `webpack-app/` | `script` | 没有 webpack 专用适配器，用 script + 显式命令承载 | `pnpm run build`（`webpack`） | `pnpm run dev`（`webpack serve`） | `dist/` |
| `node-lib/` | `node-lib` | Node 库，tsc 输出 dist，无 runtime | `pnpm run build`（`tsc`） | 不参与 | `dist/` |

## 安装

`vite-app`、`webpack-app`、`node-lib` 都是 pnpm workspace 包，在 orkit 仓根执行一次即可安装全部依赖：

```bash
pnpm install
```

## 使用

在 orkit 仓根执行：

```bash
# 计划：三个工程都会出现；vite-app / webpack-app 带 runtime
pnpm orkit -C examples/frameworks plan

# 构建单个工程
pnpm orkit -C examples/frameworks build --project vite-app
pnpm orkit -C examples/frameworks build --project webpack-app
pnpm orkit -C examples/frameworks build --project node-lib

# 启动前端（vite 5175 / webpack 首选项 8080，端口被占会自动顺延）
pnpm orkit -C examples/frameworks dev --project vite-app
pnpm orkit -C examples/frameworks dev --project webpack-app

# staging 发布：三个工程分别构建后归档到 release-staging/
pnpm orkit -C examples/frameworks release --mode=staging --allow-dirty
```

说明：

- 示例位于 orkit 仓库内，仓库通常有未提交改动，所以 release 需要 `--allow-dirty`；独立仓库可去掉。
- Vite 的 `dev` 从 `PORT` 环境变量取端口（orkit 注入），`vite.config.ts` 中做了 `strictPort`；build 通过 `--mode` 区分 development / staging / production。
- Webpack 通过 `ORKIT_MODE` 切换 `mode`，并通过 `PORT` 设置 devServer 端口。
- 没有为 Next.js / Nuxt 提供完整示例：它们的产物通常不是自包含的 `dist`，需要额外处理 standalone 输出与 node_modules；当前不作为 Phase 0 示例。

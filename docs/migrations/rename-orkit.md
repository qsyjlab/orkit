# 项目更名：devkit → Orkit（2026-12-30）

## 结论

项目、npm 包、CLI、配置文件名、状态目录、环境变量与 helper 子路径统一更名为 **Orkit**：

> **Orkit = Orchestration Kit**（编排套件）——开发编排套件 / 工作区生命周期编排器。

| 对象 | 原名（devkit） | 新名（Orkit） |
| --- | --- | --- |
| 项目 / 品牌 | devkit | **Orkit** |
| npm 包 | `@devkit-tools/devkit` | **`orkit`**（未发布） |
| CLI 命令 / 启动器 | `devkit` / `bin/devkit.mjs` | **`orkit`** / `bin/orkit.mjs` |
| 包目录 | `packages/devkit` | **`packages/orkit`** |
| 配置文件 | `devkit.config.{ts,mjs,js,json}` | **`orkit.config.{ts,mjs,js,json}`** |
| 状态 / 日志 / 锁目录 | `.devkit/` | **`.orkit/`** |
| 环境变量 | `DEVKIT_PORT` / `DEVKIT_SERVICES` / `DEVKIT_MODE` / `DEVKIT_PROFILE` / `DEVKIT_PROJECT` / `DEVKIT_BASE_PATH` | **`ORKIT_PORT` / `ORKIT_SERVICES` / `ORKIT_MODE` / `ORKIT_PROFILE` / `ORKIT_PROJECT` / `ORKIT_BASE_PATH`** |
| helper 子路径 | `@devkit-tools/devkit/dev` | **`orkit/dev`** |
| helper 函数 / 类型 | `isDevkitDev` / `DevkitConfig` | **`isOrkitDev` / `OrkitConfig`** |
| 日志前缀 | `[devkit]` | **`[orkit]`** |
| nginx 生成头 | `# 由 devkit nginx 自动生成于 …` | **`# 由 orkit nginx 自动生成于 …`** |
| 示例包名 | `devkit-example-*` | **`orkit-example-*`** |
| 示例配置 | `examples/*/devkit.config.ts` | **`examples/*/orkit.config.ts`** |

## 为什么改名

- npm 上的 `devkit` 已被无关的 HTML5 游戏平台占用；`devkit` 作为开发者工具的搜索词也过于拥挤。
- 项目定位是 **开发编排**：把单仓/多仓、多语言工程、微前端从本地开发编排到构建、发布与 nginx；`Orkit`（Orchestration Kit）保留「套件」的工具感，同时直接表达编排。
- 尚未发布 npm、没有外部用户与 tag，是改名成本最低的窗口；仓库内示例（`examples/`）同步更新即可，无需保留旧名兼容。

## 未改 / 保留项

- **`micro-devkit`**：另一个参考项目，保留原名，不属于 Orkit；文档中的 `micro-devkit`、`devkit-nginx` 等指它。
- **npm 上的 `devkit`**：无关的 HTML5 游戏平台；Orkit 不再使用 `@devkit-tools` scope。
- **Git 仓库本地目录与远程地址**：本次仍为 `.../devkit/`；如需把仓库目录/远程改名，需同步调整文档与本地的 `file:` 依赖路径。
- **发布产物目录结构**：`release/`、`release/.../<version>/`、`jar/`、`sdk/`、`current`、`release/packages/<releaseId>/` 等结构不变；`pack-only`/模板/钩子行为不变。
- **既有 release / pack 产物未因更名重建**：`release/manifest.json` 与旧 pack manifest 中的 `configHash` 仍记录更名前配置的哈希（`status`/`doctor` 不校验 configHash）；下次正式发布/仅打包时会刷新。

## 迁移步骤（给其他工作区 / 外部使用者）

1. 更新依赖：从 `@devkit-tools/devkit` 改为 `orkit`（或 `orkit@file:../devkit/packages/orkit/publish`）。
2. 重命名配置文件：`devkit.config.ts` → `orkit.config.ts`（`.mjs/.js/.json` 同理）；`tsconfig` 的 `include` 同步。
3. 更新脚本/导入：`devkit ...` → `orkit ...`；`@devkit-tools/devkit/dev` → `orkit/dev`。
4. 重命名状态目录：`.devkit/` → `.orkit/`（保留旧本机状态/日志/锁；不迁移会丢失本地状态，但 release 产物不受影响）；`.gitignore` 同步 `.orkit/`。
5. 更新注入环境变量读取：`DEVKIT_*` → `ORKIT_*`（`isOrkitDev` / `devPort` / `devServices` 等 helper 已同步）。

## 验证（devkit 仓库）

- `pnpm typecheck` 通过；`pnpm test` **105/105**；`pnpm build:publish` → `publish/` dist **62 项**（包名 `orkit@0.3.0-beta.1`）。
- 根目录 `pnpm orkit -C examples/custom-modes plan`、`pnpm orkit --help` 正常；examples 依赖经 pnpm workspace 链接到 `packages/orkit`（2026-12-30 移除 `publishConfig.directory` 后由 `publish/` 改回源码包）。
- 文档/注释中除 `micro-devkit`、`devkit-nginx`、历史提交信息与 `../devkit` 实际仓库路径外，已无旧 `devkit` 标识；CHANGELOG/README 保留更名说明。

## 未做 / 后续

- npm 尚未发布；GitHub 仓库已推送至 `https://github.com/qsyjlab/orkit.git`（`main`、`feat/0.3.0`），`v0.3.0-beta.1` tag 仅用于 GitHub tarball 预发布；`publish/` 仍为本地组装与 tarball 来源（包名已为 `orkit`）。
- 本地 Git 仓库目录仍为 `devkit`；远程 `origin` 已指向 GitHub `orkit`；域名与 npm 商标尚未处理（待公开前）。

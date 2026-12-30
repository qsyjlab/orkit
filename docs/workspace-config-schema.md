# orkit · 工作区清单与工程模型（v1）

> 状态：**0.3.0-beta.1 实现口径（2026-12-25；2026-12-28 补充 `release.hooks`/`packOutDir` 默认与模板校验）**——已按 `packages/orkit/src/{types,config,adapters,cli,tasks,mode,version}.ts`、`commands/{release,snapshot-release,pack-release,prompt}.ts` 当前源码校对；包版本 `0.3.0-beta.1`，`pnpm test` **105/105**（2026-12-28；P0-7 时点 54/54）。**未发布 npm**（P0-0 暂缓）、未合并 `main`、未部署。`a1e29b8` 增量：`release` TTY 交互选版本/清空确认、snapshot `--bump`、`--pack-only` 仅打包。
> 日期：2026-12-25（2026-12-28 增补；替代 2026-11-20 的 Phase 0 草案）
> 前置：定位与边界见 [design.md](design.md)；决策依据见 [decisions.md](decisions.md)；当前可用能力与操作示例见 [user-guide.md](user-guide.md)。实现状态以源码 + user-guide 为准。
> 本文定义：配置文件如何加载、字段语义、校验规则、单仓/多仓两种布局、适配器默认命令、`versions.json` 与 `release.artifacts` 格式，以及 orkit 自身旧字段的迁移映射。文中标注「未生效」的字段可写但当前不产生行为；未标注的为已实现。

---

## 1. 加载与定位

### 1.1 文件格式

| 顺序 | 文件名 | 说明 |
| --- | --- | --- |
| 1 | `orkit.config.ts` | 规范格式，支持 `defineWorkspace()` 与计算逻辑 |
| 2 | `orkit.config.mjs` | ESM，无类型 |
| 3 | `orkit.config.js` | 取决于所在 package 的 `type` |
| 4 | `orkit.config.json` | 纯数据，供脚本/CI 生成 |

- 从当前目录（或 `-C/--cwd` 指定目录）向上逐级查找，**最近的一个目录**内命中即停，该目录即工作区根。
- 同一目录存在多份候选文件时直接报错 `CONFIG_MULTIPLE`，不做优先级猜测；`orkit.config.json` 解析失败报 `CONFIG_JSON`。
- 找不到配置文件时报 `ConfigError`，提示运行 `orkit init`（`init` 尚未实现，请手动创建配置）。
- `.ts` 由 Node 直接加载（`bin/orkit.mjs` 保留 `--experimental-strip-types`），不经过构建；`import { defineWorkspace } from 'orkit'` 只提供类型提示与恒等返回，不写 import 的纯对象也可以。
- **只加载 `orkit.config.*`**。micro-devkit 的 `dev.config.ts` 以及任何 `micro` 字段/`./micro` 子路径均不是有效输入，也不会被读取（0.3.0 已删除兼容层；`orkit/dev` 是原生 dev helper，不是兼容层）。

### 1.2 根目录语义

- **工作区根（workspaceRoot）** = 配置文件所在目录。
- `repos.<id>.path` 相对工作区根解析。
- `projects.<id>.root` 相对所属仓库根解析（不能越出仓库，且必须是已存在目录）。
- `.orkit/`、`release/`、`release-dev/`、自定义模式归档目录、`versions.json` 均位于工作区根；`snapshot` 策略的版本源是工作区根 `package.json` 的 `releases`；`orkit nginx` 默认写工作区根下 `deploy/nginx.conf`（不是 `.orkit` 状态）。
- 单仓时工作区根就是仓库根；`repos.self.path = '.'`。

### 1.3 默认值

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `schemaVersion` | `1` | 可省；存在且不为 1 报 `SCHEMA_VERSION` |
| `repos` | `{ self: { path: '.' } }` | 省略即单仓 |
| `projects.<id>.repo` | 唯一 repo 的 id | 多仓（或键未带 `repoId/`）时必须显式 |
| `projects.<id>.release.enabled` | `true` | `release: false` 等价 `{ enabled: false }` |
| `release.layout` | `'versioned'` | 工作区默认，可被工程 `release.layout` 覆盖（`project` 策略） |
| `release.outDir` | `'release'` | 相对工作区根 |
| `release.devOutDir` | `'release-dev'` | 相对工作区根 |
| `release.modeDirs` | `{}` | 未声明的自定义模式用 `<outDir>-<mode>` |
| `release.keep` | `5` | 仅接受正整数；**尚未执行 GC** |
| `release.strategy` | `'project'` | `project` 逐工程版本化 / `snapshot` 整仓快照 |
| `release.packOutDir` | `'<outDir>/packages'`（默认即 `'release/packages'`） | `--pack-only` / 交互「仅打包」的输出根目录（相对工作区根）；实际输出 `<packOutDir>/<releaseId>/`；`--pack-dir` 可单次覆盖；不能等于工作区根/`outDir`/`devOutDir`（`RELEASE_DEFAULTS`）；`snapshot` 清空 `outDir` 时保留该目录 |
| `release.hooks` | `{}` | 可选产物钩子：`{ afterPack?: (ctx) => void \| Promise<void>, afterRelease?: (ctx) => void \| Promise<void> }`；产物落盘后、manifest 写入前调用，orkit 重扫产物根更新 manifest（project 策略重写 `SHA256SUMS`），失败报 `HOOK_FAILED` 退出 1；非法配置报 `RELEASE_HOOKS`；详见 [user-guide.md](user-guide.md) §5.11「自定义产物」 |
| `profiles` | `{}` | 接受但不校验、不合并 |
| `defaults` | `{}` | 仅 `toolchain` 参与 `manifestHash`，其余未生效 |
| `nginx` | 省略 | 省略时 `orkit nginx` 必须传 `--web-root` |
| CLI `--mode` | `prod` | 仅 `plan/install/build/status/release/doctor` 支持 |
| CLI `--profile` | `dev` | 仅透传为 `ORKIT_PROFILE`，不做 profile 合并 |

---

## 2. 顶层结构

```ts
export interface OrkitConfig {
  /** 清单结构版本，当前固定为 1 */
  schemaVersion?: 1

  /** 仓库表；省略时为单仓 { self: { path: '.' } } */
  repos?: Record<string, RepoConfig>

  /** 工程表（必填、非空）；键为 projectId，或全限定 repoId/projectId */
  projects: Record<string, ProjectConfig>

  /** 环境 profile 层；仅解析接受，当前不合并、不生效（未生效） */
  profiles?: Record<string, { extends?: string; env?: EnvMap }>

  /** 发布全局默认 */
  release?: {
    /** 归档布局，默认 versioned */
    layout?: 'flat' | 'versioned'
    /** 生产归档目录（相对工作区根），默认 release */
    outDir?: string
    /** 开发归档目录（相对工作区根），默认 release-dev */
    devOutDir?: string
    /** 自定义模式归档目录；未声明时用 <outDir>-<mode> */
    modeDirs?: Record<string, string>
    /** 版本目录保留数，默认 5；已解析但未执行 GC（未生效） */
    keep?: number
    /** 发布策略，默认 project；project | snapshot */
    strategy?: 'project' | 'snapshot'
    /** 仅打包（--pack-only）输出根目录，默认 <outDir>/packages（即 release/packages；实际输出 <packOutDir>/<releaseId>/）；snapshot 清空 outDir 时保留 */
    packOutDir?: string
    /** 产物钩子：afterPack（仅打包）/ afterRelease（正式发布），在产物落盘后、manifest 写入前调用 */
    hooks?: ReleaseHooks
  }

  /** orkit nginx 生成参数；可省，字段细节见 §6.5 / §8.3 */
  nginx?: NginxConfig

  /** 部署目标表；可写但未实现 deploy，当前不读取、不校验、不生效（未生效） */
  deploy?: Record<string, { adapter: string; host?: string; options?: Record<string, unknown> }>

  /** 全局默认；当前仅 defaults.toolchain 参与 manifestHash，concurrency/env 未生效 */
  defaults?: {
    /** 全局并发上限；构建始终串行（未生效） */
    concurrency?: number
    /** 全局默认 env；未合并（未生效） */
    env?: EnvMap
    /** 全局工具链约束；仅参与 manifestHash，不做版本校验（未生效） */
    toolchain?: Record<string, string>
  }
}
```

> **严格模式范围**：顶层、`repos.<id>`、`projects.<id>`、工程 `release`、`runtime`、`nginx`、`nginx.websocketRoutes[i]` 出现未定义字段报 `UNKNOWN_FIELD`。`release.artifacts[i]`、`env`、`port`、`health`、`healthPolicy`、`deploy`、`policy`、`TaskOverrideObject` 的额外字段**不做严格校验**（其中 `TaskOverrideObject` 的 `inputs/outputs/cache/retry/concurrencyGroup` 仅保留、不生效）。

**生效状态速查（0.3.0-beta.1）**

| 字段 | 状态 |
| --- | --- |
| `schemaVersion` / `repos` / `projects.repo|root|kind|dependsOn|runtimeDependsOn|inputs|lockfiles|outputs|tasks|env|runtime|release` | 已生效 |
| `release.strategy|layout|outDir|devOutDir|modeDirs|packOutDir|hooks` | 已生效（`snapshot` 下 `devOutDir/modeDirs` 被忽略；`packOutDir` 用于 `--pack-only` 且清空 `outDir` 时保留；`hooks` 为函数，仅真实 release/pack 调用，`--dry-run` 不调用）；`release.artifacts[].to` 支持路径模板 |
| `release.keep` | 已解析，未 GC |
| `projects.*.tags` / `toolchain` / `policy` | 接受并保存/忽略，不生效（`tags` 仅存字段） |
| `projects.*.deploy`、顶层 `deploy` | 接受，不校验、不生效（`deploy`/`rollback` 未实现） |
| `profiles`、`defaults.env`、`defaults.concurrency` | 接受，不生效 |
| `defaults.toolchain` | 仅进入 `manifestHash`，不做约束校验 |
| `nginx`、`runtime.role|entryPrefix|entryPath|entryProject|webDir` | 已生效（`nginx` 生成） |
| `env.required|defaults` | 已生效；`env.secrets` 仅校验 `secret://` 格式，不解析 |

---

## 3. Repo

```ts
export interface RepoConfig {
  /** 仓库路径，相对工作区根；必填（单仓固定 '.'） */
  path: string
  /** 远端地址；已存字段，当前无 clone/fetch 行为 */
  url?: string
  /** 期望分支或 tag；已存字段，当前无 checkout/漂移检查 */
  ref?: string
  /** 是否受管；默认 false。当前仅影响“目录不存在是否报错” */
  managed?: boolean
}
```

- `repos` 省略时为 `{ self: { path: '.' } }`；`repo id` 必须 kebab-case（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）。
- `path` 必填；非受管仓库目录必须存在且是目录（否则 `REPO_MISSING`）；`managed: true` 仅跳过目录存在性检查（`PROJECT_ROOT` 仍会检查工程目录），**当前没有 `repo sync`/clone/fetch**。
- 两个 repo 解析到同一目录报 `REPO_DUPLICATE`；`repos` 必须至少一个（`REPOS_EMPTY`）。
- `repoId` 参与全限定工程 id、状态文件 key 与 `manifest.repos`，一旦使用不建议改名。

---

## 4. Project

```ts
export interface ProjectConfig {
  /** 所属仓库 id；单仓省略时取唯一 repo；多仓必须显式 */
  repo?: string
  /** 工程目录，相对仓库根；必填（旧字段 dir） */
  root?: string
  /** 适配器：vite-app | maven-module | node-lib | script（旧字段 type） */
  kind?: string
  /** 构建期依赖（全限定或短名） */
  dependsOn?: string[]
  /** 运行期依赖：dev 分层 / start 闭包 / 健康门禁 */
  runtimeDependsOn?: string[]
  /** 选择器标签；仅存字段 */
  tags?: string[]
  /** 源码输入 glob；未声明时由适配器给默认值；script 必须显式 */
  inputs?: string[]
  /** 参与安装戳的锁文件；未声明时由适配器给默认值 */
  lockfiles?: string[]
  /** 产物声明；字符串等价 { path }；script 必须显式 */
  outputs?: Array<string | OutputDecl>
  /** 任务覆盖 */
  tasks?: Partial<Record<TaskName, TaskOverride>>
  /** 工具链约束；仅存字段 */
  toolchain?: Record<string, string>
  env?: EnvConfig
  runtime?: RuntimeConfig
  release?: ReleaseConfig | boolean
  /** 部署目标；仅存字段（deploy 未实现） */
  deploy?: { target: string; adapter?: string; options?: Record<string, unknown> }
  /** 策略；仅存字段 */
  policy?: Record<string, unknown>

  // —— 旧字段（仍可读取并输出弃用告警，见 §10）——
  dir?: string
  type?: string
  version?: string
  build?: TaskOverride
}
```

### 4.1 标识与寻址

- `projectId` 必须匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`；键可以写成短键 `projectId` 或全限定键 `repoId/projectId`（按第一个 `/` 切分）。
- 键为 `repoId/projectId` 时：键中的 repo 必须已声明（否则 `PROJECT_REPO`）；若同时写 `project.repo` 必须与键一致（否则 `PROJECT_REPO`）。
- 内部/状态/manifest 一律使用全限定 `repoId/projectId`。
- 短键重复约束：同一短 id 出现在多个仓时，**只要其中任一工程使用短键**就报 `PROJECT_AMBIGUOUS`；相关工程全部改用全限定键才允许同名（多仓同名短 id 仍不能同时发布，`release` 会报 `ARCHIVE_KEY_DUPLICATE`）。
- CLI 传短名时按 `selectProjects` 解析：先按全限定 id 精确匹配，否则按短 id 匹配；唯一则选中，多个报 `PROJECT_AMBIGUOUS`（退出 2），没有报 `PROJECT_NOT_FOUND`（退出 2）。`status --project` 是例外：仅按 `qualifiedId` 或短 id 过滤，不校验歧义/未知（见 lifecycle 文档）。
- `dependsOn` / `runtimeDependsOn` 的引用解析顺序：全限定精确匹配 → 同仓短名 `repoId/ref` → 全局唯一短名；找不到 `PROJECT_DEP_MISSING`，短名歧义 `PROJECT_AMBIGUOUS`。非数组值按空数组处理（不报错）。

### 4.2 依赖声明

- `dependsOn`：构建依赖，决定 `plan`/`build`/`release` 的拓扑分层与依赖失败跳过；**不自动推断**任何生态内依赖（旧草案的 pnpm workspace / Maven reactor 推断未实现），跨仓/同仓都需显式声明。
- `runtimeDependsOn`：只影响 `dev` 的启动分层与健康门禁、`dev`/`start` 的闭包拉起；不参与构建顺序与发布跳过。
- 两者都不声明时视为无依赖。
- 构建图成环在 `plan`/`build`/`release` 运行期由 `buildLayers` 报 `GRAPH_CYCLE`（退出 2）；运行图成环在 `dev` 由 `runtimeLayers` 检查：环上节点**全部**声明 `runtime.cyclePolicy` 时作为最后一个并行层放行，否则报 `RUNTIME_CYCLE`（退出 2）。`start` 只做 `runtimeDependsOn` 闭包，不检查环。

### 4.3 输入、锁文件与输出

**输入**：`project.inputs` 优先，未声明时取适配器默认值；`script` 无默认，必须在配置中显式声明 `inputs`（否则 `PROJECT_INPUTS`）。当前 `inputs` 仅用于 `plan` 统计 `INPUTS`（匹配文件数，排除 `node_modules`/`.git`），不参与缓存（缓存未实现）。

| kind | 默认 `inputs` | 默认 `lockfiles` | 默认 `outputs` |
| --- | --- | --- | --- |
| `vite-app` | `src/**`、`index.html`、`vite.config.*`、`package.json`、`tsconfig*.json`、`.env*`、`public/**` | `pnpm-lock.yaml`、`package-lock.json`、`yarn.lock`、`package.json` | `[{ path: 'dist', type: 'dir' }]` |
| `node-lib` | `src/**`、`tsconfig*.json`、`package.json`、`build.config.*` | 同 `vite-app` | 同 `vite-app` |
| `maven-module` | `src/**`、`pom.xml` | `pom.xml` | `[{ path: 'target/*.jar', type: 'glob', exclude: ['*-sources.jar', '*-original.jar'] }]` |
| `script` | **无默认，必须显式声明** | `[]` | **无默认，必须显式声明** |

**输出声明**：

```ts
export interface OutputDecl {
  /** 输出标识，工程内唯一；省略时取 path 的 basename（{mode} 按 dev 替换后计算） */
  id?: string
  /** 相对工程目录的路径；支持 glob 与 {mode} 占位符 */
  path: string
  /** 声明类型；默认 'dir'。归档时按 path 是否含 glob 字符决定展开方式 */
  type?: 'dir' | 'file' | 'glob'
  /** 排除 glob（另：node_modules / .git 始终隐式排除） */
  exclude?: string[]
}
```

- 省略 `outputs` 时用适配器默认值；`outputs` 为空或非数组报 `PROJECT_OUTPUTS`；字符串简写等价 `{ path }`。
- 加载期校验：`path` 非空且不是绝对路径；`id` 工程内唯一（重名 `PROJECT_OUTPUT_ID`）；`exclude` 若给出必须是数组。**加载期不检查 `..` 越界**；归档时 `resolveOutputFiles` 才用 `assertInside` 校验解析后路径必须位于工程目录内（越界按产物错误处理）。
- `{mode}` 在归档（`project` 策略）时替换为当前模式名；`snapshot` 策略的 `release.artifacts[].from` 另有自己的 `{mode}` 规则（见 §6.3）。
- 输出重叠检查（加载期）：对 `dev`、`prod` 以及 `release.modeDirs` 中声明的每个模式，把各工程 outputs 的 `{mode}` 替换后解析为绝对路径并截断 glob 后缀比较；同一工程同一 `raw` 声明跳过，其余相同或前缀包含关系报 `PROJECT_OUTPUT_OVERLAP`（未在 `modeDirs` 登记的自定义模式不参与预检）。
- `project` 策略归档时（`stageOutputs`）：无 glob 字符的 `path` 按实际文件/目录处理（目录递归收集文件）；含 `*`/`?`/`[]`/`{}` 时用 `fs.globSync` 匹配并按 glob 基准目录计算相对路径；`exclude` 用 glob 匹配相对路径（不含 `/` 的模式只匹配 basename）。缺失、为空、冲突或越界都会使该工程归档失败（`OUTPUT_MISSING`，见 lifecycle 文档）。

---

## 5. 任务与适配器

### 5.1 任务类型与校验

```ts
export type TaskName =
  | 'install' | 'build' | 'test' | 'lint'
  | 'package' | 'archive' | 'start' | 'stop' | 'healthcheck' | 'dev'

export type CommandSpec =
  | string
  | {
      /** 兜底命令；无默认 */
      default?: string
      /** 按模式键，如 dev / prod / staging / canary */
      [mode: string]: string | undefined
    }

export interface TaskOverrideObject {
  /** 必填；字符串或按模式取值的对象 */
  command: CommandSpec
  /** 相对工程根解析的目录（也可写绝对路径）；默认工程根 */
  cwd?: string
  /** 任务级 EnvMap（值：string | number | boolean | null；null 删除） */
  env?: EnvMap
  /** 实际毫秒超时（正数）；默认 0 不超时；经 runTask 生效 */
  timeoutMs?: number
  /** 以下 5 个字段仅解析保留，不校验、不生效 */
  inputs?: string[]
  outputs?: Array<string | OutputDecl>
  cache?: 'auto' | 'always' | 'never'
  retry?: number
  concurrencyGroup?: string
}

export type TaskOverride = CommandSpec | TaskOverrideObject
```

三种形态：

1. **字符串**：所有模式共用的命令；
2. **不含 `command` 的对象**：按模式命令表 `{ default?: '...', staging: '...' }`，每个值必须是非空字符串；
3. **含 `command` 的对象**（`TaskOverrideObject`）：`command` 为字符串或按模式对象（对象不能为空、每个值必须是非空字符串）。

校验（`PROJECT_TASKS`，加载期，退出 2）：

- `tasks` 不是对象；任务名不在上述 10 个内；任务值既不是字符串也不是对象；
- 对象含 `command` 时：`command` 为空字符串 / 空对象 / 按模式值非字符串 / 类型非法；`cwd` 非非空字符串；`timeoutMs` 非有限正数；`env` 非对象或其值不是 `string | number | boolean | null`；
- 不含 `command` 的对象：任一模式值为非字符串或空字符串。
- `TaskOverrideObject` 的 `inputs/outputs/cache/retry/concurrencyGroup` **不校验、不生效**（仅保留）；`tasks` 里的未知任务名直接报错。
- 旧字段 `build` 与 `tasks.build` 同时出现报 `PROJECT_TASKS`；仅写 `build` 时映射为 `tasks.build` 并输出弃用告警。

实际被生命周期执行的任务：`install`（install）、`build`（build/release/start 启动前构建）、`dev`/`start`（dev/start 常驻）、`stop`（`tasks.stop`）。`test`/`lint`/`package`/`archive`/`healthcheck` 可写入 `tasks` 并在 `plan --tasks` 中展示，但当前没有内置生命周期会执行它们。

### 5.2 默认命令（`adapters.ts`）

包管理器检测看**工程目录**下锁文件，顺序固定：`pnpm-lock.yaml` → pnpm；`yarn.lock` → yarn；`package-lock.json` → npm；都没有则按 npm 回退（不检测 `package.json` 的 `packageManager` 字段，也不向上级目录查找）。

| kind | install | build | dev | start | stop |
| --- | --- | --- | --- | --- | --- |
| `vite-app` | pnpm: `pnpm install`；yarn: `yarn install`；npm: `npm ci`；无锁文件: `npm install` | pnpm: `pnpm run build`；yarn: `yarn build`；npm: `npm run build`；无锁文件: `npm run build` | pnpm: `pnpm run dev`；yarn: `yarn dev`；npm: `npm run dev`；无锁文件: `npm run dev` | 无 | 无 |
| `node-lib` | 同 `vite-app` | 同 `vite-app` | 无 | 无 | 无 |
| `maven-module` | 无（`install` 记 `skipped`） | `mvn -B -DskipTests package` | `mvn -B -DskipTests spring-boot:run` | 同 dev 默认 | 无 |
| `script` | 无 | 无 | 无 | 无 | 无 |

> `maven-module` 的 `dev`/`start` 默认面向**单模块** Spring Boot 工程；多模块聚合（如 blog-platform 的 `blog-server`，可执行模块是 `blog-web`）需用 `tasks.start` 覆盖为 `java -jar …` 或自定义命令。`install` 仍无默认，依赖由 build 触发下载。

### 5.3 命令解析顺序（`resolveCommand`）

`resolveCommand(project, task, mode)` 的实际逻辑：

```text
1) 若 project.tasks[task] 存在：
     取命令：字符串 → 原字符串（trim 后非空）
             含 command 的对象 → command（字符串或 { [mode] ?? default }）
             纯模式对象 → spec[mode] ?? spec.default
     解析出非空命令 → 返回它
2) 否则（或 tasks[task] 在该模式下解析不出命令）→ 回退 kind 的 defaultCommand(kind, task, 工程目录)
3) 仍没有 → null（不可用）
```

要点：

- 命令模式解析只有 `command[mode] ?? command.default` 一层；没有 `prod`/`dev` 兜底键，也不回退到 `tasks.build` 等其他任务。
- **覆盖对象在该模式下无命令时回退适配器默认值**，而不是直接判为不可用。例如 `vite-app` 只写 `tasks.build = { prod: 'pnpm run build:prod' }`，在 `--mode=staging` 下会回退为 `pnpm run build`；只有适配器也无默认（典型是 `script` / `node-lib` 的某些任务）时才是 null。
- **`dev` / `start` 的 `tasks.dev` 与 `tasks.start` 回退是「命令层」的，不在 `resolveCommand` 内**：

| 场景 | 实际解析 |
| --- | --- |
| `orkit dev` 常驻命令 | `resolveCommand(dev)` ?? `resolveCommand(start)`：先 `tasks.dev` → kind 默认 `dev`；仅当两者都没有时才取 `tasks.start` → kind 默认 `start` |
| `orkit start` 常驻命令 | `resolveCommand(start)` ?? `resolveCommand(dev)`：先 `tasks.start` → kind 默认 `start`；仅当两者都没有时才取 `tasks.dev` → kind 默认 `dev` |
| `orkit stop` 的 `tasks.stop` | 仅当工程显式声明了 `tasks.stop` 且未 `--force` 才执行 `resolveCommand(stop)`（无适配器默认）；解析为空则直接走信号 |
| `micro plan` 的 COMMAND 列 | `resolveCommand(dev)` ?? `resolveCommand(start)` ?? `(无)` |

因此实测口径：`maven-module` 只配 `tasks.start` 时，`dev` 仍走默认 `mvn -B -DskipTests spring-boot:run`（默认 `dev` 先命中）；只配 `tasks.dev` 时，`start` 仍走默认 `mvn -B -DskipTests spring-boot:run`（默认 `start` 先命中）。`vite-app` 无默认 `start`，只配 `tasks.dev` 时 `start` 回退到 `tasks.dev`；只配 `tasks.start` 时 `dev` 仍走 `tasks.dev`/默认 `dev`。`script` 无任何默认命令，`dev` 取 `tasks.dev` 或回退 `tasks.start`，`start` 取 `tasks.start` 或回退 `tasks.dev`。

### 5.4 `TaskOverrideObject` 的生效范围与优先级

- **已生效字段**：`command`（所有使用 `resolveCommand` 的路径）、`cwd`、`env`、`timeoutMs`（经 `runTask` → `resolveTaskExecution`）。
- **生效路径**：`runTask` 执行路径——`install`、`build`、`release` 的构建（`project` 与 `snapshot` 两种策略）、`start` 的启动前构建、`stop` 的 `tasks.stop`。超时由子进程执行器处理：SIGTERM → 5s 后 SIGKILL。
- **不生效路径**：`dev` / `start` 的**常驻进程**直接以 `project.absRoot` 为 cwd、由启动流程调用 `buildTaskEnv` 注入环境变量，不读取任务级 `cwd`/`env`/`timeoutMs`（`command` 仍正常解析）。
- **优先级**：调用方显式 `options` > 任务覆盖 > 工程默认。当前唯一显式调用方覆盖是 `snapshot` 发布构建把 `cwd` 固定为仓库根（`project.repoPath`）；`options.timeoutMs` 目前无调用方传入。`cwd` 相对工程根解析（`path.resolve(project.absRoot, override.cwd)`），也可为绝对路径。
- **env 合并**：`process.env` → 工程 `env.defaults`（`null` 删除）→ 任务 `env`（`null` 删除，其余转字符串）→ 调用方注入 `env`（最高；如 dev/start 的 `PORT`/`ORKIT_SERVICES`/`ORKIT_BASE_PATH`）。`env.required` 在工程 `defaults` 合并后、任务 `env` 应用**之前**检查，因此任务级 `env` 不能满足 `required`。
- 注入变量：`ORKIT_MODE`（当前任务 mode；`dev`/`start` 常驻及 `tasks.stop` 固定 `dev`）、`ORKIT_PROFILE`（`--profile`，CLI 默认 `dev`；`runTask` 在未传 profile 时取 mode，但现有命令都传 `context.profile`，故正常 CLI 下默认 `ORKIT_PROFILE=dev`）、`ORKIT_PROJECT`（全限定 id）。
- `ORKIT_MODE`/`ORKIT_PROFILE`/`ORKIT_PROJECT` 在工程 `env.defaults` 之后设置，任务 `env` 与调用方 env 可覆盖它们（调用方最高）。任务 `env` 的 `null` 也可删除 `process.env` 中的变量。

---

## 6. 环境、运行、发布与部署

### 6.1 环境

```ts
export type EnvValue = string | number | boolean | null
export type EnvMap = Record<string, EnvValue>

export interface EnvConfig {
  /** 必填变量名；默认 []；缺失在任务启动前抛 ENV_MISSING（退出 1） */
  required?: string[]
  /** 默认值；默认 {}；null 表示删除继承的变量 */
  defaults?: EnvMap
  /** 只校验值为 secret://provider/key 形式；不解析（未生效） */
  secrets?: Record<string, string>
}

export interface ProfileConfig {
  /** 仅接受的字段，当前不生效 */
  extends?: string
  env?: EnvMap
}
```

- **当前实现只做**：`process.env` → 工程 `env.defaults` → 任务 `env` → 调用方注入 env 的合并，以及对工程 `env.required` 的检查（在 `defaults` 与 `process.env` 合并后、任务 `env` 与 `ORKIT_*` 注入之前；空字符串视为缺失，抛 `ExecutionError ENV_MISSING`，退出 1）。
- **未实现**：`defaults.env`、`profiles` 分层/继承、仓库级 env、`.orkit/local.env`、`--set`、`${VAR}` 插值、`env.secrets` 解析。旧草案的 `defaults → profiles.base → repo → project → profiles.<name> → local.env → 进程环境 → --set` 合并链不生效。
- `env` 非对象报 `PROJECT_ENV`；`secrets` 值不是以 `secret://` 开头的字符串报 `PROJECT_ENV`；`required` 非数组、`defaults` 非对象会被静默忽略；`env` 内未知字段不校验。
- `ORKIT_MODE` / `ORKIT_PROFILE` / `ORKIT_PROJECT` 由任务/启动流程注入，见 §5.4。

### 6.2 运行（dev / start / nginx 用）

```ts
export interface RuntimeConfig {
  port?:
    | { fixed: number }        // 固定端口；被占即 PORT_CONFLICT，不重试、不顺延
    | { preferred: number }    // 首选；被占时从首选向上扫描 ≤ +100 顺延
    | { range: [number, number] } // 闭区间内取第一个空闲；耗尽 PORT_EXHAUSTED
  health?:
    | { http: string; expectStatus?: number } // 相对路径按分配端口拼 http://127.0.0.1:<port>；默认接受 2xx/3xx
    | { tcp: number }
    | { exec: string }         // shell 执行，退出码 0 为健康；cwd 工程根，单次 5s 超时
  /** 默认 intervalMs=500、timeoutMs=30000；retries 仅接受、未生效 */
  healthPolicy?: { intervalMs?: number; timeoutMs?: number; retries?: number }
  /** 展示地址前缀 / ORKIT_BASE_PATH；不改变实际路由 */
  basePath?: string
  /** 运行图成环时该节点的策略；默认不允许成环 */
  cyclePolicy?: 'allow' | 'break'
  /** 微前端角色；未声明为普通服务 */
  role?: 'master' | 'micro'
  /** 微应用必填：同源 entry 前缀，/ 开头、不以 / 结尾、全局唯一 */
  entryPrefix?: string
  /** 微应用必填：浏览器入口路由（qiankun activeRule），/ 开头 */
  entryPath?: string
  /** 入口工程 id；缺省取唯一 role=master 的工程 */
  entryProject?: string
  /** 服务器 webRoot 下的静态目录名（nginx 生成用）；安全相对路径、不含 .. */
  webDir?: string
}
```

校验与语义：

- `runtime` 非对象报 `PROJECT_RUNTIME`；`runtime` 未知字段 `UNKNOWN_FIELD`；`port` 必须且只能是 `fixed`/`preferred`/`range` 之一，值为 1–65535 整数（`range` 还须 `start <= end`），否则 `PROJECT_PORT`；`health` 必须是 `http`/`tcp`/`exec` 之一（`tcp` 端口合法），否则 `PROJECT_HEALTH`；`healthPolicy` 非对象报 `PROJECT_HEALTH`。`healthPolicy.retries` 与 `port`/`health` 上的未知字段不校验。
- `role` 非 `master|micro` 报 `PROJECT_ROLE`；`role=micro` 缺 `entryPrefix` 或 `entryPath` 报 `PROJECT_ENTRY`；`entryPrefix` 须匹配 `/^\/.+/` 且不以 `/` 结尾，`entryPath` 须以 `/` 开头，否则 `PROJECT_ENTRY`；`entryProject` 解析不到或解析到的工程不是 `role=master` 报 `MICRO_ENTRY_PROJECT`；多个 `role=master` 报 `MICRO_MASTER_MULTIPLE`；`entryPrefix` 重复报 `MICRO_ENTRY_PREFIX_DUPLICATE`；`webDir` 非字符串会被忽略，字符串非法（空、绝对路径、含 `..` 路径段）报 `PROJECT_WEB_DIR`。
- **端口**：`dev`/`start` 在 spawn 前一次性为本次会话的全部 runtime 工程分配端口（`fixed` 先校验保留；`preferred` 两阶段——首选空闲即保留，其余从首选向上 ≤ +100 顺延，不挤走他人首选；`range` 取区间内第一个空闲）；`preferred` 扫描耗尽也报 `PORT_EXHAUSTED`。探测为多栈绑定（默认/`127.0.0.1`/`::1`）。`dev`/`start` 常驻进程注入 `PORT`、`ORKIT_PORT`（未声明端口不注入）、`ORKIT_SERVICES`（仅包含**分配到端口**的工程；全限定 id → `{ port, role, entryPrefix?, entryPath?, entryUrl? }`）、配置了 `basePath` 时的 `ORKIT_BASE_PATH`，以及 `ORKIT_MODE`/`ORKIT_PROFILE`/`ORKIT_PROJECT`。
- **健康**：`dev`/`start` 共用 `waitForProjectHealth`。未声明 `health`（或 `dev --no-health`）只等待端口可连（无端口直接通过）；`http` 相对路径用分配端口拼 URL（未分配端口时必须写绝对 URL，否则运行期 `HEALTH_INVALID`）；轮询至 `healthPolicy.timeoutMs`（默认 30000），超时 `HEALTH_TIMEOUT`，进程提前退出 `DEV_EXITED`。
- **未声明 `runtime` 的工程不参与 `dev`/`start` 编排**；`runtime` 同时供 `nginx` 生成使用（`role`/`entryPrefix`/`webDir`），见 §6.5。
- `cyclePolicy` 仅在 `dev` 的 `runtimeLayers` 中用于放行成环节点（环上所有节点都声明才放行）；不改变启动顺序策略。

### 6.3 发布

**工程级配置**：

```ts
export interface ReleaseArtifactRule {
  /** snapshot：相对仓库根；字符串可含 {mode}，或 { prod, dev?, [mode]? }（缺失 mode 回退 prod） */
  from: string | { prod: string; dev?: string; [mode: string]: string | undefined }
  /** snapshot：归档目标，相对 outDir；必填非空 */
  to: string
  /** snapshot：通配命中多文件时按文件名子串排除（如 'sources'、'-original'） */
  exclude?: string[]
}

export interface ReleaseConfig {
  /** 默认 true；false 时 build/dev 仍可用，但不进发布集 */
  enabled?: boolean
  /** 显式版本（必须 semver）；project 策略版本源，优先于 versions.json/package.json */
  version?: string
  /** 归档布局覆盖；默认继承顶层 release.layout（再默认 versioned）；仅 project 策略生效 */
  layout?: 'flat' | 'versioned'
  /** snapshot 策略必填：归档映射（至少一条）；project 策略不使用 */
  artifacts?: ReleaseArtifactRule[]
  /** snapshot 策略：工作区根 package.json.releases 的模块键；默认工程 id */
  module?: string
}
```

加载期校验：`release` 必须是对象或布尔值（布尔值等价 `{ enabled }` 并计为旧字段告警），否则 `PROJECT_RELEASE`；`release` 出现未知字段 `UNKNOWN_FIELD`；`enabled` 非布尔值被忽略；`release.version` 非字符串被忽略；`release.version` 非 semver，或旧字段 `version` 与（字符串的）`release.version` 同时出现报 `PROJECT_VERSION`；`module` 给出但非非空字符串报 `PROJECT_RELEASE`；`artifacts` 非数组报 `PROJECT_RELEASE`，条目须 `from` 为字符串或含非空 `prod` 字符串且所有值为字符串的对象、`to` 非空字符串、`exclude` 为字符串数组，否则 `PROJECT_RELEASE`；`to` 模板校验见 §6.3（未知占位符/非法花括号/绝对路径/`..` 越界报 `ARTIFACT_TEMPLATE`）；`release.layout` 非法值被静默忽略（不报错）。

**版本解析（`project` 策略）**：`release.version` > `versions.json` 的对应项（内部按全限定 id 归一）> 工程根 `package.json.version`（仅 `vite-app` / `node-lib` / `script` 且工程根存在 `package.json`、`version` 为 semver）> 缺失则 `release` 运行期报 `VERSION_MISSING`（退出 2）。

`versions.json`：

```json
{
  "schemaVersion": 1,
  "projects": {
    "admin": "0.1.0",
    "web": "0.1.0",
    "server": "0.1.0"
  }
}
```

- 加载期读取；文件不存在视为空。必须是对象且含 `projects` 对象，否则 `VERSIONS_FORMAT`；JSON 解析失败 `VERSIONS_JSON`；`schemaVersion` 存在且不为 1 报 `VERSIONS_FORMAT`；版本值必须是 semver（`VERSIONS_SEMVER`）。
- 键可以是短 `projectId` 或全限定 `repoId/projectId`，但**同一文件不能混用**（混用报 `VERSIONS_MIXED`）。短键要求该短 id 在工程表中唯一（多个报 `VERSIONS_AMBIGUOUS`）；键必须能找到工程（否则 `VERSIONS_PROJECT`）。多仓推荐全部使用全限定键（如 `"web/web": "0.1.0"`）；`examples/multi-repo/versions.json` 当前模板仍为 `web` 短键 + `api/*` 全限定键的混用形态，实际使用前应改为全限定。
- `--bump patch|minor|major`（`project` 策略；**snapshot 也支持**，见 §6.3 snapshot 段）：对每个选中且启用的工程，要求未固定 `release.version`（否则 `VERSION_PINNED`），当前版本取 `versions.json` 或 `package.json.version`（否则 `VERSION_MISSING`）；按 semver 递增（忽略预发布/构建后缀后对主/次/补丁位递增）。真实执行时在脏仓检查之后、构建之前写入：Node 包（`vite-app`/`node-lib`/`script` 且有 `package.json`）同步改工程 `package.json`；存在 `versions.json` 时按原键风格（含 `/` 即全限定，否则短键）同步更新；没有 `versions.json` 时不会新建它，只有 Node 包可 bump。`release.version` 固定、非 Node 且无版本源均失败。`--dry-run` 只展示 `bumps`，不写文件；真实 `--bump` 不回滚、不自动 git commit；被 `DIRTY_REPO` 拦下的工程跳过 bump。
- **交互式版本选择（`a1e29b8`，逐模块矩阵）**：真实 TTY 下 `release` 先选发布方式（逐模块选择（默认）/ 全部统一 patch|minor|major / 不升版本 / 仅打包 / 取消）；逐模块可对每个模块单独设 patch/minor/major/不升（只升被选模块并进入本次发布集），统一级别等价于 `--bump`。`--bump --dry-run` 或菜单选「不升/仅打包」只预览/不改版本。`--pack-only` 与 `--bump` 互斥。
- **`--pack-only`（`a1e29b8`，两策略）**：忽略所有版本字段（不读 `release.version`、`versions.json`、根 `releases`），只按 `outputs`（project）或 `release.artifacts`（snapshot）flat 输出到 `release/packages/<releaseId>/`（或 `--pack-dir`），不写版本/状态/current。`release.version` 固定与仅打包无关。

**模式（`project` 策略）**：

| 模式 | 归档根 | 语义 |
| --- | --- | --- |
| `dev` | `release.devOutDir`（默认 `release-dev`） | 允许重复覆盖同名版本；不检查 dirty；不写 `history/` 与 `release-state-<mode>.json` |
| `prod` | `release.outDir`（默认 `release`） | versioned 下拒绝覆盖已存在版本目录（`VERSION_EXISTS`）；脏仓需 `--allow-dirty`；写 `history/` 与 `release-state-prod.json` |
| 自定义（如 `staging`） | `release.modeDirs[mode]`，否则 `<outDir>-<mode>`（如 `release-staging`） | 默认按 prod 的严格语义与状态记录；各模式归档根/状态独立 |

- 模式名只允许 kebab-case（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）；`modeDirs` 必须是非空相对路径，键不能是 `dev`/`prod`、必须合法，否则 `RELEASE_MODES`；`modeDirs` 非对象报 `RELEASE_MODES`。
- 同一发布集不允许混合 `flat` 与 `versioned`（各工程 `release.layout ?? release.layout` 去重后 >1 报 `ConfigError`）。`flat` 下：`project` 策略的产物直接落 `<归档根>/<projectId>/`（无版本目录/`current`），每次归档都先删除并重建该工程目录（prod/custom 也如此，需谨慎）；`project` 策略非 dev 的 `VERSION_EXISTS` 检查只在 `versioned` 生效；`--overwrite` 被 CLI 解析但未生效。
- `plan`/`build`/`release` 的 dirty 仅针对参与发布的工程所属仓库；无 git 的目录 `commit=null, branch=null, dirty=false`。
- 完整命令行为、manifest、失败语义见 [lifecycle-commands.md](lifecycle-commands.md)；模式命名与示例见 [modes.md](modes.md)。

**`snapshot` 策略**：

- 工作区 `release.strategy: 'snapshot'` 或 CLI `--strategy=snapshot` 时启用；版本源为工作区根 `package.json` 的 `releases`（模块键 → semver）：工程的模块键取 `release.module`，缺省取工程 id。`release.module` 重复、启用工程缺 `release.artifacts` 分别报 `SNAPSHOT_MODULE_DUPLICATE`、`SNAPSHOT_ARTIFACTS_MISSING`：配置里 `release.strategy: 'snapshot'` 时在加载期报出（即使 CLI 临时 `--strategy=project` 也会先被加载期校验拦住）；仅用 `--strategy=snapshot` 覆盖且配置为 project 时在发布命令开始时报出。运行期缺根 `package.json`、缺 `releases`、模块版本缺失或非 semver 报 `VERSION_MISSING`，根 `package.json` 解析失败或非对象报 `VERSION_SOURCE`（退出 2）。
- 归档根固定为 `release.outDir`（所有模式共用，忽略 `devOutDir` 与 `modeDirs`）；布局只取工作区 `release.layout`（忽略工程级 `release.layout`）。每次真实发布先清空并重建 `outDir`（**保留 `release.packOutDir`，默认 `<outDir>/packages/`**，供 `--pack-only` 共用发布根），`outDir` 中存在可清空内容（仅打包目录除外）时需 `--yes/-y`（详见 lifecycle 文档与 modes 文档）。
- `release.artifacts[]`：`from` 相对**仓库根**（`project.repoPath`）解析；字符串替换 `{mode}`，对象取 `from[mode] ?? from.prod`；`to` 相对 `outDir`，支持模板占位符 `{project}` `{repo}` `{module}` `{mode}` `{strategy}` `{releaseId}` `{version}`（`versioned` 布局自动追加 `<version>/`，此时 `to` 用 `{version}` 加载期报 `ARTIFACT_TEMPLATE`；`flat` 正式发布可用；`--pack-only` 不解析版本，使用 `{version}` 在仅打包时报 `ARTIFACT_TEMPLATE`；未知占位符/非法花括号/绝对路径/`..` 越界也报 `ARTIFACT_TEMPLATE`）；不含 `*` 时路径必须存在（文件或目录）；含 `*` 时只支持基名通配（`dirname` 下按正则匹配文件名、按 `exclude` 子串过滤、字典序取最大者）；目录源整体递归拷贝，`exclude` 只作用于通配文件名筛选；`OUTPUT_MISSING` 用于缺产物/通配无命中，其余拷贝错误 `ARCHIVE_FAILED`。
- 产物布局：`versioned` 下目录型 `to`（无扩展名或以 `/` 结尾）→ `<outDir>/<to>/<versionDir>/...` + `<to>/current -> <versionDir>`；文件型 `to`（含扩展名）→ `<outDir>/<to目录>/<versionDir>/<to 的 basename>` + `<to目录>/current -> <versionDir>`；`versionDir` 在 `dev` 模式恒为 `dev`，其余模式为根 `releases[module]`。`flat` 下无版本目录/`current`，目录源落 `<to>`、文件源+目录型 `to` 落 `<to>/<basename>`、文件源+文件型 `to` 落精确 `<to>`。`to` 中的模板在布局规则之前渲染（`to` 末段含 `.` 会被视为文件型，要落目录请加尾随 `/`）。
- 元数据：除 `manifest.json` 外写 `release-info.json`（`schemaVersion: 1`、`releasedAt`、`mode`、`versioned`、`modules`：本次发布集各模块键 → 根 `releases` 版本）；`dev` 也写这两个文件，但不写 `history/` 与 `release-state-*`；非 dev 写 `history/<releaseId>.json` 并合并更新 `release-state-<mode>.json`。`snapshot` 不生成 `SHA256SUMS`（`project` 策略每个版本目录生成）。字段级说明见 lifecycle 文档「manifest v1」。
- **`--bump patch|minor|major`（snapshot，`a1e29b8`）**：对参与工程（全部启用，或 `--project` 选中）把根 `package.json.releases[module]` 做 semver 数值段递增（`bumpVersion`，不保留 prerelease 后缀），非 dry-run 改写根 `package.json`（保持其它字段；**不自动 commit**）并**全量发布参与工程**（bump 时不再走版本 diff）；`--dry-run` 仅预览（`bumps`、targets 的 `previousVersion/version/bumped`）；脏仓被 `DIRTY_REPO` 拦截的工程不写 bump；`--mode=dev` 允许 bump（改根 releases、产物目录 `dev`、不写 state/history）；非法值 `UsageError`；`--pack-only` 与 `--bump` 互斥；**snapshot 不读 `release.version`/`versions.json`/工程 `package.json.version`**。`--force`、`--yes` 仅 snapshot 生效；`--project` 显式发布集；`dev` 与 `--force` 不过滤版本；`project` 策略不使用 `release.module`/`release.artifacts`（但仍会做加载期格式校验）。
- **TTY 交互（`a1e29b8`，逐模块矩阵）**：真实 TTY 且非 `--json`/`CI`/`--no-prompt`、未显式 `--bump`/`--pack-only` 时，`release` 先显示各模块当前版本与升级预览，再弹**顶层菜单**（`1) 逐模块选择…` 默认高亮 / `2–4) 全部模块统一 patch|minor|major` / `5) 不升版本` / `6) 仅打包` / `7) 取消发布`）；选 1 进入**逐模块矩阵**：`↑`/`↓` 选模块，`1`/`2`/`3` 设 patch/minor/major、`0` 不升、`Enter` 确认、`q` 取消，**不同模块可独立设级别**；只有设了级别的模块被升版并进入本次发布集（snapshot 发布集 = 升版 ∪ 版本 diff；project participants 收窄为被选升级工程）。取消 → 退出 130 `RELEASE_CANCELLED`；snapshot 非空 `outDir` 且无 `--yes` 时 TTY 下 `[y/N]` 确认清空。非交互仍需 `--yes`；`--yes` 不跳过菜单。
- **仅打包 `--pack-only`（`a1e29b8`）**：不读/校验/要求版本，不写版本文件/state/history/release-info、不改 `current`、不检查脏仓；flat 输出到 `<release.packOutDir>/<releaseId>/`（`packOutDir` 默认 `<outDir>/packages`，即 `release/packages`；`--pack-dir` 可覆盖）：project → `<packDir>/<project.id>/…`，snapshot → `<packDir>/<to>`（`to` 模板同样渲染，但不支持 `{version}`）；写 `packOnly:true` manifest（无 versions/layout/current）；不写 `release/manifest.json`；正式发布清空 `outDir` 时保留 `packOutDir`。
- **产物钩子（`release.hooks`）**：`afterPack`（仅打包）/ `afterRelease`（正式发布，两策略），在产物落盘后、manifest 写入前调用（`--dry-run` 不调用、无成功产物不调用）；返回后重扫成功工程的产物根（snapshot 每条 artifact 落点；project `<project>/<version>` 或 flat `<project>/`），更新 manifest 的 `path/size/sha256`（project 同时重写 `SHA256SUMS`）；钩子抛错记 `HOOK_FAILED` 失败项、退出 1，manifest 仍写出（`partial`/`failed`）。完整上下文与边界见 [user-guide.md](user-guide.md) §5.11「自定义产物」。

### 6.4 部署

- `deploy`（顶层目标表）与工程 `deploy` 仅为保留字段：可写、不校验、不生效；`orkit deploy` / `orkit rollback` 未实现（执行命令会报未知命令，退出 2）。
- 无 `deploy.target` 存在性校验、无适配器注册表、无 `docker-compose`/`systemd-jar`/`ssh-script` 执行器。旧草案的部署语义全部不生效。

### 6.5 `nginx`（配置生成参数）

```ts
export interface NginxWebSocketRoute {
  /** 浏览器侧路径前缀，如 /ws/；生成时规整为 /xxx/ */
  path: string
  /** 上游地址，如 http://127.0.0.1:8081；生成时去尾斜杠 */
  upstream: string
  /** 是否剥离 path 前缀再转发（proxy_pass 带尾斜杠），默认 true */
  stripPrefix?: boolean
  /** 长连接读/写超时秒数，默认 3600 */
  readTimeoutSeconds?: number
  /** 是否保留访问日志；默认 false（输出 access_log off;） */
  accessLog?: boolean
}

export interface NginxConfig {
  /** 服务器静态资源根目录，必填、绝对路径、不含 .. */
  webRoot: string
  /** 监听端口，默认 80；1–65535 整数 */
  listen?: number
  /** server_name，默认 _；非空 */
  serverName?: string
  /** 配置后生成 API 反向代理，如 http://127.0.0.1:8080；非空 */
  apiUpstream?: string
  /** 前端 API 前缀，默认 /api；转发时移除该前缀；非空 */
  apiPrefix?: string
  /** 保留原始路径直接转发的前缀，如 ['/assets', '/actuator']；仅配置 apiUpstream 时输出 */
  directProxyPrefixes?: string[]
  /** Nginx 请求体上限，默认 100m；仅配置 apiUpstream 时输出 */
  clientMaxBodySize?: string
  /** API/直连代理读写超时秒数，默认 600；正整数 */
  proxyReadTimeoutSeconds?: number
  /** WebSocket 反向代理路由；按配置顺序输出 */
  websocketRoutes?: NginxWebSocketRoute[]
}
```

- `nginx` 段可省；声明了则加载期校验：`nginx` 必须是非对象报 `NGINX_CONFIG`；未知字段报 `UNKNOWN_FIELD`（包括 `websocketRoutes[i]` 的未知字段）；其余非法值报 `NGINX_CONFIG`：`webRoot` 缺失/非绝对路径/含 `..`（按 `/` 分段判断）、`listen` 非 1–65535 整数、`serverName`/`apiUpstream`/`apiPrefix`/`clientMaxBodySize` 为空、`directProxyPrefixes` 非字符串数组或含空字符串、`proxyReadTimeoutSeconds` 非正整数、`websocketRoutes` 非数组或条目 `path`/`upstream` 缺失、`stripPrefix`/`accessLog` 非布尔、`readTimeoutSeconds` 非正整数。`listen: 0` 会进入非法判断并报 `NGINX_CONFIG`（不是被忽略）。
- 生成器只读配置：`webRoot` 取 `nginx.webRoot` 或 `--web-root`（都没有 → `ConfigError NGINX_CONFIG`，退出 2）；`layout` 取 `--layout` 或工作区 `release.layout`（与 `release.strategy`、`--mode` 无关）；`listen`/`serverName` 取 CLI 覆盖或 `nginx` 值或默认 `80`/`_`；需要唯一 `role=master` 工程（缺 → `ConfigError MICRO_MASTER_MISSING`）。`runtime.webDir` 决定 `<webRoot>/<webDir>` 目录：基座未配用工程 id 并输出 `# NOTE`，微应用未配输出 `# NOTE` 并跳过其 location；微应用按 `projects` 声明顺序渲染；`versioned` 拼 `current`，`flat` 不拼。API/直连/WebSocket/静态长缓存的生成细节见 [lifecycle-commands.md](lifecycle-commands.md) 的 `nginx` 一节。
- `orkit nginx` 只生成配置并写文件（默认 `deploy/nginx.conf`）或 `--stdout` 打印，不构建、不发布、不改 `.orkit` 状态、不同步/不 `nginx -t`/不 reload。

---

## 7. 校验规则与错误码

加载期把校验错误收集到 `details` 后统一抛出 `ConfigError`（`code: 'CONFIG_INVALID'`，退出码 2）；但 `projects` 为空（`PROJECTS_EMPTY`）、根导出非对象、配置文件多份/JSON 解析失败/找不到配置等会直接抛出（`PROJECTS_EMPTY` 时不再收集其他错误）。`--json` 形态为 `{ ok: false, command, error: { code: 'CONFIG_INVALID', message, details: [{ path, code, message }] } }`；人类模式逐条打印 `path: message (code)`。

**加载期错误码（`config.ts` / `version.ts`）**

| 错误码 | 触发规则 |
| --- | --- |
| `CONFIG_MULTIPLE` | 同一目录存在多份 `orkit.config.*` |
| `CONFIG_JSON` | `orkit.config.json` 解析失败 |
| `UNKNOWN_FIELD` | 顶层 / repo / project / project.release / runtime / nginx / websocketRoutes 条目出现未定义字段 |
| `SCHEMA_VERSION` | `schemaVersion` 存在且不为 1 |
| `REPOS_INVALID` / `REPOS_EMPTY` | `repos` 非对象 / 解析后没有仓库 |
| `REPO_ID` / `REPO_INVALID` / `REPO_PATH` / `REPO_MISSING` / `REPO_DUPLICATE` | repo id 非 kebab-case / 值非对象 / `path` 缺失或空 / 非受管目录不存在 / 两仓同目录 |
| `PROJECTS_INVALID` / `PROJECTS_EMPTY` / `PROJECT_INVALID` | `projects` 非对象 / 为空 / 某工程值非对象 |
| `PROJECT_ID` | 工程 id（短名）非 kebab-case |
| `PROJECT_REPO` | 多仓缺 `repo`、键中 repo 未声明、`repo` 未声明、键内 repo 与 `project.repo` 不一致 |
| `PROJECT_ROOT` | `root` 缺失/为空；`root` 与旧 `dir` 同时出现；越出所属仓库；目录不存在 |
| `PROJECT_KIND` | `kind` 缺失或不在 `vite-app|maven-module|node-lib|script`（旧 `type` 仅在映射后检查） |
| `PROJECT_INPUTS` | `script` 工程未显式声明 `inputs` |
| `PROJECT_OUTPUTS` | `outputs` 为空/非数组、条目缺 `path`、`path` 为绝对路径、`exclude` 非数组 |
| `PROJECT_OUTPUT_ID` | 同一工程内输出 `id` 重复 |
| `PROJECT_OUTPUT_OVERLAP` | 不同输出声明（跨工程或同工程不同声明）在 `dev`/`prod`/已声明 `modeDirs` 模式下解析路径相同或前缀重叠 |
| `PROJECT_TASKS` | `tasks` 非对象；未知任务名；任务值类型非法；`command`/`cwd`/`env`/`timeoutMs`/按模式命令表非法；旧 `build` 与 `tasks.build` 同时出现 |
| `PROJECT_VERSION` | `release.version` 或旧 `version` 非 semver；旧 `version` 与 `release.version` 同时出现 |
| `PROJECT_ENV` | `env` 非对象；`env.secrets` 值不是 `secret://` 开头字符串 |
| `PROJECT_RUNTIME` | `runtime` 非对象 |
| `PROJECT_PORT` | `port` 非对象、不是且仅是 `fixed|preferred|range` 之一、端口非 1–65535 整数、`range` 非法 |
| `PROJECT_HEALTH` | `health` 非对象或不是 `http|tcp|exec` 之一（`tcp` 端口非法）、`healthPolicy` 非对象 |
| `PROJECT_ROLE` / `PROJECT_ENTRY` | `role` 非 `master|micro` / `role=micro` 缺入口字段或 `entryPrefix`/`entryPath` 格式非法 |
| `PROJECT_WEB_DIR` | `runtime.webDir` 为空、绝对路径或含 `..` 段 |
| `PROJECT_RELEASE` | `release` 非对象/布尔；`module` 非法；`artifacts` 非数组、条目缺 `from`/`to`、`exclude` 非字符串数组 |
| `PROJECT_AMBIGUOUS` | 多仓短 id 重复且相关工程使用了短键；或 `dependsOn`/`runtimeDependsOn` 短名命中多个工程 |
| `PROJECT_DEP_MISSING` | 依赖目标不存在 |
| `MICRO_MASTER_MULTIPLE` | 多个 `role=master` |
| `MICRO_ENTRY_PROJECT` | 微应用无法解析入口工程，或 `entryProject` 指向的不是 master |
| `MICRO_ENTRY_PREFIX_DUPLICATE` | 两个微应用的 `entryPrefix` 重复 |
| `RELEASE_DEFAULTS` | 顶层 `release` 非对象；`packOutDir` 为空/非字符串或等于工作区根/`outDir`/`devOutDir` |
| `RELEASE_STRATEGY` | `release.strategy` 不是 `project|snapshot` |
| `RELEASE_MODES` | `modeDirs` 非对象；键为 `dev`/`prod`、非 kebab-case；目录为空/非字符串/绝对路径 |
| `RELEASE_HOOKS` | `release.hooks` 非对象、含未知键（仅 `afterPack` / `afterRelease`）或值不是函数 |
| `ARTIFACT_TEMPLATE` | `to` 模板未知占位符/非法花括号/绝对路径/`..` 越界；`versioned` 布局使用 `{version}`；`--pack-only` 使用 `{version}` |
| `NGINX_CONFIG` | `nginx` 非对象或 §6.5 所列非法值（未知字段单独报 `UNKNOWN_FIELD`） |
| `SNAPSHOT_MODULE_DUPLICATE` / `SNAPSHOT_ARTIFACTS_MISSING` | 仅配置 `release.strategy: 'snapshot'` 时加载期校验：启用工程的模块键重复 / 缺 `release.artifacts` |
| `VERSIONS_JSON` / `VERSIONS_FORMAT` / `VERSIONS_MIXED` / `VERSIONS_SEMVER` / `VERSIONS_AMBIGUOUS` / `VERSIONS_PROJECT` | `versions.json` 解析失败 / 缺 `projects` 对象或 `schemaVersion` 非 1 / 短键与全限定键混用 / 版本非 semver / 短键命中多个工程 / 工程不存在 |

> 未生效的旧校验（旧草案提到但当前源码没有）：`deploy.target`/适配器存在性、端口 `preferred` 与其他 `fixed` 冲突的加载期警告、`env.required` 来源检查与 `${VAR}` 插值、`retry > 0` 幂等限制、`range` 之外的模式目录相对路径检查（`outDir`/`devOutDir` 当前不作相对路径校验）、`kind` 适配器注册表（当前固定 4 种）。

**运行期错误码（摘要，详见 lifecycle 文档）**：`GRAPH_CYCLE`、`RUNTIME_CYCLE`、`PROJECT_NOT_FOUND`、`PROJECT_AMBIGUOUS`、`RUNTIME_MISSING`、`TASK_MISSING`、`ENV_MISSING`、`PORT_CONFLICT`、`PORT_EXHAUSTED`、`HEALTH_TIMEOUT`、`DEV_EXITED`、`HEALTH_INVALID`、`LOCKED`、`VERSION_MISSING`（`release` 运行期，snapshot 的根版本缺失也在运行期）、`VERSION_SOURCE`、`VERSION_PINNED`、`VERSION_INVALID`、`DIRTY_REPO`、`VERSION_EXISTS`、`BUILD_FAILED`、`OUTPUT_MISSING`、`ARCHIVE_FAILED`、`DEPENDENCY_FAILED`、`RELEASE_DISABLED`、`ARCHIVE_KEY_DUPLICATE`、`MICRO_APPS_MISSING`、`MICRO_MASTER_MISSING`、`NGINX_CONFIG`（命令期 `webRoot`）、`START_FAILED`、`STOP_FAILED`、`INSTALL_FAILED`、`DOCTOR_ISSUES`、`USAGE`、`INTERNAL`。加载期 `VERSION_MISSING` 不会出现（`versions.json` 的版本缺失由 `release`/`--bump` 运行期报出；`doctor` 对缺失版本只告警）。

---

## 8. 示例

### 8.1 单仓 · `project` 策略（对应 `examples/single-repo/`）

`examples/single-repo` 是模板（目录 `blog-admin` / `blog-web` / `blog-server` 需在真实仓库中存在）；其配置如下（`examples/single-repo/orkit.config.ts`）：

```ts
// orkit.config.ts
import { defineWorkspace } from 'orkit'

export default defineWorkspace({
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: {
    outDir: 'release',
    devOutDir: 'release-dev',
    modeDirs: { staging: 'release-staging' },
  },
  projects: {
    admin: {
      repo: 'self',
      root: 'blog-admin',
      kind: 'vite-app',
      tags: ['frontend'],
      outputs: ['.output/dist_{mode}'],
      tasks: {
        build: {
          default: 'pnpm run build',
          dev: 'npx vite build --mode dev',
          staging: 'npx vite build --mode staging',
          prod: 'pnpm run build:prod',
        },
        dev: 'pnpm run dev',
      },
      runtime: { port: { preferred: 5176 }, health: { http: '/' } },
      release: { enabled: true },
    },
    web: {
      // 与 admin 同构：root 'blog-web'，port.preferred 5175，tasks/outputs 相同
      repo: 'self',
      root: 'blog-web',
      kind: 'vite-app',
      tags: ['frontend'],
      outputs: ['.output/dist_{mode}'],
      tasks: {
        build: {
          default: 'pnpm run build',
          dev: 'npx vite build --mode dev',
          staging: 'npx vite build --mode staging',
          prod: 'pnpm run build:prod',
        },
        dev: 'pnpm run dev',
      },
      runtime: { port: { preferred: 5175 }, health: { http: '/' } },
      release: { enabled: true },
    },
    server: {
      repo: 'self',
      root: 'blog-server',
      kind: 'maven-module',
      tags: ['backend'],
      outputs: [{ id: 'server-jar', path: 'blog-web/target/blog-web-*.jar', type: 'glob' }],
      tasks: { build: 'mvn -B -DskipTests package' },
      runtime: { port: { fixed: 9005 }, health: { http: '/actuator/health' } },
      release: { enabled: true },
    },
  },
})
```

配套 `examples/single-repo/versions.json`：

```json
{
  "schemaVersion": 1,
  "projects": {
    "admin": "0.1.0",
    "web": "0.1.0",
    "server": "0.1.0"
  }
}
```

> `blog-server` 是多模块聚合，真正可运行的是 `blog-web` 子模块，因此产物 glob 指向 `blog-web/target/blog-web-*.jar`；`blog-platform` 的真实 v1 配置（`tasks.start` 用 `java -jar …` 覆盖多模块启动）见 user-guide §6 场景 A。可直接运行的最小示例是 `examples/custom-modes`（见 [modes.md](modes.md) §7.1）与 `examples/micro-frontend`。

### 8.2 `snapshot` 策略最小片段

根 `package.json`：

```json
{
  "name": "my-workspace",
  "private": true,
  "releases": { "web": "1.0.0", "admin": "0.2.0", "sdk": "1.0.0" }
}
```

`orkit.config.ts`（节选；`release.enabled` 默认 true）：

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

> `release.artifacts[].from` 按 `{mode}` 替换或 `from[mode] ?? from.prod` 取值；`to` 为相对 `outDir` 的目标（支持模板，见 §6.3）；每个启用工程必须有 `artifacts`。`snapshot` 的 `dev` 发布也写 `manifest.json`/`release-info.json`，`versioned` 下版本目录为 `dev`、`current -> dev`，不写 history/state；每次发布清空 `outDir`（保留 `packOutDir`）。完整语义见 [lifecycle-commands.md](lifecycle-commands.md) 与 [modes.md](modes.md) §7.2。

### 8.3 `nginx` 段示例

```ts
export default {
  schemaVersion: 1,
  release: { strategy: 'snapshot', outDir: 'release', layout: 'versioned' },
  nginx: {
    webRoot: '/var/www/example.com', // 必填：服务器静态资源根（绝对路径、不含 ..）
    serverName: 'example.com',       // listen 未写，默认 80
    apiUpstream: 'http://127.0.0.1:8080',
    apiPrefix: '/api',
    directProxyPrefixes: ['/assets', '/actuator'],
    clientMaxBodySize: '100m',
    proxyReadTimeoutSeconds: 600,
    // websocketRoutes 可选：生成器按配置原样渲染，不会自动判断路由是否仍在使用；
    // 不再使用的路由请从配置移除后重新生成。
    // websocketRoutes: [{ path: '/ws/', upstream: 'http://127.0.0.1:8081', stripPrefix: true }],
  },
  projects: {
    web: {
      // root/kind/tasks 略
      runtime: { role: 'master', webDir: 'web' /* port/health 略 */ },
    },
    'web-admin': {
      runtime: {
        role: 'micro', entryPrefix: '/admin', entryPath: '/admin',
        entryProject: 'web', webDir: 'web-admin',
      },
    },
    // 其余微应用同构：role: 'micro' + entryPrefix + entryPath + entryProject + runtime.webDir
  },
}
```

生成命令 `orkit nginx`（默认写 `deploy/nginx.conf`）与渲染规则见 lifecycle 文档；该命令只生成配置，不同步服务器、不执行 `nginx -t`/reload。

---

## 9. 多仓示例

`examples/multi-repo/orkit.config.ts`（模板，需补兄弟仓目录）：

```ts
// workspace/orkit.config.ts
import { defineWorkspace } from 'orkit'

export default defineWorkspace({
  schemaVersion: 1,
  repos: {
    web: { path: '../web-app' },
    api: { path: '../api-service', managed: true, url: 'git@example.com:api.git', ref: 'main' },
  },
  release: { outDir: 'release', devOutDir: 'release-dev', modeDirs: { staging: 'release-staging' } },
  projects: {
    web: {
      repo: 'web',
      root: '.',
      kind: 'vite-app',
      dependsOn: ['api/sdk'],
      outputs: ['dist'],
      tasks: { build: { default: 'pnpm run build', staging: 'pnpm run build:staging' }, dev: 'pnpm run dev' },
      runtime: { port: { preferred: 5175 }, health: { http: '/' } },
      release: { enabled: true },
    },
    'api/sdk': {
      repo: 'api',
      root: 'sdk',
      kind: 'maven-module',
      outputs: [{ id: 'sdk-jar', path: 'target/client-sdk-*.jar', type: 'glob', exclude: ['*-sources.jar'] }],
      release: { enabled: true },
    },
    'api/server': {
      repo: 'api',
      root: 'server',
      kind: 'maven-module',
      dependsOn: ['api/sdk'],
      outputs: [{ id: 'server-jar', path: 'target/*.jar', type: 'glob', exclude: ['*-sources.jar', '*-original.jar'] }],
      runtime: { port: { fixed: 9005 }, health: { http: '/actuator/health' } },
      release: { enabled: true },
    },
  },
})
```

`versions.json` 的正确写法（全限定键；不要与短键混用）：

```json
{
  "schemaVersion": 1,
  "projects": {
    "web/web": "0.1.0",
    "api/sdk": "0.3.1",
    "api/server": "0.4.0"
  }
}
```

**要点：**

- 跨仓依赖 `api/sdk → web` 必须显式写 `dependsOn`；工程键推荐使用全限定 id（`web/web`、`api/sdk`），单仓可继续短键。
- 当前 `examples/multi-repo/versions.json` 仍是 `web` 短键与 `api/*` 全限定键混写的模板状态，会报 `VERSIONS_MIXED`；使用前按上面改为全限定键。
- `repos.api.managed: true` 当前只跳过目录存在性检查，**没有 clone/fetch/sync**；`url`/`ref` 仅存字段。多仓同名短 id 不允许同时发布（`ARCHIVE_KEY_DUPLICATE`）。
- 多仓运行需要兄弟仓目录真实存在（`managed: true` 的 `api` 仓不检查目录，但其下工程 `root` 仍需存在，否则 `PROJECT_ROOT`）。

---

## 10. orkit 自身旧字段的迁移映射

下表是 **orkit 早期清单字段**（旧 `orkit.config.mjs`/原型）到 v1 的弃用映射；这些旧字段在 0.3.0-beta.1 仍可读取并输出弃用告警（`warn` 到 stderr；`doctor` 记为 `config.legacy` WARN）。**这与已放弃的 micro-devkit `dev.config.ts` 无关**：后者不是 `orkit.config.*` 的候选文件，不再被 orkit 加载；也不存在 `micro` 顶层字段、`orkit/micro` 导出或 `fromRegistry` 字段。

| 旧字段（orkit 自身） | v1 字段 | 说明 |
| --- | --- | --- |
| `projects.<id>.dir` | `projects.<id>.root` | 语义不变，改名；`root` 与 `dir` 同时出现报 `PROJECT_ROOT` |
| `projects.<id>.type` | `projects.<id>.kind` | `vite` → `vite-app`、`maven` → `maven-module`、`node` → `node-lib`、`script` → `script`；仅 `type` 走别名映射，`kind: 'vite'` 不合法 |
| `projects.<id>.version` | `release.version` 或 `versions.json` | 旧 `version` 等价于 `release.version`；与 `release.version` 同时出现报 `PROJECT_VERSION`；推荐移入 `versions.json` |
| `projects.<id>.build` | `projects.<id>.tasks.build` | 命令形态不变；与 `tasks.build` 同时出现报 `PROJECT_TASKS` |
| `projects.<id>.release: true/false` | `projects.<id>.release.enabled` | 布尔简写等价 `{ enabled }`；计为旧字段告警 |
| 省略 `repos` | `repos: { self: { path: '.' } }` | 默认值等价 |

**迁移策略现状**：当前版本接受上述旧字段并告警映射，不阻断加载；新配置请只写 v1 字段（本文与 `examples/*` 均为 v1；`blog-platform` 已于 2026-12-24 迁移）。旧字段的移除周期尚未排定。旧 release 归档中缺 `strategy` 的 manifest 仍按 `project` 兼容读取（`doctor`/`status`）；早期 `release-state.json` 仅作为 `prod` 的读取兜底。

---

## 11. 扩展点

- 当前 `kind` 是固定注册表：`vite-app`、`maven-module`、`node-lib`、`script`；未注册 kind 在加载期报 `PROJECT_KIND` 并列出已注册列表。适配器插件 SDK / 自定义适配器注册**未实现**。
- 内置适配器提供：默认 `inputs` / `lockfiles` / `outputs`、默认任务命令；**不提供**工具链指纹或依赖推断（未实现）。
- 适配器与命令不直接管理 `.orkit/state` 之外的业务文件；状态读写经 `state.ts` 与上下文。`release` 的产物声明、`runtime`、`nginx` 是当前主要扩展面。
- 清单只描述「是什么、依赖谁、产出什么」；语言内部编译由原生工具负责。

---

## 12. 实现状态与待验证项（0.3.0-beta.1，2026-12-25）

| 项 | 状态 |
| --- | --- |
| 配置加载/校验、v1 字段、旧字段告警、`versions.json` | ✅ 已实现 |
| 适配器默认命令（vite-app / maven-module / node-lib / script）与 `TaskOverrideObject` 的 `cwd`/`env`/`timeoutMs` | ✅ 已实现（P0-6） |
| `runtime` 端口/健康/微前端角色、`nginx` 段与 `runtime.webDir` | ✅ 已实现（R0 / P0-5） |
| `release` 双策略（`project` / `snapshot`）、`--bump`（两策略）、`release.artifacts`、根 `releases`、TTY 交互选版本、`--pack-only` 仅打包 | ✅ 已实现（P0-4 / P0-6 / `a1e29b8`） |
| 任务缓存、`--affected`/`--since`、`cache gc`、`release gc`、`release.keep` GC | ❌ 未实现（Phase 1） |
| `profiles`、`defaults.env`、`defaults.concurrency`、`projects.toolchain`、`policy`、`tags`、`env.secrets` 解析、`healthPolicy.retries` | ❌ 仅接受/保留，不生效 |
| `TaskOverrideObject` 的 `inputs`/`outputs`/`cache`/`retry`/`concurrencyGroup` | ❌ 仅解析保留，不生效 |
| `deploy`/`rollback`、`init`、`logs`、`repo sync`、`config explain`、doctor L2/L3、适配器插件 | ❌ 未实现 |
| npm 发布（P0-0）、provenance/CHANGELOG、Windows | ⏸/未做/未支持（npm 发布按用户要求暂缓；当前通过源码或 `file:` 依赖使用） |
| 测试与文档 | `pnpm test` 105/105（2026-12-25；P0-7 时点 54/54，`a1e29b8` 后 105/105）；`a1e29b8` 的交互选择 / `--bump` / `--pack-only` 经单测与临时 fixture 的 CLI/伪终端 e2e 验证 |

**验收与未实测边界**（与 [release-0.3.0.md](release-0.3.0.md) 一致）：

- 已实测：`examples/custom-modes`、`examples/micro-frontend` 的 dev/start/stop/restart；blog-platform 的 v1 配置 plan/build/dev/start/stop/release(dev+prod)/status/doctor/Spring jar 启停；`a1e29b8` 的 release 交互 / snapshot `--bump` / `--pack-only` 由单测（prompt 5 项、snapshot bump/pack 6 项、project bump/pack 6 项）与临时 fixture 的 CLI/伪终端 e2e 验证；`pnpm test` 105/105。
- 未单独实测/已知边界：`snapshot` 的 `flat` 归档布局无单测；缺产物 partial、单模块增量、模拟端口顺延/绑定期重试由单测/示例/集成测试覆盖；`project` 策略的 `examples/multi-repo` 仅有模板且 `versions.json` 待改；`orkit nginx` 未同步服务器、未 `nginx -t`/reload；未部署、未发 npm。

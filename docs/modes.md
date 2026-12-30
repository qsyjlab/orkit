# orkit · 模式与自定义模式（v1）

> 状态：**0.3.0-beta.1 实现口径（2026-12-25；2026-12-28 补充仅打包并入 release/、路径模板与产物钩子）**——已按 `mode.ts`、`tasks.ts`、`commands/{release,snapshot-release,dev,start,stop,status,doctor,nginx,micro-plan,build,install,plan}.ts`、`prompt.ts`、`pack-release.ts` 与 `adapters.ts` 校对；`pnpm test` **105/105**（2026-12-28；P0-7 时点 54/54）。**未发布 npm**（P0-0 暂缓）、未合并 `main`、未部署。`a1e29b8` 增量：`release` TTY 交互选版本/清空确认、snapshot `--bump`、`--pack-only` 仅打包。
> 日期：2026-12-25（2026-12-28 增补；替代 2026-11-20 的 Phase 0 草案）
> 前置：字段定义见 [workspace-config-schema.md](workspace-config-schema.md)；命令面见 [lifecycle-commands.md](lifecycle-commands.md)；决策见 [decisions.md](decisions.md) D-026；当前可用能力与示例见 [user-guide.md](user-guide.md)。
> 本文说明：`mode` 的取值、内置与自定义模式的差异、**`project` 与 `snapshot` 两种发布策略下模式语义的不同**、命令与产物如何按模式解析、归档与状态如何隔离，以及常见配置示例与边界。

---

## 1. 模式是什么

`mode` 表示「这次构建 / 发布 / 校验面向哪个目标环境」。当前实现中它影响：

1. 任务命令的选择（`tasks.*` 的命令可按模式对象书写；适配器有默认命令时作为兜底）；
2. `project` 策略产物路径里的 `{mode}` 占位符，以及 `snapshot` 策略 `release.artifacts[].from` 的 `{mode}`/按模式对象取值；
3. 发布归档目录与版本目录（`project`：`dev`/`prod`/自定义各用独立归档根；`snapshot`：所有模式共用 `outDir`，`dev` 版本目录恒为 `dev`）；
4. 发布严格程度（`project` 策略：`dev` 允许覆盖、不检查 dirty、不写历史/状态；`prod` 与自定义严格）；
5. 注入给任务/常驻子进程的 `ORKIT_MODE`（`dev`/`start` 常驻固定为 `dev`）。

**模式不是 profile。** 两者正交但当前 profile 仅透传：

| 概念 | 作用 | 示例 |
| --- | --- | --- |
| `mode` | 构建/发布/校验目标；决定命令解析、`{mode}`、归档根/版本目录、发布严格度、`ORKIT_MODE` | `dev`、`prod`、`staging`、`canary` |
| `profile` | 环境 profile 名；当前**仅**作为 `ORKIT_PROFILE` 注入子进程（`--profile` 默认 `dev`），不做 env 分层合并 | `dev`、`test`、`staging`、`prod` |

- `--profile` 不改变 mode，也不改变命令解析或归档目录；`profiles` 配置段可写但未生效（`env` 只合并 `process.env` → 工程 `env.defaults` → 任务 `env` → 调用方注入 env）。
- 可以传任意 `--profile` 与 `--mode` 组合，例如 `--mode=staging --profile=dev`；此时子进程拿到 `ORKIT_MODE=staging`、`ORKIT_PROFILE=dev`。
- `dev` / `start` 固定以 `dev` 模式运行命令与注入 `ORKIT_MODE=dev`；`tasks.stop` 也固定 `dev`；`micro plan` 的命令解析固定 `dev`。

---

## 2. 取值与命名

- 模式名必须是 kebab-case：`^[a-z0-9]+(?:-[a-z0-9]+)*$`；小写，`Staging`、`staging_1`、`../prod` 等非法值被 `normalizeMode` 拒绝（`UsageError`，退出 2）。
- 默认模式为 `prod`（`plan`/`install`/`build`/`status`/`release`/`doctor` 的 `--mode` 缺省值）。
- 模式不需要提前注册；未在配置中出现的名称也可直接传 `--mode`，按自定义模式规则执行（`project` 策略归档到 `<outDir>-<mode>`，`snapshot` 策略用 `from[mode] ?? from.prod`、版本目录为根 `releases[version]`）。
- 支持 `--mode` 的命令：`plan`、`install`、`build`、`status`、`release`、`doctor`。
- 不支持/固定 mode 的命令：
  - `dev`：固定 `dev`（不接受 `--mode`；传了是未知参数）；
  - `start` / `stop` / `restart`：固定 `dev`（常驻命令解析用 `dev`；`start` 启动前构建 `mode=dev`；`tasks.stop` `mode=dev`；实例记录 `mode: 'dev'`）；
  - `micro plan`：无 `--mode`，COMMAND 列按 `dev` 解析；
  - `nginx`：无 `--mode`；布局取 `--layout` 或工作区 `release.layout`（默认 `versioned`），**与 mode 无关**；
  - `doctor`：`--mode` 只影响归档校验目录，build 命令检查固定按 `prod` 解析。

```bash
orkit build --mode=staging
orkit release --mode=canary --dry-run
orkit release --mode=dev
orkit status --mode=staging
orkit doctor --mode=staging
```

---

## 3. 内置模式与自定义模式

### 3.1 `project` 策略（默认）

| 模式 | 归档根 | 允许覆盖版本目录 | 检查 dirty | history / release-state |
| --- | --- | --- | --- | --- |
| `dev` | `release.devOutDir`（默认 `release-dev/`） | 是（每次删除重建目标版本目录） | 否 | 不写 |
| `prod`（默认） | `release.outDir`（默认 `release/`） | 否（versioned 下已存在 → `VERSION_EXISTS`） | 是，`--allow-dirty` 可放行 | 写 `history/` 与 `release-state-prod.json` |
| 自定义（如 `staging`） | `release.modeDirs[mode]`，否则 `<outDir>-<mode>`（如 `release-staging/`） | 否（同 prod） | 是，`--allow-dirty` 可放行 | 写 `history/` 与 `release-state-<mode>.json` |

- 自定义模式默认采用与 prod 相同的严格语义：版本目录存在即拒绝（`VERSION_EXISTS`），脏仓需显式 `--allow-dirty`，写发布历史与状态。没有模式级策略字段（不能为某个自定义模式单独开启覆盖或关闭 dirty 检查）。
- `--overwrite` 在 CLI 被接受但**未生效**：`dev` 本来就覆盖；`prod`/自定义的 versioned 永远不覆盖。
- 非 `dev` 的 `flat` 布局不做 `VERSION_EXISTS` 检查（该检查只在 versioned 生效），归档时直接删除并重建 `<归档根>/<projectId>/`（覆盖式，谨慎）。
- `modeDirs` 约束：值必须是非空相对路径；键不能是 `dev`/`prod`（它们分别由 `devOutDir`/`outDir` 控制）；键必须是合法 kebab-case；违反报 `RELEASE_MODES`（加载期，退出 2）。

### 3.2 `snapshot` 策略（与 project 不同）

| 模式 | 归档根 | 版本目录（versioned） | 发布集 | dirty | history / release-state |
| --- | --- | --- | --- | --- | --- |
| `dev` | `release.outDir`（共用） | 恒为 `dev` | 全部启用工程（不按版本 diff 过滤；`--project` 可再收窄） | 不检查 | 不写（仍写 `manifest.json` 与 `release-info.json`） |
| `prod`（默认） | `release.outDir`（共用） | 根 `package.json.releases[module]` | 未指定 `--project` 且未 `--force` 时按版本 diff（从未发布必发）；否则全部启用工程 | 是，`--allow-dirty` 可放行 | 写 `history/<releaseId>.json` 与 `release-state-prod.json` |
| 自定义（如 `staging`） | `release.outDir`（共用） | 根 `releases[module]` | 同 prod（按 `release-state-<mode>.json` diff） | 是，`--allow-dirty` 可放行 | 写 `history/` 与 `release-state-<mode>.json` |

- **`snapshot` 下所有模式共用 `outDir`**：`devOutDir`、`modeDirs` 被忽略；`release.layout` 只取工作区级（工程级 `release.layout` 被忽略）。
- **每次真实发布都清空并重建整个 `outDir`（保留 `release.packOutDir`，默认 `release/packages/`）**（存在可清空内容时需 `--yes/-y`；若只有仅打包目录则无需确认）；`dev` 与 `prod`/自定义发布互相覆盖同一目录：`dev` 发布后 `outDir` 里是版本目录 `dev` 与 `current -> dev`，`prod` 的 state（如 `release-state-prod.json`）仍指向上一次 prod `releaseId` 但归档已被换成 dev → 正式发布前必须再跑一次 prod（`--yes`）刷新 `current` 与状态；同理自定义模式发布也会覆盖 prod 归档。
- **`snapshot` 支持 `--bump patch|minor|major`**（`a1e29b8`）：对参与工程（未指定 `--project` → 全部启用工程）把根 `package.json.releases[module]` 做 semver 数值段递增（不保留 prerelease），非 dry-run 改写根 `package.json`（不自动 commit）并**全量发布**参与工程（bump 时不再按版本 diff 过滤）；`--dry-run` 只预览（`bumps`）；脏仓被 `DIRTY_REPO` 拦截的工程不写 bump；`--mode=dev` 也允许 bump（改根 `releases`、版本目录仍 `dev`、不写 state/history）；`--bump` 与 `--pack-only` 互斥。也可以手工改根 `package.json.releases` 再发布（按版本 diff）。
- **交互式版本选择（TTY，`a1e29b8`，逐模块矩阵）**：任意 mode 下，真实 TTY 且非 `--json`/`CI`/`--no-prompt`、未显式 `--bump`/`--pack-only` 时，`release` 先弹顶层菜单（`1) 逐模块选择…` 默认 / `2–4) 全部统一 patch|minor|major` / `5) 不升版本` / `6) 仅打包` / `7) 取消`），选 1 进入逐模块矩阵（`↑`/`↓` 选模块，`1`/`2`/`3` 设 patch/minor/major，`0` 不升，`Enter` 确认，`q` 取消；不同模块可不同级别）；**只有设了级别的模块被升版并进入本次发布集**（snapshot 发布集 = 升版模块 ∪ 版本 diff；`--force`/`--project`/`dev` 仍全量）。取消（顶层 7 / 矩阵 q / Ctrl+C）退出 **130**、`RELEASE_CANCELLED`、不改文件。snapshot 非空 `outDir` 且无 `--yes` 的确认在 TTY 下为 `[y/N]`（非交互仍需 `--yes`）；`--yes` 只确认清空、不跳过版本菜单。
- **仅打包 `--pack-only`（`a1e29b8`；与 mode 的关系）**：`--mode` 只决定构建命令（`tasks.build[mode]`）与 snapshot `artifacts.from` / `to` 模板取值（`{mode}` / `{prod,dev?}`）；**没有版本目录/`current`/发布状态语义**——两策略都 flat 输出到 `<release.packOutDir>/<releaseId>/`（默认 `release/packages/<releaseId>/`，与正式发布共用 `release/` 根，正式发布清空时保留；或 `--pack-dir`）：project 用 `stageOutputs` 到 `<packDir>/<project.id>/…`，snapshot 按 artifacts 到 `<packDir>/<to>`；不读/写版本、不写 release-state/history/release-info、不检查脏仓；因此 `--mode=dev --pack-only` 与 `--mode=prod --pack-only` 只是构建命令/产物来源不同（产物都不带版本目录或 current）。
- `dev` 不写 history / `release-state-dev.json`，但写 `manifest.json`（`mode: 'dev'`、`strategy: 'snapshot'`、`projects[].version` 仍为根 releases 版本）与 `release-info.json`（`mode: 'dev'`、`modules` 记根 releases 版本）；`--mode=dev --bump` 会改根 `releases`（`a1e29b8` 起）与版本目录 `dev`，仍未写 state/history。
- **`release --mode=dev` 与 `--pack-only` 不同**：`--mode=dev` 仍走正式发布（project 写 `release-dev/<project>/<version>` 且需要版本；snapshot 共用 `release/` 的 `dev` 目录、`current→dev`、不写 state），而 `--pack-only` 完全不涉及版本/`current`/发布状态，产物在 `release/packages/<releaseId>/`（与正式发布共用 `release/` 根，正式发布清空时保留；flat，无版本目录）。

---

## 4. 命令如何按模式解析

### 4.1 任务命令形态与解析

`tasks.<name>` 可以是：

```ts
tasks: {
  build: {
    default: 'pnpm run build',
    dev: 'vite build --mode dev',
    staging: 'vite build --mode staging',
    canary: 'vite build --mode canary --minify',
  },
  // 或字符串：'pnpm run build'（所有模式共用）
  // 或 TaskOverrideObject：{ command: { default: '...', staging: '...' }, cwd, env, timeoutMs }
}
```

命令对象解析：`command[mode] ?? command.default`（字符串命令对所有模式生效）。但**最终解析顺序包含适配器默认值**（`resolveCommand`，见 [workspace-config-schema.md](workspace-config-schema.md) §5.3）：

```text
tasks[task] 在该模式下解析出非空命令？ → 用它
  否则 kind 默认命令存在？ → 用 kind 默认命令
  否则 → null（该任务在该模式下不可用；plan 显示 (无)，release 构建记 BUILD_FAILED）
```

因此：

- 只写 `{ dev, prod }` 的旧命令对象继续可用：`dev` 取 `dev`，`prod` 取 `prod`；对 `staging` 没有同名键也没有 `default` → **若适配器有默认命令则回退到适配器默认命令**（如 `vite-app` 构建回退 `pnpm run build`），并不一定不可用；只有 `script`、`node-lib` 的 dev/start 等无适配器默认的场景才是不可用。
- 自定义模式若既没有同名键也没有 `default`：`plan` 的命令列显示回退后的默认命令或 `(无)`；`release` 构建时若无命令记 `BUILD_FAILED`，否则按默认命令执行。
- `tasks.dev` 与 `tasks.start` 的回退不属于 `resolveCommand`，而是各命令自己做的「命令层回退」：

| 命令 | 常驻命令解析 |
| --- | --- |
| `orkit dev` | `resolveCommand(dev)` ?? `resolveCommand(start)`：`tasks.dev` → kind 默认 `dev` →（仅两者都无）`tasks.start` → kind 默认 `start` |
| `orkit start` | `resolveCommand(start)` ?? `resolveCommand(dev)`：`tasks.start` → kind 默认 `start` →（仅两者都无）`tasks.dev` → kind 默认 `dev` |
| `orkit stop` 的 `tasks.stop` | 仅 `tasks.stop`（无适配器默认），固定 `mode=dev` |

- 实测口径：`maven-module` 只配 `tasks.start` 时 `dev` 仍走默认 `mvn -B -DskipTests spring-boot:run`；只配 `tasks.dev` 时 `start` 仍走默认 `mvn -B -DskipTests spring-boot:run`（要改 `start` 请写 `tasks.start`，要改 `dev` 请写 `tasks.dev`）。`vite-app` 无默认 `start`，只配 `tasks.dev` 时 `start` 回退到 `tasks.dev`。`node-lib` 无默认 `dev`/`start`；`script` 无任何默认命令，`dev`/`start` 互相回退。
- `install` 任务同样按 `mode` 解析（`resolveCommand(install, mode)`）：无 `tasks.install` 时用 kind 默认 install（`vite-app`/`node-lib` 按锁文件），`maven-module`/`script` 无默认 → `skipped`。安装戳 = 解析后的安装命令 + 锁文件内容 + Node 版本；因此不同模式命令不同会重新安装，命令相同则跨模式复用安装戳（安装戳本身不记录 mode）。
- `build`/`install`/`release` 等 `runTask` 路径注入 `ORKIT_MODE=<mode>`（当前任务的 mode）。`--mode=prod` 不会让 `ORKIT_PROFILE` 变成 `prod`：CLI 的 `--profile` 默认 `dev`，现有命令总是把 `context.profile` 传给 `runTask`/`start`/`dev`，所以正常 CLI 下 `ORKIT_PROFILE=dev`（除非显式 `--profile=<name>`）；只有直接以编程方式调用 `runTask` 且不传 profile 时才回退为 `mode`。`ORKIT_PROJECT` 为全限定 id。`dev`/`start` 常驻进程的 `ORKIT_MODE` 固定 `dev`，`start` 的启动前构建也用 `mode=dev`；`tasks.stop` 用 `mode=dev`。

### 4.2 各命令对 mode 的消费

| 命令 | 是否支持 `--mode` | mode 的实际用途 |
| --- | --- | --- |
| `plan` | ✅ 默认 `prod` | 解析节点 `command`（`tasks[task]` 的 mode 键/适配器默认）、`ORKIT_MODE` 不涉及（不执行）；`layers`/`inputs`/`cache` 与 mode 无关；输出 `data.mode` |
| `install` | ✅ 默认 `prod` | 解析 install 命令与安装戳、执行时 `ORKIT_MODE`；`inputs`/`lockfiles` 与 mode 无关 |
| `build` | ✅ 默认 `prod` | 解析 build 命令、执行时 `ORKIT_MODE`；无缓存，不消费 outputs；任务 `{mode}` 不在 build 中替换 |
| `dev` | ❌ 固定 `dev` | 命令解析、`ORKIT_MODE=dev`、`ORKIT_SERVICES` 等；与发布无关 |
| `start` | ❌ 固定 `dev` | 常驻命令解析、启动前构建 `mode=dev`、`ORKIT_MODE=dev`、实例 `mode: 'dev'`；不消费归档 |
| `stop` / `restart` | ❌ 固定 `dev` | `tasks.stop` 以 `mode=dev` 执行；`ORKIT_MODE=dev`；不消费归档 |
| `status` | ✅ 默认 `prod` | 只用于确定读取哪个归档：`releaseRoot = resolveReleaseRoot(mode)` 的 `manifest.json` 与 `<project>/current`；**不感知 `release.strategy`**（见 §6.3） |
| `micro plan` | ❌ | 不读归档；COMMAND 列固定按 `dev` 解析 |
| `nginx` | ❌ | 不读 mode；布局取 `--layout` 或工作区 `release.layout`，与 `strategy`、mode 均无关 |
| `release` | ✅ 默认 `prod` | 核心消费方：命令解析、`{mode}`/`from` 解析、归档根/版本目录、严格度（project dirty/VERSION_EXISTS）、发布集（snapshot dev 全量/版本 diff）、`manifest.mode`、`release-info.mode`、状态文件 `release-state-<mode>.json` |
| `doctor` | ✅ 默认 `prod` | **仅归档校验目录**取 `resolveReleaseRoot(mode)`（不感知 strategy）；build 命令检查固定用 `prod`；版本、gitignore、端口/实例、锁、tmp 与 mode 无关 |

---

## 5. 产物路径与 `{mode}`

`project` 策略归档时，`outputs[].path` 中的 `{mode}` 替换为实际模式名，再相对工程目录解析：

```ts
outputs: ['.output/dist_{mode}']
```

| 模式 | 实际路径 |
| --- | --- |
| `dev` | `.output/dist_dev` |
| `prod` | `.output/dist_prod` |
| `staging` | `.output/dist_staging` |
| `canary` | `.output/dist_canary` |

- 替换后仍必须是工程目录内的路径；加载期只拒绝绝对路径，`assertInside` 在归档时检查越界。加载期输出重叠检查（`PROJECT_OUTPUT_OVERLAP`）的范围：固定检查 `dev`、`prod`，以及 `release.modeDirs` 中声明的每个模式（`{mode}` 按该模式替换）；**未在 `modeDirs` 登记的自定义模式不参与加载期重叠预检**。若自定义模式的产物路径依赖 `{mode}`，建议在 `modeDirs` 中登记该模式（哪怕目录用默认值），以便加载期暴露冲突。
- `build`/`dev`/`start` 不消费 `outputs`，也不做 `{mode}` 替换；`plan` 的 `INPUTS` 计数用的是 `inputs`（不替换 `{mode}`）；只有 `project` 策略的 `release` 归档时替换 outputs 的 `{mode}`。
- `snapshot` 策略不使用工程 `outputs` 归档（只用 `release.artifacts`）：`from` 为字符串时替换 `{mode}`；为对象时取 `from[mode] ?? from.prod`（对象必须含非空 `prod` 字符串，其他键可选，缺失的 mode 回退 prod）。`to`、`exclude` 不做 `{mode}` 替换。`snapshot` 的构建仍按 mode 解析 `tasks.build`，但归档来源完全由 `release.artifacts` 决定。

---

## 6. 归档目录与发布状态

### 6.1 `project` 策略目录

```ts
export default {
  release: {
    strategy: 'project', // 默认
    outDir: 'release',
    devOutDir: 'release-dev',
    modeDirs: {
      staging: 'release-staging',
      canary: 'release-canary',
    },
  },
}
```

| 模式 | 归档根 |
| --- | --- |
| `dev` | `release-dev/`（`devOutDir`） |
| `prod` | `release/`（`outDir`） |
| `staging` | `release-staging/`（`modeDirs.staging`） |
| `canary` | `release-canary/`（`modeDirs.canary`） |
| 未登记的自定义模式 | `<outDir>-<mode>/`（如 `release-preview/`） |

- 每个模式有独立的 `<归档根>/<projectId>/<version>/` 与 `<projectId>/current` 软链（versioned）以及 `<归档根>/manifest.json`；互不影响。`flat` 布局为 `<归档根>/<projectId>/`（无版本目录/current），同根下工程目录覆盖式重建。
- 状态：`state/release-state-<mode>.json`（如 `release-state-staging.json`）；`prod` 在 `release-state-prod.json` 不存在时兼容读取早期 `release-state.json`，其他模式不兜底。历史：`<归档根>/history/<releaseId>.json`（非 `dev`）。manifest：`<归档根>/manifest.json`，`mode` 记录实际模式名、`strategy: 'project'`。
- `dev` 发布写 `release-dev/manifest.json`，不写 `release-dev/history/`，也不写 `release-state-dev.json`；但会覆盖 `release-dev/` 中的同名版本目录与 `current`。
- `release.modeDirs` 的值必须相对工作区根；不允许覆盖 `dev`/`prod`；未登记的自定义模式目录 `<outDir>-<mode>` 同样相对工作区根。`modeDirs` 仅对 `project` 策略生效。

### 6.2 `snapshot` 策略目录与状态

- 归档根固定为 `<workspace>/<release.outDir>`（所有模式共用）；`devOutDir`/`modeDirs` 被忽略；布局取工作区 `release.layout`。
- 版本目录（versioned）：`dev` 恒为 `dev`；`prod`/自定义为根 `package.json.releases[release.module ?? projectId]`；`current -> <版本目录>`（目录型 `to` 在 `<to>/current`，文件型 `to` 在 `<to 目录>/current`）。`flat` 无版本目录/current。
- 每次真实发布**清空整个 `outDir` 重建（保留 `packOutDir`，默认 `release/packages/`）**（存在可清空内容时需 `--yes`；`dry-run`/noop/确认失败不触碰）；`release-info.json` 与 `manifest.json` 写在 `outDir` 根；`history/<releaseId>.json` 与非 `dev` 的 `release-state-<mode>.json` 按模式写；`dev` 不写 history/state，但**会覆盖共享 `outDir`**，使 prod/自定义的 `current` 指向 `dev`、旧版本目录被删除；正式发布前须再跑一次 prod（`--yes`）刷新。
- 状态文件按模式独立（`release-state-prod.json`、`release-state-staging.json`…），但归档根是同一个；对同一 `outDir` 的不同模式交替发布时，各模式 state 的 `releaseId` 可能指向已被后续发布清空的归档——state 仅作版本 diff 基线，**不是归档完整性证明**。

### 6.3 归档的读取方（status / doctor）

- `status --mode` 与 `doctor --mode` 使用 `resolveReleaseRoot(mode)` 计算归档根（与 `project` 策略同一套公式），**不读取 `release.strategy`**：
  - `--mode=prod`（默认）→ `outDir`：可读到 `snapshot` 共享归档的 `manifest.json` 与 `<projectId>/current`（project 布局）；`snapshot` 的 `current` 由 doctor 按 manifest 的 `projects[].current` 解析（2026-12-25 修复）。
  - `--mode=dev` → `devOutDir`（默认 `release-dev/`）：`snapshot` 不写该目录，因此 `status --mode=dev` 的 `RELEASE` 显示 `-`、`doctor --mode=dev` 的归档检查跳过（无 manifest）；`project` 策略下可读 `release-dev/` 归档。
  - 自定义模式 → `modeDirs[mode]` 或 `<outDir>-<mode>`：`snapshot` 同样不写这些目录；`project` 策略下可读对应归档。
- 因此对 `snapshot` 工作区，`status`/`doctor` 应使用默认 `--mode=prod`（或别的方式直接检查 `outDir`）；`snapshot` 的 `dev` 发布结果请查看 `outDir` 的 `manifest.json`/`release-info.json` 或再跑 prod 恢复后再用 `status`/`doctor`。`nginx --layout` 与 mode 无关，只决定 `current` 路径是否存在：`versioned` 指向 `<webRoot>/<webDir>/current`，发布/回滚只切软链；`flat` 直接指向目录。若 `outDir` 当前是 dev 发布状态，`current` 指向 `dev`，同步/部署前应先用 prod 发布恢复。

---

## 7. 示例

### 7.1 `project` 策略：`examples/custom-modes`

可直接运行 `examples/custom-modes/orkit.config.ts`（两个零依赖 Node 工程，`kind: 'script'`）：

```ts
// examples/custom-modes/orkit.config.ts（节选）
export default defineWorkspace({
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: {
    outDir: 'release',
    devOutDir: 'release-dev',
    modeDirs: { staging: 'release-staging', canary: 'release-canary' },
  },
  projects: {
    api: {
      root: 'api', kind: 'script',
      inputs: ['src/**', 'build.mjs', 'server.mjs', 'package.json'],
      outputs: ['.output/dist_{mode}'],
      tasks: { build: 'node build.mjs', dev: 'node server.mjs' },
      runtime: { port: { fixed: 19905 }, health: { http: '/health', expectStatus: 200 } },
      release: { enabled: true }, // 版本来自 api/package.json（0.1.0）
    },
    web: {
      root: 'web', kind: 'script', dependsOn: ['api'], runtimeDependsOn: ['api'],
      inputs: ['src/**', 'index.html', 'build.mjs', 'server.mjs', 'package.json'],
      outputs: ['.output/dist_{mode}'],
      tasks: {
        build: {
          default: 'node build.mjs',
          dev: 'node build.mjs',
          staging: 'node build.mjs --variant=staging',
          canary: 'node build.mjs --variant=canary',
        },
        dev: 'node server.mjs',
      },
      runtime: { port: { preferred: 15175 }, health: { http: '/' } },
      release: { enabled: true }, // 版本来自 web/package.json（0.2.0）
    },
  },
})
```

常用操作与预期：

```bash
# 构建 staging：web 使用 variant=staging 命令，产物 .output/dist_staging
orkit -C examples/custom-modes build --mode=staging

# 发布：web 构建命令按 mode 解析（staging → --variant=staging，canary → --variant=canary）
orkit -C examples/custom-modes release --mode=staging --allow-dirty
orkit -C examples/custom-modes release --mode=canary --allow-dirty

# 预览版本升级（不写文件）；真实执行会改写各工程 package.json 版本
orkit -C examples/custom-modes release --mode=staging --bump patch --dry-run --allow-dirty
orkit -C examples/custom-modes release --mode=staging --bump patch --allow-dirty

# 归档读取
orkit -C examples/custom-modes status --mode=staging
```

| 命令 | 归档根 | 预期 |
| --- | --- | --- |
| `release --mode=dev` | `release-dev/` | 允许覆盖；不检查 dirty；不写 history/state；manifest `mode: 'dev'`、`strategy: 'project'` |
| `release --mode=prod` | `release/` | 严格：脏仓需 `--allow-dirty`，已存在版本报 `VERSION_EXISTS`；写 `release/history/<id>.json` 与 `.orkit/state/release-state-prod.json` |
| `release --mode=staging --allow-dirty` | `release-staging/` | `web` 用 `node build.mjs --variant=staging`；`release-staging/web/0.2.0/...` + `current`；manifest `mode: 'staging'`、`strategy: 'project'`；写 `release-staging/history/` 与 `release-state-staging.json` |
| `release --mode=canary --allow-dirty` | `release-canary/` | `web` 用 `node build.mjs --variant=canary`；与 staging 归档、状态互不影响 |
| `release --mode=staging --bump patch` | `release-staging/` | `api` `0.1.0 → 0.1.1`、`web` `0.2.0 → 0.2.1` 并写入各自 `package.json`（工程无 `versions.json`，不会新建）；随后归档 `release-staging/{api,web}/{0.1.1,0.2.1}/`；不自动 git commit |

> `examples/custom-modes` 的 `package.json` 自带未提交改动，因此非 dev 发布示例都带 `--allow-dirty`；若要通过 versioned 重复发布同名版本，需要先升版本或清理归档目录（dev 除外）。

### 7.2 `snapshot` 策略：`release --mode=dev` 与 prod 输出差异

以下示例工作区（一个后端、一个基座、一个微应用与一个仅构建模块）的配置要点：

```ts
// orkit.config.ts（节选）
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { strategy: 'snapshot', outDir: 'release', layout: 'versioned' },
  nginx: { /* 见 schema 文档 §8.3 */ },
  projects: {
    server: {
      root: '.', kind: 'script',
      tasks: { dev: 'pnpm run dev:server', build: 'pnpm run build:server' },
      release: { module: 'server', artifacts: [{ from: 'server/target/app.jar', to: 'jar/app.jar' }] },
    },
    web: {
      root: 'apps/web', kind: 'vite-app',
      tasks: { build: { prod: 'pnpm run build:web:prod', dev: 'pnpm run build:web' } },
      runtime: { role: 'master', webDir: 'web', runtimeDependsOn: ['server'], /* port/health 略 */ },
      release: { module: 'web', artifacts: [{ from: 'apps/web/dist', to: 'web/web' }] },
    },
    'web-admin': {
      root: 'apps/web-admin', kind: 'vite-app',
      tasks: { build: { prod: 'pnpm run build:admin:prod', dev: 'pnpm run build:admin' } },
      runtime: { role: 'micro', entryPrefix: '/admin', entryPath: '/admin', entryProject: 'web', webDir: 'web-admin', runtimeDependsOn: ['server'], /* port/health 略 */ },
      release: {
        module: 'admin',
        artifacts: [{ from: { prod: 'apps/web-admin/.output/dist_prod', dev: 'apps/web-admin/.output/dist_production' }, to: 'web/web-admin' }],
      },
    },
    // 其余微应用同构：role: 'micro' + entryPrefix + entryPath + entryProject + webDir
    sdk: {
      root: '.', kind: 'script',
      tasks: { build: 'pnpm run build:sdk' },
      release: { module: 'sdk', artifacts: [{ from: 'sdk/target/client-sdk-*.jar', to: 'sdk', exclude: ['sources', '-original'] }] },
    },
  },
}
```

根 `package.json.releases`（4 个模块）：`web 1.0.0`、`admin 0.2.0`、`server 0.1.0`、`sdk 1.0.0`。

| 维度 | `release --mode=dev --allow-dirty --yes` | `release --mode=prod --allow-dirty --yes` |
| --- | --- | --- |
| 归档根 | `release/`（共享 `outDir`，清空重建；保留 `packOutDir` 默认 `release/packages/`） | `release/`（共享 `outDir`，清空重建；保留 `packOutDir` 默认 `release/packages/`） |
| 发布集 | 全部 4 个启用工程（不过滤） | 首次全部；之后仅根 releases 版本相对 `release-state-prod.json` 变化的模块；`--force` 全量、`--project` 指定 |
| 版本目录 | `web/web/dev`、`web/web-admin/dev`、`jar/dev/app.jar`、`sdk/dev/`（`current -> dev`） | `web/web/1.0.0`、`web/web-admin/0.2.0`、`jar/0.1.0/app.jar`（`jar/current -> 0.1.0`）、`sdk/1.0.0/...`（`sdk/current -> 1.0.0`） |
| `manifest.json` | `mode: 'dev'`、`strategy: 'snapshot'`、`status: success`；`projects[].version` 仍记根 releases 版本（如 web `1.0.0`）；`artifacts[].path` 含 `/dev/` | `mode: 'prod'`、`strategy: 'snapshot'`；`projects[].version` 为根 releases 版本；`artifacts[].path` 含 `/<version>/`；`versions` 4 项 |
| `release-info.json` | `mode: 'dev'`、`versioned: true`、`modules` 仍记根 releases 版本（4 键） | `mode: 'prod'`、`versioned: true`、`modules` 4 键 |
| `history/` | **不写** | 写 `history/<releaseId>.json` |
| `.orkit/state/` | **不写** `release-state-dev.json`，不改 prod state | 写 `release-state-prod.json`（`versions` 4 项合并、`releaseId` 更新） |
| 部署前注意 | `current` 指向 `dev`，共享 `outDir` 已被 dev 覆盖；状态未更新 → 必须再执行一次 `release --mode=prod --yes` 刷新后才能同步/部署 | `current` 指向正式版本，但**手工文件不在声明 artifacts 中会被清掉** |

- `--mode=dev` 与 prod 共用同一 `outDir`，dev 不会保留其他模块的 prod 目录：每次都是整目录清空（仅保留 `packOutDir`）后仅写入本次 targets；`release-info.modules` 只列本次 targets（prod 增量时只列变化的模块）。因此 snapshot 的“增量发布”也会移除 `outDir` 中未在本轮 targets 的旧模块目录；`--force` 才会全量重建。
- 首次 prod 发布会清空旧 `release/`，未在 `release.artifacts` 中声明的手工文件会被删除且不备份（如 README、校验和、SQL、临时归档）；`release/` 只能放生成物，迁移/重发前整目录备份。

### 7.3 混合与边界说明

- `release.strategy` 是工作区级配置（`project` 或 `snapshot`），一次发布只走一种策略；不能在同一工作区同时维护两种策略的归档。可用 `--strategy` 临时覆盖，但配置为 `snapshot` 时加载期仍会执行 `SNAPSHOT_MODULE_DUPLICATE`/`SNAPSHOT_ARTIFACTS_MISSING` 校验。
- `examples/custom-modes`（project）与 §7.2 的 snapshot 示例工作区是两种策略的独立示例；同一仓库不要混用 `release.artifacts` 期望（project 不使用 `module`/`artifacts`；snapshot 不读 `outputs` 归档、不写 `SHA256SUMS`）。
- `nginx --layout` 与 `release.strategy`/`--mode` 独立；但生成的 `versioned` 配置依赖 `current`，需要所选目录（`outDir` 或 `modeDirs`/`devOutDir`）中的 `current` 与发布策略一致，且要同步到服务器的目录就是发布实际写入的目录。`snapshot` 的 `outDir` 与 `project` 的 `release/` 不能共用同一目录（配置切换前先迁移/备份旧归档）。

---

## 8. 与旧配置/旧行为的兼容

- 旧命令对象 `{ dev: '…', prod: '…' }` 继续可用，按同名键解析；对未写的模式回退 `default`，再回退适配器默认命令（不是一律不可用）。
- 旧字段 `build` 映射为 `tasks.build`（与 `tasks.build` 同时出现报 `PROJECT_TASKS`）；`dir → root`、`type → kind`、`version → release.version`、`release: boolean → release.enabled`，均输出弃用告警（见 schema 文档 §10）。这些是 **orkit 自身旧字段**的兼容映射，与已放弃的 micro-devkit `dev.config.ts` 无关——后者不再被加载，也没有 `orkit/micro` 子路径。
- 脚本里的 `--mode=dev` / `--mode=prod` 行为保持；`release-state.json`（旧单文件）仅作为 `prod` 的读取兜底，新发布写 `release-state-<mode>.json`。
- `release` 的 `--mode=dev` 在 `snapshot` 下是「全量 dev 产物写入共享 outDir」；在 `project` 下是「写入 `release-dev/` 并允许覆盖」——两者语义不同，升级/迁移配置时注意区分。
- 旧草案中「模式必须为 dev/prod」「自定义模式未登记则不可用」等限制已随实现更新：模式名不再预注册；有适配器默认命令时缺失模式键会回退默认命令。

---

## 9. 已知边界

| 边界 | 说明 |
| --- | --- |
| 自定义模式不可覆盖（project） | 仅 `dev` 允许覆盖版本目录；`prod` 与自定义模式 versioned 已存在即 `VERSION_EXISTS`；`flat` 则每次覆盖（需谨慎）；`--overwrite` 未生效 |
| 无模式级策略字段 | `overwrite`/`history`/dirty 规则不能按模式配置；`modeDirs` 只能配目录，且不能覆盖 `dev`/`prod` |
| `dev`/`start`/`stop`/`restart` 固定 `dev` | 不支持 `orkit dev --mode=staging` 等；`micro plan`、`nginx` 也不接受 `--mode` |
| 输出重叠检查范围（project） | 覆盖 `dev`/`prod` 与 `modeDirs` 声明的模式；未声明的自定义模式不做加载期预检 |
| 版本共享（project） | `versions.json` 不区分模式，同一版本可发布到多个模式；版本冲突只在各自归档根内判断；`--bump` 修改的是共享版本文件（`package.json`/`versions.json`） |
| 版本共享（snapshot） | 根 `package.json.releases` 是全部模式共用的版本源；dev 版本目录固定 `dev`，与根版本无关；`--bump`（`a1e29b8`）改写的是共享根 `releases`（任何 mode 下都会影响所有模式），不自动 commit；`--mode=dev --bump` 也会改根 `releases` |
| snapshot 共用 outDir 会覆盖 | `dev`、`prod`、自定义模式都写同一 `outDir` 并整目录清空重建（保留 `packOutDir`，默认 `release/packages/`）；`devOutDir`/`modeDirs` 被忽略；手工文件会被删除且不备份；prod/自定义发布后 dev 归档消失，dev 发布后 prod `current` 被改成 `dev`、prod state 过期 |
| snapshot 的 `status`/`doctor` 读取 | 二者按 `resolveReleaseRoot(mode)` 找归档，不感知 strategy；只有 `--mode=prod`（解析到 `outDir`）能读到 snapshot 归档，`--mode=dev`/自定义模式查的是 `devOutDir`/`modeDirs`（无 snapshot 归档），会显示 `-` 或跳过校验 |
| snapshot 的元数据 | 不写 `SHA256SUMS`；`release-info.modules` 仅含本次 targets（含失败/脏仓目标）；`dev` 不写 history/state 但仍写 manifest 与 release-info |
| `release` 交互与仅打包 | 交互式版本选择/清空确认**仅真实 TTY**（`--json`/非 TTY/`CI`/`--no-prompt` 不提示）；`--yes` 只确认清空、不跳过菜单；取消退出 130 `RELEASE_CANCELLED`。`--pack-only` 有两策略各自的产物布局但**无模式语义**：不写版本/状态/current，输出 flat 到 `release/packages/<releaseId>/`（或 `--pack-dir`）——位于共享 `outDir` 的 `packages/` 下（正式发布保留），不写入任何 mode 的正式产物目录；随 `release/` 被忽略。`release.artifacts[].to` 模板与 `release.hooks` 钩子上下文均带 `mode`（`afterPack`/`afterRelease`）；`{mode}` 在模板/产物来源中按当前 mode 渲染；hook 在任意 mode 的正式发布/仅打包均调用（`--dry-run` 除外）。 |
| `dev` 无 `--mode` 时 | `tasks.build` 的 `dev` 键用于 `project` 策略 `release --mode=dev`；`dev`/`start` 只解析 `tasks.dev`/`tasks.start`，不执行发布 |
| 缓存 key | 缓存未实现；`plan` 的 CACHE 恒 `unknown`，`build` 每次全量；不涉及 mode |
| profile | 仅 `ORKIT_PROFILE` 透传（默认 `dev`）；`profiles`/`defaults.env` 分层未实现；`ORKIT_PROFILE` 不等同于 `ORKIT_MODE` |
| npm 发布/部署 | P0-0 暂缓未发 npm；`release`/`nginx` 成功不等于已上线，部署前仍需自行同步并执行 `nginx -t`/reload |

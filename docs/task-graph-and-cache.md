# orkit · 任务图与缓存（v1）

> ⚠️ **状态横幅（2026-12-25，2026-12-30 优先级更新）：本文是 Phase 1 任务缓存 / 增量调度的设计稿，截至 `0.3.0-beta.1` 尚未实现。** 当前 `build` 每次全量执行（无缓存），`plan` 的 `CACHE` 列恒为 `unknown`，`--affected` / `--since` 未实现（`plan` 直接报错），也没有 `cache gc`；`tasks.*.cache` / `retry` / `concurrencyGroup` / `inputs` / `outputs` 仅解析、不生效。以下正文保留为 Phase 1 的设计依据，**不代表已交付能力**；当前可用行为以 [user-guide.md](user-guide.md) 为准；实施优先级见 [roadmap.md](roadmap.md) M2「快循环」。
>
> 状态：Phase 1 设计稿（未实现，见上方横幅）\
> 日期：2026-11-20  
> 前置：[design.md](design.md) 4.3–4.5；字段语义见 [workspace-config-schema.md](workspace-config-schema.md)；命令面见 [lifecycle-commands.md](lifecycle-commands.md)。  
> 本文定义：图如何构建、任务如何调度、缓存 key 如何计算、命中与失效如何判定、`--affected` 如何求值，以及哪些能力委托给原生工具。

---

## 1. 目标与非目标

**目标：**

- 用同一套节点标识覆盖单仓与多仓：`<repoId>/<projectId>:<task>`。
- 任务级增量：输入、工具链、依赖输出不变则命中；跨语言语义一致。
- 计划可复现：同样的仓库与清单，图、顺序、key 都一致。
- 跨仓依赖可解释：哪条边、来自哪个声明、为什么重建。

**非目标：**

- 不做文件级增量（Vite、Maven、tsc 各自负责）。
- 不替代 turbo/nx/moon 的仓内任务缓存；同仓可整体委托。
- 不做分布式执行；远程缓存 P2。
- 不缓存 `node_modules`、`~/.m2` 等依赖安装产物（只记录安装戳）。

---

## 2. 节点与边

| 图 | 节点 | 边 | 用途 |
| --- | --- | --- | --- |
| 构建图 | `<repo>/<project>:<task>` | 任务先后 + 依赖工程的 build 完成 | 调度、缓存、affected |
| 产物图 | `<repo>/<outputId>` | producer → consumer | 校验产物唯一性、解释跨工程传递 |
| 运行图 | `<repo>/<project>` | `runtimeDependsOn` | dev 启动顺序、健康门禁 |

**节点 id 规则：**

```text
nodeId   = repoId + "/" + projectId + ":" + taskName
outputId = repoId + "/" + projectId + ":" + outputId
```

- 任务名固定小写，内置：`install`、`build`、`test`、`lint`、`package`、`archive`、`start`、`stop`、`healthcheck`。
- 同一工程同名任务只有一个节点；不同工程不合并节点。
- 依赖工程的边指向对方的 `build` 任务（除非适配器显式声明其他任务，如 `package`）。

---

## 3. 图构建流程

```text
加载清单（含适配器默认值）
  → 规范化（全限定 id、路径、命令、输入输出）
  → 解析显式依赖
  → 适配器推断同仓依赖
  → 展开任务节点
  → 校验（环、缺失、冲突、短名歧义）
  → 计算图哈希
  → 选择目标（显式 / affected / 全量）
  → 冻结计划
```

**逐步骤说明：**

1. **加载**：按 schema 校验清单；对每个工程调用适配器补全 `inputs`、`lockfiles`、`tasks`、`outputs` 默认值。适配器版本参与图哈希。
2. **规范化**：
   - 路径一律转 POSIX 相对路径（相对工程根或仓库根）。
   - 命令保留原文，但去除首尾空白、折叠连续空格；`{mode}` 等占位符在「计划生成时」替换。
   - 输出路径解析为绝对路径用于冲突检测，但节点与 key 中只保存相对路径。
3. **显式依赖**：`dependsOn` 逐条解析短名 → 全限定 id；歧义即失败。
4. **推断同仓依赖**：
   - JS：`pnpm-workspace.yaml` + 各 `package.json` 的 `workspace:` / `file:` 依赖。
   - Maven：父 `pom.xml` 的 `<modules>` 与 `<dependency>` 的 `groupId:artifactId` 对应关系。
   - 只补齐**同仓**边；跨仓推断一律不采信（避免扫描猜测）。
   - 推断结果与显式声明冲突时，显式优先，并记录 `source: explicit`。
5. **展开任务**：按 kind 的任务模板生成节点；`tasks` 覆盖只改命令与缓存策略，不改变节点集合。
6. **校验**：
   - 构建图无环；运行图环上节点必须有 `cyclePolicy`。
   - `dependsOn` 目标存在且 repo 可访问。
   - 每个 output 有唯一 producer；同仓输出路径不重叠。
   - 短名歧义、未知 kind、缺失 build 命令。
7. **图哈希**：`sha256(manifestHash + adapterVersions + 规范化后的节点与边)`；不包含绝对路径、时间、环境变量值。
8. **选择目标**：
   - 显式 `--project`：选中节点 + 其构建依赖闭包。
   - `--affected`：见第 9 节。
   - 默认：所有参与该命令的工程。
9. **冻结**：计划包含节点、边、任务命令、预计 key（能算则算）、是否命中。`plan` 与 `build` 使用同一份计划结构。

---

## 4. 适配器的默认任务模板

> 命令为默认值，可被 `tasks` 覆盖；`cwd` 默认工程根。

| kind | install | build | dev | 默认输出 | 可缓存 |
| --- | --- | --- | --- | --- | --- |
| `vite-app` | 有 `pnpm-lock.yaml` → `pnpm install`；否则 `npm ci` | `pnpm run build` / `npm run build` | `pnpm run dev` | `dist/`（或显式声明） | install 用戳；build 可缓存 |
| `node-lib` | 同上 | `pnpm run build` | 无 | `dist/` | 同上 |
| `maven-module` | 跳过；可选 `mvn -B dependency:go-offline` | `mvn -B -DskipTests package` | 无（由 `start` 覆盖） | `target/*.jar`（排除 `*-sources.jar`、`*-original.jar`） | build 可缓存 |
| `script` | 无 | 必须显式声明 | 必须显式声明 | 必须显式声明 | 按声明 |

**默认输入（可被 `inputs` 覆盖）：**

| kind | 输入 |
| --- | --- |
| `vite-app` | `src/**`、`index.html`、`vite.config.*`、`package.json`、`tsconfig*.json`、`.env*`、`public/**` |
| `node-lib` | `src/**`、`tsconfig*.json`、`package.json`、（有则）`build.config.*` |
| `maven-module` | `src/**`、`pom.xml` |
| `script` | 必须显式声明 |

**自动排除**：所有输入 glob 都隐式排除 `.git/**`、`node_modules/**`、`dist/**`、`target/**`、`.orkit/**`、`release/**`、`release-dev/**`、工程自身声明的输出路径。

**Maven 批处理：**

- 同一仓库内多个 `maven-module` 共享一个 reactor 时，默认按仓库聚合为一次 `mvn -pl <a,b> -am package`，但图中仍保留每工程节点，用于依赖与受影响分析。
- 聚合执行时，每个节点记录「由哪个 reactor 调用覆盖」，缓存仍按工程独立写入（从 reactor 产物中取各自输出）。
- 若任一工程覆盖了 `tasks.build`，该工程退出聚合，单独执行，避免命令语义混淆。

---

## 5. 调度

**顺序：**

- 构建图拓扑执行；同层节点并行。
- 同层排序按 `repoId/projectId` 字典序，保证日志与计划稳定。
- 运行图按 `runtimeDependsOn` 拓扑启动；有环时按 `cyclePolicy` 处理，环内并行并依赖健康门禁。

**并发：**

- 全局上限：`defaults.concurrency`，默认 CPU 核数。
- 仓库级上限：可选 `policy.concurrency`（预留）。
- 并发组：`concurrencyGroup` 相同则串行，如 `maven-local-repo`、`port-9005`。

**失败与取消：**

- 默认 fail-fast：某节点失败后，其下游标记 `skipped`，无关分支继续执行到结束（不主动终止），最终退出码 1。
- `--continue`：忽略失败继续所有可执行节点，结束后汇总失败。
- Ctrl+C：向所有子进程组发送 `SIGINT`，6 秒未退出升级 `SIGKILL`；退出码 130。
- 超时：按 `timeoutMs` 终止进程组，节点标记 `failed`。

**状态：** `pending` → `running` → `succeeded` / `failed` / `skipped` / `cached`。

**日志：**

- 终端：固定颜色 + 工程前缀聚合。
- 文件：`.orkit/logs/<command>/<repoId>__<projectId>__<task>.log`，每次运行覆盖。
- `--json`：结构化事件写入 stdout，人类日志转 stderr。

---

## 6. 缓存 key

### 6.1 公式

```text
inputs = stableStringify({
  cacheSchemaVersion: 1,
  manifestHash,                  // 配置文件内容哈希
  repoId,
  projectId,
  kind,
  adapterId,
  adapterVersion,
  taskName,
  mode,                          // dev | prod（影响命令与 {mode} 输出）
  commandHash,                   // 规范化后的命令（占位符已替换）
  cwdRel,                        // 相对工作区根，POSIX
  inputsHash,                    // 工程输入内容哈希
  repoScopeHash,                 // 仓级共享输入哈希
  dependencyOutputKeys,          // 构建依赖的 build key，稳定排序
  toolchainHash,                 // 运行时/构建工具版本
  envHash,                       // 允许参与的环境变量
  platform,
  arch,
})

key = sha256(inputs)
```

**`stableStringify`**：对象键升序、无多余空白、数组保持声明顺序（依赖 key 先排序）。

### 6.2 输入哈希

对 `inputs` glob 的匹配结果：

1. 转相对工程根的 POSIX 路径，按字典序排序。
2. 逐项计算：`path + "\0" + sha256(content) + "\0" + execBit`。
3. 符号链接只记录链接目标，不跟随内容（避免越界与循环）。
4. 不存在任何匹配文件时，`inputsHash` 为 `sha256("")`，不报错（空工程合法）。

**repoScopeHash** 按生态收集仓根共享输入：

| 生态 | 文件 |
| --- | --- |
| Node/pnpm | `package.json`、`pnpm-lock.yaml` / `package-lock.json` / `yarn.lock`、`pnpm-workspace.yaml`、`.npmrc`、`.nvmrc`、`.node-version` |
| Maven | 仓根 `pom.xml`（父 POM）、`.mvn/**`、`mvnw` / `mvnw.cmd` |
| 通用 | `orkit.config.*`（已计入 manifestHash，可去重） |

只收集存在且位于仓库内的文件；缺失项记录为 `absent`，不报错。

### 6.3 依赖输出 key

- 递归取每个 `dependsOn` 工程 `build` 任务的 key，去重后按节点 id 排序。
- 依赖任务 `cache: never` 时，其 key 为 `VOLATILE:<nodeId>:<runId>`，下游必然不命中（语义正确：不可缓存的产物无法复用）。
- 依赖任务被委托给外部引擎时，key 为 `ENGINE:<engine>:<nativeKey>`，由适配器提供。

### 6.4 工具链与环境

- **toolchainHash**：`node -v`、包管理器版本、`java -version`、`mvn -v` 等探测结果；每次运行缓存到 `.orkit/state/toolchain.json`，清单声明了版本约束时同时记录是否满足。
- **envHash**：只包含显式参与缓存的变量：
  - 工程 `env.required` 与 `env.defaults` 的键；
  - 任务级 `env` 的键；
  - CLI `--set` 的键；
  - `secret://` 只记录「已设置 / 未设置」，不记录值。
- 未声明的进程环境变量不参与，避免不同机器/终端互相击穿缓存。

### 6.5 明确排除

绝对路径、工作区路径、主机名、用户名、当前时间、git commit（除非显式声明为输入）、未声明的环境变量、同仓兄弟工程的文件、密钥值。

### 6.6 示例（blog-platform）

修改 `blog-web/src/pages/home.vue`：

| 节点 | key 变化 | 结果 |
| --- | --- | --- |
| `self/web:build` | inputsHash 变化 | 重建 |
| `self/admin:build` | inputsHash 不变；repoScopeHash 不变（未改根锁文件） | 命中 |
| `self/server:build` | 无依赖边、输入不变 | 命中 |

修改根 `pnpm-lock.yaml`（若仓库根存在）：同一 repo 下所有 Node 工程 `repoScopeHash` 变化 → 全部重建；`maven-module` 不受影响。

---

## 7. 缓存条目与命中

### 7.1 目录

```text
.orkit/cache/tasks/<key 前 2 位>/<key>/
├── meta.json       # key、输入摘要、命令、退出码、耗时、创建/最近使用、输出清单
├── outputs/        # 输出快照，保留相对工程根的目录结构
└── task.log        # 该次执行日志副本
```

`meta.json` 即索引（D-007），不额外维护 sqlite。

### 7.2 命中流程

1. 计算 key；查目录是否存在。
2. 校验 `meta.schemaVersion`、`key` 自洽、输出文件存在且 sha256 与记录一致。
3. 命中：删除工程内声明的输出路径 → 从 `outputs/` 拷贝 → 标记 `cached` → 更新 `lastUsedAt`。
4. 未命中：清理同名残留 → 执行任务 → 校验声明的输出存在 → 快照到临时目录 → 原子 `rename` 到 key 目录 → 写 `meta.json`。
5. 损坏或版本不兼容：整体删除该条目，按未命中处理。
6. 任务失败：不写缓存，不修改旧条目。

**恢复语义**：先删后拷，避免旧文件残留造成「看起来成功」；拷贝完成后按 `meta` 记录回填 mtime（可选）。

### 7.3 一致性边界

- 缓存的是任务输出，不是编译器中间态。
- `cache: never` / `--no-cache`：跳过读写，key 仍计算并记录为 `VOLATILE`。
- 清单、适配器版本、`cacheSchemaVersion` 任一变化 → 全量失效（符合预期）。
- 不因「文件 mtime 变化」失效，只看内容。

---

## 8. 外部任务引擎

**适用**：同仓 JS/TS 工程已使用 turbo/nx，且任务与 orkit 模板一致。

**契约：**

```ts
interface TaskEngineAdapter {
  id: string
  version: string
  /** 返回该仓的节点、边与原生缓存 key */
  resolve(projectIds: string[]): Promise<{
    nodes: Array<{ projectId: string; task: string; nativeKey: string; cached: boolean }>
    edges: Array<{ from: string; to: string }>
  }>
  /** 执行一组节点 */
  run(nodeIds: string[], options: { signal: AbortSignal }): Promise<Array<{ nodeId: string; code: number }>>
}
```

- orkit 仍负责工作区级顺序、跨仓边、发布集与状态记录。
- 委托节点的输出快照由原生引擎缓存负责，orkit 不重复快照。
- 原生引擎不可用（未安装/版本不符）时降级为 orkit 自身任务，不阻塞。

---

## 9. 受影响分析（`--affected`）

```text
changedFiles(repo, since)
  → 命中 repoScope → 该 repo 全部工程
  → 命中 project.inputs → 该工程
  → 命中工程输出但未命中输入 → 警告（可能是生成物误提交）
  → 反向 dependsOn 闭包（构建依赖）
  → 加上 --project 显式选择
  → 稳定排序
```

**变更来源：**

| 形态 | 来源 |
| --- | --- |
| 单仓 | `git diff --name-only <since>..HEAD` + `git status --porcelain`（未跟踪文件） |
| 多仓 | 逐仓执行上述命令；未受管仓只读 |
| 原生工具 | turbo/nx 的 affected 结果可直接作为输入（优先） |

**默认 `since`**：`HEAD~1`；`--since main` 等显式 ref；仓库无提交历史时报错并提示改用 `--all`。

**注意：**

- 配置文件变化 → 全工作区 affected。
- 依赖边只向上传播「谁会因它变化而需要重建」，不向下传播。
- 只变更测试文件时，默认仍重建该工程 build（输入未细分）；P1 可评估按 task 级 inputs 细分。

---

## 10. 缓存清理与统计

```bash
orkit cache gc [--keep-days 14] [--max-size 5GB] [--dry-run]
```

- 按 `lastUsedAt` 从旧到新删除，直到满足保留策略。
- 不删除当前运行引用的条目（通过锁文件标记）。
- 统计写入 `.orkit/state/cache-stats.json`：条目数、总大小、最近运行命中率。
- `status` / `plan --json` 展示命中情况。

---

## 11. 阶段边界

| 能力 | Phase 0 | Phase 1 | Phase 2+ |
| --- | --- | --- | --- |
| 显式依赖图 | 是（仅 dependsOn） | 是 | 是 |
| 同仓依赖推断 | 否 | 是 | 是 |
| 拓扑调度 + 并发组 | 是 | 是 | 是 |
| 任务缓存 | 否（每次构建） | 是 | 是 |
| affected | 否 | 是 | 跨仓 |
| 外部任务引擎 | 否 | 可选 | 是 |
| 远程缓存 | 否 | 否 | P2 |

> Phase 0 的 `build` 只保证顺序正确、命令可覆盖、产物可归档；缓存与 affected 在 Phase 1 引入，避免首个切片同时承担两套复杂度。

---

## 12. 原型现状与差距

现有 release 切片（`src/release.js`）已验证：

- 清单加载与字段校验；
- 命令覆盖（`build` 支持 `dev` / `prod`）；
- 产物 glob、目录展开、sha256、版本目录与 `current` 软链；
- manifest 写入与 partial 状态。

尚未具备（按本文补齐）：

| 缺口 | 影响 | 计划 |
| --- | --- | --- |
| 无 repo 维度 | id 与 manifest 缺 repo 上下文 | v1 schema 迁移 |
| 无依赖图 | 三工程按声明顺序串行构建 | Phase 0 引入 dependsOn |
| 无缓存 | 每次全量构建 | Phase 1 |
| glob 排除实现 | 原型用 `fs.globSync` 的 `exclude` 回调 | 与 v1 的 `exclude` 数组规格不一致 | v1 改为结果集过滤，统一两种写法 |
| 无 affected | 只能全量发布 | Phase 1 |
| 构建串行 | 混合栈无法并行 | Phase 1 拓扑并行 |

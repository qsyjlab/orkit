/**
 * orkit v1 清单与运行期模型。
 *
 * 配置字段遵循 docs/workspace-config-schema.md；内部模型一律使用
 * 全限定 id（repoId/projectId）。
 *
 * 约定：注释中的「默认」指字段未显式声明时的行为；没有写默认值的字段
 * 表示必填或没有内置默认。
 */

/** 环境变量值；null 表示在合并时删除该键。 */
export type EnvValue = string | number | boolean | null

/** 环境变量表。默认空对象。 */
export type EnvMap = Record<string, EnvValue>

/** 产物类型；未声明时为 'dir'。 */
export type OutputType = 'dir' | 'file' | 'glob'

export interface OutputDecl {
  /** 产物标识；默认取 path 的 basename，工程内必须唯一。 */
  id?: string
  /** 相对工程目录的路径，支持 glob 与 {mode} 占位符；无默认，必须声明。 */
  path: string
  /** 产物类型；默认 'dir'。path 含 glob 字符时按匹配结果展开。 */
  type?: OutputType
  /** 额外排除的 glob；默认不排除。node_modules / .git 始终隐式排除。 */
  exclude?: string[]
}

/** 内置任务名。Phase 0 实际执行 install / build / dev。 */
export type TaskName =
  | 'install'
  | 'build'
  | 'test'
  | 'lint'
  | 'package'
  | 'archive'
  | 'start'
  | 'stop'
  | 'healthcheck'
  | 'dev'

/**
 * 构建/发布模式，kebab-case，例如 dev、prod、staging、canary。
 * dev 与 prod 是内置语义，其余为自定义模式；命令默认模式为 prod。
 */
export type Mode = string

/**
 * 任务命令。
 * - 字符串：所有模式共用；
 * - 对象：优先取 `[mode]`，否则 `default`；
 * - 两者都没有时，该任务在当前模式下不可用。
 */
export type CommandSpec =
  | string
  | {
      /** 未命中模式键时的兜底命令；无默认。 */
      default?: string
      /** 自定义模式键，例如 staging / canary。 */
      [mode: string]: string | undefined
    }

export interface TaskOverrideObject {
  /** 命令，必填；字符串或按模式取值的对象。 */
  command: CommandSpec
  /** 执行目录，相对工程根；默认工程根。 */
  cwd?: string
  /** 任务级环境变量；默认空对象。 */
  env?: EnvMap
  /** 任务级 inputs 覆盖；默认沿用工程级 / 适配器默认值。 */
  inputs?: string[]
  /** 任务级 outputs 覆盖；默认沿用工程级 / 适配器默认值。 */
  outputs?: Array<string | OutputDecl>
  /** 缓存策略；默认 'auto'。Phase 0 尚无缓存，字段仅为 Phase 1 预留。 */
  cache?: 'auto' | 'always' | 'never'
  /** 超时毫秒；默认 0（不超时）。 */
  timeoutMs?: number
  /** 失败重试次数；默认 0。Phase 0 尚未执行重试。 */
  retry?: number
  /** 并发组；默认不分组。Phase 0 构建串行，尚未使用。 */
  concurrencyGroup?: string
}

/** 任务覆盖：字符串 / 按模式对象，或带执行参数的完整对象。 */
export type TaskOverride = CommandSpec | TaskOverrideObject

export interface EnvConfig {
  /** 必填变量名；默认空数组。缺失时在构建 / 启动前失败。 */
  required?: string[]
  /** 默认值；默认空对象。可被 profile / 本机配置覆盖。 */
  defaults?: EnvMap
  /** 密钥引用，值必须为 secret://provider/key；默认空对象。 */
  secrets?: Record<string, string>
}

/**
 * 微前端角色：master = qiankun 基座（浏览器入口），micro = 子应用。
 * 未声明表示普通服务，不参与微前端入口编排。
 */
export type MicroRole = 'master' | 'micro'

/** 端口配置；未声明 runtime.port 时不分配端口。 */
export type PortConfig =
  /** 固定端口；被占用即失败。 */
  | { fixed: number }
  /** 首选端口；被占用时向上顺延（最多 100 个）。 */
  | { preferred: number }
  /** 端口区间 [start, end]，闭区间，动态取第一个可用端口。 */
  | { range: [number, number] }

/** 健康检查；未声明时只等待端口可连接（无端口则视为通过）。 */
export type HealthConfig =
  /** HTTP 检查；expectStatus 默认接受 2xx/3xx。 */
  | { http: string; expectStatus?: number }
  /** TCP 连接检查。 */
  | { tcp: number }
  /** shell 命令检查；退出码 0 为健康。 */
  | { exec: string }

export interface RuntimeConfig {
  /** 端口；默认不分配端口。 */
  port?: PortConfig
  /** 健康检查；默认按端口连通性判断。 */
  health?: HealthConfig
  /** 健康检查节奏；默认 intervalMs=500、timeoutMs=30000、retries=0。Phase 0 未使用 retries。 */
  healthPolicy?: {
    /** 轮询间隔，默认 500ms。 */
    intervalMs?: number
    /** 总超时，默认 30000ms。 */
    timeoutMs?: number
    /** 附加重试次数，默认 0；Phase 0 未实现。 */
    retries?: number
  }
  /** 开发态挂载前缀；默认空字符串。 */
  basePath?: string
  /**
   * 运行图成环时的策略；默认不允许成环（校验失败）。
   * allow / break 仅对显式声明该字段的环节点生效。
   */
  cyclePolicy?: 'allow' | 'break'
  /** 微前端角色；默认 undefined（普通服务）。 */
  role?: MicroRole
  /** 子应用同源 entry 前缀（Vite base / 代理前缀），例如 /web-admin；role=micro 时必填。 */
  entryPrefix?: string
  /** 浏览器入口路由（qiankun activeRule），例如 /admin；role=micro 时必填。 */
  entryPath?: string
  /** 入口所在工程 id；缺省取唯一 role=master 的工程。 */
  entryProject?: string
  /** 服务器 web/ 下的静态目录名（nginx 生成用），须为安全相对路径。 */
  webDir?: string
}

/**
 * snapshot 发布的产物来源：字符串（相对仓库根，支持 {mode} 占位）或按 mode 取值
 * `{ prod: '.../dist_prod', dev: '.../dist_production' }`（缺失的 mode 回退 prod）。
 */
export type SnapshotArtifactSource = string | { prod: string; dev?: string; [mode: string]: string | undefined }

export interface ReleaseArtifactRule {
  /** 来源路径（snapshot：相对仓库根；支持 {mode} 与按 mode 对象）；必填。 */
  from: SnapshotArtifactSource
  /**
   * 归档目标（相对发布根 outDir），如 `web/admin`、`jar/`、`sdk`；snapshot 必填。
   * 支持路径模板：{project} {repo} {module} {mode} {strategy} {releaseId} {version}
   * （{version} 仅 flat 正式发布可用；versioned 自动追加 <version>/，仅打包不解析版本）。
   */
  to?: string
  /** 排除规则（snapshot）：glob 命中多个文件时按子串排除（如 sources / -original）。 */
  exclude?: string[]
}

export interface ReleaseConfig {
  /** 是否参与发布；默认 true。false 时 build / dev 仍可用。 */
  enabled?: boolean
  /** 显式版本；默认不设置，按 versions.json > package.json 解析。 */
  version?: string
  /** 归档布局；默认继承顶层 release.layout（再默认 versioned）。 */
  layout?: 'flat' | 'versioned'
  /** 归档映射；snapshot 策略必填（from/to/exclude）。project 策略暂未使用。 */
  artifacts?: ReleaseArtifactRule[]
  /** snapshot 策略：对应工作区根 package.json `releases` 的模块键；默认取工程 id。 */
  module?: string
}

/** 钩子上下文中的单条产物（path 相对产物根 dir）。 */
export interface ReleaseHookArtifact {
  projectId: string
  /** 相对产物根 dir 的路径（即 manifest 中的 path）。 */
  path: string
  /** 绝对路径（= path.join(dir, path)）。 */
  absolutePath: string
  size: number
  sha256: string
}

/** 钩子上下文中的工程摘要（包产物工程）。 */
export interface ReleaseHookProject {
  id: string
  /** 相对仓库根的工程目录（同 manifest.project.dir）。 */
  dir: string
  version?: string
  current?: string
}

/** `release.hooks.afterPack` / `afterRelease` 的上下文。 */
export interface ReleaseHookContext {
  /** pack = 仅打包；release = 正式发布。 */
  kind: 'pack' | 'release'
  workspaceRoot: string
  /** 产物根：仅打包为 packDir；正式发布为 releaseRoot / devOutDir / modeDir。 */
  dir: string
  releaseId: string
  mode: string
  strategy: 'project' | 'snapshot'
  /** 产物布局；仅打包恒为 'flat'（无版本目录/current）。 */
  layout: 'flat' | 'versioned'
  /** 执行钩子前的状态（钩子失败后最终 manifest 可能变为 partial/failed）。 */
  status: 'success' | 'partial' | 'failed'
  /** manifest 即将写入的路径（钩子执行时尚未落盘）。 */
  manifestPath: string
  /** snapshot 正式发布时 release-info.json 的路径。 */
  releaseInfoPath?: string
  projects: ReleaseHookProject[]
  artifacts: ReleaseHookArtifact[]
  /** 走 orkit 日志输出（--json 时进 stderr）。 */
  log: (message: string) => void
}

export type ReleaseHook = (context: ReleaseHookContext) => void | Promise<void>

/** 工作区 `release.hooks` 配置：在产物组装后、manifest 写入前执行的自定义函数。 */
export interface ReleaseHooks {
  /** 仅打包（--pack-only）产物落盘后、写 pack manifest 前调用。 */
  afterPack?: ReleaseHook
  /** 正式发布产物落盘后、写 manifest/release-info/history/状态前调用。 */
  afterRelease?: ReleaseHook
}

export interface ProjectConfig {
  /** 所属仓库 id；单仓默认唯一 repo，多仓必须显式声明。 */
  repo?: string
  /** 工程目录，相对仓库根；必填（旧字段为 dir）。 */
  root?: string
  /** 适配器类型；必填（旧字段为 type），当前支持 vite-app / maven-module / node-lib / script。 */
  kind?: string
  /** 构建期依赖；默认空数组。 */
  dependsOn?: string[]
  /** 运行期依赖，只影响 dev 顺序与健康门禁；默认空数组。 */
  runtimeDependsOn?: string[]
  /** 选择器标签；默认空数组。 */
  tags?: string[]
  /** 源码输入 glob；默认由适配器提供。script 工程必须显式声明。 */
  inputs?: string[]
  /** 参与缓存 key 的锁文件；默认由适配器提供。 */
  lockfiles?: string[]
  /**
   * 产物声明；默认由适配器提供（vite-app / node-lib 为 dist，
   * maven-module 为 target/*.jar）。script 必须显式声明。
   */
  outputs?: Array<string | OutputDecl>
  /** 任务覆盖；默认空对象，使用适配器默认命令。 */
  tasks?: Partial<Record<TaskName, TaskOverride>>
  /** 工具链约束；默认空对象。Phase 0 未使用。 */
  toolchain?: Record<string, string>
  /** 环境变量配置；默认空对象。profile 分层与 secret 解析尚未实现。 */
  env?: EnvConfig
  /** 运行期配置；默认无，不参与 dev 编排。 */
  runtime?: RuntimeConfig
  /** 发布配置；默认 { enabled: true }。布尔值等价于 { enabled: boolean }。 */
  release?: ReleaseConfig | boolean
  /** 部署目标；默认无。Phase 0 尚未实现 deploy。 */
  deploy?: { target: string; adapter?: string; options?: Record<string, unknown> }
  /** 策略（超时 / 并发分组等）；默认空对象。Phase 0 尚未使用。 */
  policy?: Record<string, unknown>

  /** @deprecated 使用 root */
  dir?: string
  /** @deprecated 使用 kind */
  type?: string
  /** @deprecated 使用 release.version 或 versions.json */
  version?: string
  /** @deprecated 使用 tasks.build */
  build?: TaskOverride
}

/** nginx WebSocket 反向代理路由（协同编辑等长连接）。 */
export interface NginxWebSocketRoute {
  /** 浏览器侧路径前缀，如 `/ws/chat/` */
  path: string
  /** 上游地址（http:// 或 https://），如 `http://127.0.0.1:9010` */
  upstream: string
  /** 是否剥离 path 前缀再转发（proxy_pass 带尾斜杠），默认 true */
  stripPrefix?: boolean
  /** 长连接读超时秒数，默认 3600 */
  readTimeoutSeconds?: number
  /** 是否保留访问日志；默认 false（避免 ticket 等进入 access log） */
  accessLog?: boolean
}

/** `orkit nginx` 生成配置所需参数（来自 orkit.config.ts 顶层 nginx 字段）。 */
export interface NginxConfig {
  /** 服务器上静态资源根目录（绝对路径），如 `/var/www/example.com` */
  webRoot: string
  /** 监听端口，默认 80 */
  listen?: number
  /** server_name，默认 `_` */
  serverName?: string
  /** 后端服务地址；配置后生成 API 反向代理，如 `http://127.0.0.1:9005` */
  apiUpstream?: string
  /** 前端 API 网关前缀，转发时移除该段，默认 `/api` */
  apiPrefix?: string
  /** 保留原始路径直接转发的前缀，如 `/assets`、`/actuator` */
  directProxyPrefixes?: string[]
  /** Nginx 请求体上限，如 `100m` */
  clientMaxBodySize?: string
  /** 后端长请求读取超时秒数，默认 600 */
  proxyReadTimeoutSeconds?: number
  /** WebSocket 反向代理路由（协同编辑等长连接） */
  websocketRoutes?: NginxWebSocketRoute[]
}

export interface RepoConfig {
  /** 仓库路径，相对工作区根；必填。单仓固定为 '.'。 */
  path: string
  /** 远端地址；默认无。受管仓建议填写，当前不强制。 */
  url?: string
  /** 期望分支或 tag；默认无。 */
  ref?: string
  /** 是否由 orkit 管理 clone/fetch；默认 false（引用已有目录）。 */
  managed?: boolean
}

export interface OrkitConfig {
  /** 清单结构版本；默认 1，当前只支持 1。 */
  schemaVersion?: 1
  /** 仓库表；默认 { self: { path: '.' } }（单仓）。 */
  repos?: Record<string, RepoConfig>
  /** 工程表，不能为空；键为短 id 或 repoId/projectId。 */
  projects: Record<string, ProjectConfig>
  /** 环境 profile 层；默认空对象。Phase 0 尚未合并 profile.env。 */
  profiles?: Record<string, { extends?: string; env?: EnvMap }>
  /** 发布全局默认。 */
  release?: {
    /** 归档布局；默认 'versioned'。 */
    layout?: 'flat' | 'versioned'
    /** 生产归档目录，相对工作区根；默认 'release'。 */
    outDir?: string
    /** 开发归档目录，相对工作区根；默认 'release-dev'。 */
    devOutDir?: string
    /** 自定义模式归档目录；默认空对象，未声明时用 <outDir>-<mode>。 */
    modeDirs?: Record<string, string>
    /** 版本目录保留数；默认 5。Phase 0 尚未执行 GC。 */
    keep?: number
    /** 发布策略，默认 project；project | snapshot（工作区级，工程不能单独覆盖）。 */
    strategy?: 'project' | 'snapshot'
    /** 仅打包（--pack-only）输出根目录；默认 `<outDir>/packages`（实际目录 `<packOutDir>/<releaseId>/`）。 */
    packOutDir?: string
    /** 产物钩子：afterPack（仅打包）/ afterRelease（正式发布）函数，在产物落盘后、manifest 写入前调用。 */
    hooks?: ReleaseHooks
  }
  /** nginx 配置生成参数（`orkit nginx` 使用；webRoot 为服务器上的静态资源根目录）。 */
  nginx?: NginxConfig
  /** 部署目标表；默认空对象。Phase 0 尚未实现 deploy。 */
  deploy?: Record<string, { adapter: string; host?: string; options?: Record<string, unknown> }>
  /** 全局默认值。 */
  defaults?: {
    /** 全局并发上限；默认 CPU 核数。Phase 0 构建串行，尚未使用。 */
    concurrency?: number
    /** 所有工程共享的默认 env；默认空对象。 */
    env?: EnvMap
    /** 所有工程共享的工具链约束；默认空对象。 */
    toolchain?: Record<string, string>
  }
}

// ---------------------------------------------------------------------------
// 规范化后的内部模型
// ---------------------------------------------------------------------------

/** 已注册的适配器类型。 */
export type Kind = 'vite-app' | 'maven-module' | 'node-lib' | 'script'

export interface Repo {
  /** 仓库 id，kebab-case。 */
  id: string
  /** 相对工作区根的路径。 */
  path: string
  /** 绝对路径。 */
  absPath: string
  /** 远端地址；默认无。 */
  url?: string
  /** 期望分支 / tag；默认无。 */
  ref?: string
  /** 是否受管；默认 false。 */
  managed: boolean
}

export interface NormalizedRelease {
  /** 是否参与发布；默认 true。 */
  enabled: boolean
  /** 显式版本；默认无。 */
  version?: string
  /** 工程级布局覆盖；默认无（继承全局）。 */
  layout?: 'flat' | 'versioned'
  /** 归档映射（snapshot 策略使用）。 */
  artifacts?: ReleaseArtifactRule[]
  /** snapshot 策略：根 package.json releases 的模块键；默认工程 id。 */
  module?: string
}

export interface Project {
  /** 短 id，工作区内唯一。 */
  id: string
  /** 所属仓库 id。 */
  repoId: string
  /** 全限定 id：repoId/projectId。 */
  qualifiedId: string
  /** 仓库绝对路径。 */
  repoPath: string
  /** 工程目录，相对仓库根。 */
  root: string
  /** 工程绝对路径。 */
  absRoot: string
  /** 适配器类型。 */
  kind: Kind
  /** 标签；默认空数组。 */
  tags: string[]
  /** 构建依赖（全限定 id）；默认空数组。 */
  dependsOn: string[]
  /** 运行期依赖（全限定 id）；默认空数组。 */
  runtimeDependsOn: string[]
  /** 输入 glob；默认由适配器补全。 */
  inputs: string[]
  /** 锁文件；默认由适配器补全，可能为空。 */
  lockfiles: string[]
  /** 产物声明；默认由适配器补全。 */
  outputs: OutputDecl[]
  /** 任务覆盖；默认空对象。 */
  tasks: Partial<Record<TaskName, TaskOverride>>
  /** 环境配置；默认为空对象。 */
  env: EnvConfig
  /** 运行期配置；默认无。 */
  runtime?: RuntimeConfig
  /** 规范化后的发布配置；默认 enabled=true。 */
  release: NormalizedRelease
  /** legacy 显式版本，等价于 release.version。 */
  legacyVersion?: string
}

export interface ReleaseDefaults {
  /** 归档布局；默认 'versioned'。 */
  layout: 'flat' | 'versioned'
  /** 生产归档目录；默认 'release'。 */
  outDir: string
  /** 开发归档目录；默认 'release-dev'。 */
  devOutDir: string
  /** 自定义模式归档目录；默认空对象。键为模式名。 */
  modeDirs: Record<string, string>
  /** 版本目录保留数；默认 5。 */
  keep: number
  /** 发布策略：project = 逐工程版本化（默认）；snapshot = 整仓快照（微前端，根 releases）。 */
  strategy: 'project' | 'snapshot'
  /** 仅打包（--pack-only）输出根目录；默认 `<outDir>/packages`（即 release/packages；实际目录 <packOutDir>/<releaseId>/）。 */
  packOutDir: string
  /** 产物钩子；默认空对象。 */
  hooks: ReleaseHooks
}

export interface Workspace {
  /** 工作区根（配置文件所在目录）。 */
  root: string
  /** 配置文件绝对路径。 */
  configPath: string
  /** 配置文件原文，用于计算 configHash。 */
  configText: string
  /** 配置内容 sha256（不含 versions.json）。 */
  configHash: string
  /** 参与图 / 缓存的清单哈希（配置 + 版本 + 适配器版本）。 */
  manifestHash: string
  /** 仓库表；单仓至少有一条 self。 */
  repos: Repo[]
  /** 工程表；至少一个。 */
  projects: Project[]
  /** qualifiedId → Project。 */
  byId: Map<string, Project>
  /** qualifiedId → 版本；默认空对象。 */
  versions: Record<string, string>
  /** 发布默认值。 */
  releaseDefaults: ReleaseDefaults
  /** nginx 生成参数（配置了顶层 nginx 字段时存在）。 */
  nginx?: NginxConfig
  /** 加载期弃用 / 宽松告警；默认空数组。 */
  warnings: string[]
}

export interface NodeSpec {
  /** 节点 id：repoId/projectId:task。 */
  nodeId: string
  /** 全限定工程 id。 */
  projectId: string
  /** 仓库 id。 */
  repoId: string
  /** 工程引用。 */
  project: Project
  /** 任务名。 */
  task: TaskName
  /** 解析后的命令；无可用命令时为 null。 */
  command: string | null
  /** 依赖节点 id；默认空数组。 */
  dependsOn: string[]
  /** 输入文件数；无匹配时为 0。 */
  inputsCount: number
}

export interface TaskRecord {
  /** 记录结构版本；固定 1。 */
  schemaVersion: 1
  /** 节点 id。 */
  nodeId: string
  /** 任务名。 */
  task: TaskName
  /** 实际执行命令。 */
  command: string
  /** 执行结果。 */
  status: 'succeeded' | 'failed' | 'skipped'
  /** 退出码；被信号终止时为 null。 */
  exitCode: number | null
  /** 开始时间（ISO）。 */
  startedAt: string
  /** 耗时毫秒。 */
  durationMs: number
  /** 日志文件绝对路径；默认无。 */
  logFile?: string
}

export interface PortLease {
  /** 已分配端口。 */
  port: number
  /** 占用进程 pid；未启动时为 null。 */
  pid: number | null
  /** 租约健康态：starting 启动中、running 已健康、conflict 冲突、stale 进程已退出。 */
  health: 'running' | 'starting' | 'conflict' | 'stale'
  /** 最近更新时间（ISO）。 */
  updatedAt: string
}

export interface InstanceRecord {
  /** 全限定工程 id。 */
  projectId: string
  /** 进程 pid；未启动时为 null。 */
  pid: number | null
  /** 分配端口；未分配时为 null。 */
  port: number | null
  /** 启动命令。 */
  command: string
  /** 启动时间（ISO）。 */
  startedAt: string
  /** 实例健康态；stopped 为预留值（当前停止时直接删除记录）。 */
  health: 'running' | 'starting' | 'conflict' | 'stale' | 'stopped'
  /** 实例来源：dev = 前台 dev 会话；start = 后台常驻（orkit start）；external 预留。 */
  source?: 'dev' | 'start' | 'external'
  /** 启动模式（运行期固定 dev）。 */
  mode?: string
  /** 日志文件路径（相对工作区根）。 */
  logFile?: string
  /** 进程组 id（detached 启动时等于 pid）。 */
  pgid?: number | null
  /** 启动时采样的进程启动时间（ps lstart，用于 stop 的 pid 复用校验）。 */
  psLstart?: string
  /** 启动时采样的命令行（ps command，用于 stop 的 pid 复用校验）。 */
  psCommand?: string
}

export interface ManifestArtifact {
  /** 相对发布根的路径，包含 <project>/<version>/。 */
  path: string
  /** 文件大小（字节）。 */
  size: number
  /** 文件 sha256（hex）。 */
  sha256: string
}

export interface ManifestProject {
  /** 全限定工程 id。 */
  id: string
  /** 已发布版本。 */
  version: string
  /** 工程目录，相对仓库根。 */
  dir: string
  /** current 软链路径；flat 布局默认无。 */
  current?: string
  /** 产物清单；默认空数组。 */
  artifacts: ManifestArtifact[]
}

export interface ManifestFailure {
  /** 全限定工程 id。 */
  id: string
  /** 稳定错误码，如 BUILD_FAILED / DIRTY_REPO / VERSION_EXISTS。 */
  code: string
  /** 人类可读原因。 */
  message: string
}

export interface ReleaseManifest {
  /** 清单结构版本；固定 1。 */
  schemaVersion: 1
  /** 发布 id：YYYYMMDD-HHmmss-<hex4>。 */
  releaseId: string
  /** 发布模式；默认 prod。 */
  mode: Mode
  /** 归档布局；默认 versioned。 */
  layout: 'flat' | 'versioned'
  /** 创建时间（ISO）。 */
  createdAt: string
  /** 发布策略；缺省视为 project（兼容旧 manifest）。 */
  strategy?: 'project' | 'snapshot'
  /** success / partial / failed；无工程成功时为 failed。 */
  status: 'success' | 'partial' | 'failed'
  /** 配置哈希，格式 sha256:<hex>。 */
  configHash: string
  /** 成功发布的 全限定 id → 版本；默认空对象。 */
  versions: Record<string, string>
  /** 参与发布的仓库状态；默认空对象。 */
  repos: Record<string, { commit: string | null; branch: string | null; dirty: boolean }>
  /** 成功归档的工程；默认空数组。 */
  projects: ManifestProject[]
  /** 失败工程；默认空数组。 */
  failures: ManifestFailure[]
  /** 工具链版本；默认包含 node。 */
  toolchain: Record<string, string>
}

/**
 * dev 编排的端口与微前端运行期辅助（0.3.0 原生模型）。
 *
 * 核心约定：
 * - orkit 在 spawn 之前**一次性分配**本次 dev 会话所有 runtime 工程的端口；
 *   `fixed` 被占即失败（不重试）；`preferred` 两阶段分配（首选空闲的直接保留，被占的顺延，
 *   不会连带挤走其他工程）；`range` 取区间内第一个空闲。
 * - 分配结果生成 `ORKIT_SERVICES`（全限定 projectId → { port, role, entryPrefix, entryPath, entryUrl }），
 *   通过环境变量注入所有子进程；微前端代理/联调地址由应用读取它（或 `orkit/dev` helper）。
 * - 启动期若端口被外部进程抢占（分配后、bind 前的竞态），由 `detectPortConflict` 判定并交给
 *   `dev` 命令重新分配 + 重启非 fixed 工程。
 * - 不再读写 `.dev/port-registry.json`；`.orkit/state/ports.json` 是唯一端口租约。
 */
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:net'

import { resolveEntryProject } from './config.ts'
import type { DevRole, DevService } from './dev-helper.ts'
import { ExecutionError } from './errors.ts'
import type { Project, Workspace } from './types.ts'

/** 单次启动端口冲突时默认的最大重试次数 */
export const DEFAULT_PORT_RETRIES = 3
/** `preferred` 端口向上顺延的最大跨度 */
export const PREFERRED_SCAN_SPAN = 100

// ---------------------------------------------------------------------------
// 物理探测
// ---------------------------------------------------------------------------

/**
 * 探测端口是否空闲：双栈（node 默认）、`127.0.0.1`、`::1` 都必须可绑定。
 * 系统不支持某地址族（EAFNOSUPPORT / EADDRNOTAVAIL）时跳过该栈；EADDRINUSE / EACCES 视为被占用。
 */
export async function isPortFreeMultiStack(port: number): Promise<boolean> {
  const probe = (host?: string): Promise<'free' | 'taken' | 'skip'> =>
    new Promise(resolve => {
      const server = createServer()
      server.once('error', error => {
        const code = (error as NodeJS.ErrnoException).code
        resolve(code === 'EADDRINUSE' || code === 'EACCES' ? 'taken' : 'skip')
      })
      server.once('listening', () => server.close(() => resolve('free')))
      try {
        if (host) {
          server.listen({ port, host, exclusive: true })
        } else {
          server.listen({ port, exclusive: true })
        }
      } catch {
        resolve('skip')
      }
    })
  const results = [await probe(), await probe('127.0.0.1'), await probe('::1')]
  return results.every(result => result !== 'taken')
}

// ---------------------------------------------------------------------------
// 端口分配
// ---------------------------------------------------------------------------

export type PortSource = 'fixed' | 'preferred' | 'range'

export interface PortAssignment {
  projectId: string
  port: number
  source: PortSource
  /** 声明的首选值（fixed 为固定值、range 为区间起点） */
  preferred: number
}

export interface AllocationOptions {
  /** 物理探测函数（注入便于测试）；返回 true 表示空闲 */
  probe?: (port: number) => Promise<boolean>
  /** 重试时保留的已分配端口（projectId → port，仅 fixed 工程） */
  reserved?: Map<string, number>
}

function rolePriority(project: Project): number {
  const role = project.runtime?.role
  return role === 'master' ? 0 : role === 'micro' ? 1 : 2
}

function sortProjects(projects: Project[]): Project[] {
  return [...projects].sort((a, b) => rolePriority(a) - rolePriority(b) || a.qualifiedId.localeCompare(b.qualifiedId))
}

/**
 * 为本次 dev 会话分配全部端口（两阶段），失败抛 `PORT_CONFLICT` / `PORT_EXHAUSTED`。
 *
 * 1. `fixed`：先校验并保留（避免被其他工程的顺延扫描抢走）；被占用 → `PORT_CONFLICT`（不重试）
 * 2. `preferred` 第一轮：首选值空闲且未保留 → 直接分配
 * 3. `range`：区间内第一个空闲且未保留的端口
 * 4. `preferred` 第二轮：被占的工程从首选值向上扫描（≤ +100）
 */
export async function allocatePorts(
  projects: Project[],
  options: AllocationOptions = {},
): Promise<Map<string, PortAssignment>> {
  const probe = options.probe ?? isPortFreeMultiStack
  const assignments = new Map<string, PortAssignment>()
  const used = new Set<number>()

  // 0) 重试时保留的 fixed 工程
  if (options.reserved) {
    for (const [projectId, port] of options.reserved) {
      assignments.set(projectId, { projectId, port, source: 'fixed', preferred: port })
      used.add(port)
    }
  }

  const candidates = sortProjects(projects).filter(project => project.runtime?.port)
  const pending = candidates.filter(project => !assignments.has(project.qualifiedId))

  // 1) fixed
  for (const project of pending) {
    const config = project.runtime?.port
    if (!config || !('fixed' in config)) {
      continue
    }
    const port = config.fixed
    if (used.has(port) || !(await probe(port))) {
      throw new ExecutionError(
        'PORT_CONFLICT',
        `工程 ${project.qualifiedId} 的固定端口 ${port} 已被占用（fixed 端口不会自动顺延；请释放该端口或改用 preferred/range）`,
      )
    }
    assignments.set(project.qualifiedId, { projectId: project.qualifiedId, port, source: 'fixed', preferred: port })
    used.add(port)
  }

  // 2) preferred 第一轮：首选空闲即保留
  for (const project of pending) {
    const config = project.runtime?.port
    if (!config || !('preferred' in config) || assignments.has(project.qualifiedId)) {
      continue
    }
    const preferred = config.preferred
    if (preferred >= 1 && preferred <= 65535 && !used.has(preferred) && (await probe(preferred))) {
      assignments.set(project.qualifiedId, { projectId: project.qualifiedId, port: preferred, source: 'preferred', preferred })
      used.add(preferred)
    }
  }

  // 3) range：区间内取第一个空闲
  for (const project of pending) {
    const config = project.runtime?.port
    if (!config || !('range' in config) || assignments.has(project.qualifiedId)) {
      continue
    }
    const [start, end] = config.range
    let found: number | null = null
    for (let port = start; port <= end; port += 1) {
      if (!used.has(port) && (await probe(port))) {
        found = port
        break
      }
    }
    if (found === null) {
      throw new ExecutionError(
        'PORT_EXHAUSTED',
        `工程 ${project.qualifiedId} 的端口区间 ${start}-${end} 内没有可用端口`,
      )
    }
    assignments.set(project.qualifiedId, { projectId: project.qualifiedId, port: found, source: 'range', preferred: start })
    used.add(found)
  }

  // 4) preferred 第二轮：被占的从首选值向上顺延
  for (const project of pending) {
    const config = project.runtime?.port
    if (!config || !('preferred' in config) || assignments.has(project.qualifiedId)) {
      continue
    }
    const preferred = config.preferred
    let found: number | null = null
    const end = Math.min(preferred + PREFERRED_SCAN_SPAN, 65535)
    for (let port = preferred; port <= end; port += 1) {
      if (!used.has(port) && (await probe(port))) {
        found = port
        break
      }
    }
    if (found === null) {
      throw new ExecutionError(
        'PORT_EXHAUSTED',
        `工程 ${project.qualifiedId} 在端口 ${preferred}-${end} 内没有可用端口（preferred 已占满）`,
      )
    }
    assignments.set(project.qualifiedId, { projectId: project.qualifiedId, port: found, source: 'preferred', preferred })
    used.add(found)
  }

  return assignments
}

// ---------------------------------------------------------------------------
// ORKIT_SERVICES
// ---------------------------------------------------------------------------

/** `ORKIT_SERVICES` 中单个工程的值结构 */
export interface DevServiceEnvEntry {
  port: number
  role: DevRole
  entryPrefix?: string
  entryPath?: string
  entryUrl?: string
}

export interface BuiltDevServices {
  services: DevService[]
  env: Record<string, DevServiceEnvEntry>
  /** 注入子进程的 `ORKIT_SERVICES` 字符串 */
  envJson: string
}

/**
 * 根据端口分配结果生成服务清单与 `ORKIT_SERVICES`。
 *
 * - master/service：entryUrl = `http://127.0.0.1:<自身端口><basePath>`；
 * - micro：entryUrl = `http://127.0.0.1:<入口工程端口><entryPath>`（入口工程未分配端口时为 null）。
 */
export function buildDevServices(
  workspace: Workspace,
  assignments: Map<string, PortAssignment>,
  projects: Project[],
): BuiltDevServices {
  const services: DevService[] = []
  const env: Record<string, DevServiceEnvEntry> = {}

  for (const project of projects) {
    const assignment = assignments.get(project.qualifiedId)
    if (!assignment) {
      continue
    }
    const runtime = project.runtime
    const role: DevRole = runtime?.role === 'master' || runtime?.role === 'micro' ? runtime.role : 'service'
    let entryUrl: string | null = null
    if (role === 'micro') {
      const entry = resolveEntryProject(workspace, project)
      const entryPort = entry ? assignments.get(entry.qualifiedId)?.port : undefined
      if (entry && entryPort !== undefined && runtime?.entryPath) {
        entryUrl = `http://127.0.0.1:${entryPort}${runtime.entryPath}`
      }
    } else {
      entryUrl = `http://127.0.0.1:${assignment.port}${runtime?.basePath ?? ''}`
    }

    services.push({
      projectId: project.qualifiedId,
      port: assignment.port,
      role,
      entryPrefix: runtime?.entryPrefix ?? null,
      entryPath: runtime?.entryPath ?? null,
      entryUrl,
    })

    const record: DevServiceEnvEntry = { port: assignment.port, role }
    if (runtime?.entryPrefix) {
      record.entryPrefix = runtime.entryPrefix
    }
    if (runtime?.entryPath) {
      record.entryPath = runtime.entryPath
    }
    if (entryUrl) {
      record.entryUrl = entryUrl
    }
    env[project.qualifiedId] = record
  }

  return { services, env, envJson: JSON.stringify(env) }
}

// ---------------------------------------------------------------------------
// 启动期端口冲突判定
// ---------------------------------------------------------------------------

export interface ConflictSignals {
  /** orkit 分配给失败工程的端口 */
  allocatedPort: number
  /** 我们 spawn 的子进程 pid（detached → 同时是进程组 id） */
  childPgid: number | null
  /** 当前监听该端口的进程 pid（lsof；无监听为 null） */
  listenerPid: number | null
  /** 监听者进程的 pgid（ps；未知为 null） */
  listenerPgid: number | null
  /** 子进程最近输出（stderr/stdout 尾部） */
  stderrTail: string
}

const ADDRESS_IN_USE_PATTERN = /EADDRINUSE|address already in use|port\s+\d+\s+is already in use|BindException/i

/**
 * 判定启动失败是否由端口被外部进程占用引起（纯函数）。
 *
 * 1. 分配端口正被**本进程组之外**的进程监听 → 冲突；
 * 2. 子进程输出匹配典型错误（EADDRINUSE / already in use / BindException）→ 冲突；
 * 3. 端口空闲且无错误特征 → 不是端口冲突（交给调用方按普通启动失败处理）。
 */
export function detectPortConflict(signals: ConflictSignals): boolean {
  const { listenerPid, listenerPgid, childPgid } = signals
  if (listenerPid !== null && listenerPgid !== null && childPgid !== null && listenerPgid !== childPgid) {
    return true
  }
  return ADDRESS_IN_USE_PATTERN.test(signals.stderrTail)
}

/** 查询某端口当前的 TCP 监听者 pid（lsof；无监听或 lsof 不可用返回 null）。 */
export function findListenerPid(port: number): number | null {
  try {
    const result = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    if (result.status !== 0 || !result.stdout) {
      return null
    }
    for (const line of result.stdout.split('\n')) {
      const pid = Number(line.trim())
      if (Number.isInteger(pid) && pid > 0) {
        return pid
      }
    }
    return null
  } catch {
    return null
  }
}

/** 查询进程的进程组 id（`ps -o pgid=`；失败返回 null）。 */
export function processGroupOf(pid: number): number | null {
  try {
    const result = spawnSync('ps', ['-o', 'pgid=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    if (result.status !== 0 || !result.stdout) {
      return null
    }
    const pgid = Number(result.stdout.trim())
    return Number.isInteger(pgid) && pgid > 0 ? pgid : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// 地址表入口
// ---------------------------------------------------------------------------

export interface EntryAddress {
  /** 浏览器入口地址；无法确定时为 null */
  url: string | null
  /** 入口工程（仅微应用有） */
  entryProject: Project | null
  /** 微应用是否配置了入口工程但拿不到端口 */
  reason?: 'ENTRY_PROJECT_MISSING' | 'ENTRY_PORT_UNAVAILABLE'
}

/**
 * 计算地址表里的「浏览器入口」。
 *
 * - role=master：`http://127.0.0.1:<自身端口><basePath>`；
 * - role=micro：`http://127.0.0.1:<入口工程端口><entryPath>`（不是微应用直连端口）；
 * - 普通服务：`http://127.0.0.1:<自身端口><basePath>`。
 *
 * @param portOf 按工程查当前端口（分配结果 / 运行中的实例）
 */
export function buildEntryAddress(
  workspace: Workspace,
  project: Project,
  portOf: (target: Project) => number | null,
): EntryAddress {
  const runtime = project.runtime
  if (runtime?.role === 'micro') {
    const entryProject = resolveEntryProject(workspace, project)
    if (!entryProject) {
      return { url: null, entryProject: null, reason: 'ENTRY_PROJECT_MISSING' }
    }
    const entryPort = portOf(entryProject)
    if (entryPort === null || !runtime.entryPath) {
      return { url: null, entryProject, reason: 'ENTRY_PORT_UNAVAILABLE' }
    }
    return { url: `http://127.0.0.1:${entryPort}${runtime.entryPath}`, entryProject }
  }

  const ownPort = portOf(project)
  if (ownPort === null) {
    return { url: null, entryProject: null }
  }
  const basePath = runtime?.basePath ?? ''
  return { url: `http://127.0.0.1:${ownPort}${basePath}`, entryProject: null }
}

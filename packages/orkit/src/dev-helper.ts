/**
 * 原生微前端 dev helper（子路径导出 `orkit/dev`）。
 *
 * 设计边界（0.3.0）：
 * - 只读 `orkit dev` 注入的环境变量 `PORT` / `ORKIT_SERVICES`；不读端口注册表、
 *   不加载任何配置文件、不实现 micro-devkit 的旧函数（不是兼容层）。
 * - 纯函数 + 无第三方依赖；可在 vite.config.ts、webpack 配置或任意 Node 脚本里使用。
 * - 未通过 `orkit dev` 启动时（无环境变量）全部安全降级：`devPort()` 返回 undefined、
 *   `devServices()` 返回 []、`createDevProxies()` 返回 {}，应用回退到自身默认端口。
 */

/** 工程在 dev 会话中的角色：master = 微前端基座；micro = 微应用；service = 普通服务。 */
export type DevRole = 'master' | 'micro' | 'service'

/** `ORKIT_SERVICES` 解析后的单条服务描述。 */
export interface DevService {
  /** 全限定工程 id，如 `self/web` */
  projectId: string
  /** orkit 分配的端口 */
  port: number
  /** 角色；未声明时为 service */
  role: DevRole
  /** 微应用的同源入口前缀（Vite base / 代理前缀），如 `/web-admin` */
  entryPrefix: string | null
  /** 微应用的浏览器入口路由（qiankun activeRule），如 `/admin` */
  entryPath: string | null
  /** 浏览器入口 URL（微应用 = 基座端口 + entryPath；其他 = 自身端口 + basePath） */
  entryUrl: string | null
}

/** 与 vite `server.proxy` 兼容的最小代理项结构。 */
export interface DevProxyOptions {
  target: string
  changeOrigin: boolean
  ws: boolean
}

/** orkit 注入的 `ORKIT_SERVICES` 值结构（key 为全限定工程 id）。 */
interface DevServicePayload {
  port?: unknown
  role?: unknown
  entryPrefix?: unknown
  entryPath?: unknown
  entryUrl?: unknown
}

/** 解析 `ORKIT_SERVICES` 原始字符串；缺失/损坏/条目非法时安全跳过，不抛错。 */
export function parseDevServices(raw: string | undefined): DevService[] {
  if (!raw) {
    return []
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return []
  }
  const services: DevService[] = []
  for (const [projectId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      continue
    }
    const payload = value as DevServicePayload
    if (typeof payload.port !== 'number' || !Number.isInteger(payload.port) || payload.port < 1 || payload.port > 65535) {
      continue
    }
    const role: DevRole = payload.role === 'master' || payload.role === 'micro' ? payload.role : 'service'
    services.push({
      projectId,
      port: payload.port,
      role,
      entryPrefix: typeof payload.entryPrefix === 'string' ? payload.entryPrefix : null,
      entryPath: typeof payload.entryPath === 'string' ? payload.entryPath : null,
      entryUrl: typeof payload.entryUrl === 'string' ? payload.entryUrl : null,
    })
  }
  return services
}

/** 当前进程是否运行在 `orkit dev` 会话中。 */
export function isOrkitDev(env: NodeJS.ProcessEnv = process.env): boolean {
  return typeof env.ORKIT_SERVICES === 'string' && env.ORKIT_SERVICES.length > 0
}

/**
 * 当前进程被分配到的端口（读取 `PORT`，回退 `ORKIT_PORT`）。
 * 未在 `orkit dev` 下启动或值非法时返回 undefined，调用方应回退到自身默认端口。
 */
export function devPort(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const raw = env.PORT ?? env.ORKIT_PORT
  if (!raw) {
    return undefined
  }
  const port = Number(raw)
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : undefined
}

/** 本次 dev 会话的全部服务列表（解析 `ORKIT_SERVICES`）。 */
export function devServices(): DevService[] {
  return parseDevServices(process.env.ORKIT_SERVICES)
}

/**
 * 按工程短名 / 全限定 id / 角色查找服务。
 *
 * 解析顺序：全限定 id 精确匹配 → 短名（`projectId` 最后一段）唯一匹配 → 角色匹配（`master` 唯一；
 * `micro`/`service` 有多个时返回第一个）。
 */
export function devService(idOrRole: string, services: DevService[] = devServices()): DevService | undefined {
  const exact = services.find(service => service.projectId === idOrRole)
  if (exact) {
    return exact
  }
  const byShort = services.filter(service => service.projectId.split('/').pop() === idOrRole)
  if (byShort.length === 1) {
    return byShort[0]
  }
  if (idOrRole === 'master' || idOrRole === 'micro' || idOrRole === 'service') {
    return services.find(service => service.role === idOrRole)
  }
  return undefined
}

/**
 * 生成微应用同源代理（可直接展开进 vite `server.proxy`）。
 *
 * 只包含 `role=micro` 且声明了 `entryPrefix` 的工程：key 为 entry 前缀，target 为
 * `http://127.0.0.1:<port>`（端口在 spawn 前已确定，静态 target 即可）。
 */
export function createDevProxies(
  services: DevService[] = devServices(),
  options: { changeOrigin?: boolean; ws?: boolean } = {},
): Record<string, DevProxyOptions> {
  const proxies: Record<string, DevProxyOptions> = {}
  for (const service of services) {
    if (service.role !== 'micro' || !service.entryPrefix) {
      continue
    }
    proxies[service.entryPrefix] = {
      target: `http://127.0.0.1:${service.port}`,
      changeOrigin: options.changeOrigin ?? true,
      ws: options.ws ?? true,
    }
  }
  return proxies
}

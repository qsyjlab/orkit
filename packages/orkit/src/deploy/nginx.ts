/**
 * nginx 配置渲染（P0-5）：由原生 `orkit.config.ts` 的微前端角色/入口/webDir 与顶层 `nginx` 参数
 * 生成同源部署的 server 配置（渲染布局与 micro-devkit devkit-nginx 的历史输出对齐）。
 *
 * 布局对应关系（与 release 策略配合）：
 *   versioned  产物在 `<webRoot>/<webDir>/<版本>/`，经 `current` 软链指向当前版本 → 配置与 entry 前缀不变；
 *   flat       产物直接落 `<webRoot>/<webDir>/`（覆盖式部署）。
 *
 * 生成内容：
 *   - API 反向代理：`apiPrefix`（默认 /api，转发时移除前缀）→ apiUpstream；`directProxyPrefixes` 原样透传；
 *   - WebSocket：`websocketRoutes`（Upgrade/Connection、长连接超时、默认 access_log off、stripPrefix 默认 true）；
 *   - 基座（role=master）：server root 指向 `<webRoot>/<webDir>[/current]`，SPA history 回退 /index.html，index no-cache；
 *   - 微应用（role=micro）：`location ^~ <entryPrefix>/` + alias + SPA 回退；entry HTML no-cache；
 *   - 静态资源长缓存（仅命中带 hash 的产物；微应用 ^~ 前缀优先于此正则）。
 */
import { toLocalDateTimeString } from '../time.ts'
import { ConfigError } from '../errors.ts'
import type { Workspace } from '../types.ts'

export interface NginxRenderOptions {
  /** 服务器上静态资源根目录（绝对路径）；默认取配置 nginx.webRoot */
  webRoot?: string
  /** 归档布局：flat 直接目录；versioned 经 current 软链；默认取工作区 release.layout */
  layout?: 'flat' | 'versioned'
  /** 监听端口；默认取配置 nginx.listen，再默认 80 */
  listen?: number
  /** server_name；默认取配置 nginx.serverName，再默认 `_` */
  serverName?: string
  /** 生成时间（ISO）；默认当前时间（测试可注入） */
  generatedAt?: string
}

function locationPrefix(value: string): string {
  return `/${value.replace(/^\/+|\/+$/g, '')}/`
}

function appendProxyHeaders(lines: string[], readTimeoutSeconds: number): void {
  lines.push('        proxy_http_version 1.1;')
  lines.push('        proxy_set_header Host $host;')
  lines.push('        proxy_set_header X-Real-IP $remote_addr;')
  lines.push('        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;')
  lines.push('        proxy_set_header X-Forwarded-Proto $scheme;')
  lines.push('        proxy_buffering off;')
  lines.push('        proxy_request_buffering off;')
  lines.push('        proxy_connect_timeout 30s;')
  lines.push(`        proxy_send_timeout ${readTimeoutSeconds}s;`)
  lines.push(`        proxy_read_timeout ${readTimeoutSeconds}s;`)
}

/** 归一化拼接配置内路径（posix 分隔，去多余斜杠） */
function p(...parts: string[]): string {
  return parts
    .map((part, index) => (index === 0 ? part.replace(/\/+$/, '') : part.replace(/^\/+|\/+$/g, '')))
    .filter(part => part !== '')
    .join('/')
}

/** 生成 nginx server 配置（纯函数，便于单测）。 */
export function renderNginxConf(workspace: Workspace, options: NginxRenderOptions = {}): string {
  const nginx = workspace.nginx
  const webRoot = options.webRoot ?? nginx?.webRoot
  if (!webRoot) {
    throw new ConfigError('缺少 nginx.webRoot', [
      {
        path: 'nginx.webRoot',
        code: 'NGINX_CONFIG',
        message: '请在 orkit.config.ts 配置 nginx.webRoot（服务器静态资源根目录），或使用 --web-root 指定',
      },
    ])
  }
  const layout = options.layout ?? workspace.releaseDefaults.layout
  const versioned = layout === 'versioned'
  const listen = options.listen ?? nginx?.listen ?? 80
  const serverName = options.serverName ?? nginx?.serverName ?? '_'
  const generatedAt = options.generatedAt ?? toLocalDateTimeString()

  const dirOf = (webDir?: string): string => p(webRoot, webDir ?? '', versioned ? 'current' : '') + '/'

  const lines: string[] = []
  lines.push(`# 由 orkit nginx 自动生成于 ${generatedAt}`)
  lines.push(`# 布局: ${layout}${versioned ? '（发布/回滚 = 切换各目录下的 current 软链，本文件与 entry 前缀不变）' : '（覆盖式部署）'}`)
  lines.push('# 重新生成: orkit nginx（参数见 --help）。请勿手工改写本文件的生成段。')
  lines.push('server {')
  lines.push(`    listen ${listen};`)
  lines.push(`    server_name ${serverName};`)

  // ==================== 后端 API ====================
  const upstream = nginx?.apiUpstream?.replace(/\/+$/, '')
  if (upstream) {
    const apiPrefix = locationPrefix(nginx?.apiPrefix ?? '/api')
    const readTimeoutSeconds = nginx?.proxyReadTimeoutSeconds ?? 600
    lines.push(`    client_max_body_size ${nginx?.clientMaxBodySize ?? '100m'};`)
    lines.push('')
    lines.push(`    # 前端统一 API 前缀：${apiPrefix}，转发时移除该前缀`)
    lines.push(`    location ^~ ${apiPrefix} {`)
    lines.push(`        proxy_pass ${upstream}/;`)
    appendProxyHeaders(lines, readTimeoutSeconds)
    lines.push('    }')

    for (const directPrefix of nginx?.directProxyPrefixes ?? []) {
      const prefix = locationPrefix(directPrefix)
      lines.push('')
      lines.push(`    # 对外后端入口：保留 ${prefix} 原始路径`)
      lines.push(`    location ^~ ${prefix} {`)
      lines.push(`        proxy_pass ${upstream};`)
      appendProxyHeaders(lines, readTimeoutSeconds)
      lines.push('    }')
    }
  }

  // ==================== WebSocket 长连接 ====================
  for (const route of nginx?.websocketRoutes ?? []) {
    const prefix = locationPrefix(route.path)
    const strip = route.stripPrefix ?? true
    const target = `${route.upstream.replace(/\/+$/, '')}${strip ? '/' : ''}`
    const readTimeoutSeconds = route.readTimeoutSeconds ?? 3600
    lines.push('')
    lines.push(`    # WebSocket：${prefix} → ${route.upstream}${strip ? '（剥离前缀）' : '（保留原始路径）'}`)
    lines.push(`    location ^~ ${prefix} {`)
    lines.push(`        proxy_pass ${target};`)
    appendProxyHeaders(lines, readTimeoutSeconds)
    lines.push('        proxy_set_header Upgrade $http_upgrade;')
    lines.push('        proxy_set_header Connection "upgrade";')
    lines.push('        proxy_buffering off;')
    if (route.accessLog !== true) {
      lines.push('        access_log off;')
    }
    lines.push('    }')
  }

  // ==================== 基座（浏览器入口） ====================
  const master = workspace.projects.find(project => project.runtime?.role === 'master')
  if (!master) {
    throw new ConfigError('生成 nginx 配置需要微前端基座', [
      {
        path: 'projects',
        code: 'MICRO_MASTER_MISSING',
        message: '没有 runtime.role=master 的工程；请先配置基座（以及用 runtime.webDir 指定静态目录）',
      },
    ])
  }
  const masterWebDir = master.runtime?.webDir ?? master.id
  if (!master.runtime?.webDir) {
    lines.push(`    # NOTE: 基座工程 "${master.id}" 未配置 runtime.webDir，已用工程 id "${master.id}" 作为目录名`)
  }
  lines.push('')
  lines.push(`    # 主应用（基座）：${master.id}`)
  lines.push(`    root ${p(webRoot, masterWebDir, versioned ? 'current' : '')};`)
  lines.push('    location / {')
  lines.push('        try_files $uri $uri/ /index.html;')
  lines.push('    }')
  lines.push('    location = /index.html {')
  lines.push('        add_header Cache-Control "no-cache";')
  lines.push('    }')

  // ==================== 微前端（同源前缀） ====================
  const micros = workspace.projects.filter(project => project.runtime?.role === 'micro')
  for (const micro of micros) {
    const runtime = micro.runtime
    const prefix = runtime?.entryPrefix
    if (!prefix) {
      continue
    }
    lines.push('')
    if (!runtime?.webDir) {
      lines.push(`    # NOTE: 微应用 "${micro.id}" 未配置 runtime.webDir，已跳过其 location 规则`)
      continue
    }
    lines.push(`    # 微前端：${micro.id}（${prefix}/ → ${runtime.webDir}${versioned ? '/current' : ''}）`)
    lines.push(`    location ^~ ${prefix}/ {`)
    lines.push(`        alias ${dirOf(runtime.webDir)};`)
    lines.push(`        try_files $uri $uri/ ${prefix}/index.html;`)
    lines.push('    }')
    lines.push(`    location = ${prefix}/index.html {`)
    lines.push(`        alias ${dirOf(runtime.webDir)}index.html;`)
    lines.push('        add_header Cache-Control "no-cache";')
    lines.push('    }')
  }

  // ==================== 静态资源长缓存 ====================
  lines.push('')
  lines.push('    # 静态资源长缓存（仅对文件名带 hash 的产物安全；微前端 ^~ 前缀优先于此正则）')
  lines.push('    location ~* \\.(?:js|css|woff2?|ttf|png|jpe?g|gif|svg|ico|webp)$ {')
  lines.push('        expires 30d;')
  lines.push('        add_header Cache-Control "public, immutable";')
  lines.push('    }')

  lines.push('}')
  return lines.join('\n') + '\n'
}

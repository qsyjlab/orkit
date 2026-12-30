/**
 * `orkit nginx`：按原生微前端配置生成 nginx server 配置（P0-5）。
 *
 * 用法：
 *   orkit nginx [--web-root <abs>] [--layout flat|versioned] [--listen <port>]
 *                [--server-name <name>] [--out <path>] [--stdout]
 *
 * - 默认读取工作区 `orkit.config.ts` 的顶层 `nginx` 段与 `release.layout`，写出 `deploy/nginx.conf`（相对工作区根）；
 * - `--stdout` 只打印到标准输出、不写文件（便于与 micro-devkit devkit-nginx 输出对照或经管道处理）；
 * - CLI 参数逐项覆盖配置：`--web-root`、`--layout`、`--listen`、`--server-name`、`--out`；
 * - 只读工作区配置与状态，不修改其它文件。
 */
import fs from 'node:fs'
import path from 'node:path'

import { loadWorkspace } from '../config.ts'
import { ConfigError } from '../errors.ts'
import { ensureDir } from '../fs-utils.ts'
import { renderNginxConf } from '../deploy/nginx.ts'
import type { CommandContext, CommandResult } from '../context.ts'

export interface NginxOptions {
  /** 输出路径（相对工作区根，默认 deploy/nginx.conf） */
  out?: string
  /** 只打印到 stdout，不写文件 */
  stdout: boolean
  /** 覆盖 nginx.webRoot */
  webRoot?: string
  /** 覆盖 release.layout */
  layout?: 'flat' | 'versioned'
  /** 覆盖 nginx.listen */
  listen?: number
  /** 覆盖 nginx.serverName */
  serverName?: string
}

export async function nginxCommand(context: CommandContext, options: NginxOptions): Promise<CommandResult> {
  const workspace = await loadWorkspace(context.cwd)

  // --stdout 时 stdout 只能有配置内容；告警/提示走 stderr
  for (const warning of workspace.warnings) {
    context.logger.warn(warning)
  }

  const webRoot = options.webRoot ?? workspace.nginx?.webRoot
  if (!webRoot) {
    throw new ConfigError('缺少 nginx.webRoot', [
      {
        path: 'nginx.webRoot',
        code: 'NGINX_CONFIG',
        message: '请在 orkit.config.ts 的 nginx 段配置 webRoot（服务器静态资源根目录），或用 --web-root 指定',
      },
    ])
  }
  if (!path.isAbsolute(webRoot) || webRoot.split('/').includes('..')) {
    throw new ConfigError('nginx.webRoot 非法', [
      { path: 'nginx.webRoot', code: 'NGINX_CONFIG', message: `webRoot 必须是服务器上的绝对路径且不含 ..：${webRoot}` },
    ])
  }

  const layout = options.layout ?? workspace.releaseDefaults.layout
  const conf = renderNginxConf(workspace, {
    webRoot,
    layout,
    listen: options.listen,
    serverName: options.serverName,
  })

  if (options.stdout) {
    process.stdout.write(conf)
    return {
      ok: true,
      exitCode: 0,
      streamed: true,
      data: { stdout: true, layout, webRoot },
    }
  }

  const outRel = options.out ?? 'deploy/nginx.conf'
  const outAbs = path.resolve(workspace.root, outRel)
  ensureDir(path.dirname(outAbs))
  fs.writeFileSync(outAbs, conf)

  const data = {
    stdout: false,
    out: outRel,
    outPath: outAbs,
    layout,
    webRoot,
    listen: options.listen ?? workspace.nginx?.listen ?? 80,
    serverName: options.serverName ?? workspace.nginx?.serverName ?? '_',
    microApps: workspace.projects.filter(project => project.runtime?.role === 'micro').length,
  }

  if (!context.json) {
    context.logger.success(`nginx 配置已生成: ${outRel}（layout=${layout}，webRoot=${webRoot}）`)
    context.logger.info('请同步到服务器后执行 nginx -t 校验并 reload；versioned 布局回滚 = 切换 current 软链')
  }

  return { ok: true, exitCode: 0, data }
}

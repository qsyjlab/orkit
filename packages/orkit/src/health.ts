/**
 * 工程健康检查（dev 前台会话与 start 后台常驻共用）。
 */
import { spawn } from 'node:child_process'
import net from 'node:net'

import { ConfigError, ExecutionError } from './errors.ts'
import type { Logger } from './output.ts'
import type { Project } from './types.ts'

export interface WaitHealthOptions {
  /** 进程是否仍存活（dev 传子进程退出检测；start 传 pid 存活检测） */
  isAlive: () => boolean
  /** 只等待端口可连，不做健康检查 */
  noHealth?: boolean
  logger?: Logger
  /** 健康检查节奏覆盖（默认取 runtime.healthPolicy 或 500ms / 30000ms） */
  intervalMs?: number
  timeoutMs?: number
}

/** 等待工程健康：轮询 http / tcp / exec（或仅端口可连），超时或进程退出抛 ExecutionError。 */
export async function waitForProjectHealth(
  project: Project,
  port: number | null,
  options: WaitHealthOptions,
): Promise<void> {
  const policy = project.runtime?.healthPolicy ?? {}
  const timeoutMs = options.timeoutMs ?? policy.timeoutMs ?? 30000
  const intervalMs = options.intervalMs ?? policy.intervalMs ?? 500
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    if (!options.isAlive()) {
      throw new ExecutionError(
        'DEV_EXITED',
        `工程 ${project.qualifiedId} 进程在健康检查通过前退出`,
      )
    }
    if (await probeProject(project, port, options.noHealth === true)) {
      return
    }
    await sleep(intervalMs)
  }

  options.logger?.warn(`${project.qualifiedId} 在 ${timeoutMs}ms 内未通过健康检查`)
  throw new ExecutionError(
    'HEALTH_TIMEOUT',
    `工程 ${project.qualifiedId} 健康检查超时（${timeoutMs}ms）`,
  )
}

async function probeProject(project: Project, port: number | null, noHealth: boolean): Promise<boolean> {
  const health = project.runtime?.health

  if (noHealth || !health) {
    return port ? canConnect(port) : true
  }

  if ('http' in health) {
    const url = health.http.startsWith('http')
      ? health.http
      : port
        ? `http://127.0.0.1:${port}${health.http}`
        : null
    if (!url) {
      throw new ConfigError('健康检查配置无效', [
        {
          path: `projects.${project.qualifiedId}.runtime.health.http`,
          code: 'HEALTH_INVALID',
          message: '未分配端口时 health.http 必须是绝对 URL',
        },
      ])
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) })
      if (typeof health.expectStatus === 'number') {
        return response.status === health.expectStatus
      }
      return response.status >= 200 && response.status < 400
    } catch {
      return false
    }
  }

  if ('tcp' in health) {
    return canConnect(health.tcp)
  }

  return runHealthCommand(project, health.exec)
}

function runHealthCommand(project: Project, command: string): Promise<boolean> {
  return new Promise(resolve => {
    const child = spawn(command, {
      cwd: project.absRoot,
      shell: true,
      stdio: 'ignore',
      timeout: 5000,
    })
    child.on('error', () => resolve(false))
    child.on('close', code => resolve(code === 0))
  })
}

function canConnect(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: '127.0.0.1' })
    const finish = (result: boolean): void => {
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(500)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

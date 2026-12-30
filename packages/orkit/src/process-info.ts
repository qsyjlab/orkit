/**
 * 进程信息采样与实例身份校验（start / stop / restart / status 共用）。
 *
 * `stop` 的安全基线：pid 存活 + 启动时间（ps lstart）+ 命令行（ps command）与实例记录一致才动手；
 * 不一致说明 pid 已被复用（或记录过期），默认拒绝并提示 `--force`，避免误杀无关进程。
 */
import { spawnSync } from 'node:child_process'

import { isProcessAlive } from './lock.ts'
import type { InstanceRecord } from './types.ts'

export interface ProcessInfo {
  /** 进程是否存活（kill 0 探测） */
  alive: boolean
  /** 进程组 id；采样失败为 null */
  pgid: number | null
  /** 进程启动时间原文（ps lstart，如 `Mon Dec 22 10:00:00 2026`）；采样失败为 null */
  lstart: string | null
  /** 进程完整命令行（ps command）；采样失败为 null */
  command: string | null
}

/** 采样指定 pid 的进程信息（LC_ALL=C 保证 ps 输出格式稳定）。 */
export function sampleProcess(pid: number | null): ProcessInfo {
  if (pid === null || !Number.isInteger(pid) || pid <= 0 || !isProcessAlive(pid)) {
    return { alive: false, pgid: null, lstart: null, command: null }
  }
  try {
    const result = spawnSync('ps', ['-o', 'pgid=,lstart=,command=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
    })
    if (result.status === 0 && result.stdout) {
      const line = result.stdout.trim()
      const match = /^(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/.exec(line)
      if (match) {
        return { alive: true, pgid: Number(match[1]), lstart: match[2], command: match[3] }
      }
    }
  } catch {
    // ps 不可用：降级为仅存活判定
  }
  return { alive: true, pgid: null, lstart: null, command: null }
}

export type InstanceVerdict = 'active' | 'exited' | 'mismatch'

export interface InstanceCheck {
  verdict: InstanceVerdict
  info: ProcessInfo
  reason?: string
}

/**
 * 校验实例记录对应的进程是否仍是"同一个进程"（纯函数，便于测试）。
 *
 * - pid 不存在 → exited（可清理陈旧记录）
 * - lstart / command 任一与记录不符 → mismatch（pid 复用，拒绝信号，需 --force）
 * - `--force` 时跳过身份比对（仅确认存活）
 */
export function evaluateInstance(
  record: Pick<InstanceRecord, 'pid' | 'psLstart' | 'psCommand'>,
  info: ProcessInfo,
  force: boolean,
): InstanceCheck {
  if (record.pid === null || !info.alive) {
    return { verdict: 'exited', info }
  }
  if (force) {
    return { verdict: 'active', info }
  }
  if (record.psLstart && info.lstart && record.psLstart !== info.lstart) {
    return { verdict: 'mismatch', info, reason: '进程启动时间与记录不一致（pid 可能已被复用）' }
  }
  if (record.psCommand && info.command && record.psCommand !== info.command) {
    return { verdict: 'mismatch', info, reason: '进程命令行与记录不一致（pid 可能已被复用）' }
  }
  return { verdict: 'active', info }
}

/** 向进程组（pgid）发信号；失败回退到单个 pid。 */
export function signalGroupOrPid(pid: number, pgid: number | null, signal: NodeJS.Signals): void {
  if (pgid !== null && pgid > 1) {
    try {
      process.kill(-pgid, signal)
      return
    } catch {
      // 回退到单 pid
    }
  }
  try {
    process.kill(pid, signal)
  } catch {
    // 已退出
  }
}

/** 轮询等待进程退出；返回是否已退出。 */
export async function waitForProcessExit(pid: number, timeoutMs: number, intervalMs = 100): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return true
    }
    await new Promise<void>(resolve => setTimeout(resolve, intervalMs))
  }
  return !isProcessAlive(pid)
}

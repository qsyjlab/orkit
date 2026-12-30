import { toLocalDateTimeString } from './time.ts'
import fs from 'node:fs'
import path from 'node:path'

import { ExecutionError } from './errors.ts'

interface LockRecord {
  pid: number
  createdAt: string
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export function readLock(file: string): LockRecord | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<LockRecord>
    if (typeof raw.pid === 'number') {
      return { pid: raw.pid, createdAt: raw.createdAt ?? '' }
    }
  } catch {
    // 损坏的锁按陈旧处理
  }
  return null
}

/** 进程锁：同 key 串行；持有者进程已退出时自动接管。 */
export function acquireLock(file: string): () => void {
  fs.mkdirSync(path.dirname(file), { recursive: true })

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(file, 'wx')
      fs.writeFileSync(fd, `${JSON.stringify({ pid: process.pid, createdAt: toLocalDateTimeString() })}\n`)
      fs.closeSync(fd)
      return () => {
        try {
          const current = readLock(file)
          if (!current || current.pid === process.pid) {
            fs.unlinkSync(file)
          }
        } catch {
          // 已被清理
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error
      }
      const current = readLock(file)
      if (current && isProcessAlive(current.pid)) {
        throw new ExecutionError('LOCKED', `锁被进程 ${current.pid} 持有: ${file}`)
      }
      fs.rmSync(file, { force: true })
    }
  }

  throw new ExecutionError('LOCKED', `无法获取锁: ${file}`)
}

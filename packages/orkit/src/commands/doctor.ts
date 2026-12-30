import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

import { loadWorkspace, resolveVersion } from '../config.ts'
import { UsageError } from '../errors.ts'
import { sha256File } from '../fs-utils.ts'
import { isProcessAlive, readLock } from '../lock.ts'
import { normalizeMode, resolveReleaseRoot } from '../mode.ts'
import { resolveCommand } from '../tasks.ts'
import {
  readInstances,
  readPorts,
  readReleaseManifest,
  stateRoot,
  writeInstances,
  writePorts,
} from '../state.ts'
import type { CommandContext, CommandResult } from '../context.ts'
import type { Workspace } from '../types.ts'

export interface DoctorOptions {
  /** 修复级别；默认 null（只读）。当前只实现 L1。 */
  fix: 'L1' | 'L2' | null
  /** 强制修复；默认 false。Phase 0 仅记录，未使用。 */
  force: boolean
  /** 校验的模式归档；默认 'prod'。 */
  mode?: string
}

interface CheckItem {
  id: string
  level: 'ok' | 'warn' | 'error'
  message: string
  fixable?: boolean
  fixed?: boolean
}

export async function doctorCommand(context: CommandContext, options: DoctorOptions): Promise<CommandResult> {
  if (options.fix === 'L2') {
    throw new UsageError('--fix=L2 在 Phase 0 尚未实现，目前只支持 L1（清理陈旧租约/锁/临时目录）')
  }

  const workspace = await loadWorkspace(context.cwd)
  const mode = normalizeMode(options.mode ?? 'prod')
  const checks: CheckItem[] = []

  checks.push({ id: 'config', level: 'ok', message: `配置可加载: ${workspace.configPath}` })
  for (const warning of workspace.warnings) {
    checks.push({ id: 'config.legacy', level: 'warn', message: warning })
  }

  checkVersions(workspace, checks)
  await checkProjects(context, workspace, checks)
  checkGitignore(workspace, checks)
  await checkPortsAndInstances(context, workspace, checks, options.fix === 'L1')
  checkLocks(context, workspace, checks, options.fix === 'L1')
  checkTmp(context, workspace, checks, options.fix === 'L1')
  checkArchive(context, workspace, mode, checks)

  const issues = checks.filter(check => check.level !== 'ok')
  const errors = issues.filter(check => check.level === 'error')
  const warnings = issues.filter(check => check.level === 'warn')

  const data = {
    healthy: issues.length === 0,
    counts: { ok: checks.length - issues.length, warn: warnings.length, error: errors.length },
    checks,
  }

  if (context.json) {
    return {
      ok: issues.length === 0,
      exitCode: issues.length === 0 ? 0 : 1,
      data,
      error:
        issues.length === 0
          ? undefined
          : { code: 'DOCTOR_ISSUES', message: `发现 ${issues.length} 个问题`, details: checks.filter(check => check.level !== 'ok') },
    }
  }

  for (const check of checks) {
    const mark = check.level === 'ok' ? 'OK  ' : check.level === 'warn' ? 'WARN' : 'ERR '
    context.logger.info(`${mark} ${check.message}${check.fixed ? '（已修复）' : ''}`)
  }
  context.logger.success(
    issues.length === 0
      ? '体检通过'
      : `体检完成: ${errors.length} 个错误 / ${warnings.length} 个警告`,
  )

  return {
    ok: issues.length === 0,
    exitCode: issues.length === 0 ? 0 : 1,
    data,
    error:
      issues.length === 0
        ? undefined
        : { code: 'DOCTOR_ISSUES', message: `发现 ${issues.length} 个问题`, details: issues },
  }
}

function checkVersions(workspace: Workspace, checks: CheckItem[]): void {
  for (const project of workspace.projects) {
    if (!project.release.enabled) {
      continue
    }
    if (!resolveVersion(workspace, project)) {
      checks.push({
        id: `version.${project.qualifiedId}`,
        level: 'warn',
        message: `${project.qualifiedId} 未声明版本；release 会失败（release.version 或 versions.json）`,
      })
    }
  }
}

async function checkProjects(context: CommandContext, workspace: Workspace, checks: CheckItem[]): Promise<void> {
  for (const project of workspace.projects) {
    const command = resolveCommand(project, 'build', 'prod')
    if (!command) {
      checks.push({
        id: `build.${project.qualifiedId}`,
        level: project.release.enabled ? 'error' : 'warn',
        message: `${project.qualifiedId} 没有可用的 build 命令（kind=${project.kind}）`,
      })
    } else {
      checks.push({ id: `build.${project.qualifiedId}`, level: 'ok', message: `${project.qualifiedId} build: ${command}` })
    }

    if (!fs.existsSync(project.absRoot)) {
      checks.push({
        id: `root.${project.qualifiedId}`,
        level: 'error',
        message: `${project.qualifiedId} 目录不存在: ${project.absRoot}`,
      })
    }
  }
  context.logger.detail(`已检查 ${workspace.projects.length} 个工程`)
}

function checkGitignore(workspace: Workspace, checks: CheckItem[]): void {
  if (!fs.existsSync(path.join(workspace.root, '.git'))) {
    return
  }
  const file = path.join(workspace.root, '.gitignore')
  const content = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const lines = content.split('\n').map(line => line.trim().replace(/\/$/, ''))
  const required = [
    path.relative(workspace.root, stateRoot(workspace)),
    workspace.releaseDefaults.outDir,
    workspace.releaseDefaults.devOutDir,
  ]
  for (const entry of required) {
    if (!lines.includes(entry)) {
      checks.push({
        id: `gitignore.${entry}`,
        level: 'warn',
        message: `.gitignore 缺少 ${entry}/（建议忽略，避免状态与归档入库）`,
      })
    }
  }
}

async function checkPortsAndInstances(
  context: CommandContext,
  workspace: Workspace,
  checks: CheckItem[],
  fix: boolean,
): Promise<void> {
  const ports = readPorts(workspace)
  const instances = readInstances(workspace)
  let changedPorts = false
  let changedInstances = false

  for (const [projectId, lease] of Object.entries(ports.ports)) {
    const alive = lease.pid !== null && isProcessAlive(lease.pid)
    if (!alive) {
      checks.push({
        id: `port.${projectId}`,
        level: 'warn',
        message: `${projectId} 端口 ${lease.port} 租约的进程 ${lease.pid ?? '-'} 已退出（陈旧租约）`,
        fixable: true,
        fixed: fix,
      })
      if (fix) {
        delete ports.ports[projectId]
        changedPorts = true
      }
      continue
    }

    const available = await isPortFree(lease.port)
    if (!available) {
      checks.push({
        id: `port.${projectId}`,
        level: 'ok',
        message: `${projectId} 端口 ${lease.port} 由进程 ${lease.pid} 监听`,
      })
    } else {
      checks.push({
        id: `port.${projectId}`,
        level: 'warn',
        message: `${projectId} 租约指向端口 ${lease.port}，但当前无人监听`,
      })
    }
  }

  for (const [projectId, instance] of Object.entries(instances.instances)) {
    if (instance.pid === null || !isProcessAlive(instance.pid)) {
      checks.push({
        id: `instance.${projectId}`,
        level: 'warn',
        message: `${projectId} 实例记录（pid ${instance.pid ?? '-'}）已失效`,
        fixable: true,
        fixed: fix,
      })
      if (fix) {
        delete instances.instances[projectId]
        changedInstances = true
      }
    }
  }

  if (fix && changedPorts) {
    writePorts(workspace, ports)
  }
  if (fix && changedInstances) {
    writeInstances(workspace, instances)
  }
  context.logger.detail('已检查端口租约与实例记录')
}

function checkLocks(context: CommandContext, workspace: Workspace, checks: CheckItem[], fix: boolean): void {
  const dir = path.join(stateRoot(workspace), 'locks')
  if (!fs.existsSync(dir)) {
    return
  }
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith('.lock')) {
      continue
    }
    const file = path.join(dir, entry)
    const record = readLock(file)
    if (!record || !isProcessAlive(record.pid)) {
      checks.push({
        id: `lock.${entry}`,
        level: 'warn',
        message: `陈旧锁: ${entry}`,
        fixable: true,
        fixed: fix,
      })
      if (fix) {
        fs.rmSync(file, { force: true })
      }
    } else {
      checks.push({ id: `lock.${entry}`, level: 'ok', message: `锁 ${entry} 由进程 ${record.pid} 持有` })
    }
  }
  context.logger.detail('已检查进程锁')
}

function checkTmp(context: CommandContext, workspace: Workspace, checks: CheckItem[], fix: boolean): void {
  const dir = path.join(stateRoot(workspace), 'tmp')
  if (!fs.existsSync(dir)) {
    return
  }
  const entries = fs.readdirSync(dir)
  if (entries.length === 0) {
    return
  }
  for (const entry of entries) {
    checks.push({
      id: `tmp.${entry}`,
      level: 'warn',
      message: `临时目录残留: .orkit/tmp/${entry}`,
      fixable: true,
      fixed: fix,
    })
    if (fix) {
      fs.rmSync(path.join(dir, entry), { recursive: true, force: true })
    }
  }
  context.logger.detail(`已检查临时目录（${entries.length} 项）`)
}

function checkArchive(
  context: CommandContext,
  workspace: Workspace,
  mode: string,
  checks: CheckItem[],
): void {
  const releaseRoot = resolveReleaseRoot(workspace, mode)
  const manifest = readReleaseManifest(releaseRoot)
  if (!manifest) {
    return
  }
  if (manifest.schemaVersion !== 1 || !manifest.repos || !manifest.layout) {
    checks.push({
      id: 'archive.manifest',
      level: 'warn',
      message: '发布清单为旧格式（缺少 v1 的 repos/layout），跳过归档校验；下次 release 会写入 v1',
    })
    return
  }

  checks.push({
    id: 'archive.manifest',
    level: 'ok',
    message: `发布清单 ${manifest.releaseId}（${manifest.status}）`,
  })

  for (const project of Array.isArray(manifest.projects) ? manifest.projects : []) {
    const artifacts = Array.isArray(project.artifacts) ? project.artifacts : []
    for (const artifact of artifacts) {
      const file = path.join(releaseRoot, artifact.path)
      if (!fs.existsSync(file)) {
        checks.push({
          id: `archive.${artifact.path}`,
          level: 'error',
          message: `归档产物缺失: ${artifact.path}`,
        })
        continue
      }
      const size = fs.statSync(file).size
      if (size !== artifact.size) {
        checks.push({
          id: `archive.${artifact.path}`,
          level: 'error',
          message: `归档产物大小不一致: ${artifact.path}（记录 ${artifact.size}，实际 ${size}）`,
        })
        continue
      }
      const digest = sha256File(file)
      if (digest !== artifact.sha256) {
        checks.push({
          id: `archive.${artifact.path}`,
          level: 'error',
          message: `归档产物 sha256 不一致: ${artifact.path}`,
        })
      }
    }

    if (manifest.layout === 'versioned') {
      // snapshot 布局：current 在各模块的 to 目录（manifest project.current 记录相对发布根路径，如 web/admin/current、jar/current）；
      // project 布局：current 固定为 <releaseRoot>/<project.id>/current。
      const current =
        manifest.strategy === 'snapshot' && project.current
          ? path.resolve(releaseRoot, project.current)
          : path.join(releaseRoot, project.id.split('/').pop() ?? project.id, 'current')
      let target: string | null = null
      try {
        target = fs.readlinkSync(current)
      } catch {
        target = null
      }
      if (target !== project.version) {
        checks.push({
          id: `archive.current.${project.id}`,
          level: 'warn',
          message: `current 软链异常: ${project.current ?? current} -> ${target ?? '(缺失)'}（期望 ${project.version}）`,
        })
      }
    }
  }
  context.logger.detail('已校验发布归档')
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => {
      server.close(() => resolve(true))
    })
    server.listen({ port, host: '127.0.0.1' })
  })
}

import { toLocalDateTimeString } from './time.ts'
import fs from 'node:fs'
import path from 'node:path'
import type {
  InstanceRecord,
  PortLease,
  ReleaseManifest,
  TaskRecord,
  Workspace,
} from './types.ts'
import { atomicWriteJson } from './fs-utils.ts'

export function stateRoot(workspace: Workspace): string {
  return path.join(workspace.root, '.orkit')
}

export function statePath(workspace: Workspace, ...segments: string[]): string {
  return path.join(stateRoot(workspace), ...segments)
}

export function ensureStateLayout(workspace: Workspace): void {
  const root = stateRoot(workspace)
  for (const dir of ['state', 'cache/tasks', 'logs', 'generated/env', 'locks', 'tmp', 'run']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true })
  }
}

export function readJsonFile<T>(file: string): T | null {
  if (!fs.existsSync(file)) {
    return null
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

export function writeStateJson(file: string, value: unknown): void {
  atomicWriteJson(file, value)
}

export function nodeKey(nodeId: string): string {
  return nodeId.replaceAll('/', '__').replaceAll(':', '__')
}

export function taskStateFile(workspace: Workspace, nodeId: string): string {
  return statePath(workspace, 'state', 'tasks', `${nodeKey(nodeId)}.json`)
}

export function readTaskRecord(workspace: Workspace, nodeId: string): TaskRecord | null {
  return readJsonFile<TaskRecord>(taskStateFile(workspace, nodeId))
}

export function writeTaskRecord(workspace: Workspace, record: TaskRecord): void {
  writeStateJson(taskStateFile(workspace, record.nodeId), record)
}

export interface PortsState {
  /** 状态结构版本；固定 1。 */
  schemaVersion: 1
  /** 最近写入时间（ISO）。 */
  updatedAt: string
  /** qualifiedId → 端口租约；默认空对象。 */
  ports: Record<string, PortLease>
}

export function readPorts(workspace: Workspace): PortsState {
  return (
    readJsonFile<PortsState>(statePath(workspace, 'state', 'ports.json')) ?? {
      schemaVersion: 1,
      updatedAt: toLocalDateTimeString(),
      ports: {},
    }
  )
}

export function writePorts(workspace: Workspace, state: PortsState): void {
  writeStateJson(statePath(workspace, 'state', 'ports.json'), {
    ...state,
    schemaVersion: 1,
    updatedAt: toLocalDateTimeString(),
  })
}

export interface InstancesState {
  /** 状态结构版本；固定 1。 */
  schemaVersion: 1
  /** 最近写入时间（ISO）。 */
  updatedAt: string
  /** qualifiedId → 实例；默认空对象。 */
  instances: Record<string, InstanceRecord>
}

export function readInstances(workspace: Workspace): InstancesState {
  return (
    readJsonFile<InstancesState>(statePath(workspace, 'state', 'instances.json')) ?? {
      schemaVersion: 1,
      updatedAt: toLocalDateTimeString(),
      instances: {},
    }
  )
}

export function writeInstances(workspace: Workspace, state: InstancesState): void {
  writeStateJson(statePath(workspace, 'state', 'instances.json'), {
    ...state,
    schemaVersion: 1,
    updatedAt: toLocalDateTimeString(),
  })
}

export function readReleaseManifest(releaseRoot: string): ReleaseManifest | null {
  return readJsonFile<ReleaseManifest>(path.join(releaseRoot, 'manifest.json'))
}

export interface ReleaseState {
  /** 状态结构版本；固定 1。 */
  schemaVersion: 1
  /** 最近写入时间（ISO）。 */
  updatedAt: string
  /** 上次成功发布的 全限定 id → 版本；默认空对象。 */
  versions: Record<string, string>
  /** 上次发布 id。 */
  releaseId: string
}

export function releaseStateFile(workspace: Workspace, mode: string): string {
  return statePath(workspace, 'state', `release-state-${mode}.json`)
}

export function readReleaseState(workspace: Workspace, mode: string): ReleaseState | null {
  const current = readJsonFile<ReleaseState>(releaseStateFile(workspace, mode))
  if (current) {
    return current
  }
  // 兼容 v1 早期只有 prod 单文件的布局
  if (mode === 'prod') {
    return readJsonFile<ReleaseState>(statePath(workspace, 'state', 'release-state.json'))
  }
  return null
}

export function writeReleaseState(workspace: Workspace, mode: string, state: ReleaseState): void {
  writeStateJson(releaseStateFile(workspace, mode), state)
}

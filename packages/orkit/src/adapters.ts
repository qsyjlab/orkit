import fs from 'node:fs'
import path from 'node:path'
import type { Kind, OutputDecl, TaskName } from './types.ts'

export const ADAPTER_VERSION = '1'

export const REGISTERED_KINDS: Kind[] = ['vite-app', 'maven-module', 'node-lib', 'script']

export const KIND_ALIASES: Record<string, Kind> = {
  vite: 'vite-app',
  maven: 'maven-module',
  node: 'node-lib',
  script: 'script',
}

interface PackageManager {
  lock: string
  install: string
  run: (script: string) => string
}

const PACKAGE_MANAGERS: PackageManager[] = [
  { lock: 'pnpm-lock.yaml', install: 'pnpm install', run: script => `pnpm run ${script}` },
  { lock: 'yarn.lock', install: 'yarn install', run: script => `yarn ${script}` },
  { lock: 'package-lock.json', install: 'npm ci', run: script => `npm run ${script}` },
]

function detectPackageManager(projectDir: string): PackageManager | null {
  for (const manager of PACKAGE_MANAGERS) {
    if (fs.existsSync(path.join(projectDir, manager.lock))) {
      return manager
    }
  }
  return null
}

export function defaultInputs(kind: Kind): string[] | null {
  switch (kind) {
    case 'vite-app':
      return ['src/**', 'index.html', 'vite.config.*', 'package.json', 'tsconfig*.json', '.env*', 'public/**']
    case 'node-lib':
      return ['src/**', 'tsconfig*.json', 'package.json', 'build.config.*']
    case 'maven-module':
      return ['src/**', 'pom.xml']
    default:
      return null
  }
}

export function defaultLockfiles(kind: Kind): string[] | null {
  switch (kind) {
    case 'vite-app':
    case 'node-lib':
      return ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'package.json']
    case 'maven-module':
      return ['pom.xml']
    default:
      return null
  }
}

export function defaultOutputs(kind: Kind): OutputDecl[] | null {
  switch (kind) {
    case 'vite-app':
    case 'node-lib':
      return [{ path: 'dist', type: 'dir' }]
    case 'maven-module':
      return [{ path: 'target/*.jar', type: 'glob', exclude: ['*-sources.jar', '*-original.jar'] }]
    default:
      return null
  }
}

export function defaultCommand(kind: Kind, task: TaskName, projectDir: string): string | null {
  const manager = detectPackageManager(projectDir)

  switch (kind) {
    case 'vite-app':
      if (task === 'install') {
        return manager ? manager.install : 'npm install'
      }
      if (task === 'build') {
        return manager ? manager.run('build') : 'npm run build'
      }
      if (task === 'dev') {
        return manager ? manager.run('dev') : 'npm run dev'
      }
      return null
    case 'node-lib':
      if (task === 'install') {
        return manager ? manager.install : 'npm install'
      }
      if (task === 'build') {
        return manager ? manager.run('build') : 'npm run build'
      }
      return null
    case 'maven-module':
      if (task === 'build') {
        return 'mvn -B -DskipTests package'
      }
      if (task === 'dev' || task === 'start') {
        // 单模块 Spring Boot 工程的默认前后台启动命令；多模块聚合工程请用 tasks.start（如 java -jar）覆盖
        return 'mvn -B -DskipTests spring-boot:run'
      }
      return null
    default:
      return null
  }
}

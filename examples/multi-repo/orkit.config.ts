// 多仓工作区模板：仓库路径、分支与工程目录需按实际环境调整。
// 跨仓依赖必须显式写 dependsOn；多仓版本键使用 repoId/projectId。
import { defineWorkspace } from 'orkit'

export default defineWorkspace({
  schemaVersion: 1,
  repos: {
    web: { path: '../web-app' },
    api: {
      path: '../api-service',
      managed: true,
      url: 'git@example.com:api.git',
      ref: 'main',
    },
  },

  release: {
    outDir: 'release',
    devOutDir: 'release-dev',
    modeDirs: {
      staging: 'release-staging',
    },
  },

  projects: {
    web: {
      repo: 'web',
      root: '.',
      kind: 'vite-app',
      dependsOn: ['api/sdk'],
      outputs: ['dist'],
      tasks: {
        build: {
          default: 'pnpm run build',
          staging: 'pnpm run build:staging',
        },
        dev: 'pnpm run dev',
      },
      runtime: { port: { preferred: 5175 }, health: { http: '/' } },
      release: { enabled: true },
    },

    'api/sdk': {
      repo: 'api',
      root: 'sdk',
      kind: 'maven-module',
      outputs: [
        {
          id: 'sdk-jar',
          path: 'target/client-sdk-*.jar',
          type: 'glob',
          exclude: ['*-sources.jar'],
        },
      ],
      release: { enabled: true },
    },

    'api/server': {
      repo: 'api',
      root: 'server',
      kind: 'maven-module',
      dependsOn: ['api/sdk'],
      outputs: [
        {
          id: 'server-jar',
          path: 'target/*.jar',
          type: 'glob',
          exclude: ['*-sources.jar', '*-original.jar'],
        },
      ],
      runtime: { port: { fixed: 9005 }, health: { http: '/actuator/health' } },
      release: { enabled: true },
    },
  },
})

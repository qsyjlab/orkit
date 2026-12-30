// 可直接运行的示例：两个无第三方依赖的 Node 工程。
// 演示：自定义模式、按模式覆盖构建命令、modeDirs、runtimeDependsOn。
import { defineWorkspace } from 'orkit'

export default defineWorkspace({
  schemaVersion: 1,
  repos: { self: { path: '.' } },

  release: {
    outDir: 'release',
    devOutDir: 'release-dev',
    modeDirs: {
      staging: 'release-staging',
      canary: 'release-canary',
    },
  },

  projects: {
    api: {
      repo: 'self',
      root: 'api',
      kind: 'script',
      inputs: ['src/**', 'build.mjs', 'server.mjs', 'package.json'],
      outputs: ['.output/dist_{mode}'],
      tasks: {
        build: 'node build.mjs',
        dev: 'node server.mjs',
      },
      runtime: {
        port: { fixed: 19905 },
        health: { http: '/health', expectStatus: 200 },
        healthPolicy: { intervalMs: 200, timeoutMs: 10000 },
      },
      // 版本来自工程根 package.json
      release: { enabled: true },
    },

    web: {
      repo: 'self',
      root: 'web',
      kind: 'script',
      dependsOn: ['api'],
      runtimeDependsOn: ['api'],
      inputs: ['src/**', 'index.html', 'build.mjs', 'server.mjs', 'package.json'],
      outputs: ['.output/dist_{mode}'],
      tasks: {
        build: {
          default: 'node build.mjs',
          dev: 'node build.mjs',
          staging: 'node build.mjs --variant=staging',
          canary: 'node build.mjs --variant=canary',
        },
        dev: 'node server.mjs',
      },
      runtime: {
        port: { preferred: 15175 },
        health: { http: '/' },
        healthPolicy: { intervalMs: 200, timeoutMs: 10000 },
      },
      // 版本来自工程根 package.json（也可用 versions.json 覆盖）
      release: { enabled: true },
    },
  },
})

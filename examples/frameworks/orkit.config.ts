// 常见前端 / Node 生态的配置示例：
// - vite-app：Vite 官方适配器（默认 build / dev / 输出）
// - webpack-app：用 script 适配器承载 Webpack（自定义命令 + 显式产物）
// - node-lib：Node 库（tsc 构建，无 runtime）
//
// 注意：各子工程的依赖没有预装，进入对应目录执行 pnpm install 后再 build / dev。
import { defineWorkspace } from 'orkit'

export default defineWorkspace({
  schemaVersion: 1,
  repos: { self: { path: '.' } },

  release: {
    outDir: 'release',
    devOutDir: 'release-dev',
    modeDirs: {
      staging: 'release-staging',
    },
  },

  projects: {
    'vite-app': {
      repo: 'self',
      root: 'vite-app',
      kind: 'vite-app',
      tags: ['frontend', 'vite'],
      outputs: ['dist'],
      tasks: {
        install: 'pnpm install',
        build: {
          default: 'pnpm run build',
          dev: 'pnpm run build:dev',
          staging: 'pnpm run build:staging',
          prod: 'pnpm run build',
        },
        dev: 'pnpm run dev',
      },
      runtime: {
        port: { preferred: 5175 },
        health: { http: '/' },
        healthPolicy: { intervalMs: 500, timeoutMs: 30000 },
      },
      release: { enabled: true },
    },

    'webpack-app': {
      repo: 'self',
      root: 'webpack-app',
      kind: 'script',
      tags: ['frontend', 'webpack'],
      inputs: ['src/**', 'index.html', 'webpack.config.mjs', 'package.json'],
      outputs: ['dist'],
      tasks: {
        install: 'pnpm install',
        build: 'pnpm run build',
        dev: 'pnpm run dev',
      },
      runtime: {
        port: { preferred: 8080 },
        health: { http: '/' },
        healthPolicy: { intervalMs: 500, timeoutMs: 30000 },
      },
      release: { enabled: true },
    },

    'node-lib': {
      repo: 'self',
      root: 'node-lib',
      kind: 'node-lib',
      tags: ['library'],
      outputs: ['dist'],
      tasks: {
        install: 'pnpm install',
        build: 'pnpm run build',
      },
      // 无 runtime：不参与 dev 编排
      release: { enabled: true },
    },
  },
})

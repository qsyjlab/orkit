// 单仓三工程模板（Vite + Maven），复制到目标仓根后按实际目录调整。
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
    admin: {
      repo: 'self',
      root: 'blog-admin',
      kind: 'vite-app',
      tags: ['frontend'],
      outputs: ['.output/dist_{mode}'],
      tasks: {
        build: {
          default: 'pnpm run build',
          dev: 'npx vite build --mode dev',
          staging: 'npx vite build --mode staging',
          prod: 'pnpm run build:prod',
        },
        dev: 'pnpm run dev',
      },
      runtime: { port: { preferred: 5176 }, health: { http: '/' } },
      release: { enabled: true },
    },

    web: {
      repo: 'self',
      root: 'blog-web',
      kind: 'vite-app',
      tags: ['frontend'],
      outputs: ['.output/dist_{mode}'],
      tasks: {
        build: {
          default: 'pnpm run build',
          dev: 'npx vite build --mode dev',
          staging: 'npx vite build --mode staging',
          prod: 'pnpm run build:prod',
        },
        dev: 'pnpm run dev',
      },
      runtime: { port: { preferred: 5175 }, health: { http: '/' } },
      release: { enabled: true },
    },

    server: {
      repo: 'self',
      root: 'blog-server',
      kind: 'maven-module',
      tags: ['backend'],
      outputs: [{ id: 'server-jar', path: 'blog-web/target/blog-web-*.jar', type: 'glob' }],
      tasks: { build: 'mvn -B -DskipTests package' },
      runtime: { port: { fixed: 9005 }, health: { http: '/actuator/health' } },
      release: { enabled: true },
    },
  },
})

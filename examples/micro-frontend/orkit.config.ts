// 可直接运行的微前端示例：原生 orkit 配置（不依赖 micro-devkit，不使用端口注册表）。
//
// orkit dev 在启动前统一分配端口（preferred 被占自动顺延；fixed 不换），并通过环境变量注入：
//   PORT              每个工程分到的端口（示例服务直接监听它）
//   ORKIT_SERVICES   本次会话的全部服务映射（真实项目的基座/微应用用 orkit/dev 读取）
//
// 试自动顺延：先占用 5251 再运行 dev —— admin 会拿到 5253，storage 仍为 5252。
// 运行：
//   pnpm dev          # 一条命令拉起 1 个基座 + 2 个微应用，打印入口地址表
//   pnpm micro:plan   # 只读查看应用/前缀/计划端口/入口（不启动进程）
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },

  projects: {
    master: {
      repo: 'self',
      root: 'apps/master',
      kind: 'script',
      inputs: ['server.mjs'],
      outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: {
        // 首选 5250；被占时自动顺延
        port: { preferred: 5250 },
        role: 'master',
        webDir: 'master',
        health: { http: '/' },
        healthPolicy: { intervalMs: 200, timeoutMs: 15000 },
      },
      release: { enabled: false },
    },

    admin: {
      repo: 'self',
      root: 'apps/admin',
      kind: 'script',
      inputs: ['server.mjs'],
      outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: {
        port: { preferred: 5251 },
        role: 'micro',
        entryPrefix: '/admin',      // Vite base / 同源代理前缀
        entryPath: '/admin-page',   // 浏览器入口路由（qiankun activeRule）
        entryProject: 'master',
        webDir: 'admin',
        health: { http: '/' },
        healthPolicy: { intervalMs: 200, timeoutMs: 15000 },
      },
      release: { enabled: false },
    },

    storage: {
      repo: 'self',
      root: 'apps/storage',
      kind: 'script',
      inputs: ['server.mjs'],
      outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: {
        port: { preferred: 5252 },
        role: 'micro',
        entryPrefix: '/storage',
        entryPath: '/storage-page',
        entryProject: 'master',
        webDir: 'storage',
        health: { http: '/' },
        healthPolicy: { intervalMs: 200, timeoutMs: 15000 },
      },
      release: { enabled: false },
    },
  },
}

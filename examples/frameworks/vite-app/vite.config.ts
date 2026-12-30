import { defineConfig } from 'vite'

// orkit 在 dev 启动时注入 PORT；优先使用它，保持端口租约与进程一致。
const port = Number(process.env.PORT ?? 5175)

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})

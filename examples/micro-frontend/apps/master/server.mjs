/**
 * 基座（master）示例服务。
 *
 * 端口由 `orkit dev` 分配并通过环境变量 PORT 注入（未在 orkit 下启动时回退 5250）。
 * 真实项目的基座是 qiankun 容器（Vite dev server）：
 *   server: { port: Number(process.env.PORT), strictPort: true, proxy: createDevProxies() }
 * 代理与联调地址来自 orkit 注入的 ORKIT_SERVICES（见 orkit/dev）。
 */
import http from 'node:http'

const port = Number(process.env.PORT ?? 5250)

const server = http.createServer((request, response) => {
  response.statusCode = 200
  response.setHeader('content-type', 'text/plain; charset=utf-8')
  response.end(`master is running on ${port}\npath: ${request.url}\n`)
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[master] listening on http://127.0.0.1:${port}/`)
})

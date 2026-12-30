/**
 * 微应用 admin 示例服务（entryPrefix=/admin，entryPath=/admin-page）。
 *
 * 端口来自 `orkit dev` 注入的 PORT（未在 orkit 下启动时回退 5251）；`strictPort: true` 的等价语义由
 * 进程直接监听 PORT 体现——被占则启动失败，orkit 会重新分配端口并重试。
 */
import http from 'node:http'

const port = Number(process.env.PORT ?? 5251)

const server = http.createServer((request, response) => {
  response.statusCode = 200
  response.setHeader('content-type', 'text/plain; charset=utf-8')
  response.end(`admin is running on ${port}\npath: ${request.url}\n`)
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[admin] listening on http://127.0.0.1:${port}/`)
})

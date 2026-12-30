/**
 * 微应用 storage 示例服务（entryPrefix=/storage，entryPath=/storage-page）。
 *
 * 端口来自 `orkit dev` 注入的 PORT（未在 orkit 下启动时回退 5252）；被占则启动失败，
 * orkit 会重新分配端口并重试。
 */
import http from 'node:http'

const port = Number(process.env.PORT ?? 5252)

const server = http.createServer((request, response) => {
  response.statusCode = 200
  response.setHeader('content-type', 'text/plain; charset=utf-8')
  response.end(`storage is running on ${port}\npath: ${request.url}\n`)
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[storage] listening on http://127.0.0.1:${port}/`)
})

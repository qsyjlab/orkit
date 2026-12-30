import http from 'node:http'

const port = Number(process.env.PORT)
const server = http.createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'text/plain' })
    response.end('ok')
    return
  }
  response.writeHead(404)
  response.end('not found')
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[api] listening on ${port}`)
})

process.on('SIGINT', () => {
  server.close(() => process.exit(0))
})

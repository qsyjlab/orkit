import http from 'node:http'

const port = Number(process.env.PORT)
const server = http.createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' })
  response.end('<html><body>web demo server</body></html>')
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[web] listening on ${port}`)
})

process.on('SIGINT', () => {
  server.close(() => process.exit(0))
})

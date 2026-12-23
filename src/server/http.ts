import { createServer as createHttpServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { WebSocketServer, WebSocket } from 'ws'

const types: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

export async function listen(
  ip: string,
  port: number,
  webRoot: string,
  lan: boolean,
  accept: (socket: WebSocket) => void,
) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: lan ? 32768 : 8 * 1024 * 1024 })
  let address = ''
  const server = createHttpServer(async (req, res) => {
    const path = req.url?.split('?')[0] ?? ''
    const page = lan ? path === '/remote' : path === '/' || path === '/tv'
    const asset = /^\/(assets\/[\w.-]+\.(?:css|js|woff2|svg|png)|spade\.svg)$/.test(path)
    if (req.headers.host !== address || req.method !== 'GET' || (!page && !asset)) {
      res.writeHead(404).end()
      return
    }
    const file = page ? 'index.html' : path.slice(1)
    try {
      const data = await readFile(join(webRoot, file))
      res
        .writeHead(200, {
          'Content-Type': types[extname(file)],
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy':
            "default-src 'self'; connect-src 'self' ws://" +
            address +
            "; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
          'Cache-Control': page ? 'no-store' : 'public,max-age=3600',
        })
        .end(data)
    } catch {
      res.writeHead(404).end()
    }
  })
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/socket' || req.headers.host !== address || req.headers.origin !== 'http://' + address) {
      socket.destroy()
      return
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => ws.terminate())
      accept(ws)
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, ip, () => {
      const bound = server.address()
      if (!bound || typeof bound === 'string') return reject(Error('Нет сетевого адреса'))
      address = ip + ':' + bound.port
      resolve()
    })
  })
  return {
    url: 'http://' + address,
    close() {
      for (const client of sockets.clients) client.terminate()
      sockets.close()
      server.close()
      server.closeAllConnections()
    },
  }
}

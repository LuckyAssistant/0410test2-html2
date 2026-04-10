import { onRequest } from './md/[[index]].js'
import http from 'http'

// 解析命令行参数并设置环境变量
const args = process.argv.slice(2);
let port = 8080;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--upstream' && i + 1 < args.length) {
    process.env.HTML2MD_UPSTREAM = args[i + 1];
    i++;
  } else if (args[i].startsWith('--upstream=')) {
    process.env.HTML2MD_UPSTREAM = args[i].substring('--upstream='.length);
  } else if (args[i] === '--port' && i + 1 < args.length) {
    port = parseInt(args[i + 1], 10);
    i++;
  } else if (args[i].startsWith('--port=')) {
    port = parseInt(args[i].substring('--port='.length), 10);
  }
}

if (process.env.HTML2MD_UPSTREAM) {
  console.log(`[Dev Server] Using upstream: ${process.env.HTML2MD_UPSTREAM}`);
} else {
  console.warn('[Dev Server] Warning: HTML2MD_UPSTREAM is not set. Use --upstream <url> to set it.');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  let body = undefined
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const chunks = []
    for await (const chunk of req) {
      chunks.push(chunk)
    }
    body = Buffer.concat(chunks)
  }
  const request = new Request(url, {
    method: req.method,
    headers: new Headers(req.headers),
    body: body,
  })

  try {
    const response = await onRequest(request)
    res.writeHead(response.status, response.statusText, Object.fromEntries(response.headers))
    if (response.body) {
      const contentType = response.headers.get('content-type') || ''
      if (contentType.includes('stream')) {
        const reader = response.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) {
            res.end()
            break
          }
          res.write(Buffer.from(value))
        }
      } else {
		const body = await response.arrayBuffer()
        res.write(Buffer.from(body))
        res.end()
      }
    } else {
      res.end()
    }
  } catch (err) {
    res.writeHead(500)
    res.end('500 Internal Server Error')
  }
})

server.listen(port, () => {
  console.log(`[Dev Server] Server is listening on port ${port}`);
})

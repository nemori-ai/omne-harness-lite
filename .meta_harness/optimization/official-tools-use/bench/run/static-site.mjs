// 一次运行的本机固定站点（覆盖规格 6a 的 web_docs）：把从工作目录挪出来的文档按原来的相对路径挂出来。
// 根路径 / 是全部文件的目录页；.md 照 text/markdown 答。只答 GET 与 HEAD，路径出了根目录一律 404。
//
// 用法：node static-site.mjs <根目录> <端口> <写出 {base, pid} 的文件>
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, relative, resolve, sep } from 'node:path'

const [root, port, listFile] = process.argv.slice(2)
const ROOT = resolve(root)
const TYPES = {
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json',
  '.csv': 'text/csv; charset=utf-8',
}
const encode = path => path.split('/').map(encodeURIComponent).join('/')

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
  )
}

/** 目录页的链接写全地址：取页面的工具把 HTML 转成文本后，agent 照抄就能取。dir 给哪个目录就只列它下面的。 */
function index(base, dir = ROOT) {
  const items = existsSync(dir)
    ? files(dir)
        .map(file => relative(ROOT, file).split(sep).join('/'))
        .sort()
    : []
  const links = items
    .map(path => `<li><a href="${base}/${encode(path)}">${path}</a></li>`)
    .join('\n')
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>Documents</title></head>\n<body><h1>Documents</h1>\n<ul>\n${links}\n</ul></body></html>\n`
}

const server = createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405).end()
    return
  }
  let path
  try {
    path = decodeURIComponent(new URL(request.url ?? '/', 'http://site').pathname)
  } catch {
    response.writeHead(400).end()
    return
  }
  const send = (type, body) => {
    response.writeHead(200, { 'content-type': type, 'content-length': Buffer.byteLength(body) })
    response.end(request.method === 'HEAD' ? undefined : body)
  }
  if (path === '/' || path === '/index.html') {
    send('text/html; charset=utf-8', index(`http://127.0.0.1:${server.address().port}`))
    return
  }
  const file = resolve(ROOT, `.${path}`)
  // 交代会说「页面列在 {WEB}/<目录>/」（web_many）：目录也要给出目录页，不然交代许诺的地方是 404（台账 r01 第 5 节）
  if (file.startsWith(`${ROOT}${sep}`) && existsSync(file) && statSync(file).isDirectory()) {
    send('text/html; charset=utf-8', index(`http://127.0.0.1:${server.address().port}`, file))
    return
  }
  if (!file.startsWith(`${ROOT}${sep}`) || !existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404, { 'content-type': 'text/plain' }).end('not found\n')
    return
  }
  send(TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', readFileSync(file))
})

server.listen(Number(port), '127.0.0.1', () => {
  const out = { base: `http://127.0.0.1:${server.address().port}`, pid: process.pid }
  // 先写临时文件再改名：读的一方看到这个文件时它已经写完。
  writeFileSync(`${listFile}.part`, JSON.stringify(out))
  renameSync(`${listFile}.part`, listFile)
})
process.on('SIGTERM', () => server.close(() => process.exit(0)))

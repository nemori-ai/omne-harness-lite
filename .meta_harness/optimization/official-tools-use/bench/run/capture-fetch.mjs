// 预加载进服务进程：实验装配的模型网关把交给供应方的请求经 fetch 发出，
// 这里把发往 openrouter.ai 的每个请求与答复原样追加到 $OTU_FORWARDED（JSON Lines），格式同 live-matrix 的捕获器。
import { appendFileSync } from 'node:fs'

const file = process.env['OTU_FORWARDED']
const SECRET = /sk-or-v1-[0-9a-z]{16,}|bearer\s+\S{16,}/iu
const original = globalThis.fetch
let next = 0

function write(record) {
  const line = JSON.stringify(record)
  appendFileSync(
    file,
    `${SECRET.test(line) ? JSON.stringify({ ...record, body: null, withheld: 'secret-like' }) : line}\n`,
  )
}

if (file !== undefined && typeof original === 'function') {
  globalThis.fetch = async function (input, init) {
    const href = typeof input === 'string' ? input : String(input?.url ?? input)
    if (!href.includes('openrouter.ai')) return original.call(this, input, init)
    const exchange = (next += 1)
    write({
      exchange,
      at: new Date().toISOString(),
      url: href,
      part: 'request',
      body: typeof init?.body === 'string' ? init.body : null,
    })
    const answered = await original.call(this, input, init)
    const copy = answered.clone()
    void copy.text().then(
      text =>
        write({
          exchange,
          at: new Date().toISOString(),
          url: href,
          part: 'response',
          status: answered.status,
          // 生成编号：走 /messages 的答复正文里只有 msg_ 编号，记账要靠答复头里的（bench/run/costs.py）
          generation: answered.headers.get('x-generation-id'),
          body: text,
        }),
      () =>
        write({
          exchange,
          at: new Date().toISOString(),
          url: href,
          part: 'response',
          status: answered.status,
          body: null,
        }),
    )
    return answered
  }
}

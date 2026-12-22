import type { Rule, Violation } from '@omne-harness/repo-toolchain/core/rule'
import { codeMatches, lineAt, viewsOf } from '@omne-harness/repo-toolchain/core/source-text'
import { RAW_REQUEST_READERS } from './model-request-read-once.baseline.ts'

const SCANNED =
  /^(?:apps\/harness-server\/(?:tests|acceptance)|apps\/desktop\/(?:e2e|demo|tests)|benchmarks)\//u
const RAW = /\brawBody\b|\bchatRequestOf\b/u

export const modelRequestReadOnce: Rule = {
  id: 'model-request-read-once',
  source: 'apps/harness-server/docs/specs/lab.md',
  description:
    '用例从测试网关给的 asked 读一次模型请求里谁说了什么；看报文本身的用例逐份登记理由，名单只减不增',
  check(files) {
    const out: Violation[] = []
    const reading = new Set<string>()
    for (const file of files) {
      if (!SCANNED.test(file.path)) continue
      const [first] = codeMatches(viewsOf(file), RAW)
      if (first === undefined) continue
      reading.add(file.path)
      if (Object.hasOwn(RAW_REQUEST_READERS, file.path)) continue
      out.push({
        rule: this.id,
        path: file.path,
        line: lineAt(file.text, first.index),
        message:
          '自己读模型请求的报文；谁说了什么从 request.asked 读，不是对话的请求从 request.posted 读，换一种接口报文就变样',
      })
    }
    const scanned = files.some(file => SCANNED.test(file.path))
    for (const path of scanned ? Object.keys(RAW_REQUEST_READERS) : [])
      if (!reading.has(path))
        out.push({
          rule: this.id,
          path: 'tools/product-checks/src/rules/model-request-read-once.baseline.ts',
          line: 1,
          message: `${path} 不再读报文，从名单里删掉它`,
        })
    return out
  },
}

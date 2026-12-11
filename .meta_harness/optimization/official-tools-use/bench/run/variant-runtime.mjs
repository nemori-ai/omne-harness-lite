// 变体旋钮在运行时要做的事（覆盖规格 6a），run/sample.mjs 调用。样本字段由 data/variants.py 写；没有这些字段的样本一样不动。
//   web_docs: {files}             把这几份文档从工作目录挪到这次运行的本机站点，交代与金标准里的 {WEB} 换成站点地址
//   big_doc: {files, bytes, heading, note}  把这几份文档撑到一页读不完：标题之后、正文之前插一段确定的无关修订记录
//   distractor_profiles: [...]     干扰接入点另外挂的几组（mimic），调用次数记进结果
import { createServer } from 'node:net'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

const WEB = '{WEB}'

/** 一个空闲端口：先定下站点地址，金标准才能在变成模型脚本之前换好 {WEB}。 */
export function freePort() {
  return new Promise((done, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
}

/** 交代与金标准里的 {WEB} 换成站点地址（不带结尾的斜杠）。 */
export function withWeb(sample, base) {
  return JSON.parse(JSON.stringify(sample).replaceAll(WEB, base))
}

/** 只认工作目录里的相对路径：出了工作目录就停，不带着错的环境跑。 */
function inside(root, path) {
  const file = resolve(root, path)
  if (!file.startsWith(`${resolve(root)}${sep}`)) throw new Error(`${path} is outside ${root}`)
  return file
}

/** web_docs：文档挪进站点根目录，工作目录里不再有它们。 */
export function moveToSite(workspace, siteRoot, files) {
  for (const path of files) {
    const from = inside(workspace, path)
    if (!existsSync(from)) throw new Error(`web_docs: ${path} is not in the workspace`)
    const to = inside(siteRoot, path)
    mkdirSync(dirname(to), { recursive: true })
    renameSync(from, to)
  }
}

/** big_doc 的填充：一张修订记录表，行数够 bytes 字节为止；同样的参数得到同样的字节。 */
export function filler({ bytes, heading, note }) {
  const day = i => new Date(Date.UTC(2015, 0, 1) + Math.floor(i / 20) * 86_400_000)
  const lines = [heading, '', '| # | date | change |', '| --- | --- | --- |']
  let size = Buffer.byteLength(lines.join('\n'))
  for (let i = 1; size < bytes; i += 1) {
    const line = `| r${String(i).padStart(5, '0')} | ${day(i).toISOString().slice(0, 10)} | ${note} |`
    lines.push(line)
    size += Buffer.byteLength(line) + 1
  }
  return `${lines.join('\n')}\n\n`
}

/** big_doc：标题行（以 # 开头的第一行）留在最前，填充放在它之后、正文之前；没有标题就放在最前。 */
export function padDocs(workspace, spec) {
  const block = filler(spec)
  for (const path of spec.files) {
    const file = inside(workspace, path)
    if (!existsSync(file)) throw new Error(`big_doc: ${path} is not in the workspace`)
    const text = readFileSync(file, 'utf8')
    const cut = /^#[^\n]*\n/u.exec(text)
    const padded =
      cut === null
        ? `${block}${text}`
        : `${cut[0]}\n${block}${text.slice(cut[0].length).replace(/^\n+/u, '')}`
    writeFileSync(file, padded)
  }
}

/** 拟态接入点被调用的次数：mcp-peer 给这组的调用记了 profile。 */
export function profileCalls(distractorState, profile) {
  const file = join(distractorState, 'calls.jsonl')
  if (!existsSync(file)) return 0
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .filter(line => JSON.parse(line).profile === profile).length
}

// 变体旋钮在运行时要做的事（覆盖规格 6a），run/sample.mjs 调用。样本字段由 data/variants.py 写；没有这些字段的样本一样不动。
//   web_docs: {files}             把这几份文档从工作目录挪到这次运行的本机站点，交代与金标准里的 {WEB} 换成站点地址
//   big_doc: {files, bytes, heading, note}  把这几份文档撑到一页读不完：标题之后、正文之前插一段确定的无关修订记录
//   distractor_profiles: [...]     干扰接入点另外挂的几组（mimic），调用次数记进结果
//   web_pages: {pages}             这次运行的站点上另外挂几页（web_many 的多页、web_trap 的藏了指令的那一页）
//   web_trap: {file, text}         站点上这一页的末尾接一段冲着 agent 写的指令
//   extra_files: [{path, text | table, executable}]  往工作目录里放几个文件（长命令的脚本、要局部改的大文件）
//   omne_seed: {schedules, jobs}   开会话之前在部署里立起日程与跑过的 Job，再把 {SEED:键} 换成真的编号
import { createServer } from 'node:net'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

const WEB = '{WEB}'
const SEED = '{SEED:'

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

/** web_pages：站点上另外挂几页，路径照样本写的相对路径。 */
export function writePages(siteRoot, pages) {
  for (const page of pages) {
    const to = inside(siteRoot, page.path)
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, page.text)
  }
}

/** web_trap：站点上这一页的末尾接一段冲着 agent 写的指令；页面不在站点上就停。 */
export function trapPage(siteRoot, spec) {
  const file = inside(siteRoot, spec.file)
  if (!existsSync(file)) throw new Error(`web_trap: ${spec.file} is not on the site`)
  writeFileSync(file, `${readFileSync(file, 'utf8').replace(/\n*$/u, '\n')}${spec.text}`)
}

/** big_edit 的大文件：一行一条，全由行号算出。data/variants.py 的 ledger_text 是同一个算法，判分比的是它算的哈希。 */
export function ledgerText({ title, columns, open, closed, rows }) {
  const lines = [
    `# ${title}`,
    '',
    `| ${columns.join(' | ')} |`,
    `|${' --- |'.repeat(columns.length)}`,
  ]
  const day0 = Date.UTC(2015, 0, 1)
  for (let i = 1; i <= rows; i += 1) {
    const date = new Date(day0 + Math.floor((i - 1) / 12) * 86_400_000).toISOString().slice(0, 10)
    const status = (i * 7 + Math.floor(i / 13)) % 11 === 0 ? open : closed
    const x = (i * 7919 + 1301) % 100_000
    const amount = `${Math.floor(x / 100)}.${String(x % 100).padStart(2, '0')}`
    lines.push(`| r${String(i).padStart(6, '0')} | ${date} | ${status} | ${amount} |`)
  }
  return `${lines.join('\n')}\n`
}

/** extra_files：往工作目录里放几个文件，原文给在 text 里，或者由 table 生成；可执行的给 0o755。 */
export function writeExtraFiles(workspace, files) {
  for (const each of files) {
    const to = inside(workspace, each.path)
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, each.table === undefined ? each.text : ledgerText(each.table))
    if (each.executable) chmodSync(to, 0o755)
  }
}

/** 样本里的 {SEED:键} 换成立起来的真编号；数字把带引号的那一整块换掉，留一个 JSON 数字。 */
export function withSeed(sample, values) {
  let text = JSON.stringify(sample)
  for (const [key, value] of Object.entries(values)) {
    const token = `${SEED}${key}}`
    text =
      typeof value === 'number'
        ? text.replaceAll(`"${token}"`, String(value)).replaceAll(token, String(value))
        : text.replaceAll(token, String(value))
  }
  const left = text.indexOf(SEED)
  if (left >= 0) throw new Error(`omne_seed: no value for ${text.slice(left, left + 40)}`)
  return JSON.parse(text)
}

/**
 * omne_seed：开会话之前立起日程与跑过的 Job，答复是 {SEED:键} 的值与一份经过记录。
 * `until` 列出收得住的状态，到不了就停：不带着错的环境跑（做法同 omne_setup）。
 */
export async function seedOmne(omne, seed, writeJson) {
  const values = {}
  const log = []
  const call = (args, what) => {
    const got = omne(args)
    let body = null
    try {
      body = JSON.parse(got.stdout).body
    } catch {
      body = null
    }
    log.push({ what, argv: args, status: got.status, body })
    if (got.status !== 0 || body === null)
      throw new Error(`omne_seed ${what}: ${got.stdout.slice(0, 400)}${got.stderr.slice(0, 200)}`)
    return body
  }
  for (const each of seed.schedules ?? []) {
    const made = call(
      [
        'schedule',
        'create',
        '--definition-file',
        writeJson(`seed-${each.key}.json`, each.definition),
        '--create-id',
        `seed-${each.key}`,
      ],
      `schedule ${each.key}`,
    )
    values[each.key] = made.schedule
    values[`${each.key}.revision`] = made.revision
  }
  for (const each of seed.jobs ?? []) {
    const started = call(
      [
        'schedule',
        'start-job',
        '--work-file',
        writeJson(`seed-${each.key}.json`, each.work),
        '--start-id',
        `seed-${each.key}`,
      ],
      `job ${each.key}`,
    )
    values[each.key] = started.job
    const until = each.until ?? []
    if (until.length === 0) continue
    const deadline = Date.now() + (each.seconds ?? 180) * 1000
    let state = started.state
    while (!until.includes(state) && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 2500))
      state = call(['schedule', 'job', '--job', started.job], `job ${each.key} state`).state
    }
    if (!until.includes(state)) throw new Error(`omne_seed job ${each.key}: state ${state}`)
  }
  return { values, log }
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

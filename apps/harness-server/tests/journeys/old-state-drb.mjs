// An old state directory with DRBs under the new build: the build starts on it, the tables of `drb-3` are added,
// a session that followed a whole DRB still does, and that subscription is taken over as an intent at the first pass.
// usage: L_TREE=<tree of the new head> node old-state-drb.mjs <new run dir> <old run dir>.
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { journey, sleep } from './lib.mjs'

const [, , to, from] = process.argv
if (!existsSync(to)) {
  cpSync(from, to, { recursive: true })
  for (const name of ['install-root', 'serve.pid', 'head']) rmSync(join(to, name), { force: true })
}
const short = value => JSON.stringify(value ?? null).slice(0, 400)

/** The rows of a table of DRB in the tenant's storage, read without the server; null when the table is not there. */
function rowsOf(dir, table) {
  const domains = join(dir, 'os-home', 'server', 'state', 'storage', 'domains')
  for (const name of readdirSync(domains).filter(each => each.endsWith('.sqlite'))) {
    const db = new DatabaseSync(join(domains, name), { readOnly: true, timeout: 5000 })
    try {
      const has = db.prepare("select name from sqlite_master where name = 'drb_drbs'").get()
      if (has === undefined) continue
      const there = db.prepare('select name from sqlite_master where name = ?').get(table)
      return there === undefined ? null : db.prepare(`select * from ${table}`).all()
    } finally {
      db.close()
    }
  }
  return null
}

await journey('old-state-drb', '旧状态目录里的 DRB 与整份订阅在新构建上', async d => {
  const checks = []
  const check = (name, ok, detail) => {
    checks.push(ok)
    d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
  }
  check('旧状态里还没有订阅的三张表', rowsOf(d.dir, 'drb_intents') === null, '')
  const head = d.install()
  const started = await d.serve({})
  d.step(`新构建 ${head.slice(0, 9)} 在旧状态上：${JSON.stringify(started)}`)
  if (!started.accepting)
    return { result: '走不通', where: `起不来：${d.read('serve.err').slice(-800)}` }
  const drbs = (operation, body) =>
    d.call('drbs/v2', operation, body, { revision: 3 }).then(answer => answer.json)
  const open = (await drbs('list', { state: 'open', text: '', limit: 100 }))?.body?.drbs ?? []
  const shown = []
  for (const each of open) shown.push((await drbs('show', { drb: each.id }))?.body)
  const followed = shown.find(view => (view?.subscribers?.value ?? []).length > 0)
  check(
    '旧的 DRB 读得出，其中一份有会话订着整份',
    open.length > 0 && followed !== undefined,
    short(shown.map(view => [view?.drb?.definition?.title, view?.subscribers])),
  )
  if (followed === undefined) return { result: '走不通', where: '旧状态里没有被订着的 DRB' }
  const drb = followed.drb.id
  const before = followed.subscribers.value
  check(
    '订阅的三张表加上了，开始时是空的或只有认过来的',
    Array.isArray(rowsOf(d.dir, 'drb_intents')) && Array.isArray(rowsOf(d.dir, 'drb_written')),
    short([rowsOf(d.dir, 'drb_intents')?.length, rowsOf(d.dir, 'drb_written')?.length]),
  )
  // Any commit hands the outbox over; the first handing over of a tenant takes the old subscriptions over.
  const noted = await drbs('note', {
    drb,
    member: null,
    words: '旧状态上留一句',
    request: 'old-state-drb-n1',
  })
  let intents = []
  for (let turn = 0; turn < 20 && intents.length === 0; turn += 1) {
    await sleep(1500)
    intents = (rowsOf(d.dir, 'drb_intents') ?? []).filter(row => row.drb === drb)
  }
  const record = (await drbs('history', { drb, after: 0, limit: 100, kinds: ['note'] }))?.body
  check(
    '新留的一句反馈写得进、读得回',
    noted?.outcome === 'succeeded' &&
      (record?.notes ?? []).some(each => each.words === '旧状态上留一句'),
    short([noted?.outcome, record?.notes?.length, record?.more]),
  )
  const adopted = intents.map(row => JSON.parse(row.record))
  check(
    '原来的整份订阅被认成意图：每个订着的会话一条，整份，弱',
    before.every(session =>
      adopted.some(
        intent =>
          intent.recipient?.consumer === session &&
          intent.member === null &&
          intent.level === 'weak',
      ),
    ),
    short(adopted.map(intent => [intent.recipient, intent.member, intent.level])),
  )
  const after = (await drbs('show', { drb }))?.body?.subscribers?.value ?? []
  check(
    '认过来之后订着的会话没有少',
    before.every(session => after.includes(session)),
    short([before, after]),
  )
  const rows = (rowsOf(d.dir, 'drb_written') ?? []).map(row => JSON.parse(row.record))
  check(
    '通知里原有的那条订阅记成「原来就有」或已写上，没有一条被拒',
    rows.length > 0 && rows.every(row => row.state === 'theirs' || row.state === 'written'),
    short(rows.map(row => [row.recipient, row.target?.kind, row.state, row.reason])),
  )
  await d.down()
  return { result: checks.every(Boolean) ? '走通' : '走不通' }
})

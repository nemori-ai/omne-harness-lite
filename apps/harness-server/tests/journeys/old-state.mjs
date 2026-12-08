// An old state directory under the new build: the state a run of an earlier head made is served by this head.
// usage: L_TREE=<tree of the new head> node old-state.mjs <new run dir> <old run dir>.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey, sleep } from './lib.mjs'

const [, , to, from] = process.argv
if (!existsSync(to)) {
  cpSync(from, to, { recursive: true })
  for (const name of ['install-root', 'serve.pid', 'head']) rmSync(join(to, name), { force: true })
}

await journey('old-state', '旧状态目录在新构建上起得来', async d => {
  const head = d.install()
  const started = await d.serve({})
  d.step(`新构建 ${head.slice(0, 9)} 在旧状态上：${JSON.stringify(started)}`)
  if (!started.accepting)
    return { result: '走不通', where: `起不来：${d.read('serve.err').slice(-800)}` }
  const listed = d.omne(['list-sessions'])
  d.step(`列会话 exit ${String(listed.status)}：${listed.stdout.slice(0, 300)}`)
  const sessions = JSON.parse(listed.stdout).body?.sessions ?? []
  const ids = [...sessions]
    .sort((a, b) => Number(b.relation === 'main') - Number(a.relation === 'main'))
    .map(each => each.session)
  if (ids.length === 0) return { result: '走不通', where: '旧会话一个也列不出' }
  // A session the desktop app made is not known to the CLI: each command names the owner.
  const { tenantId } = JSON.parse(readFileSync(join(d.dir, 'omne-home', 'login.json'), 'utf8'))
  const tenant = typeof tenantId === 'string' ? tenantId : JSON.stringify(tenantId)
  const of = (verb, more = []) => d.omne([verb, '--session', ids[0], '--tenant', tenant, ...more])
  const history = of('read-history')
  const entries = (history.stdout.match(/^#\d+ /gmu) ?? []).length
  const before = (history.stdout.match(/^#\d+ run\.terminal:/gmu) ?? []).length
  d.step(`旧会话 ${ids[0]} 的历史 ${String(entries)} 条，已结束 ${String(before)} 轮`)
  writeFileSync(join(d.dir, 'old.id'), ids[0])
  const sent = of('send-input', ['--text', '只回答一个字：好'])
  d.step(`发一条输入：exit ${String(sent.status)} ${sent.stderr.slice(0, 200)}`)
  let waited = { timeout: true }
  for (const until = Date.now() + 8 * 60_000; Date.now() < until; await sleep(4000)) {
    const text = of('read-history').stdout
    const ended = (text.match(/^#\d+ run\.terminal:[^\n]*/gmu) ?? []).length
    if (ended > before) {
      waited = { ended, last: text.match(/^#\d+ run\.terminal:[^\n]*/gmu).at(-1) }
      break
    }
  }
  d.step(`旧会话上新的一轮：${JSON.stringify(waited)}`)
  const ok = entries > 0 && waited.ended === before + 1 && /completed/u.test(waited.last)
  return ok
    ? { result: '走通', where: '' }
    : { result: '走不通', where: JSON.stringify({ entries, waited }) }
})

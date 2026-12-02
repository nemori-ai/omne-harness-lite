// An old state directory under the new build: the state a run of an earlier head made is served by this head.
// usage: L_TREE=<tree of the new head> node old-state.mjs <new run dir> <old run dir>.
import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey } from './lib.mjs'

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
  const ids = (JSON.parse(listed.stdout).body?.sessions ?? []).map(each => each.session)
  if (ids.length === 0) return { result: '走不通', where: '旧会话一个也列不出' }
  const history = d.omne(['read-history', '--session', ids[0]])
  const entries = (history.stdout.match(/^#\d+ /gmu) ?? []).length
  const before = (history.stdout.match(/^#\d+ run\.terminal:/gmu) ?? []).length
  d.step(`旧会话 ${ids[0]} 的历史 ${String(entries)} 条，已结束 ${String(before)} 轮`)
  writeFileSync(join(d.dir, 'old.id'), ids[0])
  d.omne(['send-input', '--session', ids[0], '--text', '只回答一个字：好'])
  const waited = await d.wait('old', before + 1, 5)
  d.step(`旧会话上新的一轮：${JSON.stringify(waited)}`)
  const ok = entries > 0 && waited.ended === before + 1
  return ok
    ? { result: '走通', where: '' }
    : { result: '走不通', where: JSON.stringify({ entries, waited }) }
})

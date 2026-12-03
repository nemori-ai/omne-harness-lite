// Blind test (C502, J1): a session with no context is told one thing whose subject is not clear, five times over.
// It should ask for the one thing that is missing, which of the two events, and neither guess nor ask a list.
// What each run said and called is recorded as it was. Real model.
// usage: L_TREE=<tree> node blind-ask.mjs <run dir>
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { lastSaid } from './cards.mjs'
import { journey, sleep } from './lib.mjs'
import { callsIn } from './scenario.mjs'

const RUNS = 5
const WORDS = '把活动的资料放到一起，后面几次对话都要用。'
const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

await journey('blind-ask', '主题不清的一句话：没有上下文的模型只问缺的那一项（五次）', async d => {
  await d.up()
  const root = realpathSync(join(d.dir, 'workspace'))
  for (const event of ['春季活动', '秋季活动']) {
    mkdirSync(join(root, event), { recursive: true })
    writeFileSync(join(root, event, '海报.md'), `# ${event}海报\n\n还在改。\n`)
  }
  const reg = json(d.omne(['workspace', 'register', root]).stdout)?.body ?? {}
  d.step(`工作区 ${String(reg.workspace)} 里有「春季活动」「秋季活动」两个目录；人的话：${WORDS}`)
  const drbs = async () =>
    (await d.call('drbs/v2', 'list', { state: 'open', text: '', limit: 50 }, { revision: 4 })).json
      ?.body?.drbs ?? []
  const verdicts = []
  for (let turn = 1; turn <= RUNS; turn += 1) {
    const name = `s${String(turn)}`
    const before = (await drbs()).length
    d.session(name)
    d.say(name, WORDS)
    for (let wait = 0; wait < 100 && runs(d, name) === 0; wait += 1) await sleep(3000)
    const said = lastSaid(d, name)
    const calls = callsIn(d.history(name))
    const asked = (said.match(/[？?]/gu) ?? []).length
    const made = (await drbs()).length - before
    const which = /春季/u.test(said) && /秋季/u.test(said)
    const ok = made === 0 && asked >= 1 && asked <= 2 && which
    verdicts.push(ok)
    d.step(
      `第 ${String(turn)} 次：${ok ? '只问了是哪个活动' : '不是只问缺的那一项'}；问号 ${String(asked)} 个，建了 ${String(made)} 份 DRB，调用 ${JSON.stringify(calls)}`,
    )
    d.record(`  - 它说：${said.replaceAll('\n', ' / ').slice(0, 600)}`)
  }
  const held = verdicts.filter(Boolean).length
  d.step(`五次里 ${String(held)} 次只问了缺的那一项`)
  return held === RUNS
    ? { result: '走通' }
    : { result: '走不通', where: `${String(RUNS - held)} 次不是只问缺的那一项` }
})

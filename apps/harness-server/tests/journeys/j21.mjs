// Journey 21 (J-DRB03, S-DRB18, S-DRB21): the person asks a busy session to take a piece of work over and sees where
// it went: waiting while that session is held by its own work, then ended with the round that took it; leaves a
// remark that the session following the DRB reads as a remark; after a restart both are still read. Real model.
// usage: L_TREE=<tree> node j21.mjs <run dir>
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey, sleep } from './lib.mjs'
import { askingMode, pendingCards, reply } from './cards.mjs'

const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const short = value => JSON.stringify(value ?? null).slice(0, 400)
const said = (d, name) => {
  const lines = d.history(name).split('\n')
  const last = lines.findLastIndex(line => /^#\d+ message\.assistant: (?!\[tool call)/u.test(line))
  return last < 0
    ? ''
    : lines
        .slice(last)
        .join('\n')
        .replace(/^#\d+ message\.assistant: /u, '')
}
const once = card =>
  (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id

await journey('j21', '请正忙的会话接手并看它的去向；留一句反馈；重启之后都在', async d => {
  const checks = []
  const check = (name, ok, detail) => {
    checks.push(ok)
    d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
  }
  /** Says a thing to a session and lets through the cards it raises, until its round ends. */
  async function tell(name, text, minutes = 10) {
    const before = runs(d, name)
    d.say(name, text)
    const until = Date.now() + minutes * 60_000
    while (Date.now() < until && runs(d, name) === before) {
      const card = pendingCards(d, name)[0]?.card
      if (card !== undefined)
        reply(d, card, String(once(card)), `j21-${name}-${String(Date.now())}`)
      await sleep(3000)
    }
    return runs(d, name) > before
  }
  // The same protocol the DRB page speaks, at the revision that carries where a handoff went.
  const drbs = (operation, body) =>
    d.call('drbs/v2', operation, body, { revision: 2 }).then(answer => answer.json)
  const show = async id => (await drbs('show', { drb: id }))?.body
  const fateOf = async (id, request) =>
    ((await show(id))?.handoffs ?? []).find(each => each.what?.input === request)?.fate

  await d.up()
  const root = realpathSync(join(d.dir, 'workspace'))
  mkdirSync(join(root, '草稿箱'), { recursive: true })
  writeFileSync(join(root, '草稿箱', '海报.md'), '# 春季活动海报\n\n活动日期：5 月 11 日。\n')
  const reg = JSON.parse(d.omne(['workspace', 'register', root]).stdout).body ?? {}

  d.session('a')
  await tell(
    'a',
    `下周有个春季活动，海报的稿子在工作区 ${reg.workspace}（实例 ${reg.instance}）的「草稿箱」目录里。这件事会跨好几次对话，请把资料放在一起，取名「春季活动海报」，并让这次对话接着用它。`,
  )
  const listed = (await drbs('list', { state: 'open', text: '', limit: 50 }))?.body?.drbs ?? []
  const drb = listed[0]?.id
  check(
    'agent 建了一份资料，会话用着它',
    typeof drb === 'string',
    short(listed.map(each => each.definition?.title)),
  )
  if (typeof drb !== 'string') return { result: '走不通', where: '没有建出 DRB' }

  d.session('b')
  await tell('b', `这次对话也用「春季活动海报」这份资料（${drb}），并订它的变化。只回答「好了」。`)
  const subscribers = (await show(drb))?.subscribers
  check(
    '第二个会话用着它并订了它的变化',
    JSON.stringify(subscribers ?? '').includes(d.read('b.id').trim()),
    short(subscribers),
  )

  // B is busy: it is held by a card of its own work, which the person has not answered yet.
  askingMode(d, 'b')
  d.say('b', '在草稿箱里新写一个文件 预热.md，内容是一句活动预热的话。')
  let held
  for (let turn = 0; turn < 60 && held === undefined; turn += 1) {
    held = pendingCards(d, 'b')[0]?.card
    if (held === undefined) await sleep(3000)
  }
  check(
    '第二个会话正忙：它自己的一件事停在放行卡上',
    held !== undefined,
    short(held?.question?.title),
  )

  const handed = await drbs('handoff', {
    drb,
    to: d.read('b.id').trim(),
    request: 'j21-h1',
    words: '把海报稿里的活动日期改成 5 月 12 日，改完告诉我改了哪一行。',
  })
  const waiting = await fateOf(drb, 'j21-h1')
  check(
    '请它接手之后，接手的记录写着「在等」',
    handed?.outcome === 'succeeded' && waiting?.kind === 'waiting',
    short([handed?.outcome, waiting]),
  )

  if (held !== undefined) reply(d, held, String(once(held)), 'j21-b-own')
  const seen = [waiting?.kind]
  const until = Date.now() + 12 * 60_000
  let fate = waiting
  while (Date.now() < until && fate?.kind !== 'ended') {
    const card = pendingCards(d, 'b')[0]?.card
    if (card !== undefined) reply(d, card, String(once(card)), `j21-b-${String(Date.now())}`)
    await sleep(4000)
    fate = await fateOf(drb, 'j21-h1')
    if (fate?.kind !== seen.at(-1)) seen.push(fate?.kind)
  }
  const order = ['waiting', 'working', 'ended']
  const forward = seen.every(
    (kind, at) => at === 0 || order.indexOf(kind) >= order.indexOf(seen[at - 1]),
  )
  const inHistory = typeof fate?.run === 'string' && d.history('b').includes(fate.run)
  check(
    '它忙完自己的事之后接手：记录从在等走到处理完，带着那一轮',
    fate?.kind === 'ended' && fate.outcome === 'completed' && forward && inHistory,
    short([seen, fate]),
  )
  const poster = existsSync(join(root, '草稿箱', '海报.md'))
    ? d.read('workspace/草稿箱/海报.md')
    : ''
  check(
    '接手的事真的做了：稿子里的日期改成了 12 日',
    /12\s*日/u.test(poster),
    short(poster.slice(0, 120)),
  )

  // The person names the member as the page does: by its id, as show gives it.
  const member = (await show(drb))?.drb?.definition?.members?.[0]?.id ?? null
  const remark = { drb, member, words: '主标题太长，压到十个字以内。', request: 'j21-n1' }
  const noted = await drbs('note', remark)
  const again = await drbs('note', remark)
  const record = (await drbs('history', { drb, after: 0, limit: 100, kinds: ['note'] }))?.body
  check(
    '人留了一句反馈：经手里一条，同一个请求再留一次不多一条',
    noted?.outcome === 'succeeded' &&
      again?.outcome === 'no-change' &&
      (record?.notes ?? []).length === 1,
    short([noted, again?.outcome, record?.notes?.map(each => each.words)]),
  )
  await tell('b', '这份资料上最近有人留反馈吗？原话是什么？只回答原话。')
  const heard = said(d, 'b')
  check('订了的会话读得到这句反馈', heard.includes('十个字'), short(heard.slice(0, 200)))
  const asInput = (d.history('b').match(/^#\d+ message\.user: [^\n]*十个字/gmu) ?? []).length
  check('反馈没有变成那个会话的一条用户输入', asInput === 0, String(asInput))

  await d.down()
  const again2 = await d.serve({})
  const after = again2.accepting ? await fateOf(drb, 'j21-h1') : undefined
  const kept = again2.accepting
    ? (await drbs('history', { drb, after: 0, limit: 100, kinds: ['note'] }))?.body
    : undefined
  check(
    '重启服务之后，去向与反馈都还读得到',
    after?.kind === 'ended' && after.run === fate?.run && (kept?.notes ?? []).length === 1,
    short([after, kept?.notes?.length]),
  )
  d.record(
    `- DRB：\`${drb}\`；会话 b：\`${d.read('b.id').trim()}\`；那一轮：\`${String(fate?.run)}\``,
  )
  if (process.env.J21_KEEP !== '1') await d.down()
  return { result: checks.every(Boolean) ? '走通' : '走不通' }
})

// Journey 23 (C290): subscriptions follow the DRB. One session follows only a mail thread and gets its replies;
// another follows the whole DRB and gets the reply and what was done through it; asleep, a reply reaches nobody, and
// waking tells those who follow the whole; after release nothing arrives; an endpoint that ends its events or goes
// away is shown as such, with what it last was. Real model; the person's words name no tool.
// usage: L_TREE=<tree> node j23.mjs <run dir>
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey, sleep } from './lib.mjs'
import { pendingCards, reply } from './cards.mjs'

const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const short = value => JSON.stringify(value ?? null).slice(0, 500)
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
const INBOX =
  '看看你的收件箱：把里面每条通知的标题原样列出来，一条一行；是张三回信的，另把回信的原话贴出来。一条都没有就只说「没有」。'

await journey(
  'j23',
  '只订一段往来与订整份；睡着与释放之后不再到达；接入点断开时如实显示',
  async d => {
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
    }
    async function tell(name, text, minutes = 10) {
      const before = runs(d, name)
      d.say(name, text)
      const until = Date.now() + minutes * 60_000
      while (Date.now() < until && runs(d, name) === before) {
        const card = pendingCards(d, name)[0]?.card
        if (card !== undefined)
          reply(d, card, String(once(card)), `j23-${name}-${String(Date.now())}`)
        await sleep(3000)
      }
      return runs(d, name) > before
    }
    /** What a session answers when asked to list its inbox. */
    async function inbox(name) {
      await tell(name, INBOX)
      return said(d, name)
    }
    // The protocol the DRB page speaks, at the revision that carries freshness, standing and wakes.
    const drbs = (operation, body) =>
      d.call('drbs/v2', operation, body, { revision: 3 }).then(answer => answer.json)
    const show = async id => (await drbs('show', { drb: id }))?.body
    const sessionOf = name => d.read(`${name}.id`).trim()

    await d.up()
    const root = realpathSync(join(d.dir, 'workspace'))
    mkdirSync(join(root, '草稿箱'), { recursive: true })
    writeFileSync(join(root, '草稿箱', '海报.md'), '# 春季活动海报\n\n活动日期：5 月 11 日。\n')
    const reg = JSON.parse(d.omne(['workspace', 'register', root]).stdout).body ?? {}
    spawn(
      process.execPath,
      [
        '--experimental-strip-types',
        join(import.meta.dirname, 'mcp-mail-peer.mjs'),
        d.file('peer.json'),
      ],
      {
        env: { ...process.env, L_TREE: process.env.L_TREE ?? '' },
        detached: true,
        stdio: ['ignore', openSync(d.file('peer.out'), 'a'), openSync(d.file('peer.err'), 'a')],
      },
    )
    for (let i = 0; i < 30 && !existsSync(d.file('peer.json')); i += 1) await sleep(1000)
    const peer = JSON.parse(readFileSync(d.file('peer.json'), 'utf8'))
    const at = async path => (await fetch(`${peer.control}${path}`)).json()
    const replied = words => at(`/reply?thread=t-42&text=${encodeURIComponent(words)}`)
    d.omne([
      'asset',
      'create',
      'mcp:mail',
      '--data',
      '{"name":"mail","transport":"streamable-http","auth":"none"}',
    ])
    d.omne(['setting', 'set', 'mcp:mail', 'target', '--value', JSON.stringify(peer.target)])
    d.omne(['setting', 'set', 'mcp:mail', 'program-calls', '--value', 'true'])
    d.omne(['mcp', 'refresh', 'mail'])
    d.step(`测试邮件服务在 ${peer.target}`)

    // 1: a keeps the drafts and the thread with 张三 together, and follows the thread alone.
    d.session('a')
    await tell(
      'a',
      `下周有个春季活动。海报的稿子在工作区 ${reg.workspace}（实例 ${reg.instance}）的「草稿箱」目录里，和张三的邮件往来是接入点 mail 的线程 t-42。这件事会跨好几次对话：请把这两样放进一份资料，取名「春季活动」，让这次对话用它。然后只盯张三的回信：只订「邮件往来」这一样的变化，这份资料别的变化不用告诉你。`,
      12,
    )
    const listed = (await drbs('list', { state: 'open', text: '', limit: 50 }))?.body?.drbs ?? []
    const drb = listed[0]?.id
    if (typeof drb !== 'string') return { result: '走不通', where: '没有建出 DRB' }
    const first = await show(drb)
    const mail = (first?.members ?? []).find(m => m.member?.ref?.kind === 'mcp.endpoint')
    const drafts = (first?.members ?? []).find(m => m.member?.ref?.kind === 'workspace')
    check(
      'agent 建了一份资料：草稿箱与邮件往来两样都可用，会话用着它',
      mail?.availability?.state === 'ready' &&
        drafts?.availability?.state === 'ready' &&
        JSON.stringify(first?.users ?? '').includes(sessionOf('a')),
      short(first?.members?.map(m => [m.member?.role?.name, m.availability?.state])),
    )
    check(
      '它只订了邮件往来这一样：整份的订阅者里没有它',
      !JSON.stringify(first?.subscribers ?? '').includes(sessionOf('a')) &&
        mail?.changes?.state === 'observable',
      short([first?.subscribers, mail?.changes]),
    )

    // 2: b uses the same DRB and follows the whole of it.
    d.session('b')
    await drbs('use', { drb, session: sessionOf('b'), controlId: 'j23-use-b' })
    await tell(
      'b',
      `这次对话也用「春季活动」这份资料（${drb}），并订它整份的变化。只回答「订好了」。`,
    )
    check(
      '第二个会话订了整份',
      JSON.stringify((await show(drb))?.subscribers ?? '').includes(sessionOf('b')),
      short((await show(drb))?.subscribers),
    )

    // 3: a reply comes, and the person changes the draft through the DRB.
    await replied('回信甲：主标题用蓝色')
    const opened = await drbs('do', {
      drb,
      request: null,
      operation: `${drafts?.member?.id}.read`,
      input: { path: '海报.md' },
    })
    const version = JSON.stringify(opened ?? '').match(/version(?:\\?":\\?"|=\\+")([^"\\]+)/u)?.[1]
    const edited = await drbs('do', {
      drb,
      request: 'j23-person-edit',
      operation: `${drafts?.member?.id}.replace`,
      input: {
        path: '海报.md',
        expected_version: version,
        text: '# 春季活动海报\n\n活动日期：5 月 12 日。\n',
      },
    })
    check(
      '人经资料改了草稿：文件里的日期变了',
      edited?.outcome === 'succeeded' && /12 日/u.test(d.read('workspace/草稿箱/海报.md')),
      short([version, edited?.outcome, edited?.body?.reason]),
    )
    await sleep(8000)
    const a1 = await inbox('a')
    const b1 = await inbox('b')
    check(
      '只订往来的会话收到回信，没有收到「改草稿」这件事',
      a1.includes('回信甲') && !/做了/u.test(a1),
      short(a1.slice(0, 300)),
    )
    check(
      '订整份的会话收到回信，也收到有人经资料改了草稿',
      b1.includes('回信甲') && /做了 replace/u.test(b1),
      short(b1.slice(0, 300)),
    )

    // 4: the DRB sleeps once it was idle a minute; a reply while it sleeps reaches nobody; waking tells b.
    const slow = await drbs('adjust', {
      drb,
      expected: (await show(drb))?.drb?.definition?.revision,
      change: { sleep: { kind: 'idle', afterMinutes: 1 } },
    })
    d.step(`人把它改成闲一分钟就睡：${short(slow?.outcome)}；等闲置检查（每五分钟一遍）`)
    const until = Date.now() + 11 * 60_000
    let standing = (await show(drb))?.standing
    while (Date.now() < until && standing !== 'sleeping') {
      await sleep(15_000)
      standing = (await show(drb))?.standing
    }
    check('它睡着了', standing === 'sleeping', String(standing))
    await replied('回信乙：副标题用绿色')
    await sleep(8000)
    await tell('b', '看一下「春季活动」这份资料现在的样子，只回答它有几样成员。')
    const woke = await show(drb)
    const waking = (woke?.wakes ?? []).at(-1)
    check(
      '会话再用它时它醒了，经手里有一条「醒来」写着每样核对到了没有',
      woke?.standing === 'awake' &&
        (waking?.members ?? []).length === 2 &&
        waking.members.every(each => typeof each.verified === 'boolean'),
      short([woke?.standing, waking?.members]),
    )
    await sleep(8000)
    const a2 = await inbox('a')
    const b2 = await inbox('b')
    check(
      '睡着时来的回信没有人收到',
      !a2.includes('回信乙') && !b2.includes('回信乙'),
      short([a2.slice(0, 200), b2.slice(0, 200)]),
    )
    check('订整份的会话收到一条「醒了」', b2.includes('醒了'), short(b2.slice(0, 300)))
    await replied('回信丙：落款写市场部')
    await sleep(8000)
    const a3 = await inbox('a')
    check(
      '醒来之后往来的订阅回来了：新的回信照常到',
      a3.includes('回信丙'),
      short(a3.slice(0, 300)),
    )

    // 5: the person releases it; nothing of it arrives afterwards.
    const impact = await drbs('impact', { drb, action: 'release' })
    const released = await drbs('release', { drb, basis: impact?.body?.basis })
    d.step(`人释放了它：${short(released?.outcome)}`)
    await sleep(10_000)
    await replied('回信丁：海报不做了')
    await sleep(8000)
    const a4 = await inbox('a')
    const b4 = await inbox('b')
    check(
      '释放之后来的回信没有人收到',
      (await show(drb))?.standing === 'released' &&
        !a4.includes('回信丁') &&
        !b4.includes('回信丁'),
      short([a4.slice(0, 200), b4.slice(0, 200)]),
    )
    check('订整份的会话收到释放的通知', /已释放/u.test(b4), short(b4.slice(0, 300)))

    // 6: a DRB of the thread alone; the endpoint ends its events, then goes away.
    const made = await drbs('create', {
      title: '张三的往来',
      purpose: '只看张三的回信',
      scope: '',
      request: 'j23-thread',
      members: [
        {
          ref: { kind: 'mcp.endpoint', identity: 'mail', scope: { thread: 't-42' } },
          role: { name: '邮件往来', purpose: '张三的回信' },
        },
      ],
    })
    const thread = made?.body?.drb?.id
    d.session('c')
    await drbs('use', { drb: thread, session: sessionOf('c'), controlId: 'j23-use-c' })
    await tell(
      'c',
      `这次对话用「张三的往来」这份资料（${thread}），并订它整份的变化。只回答「订好了」。`,
    )
    await replied('回信戊：周三前给我终稿')
    await sleep(8000)
    const c1 = await inbox('c')
    const watched = (await show(thread))?.members?.[0]
    check(
      '新的一份照常收到回信，查看时写着在看',
      c1.includes('回信戊') &&
        watched?.availability?.state === 'ready' &&
        watched?.changes?.standing?.state === 'watching',
      short([c1.slice(0, 200), watched?.availability, watched?.changes?.standing]),
    )
    await at('/end')
    let cut
    for (let turn = 0; turn < 20 && cut?.state !== 'interrupted'; turn += 1) {
      await sleep(3000)
      cut = (await show(thread))?.members?.[0]?.changes?.standing
    }
    check(
      '对端结束了事件之后，查看时写着观察断了、从何时起、为什么',
      cut?.state === 'interrupted' && typeof cut.since === 'string' && cut.reason !== '',
      short(cut),
    )
    process.kill(peer.pid, 'SIGTERM')
    await sleep(3000)
    d.omne(['mcp', 'refresh', 'mail'])
    const gone = (await show(thread))?.members?.[0]?.availability
    check(
      '接入点连不上之后，查看时不说可用：写着此刻核实不了，带最后已知的状态与核实的时刻',
      gone?.state === 'basis-unavailable' &&
        gone.lastKnown?.state === 'ready' &&
        typeof gone.lastKnown?.at === 'string',
      short(gone),
    )
    d.record(
      `- DRB：\`${drb}\`、\`${String(thread)}\`；会话 a、b、c：\`${sessionOf('a')}\`、\`${sessionOf('b')}\`、\`${sessionOf('c')}\``,
    )
    if (process.env.J23_KEEP !== '1') await d.down()
    return { result: checks.every(Boolean) ? '走通' : '走不通' }
  },
)

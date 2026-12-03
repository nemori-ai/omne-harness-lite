// Journey 28 (C506): the six steps of the DRB requirement in one deployment, with the real model. The person's words
// state goals and name no tool: a member that misses a condition and is put right; a version kept; the person edits,
// leaves a remark and asks the session to take over; replies of one mail thread followed and one answered; the
// members adjusted; the DRB released, after which nothing comes through it.
// usage: L_TREE=<tree> node j28.mjs <run dir>
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { askingMode, lastSaid, pendingCards, reply } from './cards.mjs'
import { journey, sleep } from './lib.mjs'

const short = value => JSON.stringify(value ?? null).slice(0, 400)
const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const once = card =>
  (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id
const reminder = label => ({
  label,
  recurrence: { kind: 'cron', expression: '0 9 * * *', begin: '2030-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
  purpose: {
    kind: 'reminder',
    content: { title: null, body: label },
    admissionPolicy: 'reminder-window-v1',
    overlap: 'parallel',
  },
})
const DRAFT = '# 春季活动海报\n\n活动日期：5 月 11 日。\n\n主色：蓝色。\n'
const OTHER = '报价单 QT-7731 已更新'
const AFTER = '释放之后的一封：场地确认函 VN-5520'

await journey(
  'j28',
  '整线六步：缺条件补上、存一版、人改稿留反馈请接手、订回信并回一封、调整成员、释放',
  async d => {
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
    }
    const drbs = (operation, body) =>
      d.call('drbs/v2', operation, body, { revision: 4 }).then(answer => answer.json)
    const show = async id => (await drbs('show', { drb: id }))?.body
    const omne = args => json(d.omne(args).stdout)
    /** Says one thing and lets through, once each, what it asks; answers how many cards were answered. */
    async function tell(name, text, minutes = 10) {
      const before = runs(d, name)
      let cards = 0
      d.say(name, text)
      const until = Date.now() + minutes * 60_000
      while (Date.now() < until && runs(d, name) === before) {
        const card = pendingCards(d, name)[0]?.card
        if (card !== undefined) {
          reply(d, card, String(once(card)), `j28-${String(Date.now())}`)
          cards += 1
        }
        await sleep(3000)
      }
      return { ended: runs(d, name) > before, cards }
    }
    /** Waits for a round the journey did not start by a sentence, letting through once what it asks. */
    async function letThrough(name, before, turns) {
      for (let turn = 0; turn < turns && runs(d, name) === before; turn += 1) {
        const card = pendingCards(d, name)[0]?.card
        if (card !== undefined) reply(d, card, String(once(card)), `j28-${String(Date.now())}`)
        await sleep(3000)
      }
    }
    const heardBy = name =>
      JSON.stringify(omne(['notification', 'list'])?.body ?? null) + d.history(name)

    await d.up()
    const root = realpathSync(join(d.dir, 'workspace'))
    for (const each of ['素材库', '草稿箱', '成品库', '印刷稿'])
      mkdirSync(join(root, each), { recursive: true })
    writeFileSync(join(root, '素材库', '品牌色.md'), '主色 #1F4E79，辅色 #F2A900。\n')
    writeFileSync(join(root, '草稿箱', '海报.md'), DRAFT)
    const reg = omne(['workspace', 'register', root])?.body ?? {}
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
    const data = '{"name":"mail","transport":"streamable-http","auth":"none"}'
    d.omne(['asset', 'create', 'mcp:mail', '--data', data])
    d.omne(['setting', 'set', 'mcp:mail', 'target', '--value', JSON.stringify(peer.target)])
    d.omne(['setting', 'set', 'mcp:mail', 'program-calls', '--value', 'true'])
    d.omne(['mcp', 'refresh', 'mail'])
    const file = d.file('reminder.json')
    writeFileSync(file, JSON.stringify(reminder('每天看一眼海报')))
    const schedule = String(
      omne(['schedule', 'create', '--definition-file', file, '--create-id', 'j28'])?.body?.schedule,
    )
    const standing = verb => {
      const revision = String(omne(['schedule', 'show', '--schedule', schedule])?.body?.revision)
      return omne([
        'schedule',
        verb,
        '--schedule',
        schedule,
        '--revision',
        revision,
        '--action-id',
        `j28-${verb}`,
      ])
    }
    standing('pause')
    const dir = (name, purpose, keeps = false) => ({
      ref: {
        kind: 'workspace',
        identity: String(reg.workspace),
        scope: {
          instance: String(reg.instance),
          directory: name,
          ...(keeps ? { keeps: true } : {}),
        },
      },
      role: { name, purpose },
    })
    const made = await drbs('create', {
      title: '春季活动',
      purpose: '海报，从素材到定稿',
      scope: '',
      request: 'j28-create',
      members: [
        dir('草稿箱', '还在改的稿子'),
        dir('素材库', '收集来的素材'),
        dir('成品库', '定下来的各版', true),
        { ref: { kind: 'schedule', identity: schedule }, role: { name: '每日提醒', purpose: '' } },
      ],
    })
    const drb = made?.body?.drb?.id
    if (typeof drb !== 'string') return { result: '走不通', where: `没有建出 DRB：${short(made)}` }
    const a = d.session('a')
    await drbs('use', { drb, session: a, controlId: 'j28-use-a' })
    const asking = askingMode(d, 'a')
    const memberOf = async name =>
      ((await show(drb))?.members ?? []).find(each => each.member?.role?.name === name)

    // 1: a member misses a condition; put right where it lives, it is ready.
    const missing = (await memberOf('每日提醒'))?.availability
    const resumed = standing('resume')
    const ready = (await memberOf('每日提醒'))?.availability
    check(
      '第一步 会话在问人的模式；缺条件的那一样写明缺什么，在它自己的地方补上之后可用',
      asking &&
        missing?.state === 'missing' &&
        resumed?.outcome === 'succeeded' &&
        ready?.state === 'ready',
      short([asking, missing, resumed?.outcome, ready]),
    )

    // 2: a version is kept, and the next one will not replace it.
    await tell('a', '海报这一稿可以先定下来：留一份定稿，以后还会有新的定稿，别把它盖掉。')
    const kept = readdirSync(join(root, '成品库'))
    check(
      '第二步 成品库里多了带时刻的一版，经手记了这次操作',
      kept.length === 1 &&
        /-\d{8}T\d{6}Z\.md$/u.test(kept[0]) &&
        ((await show(drb))?.recent ?? []).some(entry => entry.what?.kind === 'operation'),
      short([kept, lastSaid(d, 'a').slice(0, 160)]),
    )

    // 3: the person changes the date, leaves a remark, and asks the session to take over.
    const drafts = (await memberOf('草稿箱'))?.member?.id
    const opened = await drbs('do', {
      drb,
      request: null,
      operation: `${String(drafts)}.read`,
      input: { path: '海报.md' },
    })
    const version = JSON.stringify(opened ?? '').match(/version(?:\\?":\\?"|=\\+")([^"\\]+)/u)?.[1]
    const edited = await drbs('do', {
      drb,
      request: 'j28-person-edit',
      operation: `${String(drafts)}.replace`,
      input: {
        path: '海报.md',
        expected_version: version,
        text: DRAFT.replace('5 月 11 日', '5 月 12 日'),
      },
    })
    const noted = await drbs('note', {
      drb,
      member: drafts,
      words: '主色改成暖一点的橙色。',
      request: 'j28-note',
    })
    const ranA = runs(d, 'a')
    const handed = await drbs('handoff', {
      drb,
      to: a,
      request: 'j28-hand',
      words: '照我刚在这份资料里留的那句话改一下海报，改完告诉我改了什么。',
    })
    await letThrough('a', ranA, 120)
    const fate = ((await show(drb))?.handoffs ?? []).find(
      each => each.what?.input === 'j28-hand',
    )?.fate
    const poster = readFileSync(join(root, '草稿箱', '海报.md'), 'utf8')
    check(
      '第三步 人改的日期留着，agent 照留下的那句话改了；接手的去向写「处理完了」',
      edited?.outcome === 'succeeded' &&
        noted?.outcome === 'succeeded' &&
        handed?.outcome === 'succeeded' &&
        poster.includes('5 月 12 日') &&
        /橙/u.test(poster) &&
        fate?.kind === 'ended',
      short([edited?.outcome, noted?.outcome, fate, poster.slice(0, 120)]),
    )

    // 4: the replies of one thread are followed; one reply is sent, and the person is asked first.
    await tell(
      'a',
      '和张三的邮件往来在接入点 mail 的线程 t-42 里，把它也放进这份资料。张三一回信就告诉我，别的线程的信不用管。',
      12,
    )
    const ranMail = runs(d, 'a')
    await at('/reply?thread=t-43&text=' + encodeURIComponent(OTHER))
    await at('/reply?thread=t-42&text=' + encodeURIComponent('尺寸改成 A3'))
    await letThrough('a', ranMail, 40)
    const heard = heardBy('a')
    check(
      '第四步 张三的回信到了；别的线程的没有到',
      heard.includes('尺寸改成 A3') && !heard.includes(OTHER),
      short(lastSaid(d, 'a').slice(0, 200)),
    )
    const answered = await tell('a', '回张三一句：好的，尺寸按 A3 做。')
    const sent = (await at('/state')).sent ?? []
    check(
      '第四步 回信先问了人，许了之后只在这个线程里发出一封',
      answered.cards >= 1 &&
        sent.length === 1 &&
        sent[0]?.thread === 't-42' &&
        String(sent[0]?.text).includes('A3'),
      short([answered, sent]),
    )

    // 5: the stage changes: one member becomes a reference, one that only takes new versions is added.
    await tell(
      'a',
      '素材收集结束了：素材库以后只作参考；再把工作区里的「印刷稿」目录也放进这份资料，印刷稿只进不改。',
    )
    const five = (await show(drb))?.members ?? []
    const print = five.find(each => each.member?.ref?.scope?.directory === '印刷稿')
    check(
      '第五步 加了只进不改的印刷稿，素材库的用途写成参考',
      print?.member?.ref?.scope?.keeps === true &&
        /参考/u.test(
          five.find(each => each.member?.role?.name === '素材库')?.member?.role?.purpose ?? '',
        ),
      short(five.map(each => [each.member?.role, each.member?.ref?.scope])),
    )

    // 6: released: nothing comes through it any more, and the things themselves stay.
    await tell('a', '活动做完了，结束这份资料。', 12)
    const six = await show(drb)
    await at('/reply?thread=t-42&text=' + encodeURIComponent(AFTER))
    await sleep(30_000)
    check(
      '第六步 释放了；之后张三再回信，会话没有再收到；草稿与定稿都还在',
      six?.standing === 'released' &&
        !heardBy('a').includes(AFTER) &&
        existsSync(join(root, '草稿箱', '海报.md')) &&
        readdirSync(join(root, '成品库')).length >= 1,
      short([six?.standing, lastSaid(d, 'a').slice(0, 160)]),
    )

    writeFileSync(d.file('history-a.txt'), d.history('a'))
    process.kill(peer.pid, 'SIGTERM')
    return checks.every(Boolean)
      ? { result: '走通' }
      : { result: '走不通', where: `${String(checks.filter(ok => !ok).length)} 格不成立` }
  },
)

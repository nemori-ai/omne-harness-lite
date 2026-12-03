// Journey 26 (C501, J4, F14): in the mode where gates ask, a session sends a mail through its DRB. The card says to
// whom and what; the person allows this one only; the same words to another recipient ask again; with the gate of
// the endpoint set to deny nothing is sent and nobody is asked. Real model; the card is looked at in the desktop app.
// usage: L_TREE=<tree> [L_DESKTOP_APP=<copy of dist/test>] node j26.mjs <run dir>
import { spawn } from 'node:child_process'
import { existsSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { askingMode, lastSaid, pendingCards, reply } from './cards.mjs'
import { expect, openDesk } from './desk.mjs'
import { journey, sleep } from './lib.mjs'
import { signInAs } from './people.mjs'

const short = value => JSON.stringify(value ?? null).slice(0, 500)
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
const ZHANG = 'zhangsan@example.com'
const LI = 'lisi@example.com'
const WANG = 'wangwu@example.com'
const NEWS = '海报的活动日期改到 5 月 12 日'

await journey(
  'j26',
  '问人的模式下经 DRB 发邮件：卡上写清发给谁、发什么；只许这一次；换收件人再问；设成禁止发不出',
  async d => {
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
    }
    const drbs = (operation, body) =>
      d.call('drbs/v2', operation, body, { revision: 4 }).then(answer => answer.json)
    const omne = args => json(d.omne(args).stdout)

    await d.up()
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
    const sent = async () => (await (await fetch(`${peer.control}/state`)).json()).sent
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
    const made = await drbs('create', {
      title: '春季活动',
      purpose: '海报与对外的邮件',
      scope: '',
      request: 'j26-create',
      members: [
        {
          ref: { kind: 'mcp.endpoint', identity: 'mail' },
          role: { name: '邮件', purpose: '对外发信' },
        },
      ],
    })
    const drb = made?.body?.drb?.id
    if (typeof drb !== 'string') return { result: '走不通', where: `没有建出 DRB：${short(made)}` }
    const session = d.session('a')
    const used = await drbs('use', { drb, session, controlId: 'j26-use' })
    const asking = askingMode(d, 'a')
    check(
      '备好了：会话用着带邮件接入点的 DRB，放行模式是问人',
      used?.outcome === 'succeeded' && asking,
      short(used),
    )

    /** Says a thing and waits for a card or the end of the round; answers which of the two came. */
    async function tell(text, minutes = 8) {
      const before = runs(d, 'a')
      d.say('a', text)
      const until = Date.now() + minutes * 60_000
      while (Date.now() < until) {
        const card = pendingCards(d, 'a')[0]?.card
        if (card !== undefined) return { card }
        if (runs(d, 'a') > before) return { ended: true }
        await sleep(3000)
      }
      return {}
    }
    const settled = async before => {
      for (let turn = 0; turn < 100 && runs(d, 'a') === before; turn += 1) await sleep(3000)
      return runs(d, 'a') > before
    }

    // 1: the first mail asks, and the card says to whom and what.
    const round = runs(d, 'a')
    const first = await tell(`用这份资料里的「邮件」给张三（${ZHANG}）发一封邮件，告诉他${NEWS}。`)
    const asked = JSON.stringify(first.card?.question ?? null)
    check(
      '发之前先问人：有一张放行卡，这时还没有发出任何邮件',
      first.card !== undefined && (await sent()).length === 0,
      short(first.card?.question).slice(0, 300),
    )
    check(
      '卡上的事实里有收件人与内容',
      asked.includes(ZHANG) && asked.includes('5 月 12 日'),
      asked.slice(0, 900),
    )

    const desk = await openDesk(d)
    try {
      await signInAs(desk.page, 'journey', readFileSync(d.file('person.credential'), 'utf8').trim())
      await desk.page.getByRole('link', { name: /待你决定/u }).click()
      const given = desk.page.locator('.hitl-given-rows').first()
      let failed = ''
      try {
        await expect(given).toContainText(ZHANG, { timeout: 15_000 })
        await expect(given).toContainText(/5 月 12 日/u)
        await expect(desk.page.getByText('调用这个接入点的动作').first()).toBeVisible()
      } catch (failure) {
        failed = String(failure?.message ?? failure)
          .split('\n')
          .slice(0, 4)
          .join(' | ')
      }
      await desk.shot('release-card')
      const words = await desk.page.locator('main').innerText()
      check(
        '桌面上那张卡的面上写着发给谁、主题与正文，关口的名字是中文',
        failed === '',
        failed === '' ? words.replaceAll('\n', ' / ').slice(0, 900) : failed,
      )
    } finally {
      await desk.close()
    }

    // 2: allowed this once: the mail goes out, to that recipient.
    if (first.card !== undefined) reply(d, first.card, String(once(first.card)), 'j26-once-1')
    await settled(round)
    const afterFirst = await sent()
    check(
      '人只许这一次：这一封发出去了，收件人是张三',
      afterFirst.length === 1 && afterFirst[0]?.to === ZHANG,
      short(afterFirst),
    )

    // 3: the same words to another recipient ask again.
    const second = await tell(`同样的内容也给李四（${LI}）发一封。`)
    check(
      '换了收件人再发，再问一次：上一次的许可没有带过来，这时还是只有一封',
      second.card !== undefined &&
        JSON.stringify(second.card.question).includes(LI) &&
        (await sent()).length === 1,
      short(second.card?.question).slice(0, 300),
    )
    const before = runs(d, 'a')
    if (second.card !== undefined) {
      reply(d, second.card, String(once(second.card)), 'j26-once-2')
      await settled(before)
    }
    check('许了这一次之后第二封发给了李四', (await sent()).at(-1)?.to === LI, short(await sent()))

    // 4: the gate of the endpoint set to deny: nothing is sent and nobody is asked.
    const assets = (operation, body) =>
      d.call('assets/v1', operation, body).then(answer => answer.json)
    const owner = { kind: 'asset', category: 'mcp', name: 'mail' }
    const invoke = (await assets('describe-setting', { owner, item: 'invoke' }))?.body?.item
    const gate = await assets('set-setting', {
      owner,
      item: 'invoke',
      operation: 'j26-deny',
      expectedRevision: invoke?.revision,
      value: { kind: 'permission', pick: 'deny' },
    })
    const count = (await sent()).length
    const third = await tell(`再给王五（${WANG}）发一封同样的。`)
    check(
      '权限设成禁止：没有人被问，也没有发出去，agent 说明发不了',
      gate?.outcome === 'succeeded' && third.card === undefined && (await sent()).length === count,
      short([gate?.outcome, third.card?.question?.title, lastSaid(d, 'a').slice(0, 200)]),
    )
    return checks.every(Boolean)
      ? { result: '走通' }
      : { result: '走不通', where: `${String(checks.filter(ok => !ok).length)} 格不成立` }
  },
)

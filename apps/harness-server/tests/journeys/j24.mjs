// Journey 24 (C390): the products of a DRB. The person keeps a version of a draft in a member that only keeps; the
// agent keeps another; both are listed and neither can be changed. Then the agent, asked in one sentence, makes a daily
// schedule whose result is kept there: the archive waits for the owner, who confirms it once on the schedule; on the
// lab clock two mornings each leave one version. Real model; the person's words name no tool.
// usage: L_TREE=<tree> node j24.mjs <run dir>
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey, sleep } from './lib.mjs'
import { labUp } from './lab.mjs'
import { ownerOf } from './owner.mjs'
import { pendingCards, reply } from './cards.mjs'

const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const short = value => JSON.stringify(value ?? null).slice(0, 500)
const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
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
const DRAFT = '# 春季活动海报\n\n活动日期：5 月 12 日。\n'

await journey(
  'j24',
  '成品库：人存一版、agent 再存一版，都不覆盖；agent 建的每日安排把成果存进成品库，所有者确认一次',
  async d => {
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
    }
    async function tell(name, text, minutes = 12) {
      const before = runs(d, name)
      d.say(name, text)
      const until = Date.now() + minutes * 60_000
      while (Date.now() < until && runs(d, name) === before) {
        const card = pendingCards(d, name)[0]?.card
        if (card !== undefined)
          reply(d, card, String(once(card)), `j24-${name}-${String(Date.now())}`)
        await sleep(3000)
      }
      return runs(d, name) > before
    }
    const until = async (read, done, minutes) => {
      const end = Date.now() + minutes * 60_000
      for (;;) {
        const seen = await read()
        if (done(seen) || Date.now() > end) return seen
        await sleep(5000)
      }
    }
    const drbs = (operation, body) =>
      d.call('drbs/v2', operation, body, { revision: 3 }).then(answer => answer.json)
    const show = async id => (await drbs('show', { drb: id }))?.body
    const omne = args => json(d.omne(args).stdout)

    const clock = await labUp(d)
    const root = realpathSync(join(d.dir, 'workspace'))
    for (const each of ['草稿箱', '成品库']) mkdirSync(join(root, each), { recursive: true })
    writeFileSync(join(root, '草稿箱', '海报.md'), DRAFT)
    const kept = () => readdirSync(join(root, '成品库')).sort()
    const reg = omne(['workspace', 'register', root])?.body ?? {}
    const member = (directory, purpose, keeps) => ({
      ref: {
        kind: 'workspace',
        identity: String(reg.workspace),
        scope: { instance: String(reg.instance), directory, ...(keeps ? { keeps: true } : {}) },
      },
      role: { name: directory, purpose },
    })

    // 1: the person puts the drafts and the products of the event together; the products only keep.
    const made = await drbs('create', {
      title: '春季活动',
      purpose: '海报与每天的简报',
      scope: '',
      request: 'j24-create',
      members: [member('草稿箱', '还在改的稿子', false), member('成品库', '定下来的各版', true)],
    })
    const drb = made?.body?.drb?.id
    if (typeof drb !== 'string') return { result: '走不通', where: `没有建出 DRB：${short(made)}` }
    const first = await show(drb)
    const byRole = name => (first?.members ?? []).find(m => m.member?.role?.name === name)
    const [drafts, products] = [byRole('草稿箱'), byRole('成品库')]
    const offered = each => (each?.operations?.list ?? []).map(operation => operation.name)
    check(
      '成品库只进不改：有查找、列出、读、存一版、列出各版，没有新建与修改',
      JSON.stringify(offered(products)) ===
        JSON.stringify(['find', 'list', 'read', 'keep', 'versions']) &&
        offered(drafts).includes('replace'),
      short([offered(products), offered(drafts)]),
    )

    // 2: the person keeps the draft as a version: reads it, then keeps what was read.
    const read = await drbs('do', {
      drb,
      request: null,
      operation: `${drafts?.member?.id}.read`,
      input: { path: '海报.md' },
    })
    const mine = await drbs('do', {
      drb,
      request: 'j24-person-keep',
      operation: `${products?.member?.id}.keep`,
      input: { name: '海报.md', text: readFileSync(join(root, '草稿箱', '海报.md'), 'utf8') },
    })
    const afterMine = kept()
    check(
      '人把草稿存成一版：成品库里多一个名字带时刻的文件，内容就是草稿',
      read?.outcome === 'succeeded' &&
        mine?.outcome === 'succeeded' &&
        afterMine.length === 1 &&
        /^海报-\d{8}T\d{6}Z\.md$/u.test(afterMine[0] ?? '') &&
        readFileSync(join(root, '成品库', afterMine[0] ?? ''), 'utf8') === DRAFT,
      short([mine?.outcome, mine?.body?.reason, afterMine]),
    )
    const again = await drbs('do', {
      drb,
      request: 'j24-person-keep',
      operation: `${products?.member?.id}.keep`,
      input: { name: '海报.md', text: DRAFT },
    })
    const changed = await drbs('do', {
      drb,
      request: null,
      operation: `${products?.member?.id}.replace`,
      input: { path: afterMine[0], text: 'x', expected_version: 'v' },
    })
    check(
      '同一次再交认回原来那一版；成品库里的东西没有办法改',
      again?.outcome === 'no-change' && changed?.outcome === 'invalid' && kept().length === 1,
      short([again?.outcome, changed?.outcome, changed?.body?.code, kept()]),
    )

    // 3: the agent keeps another version of the same draft, a little later.
    await sleep(2000)
    d.session('a')
    const session = d.read('a.id').trim()
    await drbs('use', { drb, session, controlId: 'j24-use-a' })
    writeFileSync(join(root, '草稿箱', '海报.md'), `${DRAFT}地点：一号展厅。\n`)
    const asked = await tell(
      'a',
      '草稿箱里的海报我又改了一处。把现在这一稿也在成品库里存一版，然后告诉我成品库里海报一共有哪几版。',
    )
    const afterAgent = kept()
    const newest = afterAgent.find(name => !afterMine.includes(name)) ?? ''
    check(
      'agent 再存一版：成品库里是两版，前一版原样没动，新的一版是改过的稿子',
      asked &&
        afterAgent.length === 2 &&
        readFileSync(join(root, '成品库', afterMine[0] ?? ''), 'utf8') === DRAFT &&
        readFileSync(join(root, '成品库', newest), 'utf8').includes('一号展厅'),
      short([afterAgent, said(d, 'a').slice(0, 200)]),
    )
    const stamps = afterAgent.map(name => /-(\d{8}T\d{6}Z)\./u.exec(name)?.[1] ?? '?')
    check(
      'agent 答得出有哪两版',
      stamps.every(stamp => said(d, 'a').includes(stamp)),
      short([stamps, said(d, 'a').slice(0, 400)]),
    )
    const listed = await drbs('do', {
      drb,
      request: null,
      operation: `${products?.member?.id}.versions`,
      input: { name: '海报.md' },
    })
    const text = JSON.stringify(listed?.body ?? '')
    check(
      '人列出各版：两版都在，按时刻的先后',
      listed?.outcome === 'succeeded' &&
        stamps.every(stamp => text.includes(stamp)) &&
        text.indexOf(stamps[0]) < text.indexOf(stamps[1]),
      short([listed?.outcome, stamps]),
    )

    // 4: one sentence makes a daily schedule whose result is kept in the products.
    const scheduled = await tell(
      'a',
      '以后每天早上九点写一份当天的活动简报。每天的那一份都要在成品库里留下来，名字叫「简报.md」，后一天的不要盖掉前一天的。',
      15,
    )
    d.step(`agent 答：${said(d, 'a').slice(0, 400)}`)
    const schedules = omne(['schedule', 'list'])?.body?.items ?? []
    const details = schedules.map(
      item => omne(['schedule', 'show', '--schedule', item.schedule])?.body,
    )
    const daily = details.find(detail => detail?.archive !== undefined) ?? details[0]
    const target = String(daily?.archive?.target ?? '')
    check(
      'agent 照一句话建了每天九点的安排，成果归档到成品库的「存一版」',
      scheduled &&
        daily?.author?.kind === 'agent' &&
        target.startsWith(`${drb}:`) &&
        target.endsWith('.keep:简报.md'),
      short([daily?.label, daily?.definition?.recurrence, daily?.archive]),
    )
    check(
      'agent 告诉了人：归档要所有者确认一次',
      /确认/u.test(said(d, 'a')),
      short(said(d, 'a').slice(0, 300)),
    )
    const { client, tenant } = await ownerOf(d)
    const standing = async () =>
      (
        (await client['list-standing']({ tenant, recipient: { kind: 'person' } })).body?.items ?? []
      ).filter(item => item.type === 'archive.awaiting')
    const open = await standing()
    check(
      '所有者的「要你处理」里有一件「归档等确认」，点到这份安排',
      daily?.archive?.state === 'awaiting' &&
        open.length === 1 &&
        open[0]?.locator?.kind === 'schedule' &&
        open[0]?.locator?.ref === daily?.schedule,
      short(open.map(item => [item.title, item.locator, item.level])),
    )
    if (daily?.schedule === undefined)
      return { result: '走不通', where: '没有建出要归档的安排', checks }

    // The Jobs of the schedule and what became of each one's archive.
    const nextOf = () => omne(['schedule', 'show', '--schedule', daily.schedule])?.body?.next?.at
    const jobs = () =>
      (omne(['schedule', 'jobs', '--schedule', daily.schedule])?.body?.items ?? []).flatMap(item =>
        item.job ? [item.job] : [],
      )
    const archiveOf = job =>
      (omne(['schedule', 'job', '--job', job?.job ?? ''])?.body?.deliveries ?? []).find(
        each => each.item === 'archive',
      )
    const briefs = () => kept().filter(name => name.startsWith('简报-'))
    // The clock is moved up to the due time in steps shorter than the watch gap, so the slot comes due while watched.
    const morning = async () => {
      const due = nextOf()
      const before = jobs().length
      const at = Date.parse(due ?? (await clock.read()).wall)
      await clock.set(new Date(at - 60_000).toISOString())
      await sleep(25_000)
      await clock.set(new Date(at + 30_000).toISOString())
      const done = await until(
        async () => jobs(),
        list => list.length > before && list[0]?.state === 'concluded',
        15,
      )
      d.step(`早上（${String(due)}）：作业 ${short([done[0]?.state, done[0]?.outcome])}`)
      return { due, job: done[0] }
    }
    // A morning ends with its Job done or failed on its own; a failed Job has nothing to archive.
    const days = []
    /** Walks mornings until one more Job succeeded, at most `most` of them; answers that morning, or none. */
    const untilOneSucceeds = async most => {
      for (let turn = 0; turn < most; turn += 1) {
        const day = await morning()
        await sleep(20_000)
        const one = { ...day, ok: day.job?.outcome === 'succeeded', archive: archiveOf(day.job) }
        days.push(one)
        if (one.ok) return one
      }
      return undefined
    }

    // 5: the first morning whose Job succeeds: its archive waits and nothing is kept.
    const firstDone = await untilOneSucceeds(3)
    check(
      '有一个早上的作业做成了；它的归档等着，成品库里没有简报',
      firstDone !== undefined && firstDone.archive?.state === 'pending' && briefs().length === 0,
      short([days.map(day => [day.job?.outcome, day.job?.reason, day.archive?.state]), briefs()]),
    )

    // 6: the owner confirms once on the schedule; the morning owed is kept.
    const revision = String(
      omne(['schedule', 'show', '--schedule', daily.schedule])?.body?.revision,
    )
    const confirmed = omne([
      'schedule',
      'confirm-archive',
      '--schedule',
      daily.schedule,
      '--revision',
      revision,
    ])
    const owed = await until(
      async () => briefs(),
      list => list.length >= 1,
      firstDone === undefined ? 0.2 : 5,
    )
    check(
      '所有者确认一次：欠着的那一期补上了，成品库里一份简报，「要你处理」里那一件没了',
      confirmed?.outcome === 'succeeded' &&
        confirmed?.body?.archive?.state === 'confirmed' &&
        owed.length === 1 &&
        (await standing()).length === 0,
      short([confirmed?.outcome, confirmed?.body?.archive, owed]),
    )
    const firstBrief =
      owed[0] === undefined ? '' : readFileSync(join(root, '成品库', owed[0]), 'utf8')

    // 7: a later morning whose Job succeeds leaves its own version, at once: the confirmation stands.
    const second = firstDone === undefined ? undefined : await untilOneSucceeds(3)
    const both = await until(
      async () => briefs(),
      list => list.length >= 2,
      second === undefined ? 0.2 : 5,
    )
    check(
      '之后做成的那一期又存一份：两期各一个文件、名字里的时刻不同，前一份原样',
      second !== undefined &&
        both.length === 2 &&
        new Set(both).size === 2 &&
        archiveOf(second.job)?.state === 'handed' &&
        readFileSync(join(root, '成品库', owed[0] ?? ''), 'utf8') === firstBrief,
      short([days.map(day => [day.job?.outcome, day.job?.reason, day.archive?.state]), both]),
    )
    const failed = days.filter(day => !day.ok)
    check(
      '作业自己没做成的那几期不归档、写明原因，也不留文件',
      failed.every(
        day =>
          day.archive?.state === 'refused' &&
          /no (final )?result/u.test(day.archive?.refusal ?? ''),
      ) && briefs().length === days.filter(day => day.ok).length,
      short(failed.map(day => [day.job?.outcome, day.job?.reason, day.archive?.refusal])),
    )
    d.step(
      `一共走了 ${String(days.length)} 个早上：做成 ${String(days.length - failed.length)} 份，作业自己没做成 ${String(failed.length)} 份（原因 ${short(failed.map(day => day.job?.reason))}）`,
    )
    const record = (await drbs('history', { drb, after: 0, limit: 100, kinds: ['operation'] }))
      ?.body
    const keeps = (record?.entries ?? [])
      .filter(entry => entry.what?.operation === 'keep')
      .map(entry => entry.by?.kind)
    check(
      '经手记录里：人存的、agent 存的与归档存的各有其人，归档记在确认的人名下',
      keeps.filter(kind => kind === 'person').length === 3 && keeps.includes('agent'),
      short(keeps),
    )

    clock.stop()
    await d.down()
    return { result: checks.every(Boolean) ? '走通' : '走不通' }
  },
)

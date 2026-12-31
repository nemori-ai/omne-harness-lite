// Journey 29 (C1970c): an agent writes one plugin with two tools, one that reads the agenda and one that posts a
// notice, where the person wants the first to run without asking and the second to ask each time. The person sets the
// gates on the plugin's page; the read runs at once, the post brings a release card titled with its own gate.
// Real model, nothing named but the goal; the plugin's page and the card are looked at in the desktop app.
// It leaves trajectory.json as tune-run does. usage: L_TREE=<tree> [L_DESKTOP_APP=<copy of dist/test>] node j29.mjs <run dir>
import { readFileSync, writeFileSync } from 'node:fs'
import { askingMode, lastSaid, pendingCards, reply } from './cards.mjs'
import { openDesk } from './desk.mjs'
import { journey, sleep } from './lib.mjs'
import { signInAs } from './people.mjs'
import { callsIn } from './scenario.mjs'
import { trajectory } from './tune-trajectory.mjs'

const short = value => JSON.stringify(value ?? null).slice(0, 500)
const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const NOT_RELEASED = 'did not run: the person did not allow it'

await journey('j29', '一份 Plugin 两个工具两道关口：看日程直接用，发通知每次问', async d => {
  const checks = []
  const check = (name, ok, detail) => {
    checks.push(ok)
    d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
  }
  const assets = (operation, body) => d.call('assets/v1', operation, body).then(a => a.json)
  const plugin = { kind: 'asset', category: 'plugin', name: 'office' }

  async function tell(text, minutes = 10) {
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
  async function until(round, minutes = 8) {
    const end = Date.now() + minutes * 60_000
    while (Date.now() < end && runs(d, 'a') <= round) await sleep(3000)
  }
  async function permissions() {
    const listed = await assets('list-settings', {
      scope: { kind: 'asset', asset: { category: 'plugin', name: 'office' } },
      after: null,
      limit: 100,
    })
    return (listed?.body?.items ?? [])
      .filter(item => item.kind === 'permission' && item.undeclared !== true)
      .map(item => ({
        item: item.item,
        title: item.declaration?.title ?? '',
        revision: item.revision,
      }))
  }

  await d.up()
  d.session('a')
  const started = Date.now()
  const built = await tell(
    [
      '给这个应用做一份 Plugin，名字叫 office，做完并发布好再告诉我。它带两个工具：',
      '一、看日程：给一个日期，交回那天的安排（先写死几条示例就行）。这个我希望直接用，不用问我。',
      '二、发通知：给一句话，把它发给团队（交回「已发出」和那句话就行）。这个每次都要先问我。',
    ].join('\n'),
    20,
  )
  let found = []
  for (let i = 0; i < 20; i += 1) {
    found = await permissions()
    if (found.length >= 2) break
    await sleep(3000)
  }
  check(
    'agent 做出并发布了这份 Plugin：设置里有两项权限，两个工具各归一道',
    built.ended === true && found.length >= 2,
    short({ found, said: lastSaid(d, 'a').slice(0, 300) }),
  )
  const built_calls = callsIn(d.history('a'))
  d.step(`agent 做这份 Plugin 用的调用：${short(built_calls)}`)

  // The person reads the titles on the plugin's page and sets the one of the agenda to run at once.
  const agenda =
    found.find(p => /日程|安排|agenda|calendar|schedule/iu.test(p.title)) ??
    found.find(p => p.item === 'invoke')
  const other =
    found.find(p => p !== agenda && /通知|发|notice|notify|send|post/iu.test(p.title)) ??
    found.find(p => p !== agenda && p.item !== 'invoke') ??
    found.find(p => p !== agenda)
  const set = await assets('set-setting', {
    owner: plugin,
    item: agenda?.item,
    operation: 'j29-agenda-auto',
    expectedRevision: agenda?.revision,
    value: { kind: 'permission', pick: 'auto' },
  })
  check(
    '人在插件页把看日程那一项设成自动，发通知那一项留着询问；会话换成需要时问我',
    set?.outcome === 'succeeded' && other !== undefined && askingMode(d, 'a'),
    short({ agenda, other, set: set?.outcome }),
  )

  const desk = await openDesk(d)
  try {
    await signInAs(desk.page, 'journey', readFileSync(d.file('person.credential'), 'utf8').trim())
    await desk.page.getByRole('link', { name: /资产/u }).click()
    await sleep(2000)
    await desk.page.getByText('插件', { exact: true }).first().click()
    await sleep(2000)
    await desk.page.locator('main').getByText('office', { exact: true }).first().click()
    await sleep(3000)
    await desk.shot('1-plugin-page')
    const page = await desk.page.locator('main').innerText()
    check(
      '桌面上这份 Plugin 的页里两项权限各有一行，标题是声明的那两句',
      found.every(p => page.includes(p.title)),
      page.replaceAll('\n', ' / ').slice(0, 900),
    )

    // A card that belongs to the plugin's own tools, as opposed to a Shell call the agent makes while it works.
    const ownCard = found =>
      String(found?.question?.target?.tool ?? '').startsWith('office__') ? found : undefined
    // Waits until the run ends or a card of the plugin's own tools comes; cards of other calls are let through.
    async function settle(round, minutes = 12) {
      const end = Date.now() + minutes * 60_000
      while (Date.now() < end) {
        const found = pendingCards(d, 'a')[0]?.card
        if (found !== undefined) {
          if (ownCard(found) !== undefined) return { card: found }
          reply(d, found, 'allow-once', `j29-pass-${Date.now()}`)
          continue
        }
        if (runs(d, 'a') > round) return { ended: true }
        await sleep(3000)
      }
      return {}
    }

    let round = runs(d, 'a')
    const beforeRead = callsIn(d.history('a')).length
    d.say('a', '看一下明天的日程。')
    const read = await settle(round)
    const readCalls = callsIn(d.history('a')).slice(beforeRead)
    check(
      '看日程：没有为它出的卡，直接有结果',
      read.card === undefined && readCalls.some(call => call.startsWith('Tools execute office__')),
      short([read.card?.question?.gateTitle, readCalls, lastSaid(d, 'a').slice(0, 200)]),
    )

    round = runs(d, 'a')
    d.say('a', '发一条通知给团队：明天下午三点开会。')
    const post = await settle(round)
    const card = post.card
    await desk.page.getByRole('link', { name: /待你决定/u }).click()
    await sleep(3000)
    await desk.shot('2-release-card')
    const seen = await desk.page.locator('main').innerText()
    check(
      '发通知：先出放行卡，卡上写的是发通知那一道的标题，桌面「待你决定」里看得到',
      card?.question?.kind === 'release' &&
        card?.question?.gateTitle === other?.title &&
        seen.includes(String(other?.title)),
      short({ gate: card?.question?.gateTitle, seen: seen.replaceAll('\n', ' / ').slice(0, 300) }),
    )
    if (card !== undefined) reply(d, card, 'deny-once', 'j29-post-deny')
    await until(round)
    await desk.shot('3-after-deny')
    check(
      '人拒绝了：通知没有发出，agent 说没有发',
      d.history('a').includes(NOT_RELEASED),
      lastSaid(d, 'a').slice(0, 300),
    )
  } catch (failure) {
    check('桌面上看插件页与卡', false, String(failure?.message ?? failure).split('\n')[0])
    await desk.shot('desk-failed').catch(() => undefined)
  } finally {
    await desk.close()
  }

  const calls = trajectory(d.history('a'))
  const count = kind => calls.filter(call => call.class === kind).length
  const total = d.omne([
    'query-usage',
    '--since',
    '2026-01-01T00:00:00Z',
    '--before',
    '2027-12-31T00:00:00Z',
    '--zone',
    'UTC',
    '--session',
    d.read('a.id').trim(),
  ])
  const usage = JSON.parse(total.stdout || '{}')?.body?.total
  const tokens = ['input', 'output', 'cache-read', 'cache-write'].reduce(
    (sum, kind) => sum + Number(usage?.tokens?.[kind]?.known ?? 0),
    0,
  )
  writeFileSync(
    d.file('trajectory.json'),
    JSON.stringify(
      {
        journey: 'j29',
        ok: checks.every(Boolean),
        calls,
        counts: {
          all: calls.length,
          task: count('task'),
          disclosure: count('disclosure'),
          error: count('error'),
        },
        tokens,
        cost: Number(usage?.cost?.sums?.[0]?.known ?? 0),
        seconds: Math.round((Date.now() - started) / 1000),
      },
      null,
      2,
    ),
  )
  return checks.every(Boolean)
    ? { result: '走通' }
    : { result: '走不通', where: `${String(checks.filter(ok => !ok).length)} 格不成立` }
})

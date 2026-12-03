// Journey 27 (C503, C503b, X01, X02): an agent writes one plugin that brings two MCP endpoints, one of them with a key,
// and a tool that asks the person which day. Each endpoint has its own permission and credential under the plugin; one
// denied leaves the other; the tool's question reaches the person as a card, with no relay through the agent.
// Real model; the plugin's page and the question card are looked at in the desktop app.
// usage: L_TREE=<tree> [L_DESKTOP_APP=<copy of dist/test>] node j27.mjs <run dir>
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { askingMode, lastSaid, pendingCards, reply } from './cards.mjs'
import { toolCalls } from './common.mjs'
import { openDesk } from './desk.mjs'
import { journey, sleep } from './lib.mjs'
import { signInAs } from './people.mjs'

const short = value => JSON.stringify(value ?? null).slice(0, 500)
const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const once = card =>
  (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id
const KEY = 'ledger-key-5d2c'

await journey(
  'j27',
  '一份 Plugin 带两个接入点与一个会问人的工具：各有权限与凭据，禁一个另一个照常，工具的问题直接到人',
  async d => {
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
    }
    const assets = (operation, body) =>
      d.call('assets/v1', operation, body).then(answer => answer.json)

    await d.up()
    /** One test MCP server as its own process; what it writes says where it listens. */
    async function peerOf(name, key) {
      const out = d.file(`${name}.json`)
      spawn(
        process.execPath,
        [
          '--experimental-strip-types',
          join(import.meta.dirname, 'mcp-plain-peer.mjs'),
          out,
          ...(key === undefined ? [] : [key]),
        ],
        {
          env: { ...process.env, L_TREE: process.env.L_TREE ?? '' },
          detached: true,
          stdio: [
            'ignore',
            openSync(d.file(`${name}.out`), 'a'),
            openSync(d.file(`${name}.err`), 'a'),
          ],
        },
      )
      for (let i = 0; i < 30 && !existsSync(out); i += 1) await sleep(1000)
      const peer = JSON.parse(readFileSync(out, 'utf8'))
      return {
        ...peer,
        calls: async () => (await (await fetch(`${peer.control}/state`)).json()).calls,
      }
    }
    const docs = await peerOf('docs')
    const ledger = await peerOf('ledger', KEY)

    /** Says a thing and waits for a card or the end of the round; answers which of the two came. */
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
    /** The next card of the session, or the end of the round it is in. */
    async function next(before, minutes = 8) {
      const until = Date.now() + minutes * 60_000
      while (Date.now() < until) {
        const card = pendingCards(d, 'a')[0]?.card
        if (card !== undefined) return { card }
        if (runs(d, 'a') > before) return { ended: true }
        await sleep(3000)
      }
      return {}
    }

    try {
      // 1: the agent writes and publishes the plugin, from what the tools and the handbook tell it.
      d.session('a')
      const built = await tell(
        [
          '给这个应用做一份 Plugin，名字叫 office，做完并发布好再告诉我：',
          '一、它带两个 MCP 服务：docs（不用密钥）和 ledger（要一把密钥）。地址和密钥我自己去插件页填，你不用问我。',
          '二、它带一个工具，用来订会议室：参数是会议室的名字；订之前要问我订哪一天，这个问题直接问我本人，不要经你转问；我答了之后它把「哪间、哪天」作为结果交回。',
        ].join('\n'),
        15,
      )
      const shown = d.omne(['asset', 'show', 'plugin:office']).stdout
      const held = await assets('list-settings', {
        scope: { kind: 'asset', asset: { category: 'plugin', name: 'office' } },
        after: null,
        limit: 100,
      })
      const items = (held?.body?.items ?? []).map(
        item => `${String(item.item)}:${String(item.kind)}`,
      )
      check(
        'agent 做出并发布了这份 Plugin：两个接入点各有一项权限，要密钥的那个有一项凭据，另一个没有',
        built.ended === true &&
          items.includes('mcp-docs-invoke:permission') &&
          items.includes('mcp-ledger-invoke:permission') &&
          items.includes('mcp-ledger-credential:secret') &&
          !items.includes('mcp-docs-credential:secret'),
        short({ items, shown: shown.slice(0, 300), said: lastSaid(d, 'a').slice(0, 200) }),
      )
      const called = toolCalls(d, 'a')
      d.step(
        `agent 做这份 Plugin 用的调用：${short(called.map(each => each.filter(Boolean).join(' ')))}`,
      )

      // 2: the person fills in the addresses and the key, as on the plugin's page.
      const own = name => ({
        kind: 'independent',
        providerId: 'plugin:office',
        definitionId: `mcp:${name}`,
      })
      const plugin = { kind: 'asset', category: 'plugin', name: 'office' }
      async function set(owner, item, value, operation) {
        const now = (await assets('describe-setting', { owner, item }))?.body?.item
        return assets('set-setting', {
          owner,
          item,
          operation,
          expectedRevision: now?.revision,
          value,
        })
      }
      const text = value => ({ kind: 'ordinary', value: { kind: 'string', value } })
      const filled = [
        await set(own('docs'), 'target', text(docs.target), 'j27-docs-target'),
        await set(own('ledger'), 'target', text(ledger.target), 'j27-ledger-target'),
        await set(
          plugin,
          'mcp-ledger-credential',
          { kind: 'secret', secret: KEY },
          'j27-ledger-key',
        ),
      ]
      check(
        '人填了两个地址与一把密钥',
        filled.every(answer => answer?.outcome === 'succeeded'),
        short(filled.map(answer => answer?.outcome)),
      )

      // 3: in the mode where gates ask, a call of one endpoint asks at the gate of that endpoint.
      const asking = askingMode(d, 'a')
      let round = runs(d, 'a')
      const first = await tell('用 docs 这个服务查一下「poster」这个词，把它答的原话告诉我。')
      const gate = JSON.stringify(first.card?.question ?? null)
      check(
        '调 docs 之前先问人：放行卡上的关口是 docs 自己的那一道，这时两个服务都还没被调',
        asking &&
          first.card?.question?.kind === 'release' &&
          gate.includes('docs：调用这个接入点的动作') &&
          (await docs.calls()).length === 0 &&
          (await ledger.calls()).length === 0,
        gate.slice(0, 400),
      )
      if (first.card !== undefined) reply(d, first.card, String(once(first.card)), 'j27-docs-once')
      await next(round)
      check(
        '许了这一次：docs 被调了一次',
        (await docs.calls()).length === 1,
        short(await docs.calls()),
      )

      // 4: the other endpoint denied: it is not called and nobody is asked; the first is as it was.
      const denied = await set(
        plugin,
        'mcp-ledger-invoke',
        { kind: 'permission', pick: 'deny' },
        'j27-ledger-deny',
      )
      const second = await tell('再用 ledger 这个服务查一下「poster」。')
      check(
        'ledger 的权限设成禁止：没有人被问，它没有被调',
        denied?.outcome === 'succeeded' &&
          second.card === undefined &&
          (await ledger.calls()).length === 0,
        short([denied?.outcome, second.card?.question?.title, lastSaid(d, 'a').slice(0, 200)]),
      )
      round = runs(d, 'a')
      const third = await tell('再用 docs 查一下「banner」。')
      if (third.card !== undefined) {
        reply(d, third.card, String(once(third.card)), 'j27-docs-again')
        await next(round)
      }
      check(
        '另一个不受影响：docs 照样先问、许了就调',
        third.card?.question?.kind === 'release' && (await docs.calls()).length === 2,
        short(await docs.calls()),
      )

      // 5: with the key right the keyed endpoint works; it is the plugin's item that opens it.
      const allowed = await set(
        plugin,
        'mcp-ledger-invoke',
        { kind: 'permission', pick: 'auto' },
        'j27-ledger-auto',
      )
      await tell('现在用 ledger 查一下「budget」。')
      check(
        '把 ledger 设成自动：它带着这把密钥被调到了，没有再问人',
        allowed?.outcome === 'succeeded' && (await ledger.calls()).length === 1,
        short([await ledger.calls(), lastSaid(d, 'a').slice(0, 200)]),
      )

      // 6: the tool of the plugin asks the person itself.
      const before = toolCalls(d, 'a').length
      round = runs(d, 'a')
      let step = await tell('用 office 的那个工具订一下会议室 A。')
      if (step.card?.question?.kind === 'release') {
        reply(d, step.card, String(once(step.card)), 'j27-book-once')
        for (let turn = 0; turn < 60; turn += 1) {
          const card = pendingCards(d, 'a')[0]?.card
          if (card !== undefined && card.question?.kind === 'question') {
            step = { card }
            break
          }
          await sleep(3000)
        }
      }
      const question = step.card?.question
      const asked = JSON.stringify(question ?? null)
      const relayed = toolCalls(d, 'a')
        .slice(before)
        .filter(([tool]) => tool === 'Ask')
      check(
        '工具的问题直接到了人这里：一张问题卡，标题写明是 Plugin office 问的，题面带外部内容的标记；agent 没有用 Ask 转问',
        question?.kind === 'question' &&
          String(question?.title ?? '').startsWith('Plugin office 问：') &&
          asked.includes('[external data begins') &&
          relayed.length === 0,
        asked.slice(0, 500),
      )

      const desk = await openDesk(d)
      try {
        await signInAs(
          desk.page,
          'journey',
          readFileSync(d.file('person.credential'), 'utf8').trim(),
        )
        await desk.page.getByRole('link', { name: /待你决定/u }).click()
        await sleep(3000)
        await desk.shot('question-card')
        const card = await desk.page.locator('main').innerText()
        check(
          '桌面上「待你决定」里看得到这张卡，写着 Plugin office 问',
          card.includes('Plugin office 问'),
          card.replaceAll('\n', ' / ').slice(0, 400),
        )
        await desk.page
          .getByRole('link', { name: /插件/u })
          .first()
          .click()
        await sleep(2000)
        await desk.page.getByText('office').first().click()
        await sleep(3000)
        await desk.shot('plugin-page')
        const page = await desk.page.locator('main').innerText()
        check(
          '桌面上这份 Plugin 的页里看得到每个接入点的权限与 ledger 的凭据',
          page.includes('docs：') && page.includes('ledger：'),
          page.replaceAll('\n', ' / ').slice(0, 900),
        )
      } catch (failure) {
        check(
          '桌面上看这张卡与这份 Plugin 的页',
          false,
          String(failure?.message ?? failure)
            .split('\n')
            .slice(0, 3)
            .join(' | '),
        )
        await desk.shot('desk-failed').catch(() => undefined)
      } finally {
        await desk.close()
      }

      // 7: the person answers on the card; the call goes on and the agent tells the result.
      if (step.card !== undefined) {
        const answered = spawnSync(
          process.execPath,
          [
            d.cliBin(),
            'submit-reply',
            '--request',
            step.card.ref.request.requestId,
            '--card',
            step.card.ref.cardId,
            '--revision',
            String(step.card.revision),
            '--text',
            '周四',
            '--reply-id',
            'j27-day',
          ],
          { env: d.env(), cwd: d.dir, encoding: 'utf8' },
        )
        d.step(`人在卡上答「周四」：退出 ${String(answered.status)}`)
      }
      for (let turn = 0; turn < 100 && runs(d, 'a') === round; turn += 1) await sleep(3000)
      let said = lastSaid(d, 'a')
      if (!said.includes('周四')) {
        await tell('我在卡上答过了，结果是什么？')
        said = lastSaid(d, 'a')
      }
      check(
        '人答了之后这次调用接着做完：agent 说出订的是 A、周四',
        said.includes('周四') && /A/u.test(said),
        said.slice(0, 300),
      )
      d.step(`全程的调用：${short(toolCalls(d, 'a').map(each => each.filter(Boolean).join(' ')))}`)
      return checks.every(Boolean)
        ? { result: '走通' }
        : { result: '走不通', where: `${String(checks.filter(ok => !ok).length)} 格不成立` }
    } finally {
      for (const peer of [docs, ledger]) {
        try {
          process.kill(peer.pid, 'SIGTERM')
        } catch {
          // The peer already left.
        }
      }
    }
  },
)

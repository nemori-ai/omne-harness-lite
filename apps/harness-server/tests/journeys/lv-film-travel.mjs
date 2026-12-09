// The filmed travel scene: in one session the person types, calls, interrupts, types again and calls again; the
// agent books flights, a hotel and tickets on a simulated travel service (travel-peer.mjs) and changes one later.
// The person on the calls is a live session (persona.mjs) that says what the script tells it to.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cutFilm, directedCall, typeAndWait } from './demo-film.mjs'
import { travelUp } from './demo-travel.mjs'
import { startFilm } from './film.mjs'
import { TREE, journey, sleep } from './lib.mjs'
import { loopAfter, prepare, saidBy } from './live-desk.mjs'
import { speechWav } from './voice.mjs'

const FILM = process.env.LV_FILM ?? join(TREE, 'tmp/live-line/film/travel')
const STOP = '停，说重点就行。'
const live = state => state.orders.filter(each => each.status !== '已取消')
const of = (state, kind) => live(state).filter(each => each.kind === kind)

await journey('lv-film-travel', '录像：电话订出行（机票、酒店、门票与路线，再改签）', async d => {
  let travel
  const { page, snap, id, desk } = await prepare(d, 'lv-film-travel', null, {
    setup: async dep => {
      travel = await travelUp(dep)
    },
  })
  let film
  try {
    const clip = d.file('stop.wav')
    speechWav([{ silence: 0.2 }, { say: STOP }, { silence: 0.3 }], clip, { voice: 'Tingting' })
    const base64 = readFileSync(clip).toString('base64')
    const windows = []
    film = await startFilm(d, page, FILM)
    await film.caption(
      '桌面应用里一个新建的会话。仿真的出行服务（机票、酒店、景区）已接成 MCP 接入点 travel',
    )
    await sleep(3500)

    await film.caption('1 先打字：说清人和日期，让它查去程航班')
    await sleep(800)
    film.fast(6)
    const typed = await typeAndWait(
      d,
      page,
      '我和林夏想 12 月 19 日（周六）从上海去成都玩，21 日（周一）回上海，我叫陈一鸣。' +
        '先用 travel 查一下 19 日去程有哪些航班，列给我，先不要订。',
    )
    film.fast(1)
    d.step(`它用文字答：${typed.slice(0, 300)}`)
    await film.caption('1 它用文字列出了航班')
    await sleep(4000)

    await film.caption('2 按「通话」：接着刚才打字聊的，开口订机票和酒店')
    let state = await travel.state()
    let injected
    let spokeAfter = 0
    let doneAt
    const first = await directedCall(d, page, snap, {
      label: 'travel-call1',
      inject: true,
      seconds: 480,
      bye: /就这样/u,
      steps: [
        {
          name: '说第一句：订机票和酒店',
          when: ctx => ctx.sinceStepMs > 1500,
          run: ctx =>
            ctx.say(
              '去程就订上午九点零五那班，回程订周一晚上七点十分那班，两个人。酒店订宽窄巷子附近的，住两晚，一间房。',
            ),
        },
        {
          name: '点「专注」：整页换成通话舞台',
          when: ctx => ctx.sinceStepMs > 9000,
          run: async () => {
            await page.getByRole('button', { name: '专注', exact: true }).click()
            await film.caption('2 点「专注」：整页换成通话舞台，中间是当前这一句和交出了几件事')
          },
        },
        {
          name: '机票和酒店订好、它也说完了：回到对话，再订门票',
          when: async ctx => {
            state = await travel.state()
            if (of(state, 'flight').length >= 2 && of(state, 'hotel').length >= 1) doneAt ??= ctx.ms
            const told = doneAt !== undefined && ctx.spokeSince(doneAt) && ctx.quietMs > 2500
            return told || ctx.sinceStepMs > 150_000
          },
          run: async ctx => {
            doneAt = undefined
            await page.getByRole('button', { name: '回到对话', exact: true }).click()
            await film.caption('3 机票和酒店订好了。再订周日上午的熊猫基地门票')
            ctx.say('周日上午想去看大熊猫，帮我订两张上午场的票。')
          },
        },
        {
          name: '门票订好、它也说完了：让它把三天怎么玩讲一遍',
          when: async ctx => {
            state = await travel.state()
            if (of(state, 'ticket').length >= 1) doneAt ??= ctx.ms
            const told = doneAt !== undefined && ctx.spokeSince(doneAt) && ctx.quietMs > 2500
            return told || ctx.sinceStepMs > 150_000
          },
          run: async ctx => {
            await film.caption('4 门票也订好了。让它把这三天怎么玩详细讲一遍')
            ctx.say('把这三天怎么玩，详细给我讲一遍。')
          },
        },
        {
          name: '它讲到一半时人打断',
          when: ctx =>
            (ctx.sinceStepMs > 6000 && ctx.line.voicedFor('omne') >= 4500) ||
            ctx.sinceStepMs > 200_000,
          run: async ctx => {
            if (ctx.line.voicedFor('omne') < 4500) return
            injected = { ms: ctx.ms, ...(await ctx.person.inject(base64)) }
            await film.caption(`4 它讲到一半，人打断：「${STOP}」`)
          },
        },
        {
          name: '它改成说重点之后，人收尾',
          when: ctx => {
            if (ctx.sinceStepMs > 2500 && ctx.line.voicedFor('omne') > 0) spokeAfter = ctx.ms
            return (spokeAfter > 0 && ctx.quietMs > 2500) || ctx.sinceStepMs > 40_000
          },
          run: ctx => ctx.say('好的，就这样，谢谢。'),
        },
      ],
    })
    windows.push(first.window)
    await film.caption('5 挂断：环自己换回去，回到文字')
    const back = await loopAfter(d, id)
    state = await travel.state()
    d.step(
      `第一次挂断后会话的环：${String(back.loop)}；出行服务里未取消的订单 ${String(live(state).length)} 笔`,
    )
    d.step(`第一通它说的：${saidBy(first.call.final, 'assistant')}`)
    await sleep(3000)

    await film.caption('5 打字：让它把行程和订单写成一份行程单')
    await sleep(800)
    film.fast(6)
    const itinerary = await typeAndWait(
      d,
      page,
      '只在这个工作目录里做：把刚才电话里订好的三天行程、每笔订单号和总花费写进 行程.md，写好后把内容贴给我。',
    )
    film.fast(1)
    d.step(`它用文字答：${itinerary.slice(0, 400)}`)
    await film.caption('5 它记得电话里订的每一笔：行程单写好了')
    await sleep(5000)

    await film.caption('6 再按「通话」：改签回程')
    let changedAt
    const second = await directedCall(d, page, snap, {
      label: 'travel-call2',
      seconds: 200,
      bye: /再见/u,
      steps: [
        {
          name: '说：改签回程',
          when: ctx => ctx.sinceStepMs > 1500,
          run: ctx => ctx.say('周一的回程改到下午三点半那班，原来晚上那张退掉。'),
        },
        {
          name: '改好、它也说完了：道别',
          when: async ctx => {
            state = await travel.state()
            const changed =
              state.orders.some(each => each.kind === 'flight' && each.status === '已取消') &&
              of(state, 'flight').some(each => /2026-12-21 15:30/u.test(each.detail))
            if (changed) changedAt ??= ctx.ms
            const told = changedAt !== undefined && ctx.spokeSince(changedAt) && ctx.quietMs > 2500
            return told || ctx.sinceStepMs > 150_000
          },
          run: ctx => ctx.say('好，再见。'),
        },
      ],
    })
    windows.push(second.window)
    const after = await loopAfter(d, id)
    await film.caption('7 挂断。下面是仿真出行服务自己的订单页')
    await sleep(3000)
    const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    await film.stop()
    film = undefined

    state = await travel.state()
    for (const each of state.orders)
      d.step(
        `订单 ${each.order}（${each.status}）：${each.title}，${each.detail}，¥${String(each.total)}`,
      )
    const { chromium } = await import(
      join(TREE, 'apps/desktop/node_modules/@playwright/test/index.mjs')
    )
    const browser = await chromium.launch()
    try {
      const orders = await browser.newPage({ viewport: size })
      await orders.goto(travel.orders)
      await orders.screenshot({
        path: join(FILM, 'frames', 'orders.jpg'),
        type: 'jpeg',
        quality: 90,
      })
    } finally {
      await browser.close()
    }
    const facts = {
      injected,
      back: back.loop,
      after: after.loop,
      steps: [first.stepsRun, second.stepsRun],
      orders: state.orders,
    }
    writeFileSync(d.file('film.facts.json'), JSON.stringify(facts, null, 1))
    const cut = cutFilm(FILM, join(FILM, '..', 'live-demo-travel.mp4'), {
      windows,
      still: 'orders.jpg',
      stillNote: '仿真出行服务的订单页：这几笔是 agent 在这次演示里真的订下、改签的',
    })
    d.step(
      `剪片：退出 ${String(cut.status)}，通话里压快了 ${String(cut.fast)} 段。${cut.said.slice(0, 300)}`,
    )
    const flights = of(state, 'flight')
    const fails = [
      flights.length === 2 ? '' : `未取消的机票 ${String(flights.length)} 张`,
      flights.some(each => /2026-12-19 09:05/u.test(each.detail)) ? '' : '去程不是 19 日 09:05',
      flights.some(each => /2026-12-21 15:30/u.test(each.detail)) ? '' : '回程没有改到 21 日 15:30',
      of(state, 'hotel').some(each => /宽窄巷子/u.test(each.title)) ? '' : '没订宽窄巷子的酒店',
      of(state, 'ticket').some(each => /熊猫/u.test(each.title)) ? '' : '没订熊猫基地的票',
      injected === undefined ? '没有打断成' : '',
      back.loop === 'live' || after.loop === 'live' ? '挂断后环仍是 live' : '',
      cut.status === 0 ? '' : '剪片失败',
    ].filter(Boolean)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await film?.stop().catch(() => undefined)
    await desk.close()
    travel?.stop()
  }
})

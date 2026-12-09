// The filmed poster scene: the person types for a poster, then calls and asks for changes twice; the agent makes
// each version in the workspace. The person on the call is a live session (persona.mjs) the script directs.
import { readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cutFilm, directedCall, typeAndWait } from './demo-film.mjs'
import { startFilm } from './film.mjs'
import { TREE, journey, sleep } from './lib.mjs'
import { loopAfter, prepare, saidBy } from './live-desk.mjs'

const FILM = process.env.LV_FILM ?? join(TREE, 'tmp/live-line/film/poster')

/** The pictures in the workspace now: name, size and when each was written. */
function pictures(workspace) {
  return readdirSync(workspace)
    .filter(name => /\.png$/iu.test(name))
    .map(name => {
      const { size, mtimeMs } = statSync(join(workspace, name))
      return { name, size, mtimeMs }
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs)
}
const signature = list => list.map(each => `${each.name}:${String(each.size)}`).join('|')

await journey('lv-film-poster', '录像：创意海报，人在电话里提要求，agent 照着改', async d => {
  const { page, snap, id, desk } = await prepare(d, 'lv-film-poster', null)
  const workspace = join(d.dir, 'workspace')
  let film
  try {
    const windows = []
    film = await startFilm(d, page, FILM)
    await film.caption('桌面应用里一个新建的会话')
    await sleep(3000)

    await film.caption('1 先打字：要一张市集海报')
    await sleep(800)
    film.fast(6)
    const typed = await typeAndWait(
      d,
      page,
      '只在这个工作目录里做：给周六的「梧桐里咖啡市集」做一张竖版海报，手绘插画风，主色用墨绿和奶油色，' +
        '画面里有咖啡杯和梧桐叶，标题写「梧桐里咖啡市集」。做好后打开给我看。',
      12,
    )
    film.fast(1)
    const one = pictures(workspace)
    d.step(`它用文字答：${typed.slice(0, 300)}`)
    d.step(`工作目录里的图：${one.map(each => each.name).join('、') || '没有'}`)
    await film.caption('1 第一版做好了')
    await snap('first-poster')
    await sleep(5000)

    await film.caption('2 按「通话」：开口提修改意见')
    let seen = signature(one)
    const changed = () => {
      const now = signature(pictures(workspace))
      if (now === seen) return false
      seen = now
      return true
    }
    let made = 0
    let madeAt = 0
    const call = await directedCall(d, page, snap, {
      label: 'poster-call',
      seconds: 540,
      bye: /就这样/u,
      steps: [
        {
          name: '说第一条修改意见',
          when: ctx => ctx.sinceStepMs > 1500,
          run: ctx =>
            ctx.say(
              '刚才那张海报，标题再大一点，整体换成暖一些的橙色调。底部加一行小字：十二月十九日周六，上午十点到下午六点，梧桐里十二号。',
            ),
        },
        {
          name: '点「专注」：整页换成通话舞台',
          when: ctx => ctx.sinceStepMs > 12_000,
          run: async () => {
            await page.getByRole('button', { name: '专注', exact: true }).click()
            await film.caption('2 点「专注」：整页换成通话舞台，中间是当前这一句和交出了几件事')
          },
        },
        {
          name: '暖色版做好并说完了：回到对话，说第二条',
          when: ctx => {
            if (changed()) {
              made += 1
              madeAt = ctx.ms
            }
            const told = made >= 1 && ctx.spokeSince(madeAt) && ctx.quietMs > 2500
            return told || ctx.sinceStepMs > 240_000
          },
          run: async ctx => {
            await page.getByRole('button', { name: '回到对话', exact: true }).click()
            await film.caption('3 暖色版好了。再要一版夜晚的')
            ctx.say('不错。再另外出一版夜晚的：深蓝色的夜空，上面挂一串暖黄色的小灯，文字不变。')
          },
        },
        {
          name: '夜晚版做好并说完了：收尾',
          when: ctx => {
            if (changed()) {
              made += 1
              madeAt = ctx.ms
            }
            const told = made >= 2 && ctx.spokeSince(madeAt) && ctx.quietMs > 2500
            return told || ctx.sinceStepMs > 240_000
          },
          run: ctx => ctx.say('好的，就这样，谢谢。'),
        },
      ],
    })
    windows.push(call.window)
    await film.caption('4 挂断：环自己换回去，回到文字')
    const back = await loopAfter(d, id)
    d.step(`挂断后会话的环：${String(back.loop)}`)
    d.step(`通话里它说的：${saidBy(call.call.final, 'assistant')}`)
    await sleep(3000)

    await film.caption('4 打字：让它把电话里改出来的几版都打开')
    await sleep(800)
    film.fast(6)
    const shown = await typeAndWait(
      d,
      page,
      '只在这个工作目录里做：把电话里改出来的那两版海报打开给我看，并说一下每一版的文件名和改了什么。',
      8,
    )
    film.fast(1)
    d.step(`它用文字答：${shown.slice(0, 400)}`)
    await film.caption('4 它记得电话里改过的每一版')
    await snap('versions')
    await sleep(6000)
    await film.caption('下面是这一场里 agent 做出来的几版海报')
    await sleep(2500)
    const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    await film.stop()
    film = undefined

    const all = pictures(workspace)
    d.step(
      `工作目录里的图：${all.map(each => `${each.name}（${String(each.size)} 字节）`).join('、')}`,
    )
    const { chromium } = await import(
      join(TREE, 'apps/desktop/node_modules/@playwright/test/index.mjs')
    )
    const browser = await chromium.launch()
    try {
      const wall = await browser.newPage({ viewport: size })
      const cells = all
        .slice(-3)
        .map(
          each =>
            `<figure style="margin:0;display:grid;gap:8px;justify-items:center"><img src="${pathToFileURL(join(workspace, each.name)).href}" style="height:${String(Math.floor(((size.width - 140) / 3) * (4 / 3)))}px;border-radius:6px;box-shadow:0 6px 24px rgba(0,0,0,.25)"><figcaption style="font:500 15px system-ui;color:#444">${each.name}</figcaption></figure>`,
        )
        .join('')
      const html = `<body style="margin:0;height:100vh;display:flex;gap:28px;align-items:flex-start;justify-content:center;padding-top:60px;box-sizing:border-box;background:#f3efe8">${cells}</body>`
      writeFileSync(join(workspace, '.wall.html'), html)
      await wall.goto(pathToFileURL(join(workspace, '.wall.html')).href)
      await wall.screenshot({ path: join(FILM, 'frames', 'wall.jpg'), type: 'jpeg', quality: 90 })
    } finally {
      await browser.close()
    }
    writeFileSync(
      d.file('film.facts.json'),
      JSON.stringify({ back: back.loop, steps: call.stepsRun, made, pictures: all }, null, 1),
    )
    const cut = cutFilm(FILM, join(FILM, '..', 'live-demo-poster.mp4'), {
      windows,
      still: 'wall.jpg',
      stillNote: '这一场里 agent 做出来的海报：打字要的第一版，电话里改出来的暖色版与夜晚版',
    })
    d.step(
      `剪片：退出 ${String(cut.status)}，通话里压快了 ${String(cut.fast)} 段。${cut.said.slice(0, 300)}`,
    )
    const fails = [
      one.length >= 1 ? '' : '打字那一轮没有出图',
      made >= 2 ? '' : `电话里只改出 ${String(made)} 版`,
      back.loop === 'live' ? '挂断后环仍是 live' : '',
      cut.status === 0 ? '' : '剪片失败',
    ].filter(Boolean)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await film?.stop().catch(() => undefined)
    await desk.close()
  }
})

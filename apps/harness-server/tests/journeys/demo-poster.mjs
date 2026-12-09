// The poster scene of the call demo, typed first: one request has the agent make a poster with a generation model,
// a second asks for changes. With the real models. usage: L_TREE=<tree> node demo-poster.mjs <run dir>.
import { pendingCards, reply } from './cards.mjs'
import { journey, sleep } from './lib.mjs'

const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const once = card =>
  (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id

/** Says `text` in the session and waits for the round to end, approving each card once. */
async function round(d, name, text, minutes = 12) {
  const before = runs(d, name)
  d.say(name, text)
  let cards = 0
  for (
    const until = Date.now() + minutes * 60_000;
    Date.now() < until && runs(d, name) === before;
  ) {
    const card = pendingCards(d, name)[0]?.card
    if (card !== undefined) {
      cards += 1
      reply(d, card, String(once(card)), `demo-poster-${String(Date.now())}`)
    }
    await sleep(3000)
  }
  return { ended: runs(d, name) > before, cards }
}

const calls = history =>
  (history.match(/^#\d+ message\.assistant: \[tool call[^\n]*/gmu) ?? []).map(line =>
    line.replace(/^#\d+ message\.assistant: /u, '').slice(0, 260),
  )

if (process.argv[1] === import.meta.filename)
  await journey(
    'demo-poster',
    '海报场景先打字走一遍：agent 出一张海报，再照人的要求改',
    async d => {
      await d.up()
      d.session('p')
      const first = await round(
        d,
        'p',
        '只在这个工作目录里做：给周六的「梧桐里咖啡市集」做一张竖版海报，手绘插画风，主色用墨绿和奶油色，' +
          '画面里有咖啡杯和梧桐叶，标题写「梧桐里咖啡市集」。做好给我看。',
      )
      const one = d.history('p')
      d.step(`第一轮：${JSON.stringify(first)}`)
      for (const each of calls(one)) d.step(`调用 ${each}`)
      const second = await round(
        d,
        'p',
        '标题再大一点，整体换成暖一些的橙色调，底部加一行小字「12 月 19 日 周六 10:00–18:00 梧桐里 12 号」。',
      )
      const two = d.history('p')
      d.step(`第二轮：${JSON.stringify(second)}`)
      for (const each of calls(two).slice(calls(one).length)) d.step(`调用 ${each}`)
      const images = (two.match(/\[image image\/[a-z]+ [^\]]*\]/gu) ?? []).length
      d.step(`历史里的图 ${String(images)} 处`)
      const last = two
        .split('\n')
        .findLast(line => /^#\d+ message\.assistant: (?!\[tool call)/u.test(line))
      d.step(`agent 最后说：${(last ?? '').slice(0, 600)}`)
      return {
        result: first.ended && second.ended && images >= 2 ? '走通' : '走不通',
        where: `图 ${String(images)} 处`,
      }
    },
  )

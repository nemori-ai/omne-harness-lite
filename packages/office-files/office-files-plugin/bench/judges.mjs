// Lays two results of one question side by side before judges that see the pages. Two judges of other makers than the one
// that made the files, each asked twice with the sides changed over: where the answers do not agree, it is a draw.
// usage: OPENROUTER_API_KEY=… node judges.mjs <results> [--sides with,without]
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

// Another paper than the one beside this file, by its absolute path: one that is not in the repository.
const { QUESTIONS } = await import(process.env.OFFICE_PAPER ?? './questions.mjs')
const sharp = createRequire(
  join(process.env.OFFICE_TREE, 'packages/office-files/office-files-engine/package.json'),
)('sharp')
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    sides: { type: 'string', default: 'with,without' },
    together: { type: 'string', default: '4' },
    judges: { type: 'string', default: 'openai/gpt-6.2-sol,google/gemini-4-hydrogen' },
  },
})
const OUT = resolve(positionals[0] ?? '')
const key = process.env.OPENROUTER_API_KEY
if (!key) throw new Error('OPENROUTER_API_KEY is not set')
const [one, other] = values.sides.split(',')
const ASK = `你在比较两份办公文件，甲和乙。它们答的是同一个要求。
看图，不猜图上没有的。先各写一句：甲最大的长处与最大的毛病，乙最大的长处与最大的毛病，都要指到哪一页、哪一格。再回答：给这位读者用，你会交哪一份。
内容错了、漏了要紧的事，比不好看严重。差不多就答平。篇幅长、颜色多、图多不算长处。
最后一行只写一个词：甲、乙 或 平。`
/** A long sheet is one tall picture: judges get it a screen at a time, as it is scrolled, and the first screens of it. */
const SCREEN = 1_600
const SCREENS = 10
async function pagesOf(name) {
  const files = readdirSync(join(OUT, name))
    .filter(each => /^seen-\d+\.png$/u.test(each))
    .sort((a, b) => Number(/\d+/u.exec(a)[0]) - Number(/\d+/u.exec(b)[0]))
  const screens = []
  for (const file of files) {
    const picture = sharp(join(OUT, name, file))
    const { width, height } = await picture.metadata()
    const isLong = height > 2 * SCREEN
    for (let top = 0; top < height && screens.length < SCREENS; top += isLong ? SCREEN : height) {
      const part = { left: 0, top, width, height: isLong ? Math.min(SCREEN, height - top) : height }
      screens.push(await picture.clone().extract(part).png().toBuffer())
    }
  }
  return screens.map(bytes => ({
    type: 'image_url',
    image_url: { url: `data:image/png;base64,${bytes.toString('base64')}` },
  }))
}
const text = said => ({ type: 'text', text: said })

async function asked(model, question, [first, second]) {
  const content = [
    text(`${ASK}\n\n读者：${question.looked}\n要求原话：${question.says}`),
    text('甲：'),
    ...(await pagesOf(first)),
    text('乙：'),
    ...(await pagesOf(second)),
  ]
  for (let tries = 1; tries <= 3; tries += 1) {
    const answer = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content }],
        max_tokens: 20_000,
        usage: { include: true },
      }),
    })
    const read = await answer.json().catch(() => ({}))
    const said = read.choices?.[0]?.message?.content ?? ''
    const verdict = /(甲|乙|平)[。\s*]*$/u.exec(said.trim())?.[1]
    if (verdict !== undefined) return { said, verdict, usd: read.usage?.cost ?? 0 }
    console.log(
      `再问一次 ${model} ${question.id}: ${String(answer.status)} ${JSON.stringify(read.error ?? said).slice(0, 200)}`,
    )
  }
  return { said: '', verdict: undefined, usd: 0 }
}

const runs = readdirSync(OUT).filter(name => existsSync(join(OUT, name, 'seen-1.png')))
const results = []
async function laidBeside(question, mine) {
  const theirs = mine.replace(`.${one}.`, `.${other}.`)
  if (!runs.includes(theirs)) return
  await Promise.all(
    values.judges.split(',').map(async model => {
      const [there, back] = await Promise.all([
        asked(model, question, [mine, theirs]),
        asked(model, question, [theirs, mine]),
      ])
      const won = { 甲: one, 乙: other, 平: 'draw' }[there.verdict]
      const again = { 甲: other, 乙: one, 平: 'draw' }[back.verdict]
      const isAnswered = won !== undefined && again !== undefined
      results.push({
        pair: mine,
        model,
        won: !isAnswered ? 'none' : won === again ? won : 'draw',
        isSteady: won === again,
        there,
        back,
      })
    }),
  )
}
const waiting = QUESTIONS.filter(({ looked }) => looked !== undefined).flatMap(question =>
  runs.filter(name => name.startsWith(`${question.id}.${one}.`)).map(mine => [question, mine]),
)
await Promise.all(
  Array.from({ length: Number(values.together) }, async () => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift())
      await laidBeside(...next)
  }),
)
results.sort((a, b) => a.pair.localeCompare(b.pair))
writeFileSync(join(OUT, 'judges.json'), JSON.stringify(results, null, 1))
const count = (list, won) => list.filter(each => each.won === won).length
for (const pair of new Set(results.map(each => each.pair))) {
  const own = results.filter(each => each.pair === pair)
  console.log(
    pair,
    own
      .map(
        ({ model, won, isSteady }) =>
          `${model.split('/')[0]}：${won}${isSteady ? '' : '（换边不一致）'}`,
      )
      .join('  '),
  )
}
console.log(
  `${one} 胜 ${count(results, one)}，${other} 胜 ${count(results, other)}，平 ${count(results, 'draw')}，没答 ${count(results, 'none')}；花费 ${results.reduce((sum, { there, back }) => sum + there.usd + back.usd, 0).toFixed(2)} 美元`,
)

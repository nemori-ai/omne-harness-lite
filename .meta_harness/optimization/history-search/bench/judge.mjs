// How often each way finds a message a question is about, and whether one way does better than another. Every pair of
// "asked in, said in" counts alike; the people whose messages are looked for are drawn again to tell chance from a
// difference. What a run could not answer counts as not found.
//
//   node judge.mjs <items.jsonl> <name=results.jsonl:column>... [--gap <worse>,<better>]... [--also <also.jsonl>] [--json <out>]
//
// items: { id, who, lang, target_lang, gold, ... }; results: what `product.mjs` or `reread.mjs` wrote, a column one of
// own, floor, both. `also`: { id, gold: [[session, message]] }, other messages that answer a question as well; needs
// results written with `HITS`.
import { readFileSync, writeFileSync } from 'node:fs'
import { lines } from './searching.mjs'

const DRAWS = 4000
const BAND = 3
const args = process.argv.slice(2)
const taken = flag => {
  const at = args.indexOf(flag)
  return at < 0 ? undefined : args.splice(at, 2)[1]
}
const alsoFile = taken('--also')
const jsonFile = taken('--json')
const gaps = []
for (let pair = taken('--gap'); pair !== undefined; pair = taken('--gap'))
  gaps.push(pair.split(','))
const [itemsFile, ...ways] = args

const read = path => lines(readFileSync(path, 'utf8'))
const also = new Map((alsoFile ? read(alsoFile) : []).map(({ id, gold }) => [id, gold]))
const items = read(itemsFile).map(item => ({ ...item, cell: `${item.lang}>${item.target_lang}` }))
const ranks = new Map(
  ways.map(way => {
    const [, name, path, column] = /^(.+?)=(.+):(\w+)$/u.exec(way)
    const found = new Map(read(path).map(row => [row.id, row[column]]))
    if (!items.some(({ id }) => found.get(id)))
      throw new Error(`${name}: ${path} holds no ${column}`)
    return [
      name,
      new Map(
        items.map(({ id, gold }) => {
          const { rank = null, hits } = found.get(id) ?? {}
          if (hits === undefined) return [id, rank ?? Infinity]
          const right = new Set(
            [...gold, ...(also.get(id) ?? [])].map(([session, at]) => `${session}/${at}`),
          )
          const at = hits.findIndex(hit => right.has(hit))
          return [id, at < 0 ? Infinity : at + 1]
        }),
      ),
    ]
  }),
)

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length
const cellsOf = some => [...Map.groupBy(some, ({ cell }) => cell).values()]
const hit = (name, most, some) =>
  mean(
    cellsOf(some).map(cell => mean(cell.map(({ id }) => Number(ranks.get(name).get(id) <= most)))),
  )
const percent = value => (100 * value).toFixed(1)

/** Numbers that look drawn by chance and come out the same every time. */
function* chance(seed) {
  for (let state = seed; ;) {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    yield ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

function gapOf(worse, better, most, some) {
  const cells = [...new Set(some.map(({ cell }) => cell))]
  const people = [...Map.groupBy(some, ({ who }) => who).values()].map(own =>
    own.map(({ id, cell }) => [
      cells.indexOf(cell),
      Number(ranks.get(better).get(id) <= most) - Number(ranks.get(worse).get(id) <= most),
    ]),
  )
  const of = drawn => {
    const sums = new Float64Array(cells.length)
    const counts = new Float64Array(cells.length)
    for (const own of drawn)
      for (const [cell, difference] of own) {
        sums[cell] += difference
        counts[cell] += 1
      }
    return mean(
      [...sums]
        .map((sum, cell) => [sum, counts[cell]])
        .filter(([, count]) => count > 0)
        .map(([sum, count]) => sum / count),
    )
  }
  const random = chance(1)
  const draws = Array.from({ length: DRAWS }, () =>
    of(people.map(() => people[Math.floor(random.next().value * people.length)])),
  ).toSorted((a, b) => a - b)
  const at = share => 100 * draws[Math.min(DRAWS - 1, Math.floor(share * DRAWS))]
  return {
    gap: 100 * of(people),
    low: at(0.025),
    high: at(0.975),
    low90: at(0.05),
    high90: at(0.95),
    questions: some.length,
    people: people.length,
  }
}

/** How likely this few people or fewer do better by chance alone, were better and worse equally likely. Drawing people again cannot tell it: two people who both do worse do so in every draw. */
function chanceOf(worse, better, some) {
  const nets = [...Map.groupBy(some, ({ who }) => who).values()].map(own =>
    own.reduce(
      (sum, { id }) =>
        sum + Number(ranks.get(better).get(id) <= 10) - Number(ranks.get(worse).get(id) <= 10),
      0,
    ),
  )
  const won = nets.filter(net => net > 0).length
  const told = nets.filter(net => net !== 0).length
  let ways = 1
  let fewer = 0
  for (let count = 0; count <= won; count += 1) {
    fewer += ways
    ways = (ways * (told - count)) / (count + 1)
  }
  return fewer / 2 ** told
}

/** Parts of the questions a way is worse in beyond chance, the chances held to all the parts looked at (Holm). */
function worseIn(worse, better, part) {
  const looked = [...Map.groupBy(items, part)]
    .map(([name, some]) => ({ name, chance: chanceOf(worse, better, some) }))
    .toSorted((a, b) => a.chance - b.chance)
  const kept = looked.findIndex(({ chance }, place) => chance * (looked.length - place) >= 0.025)
  return looked.slice(0, kept < 0 ? looked.length : kept).map(({ name }) => name)
}

const PARTS = {
  all: () => true,
  'other language': ({ lang, target_lang: said }) => lang !== said,
  'same language': ({ lang, target_lang: said }) => lang === said,
}
const out = { items: items.length, ways: {}, gaps: [], slices: {} }
for (const name of ranks.keys()) {
  const told = Object.fromEntries(
    Object.entries(PARTS).map(([part, holds]) => [
      part,
      percent(hit(name, 10, items.filter(holds))),
    ]),
  )
  out.ways[name] = {
    ...told,
    first: percent(hit(name, 1, items)),
    thirty: percent(hit(name, 30, items)),
  }
}
console.table(out.ways)
for (const [worse, better] of gaps) {
  for (const [part, holds] of Object.entries(PARTS))
    out.gaps.push({
      worse,
      better,
      part,
      most: 10,
      ...gapOf(worse, better, 10, items.filter(holds)),
    })
  out.gaps.push({ worse, better, part: 'all', most: 1, ...gapOf(worse, better, 1, items) })
  const beyondChance = {
    pairs: worseIn(worse, better, ({ cell }) => cell),
    'languages of the messages': worseIn(worse, better, ({ target_lang: said }) => said),
  }
  for (const [kind, names] of Object.entries(beyondChance))
    console.log(
      `${better} over ${worse}: ${kind} it is worse in beyond chance: ${names.join(' ') || 'none'}`,
    )
  out.gaps.at(-1).worseIn = beyondChance
}
const verdictOf = ({ low, high, low90, high90 }) => {
  if (low > 0) return 'better'
  if (high < 0) return 'worse'
  return low90 > -BAND && high90 < BAND ? 'alike' : 'cannot tell'
}
for (const each of out.gaps) each.verdict = verdictOf(each)
const span = (low, high) => `[${low.toFixed(1)}, ${high.toFixed(1)}]`
console.table(
  out.gaps.map(each => ({
    over: each.worse,
    way: each.better,
    part: each.part,
    first: each.most,
    gap: each.gap.toFixed(1),
    '95%': span(each.low, each.high),
    '90%': span(each.low90, each.high90),
    verdict: each.verdict,
    questions: each.questions,
    people: each.people,
  })),
)
for (const key of ['lang', 'target_lang', 'form', 'size', 'mix']) {
  out.slices[key] = Object.fromEntries(
    [...Map.groupBy(items, item => String(item[key]))]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([value, some]) => [
        value,
        {
          questions: some.length,
          ...Object.fromEntries(
            [...ranks.keys()].map(name => [
              name,
              percent(mean(some.map(({ id }) => Number(ranks.get(name).get(id) <= 10)))),
            ]),
          ),
        },
      ]),
  )
  console.log(key)
  console.table(out.slices[key])
}
if (jsonFile) writeFileSync(jsonFile, `${JSON.stringify(out, null, 1)}\n`)

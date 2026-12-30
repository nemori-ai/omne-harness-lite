// Writes the numbers of a round into the pages that quote them, between their marks: a table is never typed by hand.
//
//   node fill.mjs <readings.json> <page.md>... [--check]
//
// readings: what `judge.mjs --json` wrote. Marks: `<!-- n:way.part --><!-- /n -->` and `<!-- table:name -->`.
import { readFileSync, writeFileSync } from 'node:fs'

const NAMES = {
  own: '只用自己的话',
  now: '改之前',
  floor: '底座',
  both: '底座加按意思找',
  old: '旧认法，底座',
  'old-both': '旧认法，加按意思找',
  'floor-haiku': '底座，Haiku 重排',
  'both-haiku': '加按意思找，Haiku 重排',
  'floor-voy': '底座，rerank-3 重排',
  'both-voy': '加按意思找，rerank-3 重排',
  'floor-jina': '底座，jina-reranker-v3.5 重排',
  'both-jina': '加按意思找，jina-reranker-v3.5 重排',
}
const FORMS = {
  few: '几个词',
  mixed: '两种语言混写',
  slip: '有错字',
  vague: '只记得大概',
  whole: '整句',
}
const VERDICTS = { better: '更好', worse: '更差', alike: '相当', 'cannot tell': '量不准' }
const PARTS = { all: '全部', 'other language': '换语言', 'same language': '同语言' }

const check = process.argv.includes('--check')
const [readingsFile, ...pages] = process.argv.slice(2).filter(arg => arg !== '--check')
const readings = JSON.parse(readFileSync(readingsFile, 'utf8'))
const table = (head, rows) =>
  [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n')
const signed = value => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(1)}`
const plain = value => value.toFixed(1).replace('-', '−')
const slice = (key, named = value => value) => {
  const ways = Object.keys(readings.ways).filter(way => NAMES[way] && !/-(voy|jina)$/u.test(way))
  return table(
    ['', '题数', ...ways.map(way => NAMES[way])],
    Object.entries(readings.slices[key]).map(([value, row]) => [
      named(value),
      row.questions,
      ...ways.map(way => row[way]),
    ]),
  )
}
const TABLES = {
  ways: () =>
    table(
      ['做法', '前十命中', '换语言问', '同语言', '第一名', '前 30'],
      Object.entries(readings.ways).map(([way, row]) => [
        NAMES[way] ?? way,
        row.all,
        row['other language'],
        row['same language'],
        row.first,
        row.thirty,
      ]),
    ),
  gaps: () =>
    table(
      ['谁比谁', '哪些题', '看前几条', '差', '95% 区间', '90% 区间', '判定'],
      readings.gaps.map(({ worse, better, part, most, gap, low, high, low90, high90, verdict }) => [
        `${NAMES[better] ?? better}比${NAMES[worse] ?? worse}`,
        PARTS[part],
        most,
        signed(gap),
        `${plain(low)} 到 ${plain(high)}`,
        `${plain(low90)} 到 ${plain(high90)}`,
        VERDICTS[verdict],
      ]),
    ),
  form: () => slice('form', value => FORMS[value] ?? value),
  lang: () => slice('lang'),
  said: () => slice('target_lang'),
  size: () => slice('size', value => `${value} 段`),
}

let stale = 0
for (const page of pages) {
  const before = readFileSync(page, 'utf8')
  const after = before
    .replaceAll(/<!-- n:([\w-]+)\.([\w ]+) -->.*?<!-- \/n -->/gu, (_, way, part) => {
      return `<!-- n:${way}.${part} -->${readings.ways[way][part]}<!-- /n -->`
    })
    .replaceAll(/<!-- table:(\w+) -->[\s\S]*?<!-- \/table -->/gu, (_, name) => {
      return `<!-- table:${name} -->\n\n${TABLES[name]()}\n\n<!-- /table -->`
    })
  if (after === before) continue
  stale += 1
  if (check) console.error(`${page}: the numbers are not those of ${readingsFile}`)
  else writeFileSync(page, after)
}
process.exitCode = check && stale > 0 ? 1 : 0

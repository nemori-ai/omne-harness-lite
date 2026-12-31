// What the product gives a rerank model of the first hits of a search, and what its order makes of them.
// The calls between are made by whoever runs the bench; `rounds/r02` compared rerank models with a small chat model.
//
//   node reread.mjs ask <sessions.jsonl.gz> <items with words.jsonl> <index dir> <model dir> <floor|both> <asks.jsonl>
//   node reread.mjs read <asks.jsonl> <orders.jsonl> <items.jsonl> <out.jsonl>
//
// asks: { id, query, documents, hits }, hits the messages asked about as `session/message`; orders: { id, order, ms },
// order the places of the documents, the likeliest first; the output is of the shape of `product.mjs`.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { lines, searching } from './searching.mjs'

const READ = Number(process.env.READ ?? 30)
const [mode, ...paths] = process.argv.slice(2)
if (mode === 'ask') {
  const [sessionsFile, itemsFile, directory, modelDirectory, way, asks] = paths
  const { search, close } = await searching(sessionsFile, directory, modelDirectory)
  writeFileSync(asks, '')
  for (const { id, sessions, text, words, said } of lines(readFileSync(itemsFile, 'utf8'))) {
    const more = {
      ...(words.length > 0 ? { elsewhere: words.join(' ') } : {}),
      ...(way === 'both' && said.length > 0 ? { said } : {}),
    }
    const { hits } = await search({ sessions, text, ...more }, way === 'both')
    const documents = hits.slice(0, READ).map(hit => hit.text)
    const names = hits.map(hit => `${hit.session}/${hit.at}`)
    appendFileSync(asks, `${JSON.stringify({ id, query: text, documents, hits: names })}\n`)
  }
  await close()
} else {
  const [asks, orders, itemsFile, out] = paths
  const by = new Map(lines(readFileSync(orders, 'utf8')).map(row => [row.id, row]))
  const gold = new Map(
    lines(readFileSync(itemsFile, 'utf8')).map(({ id, gold: right }) => [
      id,
      new Set(right.map(([session, at]) => `${session}/${at}`)),
    ]),
  )
  const rows = lines(readFileSync(asks, 'utf8')).map(({ id, hits }) => {
    const { order, ms } = by.get(id) ?? {}
    const first = hits.slice(0, READ)
    const read = [...(order?.map(at => first[at]) ?? first), ...hits.slice(READ)]
    const at = read.findIndex(hit => gold.get(id).has(hit))
    return JSON.stringify({
      id,
      own: null,
      floor: null,
      both: { rank: at < 0 ? null : at + 1, ms: Math.round((ms ?? 0) * 1000), hits: read },
    })
  })
  writeFileSync(out, `${rows.join('\n')}\n`)
}

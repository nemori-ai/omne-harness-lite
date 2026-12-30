// What the product asks a small model to put the first hits of a search in order, and what it makes of the reply.
// The calls between are made by whoever runs the bench.
//
//   node reread.mjs ask <sessions.jsonl.gz> <items with words.jsonl> <index dir> <model dir> <floor|both> <asks.jsonl>
//   node reread.mjs read <asks.jsonl> <replies.jsonl> <items.jsonl> <out.jsonl>
//
// asks carry `hits`, the messages asked about as `session/message`; the output is of the shape of `product.mjs`.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { lines, searching } from './searching.mjs'

const { rereadBy, rereadingOf } = await import(
  new URL('../../../../packages/session/session-search/src/rereading.ts', import.meta.url).href
)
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
    const ask = rereadingOf(
      text,
      hits.slice(0, READ).map(hit => hit.snippet),
    )
    appendFileSync(
      asks,
      `${JSON.stringify({ id, ...ask, passages: hits.slice(0, READ).map(hit => hit.text), hits: hits.map(hit => `${hit.session}/${hit.at}`) })}\n`,
    )
  }
  await close()
} else {
  const [asks, replies, itemsFile, out] = paths
  const by = new Map(
    lines(readFileSync(replies, 'utf8')).map(({ id, reply, ms }) => [id, { reply, ms }]),
  )
  const gold = new Map(
    lines(readFileSync(itemsFile, 'utf8')).map(({ id, gold: right }) => [
      id,
      new Set(right.map(([session, at]) => `${session}/${at}`)),
    ]),
  )
  const rows = lines(readFileSync(asks, 'utf8')).map(({ id, hits }) => {
    const { reply, ms } = by.get(id) ?? {}
    const read = (reply && rereadBy(reply, hits.slice(0, READ))) ?? hits.slice(0, READ)
    const order = [...read, ...hits.slice(READ)]
    const at = order.findIndex(hit => gold.get(id).has(hit))
    return JSON.stringify({
      id,
      own: null,
      floor: null,
      both: { rank: at < 0 ? null : at + 1, ms: Math.round((ms ?? 0) * 1000), hits: order },
    })
  })
  writeFileSync(out, `${rows.join('\n')}\n`)
}

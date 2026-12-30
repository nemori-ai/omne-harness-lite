// How often the search of the product finds a message a question is about, in the history made for that question:
// by the words of the question, with those a small model gives, and by meaning too. Build the repository first.
//
//   node product.mjs <sessions.jsonl.gz> <items.jsonl> <index dir> <model dir> <out.jsonl>
//
// sessions: see `searching.mjs`; items: { id, sessions, gold: [[session, message]], text, words, said } a line, where
// a message counts from 0 and `words` and `said` come of `reword.mjs`. A run goes on where one before it stopped.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { lines, searching } from './searching.mjs'

const [sessionsFile, itemsFile, directory, modelDirectory, out] = process.argv
  .slice(2)
  .map(path => resolve(path))
const { search, close } = await searching(sessionsFile, directory, modelDirectory)
const placed = async ({ id, sessions, gold, text }, more, byMeaning) => {
  const { hits, ms, refused } = await search({ sessions, text, ...more }, byMeaning)
  if (refused) throw new Error(`${id}: ${refused}`)
  const at = hits.findIndex(hit =>
    gold.some(([session, message]) => hit.session === session && hit.at === message),
  )
  // `HITS`: what was found is told too, for judging what else is right.
  const found = process.env.HITS ? { hits: hits.map(hit => `${hit.session}/${hit.at}`) } : {}
  return { rank: at < 0 ? null : at + 1, ms, ...found }
}
const done = new Set(existsSync(out) ? lines(readFileSync(out, 'utf8')).map(({ id }) => id) : [])
for (const item of lines(readFileSync(itemsFile, 'utf8'))) {
  if (done.has(item.id)) continue
  const elsewhere = item.words.length > 0 ? { elsewhere: item.words.join(' ') } : {}
  const said = item.said.length > 0 ? { said: item.said } : {}
  const own = process.env.NO_OWN ? null : await placed(item, {}, false)
  const floor = await placed(item, elsewhere, false)
  const both = await placed(item, { ...elsewhere, ...said }, true)
  appendFileSync(out, `${JSON.stringify({ id: item.id, own, floor, both })}\n`)
}
await close()

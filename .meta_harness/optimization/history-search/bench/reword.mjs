// What the product asks a small model for each question, and what it makes of the reply: the calls between are made
// by whoever runs the bench, so that they can be kept and paid for once.
//
//   node reword.mjs ask <sessions.jsonl.gz> <items.jsonl> <asks.jsonl>
//   node reword.mjs read <items.jsonl> <replies.jsonl> <items with words.jsonl>
//
// asks: { id, system, prompt, output }; replies: { id, reply }, reply null where none came in time.
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const root = new URL('../../../../', import.meta.url)
const load = path => import(new URL(path, root).href)
const { rewordedBy, rewordingOf } = await load('packages/session/session-search/dist/rewording.js')
const { languagesOf } = await load('packages/session/session-search/dist/languages.js')
const { LOCAL_HISTORY_SEARCH } = await load('apps/harness-server/dist/local/operator-defaults.js')
const LIMITS = { languages: 8, words: Number(process.env.WORDS ?? 16) }
const lines = text =>
  text
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
const put = (path, rows) =>
  writeFileSync(path, rows.map(row => `${JSON.stringify(row)}\n`).join(''))

const [mode, ...paths] = process.argv.slice(2)
if (mode === 'ask') {
  const [sessions, items, asks] = paths
  const titles = new Map(
    lines(gunzipSync(readFileSync(sessions)).toString('utf8')).map(({ id, title }) => [id, title]),
  )
  put(
    asks,
    lines(readFileSync(items, 'utf8')).map(item => {
      const languages = languagesOf(
        item.sessions.map(id => titles.get(id) ?? null),
        LOCAL_HISTORY_SEARCH.policy.languages,
      )
      return { id: item.id, ...rewordingOf(item.text, languages, LIMITS) }
    }),
  )
} else {
  const [items, replies, out] = paths
  const by = new Map(lines(readFileSync(replies, 'utf8')).map(({ id, reply }) => [id, reply]))
  put(
    out,
    lines(readFileSync(items, 'utf8')).map(item => {
      const reply = by.get(item.id)
      return {
        ...item,
        ...((reply && rewordedBy(reply, item.text, LIMITS)) ?? { words: [], said: [] }),
      }
    }),
  )
}

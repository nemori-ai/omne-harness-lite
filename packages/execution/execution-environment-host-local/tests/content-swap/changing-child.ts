/** One of several processes that change a file by its content, over and over; tells what it wrote over what. */
import { setTimeout as delay } from 'node:timers/promises'
import { at, common, digestOf, filesOf, keptText, text } from './changing.ts'
import { contentOfLength, type Told } from './contention.ts'

const [, , base = '', name = '', by = '', rounds = ''] = process.argv
const path = `${base}/work/note.md`
const files = filesOf(
  { base, dir: `${base}/work`, state: `${base}/state` },
  {
    rooted: true,
    onStep: async step => {
      if (step === 'checked' || step === 'staged') await delay(Math.random() * 3)
    },
  },
)

for (let round = 0; round < Number(rounds); round++) {
  const named = await at(path)
  const read = await files.read(named)
  if (read.kind !== 'done') {
    if (read.kind === 'rejected' && read.reason === 'conflict') continue
    throw new Error(`the file reads as ${JSON.stringify(read)}`)
  }
  const over = new TextDecoder().decode(read.value.bytes)
  const wrote = contentOfLength(`${name}-${round}`)
  const answer = await files.write({
    ...named,
    ...common,
    mode: 'replace',
    bytes: text(wrote),
    ...(by === 'content'
      ? { expected: { digest: digestOf(over) } }
      : { expectedVersion: read.value.version }),
  })
  const isConflict = answer.kind === 'rejected' && answer.reason === 'conflict'
  if (answer.kind !== 'done' && !isConflict) throw new Error(JSON.stringify(answer))
  const told: Told =
    answer.kind === 'done'
      ? { kind: 'saved', wrote, over, kept: (await keptText(files, answer)) ?? null }
      : { kind: 'conflict' }
  process.stdout.write(`${JSON.stringify(told)}\n`)
}

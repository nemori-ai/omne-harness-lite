/** One of several processes that change a file by its content, over and over; tells what it wrote over what. */
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { sideNames } from '../../src/content-swap/side-names.ts'
import { at, common, digestOf, filesOf, keptText, text } from './changing.ts'
import { contentOfLength, fileId, type Told } from './contention.ts'

const [, , base = '', name = '', by = '', rounds = ''] = process.argv
const path = `${base}/work/note.md`
let replaced = ''
let lookingAtNs = 0
const files = filesOf(
  { base, dir: `${base}/work`, state: `${base}/state` },
  {
    rooted: true,
    onStep: async step => {
      if (step === 'linked')
        replaced = fileId(
          await lstat(join(base, 'work', sideNames('note.md').held), { bigint: true }),
        )
      if (step === 'staged') await delay(Math.random() * 3)
      // Long enough that another program writes in between now and then, on a fast disk too.
      if (step === 'checked') await delay(Math.random() * 12)
      if (step === 'swapped' || step === 'kept') lookingAtNs = Number(process.hrtime.bigint())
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
      ? {
          kind: 'saved',
          wrote,
          over,
          kept: (await keptText(files, answer)) ?? null,
          replaced,
          lookingAtNs,
        }
      : { kind: 'conflict' }
  process.stdout.write(`${JSON.stringify(told)}\n`)
}

/** Changes and moves the files of a directory over and over, by whatever way; tells before each what it is about
 *  to write over what, and after it when that was done. */
import { setTimeout as delay } from 'node:timers/promises'
import { at, common, digestOf, filesOf, text } from './changing.ts'
import type { Raced } from './racing.ts'

const [, , base = '', who = ''] = process.argv
const work = `${base}/work`
const files = filesOf(
  { base, dir: work, state: `${base}/state` },
  { rooted: true, onStep: () => delay(Math.random() * 2) },
)
const any = <T>(of: readonly T[]) => of[Math.floor(Math.random() * of.length)]!
const pathOf = () => `${work}/${any(['a', 'b', 'c', 'd'])}`
const tell = (raced: Raced) => process.stdout.write(`${JSON.stringify(raced)}\n`)

async function changeOne(round: number): Promise<void> {
  const path = pathOf()
  const named = await at(path)
  const read = await files.read(named)
  if (read.kind !== 'done') return
  const over = new TextDecoder().decode(read.value.bytes)
  const wrote = `${who}-${round}`
  const expected = { digest: digestOf(over) }
  const how = any(['write', 'batch', 'remove'] as const)
  tell({ kind: 'trying', wrote: how === 'remove' ? null : wrote, over })
  const answer = await {
    write: () => files.write({ ...named, mode: 'replace', bytes: text(wrote), expected }),
    batch: () =>
      files.commitBatch({ ...common, entries: [{ ...named, bytes: text(wrote), expected }] }),
    remove: () => files.remove({ ...named, recursive: false, expected }),
  }[how]()
  const isDone = answer.kind === 'done' && Reflect.get(answer.value, 'kind') !== 'unknown'
  if (isDone) tell({ kind: 'done', wrote: how === 'remove' ? null : wrote, over })
  else if (answer.kind === 'rejected') tell({ kind: 'refused', wrote: null, over: null })
}

async function makeOne(round: number): Promise<void> {
  const wrote = `${who}-${round}`
  const request = { ...(await at(pathOf(), work)), mode: 'create' as const, bytes: text(wrote) }
  const answer = await files.write({ ...request, expected: 'absent' })
  if (answer.kind === 'done') tell({ kind: 'done', wrote, over: null })
}

async function moveOne(): Promise<void> {
  const target = { path: pathOf(), named: (await at(work)).named }
  await files.move({ ...(await at(pathOf())), target, replace: false })
}

for (let round = 0; ; round++) {
  const act = any([changeOne, changeOne, changeOne, moveOne, makeOne])
  await act(round).catch(error => {
    if (Reflect.get(error, 'code') !== 'ENOENT') throw error
  })
}

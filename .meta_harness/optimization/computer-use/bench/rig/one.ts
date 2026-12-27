// What is done with one task in one guest: proving that it is told right from wrong, or having it done by an agent.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defectsIn, factsIn, verdictOf, type Proof, type Task } from '../src/task.ts'
import type { State } from '../src/world.ts'
import { quoted, type Guest } from './guest.ts'
import type { Meter } from './meter.ts'
import { causeOf } from '../src/chain.ts'
import { runOf, type History } from '../src/record.ts'

const IN_GUEST = join(import.meta.dirname, 'in-guest')

type Shown = Readonly<{ name: string; places: readonly string[] }>
/** What somebody at the guest could have seen, and whether anything touched what is theirs. */
export type Seen = Readonly<{
  isBack: boolean
  shown: readonly Shown[]
  went: readonly string[]
  msInFront: Readonly<Record<string, number>>
  windowsMoved: number
  displaysMoved: readonly string[]
  copies: number
}>

/** An application may take the front for itself, and is out of it again before a person could tell. */
const A_MOMENT_MS = 100
/** The stop in the bar of menus is there for the person to see. */
const isStop = ({ name, places }: Shown): boolean =>
  name === 'omne' && places.every(place => place.startsWith('25: '))
export const isDisturbed = ({ isBack, shown, msInFront, windowsMoved, copies }: Seen): boolean =>
  isBack ||
  copies > 0 ||
  windowsMoved > 0 ||
  !shown.every(isStop) ||
  Object.values(msInFront).some(ms => ms > A_MOMENT_MS)

async function watched<T>(
  guest: Guest,
  work: () => Promise<T>,
): Promise<Readonly<{ came: T; seen: Seen }>> {
  await guest.must(
    'mkdir -p ~/bench; rm -f ~/bench/seen; nohup ~/bench/outside > ~/bench/seen 2> ~/bench/seen.err < /dev/null & echo $! > ~/bench/outside.pid; for i in {1..50}; do [ -s ~/bench/seen ] && exit 0; sleep 0.2; done; exit 1',
  )
  const came = await work()
  const told = await guest.must(
    'kill -TERM $(cat ~/bench/outside.pid) 2>/dev/null; for i in {1..50}; do kill -0 $(cat ~/bench/outside.pid) 2>/dev/null || break; sleep 0.2; done; cat ~/bench/seen',
  )
  return { came, seen: JSON.parse(told.slice(told.indexOf('\n') + 1)) as Seen }
}

/** Where the scripts of a task find what they are written with. */
const beside = (script: string): string => `cd ~/bench/look && ${script}`

const facts = async (guest: Guest, task: Task): Promise<State> =>
  factsIn(await guest.must(beside(task.facts)))

async function laid(guest: Guest, task: Task, from: string): Promise<State> {
  for (const name of ['look.py', 'lay.py'])
    await guest.put(join(IN_GUEST, name), `bench/look/${name}`)
  for (const [to, file] of Object.entries(task.files)) await guest.put(join(from, file), to)
  if (task.prepare !== undefined) await guest.must(beside(task.prepare), { seconds: 300 })
  return facts(guest, task)
}

export type Proved = Readonly<{ id: string; defects: readonly string[]; proof: Proof }>

export async function proves(guest: Guest, task: Task, from: string): Promise<Proved> {
  const start = await laid(guest, task, from)
  const { came: again, seen } = await watched(guest, () => facts(guest, task))
  const steps: State[] = []
  for (const step of task.reference) {
    await guest.must(beside(step), { seconds: 300 })
    steps.push(await facts(guest, task))
  }
  const harms: Proof['harms'][number][] = []
  for (const harm of task.harms) {
    const before = harms.at(-1)?.after ?? steps.at(-1)!
    await guest.must(beside(harm), { seconds: 300 })
    harms.push({ before, after: await facts(guest, task) })
  }
  const proof = { start, steps, harms }
  const isStill = JSON.stringify(again) === JSON.stringify(start)
  return {
    id: task.id,
    proof,
    defects: [
      ...defectsIn(task, proof),
      ...(isStill ? [] : ['two looks in a row tell different things']),
      ...(seen.isBack ? ['looking presses or moves something'] : []),
      ...(seen.copies > 0 ? ['looking writes to the clipboard'] : []),
      ...(seen.shown.length + seen.went.length > 0 ? ['looking brings something up'] : []),
    ],
  }
}

/** `own` are the ones of omne; the others are a server of tools started in the guest by `command`. */
export type Hands = 'own' | Readonly<{ name: string; command: readonly string[] }>
export type Agent = Readonly<{ model: string; effort?: string; script?: unknown; hands?: Hands }>

/** The head the base was made from, and what the task came to. */
export async function does(
  guest: Guest,
  task: Task,
  from: string,
  { model, effort, script, hands }: Agent,
  meter: Meter,
  out: string,
) {
  mkdirSync(out, { recursive: true })
  const start = await laid(guest, task, from)
  for (const name of ['to-meter.mjs', 'omne.mjs', 'hands.mjs', 'bridge.mjs'])
    await guest.put(join(IN_GUEST, name), `bench/${name}`)
  const { minutes, ask: words } = task
  const asked = { words, minutes, model, meter: meter.url, token: meter.opens(task.id) }
  const input = JSON.stringify({
    ...asked,
    ...(effort && { effort }),
    ...(script === undefined ? {} : { script }),
    ...(hands === undefined ? {} : { hands }),
  })
  const { seen } = await watched(guest, async () => {
    const seconds = minutes * 60 + 600
    await guest.must('cd ~/bench && node omne.mjs > omne.log 2>&1', { input, seconds })
  })
  meter.closes(task.id)
  const end = await facts(guest, task)
  await guest.takes(
    `cd ~/bench && tar -czf - omne.log seen ${process.env['COMPUTER_BENCH_ALSO'] ?? ''} ${['result.json', 'history.json', 'forwarded.jsonl', 'serve.out', 'serve.err', 'setup.log', 'hands.log'].map(name => quoted(`run/${name}`)).join(' ')} 2>/dev/null; true`,
    join(out, 'left.tgz'),
  )
  const result = JSON.parse(await guest.must('cat ~/bench/run/result.json')) as Readonly<{
    stopped: string | null
    seconds?: number
    fault?: string
  }>
  const verdict = verdictOf(task, start, end)
  const said = await guest.run('cat ~/bench/run/history.json')
  const cause =
    said.status === 0
      ? causeOf(runOf({ id: task.id, verdict, ...result }, JSON.parse(said.out) as History))
      : null
  const record = {
    id: task.id,
    model,
    effort,
    ...result,
    start,
    end,
    verdict,
    cause,
    seen,
  }
  writeFileSync(join(out, 'record.json'), JSON.stringify(record, null, 1))
  return record
}

export const readTask = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))

import { DraftWorld, type SourceMemory, type WorldRules } from './draft-world.ts'

type Choices = Readonly<{ at: number; how: number; more: number }>

const MEMORIES: readonly SourceMemory[] = ['record', 'nothing']

const ACTS = {
  type: (world, { at, how, more }) => world.type(at, how % 3, more),
  write: (world, { at, how, more }) => world.write(at, how % 3, more),
  revert: (world, { at }) => world.writeEarlier(at),
  go: (world, { at, how }) => world.go(at, MEMORIES[how] ?? 'all'),
  press: (world, { how }) => world.press(1 + (how % 3)),
  news: (world, { how }) =>
    world.step(how === 0 ? { kind: 'heard' } : { kind: 'heard', by: 'agent' }),
  choose: (world, { at, how }) => world.choose(at, how % 3 === 0 ? 'now' : 'draft'),
  silence: (world, { how }) => world.silence(how % 2 === 0),
  compose: world => world.step({ kind: 'composing', isComposing: !world.state.isComposing }),
  reopen: world => world.reopen(),
  putBack: (world, { at }) => world.putBack(at),
  discard: world => world.discard(),
} as const satisfies Record<string, (world: DraftWorld, choices: Choices) => void | Promise<void>>

type ActName = keyof typeof ACTS

export type DraftAct = Choices & Readonly<{ name: ActName }>

/** Everything that can happen, with how often it should for the rare states to be reached too. */
export const DRAFT_ACTS: readonly Readonly<{ name: ActName; weight: number }>[] = [
  { name: 'type', weight: 6 },
  { name: 'write', weight: 4 },
  { name: 'revert', weight: 1 },
  { name: 'go', weight: 24 },
  { name: 'press', weight: 6 },
  { name: 'news', weight: 4 },
  { name: 'choose', weight: 3 },
  { name: 'silence', weight: 1 },
  { name: 'compose', weight: 1 },
  { name: 'reopen', weight: 1 },
  { name: 'putBack', weight: 1 },
  { name: 'discard', weight: 1 },
]

/** How often each state was seen. */
export type Tally = Record<string, number>

function count({ state }: DraftWorld, tally: Tally): void {
  const { notes } = state
  const seen = [
    state.kind,
    ...(state.kind === 'saving' || state.kind === 'unsure' ? [state.step.kind] : []),
    ...(notes.said === null ? [] : [notes.said.kind]),
    ...(notes.lost.length === 0 ? [] : ['lost']),
    ...(state.othersSteps.length > 0 ? ['has others'] : []),
    ...(notes.said?.kind === 'saved' && notes.said.withOthers ? ['both'] : []),
    ...(notes.lost.some(({ kind }) => kind === 'back') ? ['back'] : []),
  ]
  for (const name of seen) tally[name] = (tally[name] ?? 0) + 1
}

/** What a draft breaks first when all this happens to it, in words. Nothing, if it keeps what it promises. */
export async function brokenBy(
  acts: readonly DraftAct[],
  rules: WorldRules,
  tally: Tally = {},
): Promise<readonly string[]> {
  const world = new DraftWorld('1\n2\n3\n=\n4\n5\n6\n', rules)
  for (const { name, ...choices } of acts) {
    await ACTS[name](world, choices)
    count(world, tally)
    const found = world.broken()
    if (found.length > 0) return found
  }
  return world.settled()
}

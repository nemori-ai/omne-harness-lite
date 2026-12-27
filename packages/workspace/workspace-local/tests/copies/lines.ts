import type { LandingDeps } from '@omne-harness/workspace'
import type {
  CopyFinished,
  CopyLandings,
  InstanceAt,
  InstanceId,
  LandingSaying,
  LandingStep,
  LineFinished,
} from '@omne-harness/workspace-contract'
import { Stopped } from './disk.ts'
import { ALICE, line, op, type World } from './world.ts'

/** What the lines of one tenant say, and what the one who does the landings makes of it. */
export function linesOf(here: World) {
  let passes = 0
  const newPass = () => `pass-${(passes += 1)}`

  const finish = async (of: string, pass: string): Promise<LineFinished> => {
    const asked = { pass: op(pass), about: `what ${of} did`, run: pass }
    const answer = await here.service.finish(ALICE, line(of), asked)
    if (answer.kind !== 'asked') throw new Error(JSON.stringify(answer))
    return answer
  }

  /** The session of the line runs what is wanted of it for that source; false: nothing is, or it still runs. */
  async function answer({ instance }: Readonly<{ instance: InstanceId }>): Promise<boolean> {
    const read = await here.store.sourceAt(instance)
    if (read.kind !== 'read') throw new Error(read.kind)
    const ask = read.value.standing?.asks.find(({ check }) => check != null && check.end === null)
    if (ask?.check == null) return false
    const { directory, origin } = await here.recordOf(ask.copy)
    const { id, prepare, command } = ask.check
    const ran = await here.session({
      id,
      directory,
      prepare,
      command,
      timeoutMs: ask.terms.checkMs,
    })
    if (ran === null) return false
    const { end, isPrepared = false } = ran
    await here.service.checked(ALICE, origin.line, { copy: ask.copy, id, isPrepared, end })
    return true
  }

  /** Everything that can be done for the source now, by what came of it. */
  async function work(
    { instance }: Readonly<{ instance: InstanceId }>,
    landings: CopyLandings = here.landings(),
  ): Promise<readonly LandingStep[]> {
    const steps: LandingStep[] = []
    for (let at = 0; at < 60; at += 1) {
      const step = await landings.step(instance)
      if (step.kind === 'waiting' && (await answer({ instance }))) continue
      if (step.kind !== 'more') steps.push(step)
      if (step.kind === 'idle' || step.kind === 'hindered' || step.kind === 'waiting') return steps
    }
    throw new Error(`no end: ${JSON.stringify(steps.slice(-3))}`)
  }

  /** The line says it is done and hears what became of it. */
  async function land(
    of: string,
    at: InstanceAt,
    landings?: CopyLandings,
    said: Omit<LandingSaying, 'run'> | null = null,
  ): Promise<CopyFinished> {
    const pass = newPass()
    if (said !== null) await here.service.say(ALICE, line(of), { ...said, run: pass })
    await finish(of, pass)
    await work(at, landings)
    const { copies } = await finish(of, pass)
    return copies.at(-1)!.finished
  }
  return { finish, work, answer, land, newPass }
}

export type Effect = Readonly<{ of: 'file' | 'commit'; when: 'before' | 'midway' | 'after' }>

/** One who does the landings and dies at the nth of its effects: whatever it would do after that never comes to be. */
export function dyingAt(here: World, nth: number, onlyFiles = false) {
  const effects: Effect[] = []
  let isDead = false
  const live = <T>(work: () => T): T => {
    if (isDead) throw new Stopped('dead')
    return work()
  }
  const pass = (effect: Effect) => {
    if (onlyFiles && effect.of !== 'file') return
    effects.push(effect)
    if (effects.length !== nth) return
    isDead = true
    throw new Stopped('dead')
  }
  const { store, contents } = here.deps
  const all = here.disk.contents
  const deps: Partial<LandingDeps> = {
    store: {
      ...store,
      async onCopies(script, command) {
        live(() => pass({ of: 'commit', when: 'before' }))
        const answer = await store.onCopies(script, command)
        pass({ of: 'commit', when: 'after' })
        return answer
      },
    },
    contents: {
      ...contents,
      look: at => live(() => all.look(at)),
      list: (...asked) => live(() => all.list(...asked)),
      overwrittenSince: (...asked) => live(() => all.overwrittenSince(...asked)),
      readOverwritten: (...asked) => live(() => all.readOverwritten(...asked)),
      async write(at, asked) {
        live(() => pass({ of: 'file', when: 'before' }))
        here.disk.hooks.exchanged = async () => pass({ of: 'file', when: 'midway' })
        try {
          const answer = await all.write(at, asked)
          pass({ of: 'file', when: 'after' })
          return answer
        } finally {
          delete here.disk.hooks.exchanged
        }
      },
    },
  }
  return { landings: here.landings(deps), effects, isDead: () => isDead }
}

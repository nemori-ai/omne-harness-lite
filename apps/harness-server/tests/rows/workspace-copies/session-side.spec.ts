import type { SessionId, WorkSent } from '@omne-harness/session-contract'
import {
  instanceId,
  landingId,
  relativePath,
  type CopyFinished,
  type LineFinishing,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { createSessionSide } from '../../../src/rows/workspace-copies/session-side.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = fixtureTenant('a')
const principal = {
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component: 'sessionWorkPrincipals' },
  tenant,
  work: { owner: 'session', work: 'ses_1' },
}
const COPY = instanceId(`wsi_${'c'.repeat(26)}`)!
const SOURCE = instanceId(`wsi_${'a'.repeat(26)}`)!
const FEE = { count: 1, first: [relativePath('src/fee.ts')!] }
const LANDED: CopyFinished = {
  kind: 'ended',
  end: { kind: 'landed', landing: landingId('l1')! },
}
const AWAY: CopyFinished = { kind: 'ended', end: { kind: 'called-away' } }
const sentBack = (rework: object, isInPlace = true): CopyFinished =>
  ({
    kind: 'ended',
    end: { kind: 'sent-back', rework, isInPlace, timesSentBack: 1 },
  }) as never
const of = (finished: CopyFinished, isOver = true): LineFinishing => ({
  kind: 'asked',
  copies: [{ copy: COPY, source: SOURCE, finished }],
  isOver,
})

function world(
  options: Readonly<{
    finishing?: LineFinishing[]
    line?: 'none' | 'unavailable'
    sent?: WorkSent
    isAway?: boolean
    handedIn?: () => Promise<boolean>
  }>,
) {
  const { finishing = [], line } = options
  const seen = {
    passes: [] as string[],
    sent: [] as string[],
    waited: [] as string[],
    away: 0,
    warned: [] as string[],
  }
  const copies = {
    finish: async (_access: unknown, _line: unknown, { pass }: { pass: string }) => {
      seen.passes.push(pass)
      const answer = finishing.shift()
      if (answer === undefined) throw new Error('not asked for')
      return answer
    },
    callAway: async () => void (seen.away += 1),
  } as unknown as WorkspaceCopies<unknown>
  const side = createSessionSide({
    copies: () => (options.isAway === true ? undefined : copies),
    lines: {
      lineOf: async () =>
        (line === undefined ? { kind: 'line', line: 'ses_1' } : { kind: line }) as never,
      async send(request) {
        const { message } = request.input('in_1' as never, 'ses_1' as SessionId)
        seen.sent.push(JSON.stringify(message))
        return options.sent ?? ({ kind: 'arrived', session: 'ses_1', input: 'in_1' } as never)
      },
    },
    replyOf: async () => 'all of it is done',
    handedIn: async (_at, input) => {
      seen.waited.push(input)
      return (await options.handedIn?.()) ?? true
    },
    warn: text => seen.warned.push(text),
  })
  const [member] = side.extension.members
  const input = (passage: string, kind = 'complete') =>
    ({ subject: { proposed: { kind } }, execution: 'exec_1', passage }) as never
  const { signal } = new AbortController()
  return {
    seen,
    end: async (passage = 'p1', kind?: string) => {
      const as = { principal, tenant } as never
      const result = await side.extension.invoke(as, member!, input(passage, kind), signal)
      return result.kind === 'output'
        ? (result.value as { kind: string; message?: unknown })
        : { kind: result.kind }
    },
    step: () => side.beforeStep({ principal, tenant }),
  }
}

it('a line whose work landed ends its round, and nothing is told', async () => {
  const { end, seen } = world({ finishing: [of(LANDED)] })
  expect(await end()).toEqual({ kind: 'observed' })
  expect(seen.sent).toEqual([])
})

it('answers that there is no end yet while a landing goes on, and asks the same again by the same name', async () => {
  const waiting: CopyFinished = { kind: 'waiting', landing: landingId('l1')!, ahead: 1 }
  const { end, seen } = world({ finishing: [of(waiting, false), of(LANDED)] })
  expect(await end()).toEqual({ kind: 'invocationUnresolved' })
  expect(await end()).toEqual({ kind: 'observed' })
  expect(new Set(seen.passes).size).toBe(1)
})

it('ends the round of a line that clashed, with the file and whose it is in its words', async () => {
  const clash = {
    path: 'src/fee.ts',
    kind: 'same-lines',
    lines: null,
    with: [{ kind: 'named', landing: 'l0', name: 'tax' }],
    putAside: null,
    inCopy: 'both',
  }
  const others = [
    { ...clash, path: 'gone.ts', kind: 'gone-and-changed', inCopy: 'theirs' },
    { ...clash, path: 'logo.png', kind: 'whole-file', inCopy: 'own' },
    { ...clash, path: 'lib', kind: 'file-and-directory', inCopy: 'own' },
    { ...clash, path: 'lib/a.ts', kind: 'file-and-directory', inCopy: 'own' },
  ]
  const rework = { kind: 'clashing', clashes: [clash, ...others], count: 5, source: 'c' }
  const { end } = world({ finishing: [of(sentBack(rework, false))] })
  const told = await end()
  expect(told.kind).toBe('inject')
  const text = JSON.stringify(told.message)
  expect(text).toContain('src/fee.ts (changed the same lines; the other side is by \\"tax\\")')
  expect(text).toContain('both sides are in your copy now, between marks, in src/fee.ts;')
  expect(text).toContain('what the other side made of it is in your copy again: gone.ts;')
  expect(text).toContain('your copy has only your side of logo.png;')
  expect(text).toContain(
    'your copy has only your side of lib, lib/a.ts, and nothing of it can come',
  )
})

it('does not say that a copy is kept which is not there', async () => {
  const stop = { kind: 'copy-gone', reason: 'absent' }
  const stopped = { kind: 'ended', end: { kind: 'stopped', stop, landing: null } } as never
  const text = JSON.stringify((await world({ finishing: [of(stopped)] }).end()).message)
  expect(text).toContain('the copy is not there: absent')
  expect(text).not.toContain('is kept')
})

it('has the agent look once more at what came with the source, as an input of the same round', async () => {
  const brought = sentBack({ kind: 'brought-in', files: FEE })
  const { end, seen } = world({ finishing: [of(brought)] })
  expect(await end()).toMatchObject({ kind: 'veto' })
  expect(seen.sent).toHaveLength(1)
  expect(seen.sent[0]).toContain('src/fee.ts')
  const later = world({ finishing: [of(brought)], sent: { kind: 'unavailable' } as never })
  expect(await later.end()).toEqual({ kind: 'invocationUnresolved' })
})

it('goes on only once the round has what it is to look at, or it would ask the model with nothing new', async () => {
  const brought = sentBack({ kind: 'brought-in', files: FEE })
  const arriving = Promise.withResolvers<boolean>()
  const { end, seen } = world({ finishing: [of(brought)], handedIn: () => arriving.promise })
  let answer: unknown = null
  const ended = end().then(given => (answer = given))
  await expect.poll(() => seen.waited).toEqual(['in_1'])
  expect(answer).toBeNull()
  arriving.resolve(true)
  expect(await ended).toMatchObject({ kind: 'veto' })
  const untold = world({ finishing: [of(brought)], handedIn: async () => false })
  expect(await untold.end()).toEqual({ kind: 'invocationUnresolved' })
})

it('asks once more by another name when the attempt was called away while this round still waits for it', async () => {
  const { end, seen } = world({ finishing: [of(AWAY), of(LANDED)] })
  expect(await end()).toEqual({ kind: 'observed' })
  expect(new Set(seen.passes).size).toBe(2)
})

it('answers that there is no end yet, and lets nothing pass, while the copies or the line cannot be told', async () => {
  const unavailable: LineFinishing = { kind: 'unavailable', diagnostic: 'no storage' }
  for (const options of [{ isAway: true }, { line: 'unavailable' }, { finishing: [unavailable] }])
    expect(await world(options as never).end()).toEqual({ kind: 'invocationUnresolved' })
  const broken = world({})
  expect(await broken.end()).toEqual({ kind: 'invocationUnresolved' })
  expect(broken.seen.warned).toHaveLength(1)
})

it('asks nothing at the end of a round that failed, or of a session that is of no line', async () => {
  const failed = world({})
  expect(await failed.end('p1', 'fail')).toEqual({ kind: 'observed' })
  expect(await world({ line: 'none' }).end()).toEqual({ kind: 'observed' })
  expect(failed.seen.passes).toEqual([])
})

it('a step calls away what still waits to land, once for as long as the session asks for nothing new', async () => {
  const { end, step, seen } = world({ finishing: [of(LANDED, false)] })
  await step()
  await step()
  expect(seen.away).toBe(1)
  await end()
  await step()
  expect(seen.away).toBe(2)
  const later = world({ line: 'unavailable' })
  await later.step()
  expect(later.seen.away).toBe(0)
})

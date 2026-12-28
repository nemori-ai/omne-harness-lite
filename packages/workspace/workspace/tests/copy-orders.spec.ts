import { expect, it } from 'vitest'
import fc from 'fast-check'
import {
  actingIn,
  giveTurn,
  type CheckpointId,
  type InstanceId,
  type LandingId,
  type LineOfWork,
  type OperationId,
  type TypeName,
} from '@omne-harness/workspace-contract'
import { createMemoryStore } from '@omne-harness/workspace/testing'

const instance = (name: string) => `wsi_${name.padStart(26, '0')}` as InstanceId
const SOURCE = instance('1')
const COPIES = [instance('a'), instance('b'), instance('c')]
const point = (digit: string) => digit.repeat(40) as CheckpointId
const files = { count: 1, first: [] }

const steps = fc.array(
  fc.record({
    act: fc.constantFrom(
      'ask',
      'ask',
      'next',
      'next',
      'next',
      'record',
      'record',
      'note',
      'note',
      'back',
      'end',
      'stop',
      'away',
      'close',
      'undo',
      'later',
    ),
    copy: fc.nat(2),
  }),
  { minLength: 40, maxLength: 120, size: 'max' },
)

/** What the queue, the copies and the record of the work say of each other, after every commit. */
it('no order of commits leaves a copy, its turn and its work telling different things', async () => {
  await fc.assert(
    fc.asyncProperty(steps, async taken => {
      const store = createMemoryStore()
      const registered = { tenant: 'alice', operation: 'r', digest: 'd', workspace: 'w' }
      await store.register({
        ...registered,
        instance: SOURCE,
        type: 'plain' as TypeName,
        node: 'n',
        occupancy: '/s',
        address: '/s',
        material: null,
      })
      for (const copy of COPIES) {
        const origin = {
          source: SOURCE,
          start: point('0'),
          base: point('0'),
          line: copy as unknown as LineOfWork,
          name: 'x',
        }
        await store.onCopies('begin-copy', {
          ...registered,
          operation: `begin-${copy}`,
          copy,
          origin,
          branch: null,
          directory: `/${copy}`,
          as: 'plain',
          most: 9,
          atMs: 0,
        })
        const place = { node: 'n', occupancy: `/${copy}`, address: `/${copy}`, material: null }
        await store.onCopies('copy-built', { tenant: 'alice', copy, ...place, atMs: 0 })
      }
      let atMs = 0
      let made = 0
      let landings = 0
      for (const { act, copy: which } of taken) {
        atMs += 1
        const copy = COPIES[which]!
        const known = await store.sourceAt(SOURCE)
        if (known.kind !== 'read') throw new Error(known.kind)
        const { standing } = known.value
        const acting = standing === null ? null : actingIn(standing.queue)
        const landing =
          acting?.kind === 'undoing'
            ? standing!.undoings[0]!.landing
            : (standing?.asks.find(ask => acting !== null && ask.copy === acting.copy)?.landing ??
              ('none' as LandingId))
        const of = { source: SOURCE, landing, atMs }
        const asked = { tenant: 'alice', copy, atMs }
        if (act === 'ask')
          await store.onCopies('ask-to-land', {
            ...asked,
            pass: `pass-${(made += 1)}` as OperationId,
            landing: `landing-${made}` as LandingId,
            terms: {
              holdAfter: 2,
              giveUpAfter: 4,
              holdMs: 5,
              checkMs: 5,
              keepMs: 1_000,
              awayMs: 1,
            },
            about: '',
            uncheckedFor: null,
            hasChanges: true,
            marked: made % 4 === 0 ? { count: 1, first: [] } : { count: 0, first: [] },
            at: null,
          })
        else if (act === 'next') await store.onCopies('next-turn', { source: SOURCE, atMs })
        else if (act === 'later') atMs += 5
        else if (act === 'record')
          await store.onCopies('record-work', {
            work: {
              source: SOURCE,
              landing,
              at: 'writing',
              seen: point('1'),
              people: point('1'),
              into: point('2'),
              aside: [],
              lookedAt: [],
              rounds: [],
              hasWritten: false,
              baseIfStopped: null,
              files,
              checked: { kind: 'no-check' },
              recordedAtMs: atMs,
            },
            base: null,
            atMs,
          })
        else if (act === 'note')
          await store.onCopies('note-work', {
            ...of,
            at: 'between',
            baseIfStopped: null,
            aside: [],
            lookedAt: [],
            rounds: [],
            hasWritten: true,
            files,
          })
        else if (act === 'back')
          await store.onCopies('send-back', {
            ...of,
            cause: `cause-${made}`,
            rework: { kind: 'markers-left', files },
            base: null,
            clash: null,
            taking: null,
            brought: null,
          })
        else if (act === 'end' && acting?.kind === 'undoing')
          await store.onCopies('end-undoing', {
            ...of,
            end:
              which === 0
                ? { kind: 'entangled', with: [], places: [], seen: null }
                : { kind: 'moved' },
            files,
          })
        else if (act === 'end' || act === 'stop')
          await store.onCopies('end-landing', {
            ...of,
            stop: act === 'end' ? null : { kind: 'not-permitted' },
            commits: 0,
          })
        else if (act === 'away') {
          const pass = standing?.asks.find(ask => ask.copy === copy)?.pass
          if (pass != null) await store.onCopies('call-away', { ...asked, pass })
        } else if (act === 'close')
          await store.onCopies('close-copy', {
            ...asked,
            last: null,
            why: { kind: 'discarded' },
            keepMs: 1,
            asOfMs: null,
            operation: null,
          })
        else if (act === 'undo') {
          const found = await store.landings(SOURCE, null, 9)
          const target = found.kind === 'read' ? found.value[which] : undefined
          if (target !== undefined)
            await store.onCopies('ask-to-undo', {
              operation: `undo-${(made += 1)}` as OperationId,
              landing: `undoing-${made}` as LandingId,
              root: target.root ?? target.landing,
              toward: made % 2 === 0 ? 'out' : 'in',
              tenant: 'alice',
              by: null,
              keepMs: 1_000,
              awayMs: 1_000,
              atMs,
            })
        }

        const now = await store.sourceAt(SOURCE)
        const all = await store.copiesIn('w')
        const kept = await store.landings(SOURCE, null, 100)
        if (now.kind !== 'read' || all.kind !== 'read' || kept.kind !== 'read') throw new Error()
        const { work, standing: after } = now.value
        const turns = after?.queue.turns ?? []
        const states = Object.fromEntries(all.value.map(each => [each.copy, each.state.kind]))
        // A turn is of a copy that is there, and it is asked for by exactly one.
        expect(turns.map(turn => turn.copy).toSorted()).toEqual(
          (after?.asks ?? []).map(ask => ask.copy).toSorted(),
        )
        for (const { copy: of, at } of turns)
          expect(at === 'with-agent' ? ['open', 'rework', 'unfinished'] : ['landing']).toContain(
            states[of],
          )
        for (const { copy: of, state } of all.value)
          if (state.kind === 'landing') expect(turns.some(turn => turn.copy === of)).toBe(true)
        // Work on record always has somebody who goes on with it, or an agent who has the place for a time.
        const queue = after?.queue
        if (work !== null) {
          const isKept = queue?.place != null || queue?.isUndoing === true
          expect(isKept).toBe(true)
        }
        // Nobody waits without anything being due.
        const due = await store.landingsDue(Number.MAX_SAFE_INTEGER, 5)
        const isWanted = queue !== undefined && actingIn(giveTurn(queue)) !== null
        if (isWanted && due.kind === 'read') expect(due.value.sources).toEqual([SOURCE])
        expect(kept.value.length).toBeGreaterThanOrEqual(landings)
        landings = kept.value.length
        expect(new Set(kept.value.map(each => each.position)).size).toBe(landings)
      }
    }),
    { numRuns: 400 },
  )
})

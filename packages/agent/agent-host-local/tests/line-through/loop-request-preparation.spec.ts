// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { agentModelDeliverySchema } from '@omne-harness/agent'
import type { AgentDependencies } from '@omne-harness/agent'
import type { AgentLoopJournal, LoopRecordEntry, Material } from '@omne-harness/agent-contract'
import { testEvidence } from '@omne-harness/agent/testing'
import {
  agentMaterialsKey,
  agentModelSelectionKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import { appendedTo, loopJournal, resolvedBy } from './loop-world.ts'
import { hostService, openW2World, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Dependencies = AgentDependencies<unknown, ContentBlock>

async function replying() {
  const w = await openW2World({
    model: () => ({ parts: [replyText('reply', 'the reply')], reason: 'stop' }),
  })
  worlds.push(w)
  return w
}

// What the end names: the failure without its stamp, and the record of the evidence it cites.
const endOf = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry => {
    if (entry.kind !== 'finished' || entry.outcome.kind !== 'fail') return []
    const { at: _at, diagnostic: _diagnostic, cause, ...failure } = entry.outcome.failure
    return [{ ...failure, record: cause.record }]
  })

const ended = async (w: W2World) => {
  await w.until(async () => (await w.lastOutcome()) !== null, 30_000)
  return w.lastOutcome()
}

describe('the preparation of a main model request (Agent SPEC 197)', () => {
  it('takes the conditions, then selects, then prepares; the first preparation is assembled and the one after before_model_call is ready', async () => {
    const w = await replying()
    const log: string[] = []
    const conditions = hostService(w, 'conditions')
    const read = conditions.read.bind(conditions)
    conditions.read = input => {
      log.push('conditions')
      return read(input)
    }
    const selection = w.ctx.get(agentModelSelectionKey) as Dependencies['selection'] | undefined
    if (selection === undefined) throw new Error('no model selection is assembled')
    const select = selection.select.bind(selection)
    selection.select = input => {
      log.push('select')
      return select(input)
    }
    const requests = hostService(w, 'requests')
    const prepare = requests.prepare.bind(requests)
    requests.prepare = async input => {
      const answer = await prepare(input)
      const kind = 'ok' in answer ? answer.ok.kind : 'failure'
      log.push(`prepare ${input.previous === null ? 'first' : 'again'}: ${kind}`)
      return answer
    }
    await w.createSession('prepare-order')
    await w.runRound(1, 'say something', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    const prepares = log.flatMap((item, at) => (item.startsWith('prepare') ? [at] : []))
    expect(prepares.map(at => log[at])).toEqual([
      'prepare first: assembled',
      'prepare again: ready',
    ])
    // Each preparation comes after its own reads since the one before: the conditions, then a selection on them.
    for (const [index, at] of prepares.entries()) {
      const since = log.slice((prepares[index - 1] ?? -1) + 1, at)
      expect(since.at(-1), `before ${log[at]}`).toBe('select')
      const selection = since.indexOf('select')
      expect(since.slice(0, selection), `before the selection for ${log[at]}`).toContain(
        'conditions',
      )
    }
  })

  it('fails the execution as cannot-fit with the reason fixed when the first preparation cannot fit, before any model call', async () => {
    const w = await replying()
    const requests = hostService(w, 'requests')
    const prepare = requests.prepare.bind(requests)
    let prepares = 0
    requests.prepare = async input => {
      prepares += 1
      const answer = await prepare(input)
      if (!('ok' in answer)) return answer
      const { id, purpose, position, source, state, schema } = answer.ok
      const unfit = { id, purpose, position, source, state, schema }
      const diagnostic = 'the fixed content alone exceeds the window'
      return { ok: { ...unfit, kind: 'cannot-fit', reason: 'fixed', diagnostic } }
    }
    const landed = appendedTo(w)
    await w.createSession('prepare-unfit')
    await w.accept('in-1', 'say something')
    expect(await ended(w)).toBe('failed')
    expect(endOf(landed)).toEqual([
      { kind: 'cannot-fit', reason: 'fixed', record: expect.stringMatching(/\/cannot-fit$/u) },
    ])
    expect(prepares).toBe(1)
    expect(w.modelCalls).toEqual([])
  })
})

type Facts = Extract<Material<ContentBlock>, { kind: 'facts' }>
const isModelDelivery = (material: Material<ContentBlock>): material is Facts =>
  material.kind === 'facts' &&
  material.schema.owner === agentModelDeliverySchema.owner &&
  material.schema.name === agentModelDeliverySchema.name

describe('the context a main request read (Agent SPEC 200)', () => {
  it('is adopted in the commit that sends the call; a ready request superseded before it was sent is not', async () => {
    const w = await replying()
    const requests = hostService(w, 'requests')
    const prepare = requests.prepare.bind(requests)
    let ready = 0
    requests.prepare = async input => {
      const answer = await prepare(input)
      if (!('ok' in answer) || answer.ok.kind !== 'ready') return answer
      ready += 1
      return { ok: { ...answer.ok, coverage: testEvidence(`coverage/ready-${ready}`) } }
    }
    // The first ready request is not sent: the commit that would send it answers unavailable once and does
    // not land, and the call is prepared again.
    const journal = loopJournal(w) as Pick<AgentLoopJournal<unknown>, 'appendLoop'>
    const append = journal.appendLoop.bind(journal)
    const adopted: Readonly<{ operation: string; coverage: unknown }>[] = []
    let refused = false
    journal.appendLoop = async input => {
      if (!refused && input.adopted != null) {
        refused = true
        const failure = { kind: 'unavailable', owner: 'test-journal', diagnostic: 'away' } as const
        return { failure }
      }
      const answer = await append(input)
      if ('ok' in answer && input.adopted != null)
        adopted.push({ operation: String(input.operation), coverage: input.adopted.coverage })
      return answer
    }
    await w.createSession('adopted-context')
    await w.runRound(1, 'say something', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(refused).toBe(true)
    expect(ready).toBe(2)
    expect(adopted).toEqual([
      { operation: expect.stringMatching(/-issue$/u), coverage: testEvidence('coverage/ready-2') },
    ])
  })
})

// Only the engine's read of a model result sees the damage: the receiver and Session read the material as saved.
const engineReads = () => (new Error().stack ?? '').includes('modelResultOf')

// A round whose model result the engine reads back broken, its `broken` part damaged.
async function brokenRun(broken: 'schema' | 'payload') {
  const w = await replying()
  const materials = w.ctx.get(agentMaterialsKey) as Dependencies['materials'] | undefined
  if (materials === undefined) throw new Error('no materials are assembled')
  const read = materials.read.bind(materials)
  materials.read = async input => {
    const answer = await read(input)
    if (!('ok' in answer) || !isModelDelivery(answer.ok) || !engineReads()) return answer
    const material: Facts =
      broken === 'schema'
        ? { ...answer.ok, schema: { ...answer.ok.schema, revision: 'unknown' } }
        : { ...answer.ok, value: { kind: 'string', value: 'not a Model delivery' } as never }
    return { ok: material }
  }
  const landed = appendedTo(w)
  const resolved = resolvedBy(w)
  await w.createSession(`broken-${broken}`)
  await w.accept('in-1', 'say something')
  return { w, landed, resolved }
}

const faulted = (w: W2World) =>
  w.warnings.some(
    text =>
      text.startsWith('agent run stopped on a failure') ||
      text.startsWith('agent run ended with a failure'),
  )

describe('a model result whose saved material is broken', () => {
  it.each(['schema', 'payload'] as const)(
    'with a broken %s is refused as a fault of the execution: no reply is published',
    async broken => {
      const { w, resolved } = await brokenRun(broken)
      await w.until(() => faulted(w), 20_000)
      expect(resolved.filter(item => item.source === 'model-reply')).toEqual([])
      expect(JSON.stringify(await w.modelView())).not.toContain('the reply')
    },
  )

  it('with a broken schema ends the execution failed as a node failure that says which call could not be read (Agent SPEC 182, 197)', async () => {
    const { w, landed } = await brokenRun('schema')
    expect(await ended(w)).toBe('failed')
    expect(endOf(landed)).toMatchObject([{ kind: 'node-failed' }])
    const said = landed.flatMap(entry =>
      entry.kind === 'finished' && entry.outcome.kind === 'fail'
        ? [entry.outcome.failure.diagnostic]
        : [],
    )
    expect(said).toEqual([expect.stringMatching(/^the model result of call \d+ is not readable$/u)])
  })
})

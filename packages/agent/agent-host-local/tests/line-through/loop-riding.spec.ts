// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { InputSourceName } from '@omne-harness/session-contract'
import { TESTING_SOURCES, operationId, ordinaryInput } from '@omne-harness/session-contract/testing'
import { openOfficial } from './loop-world.ts'
import { replyText, type ModelScript, type W2World } from './w2-world.ts'
import { COMPONENT, intakeAccess, ok } from './world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const work = async (w: W2World) => ok(await w.probe.readWork(intakeAccess))
const pending = async (w: W2World) => (await work(w)).pending.map(input => String(input))
const ended = (w: W2World, runs = 1) => w.until(() => w.endedRuns().length === runs, 30_000)
const replies: ModelScript = a => ({ parts: [replyText(`r-${a.index}`, 'done')], reason: 'stop' })

/** Something a part of the system heard: it wakes nobody. */
async function hears(w: W2World, name: string, text: string, source: InputSourceName) {
  const said = ordinaryInput(name, text)
  const message = { ...said.message, role: 'system_reminder' } as typeof said.message
  ok(
    await w.intake.work.accept({
      ...intakeAccess,
      principal: COMPONENT,
      operation: operationId(`${name}-accept`),
      value: { ...said, message, source },
    }),
  )
}

/** The first call of the model is held while something is heard; the Run then ends as `model` says. */
async function heardDuring(name: string, source: InputSourceName, model: ModelScript) {
  const held = Promise.withResolvers<void>()
  const w = await openOfficial(worlds, {
    model: a => ({ ...model(a), ...(a.index === 0 ? { hold: held.promise } : {}) }),
  })
  await w.createSession(name)
  await w.accept('in-1', 'say something')
  await w.until(() => w.modelCalls.length === 1, 15_000)
  await hears(w, 'heard', 'nice weather today', source)
  await w.until(async () => (await work(w)).handed.map(String).includes('heard'), 15_000)
  held.resolve()
  await ended(w)
  return w
}

describe('an input that rides, with an execution about to end (SE-49)', () => {
  it('costs no step and no model call; the next Run takes it first', async () => {
    const w = await heardDuring('riding-end', TESTING_SOURCES.riding, replies)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(w.modelCalls).toHaveLength(1)
    expect(await pending(w)).toEqual(['heard'])
    expect(JSON.stringify(await w.modelView())).not.toContain('nice weather')

    await w.accept('in-2', 'and now?')
    await ended(w, 2)
    expect(w.modelCalls).toHaveLength(2)
    expect(await pending(w)).toEqual([])
    const view = JSON.stringify(await w.modelView())
    expect(view.indexOf('nice weather')).toBeGreaterThan(0)
    expect(view.indexOf('nice weather')).toBeLessThan(view.indexOf('and now?'))
  })

  it('one that is quiet and does not ride has the model asked once more', async () => {
    const w = await heardDuring('quiet-end', TESTING_SOURCES.quiet, replies)
    expect(w.modelCalls).toHaveLength(2)
    expect(await pending(w)).toEqual([])
  })

  it('does not have a failed model call asked again on its account', async () => {
    const w = await heardDuring('riding-failure', TESTING_SOURCES.riding, a =>
      a.index === 0 ? { parts: [], reason: 'stop' } : replies(a),
    )
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['failed'])
    expect(w.modelCalls).toHaveLength(1)
    expect(await pending(w)).toContain('heard')
  })
})

it('one Run starts with all that waits, also when it waits by the hundred, and the model hears it in order', async () => {
  const w = await openOfficial(worlds, { model: replies })
  await w.createSession('riding-many')
  const lines = Array.from({ length: 140 }, (_, at) => `line-${at}`)
  for (const line of lines) await hears(w, line, `${line}.`, TESTING_SOURCES.riding)
  await w.accept('in-1', 'and now?')
  await ended(w)
  expect(w.modelCalls).toHaveLength(1)
  expect(await pending(w)).toEqual([])
  const view = JSON.stringify(await w.modelView())
  const places = [...lines.map(line => `${line}.`), 'and now?'].map(text => view.indexOf(text))
  expect(places[0]).toBeGreaterThan(0)
  expect(places).toEqual([...places].sort((x, y) => x - y))
}, 60_000)

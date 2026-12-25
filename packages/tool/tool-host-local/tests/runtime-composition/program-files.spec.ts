import { expect, it } from 'vitest'
import type { ProgramTools } from '@omne-harness/tool-contract'
import { jsonOf, programWorld, type Said } from './program-fixture.ts'

type World = Awaited<ReturnType<typeof programWorld>>
const say = (tools: ProgramTools, ordinal: number, said: Said) =>
  tools.call({ ordinal, entry: 'Echo.say', arguments: jsonOf(said) })

it('tells what each call of a program read as that call ends, before the program goes on, and once', async () => {
  const seen: string[][] = []
  const world: World = await programWorld({
    script: async tools => {
      await say(tools, 1, { text: 'a', reads: true })
      seen.push([...world.told])
      const held = say(tools, 2, { text: 'b', reads: true, hold: 'b' })
      await say(tools, 3, { text: 'c', reads: true })
      seen.push([...world.told])
      world.gate('b').resolve()
      await held
      return 'done'
    },
  })
  try {
    const { state } = await world.run('reads')
    expect(state.terminal).toEqual({ kind: 'completed' })
    expect(seen).toEqual([['a'], ['a', 'c']])
    expect(world.told).toEqual(['a', 'c', 'b'])
  } finally {
    await world.close()
  }
})

it.each(['fails', 'is stopped'])(
  'tells what a call read that ends after the program that made it %s',
  async how => {
    const world: World = await programWorld({
      script: async tools => {
        const held = say(tools, 1, { text: 'late', reads: true, hold: 'late' })
        await expect.poll(() => world.said).toEqual(['late'])
        if (how === 'fails') throw new Error('the program gave up')
        await held
        return 'not reached as a completion'
      },
    })
    try {
      const reference = await world.start('ends-first')
      await expect.poll(() => world.said).toEqual(['late'])
      if (how === 'is stopped')
        await world.api.commands.control({
          ...world.query(reference),
          intent: { kind: 'stop' },
        })
      const { terminal } = await world.settled(reference)
      expect(terminal.kind).toBe(how === 'fails' ? 'failed' : 'interrupted')
      world.gate('late').resolve()
      await expect.poll(() => world.told).toEqual(['late'])
    } finally {
      await world.close()
    }
  },
)

it('tells what a call read that was handed on by a tool that forwards', async () => {
  const world = await programWorld({ script: async () => '' })
  try {
    const forwarded = { name: 'Echo', command: 'say', arguments: { text: 'a', reads: true } }
    const request = world.invokeRequest('Relay', 'execute', forwarded, 'relays')
    if (request === null) throw new Error('Relay is not loaded')
    await world.api.invoke({ principal: world.principal, tenant: world.tenant, request })
    await expect.poll(() => world.told).toEqual(['a'])
  } finally {
    await world.close()
  }
})

it('a tool that forwards does not end before what its target read is told', async () => {
  const telling = Promise.withResolvers<void>()
  const world = await programWorld({
    script: async () => '',
    telling: telling.promise,
    bringsBack: true,
  })
  try {
    const forwarded = { name: 'Echo', command: 'say', arguments: { text: 'a', reads: true } }
    const request = world.invokeRequest('Relay', 'execute', forwarded, 'relays')
    if (request === null) throw new Error('Relay is not loaded')
    const made = await world.api.invoke({
      principal: world.principal,
      tenant: world.tenant,
      request,
    })
    if (made.kind !== 'accepted') throw new Error(made.kind)
    const phase = async () => {
      const found = await world.api.queries.lookup(world.query(made.reference))
      return 'ok' in found && found.ok.kind === 'found' ? found.ok.state.phase : null
    }
    await expect.poll(() => world.said).toEqual(['a'])
    await new Promise(resolve => setTimeout(resolve, 300))
    expect([await phase(), world.told]).toEqual(['running', []])
    telling.resolve()
    expect(await world.finished(made.reference)).toBe('{"kind":"completed","failure":null}')
    expect(world.told).toEqual(['a'])
  } finally {
    telling.resolve()
    await world.close()
  }
})

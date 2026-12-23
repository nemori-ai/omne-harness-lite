// The form that makes a plugin's code an engine of the point media.engines.
import type { HeldEngine } from '@omne-harness/media-contract'
import { describe, expect, it } from 'vitest'
import { ENGINES_GIVES, engineGuestForm } from '../../../src/rows/media/guest-engine.ts'

const declaration = {
  name: 'notes-text',
  revision: '1',
  accepts: ['text/plain'],
  maxBytes: 1024,
  egress: { kind: 'in-process' },
  concurrency: 1,
  parameters: {},
}
const opened: unknown[] = []
const context = {
  key: 'notes-text',
  plugin: 'notes',
  bind: (principal: unknown) => {
    opened.push(principal)
    return { ports: {}, close: () => opened.push('closed') }
  },
}
const medium = {
  reference: null as never,
  mediaType: 'text/plain',
  bytes: 1,
  open: async function* () {},
}

describe('the form of media.engines', () => {
  it('holds the engine: the code gets the medium and the ports, never who converts; withdrawn, it lends no more', async () => {
    const seen: unknown[] = []
    const convert = async (input: object, host: object) => {
      seen.push(Object.keys(input).toSorted(), Object.keys(host))
      return { kind: 'converted', text: 'x', derived: [] }
    }
    const held = engineGuestForm({ declaration, convert }, context) as HeldEngine
    const lease = held.lend()
    const access = { tenant: 'a tenant' as never, principal: 'who converts' }
    const signal = new AbortController().signal
    expect(await lease?.engine.convert({ access, media: medium, parameters: {}, signal })).toEqual({
      kind: 'converted',
      text: 'x',
      derived: [],
    })
    expect(seen).toEqual([['media', 'parameters'], ['ports']])
    expect(opened).toEqual(['who converts', 'closed'])
    const aborted = new AbortController()
    aborted.abort()
    expect(
      await lease?.engine.convert({
        access,
        media: medium,
        parameters: {},
        signal: aborted.signal,
      }),
    ).toEqual({ kind: 'failed', reason: 'unavailable' })
    expect(opened).toEqual(['who converts', 'closed'])
    const midRead = new AbortController()
    const abortingMedium = {
      reference: null as never,
      mediaType: 'text/plain',
      bytes: 1,
      open: async function* () {
        yield new Uint8Array([65])
        midRead.abort()
      },
    }
    expect(
      await lease?.engine.convert({
        access,
        media: abortingMedium,
        parameters: {},
        signal: midRead.signal,
      }),
    ).toEqual({ kind: 'failed', reason: 'unavailable' })
    expect(seen).toHaveLength(2)
    expect(opened).toEqual(['who converts', 'closed', 'who converts', 'closed'])
    expect(ENGINES_GIVES).toContain('no host AbortSignal crosses into the guest')
    const closing = held.close()
    expect(held.lend()).toBeNull()
    lease?.release()
    await closing
  })

  it('refuses what is not an engine, and an engine under another name than its key', () => {
    const convert = async () => ({ kind: 'inconvertible' })
    expect(() => engineGuestForm({ declaration }, context)).toThrow(
      'the code gives { declaration, convert }',
    )
    expect(() =>
      engineGuestForm({ declaration: { ...declaration, name: 'other' }, convert }, context),
    ).toThrow('the name of the engine is not its key "notes-text"')
    expect(() =>
      engineGuestForm({ declaration: { ...declaration, accepts: [] }, convert }, context),
    ).toThrow('a converter engine is refused: it accepts no media type')
  })
})

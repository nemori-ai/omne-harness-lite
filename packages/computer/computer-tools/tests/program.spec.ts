import { seen } from '@omne-harness/computer/testing'
import { describe, expect, it } from 'vitest'
import { made, notes, world } from './support.ts'

const BY_PROGRAM = { program: true }
const sheet = () => {
  const app = notes()
  app.windows[0]!.elements = [seen('b', 'text field', 'City', 'Lisbon')]
  return app
}
type Opened = { window: string; outline: readonly { ref: string }[]; image: unknown }

describe('a program', () => {
  it('goes from a window to its elements and on to a step by values alone, and has the picture by reference', async () => {
    const of = world([sheet()])
    const { data } = await of.call('open', { app: 'Notes' }, BY_PROGRAM)
    const { window, outline, image } = data as Opened
    expect(image).toBeNull()
    const at = { app: 'Notes', window }
    const found = await of.call('find', { ...at, query: 'City' }, BY_PROGRAM)
    expect(found.data).toMatchObject({ window, items: [{ ref: outline[0]!.ref }] })
    const steps = [{ do: 'fill', on: outline[0]!.ref, text: 'Porto' }]
    const acted = await of.call('act', { ...at, steps, look: true }, BY_PROGRAM)
    expect(acted).toMatchObject({
      picture: true,
      data: {
        window,
        steps: [{ end: 'done', proof: 'typed', why: null }],
        stopped: null,
        image: { reference: { storage: 'media', key: 'k1', mediaType: 'image/png' } },
      },
    })
    const shot = await of.call('shot', at, BY_PROGRAM)
    expect(shot.data).toMatchObject({ window, image: { reference: { key: 'k2' }, width: 1200 } })
    expect(of.stored).toHaveLength(2)
  })

  it('is told why there is no value, and whether anything was done', async () => {
    const of = world([sheet()])
    const { data } = await of.call('open', { app: 'Notes' }, BY_PROGRAM)
    const at = { app: 'Notes', window: (data as Opened).window }
    const nothing = (kind: string) => ({
      data: { kind: 'none', failure: { kind, effect: 'none' } },
    })
    expect(await of.call('act', { ...at, steps: [] }, BY_PROGRAM)).toMatchObject(nothing('invalid'))
    of.paper.apps[0]!.run = null
    const steps = [{ do: 'press', key: 'cmd+s' }]
    for (const [command, more] of [
      ['act', { steps }],
      ['shot', {}],
    ] as const)
      expect(await of.call(command, { ...at, ...more }, BY_PROGRAM)).toMatchObject(
        nothing('failed'),
      )
  })

  it('is told that nobody knows where no answer came, and to look before anything is done again', async () => {
    const of = world([sheet()])
    const { data } = await of.call('open', { app: 'Notes' }, BY_PROGRAM)
    const at = { app: 'Notes', window: (data as Opened).window }
    of.facility.act = () => Promise.resolve({ kind: 'unknown', requestId: 'r' })
    const steps = [{ do: 'press', key: 'cmd+s' }]
    const acted = await of.call('act', { ...at, steps }, BY_PROGRAM)
    expect(acted.text).toMatch(/^unknown Computer act app="Notes": .*do none of them again before/u)
    expect(acted.data).toMatchObject({
      kind: 'none',
      failure: { kind: 'unknown', effect: 'unknown' },
    })
  })

  it('is told that a file was opened though nothing of it could be shown', async () => {
    const of = world([sheet()])
    of.paper.files['/a/b.txt'] = { path: '/a/b.txt', id: '1', types: [], opener: null }
    of.paper.apps[0]!.onFile = () => []
    const { text, data } = await of.call('open', { app: 'Notes', file: '/a/b.txt' }, BY_PROGRAM)
    expect(text).toMatch(/^stopped reason=no-window .*\nThe file was opened in it all the same/u)
    expect(data).toMatchObject({ kind: 'none', failure: { kind: 'failed', effect: 'occurred' } })
    of.paper.apps[0]!.onFile = () => {
      void of.desktop.stop('mine', 's')
      return []
    }
    const stopped = await of.call('open', { app: 'Notes', file: '/a/b.txt' }, BY_PROGRAM)
    expect(stopped.text).toMatch(/^stopped reason=cut-off .*: it was stopped on the way\nThe file/u)
  })

  it('finds out from its steps which was not done, and that nobody else is given such a value', async () => {
    const of = world([sheet()])
    const { data } = await of.call('open', { app: 'Notes' }, BY_PROGRAM)
    const at = { app: 'Notes', window: (data as Opened).window }
    of.hands.next = () => ({ kind: 'refused', why: 'disabled' })
    const steps = [{ do: 'press', key: 'cmd+s' }]
    expect(await of.call('act', { ...at, steps }, BY_PROGRAM)).toMatchObject({
      data: { steps: [{ end: 'refused', proof: null, why: 'disabled' }], stopped: 'refused' },
    })
    expect((await of.call('act', { ...at, steps })).data).toEqual({ kind: 'none' })
  })

  it('may call every command but help and handoff', async () => {
    const { implements: shape } = made().facts
    if (shape.kind !== 'commands') throw new Error('Expected commands')
    const open = shape.commands.filter(({ program }) => program?.kind === 'open')
    expect(open.map(({ name }) => name)).toEqual(
      shape.commands.map(({ name }) => name).filter(name => name !== 'help' && name !== 'handoff'),
    )
    const of = world([sheet()])
    await of.call('open', { app: 'Notes' }, BY_PROGRAM)
    expect(await of.call('done', {}, BY_PROGRAM)).toMatchObject({ data: { released: 1 } })
  })
})

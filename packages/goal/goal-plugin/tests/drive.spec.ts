import { describe, expect, it } from 'vitest'
import { askedIn, beginsIn, drivesItself, openedIn, type RoundEntry } from '../src/drive.ts'

type Drives = Parameters<typeof drivesItself>[0]
type Defaults = Parameters<typeof drivesItself>[1]
const SOURCE = { owner: 'o', name: 'coding', revision: '1', digest: 'd' }
const AUTHORIZATION = { owner: 'o', record: 'r', revision: '1', digest: 'd' }
const modesOf = (collaboration: string) => ({ collaboration })
const at = (creation: object, changes: readonly object[] = []) =>
  ({
    tenant: 't',
    session: 's',
    work: { definition: { name: 'coding' }, creation: { modes: creation }, changes },
  }) as unknown as Drives
const defaultsTo =
  (collaboration: string): Defaults =>
  async input => {
    asked.push(input)
    return collaboration === 'auto-drive'
  }
const asked: unknown[] = []
const unread: Defaults = async () => undefined
const explicit = (collaboration: string) => ({ kind: 'explicit', value: modesOf(collaboration) })
const changed = (value: string) => ({
  kind: 'collaboration-mode',
  value,
  authorization: AUTHORIZATION,
})

describe('whether a session drives itself', () => {
  it('is the last change of its collaboration mode, whatever it was created with', async () => {
    const changes = [changed('auto-drive'), { kind: 'permission-mode' }, changed('co-work')]
    expect(await drivesItself(at(explicit('auto-drive'), changes), unread)).toEqual({
      kind: 'read',
      value: false,
    })
    const turned = [changed('co-work'), changed('auto-drive')]
    expect(await drivesItself(at(explicit('co-work'), turned), unread)).toEqual({
      kind: 'read',
      value: true,
    })
  })

  it('without a change is what its creation named', async () => {
    for (const [mode, value] of [
      ['auto-drive', true],
      ['co-work', false],
    ] as const)
      expect(await drivesItself(at(explicit(mode)), unread)).toEqual({ kind: 'read', value })
  })

  it('created on the default of its definition is what that default is now; a default that cannot be read is unavailable, never a no', async () => {
    const created = at({ kind: 'tenant-default', source: SOURCE })
    asked.length = 0
    expect(await drivesItself(created, defaultsTo('auto-drive'))).toEqual({
      kind: 'read',
      value: true,
    })
    expect(asked).toEqual([
      { tenant: 't', session: 's', definition: { name: 'coding' }, source: SOURCE },
    ])
    expect(await drivesItself(created, defaultsTo('co-work'))).toEqual({
      kind: 'read',
      value: false,
    })
    expect(await drivesItself(created, unread)).toEqual({ kind: 'unavailable' })
  })
})

describe('the input that opened the round in progress', () => {
  const text = (value: string, toModel = true) => ({
    kind: 'text',
    text: value,
    visibility: { toHuman: true, toModel },
  })
  const message = (id: string, kind: string, ...blocks: readonly object[]): RoundEntry => ({
    id,
    kind,
    payload: { message: { blocks } },
  })
  const began = (id: string, run: string, ...initial: string[]): RoundEntry => ({
    id,
    kind: 'run.started',
    payload: { run, initial },
  })
  const opened = (id: string, after: string, goesOn: string | null): RoundEntry => ({
    id,
    kind: 'session.opened',
    payload: { after, goesOn: goesOn === null ? null : { input: goesOn } },
  })
  const CREATED: RoundEntry = { id: '1', kind: 'session.created', payload: {} }
  const ASKED = message('10', 'message.user', text('写进 CHANGELOG'))
  const baton = (id: string) => message(id, 'message.system_reminder', text('BATON'))
  const goes = (id: string) => message(id, 'message.system_reminder', text('Go on with the work'))

  it('is the nearest message before that round began: reminders sent into the round are not it', () => {
    const entries = [
      message('50', 'message.system_reminder', text('You were about to stop')),
      began('32', 'r2'),
      message('30', 'message.user', text('把改动说明写进 CHANGELOG'), text('共两处')),
      began('12', 'r1'),
      ASKED,
    ]
    expect(openedIn('r2')(entries)).toEqual({
      since: '30',
      text: '把改动说明写进 CHANGELOG\n共两处',
    })
    expect(openedIn('r1')(entries)).toEqual({ since: '10', text: '写进 CHANGELOG' })
  })

  it('may be a reminder a system part sent, and carries only the words the model reads', () => {
    const woke = message(
      '30',
      'message.system_reminder',
      text('只给人看', false),
      text('到点了：出周报'),
    )
    for (const before of [CREATED, began('12', 'r1'), opened('20', 'r1', null)])
      expect(openedIn('r2')([began('32', 'r2', 'in-2'), woke, before])).toEqual({
        since: '30',
        text: '到点了：出周报',
      })
    const picture = [began('32', 'r2'), message('30', 'message.user', { kind: 'image' })]
    expect(openedIn('r2')(picture)).toEqual({ since: '30', text: '' })
  })

  it('of a round that goes on with one that handed off is the input of that one, however often that was', () => {
    const entries = [
      began('34', 'r3', 'go-2'),
      goes('33'),
      baton('32'),
      opened('31', 'r2', 'go-2'),
      began('24', 'r2', 'go-1'),
      goes('23'),
      baton('22'),
      opened('21', 'r1', 'go-1'),
      began('11', 'r1', 'in-1'),
      ASKED,
      CREATED,
    ]
    expect(openedIn('r3')(entries)).toEqual({ since: '10', text: '写进 CHANGELOG' })
    expect(openedIn('r3')(entries.slice(0, 7))).toBe('more')
  })

  it('of a round after a handoff nothing goes on with by itself is its own', () => {
    const entries = [
      began('34', 'r2', 'in-2'),
      message('33', 'message.user', text('算了，改标题')),
      baton('32'),
      opened('31', 'r1', null),
      began('11', 'r1', 'in-1'),
      ASKED,
    ]
    expect(openedIn('r2')(entries)).toEqual({ since: '33', text: '算了，改标题' })
  })

  it('is not known from entries that do not reach back to where the round began, or to the message before it', () => {
    const later = message('50', 'message.user', text('later'))
    expect(openedIn('r1')([])).toBe('more')
    expect(openedIn('r1')([later])).toBe('more')
    expect(openedIn('r1')([later, began('32', 'r1')])).toBe('more')
  })

  it('stands in the first round of a segment only right after the segment opened', () => {
    const [segment, first] = [opened('31', 'r1', 'go-1'), began('34', 'r2', 'go-1')]
    expect(beginsIn([first, segment])).toBe(true)
    expect(beginsIn([began('40', 'r3'), first, segment])).toBe(false)
    expect(beginsIn([segment, began('11', 'r1')])).toBe(false)
    expect(beginsIn([first])).toBe('more')
    expect(beginsIn([])).toBe('more')
  })
})

describe('what the person last said in a session', () => {
  const text = (value: string, more: object = {}) => ({
    kind: 'text',
    text: value,
    visibility: { toHuman: true, toModel: true },
    ...more,
  })
  const said = (id: string, ...blocks: readonly object[]): RoundEntry => ({
    id,
    kind: 'message.user',
    payload: { message: { blocks } },
  })
  const ORIGIN = { origin: { name: 'goal:goal', layer: 'official' } }

  it('is the newest message of theirs, in their own words: what a command put after their line is not theirs', () => {
    const entries = [
      said('50', text('/goal 把首页降下来'), text('The person asks for a goal…', ORIGIN)),
      said('30', text('hello')),
    ]
    expect(askedIn(entries)).toEqual({ at: '50', text: '/goal 把首页降下来' })
    expect(askedIn([said('70', text('第一行'), text('第二行')), ...entries])).toEqual({
      at: '70',
      text: '第一行\n第二行',
    })
  })

  it('passes over a message with no words of theirs, such as a picture alone, and over what is not a message of a person', () => {
    const entries: RoundEntry[] = [
      {
        id: '90',
        kind: 'message.system_reminder',
        payload: { message: { blocks: [text('到点了')] } },
      },
      said('80', { kind: 'image' }),
      said('75', { kind: 'reference', text: 'notes.md' }),
      said('72', { ...text('没给人看的那一段'), visibility: { toHuman: false } }),
      said('70', text('  ')),
      said('60', text('只有命令带来的话', ORIGIN)),
      said('30', text('我说的')),
    ]
    expect(askedIn(entries)).toEqual({ at: '30', text: '我说的' })
  })

  it('is not known from entries that hold no words of theirs', () => {
    expect(askedIn([])).toBe('more')
    expect(askedIn([said('80', { kind: 'image' })])).toBe('more')
  })
})

import { describe, expect, it } from 'vitest'
import { caller, dir, domain, member, SESSION } from './world.ts'

const SHOP = dir('/shop')
const DOCS = dir('/docs')
const reading = (path: string) => ({ ...dir(path), scope: { readonly: true } })

/** A session that works in `/shop` by itself; each call has its own identity. */
function working() {
  const d = domain()
  for (const path of ['/shop', '/docs', '/api']) d.ports.whole.add(path)
  d.ports.resources.set(SESSION, SHOP)
  let calls = 0
  const agent = () => caller(d, { call: `call-${String((calls += 1))}` })
  return { d, agent }
}

describe('attaching to a session without giving a name', () => {
  it('takes one call to work in one more, and one to take it away again', async () => {
    const { d, agent } = working()
    const more = { members: [member('docs', DOCS)], request: 'k1', use: true }
    const { value } = await agent().ok('create', more)
    expect(value).toMatchObject({
      changed: true,
      revision: 1,
      attached: [
        { name: 'shop', main: true, directory: '/shop' },
        { name: 'docs', directory: '/docs' },
      ],
    })
    expect(value.note).toContain('from the next run on')
    const { value: after } = await agent().ok('adjust', { remove: ['docs'] })
    expect(after.attached).toEqual([{ name: 'shop', main: true, directory: '/shop' }])
    expect(d.ports.resources.get(SESSION)).toEqual(SHOP)
  })

  it('adds, marks for reading only and moves by name, whichever way the DRB of the session is named', async () => {
    const { agent } = working()
    const made = await agent().ok('create', {
      members: [member('docs', DOCS)],
      request: 'k1',
      use: true,
    })
    const { value } = await agent().ok('adjust', {
      add: [member('api', reading('/api'))],
      readonly: ['shop'],
      move: [{ member: 'docs', to: 0 }],
    })
    expect(value.attached).toMatchObject([
      { name: 'docs', main: true },
      { name: 'shop', readonly: true },
      { name: 'api', readonly: true },
    ])
    const named = { drb: made.value.drb, revision: 2, remove: ['api'] }
    expect((await agent().ok('adjust', named)).value.attached).toHaveLength(2)
    expect(await agent().failure('adjust', named)).toBe(
      'DRB adjust changed nothing: what is attached changed since you looked. Read it again with DRB show, then decide.',
    )
  })

  it('does what it is asked with what was for reading only, says that it still is and that a person lets it go', async () => {
    const { d, agent } = working()
    const docs = { members: [member('docs', reading('/docs'))], request: 'k1', use: true }
    const { value } = await agent().ok('create', docs)
    const own = { from: value.drb, request: 'k3', use: true }
    expect(await agent().failure('derive', own)).toContain('this session has a DRB already')
    await agent().ok('leave')
    const mark = { mark: `${String(value.drb)}/m1#1`, name: 'docs', directories: ['/docs'] }
    d.ports.marks.set(SESSION, [{ ...mark, attached: false }])
    const bare = { members: [member('docs', DOCS)], request: 'k2', use: true }
    expect((await agent().ok('create', bare)).value).toMatchObject({
      changed: true,
      notAttachedAndStillReadonly: ['docs'],
      notWritable: [
        'docs: attached, and still for reading only (docs); ask the person to let it be written',
      ],
    })
    const swap = { remove: ['docs'], add: [member('docs', reading('/docs'))] }
    expect((await agent().ok('adjust', swap)).value).not.toHaveProperty('notWritable')
  })

  it('makes a copy for this session of a DRB others work with, and says who else a change is for', async () => {
    const { d, agent } = working()
    const drb = await agent().make('Site', [member('shop', SHOP), member('docs', DOCS)])
    for (const session of [SESSION, 'session-2']) d.ports.selected.set(session, drb)
    d.ports.resources.delete(SESSION)
    const both = await agent().ok('adjust', { remove: ['docs'] })
    expect(both.value).toMatchObject({ drb, alsoChangedFor: ['session-2'] })
    const derive = { from: drb, keep: [{ member: 'm1' }], add: [member('api', dir('/api'))] }
    const copy = await agent().ok('derive', { ...derive, request: 'k2', use: true })
    expect(copy.value.drb).not.toBe(drb)
    expect(copy.value.attached).toMatchObject([{ name: 'shop' }, { name: 'api' }])
    expect(d.ports.selected.get('session-2')).toBe(drb)
  })

  it('says what is missing: a title or use, and a revision for another DRB', async () => {
    const { d, agent } = working()
    const members = [member('docs', DOCS)]
    expect(await agent().failure('create', { members, request: 'k' })).toBe(
      'DRB create did not run: one thing to correct. title: it is missing; give one, or use=true to attach these to this session without a title.',
    )
    const sleep = { kind: 'idle', afterMinutes: 5 }
    expect(await agent().failure('create', { members, request: 'k', use: true, sleep })).toContain(
      'sleep: what is made without a title follows this session: leave it out',
    )
    const drb = await agent().make('Other', members)
    expect(await agent().failure('adjust', { drb, title: 'x' })).toBe(
      'DRB adjust did not run: one thing to correct. revision: it is missing; give the revision DRB show gave for this DRB.',
    )
    expect((await agent().ok('show')).value).toMatchObject({
      drb: null,
      attached: [{ name: 'shop', main: true }],
    })
    d.ports.resources.delete(SESSION)
    expect((await agent().ok('show')).value).not.toHaveProperty('attached')
  })

  it('derives one with a title and works with it in the same call', async () => {
    const { d, agent } = working()
    const from = await agent().make('Site', [member('docs', DOCS)])
    const { value } = await agent().ok('derive', {
      from,
      title: 'Next',
      keep: [{ member: 'm1' }],
      request: 'k',
      use: true,
    })
    expect(value).toMatchObject({ title: 'Next', used: true })
    expect(d.ports.selected.get(SESSION)).toBe(value.drb)
  })
})

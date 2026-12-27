import { describe, expect, it } from 'vitest'
import { settingItem, threadSetting, type DeclarationChange } from '../src/index.ts'
import { evidence } from '../src/testing.ts'
import { OPERATIONS, type Node } from './changeover-operations.ts'
import { origin } from './changeover-search.ts'
import { REAL, base, commit, committed, operationOf, type Session } from './changeover-session.ts'

const NAME = { providerId: 'session', definitionId: 'handoffs', itemId: 'unlimited' }
const OTHER = { ...NAME, itemId: 'other' }
const setting = (session: Session, value: boolean | null, tag: string, name = NAME): Session =>
  committed(
    commit(session, {
      kind: 'change',
      input: {
        ...base,
        operation: operationOf(tag),
        declaration: {
          kind: 'declaration',
          item: settingItem(name),
          value: value === null ? null : { kind: 'boolean', value },
          basis: evidence(tag),
        } satisfies DeclarationChange,
      },
    }),
  )
function changeover(session: Session, tag: string): Session {
  let node: Node = { ...origin({ core: REAL }), session }
  for (const name of ['handoff', 'completed', 'start']) {
    const operation = OPERATIONS.find(item => item.name === name)!
    node = { ...node, session: committed(operation.act(node, `${name}-${tag}`)!) }
  }
  return node.session
}

describe('a setting of one work thread', () => {
  it('is the last one set, item by item, and nothing once cleared', () => {
    let session = origin({ core: REAL }).session
    expect(threadSetting(session.snapshot, NAME)).toBeUndefined()
    session = setting(session, true, 'on')
    expect(threadSetting(session.snapshot, NAME)).toBe(true)
    session = setting(session, true, 'other', OTHER)
    session = setting(session, false, 'off')
    expect(threadSetting(session.snapshot, NAME)).toBe(false)
    session = setting(session, null, 'clear')
    expect(threadSetting(session.snapshot, NAME)).toBeUndefined()
    expect(threadSetting(session.snapshot, OTHER)).toBe(true)
  })

  it('goes with the thread from session to session, and only its last word is kept', () => {
    let session = origin({ core: REAL }).session
    for (const [at, value] of [false, true, false, true].entries())
      session = setting(session, value, `set-${String(at)}`)
    const later = changeover(changeover(session, 'one'), 'two')
    expect(threadSetting(later.snapshot, NAME)).toBe(true)
    const kept = later.snapshot.changes?.filter(change => change.kind === 'declaration')
    expect(kept).toHaveLength(1)
  })

  it('is told from an item of the same words cut elsewhere', () => {
    const [one, two] = [
      { providerId: 'a/b', definitionId: 'c', itemId: 'd' },
      { providerId: 'a', definitionId: 'b/c', itemId: 'd' },
    ]
    expect(settingItem(one)).not.toBe(settingItem(two))
  })
})

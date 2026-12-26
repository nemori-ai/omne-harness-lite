import { describe, expect, it } from 'vitest'
import {
  barredFrom,
  decideAdjust,
  definitionProblem,
  definitionSchema,
  drbSchema,
  titleOf,
  type Actor,
  type Drb,
} from '../src/index.ts'
import {
  AT,
  DELETED,
  drb,
  id,
  inner,
  PERSON,
  RELEASED,
  ROLE,
  tenantOf,
  workspace,
} from './world.ts'

const OWN: Actor = { kind: 'agent', principal: 'p1', consumer: 'ses_own' }
const OTHER: Actor = { kind: 'agent', principal: 'p1', consumer: 'ses_other' }
const SYSTEM: Actor = { kind: 'system', component: 'drb' }

const only = (name: string, refs: Parameters<typeof drb>[1] = [], life?: Drb['life']): Drb => {
  const made = drb(name, refs, life)
  return { ...made, definition: { ...made.definition, title: '', onlyFor: 'ses_own' } }
}
const role = (name: string) => ({ name, purpose: '' })
const named = (...names: readonly string[]): Drb => {
  const made = only('a', names.map(workspace))
  const members = made.definition.members.map((each, at) => ({ ...each, role: role(names[at]!) }))
  return { ...made, definition: { ...made.definition, members } }
}

describe('a DRB has a title or is only for one session, never both and never neither', () => {
  it('as its definition is written down', () => {
    const { definition } = drb('a')
    const fits = (more: object) => definitionSchema.safeParse({ ...definition, ...more }).success
    expect(fits({ title: 'Site' })).toBe(true)
    expect(fits({ title: '', onlyFor: 'ses_own' })).toBe(true)
    expect(fits({ title: 'Site', onlyFor: 'ses_own' })).toBe(false)
    expect(fits({ title: '' })).toBe(false)
    expect(fits({ title: '', onlyFor: '' })).toBe(false)
  })

  it('but a deleted one, which keeps neither', () => {
    const { definition } = drb('a')
    const emptied = { ...definition, title: '', members: [] } as Drb['definition']
    const fits = (each: Drb) => drbSchema.safeParse(each).success
    expect(fits({ ...drb('a', [], DELETED), definition: emptied })).toBe(true)
    expect(fits({ ...drb('a', [], RELEASED), definition: emptied })).toBe(false)
    expect(fits({ ...drb('a'), definition: emptied })).toBe(false)
    expect(fits(drb('a', [], DELETED))).toBe(false)
    expect(fits(only('a', [], DELETED))).toBe(false)
    expect(fits(only('a'))).toBe(true)
    expect(fits(only('a', [], RELEASED))).toBe(true)
  })

  it('and a title is asked of the one that is for no session', () => {
    const { definition } = only('a')
    expect(definitionProblem(definition)).toBeNull()
    expect(definitionProblem({ ...definition, onlyFor: undefined })?.code).toBe('empty')
  })
})

describe('giving it a title', () => {
  const tenant = tenantOf(only('a', [workspace('w1')]))
  const adjusted = (change: Parameters<typeof decideAdjust>[3]) => {
    const answer = decideAdjust(tenant, id('a'), 1, change, PERSON, AT)
    if (answer.kind !== 'adjusted') throw new Error(answer.refusal.code)
    return answer.drb.definition
  }

  it('takes it off its session in the same revision, and changes nothing else', () => {
    const { onlyFor: _onlyFor, ...rest } = tenant.get(id('a'))!.definition
    expect(adjusted({ title: 'Site' })).toEqual({ ...rest, title: 'Site', revision: 2 })
  })

  it('is what takes it off: any other change leaves it for its session', () => {
    const add = [{ ref: workspace('w2'), role: ROLE }]
    for (const change of [{}, { purpose: 'x' }, { scope: 'x' }, { add }])
      expect(adjusted(change)).toMatchObject({ title: '', onlyFor: 'ses_own', revision: 2 })
  })

  it('is refused with an empty title, whether it had one or not', () => {
    for (const each of [only('a'), drb('a')])
      expect(decideAdjust(tenantOf(each), id('a'), 1, { title: '' }, PERSON, AT)).toMatchObject({
        kind: 'refused',
        refusal: { code: 'empty' },
      })
  })
})

describe('as a member of another DRB', () => {
  it('is refused until it has a title, in use or released', () => {
    for (const life of [undefined, RELEASED]) {
      const tenant = tenantOf(drb('a'), only('b', [], life))
      const add = [{ ref: inner('b'), role: ROLE }]
      expect(decideAdjust(tenant, id('a'), 1, { add }, PERSON, AT)).toMatchObject({
        kind: 'refused',
        refusal: { code: 'unnamed-member', next: expect.stringContaining('title') as string },
      })
    }
  })
})

describe('who may change it', () => {
  const cases: readonly (readonly [string, Actor, boolean])[] = [
    ['a person of its tenant', PERSON, false],
    ['the agent of the session it is for', OWN, false],
    ['the agent of another session', OTHER, true],
    ['the system', SYSTEM, false],
  ]
  it.each(cases)('%s', (_who, by, barred) => {
    const refusal = barredFrom(only('a'), by)
    expect(refusal?.code).toBe(barred ? 'only-for-another' : undefined)
    if (refusal !== null) expect(refusal.next).toContain('derive')
    expect(barredFrom(drb('a'), by)).toBeNull()
    expect(barredFrom(only('a', [], RELEASED), by)).toBeNull()
    expect(barredFrom(undefined, by)).toBeNull()
  })
})

describe('what it is shown as', () => {
  it('is its title, or the names of the roles of its members in their order', () => {
    expect(titleOf(drb('a', [workspace('w1')]).definition)).toBe('a')
    expect(titleOf(named('site').definition)).toBe('site')
    expect(titleOf(named('site', 'docs', 'shop').definition)).toBe('site、docs、shop')
    expect(titleOf(only('a').definition)).toBe('')
  })

  it('says how many are left when the names are too long, and never none of them', () => {
    const long = ['a'.repeat(50), 'b'.repeat(50), 'c'.repeat(50), 'd']
    expect(titleOf(named(...long).definition)).toBe(`${long[0]!}、${long[1]!}，还有 2 样`)
    const full = titleOf(named(...Array.from({ length: 64 }, () => 'n'.repeat(80))).definition)
    expect(full).toBe(`${'n'.repeat(80)}，还有 63 样`)
  })
})

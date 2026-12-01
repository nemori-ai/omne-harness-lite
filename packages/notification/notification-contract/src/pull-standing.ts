import type { EventTypeDeclaration, SourceDeclaration } from './declarations.ts'
import { PULL_TROUBLES_KEY, SOURCE_DOWN_TYPE } from './pull.ts'
import type { EventTypeName } from './values.ts'

const SOURCE_DOWN: EventTypeDeclaration = Object.freeze({
  name: SOURCE_DOWN_TYPE as EventTypeName,
  label: '信源断了',
  description: '这个来源的拉取连续失败到了上限，它的新事件进不来。再拉到一次，这一条就没了。',
  kind: Object.freeze({ kind: 'standing', binding: PULL_TROUBLES_KEY }),
  subject: Object.freeze({ presence: 'none', hint: '' }),
  subscribable: Object.freeze(['person', 'agent'] as const),
  nameable: Object.freeze([]),
  defaults: Object.freeze({ person: 'strong', agent: 'off' } as const),
  external: false,
})

/** A source as it is read: one that pulls has the host's standing type 信源断了, in place of any of that name it declared. */
export function withPullStanding(declaration: SourceDeclaration): SourceDeclaration {
  if (declaration.pull === undefined) return declaration
  const own = declaration.types.filter(type => type.name !== SOURCE_DOWN_TYPE)
  return { ...declaration, types: [...own, SOURCE_DOWN] }
}

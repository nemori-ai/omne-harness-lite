export type GroupFields = Readonly<{
  tab?: string | null | undefined
  cursor?: string | null | undefined
  what?: string | null | undefined
  scope?: string | null | undefined
  close?: string | null | undefined
  go?: string | null | undefined
}>

/** The folding key a successful Browser command gives its result; undefined when the result is not foldable. */
export function browserEphemeralGroup(command: string, fields: GroupFields): string | undefined {
  switch (command) {
    case 'open':
      return fields.tab == null || fields.go == null ? undefined : `browser:open:${fields.tab}`
    case 'find':
      return fields.tab == null ? undefined : `browser:find:${fields.tab}`
    case 'act':
      return fields.tab == null ? undefined : `browser:act:${fields.tab}`
    case 'tabs':
      return `browser:tabs:${fields.close ?? 'all'}`
    case 'shot':
      return fields.tab == null ? undefined : `browser:shot:${fields.tab}`
    case 'read': {
      if (fields.tab == null || fields.cursor != null) return undefined
      const what = fields.what === 'structure' ? 'structure' : 'text'
      return `browser:read:${fields.tab}:${what}:${fields.scope ?? 'page'}`
    }
    default:
      return undefined
  }
}

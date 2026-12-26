import type { Json, ResourceRef } from './values.ts'

type Scope = Readonly<Record<string, Json>>
const scopeOf = (ref: ResourceRef): Scope =>
  typeof ref.scope === 'object' && ref.scope !== null && !Array.isArray(ref.scope)
    ? (ref.scope as Scope)
    : {}

/** A directory member is marked for reading only by `readonly: true` in its scope, the same way by every kind that gives directories: the mark is part of the definition, so it holds while the member does not answer. */
export const readsOnly = (ref: ResourceRef): boolean => scopeOf(ref)['readonly'] === true

export function markReadonly(ref: ResourceRef, readonly: boolean): ResourceRef {
  if (readsOnly(ref) === readonly) return ref
  const { scope: _scope, ...bare } = ref
  const { readonly: _mark, ...rest } = scopeOf(ref)
  if (readonly) return { ...bare, scope: { ...rest, readonly: true } }
  return Object.keys(rest).length === 0 ? bare : { ...bare, scope: rest }
}

import type { GuestForm } from '@omne-harness/plugin-host-local'
import { checkedDeclaration, type InputSourceDeclaration } from '@omne-harness/session-contract'

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** How the data of a plugin becomes a source of session inputs: named under the plugin, its key, a member's only. */
export const inputSourceGuestForm: GuestForm = (made, { key, plugin }) => {
  const given = made as InputSourceDeclaration
  if (typeof made !== 'object' || made === null || typeof given.accepts !== 'object')
    throw new TypeError('the data is { name, label, accepts, wake }')
  let declaration: InputSourceDeclaration
  try {
    declaration = checkedDeclaration(given)
  } catch (error) {
    throw new TypeError(reasonOf(error))
  }
  const { name } = declaration
  if (!name.startsWith(`${plugin}.`))
    throw new TypeError(
      `the source ${name} is not named under the plugin: it begins with ${plugin}.`,
    )
  if (name !== key) throw new TypeError(`the name of the source is not its key ${key}`)
  if (declaration.accepts.subject !== 'member')
    throw new TypeError('a plugin has no system subject: accepts is { subject: "member" }')
  return declaration
}

export const INPUT_SOURCES_GIVES =
  'the data is { name: <plugin>.<name>, the key; label; accepts: { subject: member }; wake: always, never or as-requested }. The code of the plugin sends as it through the port sessions, as the person who calls.'

export const INPUT_SOURCES_EXAMPLE =
  '{"point":"session.input-sources","key":"notes.saved","data":{"name":"notes.saved","label":"Saved notes","accepts":{"subject":"member"},"wake":"as-requested"}}'

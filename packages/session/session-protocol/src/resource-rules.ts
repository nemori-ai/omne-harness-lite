import { anyText, boolean, count, literal, nullable, object, text } from './rules.ts'

const workspaceTarget = object({
  kind: { rule: literal('workspace') },
  workspace: { rule: text },
  instance: { rule: text },
})
// What a session selects to work in: an instance of a workspace, or a DRB. Never both.
export const resource = {
  kind: 'one-of',
  rules: [workspaceTarget, object({ kind: { rule: literal('drb') }, drb: { rule: text } })],
} as const
/** What a caller saw selected before it asked for a change: a session that stands elsewhere by now answers `conflict`. A change with no resource that is `emptied` keeps nothing attached: it only lets go of marks, and answers `conflict` where something is. */
export const seenSelection = object({
  resource: { rule: nullable(resource) },
  emptied: { rule: boolean },
})
export const refusedResource = literal('not-permitted', 'instance-unavailable', 'not-in-use')
const drbRoot = object({ member: { rule: text }, directory: { rule: text } })
const silentMember = object({ member: { rule: text }, name: { rule: text } })
/** `subdirectory`: only that directory of the instance is attached. `directory`: where it is now, or null with the reason. */
const attachedWorkspace = object({
  workspace: { rule: text },
  instance: { rule: text },
  subdirectory: { rule: nullable(text) },
  name: { rule: text },
  writable: { rule: boolean },
  state: { rule: literal('usable', 'unusable', 'unread') },
  directory: { rule: nullable(text) },
  reason: { rule: nullable(text) },
})

/** What keeps the session from writing, whatever it selects. `attached`: false when its place is not attached any more. A person lets go of it by its `mark`. */
const heldMark = object({
  mark: { rule: text },
  name: { rule: text },
  directories: { rule: { kind: 'array', item: text } },
  attached: { rule: boolean },
})
const unwritable = {
  kind: 'one-of',
  rules: [
    object({ why: { rule: literal('untold') }, name: { rule: text } }),
    object({
      why: { rule: literal('too-many') },
      kept: { rule: count },
      most: { rule: count },
    }),
  ],
} as const
/** `silent`: the members of the DRB, by their roles, that did not answer and have no place in `attached`. `unwritable`: why it can write nowhere: what keeps `name` from being written never told where it is, or it carries more marks than the most it may. */
export const resourceSelection = object({
  resource: { rule: nullable(resource) },
  state: { rule: literal('default', 'attached', 'drb', 'unusable') },
  directory: { rule: nullable(text) },
  roots: { rule: { kind: 'array', item: drbRoot } },
  reason: { rule: nullable(text) },
  revision: { rule: anyText },
  emptied: { rule: boolean, optional: true, since: 24 },
  attached: {
    rule: { kind: 'array', item: attachedWorkspace },
    optional: true,
    since: 24,
  },
  silent: { rule: { kind: 'array', item: silentMember }, optional: true, since: 24 },
  held: { rule: { kind: 'array', item: heldMark }, optional: true, since: 27 },
  unwritable: { rule: unwritable, optional: true, since: 27 },
})

/** The main workspace of a session first. `name`: null when the session did not write one down. */
export const listedWorkspaces = {
  kind: 'array',
  item: object({ workspace: { rule: text }, name: { rule: nullable(text) } }),
} as const

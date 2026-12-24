import { anyText, boolean, literal, nullable, object, text } from './rules.ts'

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
const drbRoot = object({ member: { rule: text }, directory: { rule: text } })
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

export const resourceSelection = object({
  resource: { rule: nullable(resource) },
  state: { rule: literal('default', 'attached', 'drb', 'unusable') },
  directory: { rule: nullable(text) },
  roots: { rule: { kind: 'array', item: drbRoot } },
  reason: { rule: nullable(text) },
  revision: { rule: anyText },
  emptied: { rule: boolean, optional: true, since: 23 },
  attached: {
    rule: { kind: 'array', item: attachedWorkspace },
    optional: true,
    since: 23,
  },
})

/** The main workspace of a session first. */
export const listedWorkspaces = {
  kind: 'array',
  item: object({ workspace: { rule: text }, name: { rule: text } }),
} as const

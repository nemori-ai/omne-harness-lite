import type { ContextBlockKey } from '@omne-harness/runtime-context-contract'
import type { BroughtKind } from '../tenant-assets/brought-block.ts'

export const WORKSPACE_SKILLS_BLOCK = 'session.workspace-skills' as ContextBlockKey

export const BROUGHT_SKILLS: BroughtKind<'skills'> = Object.freeze({
  kind: 'skills',
  says: 'These Skills came with the workspaces attached here: how the people you work for do such work. Before work that one of them is for, read it with Skills.',
  find: 'search with Skills',
  bounds: Object.freeze({ things: 30, letters: 240, bytes: 6_000 }),
  readers: Object.freeze(['Skills', 'Tools']),
})

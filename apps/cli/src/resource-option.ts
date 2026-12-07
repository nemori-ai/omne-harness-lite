import type { Option } from './command-support.ts'

export type WorkspaceTarget = Readonly<{ kind: 'workspace'; workspace: string; instance: string }>
export type Resource = WorkspaceTarget | Readonly<{ kind: 'drb'; drb: string }>

/** --workspace with --instance, or neither (null); one of them alone is a usage error (undefined). */
export function workspaceOption(values: Option): WorkspaceTarget | null | undefined {
  const workspace = values.get('--workspace')
  const instance = values.get('--instance')
  if (workspace === undefined && instance === undefined) return null
  return workspace && instance ? { kind: 'workspace', workspace, instance } : undefined
}

/** Exactly one of a workspace with its instance, a DRB, or --none; anything else is a usage error. */
export function resourceOption(values: Option): Resource | null | undefined {
  const workspace = workspaceOption(values)
  const drb = values.get('--drb')
  const none = values.has('--none')
  const given = [workspace !== null, drb !== undefined, none].filter(Boolean).length
  if (workspace === undefined || drb === '' || given !== 1) return undefined
  if (none) return null
  return drb === undefined ? workspace : { kind: 'drb', drb }
}

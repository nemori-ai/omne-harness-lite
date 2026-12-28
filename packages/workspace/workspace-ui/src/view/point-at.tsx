import { IconButton, MentionIcon } from '@omne-harness/ui-kit'
import { createContext, useContext, useState } from 'react'
import { pointedAt } from '../model/file-identity.ts'
import { nameOf, type TreeRow } from '../model/file-tree.ts'
import type { PointedThing, Pointing } from '../ports.ts'

/** Null while nobody can be pointed at anything. */
export const PointingContext = createContext<Pointing | null>(null)

/** What a row stands for; null for a link, which is not followed, and for a row that is no file. */
export function thingOf(row: TreeRow): PointedThing | null {
  if (row.kind !== 'root' && row.kind !== 'entry') return null
  const { at, name: within } = row.root
  if (row.kind === 'root')
    return row.root.shut === null
      ? pointedAt({ at, path: row.root.path }, { kind: 'workspace', name: within, within })
      : null
  const { entry, path } = row
  return entry.kind === 'link'
    ? null
    : pointedAt({ at, path }, { kind: entry.kind, name: nameOf(path), within })
}

/** Points the agent at what is given; `why`: it could not be, the last time. Null where nobody points. */
export function usePointAt(things: readonly PointedThing[]) {
  const pointing = useContext(PointingContext)
  const [why, say] = useState<string | null>(null)
  const [first] = things
  if (pointing === null || first === undefined) return null
  const many = things.length > 1 ? `把选中的 ${String(things.length)} 样指给 agent` : null
  return {
    things,
    many,
    label: many ?? `把「${first.name}」指给 agent`,
    pointing,
    why,
    point() {
      const done = pointing.point(things)
      say(done === true ? null : done)
    },
  }
}

export function PointAt({
  label,
  why,
  point,
  tabIndex,
}: NonNullable<ReturnType<typeof usePointAt>> & Readonly<{ tabIndex: number }>) {
  return (
    <span className="workspace-file-acts">
      {why === null ? null : <span role="status">{why}</span>}
      <IconButton label={label} size="icon-compact" tabIndex={tabIndex} onClick={point}>
        <MentionIcon aria-hidden="true" />
      </IconButton>
    </span>
  )
}

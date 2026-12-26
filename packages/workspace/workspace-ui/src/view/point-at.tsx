import { IconButton, MentionIcon } from '@omne-harness/ui-kit'
import { createContext, useState } from 'react'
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

export function PointAt({
  thing,
  pointing,
  tabIndex,
}: Readonly<{ thing: PointedThing; pointing: Pointing; tabIndex: number }>) {
  const [why, say] = useState<string | null>(null)
  return (
    <span className="workspace-file-acts">
      {why === null ? null : <span role="status">{why}</span>}
      <IconButton
        label={`把「${thing.name}」指给 agent`}
        size="icon-compact"
        tabIndex={tabIndex}
        onClick={() => {
          const done = pointing.point([thing])
          say(done === true ? null : done)
        }}
      >
        <MentionIcon aria-hidden="true" />
      </IconButton>
    </span>
  )
}

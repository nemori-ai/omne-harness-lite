import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from '@omne-harness/assembly-cordis'
import { STATE_LAYOUT } from './state-stamp.ts'
import type { PluginRow } from './types.ts'

export const LAYOUT_MARKER_FILE = 'layout.json'

export type Phase = 'backed-up' | 'copied' | 'done'
type Marker = Readonly<{ format: number; phase: Phase }>

export function readMarker(storageRoot: string): Marker | null {
  try {
    const parsed = JSON.parse(readFileSync(join(storageRoot, LAYOUT_MARKER_FILE), 'utf8')) as Marker
    return typeof parsed.format === 'number' && typeof parsed.phase === 'string' ? parsed : null
  } catch {
    return null
  }
}

export const writeMarker = (storageRoot: string, phase: Phase): void =>
  writeWhole(
    join(storageRoot, LAYOUT_MARKER_FILE),
    `${JSON.stringify({ format: STATE_LAYOUT, phase } satisfies Marker)}\n`,
  )

/** Whether there is nothing to migrate, answered without loading the code that migrates. */
export function layoutStands(rows: readonly PluginRow[]): boolean {
  const row = rows.find(each => each.id === 'storage' && each.plugin === 'storageRow')
  const root: unknown = Reflect.get(Object(row?.config), 'storageRoot')
  if (typeof root !== 'string') return row === undefined
  return !existsSync(root) || readMarker(root)?.phase === 'done'
}

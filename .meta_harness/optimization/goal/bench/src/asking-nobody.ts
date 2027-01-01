import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REPO = resolve(import.meta.dirname, '..', '..', '..', '..', '..')
const RELEASED = join(REPO, 'apps/harness-server/config/serve.distribution.json')

type Row = Readonly<{
  id: string
  config?: Readonly<{ runtime: Readonly<{ modes: object }> }>
}>

/** Writes the release with sessions that start without asking, and gives its path: nobody is at a round to answer, and the rounds were measured so. */
export function askingNobody(directory: string): string {
  const release = JSON.parse(readFileSync(RELEASED, 'utf8')) as Readonly<{ rows: readonly Row[] }>
  const rows = release.rows.map(row => {
    if (row.id !== 'agent-adoptions' || row.config === undefined) return row
    const { runtime } = row.config
    const modes = { ...runtime.modes, permission: 'bypass-permissions' }
    return { ...row, config: { ...row.config, runtime: { ...runtime, modes } } }
  })
  const file = join(directory, 'serve.distribution.json')
  writeFileSync(file, JSON.stringify({ ...release, rows }))
  return file
}

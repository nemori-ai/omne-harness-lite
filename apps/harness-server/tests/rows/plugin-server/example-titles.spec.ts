// The whole plugins the host gives an author to copy name each member as a person reads it.
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

type Side = Readonly<{ members?: readonly Readonly<{ point: string; title?: string }>[] }>
type Manifest = Readonly<{ name: string; client?: Side; server?: Side }>

const ROWS = new URL('../../../src/rows/', import.meta.url)
const HANDBOOK = new URL(
  '../../../../../packages/plugin/plugin-host-local/skills/extending-the-app/examples/',
  import.meta.url,
)

async function manifests(): Promise<readonly Manifest[]> {
  const rows = readdirSync(fileURLToPath(ROWS), { recursive: true, encoding: 'utf8' }).filter(
    path => /^[^/]+\/exemplar\.ts$/u.test(path),
  )
  const held = await Promise.all(
    rows.map(async path => {
      const module = (await import(new URL(path, ROWS).href)) as Record<string, unknown>
      return Object.values(module).flatMap(each => {
        const files = (each as { item?: { files?: Record<string, string> } }).item?.files
        return files?.['plugin.json'] === undefined ? [] : [files['plugin.json']]
      })
    }),
  )
  const handbook = readdirSync(fileURLToPath(HANDBOOK)).map(name =>
    readFileSync(new URL(`${name}/plugin.json`, HANDBOOK), 'utf8'),
  )
  return [...held.flat(), ...handbook].map(text => JSON.parse(text) as Manifest)
}

it('every member of every example plugin has a title', async () => {
  const all = await manifests()
  expect(all.length).toBeGreaterThan(10)
  const untitled = all.flatMap(({ name, client, server }) =>
    [client, server]
      .flatMap(side => side?.members ?? [])
      .filter(({ title }) => (title ?? '').trim() === '')
      .map(({ point }) => `${name} ${point}`),
  )
  expect(untitled).toEqual([])
})

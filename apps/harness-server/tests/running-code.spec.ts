import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { codeOf as codeFromSource } from '../src/running-code.ts'
import { codeOf } from '../dist/running-code.js'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'running-code-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const BUILT_AT = new Date('2026-12-01T00:00:00Z')
const LATER = new Date('2026-12-02T00:00:00Z')
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

/** A dist beside one package, as a checkout has them, with every file as old as the build. */
function checkout(name: string): Readonly<{ dist: URL; input: string }> {
  const dist = join(root, name, 'dist')
  const input = join(root, name, 'package', 'a.js')
  mkdirSync(dist, { recursive: true })
  mkdirSync(join(root, name, 'package'))
  writeFileSync(input, 'old')
  const record = join(dist, 'bundle.json')
  const own = join(dist, 'own.js')
  writeFileSync(own, 'old')
  writeFileSync(
    record,
    JSON.stringify({ inputs: { 'own.js': sha('old'), '../package/a.js': sha('old') } }),
  )
  for (const file of [input, own, record]) utimesSync(file, BUILT_AT, BUILT_AT)
  return { dist: pathToFileURL(`${dist}/`), input }
}

describe('the code a command runs', () => {
  it('is the bundle of the build, each command its own entry', () => {
    const said: string[] = []
    const { dist } = checkout('built')
    const of = (entry: 'serve' | 'lab' | 'eval') => codeOf(entry, dist, line => said.push(line))
    expect([of('serve'), of('lab'), of('eval')]).toEqual(
      ['serve', 'lab', 'eval'].map(name => new URL(`bundle/${name}.js`, dist).href),
    )
    expect(said).toEqual([])
  })

  it('is the module itself once a package was built again with other code, and says which', () => {
    const said: string[] = []
    const { dist, input } = checkout('stale')
    writeFileSync(input, 'new')
    utimesSync(input, LATER, LATER)
    expect(codeOf('lab', dist, line => said.push(line))).toBe(new URL('lab/cli.js', dist).href)
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('../package/a.js')
  })

  it('reads no file that is older than the build', () => {
    const { dist, input } = checkout('older')
    writeFileSync(input, 'never read')
    utimesSync(input, BUILT_AT, BUILT_AT)
    expect(codeOf('serve', dist)).toBe(new URL('bundle/serve.js', dist).href)
  })

  it('is the module itself once the server was compiled again without its bundle', () => {
    const { dist } = checkout('compiled')
    writeFileSync(new URL('own.js', dist), 'new')
    utimesSync(new URL('own.js', dist), LATER, LATER)
    expect(codeOf('serve', dist, () => undefined)).toBe(new URL('main.js', dist).href)
  })

  it('is the bundle of an installed release, whose files are as new as the copying of them', () => {
    const { dist, input } = checkout('installed')
    rmSync(input)
    writeFileSync(new URL('own.js', dist), 'the copy is not read')
    utimesSync(new URL('own.js', dist), LATER, LATER)
    expect(codeOf('serve', dist)).toBe(new URL('bundle/serve.js', dist).href)
  })

  it('is the module itself where the build made no bundle', () => {
    const { dist } = checkout('absent')
    rmSync(new URL('bundle.json', dist))
    expect(codeOf('serve', dist)).toBe(new URL('main.js', dist).href)
  })

  it('is the source when run from source', () => {
    expect(codeFromSource('serve')).toBe(new URL('../src/main.ts', import.meta.url).href)
  })
})

import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { nameUnder } from '../../../src/rows/tool-runtime/environment.ts'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'naming-missing-')))
afterAll(() => rmSync(base, { recursive: true, force: true }))
const film = join(base, 'film')
mkdirSync(film)
const scope = { read: film, write: film }
const tokenOf = (path: string) => {
  const stat = lstatSync(path, { bigint: true })
  return { token: `${String(stat.dev)}:${String(stat.ino)}` }
}

describe('naming a host object that is not there', () => {
  it('names the nearest ancestor of a missing parent, so the facility answers that it is not there', async () => {
    const named = await nameUnder(scope, { path: join(film, 'score', 'synth.mjs'), role: 'parent' })
    expect(named).toEqual({ ok: tokenOf(film) })
  })

  it('names the nearest ancestor of a missing object', async () => {
    const named = await nameUnder(scope, { path: join(film, 'score', 'cue.wav'), role: 'object' })
    expect(named).toEqual({ ok: tokenOf(film) })
  })

  it('names the parent itself once it is there', async () => {
    mkdirSync(join(film, 'there'))
    const named = await nameUnder(scope, { path: join(film, 'there', 'a.mjs'), role: 'parent' })
    expect(named).toEqual({ ok: tokenOf(join(film, 'there')) })
  })

  it('is unavailable, with the reason, when not even the root can be named', async () => {
    const gone = join(base, 'gone')
    const named = await nameUnder(
      { read: gone, write: gone },
      { path: join(gone, 'a', 'b.mjs'), role: 'parent' },
    )
    expect(named).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'host-object-naming',
        diagnostic: 'the nearest ancestor of the path could not be named (ENOENT)',
      },
    })
  })
})

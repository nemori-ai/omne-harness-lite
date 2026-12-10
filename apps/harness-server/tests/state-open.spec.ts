// Taking the state directory for one serve process: who gets it, and what a refusal says.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { openState } from '../src/state-open.ts'

const top = realpathSync(mkdtempSync(join(tmpdir(), 'state-open-')))
afterAll(() => rmSync(top, { recursive: true, force: true }))
const fresh = (name: string): string => join(top, name)

describe('the state directory of one serve process', () => {
  it('is taken by the first process that asks, refused to the next with the reason, and free again once let go', async () => {
    const root = fresh('taken')
    mkdirSync(root)
    const notes: string[] = []
    const first = await openState(root, [], line => notes.push(line))
    if (first.kind !== 'open') throw new Error(first.reason)
    expect(await openState(root, [], line => notes.push(line))).toEqual({
      kind: 'refused',
      reason: `state-root-in-use: another serve process works on ${root}`,
    })
    first.lock.release()
    const again = await openState(root, [], line => notes.push(line))
    expect(again.kind).toBe('open')
    if (again.kind === 'open') again.lock.release()
    expect(notes).toEqual([])
  })

  it('refuses a root that is not there, and one that is a file, each with its reason', async () => {
    expect(await openState(fresh('missing'), [], () => undefined)).toEqual({
      kind: 'refused',
      reason: 'state-root-unusable: unable to open database file',
    })
    const file = fresh('a-file')
    writeFileSync(file, 'not a directory')
    const refused = await openState(file, [], () => undefined)
    expect(refused.kind === 'refused' && refused.reason.split(':')[0]).toBe(
      'state-stamp-unreadable',
    )
  })
})

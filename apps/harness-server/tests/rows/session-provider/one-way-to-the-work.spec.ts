import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../../../../..')
const HOME =
  /^packages\/session\/|^apps\/harness-server\/src\/rows\/session-(?:provider|input-sources)\//u

/** What only Session itself does: walk a line, send into one session, or stop a Run of it. */
const REACHES = {
  'walks the line by itself': /\.continuedBy\b|\bsendAlongLine\b|\bcarriedFrom\(snapshot/u,
  'sends into a session by itself':
    /\bwork(?:\(\)\??)?\.accept\(|\bmanagement(?:\(\)\??)?\.interrupt\(/u,
  'stops a Run by itself': /\.work\.cancelRun\(/u,
} as const

/** The ones that do it in one session on purpose, each with why. */
const ON_PURPOSE: Readonly<Record<string, string>> = {
  'apps/harness-server/src/rows/drb-session/handoffs.ts':
    'reads of an answer about an input whether its work went on; it walks nothing',
  'apps/harness-server/src/rows/live/index.ts':
    'a call is answered in the session it was made to, whatever that session hands on',
  'apps/harness-server/src/rows/dispatch-session/calls.ts':
    'stops the Run of a session a dispatch made, which never hands its work on',
  'apps/harness-server/src/rows/goal-session/examiner-calls.ts':
    'stops the Run of a session made to examine, which never hands its work on',
}

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    if (entry.isDirectory())
      return entry.name.startsWith('.') ||
        ['node_modules', 'dist', 'tests', 'testing', 'fixtures'].includes(entry.name)
        ? []
        : sources(path)
    return /\.tsx?$/u.test(entry.name) && !/\.(?:spec|d)\.tsx?$/u.test(entry.name) ? [path] : []
  })
}

describe('the work of a session is reached one way, through the lines of Session (HS-87)', () => {
  const found = ['packages', 'apps/harness-server/src']
    .flatMap(directory => sources(join(ROOT, directory)))
    .map(path => [relative(ROOT, path), readFileSync(path, 'utf8')] as const)
    .filter(([path]) => !HOME.test(path))

  it.each(Object.entries(REACHES))('nobody else %s', (_what, reach) => {
    const others = found
      .filter(([path, text]) => reach.test(text) && !(path in ON_PURPOSE))
      .map(([path]) => path)
    expect(others, 'ask `workPortOf` in rows/session-provider/work-port.ts instead').toEqual([])
  })

  it('keeps no exception that is not there any more', () => {
    const reaches = Object.values(REACHES)
    const used = found.filter(([, text]) => reaches.some(reach => reach.test(text)))
    const paths = new Set(used.map(([path]) => path))
    expect(Object.keys(ON_PURPOSE).filter(path => !paths.has(path))).toEqual([])
  })
})

// Several processes publish into one package root and scan it: what one does to the disk does not break another.
import { existsSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PackageStep } from '../src/packages.ts'
import { bundles, id, memory, versionOf } from './package-fixture.ts'
import { ownerSources } from './sources.ts'
import { grants, openWorld, type World } from './world.ts'

const worlds: World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const report = id('bundle', 'report')
const REF = 'bundle/report'
const FIRST = { 'SKILL.md': 'first', 'scripts/run.sh': 'echo 1' }
const VERSION = versionOf(FIRST)
const NOTHING = { discarded: 0, deferred: [], mismatched: [] }

type Packages = World['owner']['packages']
type Hook = (step: PackageStep) => void | Promise<void>

/** A step of one process that waits until the test lets it go on. */
function held(at: PackageStep) {
  const reached = Promise.withResolvers<void>()
  const go = Promise.withResolvers<void>()
  const hook: Hook = async step => {
    if (step !== at) return
    reached.resolve()
    await go.promise
  }
  return { hook, reached: reached.promise, release: () => go.resolve() }
}

class Died extends Error {}
const dies =
  (at: PackageStep): Hook =>
  step => {
    if (step === at) throw new Died(at)
  }

async function world(afterPackageStep?: Hook) {
  const packageRoot = realpathSync(mkdtempSync(join(tmpdir(), 'assets-shared-root-')))
  const { categories } = bundles()
  const opened = await openWorld({
    categories,
    packageRoot,
    ...(afterPackageStep === undefined ? {} : { afterPackageStep }),
  })
  worlds.push(opened)
  return { ...opened, packageRoot }
}

const publish = (packages: Packages, operationId: string) =>
  packages.publish({
    capability: report,
    from: memory(FIRST),
    operationId,
    holding: { holdingRef: REF, sources: ownerSources('tenant'), grants },
  })

const PUBLISHED = { kind: 'published', version: VERSION, changed: true }
const placed = (root: string) => join(root, 'bundles', 'report', VERSION.replace(':', '-'))
const outOfSight = (root: string) =>
  existsSync(join(root, '.trash')) ? readdirSync(join(root, '.trash')) : []

async function readAll(packages: Packages) {
  const reader = packages.reader({ assetRef: REF, version: VERSION })
  const manifest = await reader.manifest()
  if (!('ok' in manifest)) return manifest
  const files: Record<string, string> = {}
  for (const entry of manifest.ok.entries) {
    const opened = await reader.open(entry.path, entry.digest)
    if (!('ok' in opened)) return opened
    files[entry.path] = new TextDecoder().decode(opened.ok)
  }
  return { ok: files }
}

describe('a scan by one process while another publishes into the same root', () => {
  it('leaves the staging of the other alone: the publish goes on and is read', async () => {
    const staged = held('staged')
    const w = await world(staged.hook)
    const scanner = w.peer().packages
    const publishing = publish(w.owner.packages, 'publish-1')
    await staged.reached
    expect(await scanner.recover()).toEqual(NOTHING)
    staged.release()
    expect(await publishing).toEqual(PUBLISHED)
    expect(await readAll(scanner)).toEqual({ ok: FIRST })
  })

  it('keeps a directory the other swapped in and has not recorded yet', async () => {
    const swapped = held('swapped')
    const w = await world(swapped.hook)
    const scanner = w.peer().packages
    const publishing = publish(w.owner.packages, 'publish-1')
    await swapped.reached
    expect(await scanner.recover()).toEqual(NOTHING)
    expect(existsSync(placed(w.packageRoot))).toBe(true)
    swapped.release()
    expect(await publishing).toEqual(PUBLISHED)
    expect(await readAll(scanner)).toEqual({ ok: FIRST })
  })

  it('keeps a directory nobody recorded while a publish that found it there is on its way', async () => {
    const w = await world()
    expect(await publish(w.peer(dies('swapped')).packages, 'publish-died')).toEqual({
      kind: 'unknown',
      operationId: 'publish-died',
    })
    const found = held('placed')
    const second = w.peer(found.hook).packages
    const publishing = publish(second, 'publish-2')
    await found.reached
    expect(await w.owner.packages.recover()).toEqual(NOTHING)
    found.release()
    expect(await publishing).toEqual(PUBLISHED)
    expect(await readAll(w.owner.packages)).toEqual({ ok: FIRST })
  })
})

describe('what a process that died left in the root', () => {
  it('its staging is cleared by the same process when it starts again, and only then is the directory it swapped in removed by a whole scan', async () => {
    const w = await world(dies('swapped'))
    expect(await publish(w.owner.packages, 'publish-died')).toEqual({
      kind: 'unknown',
      operationId: 'publish-died',
    })
    const other = w.peer().packages
    expect(await other.recover()).toEqual(NOTHING)
    expect(existsSync(placed(w.packageRoot))).toBe(true)

    expect(await w.owner.packages.recover('own')).toEqual({ ...NOTHING, discarded: 1 })
    expect(existsSync(placed(w.packageRoot))).toBe(true)
    expect(await other.recover()).toEqual({ ...NOTHING, discarded: 1 })
    expect(existsSync(placed(w.packageRoot))).toBe(false)
  })

  it('a directory a scan took out of sight before it died is put back by the next scan once it is recorded', async () => {
    const swapped = held('swapped')
    const w = await world(swapped.hook)
    const publishing = publish(w.owner.packages, 'publish-1')
    await swapped.reached
    await expect(w.peer(dies('set-aside')).packages.recover()).rejects.toBeInstanceOf(Died)
    expect([existsSync(placed(w.packageRoot)), outOfSight(w.packageRoot).length]).toEqual([
      false,
      1,
    ])
    swapped.release()
    expect(await publishing).toEqual(PUBLISHED)
    expect(await readAll(w.owner.packages)).toEqual({ ok: FIRST })

    expect(await w.peer().packages.recover()).toEqual(NOTHING)
    expect(outOfSight(w.packageRoot)).toEqual([])
    expect(await readAll(w.owner.packages)).toEqual({ ok: FIRST })
  })

  it('keeps what a publish recorded after the scan read the pins: the record is read after them, and the directory that publish swapped in stays', async () => {
    const w = await world()
    const died = w.peer(dies('swapped')).packages
    await publish(died, 'publish-died')
    expect(await died.recover('own')).toEqual({ ...NOTHING, discarded: 1 })
    const done: unknown[] = []
    const scanner = w.peer(async step => {
      if (step === 'pins-read') done.push(await publish(w.owner.packages, 'publish-2'))
    }).packages
    expect(await scanner.recover()).toEqual(NOTHING)
    expect(done).toEqual([PUBLISHED])
    expect(outOfSight(w.packageRoot)).toEqual([])
    expect(await readAll(w.owner.packages)).toEqual({ ok: FIRST })
  })

  it('a directory left out of sight that nobody recorded or pins is removed by the next scan', async () => {
    const w = await world(dies('swapped'))
    await publish(w.owner.packages, 'publish-died')
    expect(await w.owner.packages.recover('own')).toEqual({ ...NOTHING, discarded: 1 })
    await expect(w.peer(dies('set-aside')).packages.recover()).rejects.toBeInstanceOf(Died)
    expect(outOfSight(w.packageRoot)).toHaveLength(1)
    expect(await w.peer().packages.recover()).toEqual({ ...NOTHING, discarded: 1 })
    expect([existsSync(placed(w.packageRoot)), outOfSight(w.packageRoot)]).toEqual([false, []])
  })
})

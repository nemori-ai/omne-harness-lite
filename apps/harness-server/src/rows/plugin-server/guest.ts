import { readFile } from 'node:fs/promises'
import type { LocalPackages } from '@omne-harness/assets-local'
import type {
  GuestHandle,
  GuestModules,
  GuestOutcome,
  GuestValue,
} from '@omne-harness/execution-environment-contract'
import { entryName, guestEntry, hosted, type GuestCalls } from '@omne-harness/plugin-host-local'
import type { PackageFile, Wanted } from '@omne-harness/plugin-protocol'
import { loadHeldFile, type HeldRef } from './load.ts'

const CODE = /\.m?js$/u

type Unit = Readonly<{
  calls: GuestCalls
  exports: Readonly<Record<string, GuestValue>>
  modules: readonly string[]
}>

export type GuestUnits = Readonly<{
  load(
    tenant: string,
    wanted: Wanted,
    held: HeldRef,
    packages: Pick<LocalPackages, 'locate'> | undefined,
    file: PackageFile,
  ): Promise<unknown>
  /** One generation of a version takes the code of that version; the answer gives it back, and says true when it was the last, so the code is unloaded. */
  hold(tenant: string, wanted: Wanted): () => Promise<boolean>
}>

const bytesOf = async (url: string): Promise<Uint8Array> =>
  new Uint8Array(await readFile(new URL(url)))
const now = () =>
  /* wall-clock: operation-timing -- The deadline of a guest call is an instant on the wall clock. */ Date.now()

/** The code of each tenant plugin, one unit per version, in the restricted execution domain; never imported into the process. */
export function guestUnits(
  guests: GuestModules,
  callMs: number,
  settled?: (tenant: string, wanted: Wanted, kind: GuestOutcome['kind'], hostFell: boolean) => void,
): GuestUnits {
  const units = new Map<string, Promise<Unit>>()
  const holds = new Map<string, number>()
  const keyOf = (tenant: string, wanted: Wanted) => `${tenant}\n${wanted.name}\n${wanted.version}`

  async function start(
    tenant: string,
    wanted: Wanted,
    held: HeldRef,
    packages: Pick<LocalPackages, 'locate'> | undefined,
  ): Promise<Unit> {
    const readiness = guests.describe()
    if (readiness.kind !== 'ready')
      throw new Error(
        `the restricted execution domain is not available on this server: ${readiness.reason}`,
      )
    const code = wanted.files.filter(file => CODE.test(file.path))
    const files = new Map<string, Uint8Array>()
    for (const file of code)
      files.set(file.path, (await loadHeldFile(packages, held, file, bytesOf)) as Uint8Array)
    const modules = [
      ...new Set(wanted.members.flatMap(member => ('module' in member ? [member.module] : []))),
    ]
    const entry = guestEntry(modules)
    files.set(entry.path, entry.source)
    const told = await guests.load(tenant, {
      key: `${wanted.name}@${wanted.version}`,
      files,
      entry: entry.path,
    })
    if (told.kind !== 'loaded') throw new Error(told.reason)
    const handle: GuestHandle = told.handle
    const calls: GuestCalls = {
      modules: guests,
      handle,
      callMs,
      now,
      ...(settled !== undefined && {
        settled: (kind, hostFell) => settled(tenant, wanted, kind, hostFell),
      }),
    }
    return { calls, exports: told.exports, modules }
  }

  return {
    async load(tenant, wanted, held, packages, file) {
      const key = keyOf(tenant, wanted)
      let unit = units.get(key)
      if (unit === undefined) {
        unit = start(tenant, wanted, held, packages)
        units.set(key, unit)
        unit.catch(() => units.delete(key))
      }
      const { calls, exports, modules } = await unit
      return hosted(calls, exports[entryName(modules, file.path)] ?? null)
    },
    hold(tenant, wanted) {
      const key = keyOf(tenant, wanted)
      holds.set(key, (holds.get(key) ?? 0) + 1)
      let given = false
      return async () => {
        if (given) return false
        given = true
        const left = (holds.get(key) ?? 1) - 1
        if (left > 0) {
          holds.set(key, left)
          return false
        }
        holds.delete(key)
        const unit = units.get(key)
        units.delete(key)
        const started = await unit?.catch(() => undefined)
        if (started !== undefined) await guests.unload(started.calls.handle)
        return true
      }
    },
  }
}

import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute } from 'node:path'
import type { FileRequest } from '@omne-harness/execution-environment-contract'
import { hostSegmentsBelowRoot } from '../root-segments.ts'
import {
  fail,
  mapped,
  nothingBelow,
  ok,
  openCodes,
  type Failure,
  type Outcome,
} from '../host-paths.ts'
import type { RootAt } from '../scope-fences.ts'
import type { Endpoint } from './protocol.ts'

export type RootIdentity = Readonly<{ path: string; token: string }>

export type MacosRootIdentity = () => Promise<RootIdentity | undefined>

async function identify(path: string, root = false): Promise<RootIdentity> {
  const opening = root ? await realpath(path) : path
  const handle = await open(
    opening,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  )
  try {
    const info = await handle.stat({ bigint: true })
    return { path: await realpath(opening), token: `${info.dev}:${info.ino}` }
  } finally {
    await handle.close()
  }
}

/** A recorded root never silently rebinds to its replacement. */
export function createMacosRootIdentity(root: string, expected?: string): MacosRootIdentity {
  if (expected !== undefined) return async () => ({ path: root, token: expected })
  let pending: Promise<RootIdentity | undefined> | undefined
  return async () => {
    const current = (pending ??= identify(root, true).catch(() => undefined))
    const found = await current
    if (found === undefined && pending === current) pending = undefined
    return found
  }
}

export function requestRefusal(request: FileRequest<unknown>): Failure | undefined {
  if (request.binding.kind !== 'host_machine') return 'unsupported'
  if (!isAbsolute(request.path) || request.path.includes('\0')) return 'invalidInput'
  if (!request.named?.token) return 'notAuthorized'
  return undefined
}

/** With roots, a path is resolved below the root it lies in; below none of them it is outside. */
export function createMacosPaths(rootAt?: RootAt<MacosRootIdentity>) {
  return async (
    path: string,
    parents = false,
    directory = false,
    followParent = false,
  ): Promise<Outcome<Endpoint>> => {
    if (rootAt !== undefined) {
      const rootIdentity = rootAt(path)
      if (rootIdentity === undefined) return fail('notAuthorized')
      const root = await rootIdentity()
      if (root === undefined) return fail('unavailable')
      const segments = await hostSegmentsBelowRoot(root.path, path, 'darwin')
      return segments === undefined
        ? fail('notAuthorized')
        : ok({
            root: root.path,
            expectedRoot: root.token,
            segments,
          })
    }
    if (directory) {
      try {
        const root = await identify(path)
        return ok({ root: root.path, expectedRoot: root.token, segments: [] })
      } catch (error) {
        try {
          if (!(await lstat(path)).isDirectory()) return fail('unsupported')
        } catch {}
        return fail(mapped(openCodes, error) ?? 'unknown')
      }
    }
    const last = basename(path)
    let parent = last === '.' || last === '..' ? path : dirname(path)
    const segments = last === '.' || last === '..' || last === '' ? [] : [last]
    for (;;) {
      try {
        const root = await identify(parent, followParent)
        return ok({
          root: root.path,
          expectedRoot: root.token,
          segments,
        })
      } catch (error) {
        const reason = mapped(openCodes, error) ?? 'unknown'
        const next = dirname(parent)
        if (!parents || !nothingBelow(reason) || next === parent) return fail(reason)
        segments.unshift(basename(parent))
        parent = next
      }
    }
  }
}

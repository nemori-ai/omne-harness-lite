import type { HeldDirectory } from './content-swap/held-directory.ts'
import {
  errorCode,
  fail,
  ok,
  type Ancestor,
  type CloseHandle,
  type DirectoryRole,
  type Failure,
  type Outcome,
} from './host-paths.ts'

/** An open directory to go down from, and the volume every step stays on. */
export type WalkStart = Readonly<{ held: HeldDirectory; dev: bigint }>

async function directoryFailure(
  parent: HeldDirectory,
  name: string,
  error: unknown,
  isTarget: boolean,
): Promise<Failure> {
  const code = errorCode(error)
  if (code === 'ENOTDIR' || code === 'ELOOP') {
    try {
      const entry = await parent.look(name)
      if (isTarget) return 'unsupported'
      return entry.isSymbolicLink() ? 'notAuthorized' : 'notDirectory'
    } catch (inner) {
      return errorCode(inner) === 'ENOENT' ? 'unresolved' : 'unknown'
    }
  }
  if (code === 'ENOENT') return 'unresolved'
  return code === 'EACCES' || code === 'EPERM' ? 'notAuthorized' : 'unknown'
}

async function ancestorFailure(
  parent: HeldDirectory,
  name: string,
  error: unknown,
  isLast: boolean,
): Promise<Failure> {
  const code = errorCode(error)
  if (code === 'EACCES' || code === 'EPERM') return 'notAuthorized'
  if (code !== 'ENOTDIR' && code !== 'ELOOP') return 'unknown'
  const entry = await parent.look(name).catch(() => undefined)
  if (entry === undefined) return 'unresolved'
  return isLast || !entry.isSymbolicLink() ? 'conflict' : 'notAuthorized'
}

/** Leaves `current` for `next`, unless that is on another volume. */
async function crossStep(
  current: HeldDirectory,
  next: HeldDirectory,
  dev: bigint,
  close: CloseHandle,
): Promise<Outcome<HeldDirectory>> {
  let nextDev: bigint
  try {
    nextDev = (await next.stat()).dev
  } catch {
    await close(next)
    await close(current)
    return fail('unknown')
  }
  await close(current)
  if (nextDev === dev) return ok(next)
  await close(next)
  return fail('notAuthorized')
}

/** The directory the names lead to, no link on the way. */
export async function descend(
  { held, dev }: WalkStart,
  names: readonly string[],
  role: DirectoryRole,
  close: CloseHandle,
): Promise<Outcome<HeldDirectory>> {
  let current = held
  for (const [index, name] of names.entries()) {
    const isTarget = role === 'target' && index === names.length - 1
    let next: HeldDirectory
    try {
      next = await current.enter(name)
    } catch (error) {
      const failure = await directoryFailure(current, name, error, isTarget)
      await close(current)
      return fail(failure)
    }
    const stepped = await crossStep(current, next, dev, close)
    if (!stepped.ok) return stepped
    current = stepped.value
  }
  return ok(current)
}

/** The last directory on the way that is there, and the names after it. */
export async function climb(
  { held, dev }: WalkStart,
  names: readonly string[],
  close: CloseHandle,
): Promise<Outcome<Ancestor>> {
  let current = held
  for (const [index, name] of names.entries()) {
    let next: HeldDirectory
    try {
      next = await current.enter(name)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return ok({ ancestor: current, rest: names.slice(index) })
      const failure = await ancestorFailure(current, name, error, index === names.length - 1)
      await close(current)
      return fail(failure)
    }
    const stepped = await crossStep(current, next, dev, close)
    if (!stepped.ok) return stepped
    current = stepped.value
  }
  return ok({ ancestor: current, rest: [] })
}

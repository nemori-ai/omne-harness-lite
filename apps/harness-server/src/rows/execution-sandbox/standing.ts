import type { Context } from '@deepseek-ai/cordis'

/** `called-off`: the server stopped before it was known. */
type NoSandbox = 'not-listed' | 'no-way-here' | 'does-not-hold' | 'called-off'

/** Whether this machine has a sandbox for commands: settled once when the server starts, and never changed while it runs. */
export type SandboxStanding =
  | Readonly<{ kind: 'holds' }>
  | Readonly<{ kind: 'none'; why: NoSandbox; found?: string }>

const NOT_LISTED: SandboxStanding = Object.freeze({ kind: 'none', why: 'not-listed' })
const standings = new WeakMap<Context, Promise<SandboxStanding>>()
const followers = new WeakMap<Context, Set<() => void>>()

export const sandboxStandingOf = (ctx: Context): Promise<SandboxStanding> =>
  standings.get(ctx.root) ?? Promise.resolve(NOT_LISTED)

export function recordSandboxStanding(ctx: Context, standing: Promise<SandboxStanding>): void {
  ctx.effect(() => {
    standings.set(ctx.root, standing)
    for (const follow of followers.get(ctx.root) ?? []) follow()
    return () => {
      if (standings.get(ctx.root) === standing) standings.delete(ctx.root)
    }
  }, 'execution-sandbox.standing')
}

/** Tells it now, and again when the row that checks for a sandbox comes: which of the two starts first is not said. */
export function followSandboxStanding(
  ctx: Context,
  tell: (standing: SandboxStanding) => Promise<void>,
): void {
  let told = Promise.resolve()
  const follow = () => {
    const standing = sandboxStandingOf(ctx)
    told = told.then(async () => tell(await standing)).catch(() => undefined)
  }
  ctx.effect(() => {
    const all = followers.get(ctx.root) ?? new Set()
    followers.set(ctx.root, all.add(follow))
    return () => void all.delete(follow)
  }, 'execution-sandbox.followers')
  follow()
}

import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { TellStopped } from '@omne-harness/computer'
import { readScope } from '@omne-harness/computer-host-local'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  inputSourceName,
  type InputId,
  type InputSourceDeclaration,
  type RoutedInput,
} from '@omne-harness/session-contract'
import {
  systemWordDepsOf,
  systemWords,
  type SystemWordDeps,
} from '../session-input-sources/system-words.ts'

/** The source by which a stop of the person becomes an input of the sessions it stopped. The name is in the log. */
const SOURCE = inputSourceName('computer.person')

export const computerInputSource = (component: string): InputSourceDeclaration => ({
  name: SOURCE,
  label: 'Computer',
  accepts: { subject: 'system', component, screened: false },
  wake: 'as-requested',
})

const STOPPED =
  'The person stopped everything you do in the applications of this machine, from the menu bar. What you were doing there ended between two steps; do not repeat it, and do not work around it another way. Computer is refused until they take the stop off, and only they can; you are not told when they do. Go on with anything else; if the rest needs those applications, say so and stop.'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export function stoppedInput(name: string, input: InputId): Ordinary {
  const id = createHash('sha256').update(`computer-stop/1:message/${input}`).digest('hex')
  const visibility = { toHuman: true, toModel: true }
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [{ kind: 'text', id: `blk_${id.slice(0, 32)}`, visibility, text: STOPPED }],
  } as unknown as Ordinary['message']
  return {
    kind: 'ordinary',
    input,
    message,
    origin: {
      owner: '@omne-harness/harness-server/computer',
      record: `computer-stop/${name}`,
      revision: '1',
      digest: `sha256:${id}`,
    },
    source: SOURCE,
    wake: false,
  }
}

/** Tells each session once for each stop. One that is gone, or at rest, has nothing to be told. */
export function tellStopped(deps: SystemWordDeps): TellStopped {
  const words = systemWords(deps)
  return async (text, lock) => {
    const at = readScope(text)
    const tenant = at && tenantCodec.parse(at.tenant)
    if (at === undefined || tenant?.ok !== true) return true
    const heard = await words.tell(tenant.value, {
      scope: at.scope,
      name: lock,
      source: SOURCE,
      wakes: false,
      input: input => stoppedInput(lock, input),
    })
    return heard !== 'not-told'
  }
}

const sides = new WeakMap<Context, TellStopped>()

export function offerTelling(ctx: Context, system: unknown): void {
  ctx.effect(() => {
    const side = tellStopped(systemWordDepsOf(ctx, system))
    sides.set(ctx.root, side)
    return () => {
      if (sides.get(ctx.root) === side) sides.delete(ctx.root)
    }
  }, 'computer-access.telling')
}

export const tellingOf =
  (ctx: Context): TellStopped =>
  async (scope, lock) =>
    (await sides.get(ctx.root)?.(scope, lock)) ?? false

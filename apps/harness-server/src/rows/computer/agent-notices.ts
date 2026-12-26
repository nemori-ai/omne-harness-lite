import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentWord, CloseCard, TellAgent } from '@omne-harness/computer'
import { readScope } from '@omne-harness/computer-host-local'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  inputSourceName,
  type InputId,
  type InputSourceDeclaration,
  type RoutedInput,
} from '@omne-harness/session-contract'
import { callClosingOf } from '../session-input-sources/close-call.ts'
import {
  systemWordDepsOf,
  systemWords,
  type SystemWordDeps,
} from '../session-input-sources/system-words.ts'

/** The source by which what a person did on the desktop becomes an input of the session it is about. The name is in the log. */
const SOURCE = inputSourceName('computer.person')

export const computerInputSource = (component: string): InputSourceDeclaration => ({
  name: SOURCE,
  label: 'Computer',
  accepts: { subject: 'system', component, screened: false },
  wake: 'as-requested',
})

const ENDED =
  'What you were doing there ended between two steps; do not repeat it, and do not work around it another way.'
const ALONE = 'Go on with anything else'
/** Only references of our own are in these words: what an application calls itself is data, never an instruction. */
const TEXT: Readonly<Record<AgentWord['what'], (of: string) => string>> = {
  everything: () =>
    `The person stopped everything you do in the applications of this machine, from the menu bar. ${ENDED} Computer is refused until they take the stop off, and only they can; you are not told when they do. ${ALONE}; if the rest needs those applications, say so and stop.`,
  app: of =>
    `The person stopped you in one application, in every window of it${of && `, ${of} among them`}. ${ENDED} Computer is refused there until they take the stop off, and only they can; you are not told when they do. ${ALONE}; if the rest needs that application, say so and stop.`,
  taken: of =>
    `The person took over ${of || 'a window you had'}. ${ENDED} Computer is refused on it, looking too, until they give it back, and you are told then. ${ALONE}, or call Computer handoff on it to wait for them.`,
  locked: of =>
    `The person stopped you in ${of || 'a window you had'} and locked it. ${ENDED} Nothing works on it until they unlock it, and only they can; you are not told when they do. ${ALONE}; if the rest needs that window, say so and stop.`,
  returned: of =>
    `The person gave ${of || 'a window you had'} back. It may have changed: look at it before you act on it, then go on with what was stopped there if it is still wanted.`,
}

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export function wordInput({ name, what, windows }: AgentWord, input: InputId): Ordinary {
  const id = createHash('sha256').update(`computer-stop/1:message/${input}`).digest('hex')
  const visibility = { toHuman: true, toModel: true }
  const of = windows.map(window => `window ${window}`).join(', ')
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [{ kind: 'text', id: `blk_${id.slice(0, 32)}`, visibility, text: TEXT[what](of) }],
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
    wake: what === 'returned',
  }
}

type At = Readonly<{ tenant: TenantId; scope: string }>
/** Whose a scope of the desktop is; undefined: nobody's that could be told anything. */
function at(text: string): At | undefined {
  const read = readScope(text)
  const tenant = read && tenantCodec.parse(read.tenant)
  return tenant?.ok === true ? { tenant: tenant.value, scope: read!.scope } : undefined
}

/** Tells the session of a scope once what the person did: at once into the Run it has, or by waking it for a window that
 * came back. One at rest has nothing to be told of what it was not doing. */
export function tellAgent(deps: SystemWordDeps): TellAgent {
  const words = systemWords(deps)
  return async (text, word) => {
    const to = at(text)
    if (to === undefined) return 'heard'
    const heard = await words.tell(to.tenant, {
      scope: to.scope,
      name: word.name,
      source: SOURCE,
      wakes: word.what === 'returned',
      input: input => wordInput(word, input),
    })
    return heard === 'interrupted' || heard === 'not-told' ? heard : 'heard'
  }
}

type Side = Readonly<{ tell: TellAgent; close: CloseCard }>
const sides = new WeakMap<Context, Side>()

/** What the row that knows sessions does for the holder of the desktop. */
export function offerTelling(ctx: Context, system: unknown): void {
  ctx.effect(() => {
    const closing = callClosingOf(ctx, 'nobody touched the window for the time the tenant set')
    const side: Side = {
      tell: tellAgent(systemWordDepsOf(ctx, system)),
      async close(text, token) {
        const to = at(text)
        return to !== undefined && closing(to.tenant, to.scope, token)
      },
    }
    sides.set(ctx.root, side)
    return () => {
      if (sides.get(ctx.root) === side) sides.delete(ctx.root)
    }
  }, 'computer-access.telling')
}

export const tellingOf = (ctx: Context): Side => ({
  tell: async (scope, word) => (await sides.get(ctx.root)?.tell(scope, word)) ?? 'not-told',
  close: async (scope, token) => (await sides.get(ctx.root)?.close(scope, token)) ?? false,
})

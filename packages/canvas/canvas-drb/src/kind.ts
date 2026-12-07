import {
  MAIN_CANVAS,
  tenantIdSchema,
  type CanvasOperations,
  type Pile,
} from '@omne-harness/canvas-contract'
import {
  settledOnWake,
  NO_CONTRIBUTION,
  type Asker,
  type Availability,
  type ChangesAnswer,
  type Resolved,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import { pileOperations } from './operations.ts'

export const CANVAS_PILE_KIND = 'canvas.pile'

/** The notification source of the canvas and its event type for "a pile changed", once the canvas has registered them. */
export type PileChanges = Readonly<{ source: string; event: string }>

/** What the pile kind asks of the canvas: the canvas of the asker's tenant as the asker may read it; and, when there is one, the source of its changes. */
export type CanvasPilePorts = Readonly<{
  look: CanvasOperations['look']
  changes?: PileChanges
}>

type Look =
  | Readonly<{ state: 'found'; pile: Pile; items: ReadonlySet<string> }>
  | Readonly<{ state: 'not-found' }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

const NOT_FOUND = 'no such pile on the canvas, or you may not see it'

const failed = (error: unknown) =>
  `the canvas could not be asked: ${error instanceof Error ? error.message : 'it threw'}`

/** A pile is named by its identity alone: a member with a scope names nothing. */
async function lookAt(ports: CanvasPilePorts, ref: ResourceRef, asker: Asker): Promise<Look> {
  if (ref.scope !== undefined) return { state: 'not-found' }
  try {
    const ctx = { tenant: tenantIdSchema.parse(asker.tenant), subject: asker.principal }
    const read = await ports.look(ctx, { canvas: MAIN_CANVAS })
    switch (read.kind) {
      case 'done': {
        const pile = read.value.piles.find(each => each.id === ref.identity)
        if (pile === undefined) return { state: 'not-found' }
        const items = read.value.items.filter(item => item.pile === pile.id)
        return { state: 'found', pile, items: new Set(items.map(item => item.id)) }
      }
      case 'denied':
        return { state: 'not-found' }
      case 'basis-unavailable':
        return { state: 'basis-unavailable', reason: 'the canvas cannot be read now' }
      case 'invalid':
        return {
          state: 'basis-unavailable',
          reason: `the canvas did not take the request (${read.where})`,
        }
    }
  } catch (error) {
    return { state: 'basis-unavailable', reason: failed(error) }
  }
}

function resolved(look: Look): Resolved {
  if (look.state !== 'found') return look
  const pages = `${String(look.items.size)} 页`
  const { name } = look.pile
  return name === null
    ? { state: 'found', title: `${pages}的一叠`, describe: '在画布上' }
    : { state: 'found', title: name, describe: `画布上的 ${pages}` }
}

function available(look: Look): Availability {
  if (look.state === 'found') return { state: 'ready' }
  return look.state === 'not-found' ? { state: 'unavailable', reason: NOT_FOUND } : look
}

/** The DRB resource kind `canvas.pile`: one pile on the canvas of the asker's tenant. */
export function createCanvasPileKind(ports: CanvasPilePorts): ResourceKind {
  return {
    title: '画布的一叠',
    reference:
      'one pile on the canvas by its id, no scope: {"kind":"canvas.pile","identity":"<pile id>"}',
    resolve: async (ref, asker) => resolved(await lookAt(ports, ref, asker)),
    availability: async (ref, asker) => available(await lookAt(ports, ref, asker)),
    async operations(ref, _role, asker) {
      const look = await lookAt(ports, ref, asker)
      if (look.state === 'basis-unavailable') throw new Error(look.reason)
      return look.state === 'not-found'
        ? { state: 'unsupported', reason: NOT_FOUND }
        : { state: 'supported', value: pileOperations(look.pile.id, look.items) }
    },
    async changes(ref): Promise<ChangesAnswer> {
      if (ports.changes === undefined) return { state: 'query-only', how: 'look reads it again' }
      const { source, event } = ports.changes
      return {
        state: 'observable',
        source,
        filter: { event, pile: ref.identity },
        subscriptions: [{ type: event, scope: { kind: 'subject', equals: ref.identity } }],
        standing: { state: 'watching' },
      }
    },
    contributes: async () => NO_CONTRIBUTION,
    async settle(ref, event, _drb, asker) {
      return event === 'wake'
        ? settledOnWake(available(await lookAt(ports, ref, asker)))
        : { state: 'done' }
    },
  }
}

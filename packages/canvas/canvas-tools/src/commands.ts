import { MAIN_CANVAS, type KindListing } from '@omne-harness/canvas-contract'
import type { Reached } from './port.ts'
import type { ArgumentsOf, CanvasCommandName } from './protocol.ts'
import { changeAnswer, placeAnswer, readAnswer, silent, unsettled, type Answer } from './results.ts'

/** The canvas of the tenant: the tool has one, so the model never names it. */
const canvas = MAIN_CANVAS
const AWAY_PAGE = 20

export type Handler<K extends CanvasCommandName> = (
  reached: Reached,
  params: ArgumentsOf<K>['params'],
) => Promise<Answer>

/** A read that throws has no basis; a write that throws has an unknown result. */
const reading = (call: () => Promise<Answer>) => call().catch(silent)
const writing = (call: () => Promise<Answer>) => call().catch(unsettled)

/** Each kind with the sentence of its owner on how its ref is written. */
const kindOf = (listing: KindListing) =>
  listing.kind === 'declared'
    ? { name: listing.name, label: listing.label, summary: listing.summary, ref: listing.reference }
    : { name: listing.name, conflict: listing.by }

const look: Handler<'look'> = ({ face, context }, params) =>
  reading(async () =>
    readAnswer({ command: 'look', params }, await face.look(context, { canvas }), v => v),
  )

const away: Handler<'away'> = ({ face, context }, params) =>
  reading(async () => {
    const request = { canvas, ...params, limit: params.limit ?? AWAY_PAGE }
    return readAnswer(
      { command: 'away', params },
      await face.lookAway(context, request),
      page => page,
    )
  })

const kinds: Handler<'kinds'> = ({ face, context }, params) =>
  reading(async () =>
    readAnswer({ command: 'kinds', params }, await face.kinds(context), found => ({
      kinds: found.map(kindOf),
    })),
  )

const place: Handler<'place'> = ({ face, context }, params) =>
  writing(async () =>
    placeAnswer({ command: 'place', params }, await face.place(context, { canvas, ...params })),
  )

const arrange: Handler<'arrange'> = ({ face, context }, params) =>
  writing(async () =>
    changeAnswer(
      { command: 'arrange', params },
      await face.arrange(context, { canvas, ...params }),
    ),
  )

const take: Handler<'take'> = ({ face, context }, params) =>
  writing(async () =>
    changeAnswer({ command: 'take', params }, await face.take(context, { canvas, ...params })),
  )

const pile: Handler<'pile'> = ({ face, context }, params) =>
  writing(async () =>
    changeAnswer({ command: 'pile', params }, await face.pile(context, { canvas, ...params })),
  )

const scatter: Handler<'scatter'> = ({ face, context }, params) =>
  writing(async () =>
    changeAnswer(
      { command: 'scatter', params },
      await face.scatter(context, { canvas, ...params }),
    ),
  )

/** Lock and unlock are the one operation of the canvas, in its two directions. */
const lockTo =
  <K extends 'lock' | 'unlock'>(locked: boolean, command: K): Handler<K> =>
  ({ face, context }, params) =>
    writing(async () =>
      changeAnswer(
        { command, params },
        await face.lock(context, { canvas, items: params.items, locked }),
      ),
    )

export type Reaching = Exclude<CanvasCommandName, 'help'>
export const HANDLERS: { readonly [K in Reaching]: Handler<K> } = {
  look,
  away,
  kinds,
  place,
  arrange,
  take,
  pile,
  scatter,
  lock: lockTo(true, 'lock'),
  unlock: lockTo(false, 'unlock'),
}

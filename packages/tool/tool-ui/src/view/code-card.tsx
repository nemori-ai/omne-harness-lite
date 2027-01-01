import { CodeSurface, Disclosure } from '@omne-harness/ui-kit'
import type { ReactNode } from 'react'
import { toolCodeCard } from '../parts.ts'
import type { CallChildrenStore } from '../model/call-children.ts'
import { keptChildrenIn, type KeptChildren } from '../model/kept-children.ts'
import { CallChildren, ChildrenList, type ChildMediaDraw } from './call-children.tsx'

/** One call of a tool as the conversation hands it to a drawing; `call` is null before it has a reference. */
export type ToolCallSubject = Readonly<{
  session: string
  call: string | null
  name: string
  arguments: unknown
  state: string
  result: string | null
  brief?: string | null
  /** The texts the result holds for a drawing to read; null while something may still come of the call. */
  forDrawing?: readonly Readonly<{ block: string; text: string }>[] | null
}>

/** The program text of a call of Code, when it was given as text and its arguments are read. */
export function programOf(given: unknown): string | null {
  if (typeof given !== 'object' || given === null) return null
  const code = (given as Readonly<Record<string, unknown>>)['code']
  return typeof code === 'string' && code !== '' ? code : null
}

/** The calls a result keeps. What the page showed of one while it ran it goes on showing, kept or not. */
function keptOf(
  texts: ToolCallSubject['forDrawing'],
  shown: (ordinal: number) => string | null,
): KeptChildren | null {
  if (texts === null || texts === undefined) return null
  const { items, more } = keptChildrenIn(texts)
  return {
    items: items.map(item => ({ ...item, preview: item.preview ?? shown(item.ordinal) })),
    more,
  }
}

const REFERENCE = /^\["tool-invocation",/u

/** The conversation's own row of the call, then the program as code, then the calls it made: asked of Tool while
 * something may still come of it, and read from its result once it is over, whether or not Tool still keeps them. */
export function CodeCard({
  store,
  tenant,
  subject,
  generic,
  media,
}: {
  readonly store: CallChildrenStore
  readonly tenant: string
  readonly subject: ToolCallSubject
  readonly generic: () => ReactNode
  readonly media?: ChildMediaDraw
}) {
  const program = programOf(subject.arguments)
  const reference = subject.call !== null && REFERENCE.test(subject.call) ? subject.call : null
  const draws = media === undefined ? {} : { media }
  const kept = keptOf(
    subject.forDrawing,
    reference === null ? () => null : at => store.shownOf(tenant, reference, at),
  )
  return (
    <div className="omne-process-stack" {...toolCodeCard.props}>
      {generic()}
      {program === null ? null : (
        <Disclosure label="程序">
          <CodeSurface name="TypeScript" text={program} />
        </Disclosure>
      )}
      {kept !== null ? <ChildrenList {...kept} {...draws} /> : null}
      {kept === null && reference !== null ? (
        <CallChildren
          store={store}
          tenant={tenant}
          reference={reference}
          over={subject.state === 'no-result'}
          {...draws}
        />
      ) : null}
    </div>
  )
}

import type { PointHost } from '@omne-harness/shell-contract'
import { InlineNotice, useSettleCue } from '@omne-harness/ui-kit'
import { createContext, useContext, useEffect, useRef } from 'react'
import { pick, type Shape } from '../model/layout.ts'
import type { ShapeData } from '../model/shapes.ts'
import { usagePresentation } from '../points.ts'
import type { UsageReads } from './reads.ts'

export type PanelValue = Readonly<{ shell: PointHost; reads: UsageReads; tenant: string }>
export const PanelContext = createContext<PanelValue | null>(null)

/** What a card knows of its place in the layout: its presentation, and how to drop it or the presentation chosen. */
export type ItemValue = Readonly<{
  presentation: string | null
  report: (shape: Shape) => void
  remove: () => void
  forget: () => void
}>
export const NO_ITEM: ItemValue = {
  presentation: null,
  report: () => undefined,
  remove: () => undefined,
  forget: () => undefined,
}
export const ItemContext = createContext<ItemValue>(NO_ITEM)

/** A card that cannot be drawn as laid out: a caution, with 去掉 doing what makes the note go. */
export function CardNote({
  children,
  onDrop,
}: {
  readonly children: string
  readonly onDrop: () => void
}): React.JSX.Element {
  return (
    <InlineNotice tone="caution" role="status" action={{ label: '去掉', onClick: onDrop }}>
      {children}
    </InlineNotice>
  )
}

export function usePanel(): PanelValue {
  const panel = useContext(PanelContext)
  if (panel === null) throw new Error('usage-ui: a widget is drawn outside a usage panel')
  return panel
}

/** A widget's data drawn by the presentation the layout chose for it, else by the one it declares. */
export function Present<K extends Shape>({
  shape,
  fallback,
  label,
  data,
}: {
  readonly shape: K
  readonly fallback: string
  readonly label: string
  readonly data: ShapeData[K]
}): React.JSX.Element {
  const { shell } = usePanel()
  const item = useContext(ItemContext)
  const drawn = useRef<HTMLDivElement>(null)
  useEffect(() => item.report(shape), [item, shape])
  useSettleCue(drawn, JSON.stringify(data))
  return (
    <div ref={drawn} className="usage-drawn">
      {usagePresentation.slot(shell, shape, { ...data, label }, entries => {
        const picked = pick(item.presentation, fallback, new Set(entries.map(entry => entry.id)))
        if (picked.kind === 'undrawable')
          return <CardNote onDrop={item.remove}>这张卡片现在画不出来：没有能画它的画法。</CardNote>
        const node = entries.find(entry => entry.id === picked.presentation)?.node
        return (
          <>
            {picked.kind === 'fallback' && (
              <CardNote onDrop={item.forget}>所选的画法不在了，用的是这张卡片的缺省画法。</CardNote>
            )}
            {node}
          </>
        )
      })}
    </div>
  )
}

import { SaveReceipt, useArrival, useSettleCue } from '@omne-harness/ui-kit'
import { useRef, type JSX } from 'react'
import type { Write } from '../model/settings-machine.ts'

/** Beside 设置: 已保存 when a value was written, 没有变化 when it was the same; a clear has none. */
export function WriteReceipt({ write }: { readonly write: Write }): JSX.Element | null {
  if (write.kind !== 'succeeded' || write.sent.request.kind === 'clear') return null
  const at = write.sent.operation
  if (write.change === 'no-change') return <Unchanged at={at} />
  if (write.sent.request.kind === 'set-secret') return null
  return <SaveReceipt at={at} className="assets-setting-receipt" />
}

function Unchanged({ at }: { readonly at: string }): JSX.Element {
  const node = useRef<HTMLSpanElement>(null)
  useArrival(node)
  useSettleCue(node, at)
  return (
    <span ref={node} role="status" className="assets-setting-receipt">
      没有变化
    </span>
  )
}

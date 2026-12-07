import { SaveReceipt } from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import type { Write } from '../model/settings-machine.ts'

/** Beside 设置: the saved mark when a text went through, the same value or a new one; a clear and a secret have none. */
export function WriteReceipt({ write }: { readonly write: Write }): JSX.Element | null {
  if (write.kind !== 'succeeded' || write.sent.request.kind === 'clear') return null
  if (write.sent.request.kind === 'set-secret') return null
  return <SaveReceipt at={write.sent.operation} className="assets-setting-receipt" />
}

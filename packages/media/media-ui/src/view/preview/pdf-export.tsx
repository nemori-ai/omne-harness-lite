import { SaveReceipt } from '@omne-harness/ui-kit'
import { useState, type ReactNode } from 'react'
import type { PrintDocument } from '../../model/preview-document.ts'

type Printed = Parameters<PrintDocument>[0]

export type PdfExport = Readonly<{
  /** Whether the host prints: without it a previewer offers no export. */
  offered: boolean
  saving: boolean
  /** Prints what `document` gives now; nothing while one is being saved or when it gives nothing. */
  run: (document: () => Printed | undefined) => Promise<void>
  /** Why the last export failed, and when the last one was saved. */
  receipt: ReactNode
}>

/** One export to PDF at a time, with its outcome: the same for every previewer that prints. */
export function usePdfExport(print: PrintDocument | undefined): PdfExport {
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const [saved, setSaved] = useState<number>()
  const run = async (document: () => Printed | undefined): Promise<void> => {
    const printed = print === undefined || saving ? undefined : document()
    if (print === undefined || printed === undefined) return
    setSaving(true)
    try {
      const result = await print(printed)
      setStatus(result.kind === 'failed' ? result.reason : '')
      setSaved(result.kind === 'saved' ? Date.now() : undefined)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'PDF 导出失败')
    } finally {
      setSaving(false)
    }
  }
  return {
    offered: print !== undefined,
    saving,
    run,
    receipt: (
      <>
        {status && <p role="status">{status}</p>}
        <SaveReceipt at={saved} />
      </>
    ),
  }
}

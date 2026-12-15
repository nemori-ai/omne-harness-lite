import { readPageEvent } from '@omne-harness/browser-host-local/host-protocol'
import type { PageEvent } from '@omne-harness/execution-environment-contract'

/** The channel on which a tab's own preload reports what it held back. */
export const PAGE_CHANNEL = 'omne-page'

const FROM_RENDERER: ReadonlySet<PageEvent['kind']> = new Set([
  'dialog-closed',
  'chooser-refused',
  'copy-refused',
])

/** A renderer's report, read as untrusted: only what a preload holds back can come from there. */
export function readRendererReport(value: unknown): PageEvent | undefined {
  const happened = readPageEvent(value)
  return happened !== undefined && FROM_RENDERER.has(happened.kind) ? happened : undefined
}

import { readPageEvent, type HostPageEvent } from '@omne-harness/browser-host-local/host-protocol'

/** The channel on which a tab's own preload reports what it held back. */
export const PAGE_CHANNEL = 'omne-page'

/** The channel on which a tab's preload asks, and then hears, whether its page is sealed off the pasteboard. */
export const SEAL_CHANNEL = 'omne-seal'

const FROM_RENDERER: ReadonlySet<HostPageEvent['kind']> = new Set([
  'dialog-closed',
  'chooser-refused',
  'copy-refused',
])

/** A renderer's report, read as untrusted: only what a preload holds back can come from there. */
export function readRendererReport(value: unknown): HostPageEvent | undefined {
  const happened = readPageEvent(value)
  return happened !== undefined && FROM_RENDERER.has(happened.kind) ? happened : undefined
}

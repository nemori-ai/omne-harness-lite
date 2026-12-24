import type {
  PrintPreviewInput,
  PrintPreviewResult,
  WebPreviewCommand,
  WebPreviewState,
} from './preview-bridge.ts'
import type { PlaceBridge } from './place-bridge.ts'
import type { SaveBridge } from './save-bridge.ts'
import type { VisualRecord } from './visual-record.ts'

/** The main process's mirror of the visual record: its canonical JSON, and whether it is not yet on disk. */
export interface VisualMirrorSnapshot {
  readonly record: string | null
  readonly pending: boolean
}

export type VisualPushResult = 'ok' | 'failed' | 'unavailable'

export const VISUAL_IPC = { read: 'omne:visual:read', push: 'omne:visual:push' } as const

/** Whether the main process has stopped bringing the connection back: asked on the first subscription, then told on each change. */
export const CONNECTION_IPC = {
  read: 'omne:connection:read',
  changed: 'omne:connection:changed',
} as const

export interface ConnectionGivenUp {
  current(this: void): boolean
  subscribe(this: void, listener: () => void): () => void
}

/** What the preload script puts on the main window's page, and nothing else. */
export interface OmneDesktopBridge {
  webPreview?(this: void, command: WebPreviewCommand): Promise<WebPreviewState>
  printPreview?(this: void, input: PrintPreviewInput): Promise<PrintPreviewResult>
  readonly save?: SaveBridge
  /** There only when the server runs on this machine: a path here is a path there. */
  readonly place?: PlaceBridge
  readonly connection?: ConnectionGivenUp
  readonly visual: {
    readonly seed: VisualMirrorSnapshot | null
    read(this: void): VisualMirrorSnapshot
    push(this: void, raw: string): Promise<VisualPushResult>
  }
}

/** What theme-boot.js leaves for the page: the record it painted the first frame with. */
export interface VisualBootstrap {
  readonly storageKey: string
  readonly record?: VisualRecord | undefined
}

declare global {
  interface Window {
    omneDesktop?: OmneDesktopBridge
    omneVisualBootstrap?: VisualBootstrap
  }
}

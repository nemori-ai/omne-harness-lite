import type { TenantId } from '@omne-harness/legal-identity'
import type { RelativePath } from './files.ts'
import type { InstanceId } from './values.ts'

export type FileMove = Readonly<{ from: RelativePath; to: RelativePath }>

/** What was changed and by whom. `tenant` is for whom it was done: only that tenant is told the name. */
export type FileChange = Readonly<{
  files: readonly RelativePath[]
  moved: readonly FileMove[]
  by: Readonly<{ tenant: TenantId; name: string }> | null
}>

/** That files may have changed, and what is known of it. Hearing nothing does not mean that nothing changed. */
export type FileNews = Readonly<{ instance: InstanceId; change: FileChange | null }>

export type FileNewsListener = Readonly<{
  changed(change: FileChange | null): void
  /** There is nothing more to hear here: what tells of the files is gone. */
  closed(): void
}>

export interface WorkspaceFileNews {
  tell(news: FileNews): void
  subscribe(instance: InstanceId, listener: FileNewsListener): () => void
}

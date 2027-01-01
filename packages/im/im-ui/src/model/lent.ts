/** What the assembly lends this page of other domains: each shape is the reader's, and nobody else is known here. */
export type WorkspaceChoice = Readonly<{
  workspace: string
  instance: string | null
  label: string
  selectable: boolean
}>
export type Workspaces = Readonly<{
  list(
    tenant: string,
  ): Promise<
    | Readonly<{ kind: 'listed'; choices: readonly WorkspaceChoice[] }>
    | Readonly<{ kind: 'unavailable' }>
  >
  changed(listener: () => void): () => void
}>

/** One permission of a tool as the settings hold it: a pick for all, and one for each place that has its own. */
export type HeldPermission = Readonly<{
  key: string
  view: Readonly<
    | { kind: 'ordinary' | 'secret'; item: string }
    | {
        kind: 'permission'
        item: string
        targets?: readonly Readonly<{ target: string; pick: string }>[] | undefined
        effective:
          | Readonly<{ kind: 'value'; value: string }>
          | Readonly<{ kind: 'prohibited' | 'empty-bound' }>
      }
  >
  write:
    | Readonly<{ kind: 'none' | 'submitting' | 'succeeded' }>
    | Readonly<{
        kind: 'unknown' | 'unconfirmed' | 'refused'
        notice: Readonly<{ text: string }>
      }>
}>
export type HeldTools =
  | Readonly<{ kind: 'reading' | 'unreadable' }>
  | Readonly<{
      kind: 'read'
      holdings: readonly Readonly<{ name: string; rows: readonly HeldPermission[] }>[]
    }>
export type ToolsOpened = Readonly<{
  subscribe(listener: () => void): () => void
  getSnapshot(): HeldTools
  read(): void
  set(key: string, pick: string, target?: string): void
  clear(key: string, target?: string): void
  confirm(key: string): void
  close(): void
}>
export type Permissions = Readonly<{ open(tenant: string, category: string): ToolsOpened }>

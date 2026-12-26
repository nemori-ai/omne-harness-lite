/** Tells when the agent of a session will know of what a person saves. Whoever knows sessions gives it. */
export interface SaveHearing {
  /** Asked for as a save begins. `saved` says it in words for a person, and null when there is nothing to say any more; it gives back how to stop. */
  begin(
    scope: string,
    session: string,
    file: Readonly<{ workspace: string; instance: string; path: string }>,
  ): Readonly<{ saved(say: (words: string | null) => void): () => void }>
}

/** Opens a file of a workspace beside a session. `name`: the workspace, where the session has several. */
export interface WorkspaceFileOpener {
  open(
    from: Readonly<{ scope: string; session: string }>,
    file: Readonly<{ workspace: string; instance: string; name: string | null; path: string }>,
  ): void
}

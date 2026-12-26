/** Tells when the agent of a session will know of what a person saves. Whoever knows sessions gives it. */
export interface SaveHearing {
  /** Asked for as a save begins; `isLate`: only after it was made. `saved` says in words for a person when the agent
   * will know of that version, and null when there is nothing to say; it can be asked again. */
  begin(
    scope: string,
    session: string,
    file: Readonly<{ workspace: string; instance: string; path: string }>,
    isLate: boolean,
  ): Readonly<{ saved(version: string, say: (words: string | null) => void): () => void }>
}

/** Opens a file of a workspace beside a session. `name`: the workspace, where the session has several. */
export interface WorkspaceFileOpener {
  /** Answers why it was not opened, in words for a person. */
  open(
    from: Readonly<{ scope: string; session: string }>,
    file: Readonly<{ workspace: string; instance: string; name: string | null; path: string }>,
  ): Promise<string | null>
}

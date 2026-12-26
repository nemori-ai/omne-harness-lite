import type { SaveHearing } from '../told-ports.ts'

type Heard = ReturnType<SaveHearing['begin']>
type Say = (words: string | null) => void

/** Of one tab, wherever its file goes: what was saved last, and when the agent will know of it. It is followed while
 * somebody looks at the tab. */
export class SavedHearing {
  readonly #begin: (isLate: boolean) => Heard | undefined
  #sent: Readonly<{ id: string; heard: Heard | undefined }> | null = null
  #saved: Readonly<{ version: string; heard: Heard }> | null = null
  #say: Say | null = null
  #stop: () => void = () => undefined

  constructor(begin: (isLate: boolean) => Heard | undefined) {
    this.#begin = begin
  }

  sending(id: string): void {
    this.#sent = { id, heard: this.#begin(false) }
  }

  saved(id: string, version: string): void {
    const heard = this.#sent?.id === id ? this.#sent.heard : this.#begin(true)
    this.#sent = null
    this.#saved = heard === undefined ? null : { version, heard }
    this.#follow()
  }

  forget(): void {
    this.#saved = null
    this.#follow()
  }

  look(say: Say): () => void {
    this.#say = say
    this.#follow()
    return () => {
      if (this.#say !== say) return
      this.#say = null
      this.#stop()
      this.#stop = () => undefined
    }
  }

  #follow(): void {
    this.#stop()
    this.#stop = () => undefined
    const [say, saved] = [this.#say, this.#saved]
    if (say === null || saved === null) return
    this.#stop = saved.heard.saved(saved.version, say)
  }
}

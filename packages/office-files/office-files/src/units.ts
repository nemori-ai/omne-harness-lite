/** What stands at one place of a text or a slide: its words, how they look, and what hangs there that is no word. */
export type Unit = Readonly<{
  at: string
  words: string
  /** How it looks, by its words one after the other, and how however long each of them is. */
  looks: string
  manner: string
  hung: readonly Readonly<{ what: string; said: string }>[]
}>
/** Units that belong together and are compared with each other alone: a body, a header, a slide. */
export type Strand = Readonly<{ name: string; isBeside: boolean; units: readonly Unit[] }>

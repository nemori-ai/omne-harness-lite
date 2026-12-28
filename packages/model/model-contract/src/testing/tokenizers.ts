import type { TokenizerSource } from '../text-count.ts'

/** A tokenizer that counts one token a character, and how many are lent out now. */
export function createCharacterTokenizers(): TokenizerSource & Readonly<{ lent(): number }> {
  let lent = 0
  return {
    lent: () => lent,
    acquire(definition) {
      lent += 1
      const tokenizer = {
        definition,
        count: async (segments: readonly Readonly<{ kind: string; text?: string }>[]) => {
          const tokens = segments.reduce((sum, { text = ' ' }) => sum + [...text].length, 0)
          return { ok: { tokens: String(tokens) } }
        },
      }
      const release = async () => {
        lent -= 1
      }
      return { ok: { tokenizer, release } }
    },
  }
}

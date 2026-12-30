import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const DIMENSIONS = 16
export const WORDS = [
  'the',
  'kernel',
  'core',
  'bird',
  'build',
  'rebuilt',
  'again',
  'is',
  'old',
  '!',
]
const PIECES = ['[PAD]', '[UNK]', ...WORDS, '##s', '##er', 'ker', '建', '重', '内']
const WHOLE = ['重建', '内核', 'カーネル', '重建内核']

/** Numbers that look random and are the same every time. */
function numbers(seed: number, count: number): Int8Array {
  let state = seed
  return Int8Array.from({ length: count }, () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return (Math.floor(state / 65_536) % 121) - 60
  })
}

export const tokenizerFile = {
  added_tokens: [
    { id: 0, content: '[PAD]', special: true },
    { id: 1, content: '[UNK]', special: true },
    ...WHOLE.map((content, at) => ({ id: PIECES.length + at, content, special: false })),
  ],
  model: {
    type: 'WordPiece',
    unk_token: '[UNK]',
    vocab: Object.fromEntries(PIECES.map((piece, at) => [piece, at])),
  },
}
export const tokenOf = (piece: string): number =>
  tokenizerFile.model.vocab[piece] ??
  tokenizerFile.added_tokens.find(({ content }) => content === piece)!.id

export const temporary = (name: string): string =>
  realpathSync(mkdtempSync(join(tmpdir(), `history-meaning-${name}-`)))

/** A model small enough to be written for a test, in the two files a real one comes in. */
export function writeModel(directory: string, seed = 7): string {
  mkdirSync(directory, { recursive: true })
  const count = PIECES.length + WHOLE.length
  const rows = numbers(seed, count * DIMENSIONS)
  const header = Buffer.from(
    JSON.stringify({
      embeddings: { dtype: 'I8', shape: [count, DIMENSIONS], data_offsets: [0, rows.length] },
    }),
  )
  const size = Buffer.alloc(8)
  size.writeBigUInt64LE(BigInt(header.length))
  writeFileSync(
    join(directory, 'model.safetensors'),
    Buffer.concat([size, header, Buffer.from(rows.buffer)]),
  )
  writeFileSync(join(directory, 'tokenizer.json'), JSON.stringify(tokenizerFile))
  return directory
}

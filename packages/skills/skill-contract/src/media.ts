import { extensionOf, kindOf } from '@omne-harness/file-kind'
import type { Bytes, MediaType, PackagePath } from './values.ts'

type Part = Readonly<{ offset: number; bytes: readonly number[] }>
type Signature = Readonly<{ parts: readonly Part[]; type: string }>

const ascii = (text: string): number[] => [...text].map(character => character.charCodeAt(0))
const at = (offset: number, bytes: readonly number[]): Part => ({ offset, bytes })

const SIGNATURES: readonly Signature[] = [
  { parts: [at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], type: 'image/png' },
  { parts: [at(0, [0xff, 0xd8, 0xff])], type: 'image/jpeg' },
  { parts: [at(0, ascii('GIF8'))], type: 'image/gif' },
  { parts: [at(0, ascii('%PDF-'))], type: 'application/pdf' },
  { parts: [at(0, ascii('RIFF')), at(8, ascii('WEBP'))], type: 'image/webp' },
]

function sniff(head: Bytes): string | undefined {
  for (const signature of SIGNATURES) {
    const matches = signature.parts.every(part =>
      part.bytes.every((byte, index) => head[part.offset + index] === byte),
    )
    if (matches) return signature.type
  }
  return undefined
}

export function inferMediaType(path: PackagePath, head: Bytes): MediaType | undefined {
  return (kindOf(extensionOf(path))?.mediaType ?? sniff(head)) as MediaType | undefined
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

export function encodingOf(bytes: Bytes): 'text' | 'binary' {
  if (bytes.includes(0)) return 'binary'
  try {
    utf8.decode(bytes)
    return 'text'
  } catch (error) {
    if (error instanceof TypeError) return 'binary'
    throw error
  }
}

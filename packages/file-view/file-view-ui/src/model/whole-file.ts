import type { FileSource } from '@omne-harness/file-view-contract'

export type WholeFile =
  | Readonly<{ kind: 'read'; bytes: Uint8Array }>
  | Readonly<{ kind: 'failed'; reason: string }>

const failed = (reason: string): WholeFile => ({ kind: 'failed', reason })
const NOT_THAT_VERSION = failed('读取的文件与所选版本不符。')

async function digestOf(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
  return `sha256:${[...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')}`
}

/** Reads all of a source and gives it only when it is `version`, whatever the source says of it. */
export async function readVersion(source: FileSource, version: string): Promise<WholeFile> {
  const answer = await source.read()
  switch (answer.kind) {
    case 'read':
      return (await digestOf(answer.bytes)) === version ? answer : NOT_THAT_VERSION
    case 'changed':
      return NOT_THAT_VERSION
    case 'gone':
      return failed('这份内容不在了')
    case 'unreadable':
      return failed(answer.reason)
  }
}

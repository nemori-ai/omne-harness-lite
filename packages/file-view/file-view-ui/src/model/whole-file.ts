import { digestOf, type FileSource } from '@omne-harness/file-view-contract'

export type WholeFile =
  | Readonly<{ kind: 'read'; bytes: Uint8Array }>
  | Readonly<{ kind: 'gone' }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

const NOT_THAT_VERSION: WholeFile = {
  kind: 'unreadable',
  reason: '读取的文件与所选版本不符。',
}

/** Reads all of a source and gives it only when it is `version`, whatever the source says of it. */
export async function readVersion(source: FileSource, version: string): Promise<WholeFile> {
  const answer = await source.read()
  if (answer.kind === 'changed') return NOT_THAT_VERSION
  if (answer.kind !== 'read') return answer
  return (await digestOf(answer.bytes)) === version ? answer : NOT_THAT_VERSION
}

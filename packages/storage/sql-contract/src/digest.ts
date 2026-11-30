import { canonicalJson, sha256Hex } from './canonical.ts'
import type { CommitRequestV2, FactCommandV2, StorageScope } from './types.ts'

function scopeValue(scope: StorageScope): { kind: string; tenant?: string } {
  return scope.kind === 'tenant' ? { kind: 'tenant', tenant: scope.tenant } : { kind: 'system' }
}

function stringText(value: string): string {
  if (typeof value !== 'string' || !value.isWellFormed())
    throw new TypeError('value is not strict JSON')
  return JSON.stringify(value)
}

// The canonical text of { scope, combinationVersion, manifestDigest, commands } with the commands in
// participant order, each written by `textOf` as the canonical text of { participant, facts }.
function digestText(
  request: CommitRequestV2,
  textOf: (command: FactCommandV2, index: number) => string,
): string {
  const ordered = request.commands
    .map((command, index) => ({ command, index }))
    .sort((a, b) =>
      a.command.participant < b.command.participant
        ? -1
        : a.command.participant > b.command.participant
          ? 1
          : 0,
    )
  const commands = ordered.map(({ command, index }) => textOf(command, index)).join(',')
  return (
    `{"combinationVersion":${stringText(request.combinationVersion)},` +
    `"commands":[${commands}],` +
    `"manifestDigest":${stringText(request.manifestDigest)},` +
    `"scope":${canonicalJson(scopeValue(request.identity.scope))}}`
  )
}

export function inputDigestV2(request: CommitRequestV2): string {
  return sha256Hex(
    digestText(request, command =>
      canonicalJson({ participant: command.participant, facts: command.facts }),
    ),
  )
}

/** The same digest, from the canonical text of each command that the caller already wrote, in command order. */
export function inputDigestV2Written(request: CommitRequestV2, written: readonly string[]): string {
  return sha256Hex(
    digestText(request, (_command, index) => {
      const text = written[index]
      if (text === undefined) throw new RangeError('a command has no written text')
      return text
    }),
  )
}

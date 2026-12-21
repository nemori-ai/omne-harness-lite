import type { OperatorRowView, PluginProtocol } from '@omne-harness/plugin-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'

export type OperatorRowsRead =
  | Readonly<{ kind: 'read'; here: 'consent' | 'operator'; rows: readonly OperatorRowView[] }>
  | Readonly<{ kind: 'unavailable' }>

/** A change of one row: done, refused with what the server said, or not known; a change not known is never done. */
export type RowChanged =
  | Readonly<{ kind: 'done'; row: OperatorRowView }>
  | Readonly<{ kind: 'refused'; detail: string }>
  | Readonly<{ kind: 'unknown' }>

/** The operator rows of a plugin in the tenant signed in, and the consent to add or take away one. */
export type OperatorRowsFace = Readonly<{
  describe(name: string): Promise<OperatorRowsRead>
  add(name: string, row: string): Promise<RowChanged>
  remove(name: string, row: string): Promise<RowChanged>
}>

const REFUSED: Readonly<Record<string, string>> = {
  denied: '你没有权限改这台服务端的受信部分。',
  unsupported: '这台服务端的受信部分由运维者装，这里不能装。',
  'not-found': '这份插件或这一部分已经不在了。',
  'basis-unavailable': '现在改不了，什么都没改。稍后再试。',
}

export function operatorRowsOf(
  client: ClientOf<PluginProtocol>,
  text: string,
): OperatorRowsFace | undefined {
  const tenant = readTenantText(text)
  if (tenant === undefined) return undefined
  const change = async (
    asked: () => ReturnType<ClientOf<PluginProtocol>['add-operator-row']>,
  ): Promise<RowChanged> => {
    try {
      const answer = await asked()
      if (answer.outcome === 'succeeded') return { kind: 'done', row: answer.body.row }
      if (answer.outcome === 'unknown') return { kind: 'unknown' }
      if (answer.outcome === 'not-committed') return { kind: 'refused', detail: answer.body.detail }
      return { kind: 'refused', detail: REFUSED[answer.outcome] ?? '没有改成，什么都没改。' }
    } catch {
      return { kind: 'unknown' }
    }
  }
  return {
    async describe(name) {
      try {
        const answer = await client['describe-operator-rows']({ tenant, name })
        return answer.outcome === 'succeeded'
          ? { kind: 'read', here: answer.body.here, rows: answer.body.rows }
          : { kind: 'unavailable' }
      } catch {
        return { kind: 'unavailable' }
      }
    },
    add: (name, row) => change(() => client['add-operator-row']({ tenant, name, row })),
    remove: (name, row) => change(() => client['remove-operator-row']({ tenant, name, row })),
  }
}

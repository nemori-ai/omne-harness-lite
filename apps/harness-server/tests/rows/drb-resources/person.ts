import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'

export type DrbsReply = { outcome: string; body: Record<string, any> }

/** One call of `drbs/v2/<operation>` as the account whose client state is `home`. */
export const drbsAs =
  (tree: ReleaseTree, home: string = tree.home) =>
  async (operation: string, body: object): Promise<DrbsReply> => {
    const response = await fetch(`http://127.0.0.1:${String(tree.port)}/api/drbs/v2/${operation}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${savedLoginProof(home)}`,
        'omne-message-id': `m-drb-${operation}-${String(Math.random())}`,
      },
      body: JSON.stringify({ tenant: savedTenant(home), ...body }),
    })
    return (await response.json()) as DrbsReply
  }

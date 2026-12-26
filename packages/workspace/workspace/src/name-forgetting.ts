import type { WorkspaceGovernance, WorkspaceInstances } from '@omne-harness/workspace-contract'
import type { NameIndex } from './name-index.ts'

type Asked<P> = Readonly<{
  governance: WorkspaceGovernance<P>
  instances: WorkspaceInstances<P>
}>

/** Lets go of the names of what is no more, and of nothing because someone asked for it who may not. */
export function forgetting<P>(
  names: Pick<NameIndex<P>, 'forget'>,
  { governance, instances }: Asked<P>,
): Asked<P> {
  return {
    governance: {
      ...governance,
      async destroy(access, asked) {
        const answer = await governance.destroy(access, asked)
        if (answer.kind === 'done') names.forget({ workspace: asked.workspace })
        return answer
      },
    },
    instances: {
      ...instances,
      async dissociate(access, asked) {
        const answer = await instances.dissociate(access, asked)
        if (answer.kind === 'done') names.forget({ instance: asked.instance })
        return answer
      },
    },
  }
}

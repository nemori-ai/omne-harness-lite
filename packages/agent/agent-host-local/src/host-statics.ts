import type { AgentDependencies } from '@omne-harness/agent'
import type { AgentJournal } from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type { ModelRuntime } from '@omne-harness/model-contract'
import type { HostLoops } from './loop-routing.ts'

/** What the assembly supplies beside the services: trusted tool requests and the extension sources. */
export type HostSupplied = Partial<
  Pick<
    AgentDependencies<unknown, ContentBlock>,
    | 'toolRequests'
    | 'namedCalls'
    | 'destinations'
    | 'contextReads'
    | 'media'
    | 'representations'
    | 'liveCalls'
    | 'liveLine'
    | 'openings'
    | 'enabledExtensions'
    | 'systemExtensions'
    | 'inputArrivals'
  >
>

/** The dependencies the host binds once and shares with every instance it creates. */
export type HostStatics = HostSupplied &
  Readonly<{
    journal: AgentJournal<unknown>
    entries: AgentDependencies<unknown, ContentBlock>['entries']
    access: AgentDependencies<unknown, ContentBlock>['access']
    models: ModelRuntime<unknown>
    adoptions: AgentDependencies<unknown, ContentBlock>['adoptions']
    conditions: AgentDependencies<unknown, ContentBlock>['conditions']
    requests: AgentDependencies<unknown, ContentBlock>['requests']
    compaction: AgentDependencies<unknown, ContentBlock>['compaction']
    compactionInputs: AgentDependencies<unknown, ContentBlock>['compactionInputs']
    received: AgentDependencies<unknown, ContentBlock>['received']
    selection: AgentDependencies<unknown, ContentBlock>['selection']
    handoff: AgentDependencies<unknown, ContentBlock>['handoff']
    clock: AgentDependencies<unknown, ContentBlock>['clock']
    /** The loop engine's ports: an execution whose session chose a loop is driven by it. */
    loops: HostLoops
  }>

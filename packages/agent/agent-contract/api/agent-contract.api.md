# @omne-harness/agent-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ACTION_ADMISSION_DECLARATION` · `extensions.d.ts`
- `ACTION_ADMISSION_IMPLEMENTATION` · `extensions.d.ts`
- `AGENT_IDENTITY_MAX_LENGTH` · `identity.d.ts`
- `AGENT_POINTS` · `loop-record-shape.d.ts`
- `AGENT_TYPES` · `definition.d.ts`
- `ATTRIBUTE_ITEMS` · `definition.d.ts`
- `AcceptedInput` · `execution.d.ts`
- `Access` · 包 `@omne-harness/legal-identity`
- `Action` · `evaluation.d.ts`
- `ActionAdmission` · `passages.d.ts`
- `ActionBarrier` · `evaluation.d.ts`
- `ActionBatch` · `evaluation.d.ts`
- `ActionBatchId` · `identity.d.ts`
- `ActionId` · `identity.d.ts`
- `ActionIdentity` · `extensions.d.ts`
- `ActionJudgment` · `evaluation.d.ts`
- `ActionQualification` · `action-qualification.d.ts`
- `ActionQualificationRequest` · `action-qualification.d.ts`
- `ActionSlot` · `evaluation.d.ts`
- `ActionToolCall` · `evaluation.d.ts`
- `AdmissionDecision` · `passages.d.ts`
- `AdoptedRequest` · `evaluation.d.ts`
- `Adoption` · 包 `@omne-harness/exchange-refs`
- `AdvancementFact` · `evaluation.d.ts`
- `AgentAccessCheck` · `execution.d.ts`
- `AgentAccessDecision` · `execution.d.ts`
- `AgentAccessOperation` · `execution.d.ts`
- `AgentAccessTarget` · `execution.d.ts`
- `AgentActionQualification` · `action-qualification.d.ts`
- `AgentAdoptions` · `execution.d.ts`
- `AgentClock` · `execution.d.ts`
- `AgentConclusion` · `evaluation.d.ts`
- `AgentDefinition` · `definition.d.ts`
- `AgentDefinitionListing` · `definition.d.ts`
- `AgentDirectory` · `execution.d.ts`
- `AgentEvent` · `execution.d.ts`
- `AgentEventBody` · `execution.d.ts`
- `AgentExecutionControl` · `execution.d.ts`
- `AgentExecutionEvents` · `execution.d.ts`
- `AgentExecutionHandle` · `execution.d.ts`
- `AgentExecutionId` · `identity.d.ts`
- `AgentExecutionInput` · `execution.d.ts`
- `AgentExecutionRecovery` · `execution.d.ts`
- `AgentHandle` · `execution.d.ts`
- `AgentIdentity` · `identity.d.ts`
- `AgentInstanceHost` · `execution.d.ts`
- `AgentInstanceId` · `identity.d.ts`
- `AgentInstant` · `identity.d.ts`
- `AgentJournal` · `journal.d.ts`
- `AgentJournalAttachment` · `journal.d.ts`
- `AgentJournalEntries` · `receiving.d.ts`
- `AgentJournalEntry` · `receiving.d.ts`
- `AgentJournalReading` · `journal.d.ts`
- `AgentJournalRecording` · `journal.d.ts`
- `AgentLoopJournal` · `loop-journal.d.ts`
- `AgentMaterials` · `passages.d.ts`
- `AgentObservation` · `execution.d.ts`
- `AgentOperationId` · `identity.d.ts`
- `AgentPass` · `loop-record-shape.d.ts`
- `AgentPassOutcome` · `loop-record-shape.d.ts`
- `AgentPoint` · `loop-record-shape.d.ts`
- `AgentReceivedCommits` · `receiving.d.ts`
- `AgentReceivedProvider` · `receiving.d.ts`
- `AgentReceivedRecords` · `receiving.d.ts`
- `AgentRegistrationHandle` · `execution.d.ts`
- `AgentRegistrationId` · `identity.d.ts`
- `AgentRuntime` · `execution.d.ts`
- `AgentRuntimeControl` · `execution.d.ts`
- `AgentState` · `execution.d.ts`
- `AgentType` · `definition.d.ts`
- `Arrived` · `input-arrivals.d.ts`
- `AssetReference` · `definition.d.ts`
- `AttributeDeclaration` · `definition.d.ts`
- `AttributeItem` · `definition.d.ts`
- `Authority` · `identity.d.ts`
- `BatchJudgment` · `judgment.d.ts`
- `COMPACTION_FAILURES` · `compaction.d.ts`
- `CacheWarmth` · `execution.d.ts`
- `CallNo` · `loop-record-shape.d.ts`
- `CallerCommit` · `journal.d.ts`
- `CapabilityRef` · `definition.d.ts`
- `CapturedRead` · `passages.d.ts`
- `CardAnswer` · `passages.d.ts`
- `CardOption` · `extensions.d.ts`
- `CardRemark` · `passages.d.ts`
- `CardReply` · `passages.d.ts`
- `CardRequest` · `passages.d.ts`
- `CardRound` · `passages.d.ts`
- `CardRoundId` · `identity.d.ts`
- `CardRoundProgress` · `passages.d.ts`
- `ChainMember` · `passages.d.ts`
- `ChainSource` · `passages.d.ts`
- `CommandReceipt` · `execution.d.ts`
- `CompactionAssessment` · `request.d.ts`
- `CompactionBaton` · `compaction.d.ts`
- `CompactionContinues` · `compaction.d.ts`
- `CompactionDisposition` · `compaction-ending.d.ts`
- `CompactionEnding` · `compaction-ending.d.ts`
- `CompactionFailure` · `compaction.d.ts`
- `CompactionFrame` · `compaction.d.ts`
- `CompactionHandoff` · `compaction.d.ts`
- `CompactionHistory` · `compaction.d.ts`
- `CompactionInput` · `compaction.d.ts`
- `CompactionInputReader` · `compaction.d.ts`
- `CompactionInputRef` · `compaction.d.ts`
- `CompactionInputStore` · `compaction.d.ts`
- `CompactionOperationId` · `identity.d.ts`
- `CompactionOutcome` · `compaction.d.ts`
- `CompactionPhysicalSettlement` · `compaction.d.ts`
- `CompactionProviderBinding` · `compaction.d.ts`
- `CompactionReply` · `compaction.d.ts`
- `CompactionRequest` · `compaction.d.ts`
- `CompactionResultIdentity` · `compaction.d.ts`
- `CompactionSource` · `compaction-ending.d.ts`
- `CompactionState` · `request.d.ts`
- `CompactionTarget` · `compaction.d.ts`
- `CompactionTaskId` · `identity.d.ts`
- `CompactionTaskIdentity` · `compaction.d.ts`
- `CompactionTaskRef` · `compaction.d.ts`
- `CompactionTaskState` · `compaction.d.ts`
- `Conclusion` · `extensions.d.ts`
- `ConsumerRef` · 包 `@omne-harness/exchange-refs`
- `ConsumptionId` · `identity.d.ts`
- `ContextCompaction` · `compaction.d.ts`
- `Continuation` · `identity.d.ts`
- `ControlRecord` · `execution.d.ts`
- `ControlStage` · `execution.d.ts`
- `ControlStageFact` · `execution.d.ts`
- `CurrentConditions` · `request.d.ts`
- `DECISION_CARD_DRAFT_SCHEMA` · `judge-output.d.ts`
- `DecisionCardDraft` · `extensions.d.ts`
- `DecisionCards` · `passages.d.ts`
- `DefaultModel` · `inheritance.d.ts`
- `DefinitionFacts` · `effect.d.ts`
- `DenialCategory` · `passages.d.ts`
- `Dimension` · `extensions.d.ts`
- `DurableEvidence` · 包 `@omne-harness/exchange-refs`
- `EffectIntent` · `journal.d.ts`
- `EnabledExtension` · `passages.d.ts`
- `EnabledExtensions` · `passages.d.ts`
- `ErrorPolicy` · `extensions.d.ts`
- `EventPage` · `execution.d.ts`
- `ExecutionAttachmentId` · `identity.d.ts`
- `ExecutionControl` · `execution.d.ts`
- `ExecutionHandoff` · `journal.d.ts`
- `ExecutionMutation` · `execution.d.ts`
- `ExecutionRevision` · `identity.d.ts`
- `ExecutionState` · `execution.d.ts`
- `ExecutionStatusSnapshot` · `execution.d.ts`
- `ExtensionChain` · `passages.d.ts`
- `ExtensionImplementationDeclaration` · `extensions.d.ts`
- `ExtensionImplementations` · `passages.d.ts`
- `ExtensionInput` · `extensions.d.ts`
- `ExtensionInvocationMode` · `extensions.d.ts`
- `ExtensionInvocationResult` · `extensions.d.ts`
- `ExtensionOutput` · `extensions.d.ts`
- `ExtensionOutputJudgeInput` · `judge-output.d.ts`
- `ExtensionPosition` · `extensions.d.ts`
- `ExtensionReplayBinding` · `extensions.d.ts`
- `Failure` · `evaluation.d.ts`
- `FailureCandidate` · `evaluation.d.ts`
- `FinalRequest` · `request.d.ts`
- `GRAPH_BODY_LIMITS` · `graph-package.d.ts`
- `GuardFact` · `evaluation.d.ts`
- `GuardLevel` · `evaluation.d.ts`
- `HandoffChange` · `journal.d.ts`
- `HandoffDecision` · `passages.d.ts`
- `HandoffHistory` · `journal.d.ts`
- `HandoffLookup` · `passages.d.ts`
- `HandoffOutcome` · `passages.d.ts`
- `HandoffPosition` · `passages.d.ts`
- `HandoffPrepare` · `passages.d.ts`
- `HandoffReference` · `passages.d.ts`
- `HandoffRequest` · `passages.d.ts`
- `HandoffResolution` · `passages.d.ts`
- `INHERITED_CATEGORIES` · `inheritance.d.ts`
- `INHERITED_LAYERS` · `inheritance.d.ts`
- `INSTRUCTION_LIMITS` · `definition.d.ts`
- `IdentityFailure` · `identity.d.ts`
- `Inheritance` · `inheritance.d.ts`
- `InheritedCategory` · `inheritance.d.ts`
- `InheritedLayer` · `inheritance.d.ts`
- `InitialInputs` · `execution.d.ts`
- `InputArrivals` · `input-arrivals.d.ts`
- `InputBatch` · `evaluation.d.ts`
- `InputBatchId` · `identity.d.ts`
- `InputEntry` · `passages.d.ts`
- `InputHandoff` · `passages.d.ts`
- `InputId` · `identity.d.ts`
- `InputOrigin` · `passages.d.ts`
- `InputProvenance` · `journal.d.ts`
- `InstructionSection` · `definition.d.ts`
- `InvocationUnresolved` · `extensions.d.ts`
- `InvokeRuntimeContext` · `passages.d.ts`
- `JournalCapabilities` · `journal.d.ts`
- `JournalEntryItem` · `receiving.d.ts`
- `JournalEntryPage` · `receiving.d.ts`
- `JournalEntryRecord` · `receiving.d.ts`
- `JournalSubmitLineage` · `journal.d.ts`
- `Judgment` · `judgment.d.ts`
- `LET_THROUGH_LIMIT` · `let-through.d.ts`
- `LIVE_FROM_LIVE` · `loop-fit.d.ts`
- `LIVE_LOOP_NAME` · `loop-name.d.ts`
- `LOOP_CARD_CLOSINGS` · `loop-record-shape.d.ts`
- `LOOP_DEFINITION_CATALOG` · `loop-catalog.d.ts`
- `LOOP_DISPATCH_FIELDS` · `loop-catalog.d.ts`
- `LOOP_FILE` · `loop-definition.d.ts`
- `LOOP_GRAPH_FILE` · `loop-definition.d.ts`
- `LOOP_GRAPH_LIMITS` · `loop-check.d.ts`
- `LOOP_NAMED_COMMANDS` 仅类型 · `loop-record-shape.d.ts`
- `LOOP_POINT_ALLOWS` · `loop-definition.d.ts`
- `LOOP_RECORD_SCHEMA` · `loop-journal.d.ts`
- `LetThroughRequest` · `let-through.d.ts`
- `LiveLoopDispatch` · `loop-live.d.ts`
- `LoopAct` · `loop-act.d.ts`
- `LoopActTarget` · `loop-record-shape.d.ts`
- `LoopAdmissionAnswer` · `loop-act.d.ts`
- `LoopAdoptionPin` · `loop-record-shape.d.ts`
- `LoopAnswer` · `loop-record-shape.d.ts`
- `LoopAnswerRule` · `loop-catalog.d.ts`
- `LoopAsks` · `loop-fit.d.ts`
- `LoopAtOnceTarget` · `loop-record-shape.d.ts`
- `LoopAttendance` · `loop-unattended.d.ts`
- `LoopBound` · `loop-graph.d.ts`
- `LoopCall` · `loop-record-shape.d.ts`
- `LoopCallAnswer` · `loop-record-shape.d.ts`
- `LoopCallDestinations` · `loop-ports.d.ts`
- `LoopCallNode` · `loop-graph.d.ts`
- `LoopCard` · `loop-record-shape.d.ts`
- `LoopCardClosing` · `loop-record-shape.d.ts`
- `LoopCardState` · `loop-record-shape.d.ts`
- `LoopChoice` · `loop-ports.d.ts`
- `LoopChoiceNode` · `loop-graph.d.ts`
- `LoopClosing` · `loop-record-shape.d.ts`
- `LoopCompaction` · `loop-record-shape.d.ts`
- `LoopCompactionTask` · `loop-record-shape.d.ts`
- `LoopContextRead` · `loop-ports.d.ts`
- `LoopContextReads` · `loop-ports.d.ts`
- `LoopCut` · `loop-record-shape.d.ts`
- `LoopCutSource` · `loop-record-shape.d.ts`
- `LoopData` · `loop-record-shape.d.ts`
- `LoopDecisionsModel` · `loop-ports.d.ts`
- `LoopDefinition` · `loop-definition.d.ts`
- `LoopDefinitionProblem` · `loop-definition.d.ts`
- `LoopDefinitionRefusal` · `loop-definition.d.ts`
- `LoopDefinitions` · `loop-ports.d.ts`
- `LoopDenial` · `loop-act.d.ts`
- `LoopDetachedStanding` · `loop-standing.d.ts`
- `LoopDroppedBlock` · `loop-record-shape.d.ts`
- `LoopEffectTarget` · `loop-record-shape.d.ts`
- `LoopExit` · `loop-graph.d.ts`
- `LoopExitCount` · `loop-record-shape.d.ts`
- `LoopExtensionDeclaration` · `extensions.d.ts`
- `LoopExtensionImplementation` · `extensions.d.ts`
- `LoopFacts` · `loop-fit.d.ts`
- `LoopFailure` · `loop-outcome.d.ts`
- `LoopFailureCause` · `loop-outcome.d.ts`
- `LoopField` · `loop-graph.d.ts`
- `LoopFieldRule` · `loop-catalog.d.ts`
- `LoopFinalStanding` · `loop-record-shape.d.ts`
- `LoopFinishTarget` · `loop-record-shape.d.ts`
- `LoopFit` · `loop-fit.d.ts`
- `LoopGraph` · `loop-graph.d.ts`
- `LoopGraphProblem` · `loop-graph.d.ts`
- `LoopGraphProblemCode` · `loop-graph.d.ts`
- `LoopGraphs` · `loop-ports.d.ts`
- `LoopHumanWait` · `loop-record-shape.d.ts`
- `LoopIssueTarget` · `loop-record-shape.d.ts`
- `LoopJournalCommit` · `loop-journal.d.ts`
- `LoopJournalOpen` · `loop-journal.d.ts`
- `LoopKinds` · `loop-fit.d.ts`
- `LoopLack` · `loop-fit.d.ts`
- `LoopLiveLine` · `loop-line.d.ts`
- `LoopLiveModel` · `loop-ports.d.ts`
- `LoopLiveTarget` · `loop-record-shape.d.ts`
- `LoopMapNode` · `loop-graph.d.ts`
- `LoopMedia` · `loop-ports.d.ts`
- `LoopMediaAnswer` · `loop-ports.d.ts`
- `LoopNamedCall` · `loop-named.d.ts`
- `LoopNamedCalls` · `loop-ports.d.ts`
- `LoopNamedCommand` · `loop-record-shape.d.ts`
- `LoopNamedFormed` · `loop-ports.d.ts`
- `LoopNames` · `loop-fit.d.ts`
- `LoopNeeds` · `loop-fit.d.ts`
- `LoopNested` · `loop-record-shape.d.ts`
- `LoopNode` · `loop-graph.d.ts`
- `LoopNodeCatalog` · `loop-catalog.d.ts`
- `LoopNodeEntry` · `loop-catalog.d.ts`
- `LoopNodeUse` · `loop-catalog.d.ts`
- `LoopNodeVariant` · `loop-catalog.d.ts`
- `LoopObligation` · `loop-record-shape.d.ts`
- `LoopOpenings` · `loop-line.d.ts`
- `LoopOutcome` · `loop-outcome.d.ts`
- `LoopPersonVariant` · `loop-catalog.d.ts`
- `LoopPointAllow` · `loop-definition.d.ts`
- `LoopPointConclusion` · `extensions.d.ts`
- `LoopPointDeclaration` · `loop-definition.d.ts`
- `LoopPointInput` · `extensions.d.ts`
- `LoopPointObject` · `extensions.d.ts`
- `LoopPointOutput` · `extensions.d.ts`
- `LoopPointPassage` · `passages.d.ts`
- `LoopPointPosition` · `extensions.d.ts`
- `LoopRaiseNode` · `loop-graph.d.ts`
- `LoopReadFrom` · `loop-record-shape.d.ts`
- `LoopReadTarget` · `loop-record-shape.d.ts`
- `LoopRecordBreak` · `loop-record-rules.d.ts`
- `LoopRecordEntry` · `loop-record-shape.d.ts`
- `LoopRecordRead` · `loop-journal.d.ts`
- `LoopRecordRule` · `loop-record-rules.d.ts`
- `LoopRecordState` · `loop-record-shape.d.ts`
- `LoopRecordView` · `loop-record-shape.d.ts`
- `LoopRegion` · `loop-graph.d.ts`
- `LoopRegionStanding` · `loop-standing.d.ts`
- `LoopRelayed` · `loop-line.d.ts`
- `LoopReturnNode` · `loop-graph.d.ts`
- `LoopRoute` · `loop-graph.d.ts`
- `LoopSelection` · `loop-ports.d.ts`
- `LoopShareCount` · `loop-record-shape.d.ts`
- `LoopShareStanding` · `loop-standing.d.ts`
- `LoopSlot` · `loop-act.d.ts`
- `LoopStanding` · `loop-fit.d.ts`
- `LoopStandingObservation` · `loop-standing.d.ts`
- `LoopStepModel` · `loop-step-models.d.ts`
- `LoopStood` · `loop-standing.d.ts`
- `LoopStopCount` · `loop-record-shape.d.ts`
- `LoopVerdict` · `loop-act.d.ts`
- `LoopWalked` · `loop-standing.d.ts`
- `LoopWay` · `loop-graph.d.ts`
- `Material` · `passages.d.ts`
- `MaterialDescription` · `passages.d.ts`
- `MaterialReaders` · `passages.d.ts`
- `MemberAct` · `extensions.d.ts`
- `MemberActEnd` · `extensions.d.ts`
- `MemberActPlace` · `identity.d.ts`
- `MemberActed` · `extensions.d.ts`
- `MessageHandoff` · `passages.d.ts`
- `MessageSource` · `passages.d.ts`
- `ModelPurpose` · `evaluation.d.ts`
- `ModelReceptionTarget` · `receiving.d.ts`
- `ModelReceptionTargets` · `receiving.d.ts`
- `ModelRecipient` · `request.d.ts`
- `ModelReplyAdmission` · `evaluation.d.ts`
- `ModelSelection` · `request.d.ts`
- `NAMED_EXTENSION_CATEGORY` · `let-through.d.ts`
- `NEEDS_COMPACTION` · `loop-record-shape.d.ts`
- `NamedCapturedRead` · `passages.d.ts`
- `NeedDeclaration` · `extensions.d.ts`
- `NeededCompaction` · `loop-record-shape.d.ts`
- `NestedActionAdmission` · `passages.d.ts`
- `NestedActionTarget` · `passages.d.ts`
- `NestedActionVerdict` · `passages.d.ts`
- `OFFICIAL_LOOP_NAME` · `loop-name.d.ts`
- `OFFICIAL_LOOP_NAMES` · `loop-name.d.ts`
- `OPENING_INSTRUCTIONS_JOINT` · `request.d.ts`
- `Opening` · `request.d.ts`
- `OpeningCoverage` · `request.d.ts`
- `OpeningRecipient` · `request.d.ts`
- `OpeningTurn` · `request.d.ts`
- `OriginalInputAcceptance` · `journal.d.ts`
- `OutputRefusalReason` · `judgment.d.ts`
- `POINT_OUTPUTS` · `judge-output.d.ts`
- `POWERS` · `extensions.d.ts`
- `Passage` · `passages.d.ts`
- `PassageCard` · `passages.d.ts`
- `PassageId` · `identity.d.ts`
- `PassageOperation` · `passages.d.ts`
- `PassageOperationProgress` · `passages.d.ts`
- `PassageProgress` · `passages.d.ts`
- `PendingCall` · `evaluation.d.ts`
- `PendingHandoff` · `passages.d.ts`
- `PendingReason` · `finishing.d.ts`
- `PointOutputKey` · `judge-output.d.ts`
- `PointOutputs` · `judge-output.d.ts`
- `Power` · `extensions.d.ts`
- `Preparation` · `request.d.ts`
- `PreparedCompactionCommit` · `compaction.d.ts`
- `ProducedResult` · `evaluation.d.ts`
- `ProducerDecisionView` · `evaluation.d.ts`
- `ProgressionDirective` · `evaluation.d.ts`
- `QuiesceResult` · `execution.d.ts`
- `ReceivedCommitInput` · `receiving.d.ts`
- `ReceivedCommitQuery` · `receiving.d.ts`
- `ReceivedCommitResult` · `receiving.d.ts`
- `ReceivedCommitValue` · `receiving.d.ts`
- `ReceivedDelivery` · `receiving.d.ts`
- `ReceivedEntry` · `receiving.d.ts`
- `ReceptionSettled` · `receiving.d.ts`
- `RefusalReason` · `judgment.d.ts`
- `RegisteredReads` · `passages.d.ts`
- `Registration` · `execution.d.ts`
- `RegistrationState` · `execution.d.ts`
- `Reply` · `evaluation.d.ts`
- `ReplyAdmissionFrom` · `evaluation.d.ts`
- `ReplyAdmissionGapReason` · `evaluation.d.ts`
- `ReplyAdmissionItem` · `evaluation.d.ts`
- `ReplyAdmissionPage` · `evaluation.d.ts`
- `ReplyAdmissionPageCursor` · `identity.d.ts`
- `ReplyAdmissionPageTail` · `evaluation.d.ts`
- `ReplyAdmissionPrefix` · `evaluation.d.ts`
- `ReplyAdmissionProjection` · `evaluation.d.ts`
- `ReplyAdmissionRead` · `evaluation.d.ts`
- `ReplyAdmissionSequence` · `identity.d.ts`
- `RequestPreparation` · `request.d.ts`
- `ResidentSegmentText` · `evaluation.d.ts`
- `ResidentTool` · `effect.d.ts`
- `ResolvedLoop` · `loop-ports.d.ts`
- `ResultRepresentations` · `loop-ports.d.ts`
- `ResultResponsibility` · `execution.d.ts`
- `RunCancelAnswer` · `loop-ports.d.ts`
- `RunCancels` · `loop-ports.d.ts`
- `RuntimeConditions` · `evaluation.d.ts`
- `SUMMARY_LIMITS` · `definition.d.ts`
- `SavedPreparation` · `request.d.ts`
- `SelectedModel` · `request.d.ts`
- `SourceReachAnswer` · `journal.d.ts`
- `StartFenceEntry` · `receiving.d.ts`
- `StepId` · `identity.d.ts`
- `StructureFailure` · `identity.d.ts`
- `Subject` · `passages.d.ts`
- `SubmitDelivery` · `passages.d.ts`
- `SystemExtensions` · `passages.d.ts`
- `TerminalObservation` · `execution.d.ts`
- `ToolAcceptance` · `evaluation.d.ts`
- `ToolReceptionTarget` · `receiving.d.ts`
- `ToolReceptionTargets` · `receiving.d.ts`
- `UnadoptedCompaction` · `journal.d.ts`
- `UnavailabilityPolicy` · `extensions.d.ts`
- `UtcInstantText` · `identity.d.ts`
- `VisibleHistoryEntry` · `compaction.d.ts`
- `VoidedIntent` · `evaluation.d.ts`
- `WORKFLOW_FILE` · `workflow-definition.d.ts`
- `WORKFLOW_GRAPH_FILE` · `workflow-definition.d.ts`
- `Waiting` · `evaluation.d.ts`
- `WorkflowDefinition` · `workflow-definition.d.ts`
- `WorkflowDefinitionProblem` · `workflow-definition.d.ts`
- `WorkflowDefinitionRefusal` · `workflow-definition.d.ts`
- `WorkflowRules` · `workflow-definition.d.ts`
- `WorkflowShape` · `workflow-definition.d.ts`
- `acceptanceIn` · `snapshot.d.ts`
- `admissionActionOf` · `identity.d.ts`
- `admissionPassageOf` · `identity.d.ts`
- `adoptedReferences` · `inheritance.d.ts`
- `agentBodyContract` · `body-contract.d.ts`
- `agentDefinitionCategoryDisplay` · `body-contract.d.ts`
- `answersAtOnce` · `loop-record.d.ts`
- `awaitsOutcome` · `identity.d.ts`
- `cardDraftOf` · `judge-output.d.ts`
- `cardRequestOf` · `judge-output.d.ts`
- `checkLoopExpression` · `loop-expression.d.ts`
- `checkLoopGraph` · `loop-definition.d.ts`
- `compactionDisposition` · `compaction-ending.d.ts`
- `compactionGeneration` · `compaction.d.ts`
- `compactionHeadValue` · `compaction-codec.d.ts`
- `compactionRequestText` · `compaction.d.ts`
- `coverablePrefix` · `compaction.d.ts`
- `decodeActionBatchId` · `identity.d.ts`
- `decodeActionId` · `identity.d.ts`
- `decodeAgentExecutionId` · `identity.d.ts`
- `decodeAgentInstanceId` · `identity.d.ts`
- `decodeAgentOperationId` · `identity.d.ts`
- `decodeAgentRegistrationId` · `identity.d.ts`
- `decodeCardRoundId` · `identity.d.ts`
- `decodeCompactionEntry` · `compaction-codec.d.ts`
- `decodeCompactionHandoff` · `compaction-codec.d.ts`
- `decodeCompactionHead` · `compaction-codec.d.ts`
- `decodeCompactionOperationId` · `identity.d.ts`
- `decodeCompactionOutcome` · `compaction-codec.d.ts`
- `decodeCompactionRequest` · `compaction-codec.d.ts`
- `decodeCompactionTaskId` · `identity.d.ts`
- `decodeCompactionTaskRef` · `compaction-codec.d.ts`
- `decodeCompactionTaskState` · `compaction-codec.d.ts`
- `decodeConsumptionId` · `identity.d.ts`
- `decodeExecutionAttachmentId` · `identity.d.ts`
- `decodeExecutionRevision` · `identity.d.ts`
- `decodeInputBatchId` · `identity.d.ts`
- `decodeInputId` · `identity.d.ts`
- `decodeLoopDefinition` · `loop-definition.d.ts`
- `decodeLoopRecordEntry` · `loop-record-codec.d.ts`
- `decodePassageId` · `identity.d.ts`
- `decodeReplyAdmissionPageCursor` · `identity.d.ts`
- `decodeReplyAdmissionSequence` · `identity.d.ts`
- `decodeStepId` · `identity.d.ts`
- `decodeWorkflowDefinition` · `workflow-definition.d.ts`
- `definitionImpact` · `effect.d.ts`
- `definitionListing` · `definition.d.ts`
- `definitionLoopStanding` · `loop-fit.d.ts`
- `definitionPlaces` · `effect.d.ts`
- `definitionSwitches` · `let-through.d.ts`
- `encodeCompactionRequest` · `compaction-codec.d.ts`
- `encodeCompactionTaskRef` · `compaction-codec.d.ts`
- `encodeCompactionTaskState` · `compaction-codec.d.ts`
- `evaluateLoopExpression` · `loop-expression.d.ts`
- `extendLoopRecord` · `loop-record.d.ts`
- `foldLoopRecord` · `loop-record.d.ts`
- `instructionsInCalls` · `call-parts.d.ts`
- `isLiveLoop` · `loop-live.d.ts`
- `isLiveLoopGraph` · `loop-live.d.ts`
- `isLoopData` · `loop-record-codec.d.ts`
- `isLoopDetachAction` · `identity.d.ts`
- `isLoopPointPosition` · `loop-definition.d.ts`
- `judgeAccess` · `identity.d.ts`
- `judgeAdoption` · `identity.d.ts`
- `judgeAgentDefinition` · `judge-definition.d.ts`
- `judgeAuthority` · `identity.d.ts`
- `judgeCardDraft` · `judge-output.d.ts`
- `judgeEvidence` · `identity.d.ts`
- `judgeExtensionDeclaration` · `judge-extensions.d.ts`
- `judgeExtensionOutput` · `judge-output.d.ts`
- `judgeHandoffPrepare` · `judge-handoff.d.ts`
- `judgeInjectedReminder` · `judge-output.d.ts`
- `judgeInputOrigin` · `judge-handoff.d.ts`
- `judgeLoopExtensions` · `judge-extensions.d.ts`
- `letThroughItemOf` · `let-through.d.ts`
- `liveLoopDispatches` · `loop-live.d.ts`
- `loopActs` · `loop-record.d.ts`
- `loopBodyContract` · `loop-package.d.ts`
- `loopCallAction` · `identity.d.ts`
- `loopCalls` 仅类型 · `loop-graph.d.ts`
- `loopConclusion` · `loop-outcome.d.ts`
- `loopDefinitionCategoryDisplay` · `loop-definition.d.ts`
- `loopDefinitionLayout` · `loop-package.d.ts`
- `loopDetachAction` · `identity.d.ts`
- `loopExitRoutes` · `loop-graph.d.ts`
- `loopFit` · `loop-fit.d.ts`
- `loopGraphData` · `loop-graph.d.ts`
- `loopGraphDispatches` · `loop-fit.d.ts`
- `loopGraphGuide` · `loop-authoring.d.ts`
- `loopGraphNeeds` · `loop-fit.d.ts`
- `loopGraphProblemText` · `loop-definition.d.ts`
- `loopHumanWaits` · `loop-record.d.ts`
- `loopLackMayPass` · `loop-fit.d.ts`
- `loopLackText` · `loop-fit.d.ts`
- `loopLiveAction` · `identity.d.ts`
- `loopNamedCallOf` · `loop-named.d.ts`
- `loopNeeds` · `loop-fit.d.ts`
- `loopNodeExits` · `loop-graph.d.ts`
- `loopNodeOutcomes` 仅类型 · `loop-catalog.d.ts`
- `loopNodeVariant` 仅类型 · `loop-catalog.d.ts`
- `loopNodeWays` · `loop-graph.d.ts`
- `loopObligations` · `loop-record.d.ts`
- `loopOpenTail` · `loop-record.d.ts`
- `loopPass` · `loop-record.d.ts`
- `loopPointPosition` · `loop-definition.d.ts`
- `loopReadAction` · `identity.d.ts`
- `loopRecordFold` · `loop-record.d.ts`
- `loopRegionReach` 仅类型 · `loop-graph.d.ts`
- `loopSendable` · `loop-record.d.ts`
- `loopVoidable` · `loop-record.d.ts`
- `memberActAction` · `identity.d.ts`
- `memberActPlace` · `identity.d.ts`
- `namedExtensionsOf` · `let-through.d.ts`
- `narrowLoopCatalog` · `loop-catalog.d.ts`
- `nestedActionOf` · `identity.d.ts`
- `nestedPositionOf` · `identity.d.ts`
- `openingInstructions` · `request.d.ts`
- `parseLoopGraph` · `loop-check.d.ts`
- `pointObjectProblem` · `loop-definition.d.ts`
- `programItemOf` · `let-through.d.ts`
- `refusalText` · `judgment.d.ts`
- `stepOfToolAction` · `identity.d.ts`
- `toolActionOf` · `identity.d.ts`
- `unattendedLoopGraph` · `loop-unattended.d.ts`
- `withLoopFacts` · `loop-fit.d.ts`
- `withStepModels` · `loop-step-models.d.ts`
- `workflowBodyContract` · `workflow-package.d.ts`
- `workflowDefinitionCategoryDisplay` · `workflow-definition.d.ts`
- `writtenNames` 仅类型 · `loop-fit.d.ts`

## 入口 `./testing` · `testing.d.ts`

- `AgentJournalCoreFixture` · `testing-journal-helpers.d.ts`
- `AgentJournalCoreJournal` · `testing-journal-helpers.d.ts`
- `AgentJournalCoreOpened` · `testing-journal-helpers.d.ts`
- `AgentJournalEntriesFixture` · `testing-journal-entries.d.ts`
- `ConformanceCase` · `testing-case.d.ts`
- `HEARD_POINT` · `testing-graphs.d.ts`
- `LoopEnd` · `testing-graphs.d.ts`
- `LoopStep` · `testing-graphs.d.ts`
- `MemoryAgentJournalEntries` · `testing-journal-entries.d.ts`
- `NO_STANDING` · `testing-graphs.d.ts`
- `ReceivedCommitFixture` · `testing-received-fixture.d.ts`
- `RecordFault` · `testing-journal-entries.d.ts`
- `RequiredReceivedCommits` · `testing-received-fixture.d.ts`
- `agentJournalCoreConformance` · `testing-journal-core.d.ts`
- `agentJournalEntriesConformance` · `testing-journal-entries.d.ts`
- `createMemoryAgentJournalEntries` · `testing-journal-entries.d.ts`
- `describeMaterial` · `testing-journal-reads.d.ts`
- `entryPage` · `testing-journal-reads.d.ts`
- `graphLoops` · `testing-loops.d.ts`
- `hearThen` · `testing-graphs.d.ts`
- `materialDigest` · `testing-journal-reads.d.ts`
- `memoryAgentJournalEntriesFixture` · `testing-journal-entries.d.ts`
- `memoryReceivedCommitFixture` · `testing-received-memory.d.ts`
- `reactLoop` · `testing-graphs.d.ts`
- `receivedEntriesOf` · `testing-journal-reads.d.ts`
- `sampleCompactionAdoption` · `testing-compaction.d.ts`
- `sampleCompactionInput` · `testing-compaction.d.ts`
- `sampleReceivedModelAccount` · `testing-journal-samples.d.ts`
- `sampleReceivedModelResult` · `testing-journal-samples.d.ts`
- `sampleReceivedToolAccount` · `testing-journal-samples.d.ts`
- `sampleStartFence` · `testing-journal-samples.d.ts`
- `straightLoop` · `testing-graphs.d.ts`
- `unchosenLoops` · `testing-loops.d.ts`

## 声明文件 `action-qualification.d.ts`

```ts
import type { ActionAdmission } from './passages.ts';
import type { Adoption, DurableEvidence, ExecutionRevision } from './identity.ts';
import type { Reply } from './evaluation.ts';
export type ActionQualificationRequest<P> = Omit<Parameters<ActionAdmission<P>['admit']>[0], 'permissions' | 'decision'>;
export type ActionQualification = Readonly<{
    version: 1;
    request: Omit<ActionQualificationRequest<unknown>, 'principal'>;
    agentDefinition: Adoption;
    revision: ExecutionRevision;
    history: DurableEvidence;
}>;
export interface AgentActionQualification<P> {
    qualify(input: ActionQualificationRequest<P>): Reply<ActionQualification>;
}
```

## 声明文件 `body-contract.d.ts`

```ts
import { type SyncBodyContract, type CategoryDisplay } from '@omne-harness/assets';
export declare const agentDefinitionCategoryDisplay: CategoryDisplay;
export declare function agentBodyContract(): SyncBodyContract;
```

## 声明文件 `call-parts.d.ts`

```ts
import type { InstructionSection } from './definition.ts';
export declare function notInCallsProblem(text: string | undefined, parts: unknown): string | undefined;
export declare function instructionsInCalls(sections: readonly InstructionSection[]): readonly InstructionSection[];
```

## 声明文件 `check.d.ts`

```ts
import { type JsonBudgetName, type JsonLimits } from '@omne-harness/json-text';
import { type SchemaIssue, type SchemaProvider } from '@omne-harness/schema-provider';
import { z } from 'zod';
export declare const adoptionShape: z.ZodObject<{
    owner: z.ZodString;
    name: z.ZodString;
    revision: z.ZodString;
    digest: z.ZodString;
}, z.core.$strict>;
export declare const DECLARATION_LIMITS: JsonLimits;
export declare const RUNTIME_DATA_LIMITS: JsonLimits;
export type Checked<T> = {
    readonly kind: 'valid';
    readonly value: T;
} | {
    readonly kind: 'invalid';
    readonly issues: readonly [
        SchemaIssue,
        ...SchemaIssue[]
    ];
} | {
    readonly kind: 'local-refusal';
    readonly reason: 'executable' | 'malformed' | 'checker-failed' | 'over-limit';
    readonly detail?: string;
};
type Plain = {
    readonly ok: true;
    readonly value: unknown;
} | {
    readonly ok: false;
    readonly reason: 'executable' | 'malformed' | 'over-limit';
    readonly index: number;
    readonly detail?: string;
};
export declare function boundText(name: JsonBudgetName, limits: JsonLimits): string;
export declare function textRefusal(value: unknown, limits?: JsonLimits): {
    readonly reason: 'malformed' | 'over-limit';
    readonly detail?: string;
} | undefined;
export declare function isRecord(value: unknown): value is Record<string, unknown>;
export declare function openCheckDomain(): SchemaProvider;
export declare function closeCheckDomain(provider: SchemaProvider): void;
export declare function copyPlain(value: unknown, limits?: JsonLimits): Plain;
export declare function checkJson<T>(id: string, schema: z.ZodType<T>, value: unknown, domain?: SchemaProvider): Promise<Checked<T>>;
export declare function checkJsonSchema(id: string, document: Readonly<Record<string, unknown>>, value: unknown, limits?: JsonLimits): Promise<Checked<unknown>>;
export {};
```

## 声明文件 `compaction-codec.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import { type Message } from '@omne-harness/message';
import { type CompactionHandoff, type CompactionInput, type CompactionOutcome, type CompactionRequest, type CompactionTaskRef, type CompactionTaskState, type VisibleHistoryEntry } from './compaction.ts';
import type { NeededCompaction } from './loop-record.ts';
import { type StructureFailure } from './identity.ts';
export declare function encodeCompactionRequest(request: CompactionRequest): Outcome<string, StructureFailure>;
export declare function decodeCompactionRequest(text: string): Outcome<CompactionRequest, StructureFailure>;
export declare function compactionHeadValue(input: CompactionInput): Outcome<unknown, StructureFailure>;
export declare function decodeCompactionHead(value: unknown): Outcome<CompactionInput, StructureFailure>;
export declare function decodeCompactionEntry(head: unknown, message: Message, represented: readonly Message[]): Outcome<VisibleHistoryEntry, StructureFailure>;
export declare function encodeCompactionTaskState(state: CompactionTaskState): Outcome<string, StructureFailure>;
export declare function decodeCompactionTaskState(text: string): Outcome<CompactionTaskState, StructureFailure>;
export declare function encodeCompactionTaskRef(ref: CompactionTaskRef): Outcome<string, StructureFailure>;
export declare function decodeCompactionTaskRef(text: string): Outcome<CompactionTaskRef, StructureFailure>;
export declare function decodeCompactionHandoff(text: string): Outcome<CompactionHandoff, StructureFailure>;
export declare function decodeCompactionOutcome(text: string): Outcome<CompactionOutcome, StructureFailure>;
export declare function judgeNeededCompaction(value: unknown): Outcome<NeededCompaction, StructureFailure>;
```

## 声明文件 `compaction-ending.d.ts`

```ts
export type CompactionSource = 'budget' | 'requested' | 'before-rewrite';
export type CompactionEnding = 'adopted' | 'handoff-advised' | 'nothing-to-compact' | 'handoffs-spent' | 'failed' | 'cancelled' | 'unavailable' | 'unknown' | 'adoption-refused';
export type CompactionDisposition = Readonly<{
    next: 'prepare-again' | 'go-on' | 'end-cannot-fit' | 'end-compaction-failed' | 'as-controlled' | 'retry' | 'cancel-then-go-on' | 'recall' | 'record-refusal' | 'record-refusal-then-go-on' | 'end-handed-off';
    note: 'compacted' | 'nothing-to-compact' | 'handoffs-spent' | 'failed' | null;
}>;
export declare function compactionDisposition(source: CompactionSource, ending: CompactionEnding): CompactionDisposition;
```

## 声明文件 `compaction.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import type { CompactionBase, CompactionMessage, Message, MessageId, RecordEntryRef } from '@omne-harness/message';
import type * as M from '@omne-harness/model-contract';
import type { Outcome } from '@omne-harness/operation-result';
import type { Reply } from './evaluation.ts';
import type { Access, ActionId, AgentExecutionId, Adoption, CompactionOperationId, CompactionTaskId, ConsumerRef, ConsumptionId, DurableEvidence } from './identity.ts';
export type CompactionTaskRef = Readonly<{
    authority: string;
    tenant: TenantId;
    task: CompactionTaskId;
    requestDigest: string;
}>;
export declare function compactionGeneration(ref: CompactionTaskIdentity): DurableEvidence;
export type CompactionTaskIdentity = Omit<CompactionTaskRef, 'tenant'>;
export type CompactionProviderBinding = Readonly<{
    authority: string;
    adoption: Adoption;
}>;
export type VisibleHistoryEntry = Readonly<{
    ref: RecordEntryRef;
    sequence: string;
    message: Message;
    sourceCall?: M.ModelCallId;
    delivered?: true;
    represented: readonly M.AssembledModelInput['messages'][number][];
}>;
export type CompactionBaton = Readonly<{
    text: string;
    archive: string | null;
    diagnostic: string;
}>;
export type CompactionHistory = Readonly<{
    source: DurableEvidence;
    origin: RecordEntryRef;
    upper: RecordEntryRef;
    epoch: string;
    base: CompactionBase;
    entries: readonly VisibleHistoryEntry[];
    logOrder: readonly RecordEntryRef[];
    barriers: readonly RecordEntryRef[];
    protected: readonly RecordEntryRef[];
    archive?: string;
    canHandoff?: boolean;
    handoffsSpent?: boolean;
}>;
export type CompactionTarget = Readonly<{
    profile: Extract<M.ProfileResolution<'llm'>, {
        kind: 'resolved';
    }> & Readonly<{
        selectable: true;
    }>;
    parameters: readonly M.Parameter[];
    representation: Adoption;
    measurement: Adoption;
    goals: readonly Readonly<{
        metric: M.LimitMetric | 'context-tokens' | 'input-tokens';
        relation: 'less-than' | 'at-most';
        limit: string;
    }>[];
}>;
export type CompactionFrame = Readonly<{
    system: M.AssembledModelInput['system'];
    tools: M.AssembledModelInput['tools'];
}>;
export type CompactionContinues = Readonly<{
    call: M.ModelCallId;
    change: M.AssembledModelInput['change'];
}>;
export type CompactionInput = Readonly<{
    outputMessageId: MessageId;
    history: CompactionHistory;
    frame: CompactionFrame;
    target: CompactionTarget;
    continues?: CompactionContinues;
}>;
export type CompactionInputRef = Readonly<{
    source: DurableEvidence;
    schema: Adoption;
    digest: string;
}>;
export interface CompactionInputReader<P> {
    read(input: Access<P> & Readonly<{
        reference: CompactionInputRef;
    }>): Reply<CompactionInput>;
}
export interface CompactionInputStore<P> extends CompactionInputReader<P> {
    freeze(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        preparation: ActionId;
        value: Omit<CompactionInput, 'outputMessageId'>;
    }>): Reply<CompactionInputRef>;
}
export type CompactionRequest = Readonly<{
    ref: CompactionTaskRef;
    provider: Adoption;
    consumer: ConsumerRef;
    preparation: ActionId;
    input: CompactionInputRef;
}>;
export declare function compactionRequestText(request: Omit<CompactionRequest, 'ref'> & Readonly<{
    ref: Omit<CompactionTaskRef, 'requestDigest'>;
}>): string;
export declare function coverablePrefix(history: CompactionHistory): readonly RecordEntryRef[];
export declare const COMPACTION_FAILURES: readonly [
    'execution-failed',
    'execution-limit',
    'invalid-output',
    'source-lost'
];
export type CompactionOutcome = Readonly<{
    kind: 'completed';
    message: CompactionMessage;
}> | Readonly<{
    kind: 'handoff-advised';
    baton: CompactionBaton;
    diagnostic: string;
}> | Readonly<{
    kind: 'cannot-fit';
    reason: 'protected-floor' | 'after-compaction' | 'handoffs-spent';
    diagnostic: string;
}> | Readonly<{
    kind: 'failed';
    reason: (typeof COMPACTION_FAILURES)[number];
    diagnostic: string;
}> | Readonly<{
    kind: 'cancelled';
    operation: CompactionOperationId;
}>;
export type CompactionResultIdentity = Readonly<{
    version: string;
    evidence: DurableEvidence;
    digest: string;
}>;
export type CompactionPhysicalSettlement = 'pending' | 'settled' | 'unknown';
export type CompactionTaskState = Readonly<{
    ref: CompactionTaskRef;
    revision: string;
    physical: CompactionPhysicalSettlement;
}> & (Readonly<{
    phase: 'pending';
    knowledge: 'accepted' | 'uncertain';
}> | Readonly<{
    phase: 'terminal';
    result: CompactionResultIdentity;
    outcome: CompactionOutcome;
    custody: 'provider';
}> | Readonly<{
    phase: 'handed-off';
    result: CompactionResultIdentity;
    receipt: DurableEvidence;
}>);
export type CompactionFailure = Readonly<{
    kind: 'denied';
    action: string;
}> | Readonly<{
    kind: 'invalid';
    field: string;
    reason: string;
}> | Readonly<{
    kind: 'unsupported';
    field: string;
    provider: Adoption;
}> | Readonly<{
    kind: 'capacity';
    diagnostic: string;
}> | Readonly<{
    kind: 'unavailable';
    dependency: string;
    diagnostic: string;
}> | Readonly<{
    kind: 'unknown';
    ref: CompactionTaskRef;
}> | Readonly<{
    kind: 'commit-unknown';
    ref: CompactionTaskRef;
    operation: string;
}> | Readonly<{
    kind: 'conflict';
    ref: CompactionTaskRef;
}> | Readonly<{
    kind: 'not-terminal';
}> | Readonly<{
    kind: 'not-found';
}> | Readonly<{
    kind: 'handoff-invalid';
    reason: string;
}>;
export type CompactionReply<T> = Promise<Outcome<T, CompactionFailure>>;
export type CompactionHandoff = Readonly<{
    consumer: ConsumerRef;
}> & (Readonly<{
    kind: 'retained';
    custody: DurableEvidence;
}> | Readonly<{
    kind: 'processed';
    disposition: 'adopted' | 'handed-off' | 'excluded' | 'failed';
    completion: DurableEvidence;
}>);
export interface ContextCompaction<P> {
    settled(input: Access<P> & Readonly<{
        ref: CompactionTaskRef;
    }>): Promise<void>;
    admit(input: Access<P> & Readonly<{
        request: CompactionRequest;
    }>): CompactionReply<CompactionTaskState>;
    inspect(input: Access<P> & Readonly<{
        ref: CompactionTaskRef;
    }>): CompactionReply<Readonly<{
        kind: 'found';
        state: CompactionTaskState;
    }> | Readonly<{
        kind: 'missing';
    }>>;
    cancel(input: Access<P> & Readonly<{
        ref: CompactionTaskRef;
        operation: CompactionOperationId;
    }>): CompactionReply<CompactionTaskState>;
    acknowledge(input: Access<P> & Readonly<{
        ref: CompactionTaskRef;
        operation: CompactionOperationId;
        result: CompactionResultIdentity;
        handoff: CompactionHandoff;
    }>): CompactionReply<Readonly<{
        ref: CompactionTaskRef;
        result: CompactionResultIdentity;
        receipt: DurableEvidence;
    }>>;
}
export type PreparedCompactionCommit = Readonly<{
    preparation: ActionId;
    task: CompactionTaskIdentity;
    consumption: ConsumptionId;
    result: CompactionResultIdentity;
    received: DurableEvidence;
    message: CompactionMessage;
    history: DurableEvidence;
    epoch: string;
    admission: DurableEvidence;
}>;
```

## 声明文件 `definition.d.ts`

```ts
import type { PermissionUpperBound } from '@omne-harness/permissions';
import type { DefaultModel, Inheritance } from './inheritance.ts';
import type { LetThroughRequest } from './let-through.ts';
export declare const ATTRIBUTE_ITEMS: readonly [
    'first_token_wait_limit',
    'post_first_token_stall_limit',
    'model'
];
export type AttributeItem = (typeof ATTRIBUTE_ITEMS)[number];
export type CapabilityRef = {
    readonly category: string;
    readonly name: string;
};
export type AssetReference = {
    readonly capability: CapabilityRef;
    readonly resident?: boolean;
    readonly optional?: boolean;
};
export type AttributeDeclaration = {
    readonly item: AttributeItem;
};
export type InstructionSection = {
    readonly id: string;
    readonly text: string;
    readonly notInCalls?: readonly string[];
};
export declare const INSTRUCTION_LIMITS: Readonly<{
    maxSections: 32;
    maxSectionBytes: 10000;
    idPattern: RegExp;
}>;
export declare const AGENT_TYPES: readonly [
    'master',
    'non-master'
];
export type AgentType = (typeof AGENT_TYPES)[number];
export declare const SUMMARY_LIMITS: Readonly<{
    maxBytes: 1000;
}>;
export type AgentDefinition = {
    readonly category: 'AgentDefinition';
    readonly name: string;
    readonly type: AgentType;
    readonly summary: string;
    readonly references: readonly AssetReference[];
    readonly attributes: readonly AttributeDeclaration[];
    readonly instructions?: readonly InstructionSection[];
    readonly permissionBounds?: readonly PermissionUpperBound[];
    readonly letThrough?: readonly LetThroughRequest[];
    readonly defaultLoop?: string;
    readonly allowedLoops?: readonly string[];
    readonly defaultModel?: DefaultModel;
    readonly inherit?: Inheritance;
};
export type AgentDefinitionListing = Readonly<{
    name: string;
    type: AgentType;
    summary: string;
}>;
export declare function definitionListing(definition: AgentDefinition): AgentDefinitionListing;
export declare function attributeItem(text: string | undefined): AttributeItem | undefined;
```

## 声明文件 `effect.d.ts`

```ts
import type { AssetStanding, ImpactLine, PlacedLine } from '@omne-harness/assets';
import type { AgentDefinition } from './definition.ts';
export type ResidentTool = Readonly<{
    name: string;
    there: boolean | null;
    category?: string;
    optional?: true;
    why?: string;
    point?: string;
}>;
export type DefinitionFacts = Readonly<{
    name: string;
    official: boolean;
    refused: string | null;
    type: AgentDefinition['type'];
    residents: readonly ResidentTool[];
    inert: readonly string[];
}>;
type DefinitionTold<Line> = Readonly<{
    lines: readonly Line[];
    advice: string | null;
}>;
export declare function definitionImpact(point: string, toolPoint: string, facts: DefinitionFacts): DefinitionTold<ImpactLine>;
export declare function definitionPlaces(point: string, toolPoint: string, standing: AssetStanding | undefined, facts: DefinitionFacts): Readonly<{
    places: readonly PlacedLine[];
    advice: string | null;
}>;
export {};
```

## 声明文件 `evaluation.d.ts`

```ts
import type { CompactionTaskIdentity } from './compaction.ts';
import type { Outcome } from '@omne-harness/operation-result';
import type { ToolCallPart } from '@omne-harness/message';
import type * as M from '@omne-harness/model-contract';
import type * as T from '@omne-harness/tool-contract';
import type { Adoption, ActionBatchId, ActionId, AgentInstant, AgentOperationId, CardRoundId, ConsumerRef, ConsumptionId, DurableEvidence, InputBatchId, InputId, PassageId, ReplyAdmissionPageCursor, ReplyAdmissionSequence, StepId } from './identity.ts';
import type { JsonValue } from '@omne-harness/json-text';
import type { HandoffReference, MessageSource } from './passages.ts';
export type ProducedResult = Readonly<{
    producer: Readonly<{
        kind: 'model';
        call: M.ModelCallId;
    }> | Readonly<{
        kind: 'tool';
        call: T.ToolCallId;
    }> | Readonly<{
        kind: 'compaction';
        task: CompactionTaskIdentity;
    }>;
    version: string;
    delivery: string | null;
    source: DurableEvidence;
}>;
export type InputBatch = Readonly<{
    id: InputBatchId;
    watermark: DurableEvidence;
    ordered: readonly InputId[];
}>;
export type ProgressionDirective = Readonly<{
    kind: 'evaluate-completion';
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'continue';
    basis: DurableEvidence;
}>;
export type Waiting = Readonly<{
    kind: 'producer';
    pending: PendingCall;
}> | Readonly<{
    kind: 'human';
    passage: PassageId;
    cards: readonly DurableEvidence[];
}> | Readonly<{
    kind: 'dependency';
    owner: string;
    position: string;
}>;
export type AgentConclusion = Readonly<{
    kind: 'complete';
}> | Readonly<{
    kind: 'fail' | 'cancelled';
    cause: DurableEvidence;
}>;
export type FailureCandidate = Readonly<{
    step: StepId | null;
    at: AgentInstant;
    source: DurableEvidence;
}> & (Readonly<{
    kind: 'node-failed';
    node: string;
    category: 'exception' | 'invariant' | 'unsupported-path' | 'rejected';
    failureKind: Failure['kind'];
    diagnostic?: string;
}> | Readonly<{
    kind: 'cannot-fit';
    reason: 'fixed' | 'protected-floor' | 'after-compaction' | 'handoffs-spent';
    context: DurableEvidence;
    veto?: DurableEvidence;
    rejection?: DurableEvidence;
    task?: CompactionTaskIdentity;
}> | Readonly<{
    kind: 'compaction-invalid';
    task: CompactionTaskIdentity;
    transition?: DurableEvidence;
}> | Readonly<{
    kind: 'compaction-failed';
    task: CompactionTaskIdentity;
    reason: string;
    diagnostic: string;
}> | Readonly<{
    kind: 'request-rejected';
    failure: Extract<Failure, {
        kind: 'invalid';
    }>;
    model: DurableEvidence;
    selection: DurableEvidence;
}> | Readonly<{
    kind: 'no-reply';
    call: M.ModelCallId;
    result: ProducedResult;
    fault?: M.ModelFault;
}> | Readonly<{
    kind: 'model-refused';
    call: M.ModelCallId;
    failure: Extract<M.ModelFailure, {
        kind: 'denied' | 'invalid' | 'unsupported' | 'capacity';
    }>;
}> | Readonly<{
    kind: 'message-rejected';
    from: MessageSource;
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'extension-stop';
    passage: PassageId;
    reason: string;
}> | Readonly<{
    kind: 'guard';
    level: 3;
    basis: DurableEvidence;
}>);
export type Failure = Readonly<{
    kind: 'denied';
    action: string;
}> | Readonly<{
    kind: 'invalid';
    field: string;
    reason: string;
    rejected?: Readonly<{
        input: InputId;
        evidence: DurableEvidence;
    }>;
    disclosed?: string;
}> | Readonly<{
    kind: 'unavailable';
    owner: string;
    diagnostic: string;
    disclosed?: string;
}> | Readonly<{
    kind: 'stale-advance' | 'not-ready' | 'terminal' | 'busy' | 'changed' | 'unsupported' | 'reclaimed';
}> | Readonly<{
    kind: 'commit-unknown';
    operation: AgentOperationId;
}> | Readonly<{
    kind: 'conflict';
    operation: AgentOperationId;
}>;
export type Reply<A> = Promise<Outcome<A, Failure>>;
export type ModelPurpose = 'main' | 'extension';
export type ToolAcceptance = 'accepted' | 'unknown';
type PendingCommon = Readonly<{
    action: ActionId;
    consumption: ConsumptionId;
    position: ConsumerRef;
    fixed: DurableEvidence;
}>;
export type PendingCall = PendingCommon & (Readonly<{
    kind: 'model';
    reference: M.ModelInvocationRef;
    purpose: ModelPurpose | 'live' | 'named';
}> | (Readonly<{
    kind: 'tool';
    purpose: 'action';
    call?: never;
    admission?: never;
    slot?: string;
}> & (Readonly<{
    association: 'intent';
    reference?: never;
    acceptance?: never;
}> | Readonly<{
    association: 'associated';
    reference: T.ToolInvocationRef;
    acceptance: ToolAcceptance;
}>)));
export type ActionJudgment = Readonly<{
    kind: 'pending';
    passage: PassageId;
}> | Readonly<{
    kind: 'waiting';
    passage: PassageId;
    cards: readonly DurableEvidence[];
}> | Readonly<{
    kind: 'denied';
    evidence: DurableEvidence;
    answer?: DurableEvidence;
    notice?: string;
}> | Readonly<{
    kind: 'allowed';
    evidence: DurableEvidence;
    request: DurableEvidence;
    notice?: string;
    concurrent?: true;
}>;
export type ActionToolCall = ToolCallPart;
export type Action = Readonly<{
    id: ActionId;
    original: Readonly<{
        callId: string;
    }>;
    effectiveArguments: string;
    judgment: ActionJudgment;
    call: PendingCall | null;
}>;
export type ActionBarrier = Readonly<{
    kind: 'closed';
    judging: readonly ActionId[];
    asked: readonly Readonly<{
        action: ActionId;
        passage: PassageId;
        round: CardRoundId;
    }>[];
}> | Readonly<{
    kind: 'open';
    evidence: DurableEvidence;
    approved: readonly [
        ActionId,
        ...ActionId[]
    ];
}> | Readonly<{
    kind: 'all-denied';
    evidence: DurableEvidence;
}>;
export type ActionSlot = Readonly<{
    action: ActionId;
    each: readonly PassageId[] | null;
    candidateDigest: string | null;
    handoff: HandoffReference | null;
}> & (Readonly<{
    kind: 'denied';
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'dispatched';
}> | Readonly<{
    kind: 'result';
    result: ProducedResult;
    terminal: T.ToolTerminal;
    custody: DurableEvidence;
    completion: DurableEvidence | null;
}> | Readonly<{
    kind: 'background';
    placeholder: ProducedResult;
    confirmation: DurableEvidence;
}>);
export type ActionBatch = Readonly<{
    id: ActionBatchId;
    source: ProducedResult;
    actions: readonly Action[];
    barrier: ActionBarrier;
    slots: readonly ActionSlot[];
    beforePass: readonly PassageId[] | null;
    batchPass: readonly PassageId[] | null;
}>;
export type ModelReplyAdmission = Readonly<{
    step: StepId;
    action: ActionId;
    call: M.ModelCallId;
    resultVersion: string;
    decision: 'admitted' | 'rejected';
    source: DurableEvidence;
}>;
export type ReplyAdmissionPrefix = Readonly<{
    sequence: ReplyAdmissionSequence;
    basis: DurableEvidence;
}>;
export type ReplyAdmissionProjection = Readonly<{
    through: DurableEvidence;
    rule: Adoption;
    lastAdmission: DurableEvidence | null;
    consecutiveDenials: string;
    totalDenials: string;
    prefix: ReplyAdmissionPrefix;
}>;
export type ReplyAdmissionFrom = Readonly<{
    kind: 'origin';
}> | Readonly<{
    kind: 'prefix';
    prefix: ReplyAdmissionPrefix;
}>;
export type ReplyAdmissionItem = Readonly<{
    sequence: ReplyAdmissionSequence;
    fact: ModelReplyAdmission;
    publication: DurableEvidence;
}>;
export type ReplyAdmissionPageTail = Readonly<{
    kind: 'more';
    next: ReplyAdmissionPageCursor;
}> | Readonly<{
    kind: 'complete';
}>;
export type ReplyAdmissionGapReason = 'retention' | 'missing-fact' | 'missing-basis' | 'range-unavailable';
export type ReplyAdmissionPage = Readonly<{
    kind: 'page';
    through: DurableEvidence;
    start: ReplyAdmissionPrefix;
    end: ReplyAdmissionPrefix;
    items: readonly ReplyAdmissionItem[];
    tail: ReplyAdmissionPageTail;
}> | Readonly<{
    kind: 'gap';
    reason: ReplyAdmissionGapReason;
    recovery: DurableEvidence;
}>;
export type ReplyAdmissionRead = Readonly<{
    kind: 'unverified';
}> | Readonly<{
    kind: 'verified';
    prefix: ReplyAdmissionPrefix;
}>;
export type GuardLevel = 0 | 1 | 2 | 3;
export type GuardFact = Readonly<{
    level: GuardLevel;
    policy: Adoption;
    through: DurableEvidence;
    basis: DurableEvidence;
    passage: PassageId;
    at: AgentInstant;
}>;
export type AdoptedRequest = Readonly<{
    reference: M.ModelInvocationRef;
    fixed: DurableEvidence;
    schema: Adoption;
    record: JsonValue;
}>;
export type VoidedIntent = Readonly<{
    kind: 'model';
    step: StepId;
    action: ActionId;
    reference: M.ModelInvocationRef;
    cause: 'not-accepted' | 'lost';
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'tool';
    step: StepId;
    action: ActionId;
    reference?: never;
    cause: 'not-accepted';
    basis: DurableEvidence;
}>;
export type RuntimeConditions = Readonly<{
    source: DurableEvidence;
    configuration: Adoption;
    progression: ProgressionDirective;
    model: Adoption;
    context: DurableEvidence;
    bindings: readonly Adoption[];
    segments?: readonly ResidentSegmentText[];
    compactionRequested?: true;
}>;
export type ResidentSegmentText = Readonly<{
    key: string;
    text: string;
}>;
export type ProducerDecisionView = Readonly<{
    kind: 'unresolved';
    pending: PendingCall;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'model-active';
    pending: Extract<PendingCall, {
        kind: 'model';
    }>;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'model-settled';
    pending: Extract<PendingCall, {
        kind: 'model';
    }>;
    result: ProducedResult;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'tool-active';
    pending: Extract<PendingCall, {
        kind: 'tool';
        association: 'associated';
    }>;
    source: DurableEvidence;
    waiting: 'none' | 'external' | 'human';
    supportedControls: readonly ('interrupt' | 'background')[];
}> | Readonly<{
    kind: 'tool-result';
    pending: Extract<PendingCall, {
        kind: 'tool';
        association: 'associated';
    }>;
    result: ProducedResult;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'tool-background';
    pending: Extract<PendingCall, {
        kind: 'tool';
        association: 'associated';
    }>;
    placeholder: ProducedResult;
    confirmation: DurableEvidence;
    source: DurableEvidence;
}>;
export type AdvancementFact = Readonly<{
    kind: 'current' | 'stopping' | 'ended' | 'superseded';
    source: DurableEvidence;
}>;
export {};
```

## 声明文件 `execution.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { CompactionTaskIdentity } from './compaction.ts';
import type * as M from '@omne-harness/model-contract';
import type { Outcome } from '@omne-harness/operation-result';
import type * as T from '@omne-harness/tool-contract';
import type { AgentDefinition } from './definition.ts';
import type { AgentConclusion, Failure, InputBatch, ProducedResult, Reply, Waiting } from './evaluation.ts';
import type { EnabledExtension } from './passages.ts';
import type { LoopAttendance } from './loop-unattended.ts';
import type { LoopCallAnswer, LoopClosing, LoopData } from './loop-record-shape.ts';
import type { Access, Adoption, AgentExecutionId, AgentInstanceId, AgentInstant, AgentOperationId, AgentRegistrationId, Authority, ConsumptionId, DurableEvidence, ExecutionAttachmentId, ExecutionRevision, InputId, PassageId } from './identity.ts';
import type { AgentJournalEntry } from './receiving.ts';
import type { LoopStandingObservation } from './loop-standing.ts';
export type ExecutionState = Readonly<{
    kind: 'reconciling' | 'advancing';
}> | Readonly<{
    kind: 'waiting';
    waits: readonly Waiting[];
}> | Readonly<{
    kind: 'suspended';
    handoff: DurableEvidence;
}> | Readonly<{
    kind: 'ended';
    conclusion: AgentConclusion;
    disposition: DurableEvidence;
}>;
export type ExecutionStatusSnapshot = Readonly<{
    execution: AgentExecutionId;
    revision: ExecutionRevision;
    state: ExecutionState;
    history: DurableEvidence;
    executionAttachment: Authority | null;
    definition: Adoption;
}>;
export type AgentState = Readonly<{
    kind: 'idle';
    instance: AgentInstanceId;
}> | Readonly<{
    kind: 'reserved';
    instance: AgentInstanceId;
}> | Readonly<{
    kind: 'occupied';
    instance: AgentInstanceId;
    execution: AgentExecutionId;
    executionAttachment: ExecutionAttachmentId;
}> | Readonly<{
    kind: 'draining';
    instance: AgentInstanceId;
    unresolved: readonly AgentExecutionId[];
}> | Readonly<{
    kind: 'disposed';
    instance: AgentInstanceId;
}>;
export type AcceptedInput = Readonly<{
    id: InputId;
    content: Message;
    source: DurableEvidence | null;
    priority: 'ordinary' | 'urgent';
}>;
export type InitialInputs = readonly [
    AcceptedInput,
    ...AcceptedInput[]
];
export type TerminalObservation = Readonly<{
    terminal: DurableEvidence;
    passage: PassageId;
    implementation: Adoption;
    observed: DurableEvidence | null;
}>;
export type ExecutionControl = Readonly<{
    kind: 'interrupt-model';
    call: M.ModelCallId;
    reason: DurableEvidence;
}> | Readonly<{
    kind: 'interrupt-tool' | 'background-tool' | 'release-tool';
    call: T.ToolCallId;
    reason: DurableEvidence;
}> | Readonly<{
    kind: 'withdraw-tool';
    call: T.ToolCallId;
    reason: DurableEvidence;
    reach?: 'all';
}> | Readonly<{
    kind: 'cancel';
    reason: DurableEvidence;
}> | Readonly<{
    kind: 'suspend';
    reason: DurableEvidence;
}>;
export type ControlStage = 'accepted' | 'intent-established' | 'qualification-revoked' | 'producer-confirmed' | 'physically-stopped' | 'duty-released';
export type ControlStageFact = Readonly<{
    state: 'reached' | 'unresolved';
    source: DurableEvidence;
}>;
type ToolControl = Extract<ExecutionControl, {
    call: T.ToolCallId;
}>;
type ModelControl = Extract<ExecutionControl, {
    kind: 'interrupt-model';
}>;
export type ControlRecord = Readonly<{
    operation: AgentOperationId;
    stages: Readonly<{
        accepted: ControlStageFact;
    } & Partial<Record<Exclude<ControlStage, 'accepted'>, ControlStageFact>>>;
}> & (Readonly<{
    command: ToolControl;
    modelInvocation?: never;
    toolInvocation: T.ToolInvocationRef;
    toolOperation: T.ToolOperationRef | null;
}> | Readonly<{
    command: ModelControl;
    modelInvocation: M.ModelInvocationRef;
    toolInvocation?: never;
    toolOperation?: never;
}> | Readonly<{
    command: Exclude<ExecutionControl, ToolControl | ModelControl>;
    modelInvocation?: never;
    toolInvocation?: never;
    toolOperation?: never;
}>);
export type ResultResponsibility = Readonly<{
    result: ProducedResult;
    consumption: ConsumptionId;
    custody: DurableEvidence | null;
    completion: DurableEvidence | null;
    release: Readonly<{
        kind: 'pending';
    }> | Readonly<{
        kind: 'confirmed';
        receipt: DurableEvidence;
    }>;
}>;
export type ExecutionMutation<P> = Access<P> & Readonly<{
    execution: AgentExecutionId;
    operation: AgentOperationId;
}>;
export type CommandReceipt = Readonly<{
    operation: AgentOperationId;
    execution: AgentExecutionId;
    revision: ExecutionRevision;
    evidence: DurableEvidence;
    state: 'accepted' | 'applied' | 'unresolved';
}>;
export type AgentEventBody = Readonly<{
    kind: 'input-taken';
    batch: InputBatch;
    before?: LoopData;
}> | Readonly<{
    kind: 'message';
    message: Message;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'producer';
    result: ProducedResult;
    consumption: ConsumptionId;
}> | Readonly<{
    kind: 'entry';
    entry: AgentJournalEntry;
}> | Readonly<{
    kind: 'waiting';
    waits: readonly Waiting[];
}> | Readonly<{
    kind: 'control';
    operation: AgentOperationId;
    stage: ControlStage;
    state: 'reached' | 'unresolved';
    source: DurableEvidence;
}> | Readonly<{
    kind: 'ended';
    conclusion: AgentConclusion;
    disposition: DurableEvidence;
}> | Readonly<{
    kind: 'voided';
    consumption: ConsumptionId;
    cause: 'not-accepted' | 'lost';
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'unassociated';
    consumption: ConsumptionId;
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'call-recorded';
    call: number;
    node: string;
    request: LoopData;
    answer: LoopCallAnswer;
}>;
export type AgentEvent = Readonly<{
    execution: AgentExecutionId;
    sequence: string;
    executionAttachment: ExecutionAttachmentId;
    schema: Adoption;
    cause: DurableEvidence;
    body: AgentEventBody;
}>;
export type EventPage = Readonly<{
    kind: 'page';
    events: readonly AgentEvent[];
    next: string;
    caughtUp: boolean;
}> | Readonly<{
    kind: 'gap';
    retainedFrom: string;
    recovery: DurableEvidence;
}>;
export interface AgentExecutionInput<P> {
    submit(input: ExecutionMutation<P> & Readonly<{
        value: AcceptedInput;
    }>): Reply<CommandReceipt>;
}
export interface AgentExecutionControl<P> {
    control(input: ExecutionMutation<P> & Readonly<{
        command: ExecutionControl;
    }>): Reply<CommandReceipt>;
}
export interface AgentExecutionEvents<P> {
    read(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        after: string | null;
        limit: number;
    }>): Reply<EventPage>;
    events(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        after: string | null;
        signal: AbortSignal;
    }>): AsyncIterable<Outcome<EventPage, Failure>>;
    acknowledge(input: ExecutionMutation<P> & Readonly<{
        through: string;
        receipt: DurableEvidence | null;
    }>): Reply<CommandReceipt>;
}
export interface AgentExecutionHandle<P> {
    readonly execution: AgentExecutionId;
    readonly input: AgentExecutionInput<P>;
    readonly control: AgentExecutionControl<P>;
    readonly output: AgentExecutionEvents<P>;
}
export interface AgentRuntime<P> {
    readonly instance: AgentInstanceId;
    invoke(input: ExecutionMutation<P> & Readonly<{
        initial: InitialInputs;
        grant: DurableEvidence | null;
        attendance: LoopAttendance;
        closing?: LoopClosing;
    }>): Reply<AgentExecutionHandle<P>>;
    resume(input: ExecutionMutation<P> & Readonly<{
        recovery: DurableEvidence;
        grant: DurableEvidence | null;
    }>): Reply<AgentExecutionHandle<P>>;
    close(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
    }>): Reply<Readonly<{
        kind: 'settled' | 'closing';
    }>>;
}
export type AgentObservation = Readonly<{
    kind: 'state';
    value: AgentState;
}> | Readonly<{
    kind: 'ended';
    reason: 'closed' | 'denied' | 'retired' | 'unavailable';
}>;
export interface AgentHandle<P> {
    readonly instance: AgentInstanceId;
    observe(input: Access<P> & Readonly<{
        signal: AbortSignal;
    }>): AsyncIterable<AgentObservation>;
    standing?(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        signal: AbortSignal;
    }>): AsyncIterable<LoopStandingObservation>;
}
export interface AgentDirectory<P> {
    resolve(input: Access<P> & Readonly<{
        instance: AgentInstanceId;
    }>): Reply<AgentRuntime<P>>;
    connect(input: Access<P> & Readonly<{
        instance: AgentInstanceId;
    }>): Reply<Readonly<{
        kind: 'live';
        handle: AgentHandle<P>;
    }> | Readonly<{
        kind: 'no-live-route';
    }>>;
}
export interface AgentExecutionRecovery<P> {
    query(input: ExecutionMutation<P>): Reply<Readonly<{
        kind: 'committed';
        receipt: CommandReceipt;
    }> | Readonly<{
        kind: 'rejected';
        failure: Extract<Failure, {
            kind: 'conflict';
        }>;
        audit: DurableEvidence;
        revision: ExecutionRevision;
    }> | Readonly<{
        kind: 'excluded';
        evidence: DurableEvidence;
    }> | Readonly<{
        kind: 'unknown';
    }>>;
    status(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
    }>): Reply<ExecutionStatusSnapshot>;
    reconcile(input: ExecutionMutation<P>): Reply<Readonly<{
        remaining: readonly ConsumptionId[];
        evidence: DurableEvidence;
    }>>;
    detach(input: ExecutionMutation<P> & Readonly<{
        authority: Authority;
        reason: DurableEvidence;
    }>): Reply<DurableEvidence>;
    handOver(input: ExecutionMutation<P> & Readonly<{
        authority: Authority;
        reason: DurableEvidence;
    }>): Reply<DurableEvidence>;
    contact(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        authority: Authority;
    }>): Reply<Readonly<{
        kind: 'live';
    }> | Readonly<{
        kind: 'lost';
        evidence: DurableEvidence;
    }> | Readonly<{
        kind: 'unknown';
    }>>;
}
export interface AgentAdoptions<P> {
    resolve(input: Access<P> & Readonly<{
        adoption: Adoption;
    }>): Reply<Readonly<{
        definition: AgentDefinition;
    }>>;
    named?(input: Access<P> & Readonly<{
        adoption: Adoption;
    }>): Reply<readonly EnabledExtension[]>;
}
export type RegistrationState = 'published' | 'withdrawing' | 'withdrawn';
export type Registration = Readonly<{
    registration: AgentRegistrationId;
    state: RegistrationState;
}>;
export interface AgentRegistrationHandle<P> {
    readonly instance: AgentInstanceId;
    report(input: Readonly<{
        state: AgentState;
    }>): void;
    withdraw(input: Access<P> & Readonly<{
        operation: AgentOperationId;
        reason: DurableEvidence;
    }>): Reply<Registration | null>;
}
export interface AgentInstanceHost<P> {
    reserve(input: Access<P> & Readonly<{
        operation: AgentOperationId;
        scope: DurableEvidence;
        definition: Adoption;
    }>): Reply<Readonly<{
        instance: AgentInstanceId;
        registration: AgentRegistrationHandle<P>;
    }>>;
    publish(input: Access<P> & Readonly<{
        operation: AgentOperationId;
        instance: AgentInstanceId;
        scope: DurableEvidence;
        state: AgentState;
    }>): Reply<Registration>;
    withdraw(input: Access<P> & Readonly<{
        operation: AgentOperationId;
        instance: AgentInstanceId;
        registration: AgentRegistrationId;
    }>): Reply<Registration>;
    readonly directory: AgentDirectory<P>;
}
export type QuiesceResult = Readonly<{
    kind: 'drained' | 'unresolved';
    remaining: readonly AgentExecutionId[];
    evidence: DurableEvidence;
}>;
export interface AgentRuntimeControl<P> {
    quiesce(input: Access<P> & Readonly<{
        operation: AgentOperationId;
        reason: DurableEvidence;
    }>): Reply<QuiesceResult>;
    handOver(input: ExecutionMutation<P> & Readonly<{
        reason: DurableEvidence;
    }>): Reply<DurableEvidence>;
}
export type AgentAccessOperation = 'invoke' | 'resume' | 'submit' | 'control' | 'read' | 'events' | 'acknowledge' | 'takeover' | 'observe' | 'resolve' | 'connect' | 'reserve' | 'publish' | 'withdraw' | 'quiesce' | 'query' | 'load' | 'reconcile' | 'detach' | 'record-terminal-observation' | 'receive-result' | 'read-message-handoff' | 'record-message-handoff' | 'exclude-message-handoff' | 'settle' | 'migrate-cancellation' | 'compaction.admit' | 'compaction.inspect' | 'compaction.cancel' | 'compaction.acknowledge';
export type AgentAccessTarget = Readonly<{
    kind: 'scope';
    scope: DurableEvidence;
    definition: Adoption;
}> | Readonly<{
    kind: 'instance';
    instance: AgentInstanceId;
}> | Readonly<{
    kind: 'execution';
    execution: AgentExecutionId;
}> | Readonly<{
    kind: 'input-entry';
    execution: AgentExecutionId;
    operation: AgentOperationId;
}> | Readonly<{
    kind: 'compaction';
    task: CompactionTaskIdentity;
}>;
export type AgentAccessDecision = Readonly<{
    kind: 'allowed';
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'denied';
}> | Readonly<{
    kind: 'unavailable';
    diagnostic: string;
}>;
export interface AgentAccessCheck<P> {
    check(input: Readonly<{
        access: Access<P>;
        operation: AgentAccessOperation;
        target: AgentAccessTarget;
    }>): Promise<AgentAccessDecision>;
}
export interface CacheWarmth<P> {
    wish(input: Access<P>): Reply<Readonly<{
        runningMs: number;
        idleMs: number;
    }>>;
}
export interface AgentClock {
    now(): Reply<AgentInstant>;
    waitUntil(instant: AgentInstant, signal: AbortSignal): Reply<'elapsed' | 'cancelled'>;
}
export {};
```

## 声明文件 `extensions.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
import type { Message } from '@omne-harness/message';
import type * as M from '@omne-harness/model-contract';
import type { ActionId, Adoption, AgentExecutionId, AgentInstant, CardRoundId, DurableEvidence, PassageId, UtcInstantText } from './identity.ts';
import type { AgentPoint, LoopData } from './loop-record.ts';
import type { CardAnswer, CardRemark, Subject } from './passages.ts';
export type LoopPointPosition = `${string}.${string}`;
export type ExtensionPosition = AgentPoint | LoopPointPosition;
export type Dimension = Readonly<{
    ending: 'complete_reply' | 'failure';
}> | Readonly<{
    scope: 'each' | 'batch';
}>;
export declare const POWERS: readonly [
    'observe',
    'rewrite',
    'veto'
];
export type Power = (typeof POWERS)[number];
export type ErrorPolicy = 'ignore' | 'record' | 'treat_as_veto';
export type UnavailabilityPolicy = 'skip' | 'veto';
export type ExtensionImplementationDeclaration = Readonly<{
    kind: 'builtin';
    builtinName: string;
}> | Readonly<{
    kind: 'command';
    interpreter: string;
    entry: string;
    timeout: string;
}>;
export type NeedDeclaration = Readonly<{
    name: string;
    schema: Adoption;
    required: boolean;
}>;
export type LoopExtensionDeclaration<Where extends ExtensionPosition = AgentPoint> = Readonly<{
    name: string;
    position: Where;
    dimension?: Dimension;
    power: Power;
    needs?: readonly [
        NeedDeclaration,
        ...NeedDeclaration[]
    ];
    implementation: ExtensionImplementationDeclaration;
    onError?: ErrorPolicy;
    unavailability?: UnavailabilityPolicy;
    onlyWhereNamed?: true;
}>;
export declare const ACTION_ADMISSION_DECLARATION: LoopExtensionDeclaration;
export declare const ACTION_ADMISSION_IMPLEMENTATION: Adoption;
export type MemberAct = Readonly<{
    key: string;
    use: 'run' | 'judge';
    tool: string;
    arguments: LoopData;
    withinMs?: number;
}>;
export type MemberActEnd = Readonly<{
    kind: 'allowed';
}> | Readonly<{
    kind: 'denied';
    reason: string;
}> | Readonly<{
    kind: 'ran';
    ok: boolean;
    text: string;
    data: LoopData;
    brief: string | null;
    refused?: true;
    withdrawn?: true;
}> | Readonly<{
    kind: 'no-result';
    reason: string;
}>;
export type MemberActed = Readonly<{
    act: MemberAct;
    end: MemberActEnd;
}>;
export type ExtensionInput = Readonly<{
    position: AgentPoint;
    dimension?: Dimension;
    subject: Subject;
    earlier: readonly Conclusion[];
    execution: AgentExecutionId;
    passage: PassageId;
    acted?: readonly MemberActed[];
}>;
export type LoopPointObject = Readonly<{
    [key: string]: unknown;
}>;
export type LoopPointOutput = Readonly<{
    kind: 'observed';
}> | Extract<ExtensionOutput, {
    kind: 'inject';
}> | Readonly<{
    kind: 'rewrite';
    subject: LoopPointObject;
}> | Readonly<{
    kind: 'veto';
    reason: string;
}>;
export type LoopPointConclusion = Readonly<{
    passage: PassageId;
    extension: string;
    implementation: Adoption;
    output: LoopPointOutput;
    error?: string;
}>;
export type LoopPointInput = Readonly<{
    position: LoopPointPosition;
    subject: LoopPointObject;
    earlier: readonly LoopPointConclusion[];
    execution: AgentExecutionId;
    passage: PassageId;
}>;
export type ExtensionOutput = Readonly<{
    kind: 'observed';
}> | Readonly<{
    kind: 'inject';
    message: Message & Readonly<{
        role: 'system_reminder';
    }>;
}> | Readonly<{
    kind: 'rewrite';
    subject: Subject;
}> | Readonly<{
    kind: 'select_model';
    route: string;
    reason?: string;
}> | Readonly<{
    kind: 'veto';
    reason: string;
}> | Readonly<{
    kind: 'stop';
    terminal?: 'cancelled' | 'failed';
    reason: string;
}> | Readonly<{
    kind: 'retry';
    plan: Readonly<{
        supplier: M.Supplier;
        notBefore: UtcInstantText | null;
        basis: Adoption;
    }>;
}> | Readonly<{
    kind: 'ask';
    card: DecisionCardDraft;
}>;
export type DecisionCardDraft = Readonly<{
    explanation: string;
    options: readonly [
        CardOption,
        ...CardOption[]
    ];
    about: Readonly<{
        position: ExtensionPosition;
        action?: ActionId;
    }>;
    proposedRewrite?: Readonly<{
        option: CardOption['id'];
        effectiveArguments: string;
    }>;
    detail?: JsonValue;
}>;
export type CardOption = Readonly<{
    id: string;
    label: string;
    effect?: JsonValue;
}>;
export type ActionIdentity = Readonly<{
    position: 'before_action';
    action: ActionId;
    call?: never;
}> | Readonly<{
    position: 'after_action';
    dimension: Readonly<{
        scope: 'each';
    }>;
    action: ActionId;
    call?: never;
}> | Readonly<{
    position: 'after_action';
    dimension: Readonly<{
        scope: 'batch';
    }>;
    action?: never;
    call?: never;
}> | Readonly<{
    position: 'after_model_call';
    dimension: Readonly<{
        ending: 'complete_reply';
    }>;
    action?: never;
    call?: never;
}> | Readonly<{
    position: 'after_model_call';
    dimension: Readonly<{
        ending: 'failure';
    }>;
    action?: never;
    call: M.ModelCallId;
}> | Readonly<{
    position: Exclude<AgentPoint, 'before_action' | 'after_action' | 'after_model_call'>;
    action?: never;
    call?: never;
}>;
export type Conclusion = ActionIdentity & Readonly<{
    passage: PassageId;
    extension: string;
    implementation: Adoption;
    power: Power;
    at: AgentInstant;
}> & (Readonly<{
    output: ExtensionOutput;
    skipped?: never;
    error?: never;
    unavailability?: never;
}> | Readonly<{
    skipped: 'unavailable';
    unavailability: UnavailabilityPolicy | 'fallback';
    output?: never;
    error?: never;
}> | Readonly<{
    skipped: 'errored';
    error: string;
    output: Extract<ExtensionOutput, {
        kind: 'observed' | 'veto';
    }>;
    unavailability?: never;
}>);
export type ExtensionInvocationMode = Readonly<{
    kind: 'fresh';
}> | Readonly<{
    kind: 'replay';
    binding: ExtensionReplayBinding;
}>;
export type ExtensionReplayBinding = Readonly<{
    passage: PassageId;
    rounds: readonly Readonly<{
        round: CardRoundId;
        cards: readonly Readonly<{
            identity: string;
            card: DurableEvidence;
            response: Readonly<{
                evidence: DurableEvidence;
                answer: CardAnswer | CardRemark;
            }> | null;
        }>[];
    }>[];
    control: 'valid' | 'replayInconsistent' | 'unavailable';
}>;
export type InvocationUnresolved = Readonly<{
    kind: 'invocationUnresolved';
    start: Readonly<{
        kind: 'unknown';
    }> | Readonly<{
        kind: 'started';
        evidence: DurableEvidence;
    }>;
    recovery: DurableEvidence;
}>;
export type ExtensionInvocationResult = Readonly<{
    kind: 'output';
    value: unknown;
}> | Readonly<{
    kind: 'errored';
    error: string;
    classification?: 'ordinary' | 'nonzero_exit' | 'timeout' | 'bad_output';
}> | Readonly<{
    kind: 'notStartedUnavailable';
}> | Readonly<{
    kind: 'replayInconsistent';
}> | Readonly<{
    kind: 'controlUnavailable';
}> | Readonly<{
    kind: 'act';
    act: MemberAct;
}> | InvocationUnresolved;
export interface LoopExtensionImplementation {
    readonly implementation: Adoption;
    invoke(input: ExtensionInput | LoopPointInput, signal: AbortSignal, mode: ExtensionInvocationMode): Promise<ExtensionInvocationResult>;
}
```

## 声明文件 `finishing.d.ts`

```ts
export type PendingReason = 'input-disposition' | 'cancel-intent' | 'qualification-revocation' | 'operation-resolution' | 'call-custody' | 'required-judgment' | 'passage-custody' | 'card-custody' | 'result-custody' | 'material-custody' | 'output-custody' | 'observation-custody' | 'handoff-history';
```

## 声明文件 `frontmatter.d.ts`

```ts
import { type PackageManifestEntry, type PackageReader, type PackageRejection } from '@omne-harness/assets';
import { type Outcome } from '@omne-harness/operation-result';
export type Read<Value> = Outcome<Value, PackageRejection>;
export type Fields = Readonly<Record<string, unknown>>;
export declare const said: (reason: string) => Read<never>;
export declare function entryText(pkg: PackageReader, entry: PackageManifestEntry): Promise<Read<string>>;
export declare function splitFrontmatter(text: string): Readonly<{
    yaml: string;
    rest: string;
}> | undefined;
export declare function frontmatterFields(file: string, yaml: string, known: readonly string[]): Read<Fields>;
```

## 声明文件 `graph-package.d.ts`

```ts
import { type JsonValue, type PackageReader } from '@omne-harness/assets';
import { type Fields, type Read } from './frontmatter.ts';
export declare const GRAPH_BODY_LIMITS: Readonly<{
    maxBytes: number;
    maxDepth: 32;
    maxItems: 4096;
    maxMembers: 256;
    maxStringLength: 65536;
    maxNumberLength: 32;
}>;
export type GraphPackageFiles = Readonly<{
    doc: string;
    graph: string;
    what: string;
    fields: readonly string[];
}>;
export type GraphPackage = Readonly<{
    fields: Fields;
    description: string;
    graph: JsonValue;
}>;
export declare function readGraphPackage(pkg: PackageReader, files: GraphPackageFiles): Promise<Read<GraphPackage>>;
```

## 声明文件 `identity.d.ts`

```ts
import { type Access } from '@omne-harness/legal-identity';
import type { Adoption, DurableEvidence } from '@omne-harness/exchange-refs';
import type { JsonValue } from '@omne-harness/json-text';
import { type Outcome } from '@omne-harness/operation-result';
declare const agentIdentity: unique symbol;
export type AgentIdentity<K extends string> = string & {
    readonly [agentIdentity]: K;
};
export type AgentInstanceId = AgentIdentity<'AgentInstanceId'>;
export type StepId = AgentIdentity<'AgentStepId'>;
export type ActionId = AgentIdentity<'AgentActionId'>;
export type PassageId = AgentIdentity<'AgentPassageId'>;
export type CardRoundId = AgentIdentity<'AgentCardRoundId'>;
export type ActionBatchId = AgentIdentity<'AgentActionBatchId'>;
export type AgentExecutionId = AgentIdentity<'AgentExecutionId'>;
export type ExecutionAttachmentId = AgentIdentity<'ExecutionAttachmentId'>;
export type AgentRegistrationId = AgentIdentity<'AgentRegistrationId'>;
export type AgentOperationId = AgentIdentity<'AgentOperationId'>;
export type ExecutionRevision = AgentIdentity<'ExecutionRevision'>;
export type InputId = AgentIdentity<'AgentInputId'>;
export type InputBatchId = AgentIdentity<'AgentInputBatchId'>;
export type ConsumptionId = AgentIdentity<'AgentConsumptionId'>;
export type CompactionTaskId = AgentIdentity<'CompactionTaskId'>;
export type CompactionOperationId = AgentIdentity<'CompactionOperationId'>;
export type ReplyAdmissionSequence = AgentIdentity<'ReplyAdmissionSequence'>;
export type ReplyAdmissionPageCursor = AgentIdentity<'ReplyAdmissionPageCursor'>;
export type { Adoption, ConsumerRef, DurableEvidence } from '@omne-harness/exchange-refs';
export type { Access } from '@omne-harness/legal-identity';
export type Authority = Readonly<{
    execution: AgentExecutionId;
    executionAttachment: ExecutionAttachmentId;
    instance: AgentInstanceId;
    generation: string;
    source: DurableEvidence;
}>;
export type Continuation = Readonly<{
    position: string;
    definition: Adoption;
    schema: Adoption;
    value: JsonValue;
}>;
export type AgentInstant = string;
declare const utcInstantText: unique symbol;
export type UtcInstantText = string & {
    readonly [utcInstantText]: 'UtcInstantText';
};
export type IdentityFailure<K extends string = string> = Readonly<{
    field: K;
    reason: 'type' | 'empty' | 'length' | 'character';
}>;
export type StructureFailure = Readonly<{
    field: string;
    reason: 'type' | 'empty' | 'unknown-field' | 'missing' | 'identity';
}>;
export declare const AGENT_IDENTITY_MAX_LENGTH = 256;
type IdentityDecoder<T extends AgentIdentity<string>, N extends string> = (value: unknown) => Outcome<T, IdentityFailure<N>>;
export declare const decodeAgentInstanceId: IdentityDecoder<AgentInstanceId, "AgentInstanceId">;
export declare const decodeStepId: IdentityDecoder<StepId, "StepId">;
export declare const decodeActionId: IdentityDecoder<ActionId, "ActionId">;
export declare const decodePassageId: IdentityDecoder<PassageId, "PassageId">;
export declare function toolActionOf(step: StepId, ordinal: number): ReturnType<typeof decodeActionId>;
export declare function stepOfToolAction(position: string): StepId | null;
export declare function loopCallAction(call: number, attempt?: number): ReturnType<typeof decodeActionId>;
export declare function loopDetachAction(call: number, attempt?: number): ReturnType<typeof decodeActionId>;
export declare function loopLiveAction(call: number): ReturnType<typeof decodeActionId>;
export declare function loopReadAction(call: number): ReturnType<typeof decodeActionId>;
export type MemberActPlace = Readonly<{
    call: number;
    member: number;
    ordinal: number;
}>;
export declare function memberActAction({ call, member, ordinal, }: MemberActPlace): ReturnType<typeof decodeActionId>;
export declare function memberActPlace(action: string): MemberActPlace | null;
export declare const isLoopDetachAction: (position: string) => boolean;
export declare function awaitsOutcome(position: string): boolean;
export declare function admissionPassageOf(action: ActionId): ReturnType<typeof decodePassageId>;
export declare function admissionActionOf(passage: PassageId): ActionId | null;
export declare function nestedActionOf(parent: ActionId, ordinal: number): ReturnType<typeof decodeActionId>;
export declare function nestedPositionOf(action: ActionId): Readonly<{
    parent: ActionId;
    ordinal: number;
}> | null;
export declare const decodeCardRoundId: IdentityDecoder<CardRoundId, "CardRoundId">;
export declare const decodeActionBatchId: IdentityDecoder<ActionBatchId, "ActionBatchId">;
export declare const decodeAgentExecutionId: IdentityDecoder<AgentExecutionId, "AgentExecutionId">;
export declare const decodeExecutionAttachmentId: IdentityDecoder<ExecutionAttachmentId, "ExecutionAttachmentId">;
export declare const decodeAgentRegistrationId: IdentityDecoder<AgentRegistrationId, "AgentRegistrationId">;
export declare const decodeAgentOperationId: IdentityDecoder<AgentOperationId, "AgentOperationId">;
export declare const decodeExecutionRevision: IdentityDecoder<ExecutionRevision, "ExecutionRevision">;
export declare const decodeInputId: IdentityDecoder<InputId, "InputId">;
export declare const decodeInputBatchId: IdentityDecoder<InputBatchId, "InputBatchId">;
export declare const decodeConsumptionId: IdentityDecoder<ConsumptionId, "ConsumptionId">;
export declare const decodeCompactionTaskId: IdentityDecoder<CompactionTaskId, "CompactionTaskId">;
export declare const decodeCompactionOperationId: IdentityDecoder<CompactionOperationId, "CompactionOperationId">;
export declare const decodeReplyAdmissionPageCursor: IdentityDecoder<ReplyAdmissionPageCursor, "ReplyAdmissionPageCursor">;
export declare function decodeReplyAdmissionSequence(value: unknown): Outcome<ReplyAdmissionSequence, IdentityFailure<'ReplyAdmissionSequence'>>;
export declare function judgeAdoption(value: unknown): Outcome<Adoption, StructureFailure>;
export declare function judgeEvidence(value: unknown): Outcome<DurableEvidence, StructureFailure>;
export declare function judgeAccess<P>(value: unknown, judgePrincipal: (value: unknown) => Outcome<P, StructureFailure>): Outcome<Access<P>, StructureFailure>;
export declare function judgeAuthority(value: unknown): Outcome<Authority, StructureFailure>;
```

## 声明文件 `index.d.ts`

```ts
export { agentBodyContract, agentDefinitionCategoryDisplay } from './body-contract.ts';
export { LOOP_FILE, LOOP_POINT_ALLOWS, LOOP_GRAPH_FILE, OFFICIAL_LOOP_NAME, OFFICIAL_LOOP_NAMES, checkLoopGraph, decodeLoopDefinition, isLoopPointPosition, loopDefinitionCategoryDisplay, loopGraphProblemText, loopPointPosition, pointObjectProblem, } from './loop-definition.ts';
export type { LoopDefinition, LoopDefinitionProblem, LoopDefinitionRefusal, LoopPointAllow, LoopPointDeclaration, } from './loop-definition.ts';
export { GRAPH_BODY_LIMITS } from './graph-package.ts';
export { loopBodyContract, loopDefinitionLayout } from './loop-package.ts';
export { WORKFLOW_FILE, WORKFLOW_GRAPH_FILE, decodeWorkflowDefinition, workflowDefinitionCategoryDisplay, } from './workflow-definition.ts';
export type { WorkflowDefinition, WorkflowDefinitionProblem, WorkflowDefinitionRefusal, WorkflowRules, WorkflowShape, } from './workflow-definition.ts';
export { workflowBodyContract } from './workflow-package.ts';
export { checkLoopExpression, evaluateLoopExpression } from './loop-expression.ts';
export type * from './loop-graph.ts';
export { loopExitRoutes, loopGraphData, loopNodeExits, loopNodeWays } from './loop-graph.ts';
export type * from './loop-catalog.ts';
export { withStepModels, type LoopStepModel } from './loop-step-models.ts';
export { LOOP_DEFINITION_CATALOG, LOOP_DISPATCH_FIELDS, narrowLoopCatalog } from './loop-catalog.ts';
export { loopGraphGuide } from './loop-authoring.ts';
export { LOOP_GRAPH_LIMITS, parseLoopGraph } from './loop-check.ts';
export { unattendedLoopGraph, type LoopAttendance } from './loop-unattended.ts';
export type * from './loop-fit.ts';
export { definitionLoopStanding, LIVE_FROM_LIVE, loopFit, loopGraphDispatches, loopGraphNeeds, loopLackMayPass, loopLackText, loopNeeds, withLoopFacts, } from './loop-fit.ts';
export { LIVE_LOOP_NAME, isLiveLoop, isLiveLoopGraph, liveLoopDispatches, type LiveLoopDispatch, } from './loop-live.ts';
export { AGENT_TYPES, ATTRIBUTE_ITEMS, INSTRUCTION_LIMITS, SUMMARY_LIMITS, definitionListing, } from './definition.ts';
export { ACTION_ADMISSION_DECLARATION, ACTION_ADMISSION_IMPLEMENTATION, POWERS, } from './extensions.ts';
export { judgeAgentDefinition } from './judge-definition.ts';
export { instructionsInCalls } from './call-parts.ts';
export { INHERITED_CATEGORIES, INHERITED_LAYERS, adoptedReferences, type DefaultModel, type Inheritance, type InheritedCategory, type InheritedLayer, } from './inheritance.ts';
export { LET_THROUGH_LIMIT, NAMED_EXTENSION_CATEGORY, definitionSwitches, letThroughItemOf, namedExtensionsOf, programItemOf, type LetThroughRequest, } from './let-through.ts';
export { judgeExtensionDeclaration, judgeLoopExtensions } from './judge-extensions.ts';
export { judgeHandoffPrepare, judgeInputOrigin } from './judge-handoff.ts';
export { DECISION_CARD_DRAFT_SCHEMA, POINT_OUTPUTS, cardDraftOf, cardRequestOf, judgeCardDraft, judgeExtensionOutput, judgeInjectedReminder, } from './judge-output.ts';
export type { ExtensionOutputJudgeInput, PointOutputKey, PointOutputs } from './judge-output.ts';
export type { AgentDefinition, AgentDefinitionListing, AgentType, AssetReference, AttributeDeclaration, AttributeItem, CapabilityRef, InstructionSection, } from './definition.ts';
export { AGENT_IDENTITY_MAX_LENGTH, admissionActionOf, awaitsOutcome, isLoopDetachAction, loopCallAction, loopDetachAction, loopLiveAction, loopReadAction, memberActAction, memberActPlace, stepOfToolAction, toolActionOf, admissionPassageOf, nestedActionOf, nestedPositionOf, decodeActionBatchId, decodeActionId, decodeAgentExecutionId, decodeAgentInstanceId, decodeAgentOperationId, decodeAgentRegistrationId, decodeCardRoundId, decodeCompactionOperationId, decodeCompactionTaskId, decodeConsumptionId, decodeExecutionAttachmentId, decodeExecutionRevision, decodeInputBatchId, decodeInputId, decodePassageId, decodeReplyAdmissionPageCursor, decodeReplyAdmissionSequence, decodeStepId, judgeAccess, judgeAdoption, judgeAuthority, judgeEvidence, } from './identity.ts';
export type * from './evaluation.ts';
export type * from './compaction.ts';
export type * from './compaction-ending.ts';
export { compactionDisposition } from './compaction-ending.ts';
export { COMPACTION_FAILURES, compactionGeneration, compactionRequestText, coverablePrefix, } from './compaction.ts';
export { acceptanceIn } from './snapshot.ts';
export { encodeCompactionRequest, decodeCompactionRequest, compactionHeadValue, decodeCompactionEntry, decodeCompactionHead, encodeCompactionTaskState, decodeCompactionTaskState, encodeCompactionTaskRef, decodeCompactionTaskRef, decodeCompactionHandoff, decodeCompactionOutcome, } from './compaction-codec.ts';
export type * from './execution.ts';
export type * from './extensions.ts';
export type * from './finishing.ts';
export type * from './identity.ts';
export type * from './journal.ts';
export type * from './passages.ts';
export type * from './input-arrivals.ts';
export type * from './receiving.ts';
export type * from './request.ts';
export { OPENING_INSTRUCTIONS_JOINT, openingInstructions } from './request.ts';
export type * from './loop-named.ts';
export { loopNamedCallOf } from './loop-named.ts';
export type * from './loop-line.ts';
export type * from './loop-ports.ts';
export type * from './loop-act.ts';
export type * from './loop-record-rules.ts';
export type * from './loop-record.ts';
export type * from './loop-outcome.ts';
export type * from './loop-standing.ts';
export { loopConclusion } from './loop-outcome.ts';
export type * from './loop-journal.ts';
export { LOOP_RECORD_SCHEMA } from './loop-journal.ts';
export { AGENT_POINTS, answersAtOnce, extendLoopRecord, foldLoopRecord, loopActs, loopPass, loopRecordFold, LOOP_CARD_CLOSINGS, loopHumanWaits, loopObligations, loopOpenTail, loopSendable, loopVoidable, NEEDS_COMPACTION, } from './loop-record.ts';
export { decodeLoopRecordEntry, isLoopData } from './loop-record-codec.ts';
export { refusalText } from './judgment.ts';
export type { BatchJudgment, Judgment, OutputRefusalReason, RefusalReason } from './judgment.ts';
export type * from './action-qualification.ts';
export { definitionImpact, definitionPlaces, type DefinitionFacts, type ResidentTool, } from './effect.ts';
```

## 声明文件 `inheritance.d.ts`

```ts
import { type ReasoningEffort } from '@omne-harness/model-contract';
import type { AgentDefinition, AssetReference, CapabilityRef } from './definition.ts';
export declare const INHERITED_CATEGORIES: readonly [
    'tool',
    'skill',
    'mcp'
];
export type InheritedCategory = (typeof INHERITED_CATEGORIES)[number];
export declare const INHERITED_LAYERS: readonly [
    'official',
    'tenant'
];
export type InheritedLayer = (typeof INHERITED_LAYERS)[number];
export type Inheritance = Readonly<{
    from: InheritedLayer;
    categories: readonly InheritedCategory[];
    resident?: boolean;
}>;
export type DefaultModel = Readonly<{
    name: string;
    reasoningEffort?: ReasoningEffort;
}>;
export declare function inheritProblem(value: unknown): string | undefined;
export declare function defaultModelProblem(value: unknown): string | undefined;
export declare function adoptedReferences(definition: Pick<AgentDefinition, 'references' | 'inherit'>, held: readonly CapabilityRef[]): readonly AssetReference[];
```

## 声明文件 `input-arrivals.d.ts`

```ts
import type { Access, AgentExecutionId } from './identity.ts';
import type { LoopData } from './loop-record-shape.ts';
export type Arrived = Readonly<{
    isMore: boolean;
    before?: LoopData;
}>;
export interface InputArrivals<P> {
    bringIn(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        signal: AbortSignal;
    }>): Promise<Arrived>;
}
```

## 声明文件 `journal.d.ts`

```ts
import type { CompactionBaton, PreparedCompactionCommit } from './compaction.ts';
import type { CompactionSource } from './compaction-ending.ts';
import type { ToolOperationRef } from '@omne-harness/tool-contract';
import type { Message } from '@omne-harness/message';
import type { InputBatch, PendingCall, ProducedResult, Reply } from './evaluation.ts';
import type { LoopData } from './loop-record-shape.ts';
import type { HandoffOutcome, HandoffReference, HandoffRequest, HandoffResolution, InputEntry, InvokeRuntimeContext, PendingHandoff } from './passages.ts';
import type { AgentExecutionControl, AgentExecutionEvents, AgentExecutionInput, AgentExecutionRecovery, CommandReceipt, ControlStage, ExecutionMutation } from './execution.ts';
import type { Access, ActionId, InputId, AgentExecutionId, AgentOperationId, Authority, ConsumptionId, DurableEvidence, ExecutionRevision } from './identity.ts';
export type CallerCommit = Readonly<{
    kind: 'none';
}> | Readonly<{
    kind: 'message';
    message: Message;
    source: DurableEvidence;
    admission: DurableEvidence;
}> | Readonly<{
    kind: 'context-transition';
    value: PreparedCompactionCommit;
    admission: DurableEvidence;
}> | Readonly<{
    kind: 'custody';
    result: ProducedResult;
    consumption: ConsumptionId;
    retained: DurableEvidence;
}> | Readonly<{
    kind: 'processed';
    result: ProducedResult;
    consumption: ConsumptionId;
    completion: DurableEvidence;
    compaction?: UnadoptedCompaction;
}>;
export type UnadoptedCompaction = Readonly<{
    calledFor: CompactionSource;
    reason: string;
}> & (Readonly<{
    ending: 'nothing-to-compact' | 'handoffs-spent' | 'failed' | 'cancelled' | 'adoption-refused' | 'cannot-fit';
}> | Readonly<{
    ending: 'handoff-advised';
    baton: CompactionBaton;
}>);
export type EffectIntent = Readonly<{
    action: ActionId;
    pending: PendingCall;
    authority: Authority;
}>;
export type HandoffChange = Readonly<{
    kind: 'prepare';
    request: PendingHandoff;
}> | Readonly<{
    kind: 'resolve';
    outcome: HandoffOutcome;
}>;
export type HandoffHistory = Readonly<{
    kind: 'pending';
}> | Readonly<{
    kind: 'committed';
    operation: AgentOperationId;
    revision: ExecutionRevision;
}> | Readonly<{
    kind: 'not-applicable';
}> | Readonly<{
    kind: 'retained';
    disposition: DurableEvidence;
}>;
export type ExecutionHandoff = Readonly<{
    handoff: HandoffReference;
    request: HandoffRequest;
    prepared: DurableEvidence | null;
    resolution: Extract<HandoffResolution, {
        kind: 'recorded' | 'excluded';
    }> | null;
    history: HandoffHistory;
}>;
export type OriginalInputAcceptance = Readonly<{
    entry: InputEntry;
    handoff: Extract<HandoffReference, {
        kind: 'input';
    }>;
    outcome: HandoffOutcome;
}>;
export type JournalSubmitLineage = Readonly<{
    kind: 'new-input';
    original: OriginalInputAcceptance;
}> | Readonly<{
    kind: 'recognize-input';
    original: OriginalInputAcceptance;
}>;
export interface AgentJournalAttachment<P> {
    attach(input: ExecutionMutation<P> & Readonly<{
        instance: InvokeRuntimeContext['instance'];
        grant: DurableEvidence | null;
        recovery: DurableEvidence;
        takeover: DurableEvidence | null;
    }>): Reply<Readonly<{
        receipt: CommandReceipt;
        authority: Authority;
    }>>;
    detach(input: Parameters<AgentExecutionRecovery<P>['detach']>[0]): Reply<DurableEvidence>;
}
export interface AgentJournalRecording<P> {
    submit(input: Parameters<AgentExecutionInput<P>['submit']>[0] & Readonly<{
        lineage: JournalSubmitLineage;
    }>): Reply<CommandReceipt>;
    control(input: Parameters<AgentExecutionControl<P>['control']>[0]): Reply<CommandReceipt>;
    acknowledge(input: Parameters<AgentExecutionEvents<P>['acknowledge']>[0]): Reply<CommandReceipt>;
    abandon(input: ExecutionMutation<P> & Readonly<{
        cause: DurableEvidence;
    }>): Reply<CommandReceipt>;
    recordResult(input: ExecutionMutation<P> & Readonly<{
        result: ProducedResult;
        consumption: ConsumptionId;
        transfer: Extract<CallerCommit, {
            kind: 'custody' | 'processed';
        }> | Readonly<{
            kind: 'none';
        }>;
        release: Readonly<{
            kind: 'pending';
        }> | Readonly<{
            kind: 'confirmed';
            receipt: DurableEvidence;
        }>;
    }>): Reply<CommandReceipt>;
    recordControl(input: ExecutionMutation<P> & Readonly<{
        target: AgentOperationId;
        toolOperation?: ToolOperationRef;
        stage: Exclude<ControlStage, 'accepted'>;
        state: 'reached' | 'unresolved';
        source: DurableEvidence;
    }>): Reply<CommandReceipt>;
}
export type InputProvenance = Readonly<{
    source: string;
    background?: Readonly<{
        call: string;
        ended: string;
    }>;
    live?: LoopData;
    said?: LoopData;
    asks?: 'compaction';
    rides?: true;
}>;
export type SourceReachAnswer = 'unreachable' | 'waiting';
export interface AgentJournalReading<P> {
    inputs(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        watermark: DurableEvidence;
        most?: number;
    }>): Reply<Readonly<{
        batch: InputBatch;
        messages: readonly Message[];
        provenance: readonly InputProvenance[];
    }>>;
    reach(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        sources: readonly string[];
    }>): Reply<SourceReachAnswer>;
    query(input: ExecutionMutation<P>): ReturnType<AgentExecutionRecovery<P>['query']>;
    inputAcceptance(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        input: InputId;
    }>): Reply<OriginalInputAcceptance | null>;
    readonly output: Pick<AgentExecutionEvents<P>, 'read' | 'events'>;
}
export type JournalCapabilities = Readonly<{
    coordination: 'standalone' | 'coordinated';
    participants: ReadonlySet<Exclude<CallerCommit['kind'], 'none'>>;
}>;
export interface AgentJournal<P> extends AgentJournalAttachment<P>, AgentJournalRecording<P>, AgentJournalReading<P> {
    readonly capabilities: JournalCapabilities;
}
```

## 声明文件 `judge-definition.d.ts`

```ts
import { type AgentDefinition } from './definition.ts';
import { type Judgment } from './judgment.ts';
export declare function instructionsProblem(sections: readonly Readonly<{
    id: string;
    text: string;
    notInCalls?: unknown;
}>[]): string | undefined;
export declare function summaryProblem(summary: string): string | undefined;
export declare function judgeAgentDefinition(value: unknown): Promise<Judgment<AgentDefinition>>;
```

## 声明文件 `judge-extensions.d.ts`

```ts
import { type ExtensionPosition, type LoopExtensionDeclaration } from './extensions.ts';
import { type BatchJudgment, type Judgment } from './judgment.ts';
export declare function judgeLoopExtensions(value: unknown): Promise<BatchJudgment<LoopExtensionDeclaration>>;
export declare function judgeExtensionDeclaration(value: unknown): Promise<Judgment<LoopExtensionDeclaration<ExtensionPosition>>>;
```

## 声明文件 `judge-handoff.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import { type StructureFailure } from './identity.ts';
import type { HandoffPrepare, InputOrigin } from './passages.ts';
type Judged<T> = Outcome<T, StructureFailure>;
export declare function judgeHandoffPrepare(value: unknown): Judged<HandoffPrepare>;
export declare function judgeInputOrigin(value: unknown): Judged<InputOrigin>;
export {};
```

## 声明文件 `judge-output.d.ts`

```ts
import { type DecisionCardDraft, type Dimension, type ExtensionOutput, type Power } from './extensions.ts';
import { type Adoption } from './identity.ts';
import { type AgentPoint } from './loop-record.ts';
import type { CardRequest, Subject } from './passages.ts';
import type { Judgment, OutputRefusalReason } from './judgment.ts';
type OutputKind = ExtensionOutput['kind'];
type SplitPosition = 'before_model_call' | 'after_model_call' | 'after_action';
type Ending = Extract<Dimension, {
    ending: unknown;
}>['ending'];
type Scope = Extract<Dimension, {
    scope: unknown;
}>['scope'];
export type PointOutputKey = Exclude<AgentPoint, SplitPosition> | `before_model_call/${NonNullable<ExtensionOutputJudgeInput['purpose']>}` | `after_model_call/${Ending}` | `after_action/${Scope}`;
export type PointOutputs = Readonly<{
    allowed: readonly OutputKind[];
    rewritable: readonly (readonly string[])[];
}>;
export declare const POINT_OUTPUTS: Readonly<Record<PointOutputKey, PointOutputs>>;
export type ExtensionOutputJudgeInput = Readonly<{
    position: AgentPoint;
    dimension: Dimension | null;
    purpose: 'main' | null;
    power: Power;
    trigger: 'first-content' | 'final' | null;
    subject: Subject;
    output: unknown;
}>;
type InjectedMessage = Extract<ExtensionOutput, {
    kind: 'inject';
}>['message'];
export declare function judgeExtensionOutput(input: ExtensionOutputJudgeInput): Judgment<ExtensionOutput, OutputRefusalReason>;
export declare function judgeInjectedReminder(value: unknown): InjectedMessage | null;
export declare function judgeCardDraft(value: unknown): DecisionCardDraft | null;
export declare const DECISION_CARD_DRAFT_SCHEMA: Adoption;
export declare function cardRequestOf(identity: string, draft: DecisionCardDraft): CardRequest;
export declare function cardDraftOf(request: CardRequest): DecisionCardDraft | null;
export {};
```

## 声明文件 `judgment.d.ts`

```ts
export type RefusalReason = 'malformed' | 'over-limit' | 'duplicate-capability' | 'unknown-attribute' | 'unknown-position' | 'unknown-power' | 'dimension-missing' | 'dimension-not-allowed' | 'power-above-ceiling' | 'needs-not-allowed' | 'implementation-missing' | 'error-policy-not-allowed' | 'unavailability-not-allowed' | 'executable' | 'checker-failed';
export type OutputRefusalReason = 'malformed' | 'position_unknown' | 'power_unknown' | 'dimension_missing' | 'dimension_not_allowed' | 'output_not_allowed_for_power' | 'output_not_allowed_at_position' | 'ask_at_forbidden_position' | 'rewrite_touches_immutable' | 'inject_source_mismatch';
export type Judgment<T, Reason extends string = RefusalReason> = {
    readonly kind: 'accepted';
    readonly value: T;
} | {
    readonly kind: 'refused';
    readonly reason: Reason;
    readonly detail?: string;
};
export type BatchJudgment<T> = {
    readonly kind: 'accepted';
    readonly value: readonly T[];
} | {
    readonly kind: 'refused';
    readonly reason: RefusalReason;
    readonly index: number;
    readonly detail?: string;
};
export declare function refused<T>(reason: RefusalReason, detail?: string): Judgment<T>;
export declare function refusedAt<T>(index: number, reason: RefusalReason, detail?: string): BatchJudgment<T>;
export declare function refusalText(judged: {
    readonly reason: string;
    readonly detail?: string;
}): string;
```

## 声明文件 `layout.d.ts`

```ts
import { type PackageLayout } from '@omne-harness/assets';
export declare const AGENT_FILE = "AGENT.md";
export declare const agentDefinitionLayout: PackageLayout;
```

## 声明文件 `let-through.d.ts`

```ts
import type { SettingDefinitions } from '@omne-harness/settings';
import type { AgentDefinition, AssetReference } from './definition.ts';
export type LetThroughRequest = Readonly<{
    capabilityId: string;
    enforcementKey: string;
    target?: string;
}>;
export declare const NAMED_EXTENSION_CATEGORY = "loop-extension";
export declare const LET_THROUGH_LIMIT = 32;
export declare function letThroughProblem(value: unknown): string | undefined;
export declare const namedExtensionsOf: ({ references, }: Pick<AgentDefinition, 'references'>) => readonly AssetReference[];
export declare const letThroughItemOf: (request: LetThroughRequest) => string;
export declare const programItemOf: (extension: string) => string;
export declare function definitionSwitches(definition: Pick<AgentDefinition, 'name' | 'references' | 'letThrough'>): SettingDefinitions | null;
```

## 声明文件 `loop-act.d.ts`

```ts
import type { ActionId, ConsumptionId, DurableEvidence } from './identity.ts';
import type { CallNo } from './loop-record.ts';
import type { DenialCategory } from './passages.ts';
export type LoopAdmissionAnswer = Readonly<{
    evidence: DurableEvidence;
    notice: string | null;
    releaseTarget?: string;
}>;
export type LoopDenial = DenialCategory | 'undecided-now' | 'beside' | 'extension' | 'asked-again' | null;
export type LoopVerdict = Readonly<{
    kind: 'allowed';
    concurrent: boolean;
    request: DurableEvidence | null;
    admission: LoopAdmissionAnswer;
}> | Readonly<{
    kind: 'denied';
    by: string;
    reason: string;
    category: LoopDenial;
    admission: LoopAdmissionAnswer | null;
}>;
export type LoopSlot = Readonly<{
    kind: 'received';
    consumption: ConsumptionId;
}> | Readonly<{
    kind: 'background';
}> | Readonly<{
    kind: 'denied';
}> | Readonly<{
    kind: 'refused';
    reason: string;
}>;
export type LoopAct = Readonly<{
    call: CallNo;
    action: ActionId;
    verdict: LoopVerdict | null;
    sent: boolean;
    slot: LoopSlot | null;
    held: boolean;
    said: boolean;
    use?: 'run' | 'judge';
    untilMs?: number;
}>;
```

## 声明文件 `loop-answer-fields.d.ts`

```ts
import type { LoopNodeCatalog } from './loop-catalog.ts';
import type { LoopNode } from './loop-graph.ts';
import type { LoopData } from './loop-record.ts';
type Schema = Readonly<Record<string, LoopData>>;
type KnownPlace = Readonly<{
    at: readonly string[];
}> & (Readonly<{
    fields: readonly string[];
}> | Readonly<{
    schema: Schema;
    by: string;
}>);
export declare function knownAnswer(node: LoopNode, exit: string, catalog: LoopNodeCatalog): readonly KnownPlace[];
export declare function unknownAnswerField(source: string, known: readonly KnownPlace[]): string | null;
export {};
```

## 声明文件 `loop-authoring.d.ts`

```ts
import { type LoopNodeCatalog } from './loop-catalog.ts';
export declare const LOOP_NODE_SUMMARIES: {
    readonly take: 'Takes the inputs that wait for the run. answer.inputs lists each input with id, text and source, and with background, live or media when it came from them, and with said when its producer said it as data. Without wait, it takes what is there at once, even nothing. With wait true, it waits for a person. With wait a list of sources, it waits for an input from one of them. most limits how many it takes.';
    readonly model: 'Asks the model of the session with the conversation so far; asked again with nothing said since, it is told so first, so a loop may ask it about its own reply, with what to do in output. model asks another model this once; reasoningEffort, maxOutputTokens and output are those of chat. On reply, answer.value is the reply read by output when it fits, and answer.unfit says where when it does not. On reply, answer has text and actions, each action with id, name and arguments. On the other outcomes, answer has text.';
    readonly act: 'Does the actions of one reply, given by their ids. answer.outcomes has one item for each action, with id, kind, ok, text and data.';
    readonly compact: 'Compacts the conversation of the session.';
    readonly extend: 'Gives object to a point that this definition declares. answer.object is the object after the extensions at the point. answer.veto says why an extension stopped it.';
    readonly tool: 'Calls the tool in name with arguments. answer has ok, text and data, where data is JSON or null. With detach true, the call runs in the background. answer.backgrounded names it, and its outcome comes back later as an input from session.background-outcome.';
    readonly code: 'Runs program with the Code tool on input. answer has ok, text and data.';
    readonly runtime_context: 'Reads the named blocks of the runtime context. answer.values maps each block to its value. answer.missing lists the blocks that were not there.';
    readonly media: 'Reads the media in ref as its original or as text. answer.data holds what it read.';
    readonly chat: 'Asks the model in model one question: prompt, with system and media when given. It takes what chat of the tool Models takes, under the same names: reasoningEffort is how hard the model thinks, maxOutputTokens bounds the reply, and opening is what many calls share word for word. answer has text, and limit is true when the reply stopped at its output limit. With output, a JSON Schema, answer.value is the reply read by that schema. The schema is of a subset: the top is an object, and every object gives properties, lists each of them once in required and sets additionalProperties to false. An array gives items. Any other value gives one type (string, number, integer, boolean or null) and may give enum. Any schema may give description.';
    readonly decide: 'Asks the decisions model in model about state: instructions say what to judge, and the model chooses one of options. Without model, it takes the decisions model the person can choose now, the first by name when there are several. name sets the question key (choice by default). questions maps the names of further questions to questions as decide of the tool Models takes them, each with type (noul, choice or score), instructions and criteria: they are asked in the same call, and answer.answers maps each name to its answer, with noul, choice or score in it. The node leaves by the name of the chosen option, and answer.choice is that name.';
    readonly generate: 'Asks the generation model in model to make media from parameters. answer.products lists each product with kind and ref.';
    readonly embed: 'Asks the embedding model in model how near items are to each other; the fields are those of embed of the tool Models. answer.closest has the nearest pairs of items, each with items (their two places, from 0) and similarity. The node gives no vectors: a program that needs the numbers calls Models.embed itself in a code node.';
    readonly rerank: 'Asks the rerank model in model to put documents in the order of how well they match query; the fields are those of rerank of the tool Models. answer.ranking has one { document, score } for each, the best first, where document is its place in documents, from 0. A score tells the order in this one answer and nothing else: do not compare it with a fixed line.';
    readonly live_open: 'Opens a live call with the live model in model and gives it instructions. Without model, it takes the live model the person can choose now, the first by name when there are several. With conversation true, the call opens on the conversation of the session so far: the instructions of the Agent definition come before instructions, and the words said so far are the history of the call. Give history or conversation, not both. media is a handshake reference: with it, the voice goes straight between a device and the model. answer.call is the reference of the call. The call stays open in the background. Its events, and at last its end, come back as inputs from session.live-call. asks lists questions about what one side just said, each with name, about (caller or model), instructions and from, the line between 0 and 1: when the answer to the last part of a sentence of that side is at least from, an event of kind answer comes with the name and the probability.';
    readonly live_say: 'Says content into the open live call in call, as a directive, as context, or to speak. about names the delegation that it answers. answer tells if the call took it, saw it before (with its outcome), refused it (why) or was unavailable (why).';
    readonly live_end: 'Asks the open live call in call to end. Its end comes back as the last input of that call. When a loop reaches its end with a call still open, the run asks the call to end and waits.';
    readonly live_relay: 'Gives what came out of the open live call in call to the session that the call was opened for. heard is a list of the live values of inputs from session.live-call and session.live-trace, given one by one in order; with wake true, the words of the person among them wake that session. errand is work that the call hands over: {id, text, media, seq}, where id names it in this call, and text, media and seq may be null. heard goes before errand. What was given before is not taken twice. answer.refused says why that session takes nothing any more.';
    readonly agent: 'Gives instruction to an agent. mode delegate (the default) hands it to the Agent definition in agent; mode spawn starts a new agent, from agent when given. loop, model, effort, expectation and shape are passed on when given; model is the name of a chat model and effort is low, medium, high or xhigh. isolated true gives it a copy of the workspace to work in, and what it changed is taken into yours before its report: write it for agents that change files side by side. name says in a few words what it does; isolated true needs one, different for each item of a map. answer has ok, text and data, and withdrawn when the work was withdrawn. answer.data.report is the report as text. With shape, answer.data.value is the report read by it: with shape { properties: { pass: { type: boolean } }, … }, a when reads answer.data.value.pass. With detach true, it runs in the background like a detached tool. A live loop cannot dispatch to a live loop: the node leaves by blocked.';
    readonly select_loop: 'Selects the loop in loop for the next runs of this session, or clears the selection when loop is null: a call of Loops use or clear. The run under way keeps its loop. answer.data has outcome, loop and detail. unavailable: nothing changed. unknown: the change may have been sent; the node can run again, as the same selection changes nothing twice.';
    readonly workflow: 'Runs the published workflow definition in name on input. answer has ok, text and data, and withdrawn when it was interrupted. answer.data.report is the reply it ended with, as text. When the definition declares the shape of its outcome, answer.data.value is that reply read by it. With detach true, it runs in the background like a detached tool.';
    readonly finish: 'Ends the run, and says reply when given. The node leaves by vetoed when a veto stops the end.';
    readonly fail: 'Ends the run as failed, because of reason. cause cannot-fit says that the loop does not fit the session.';
};
export declare function loopNodeTable<C extends LoopNodeCatalog>(catalog: C, summaries: Readonly<Record<keyof C & string, string>>): readonly string[];
export declare function loopGraphGuide(catalog: LoopNodeCatalog): readonly string[];
export declare const RARER_LOOP_NODES: ReadonlySet<string>;
export declare function loopGraphBrief(catalog: LoopNodeCatalog, category: string, rarer?: ReadonlySet<string>): readonly string[];
export declare function loopGraphPlaces(catalog: LoopNodeCatalog): Readonly<Record<string, string>>;
```

## 声明文件 `loop-catalog.d.ts`

```ts
import { type ModelKind } from '@omne-harness/model-contract';
import { z } from 'zod';
import type { LoopData } from './loop-record.ts';
export type LoopFieldRule = Readonly<{
    form: 'expression';
    required: boolean;
}> | Readonly<{
    form: 'literal';
    required: boolean;
    accepts: z.ZodType;
}>;
export type LoopNodeVariant = Readonly<{
    field: string;
    outcomes: readonly string[];
}> & (Readonly<{
    equals: LoopData;
}> | Readonly<{
    listed: true;
}>);
export type LoopPersonVariant = LoopNodeVariant & Readonly<{
    unattended: string;
}>;
export type LoopNodeUse = Readonly<{
    of: 'tool';
    name: string;
}> | Readonly<{
    of: 'tool' | 'definition' | 'workflow';
    field: string;
}> | Readonly<{
    of: 'model';
    kind: ModelKind;
    field?: string;
}>;
export type LoopAnswerRule = Readonly<{
    on: string;
    at: readonly string[];
}> & (Readonly<{
    fields: readonly string[];
}> | Readonly<{
    shapedBy: string;
}>);
export type LoopNodeEntry = Readonly<{
    fields: Readonly<Record<string, LoopFieldRule>>;
    outcomes: readonly string[];
    named?: string;
    exclusive?: readonly string[];
    uses: readonly LoopNodeUse[];
    answers?: readonly LoopAnswerRule[];
}> & (Readonly<{
    where: 'top';
    variants: readonly (LoopNodeVariant | LoopPersonVariant)[];
}> | Readonly<{
    where: 'anywhere';
    variants: readonly LoopNodeVariant[];
}>);
export type LoopNodeCatalog = Readonly<Record<string, LoopNodeEntry>>;
export declare function narrowLoopCatalog(catalog: LoopNodeCatalog, narrowing: Readonly<{
    kinds: readonly string[];
    without: readonly string[];
    required: Readonly<Record<string, readonly string[]>>;
}>): LoopNodeCatalog;
export declare function loopNodeVariant(entry: LoopNodeEntry, literals: Readonly<Record<string, LoopData>>): LoopNodeVariant | LoopPersonVariant | null;
export declare function loopNodeOutcomes(entry: LoopNodeEntry, literals: Readonly<Record<string, LoopData>>): readonly string[];
export declare const LOOP_DISPATCH_FIELDS: readonly [
    'dispatch',
    'session',
    'state',
    'report',
    'reportIs',
    'truncated',
    'value',
    'changes',
    'without',
    'expectation'
];
export declare const LOOP_DEFINITION_CATALOG: {
    readonly take: {
        readonly where: 'top';
        readonly fields: {
            readonly wait: LoopFieldRule;
            readonly most: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "taken"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
            {
                readonly field: 'wait';
                readonly equals: true;
                readonly outcomes: readonly [
                    "taken",
                    "nobody"
                ];
                readonly unattended: 'nobody';
            },
            {
                readonly field: 'wait';
                readonly listed: true;
                readonly outcomes: readonly [
                    "taken",
                    "unreachable"
                ];
            }
        ];
    };
    readonly model: {
        readonly where: 'top';
        readonly fields: Readonly<Record<string, LoopFieldRule>>;
        readonly uses: readonly [
            {
                readonly of: 'model';
                readonly kind: 'llm';
            }
        ];
        readonly answers: readonly [
            Readonly<{
                on: string;
                at: readonly string[];
            }> & Readonly<{
                shapedBy: string;
            }>
        ];
        readonly outcomes: readonly [
            "reply",
            "truncated",
            "interrupted",
            "no_reply",
            "not_taken",
            "rejected",
            "needs_compaction",
            "lost",
            "blocked"
        ];
        readonly variants: readonly [
        ];
    };
    readonly act: {
        readonly where: 'top';
        readonly fields: {
            readonly actions: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "done"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
        ];
    };
    readonly compact: {
        readonly where: 'top';
        readonly fields: {};
        readonly outcomes: readonly [
            "done"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
        ];
    };
    readonly extend: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly point: LoopFieldRule;
            readonly side: LoopFieldRule;
            readonly object: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "passed"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
            {
                readonly field: 'side';
                readonly equals: 'before';
                readonly outcomes: readonly [
                    "passed",
                    "vetoed"
                ];
            }
        ];
    };
    readonly tool: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly name: LoopFieldRule;
            readonly arguments: LoopFieldRule;
            readonly detach: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "result",
            "failed",
            "blocked"
        ];
        readonly uses: readonly [
            {
                readonly of: 'tool';
                readonly field: 'name';
            }
        ];
        readonly variants: readonly [
            {
                field: string;
                equals: boolean;
                outcomes: string[];
            }
        ];
    };
    readonly code: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly program: LoopFieldRule;
            readonly input: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "result",
            "failed",
            "blocked"
        ];
        readonly uses: readonly [
            {
                readonly of: 'tool';
                readonly name: 'Code';
            }
        ];
        readonly variants: readonly [
        ];
    };
    readonly runtime_context: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly blocks: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "read",
            "refused",
            "unavailable"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
        ];
    };
    readonly media: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly ref: LoopFieldRule;
            readonly as: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "result",
            "failed",
            "blocked"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
        ];
    };
    readonly chat: {
        readonly where: 'anywhere';
        readonly fields: Readonly<Record<string, LoopFieldRule>>;
        readonly outcomes: readonly [
            "reply",
            "failed",
            "blocked"
        ];
        readonly uses: readonly [
            {
                readonly of: 'model';
                readonly kind: 'llm';
            }
        ];
        readonly answers: readonly [
            Readonly<{
                on: string;
                at: readonly string[];
            }> & Readonly<{
                shapedBy: string;
            }>
        ];
        readonly variants: readonly [
        ];
    };
    readonly decide: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly model: LoopFieldRule;
            readonly name: LoopFieldRule;
            readonly state: LoopFieldRule;
            readonly instructions: LoopFieldRule;
            readonly options: LoopFieldRule;
            readonly questions: LoopFieldRule;
        };
        readonly outcomes: string[];
        readonly named: 'options';
        readonly uses: readonly [
            {
                readonly of: 'model';
                readonly kind: 'decisions';
                readonly field: 'model';
            }
        ];
        readonly variants: readonly [
        ];
    };
    readonly generate: {
        readonly where: 'anywhere';
        readonly fields: Readonly<Record<string, LoopFieldRule>>;
        readonly outcomes: readonly [
            "made",
            "failed",
            "blocked"
        ];
        readonly uses: readonly [
            {
                readonly of: 'model';
                readonly kind: 'generation';
            }
        ];
        readonly variants: readonly [
        ];
    };
    readonly embed: {
        readonly where: 'anywhere';
        readonly fields: Readonly<Record<string, LoopFieldRule>>;
        readonly outcomes: readonly [
            "placed",
            "failed",
            "blocked"
        ];
        readonly uses: readonly [
            {
                readonly of: 'model';
                readonly kind: 'embedding';
            }
        ];
        readonly variants: readonly [
        ];
    };
    readonly rerank: {
        readonly where: 'anywhere';
        readonly fields: Readonly<Record<string, LoopFieldRule>>;
        readonly outcomes: readonly [
            "ranked",
            "failed",
            "blocked"
        ];
        readonly uses: readonly [
            {
                readonly of: 'model';
                readonly kind: 'rerank';
            }
        ];
        readonly variants: readonly [
        ];
    };
    readonly live_open: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly model: LoopFieldRule;
            readonly instructions: LoopFieldRule;
            readonly history: LoopFieldRule;
            readonly conversation: LoopFieldRule;
            readonly voice: LoopFieldRule;
            readonly media: LoopFieldRule;
            readonly asks: LoopFieldRule;
        };
        readonly exclusive: readonly [
            "conversation",
            "history"
        ];
        readonly outcomes: readonly [
            "opened",
            "failed",
            "blocked"
        ];
        readonly uses: readonly [
            {
                readonly of: 'model';
                readonly kind: 'live';
            }
        ];
        readonly variants: readonly [
        ];
    };
    readonly live_say: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly call: LoopFieldRule;
            readonly use: LoopFieldRule;
            readonly about: LoopFieldRule;
            readonly content: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "taken",
            "seen",
            "refused",
            "unavailable"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
        ];
    };
    readonly live_end: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly call: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "requested",
            "settled",
            "unavailable"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
        ];
    };
    readonly live_relay: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly call: LoopFieldRule;
            readonly heard: LoopFieldRule;
            readonly wake: LoopFieldRule;
            readonly errand: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "given",
            "refused"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
        ];
    };
    readonly agent: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly mode: LoopFieldRule;
            readonly agent: LoopFieldRule;
            readonly instruction: LoopFieldRule;
            readonly loop: LoopFieldRule;
            readonly model: LoopFieldRule;
            readonly effort: LoopFieldRule;
            readonly expectation: LoopFieldRule;
            readonly shape: LoopFieldRule;
            readonly isolated: LoopFieldRule;
            readonly name: LoopFieldRule;
            readonly detach: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "report",
            "failed",
            "withdrawn",
            "blocked"
        ];
        readonly uses: readonly [
            {
                readonly of: 'tool';
                readonly name: 'Agents';
            },
            {
                readonly of: 'definition';
                readonly field: 'agent';
            }
        ];
        readonly answers: readonly [
            LoopAnswerRule,
            {
                readonly on: 'report';
                readonly at: readonly [
                    "data",
                    "report"
                ];
                readonly fields: readonly [
                ];
            },
            {
                readonly on: 'report';
                readonly at: readonly [
                    "data",
                    "value"
                ];
                readonly shapedBy: 'shape';
            }
        ];
        readonly variants: readonly [
            {
                field: string;
                equals: boolean;
                outcomes: string[];
            }
        ];
    };
    readonly select_loop: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly loop: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "selected",
            "refused",
            "blocked",
            "unavailable",
            "unknown"
        ];
        readonly uses: readonly [
            {
                readonly of: 'tool';
                readonly name: 'Loops';
            }
        ];
        readonly variants: readonly [
        ];
    };
    readonly workflow: {
        readonly where: 'anywhere';
        readonly fields: {
            readonly name: LoopFieldRule;
            readonly input: LoopFieldRule;
            readonly detach: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "result",
            "failed",
            "withdrawn",
            "blocked"
        ];
        readonly uses: readonly [
            {
                readonly of: 'tool';
                readonly name: 'DynamicWorkflow';
            },
            {
                readonly of: 'workflow';
                readonly field: 'name';
            }
        ];
        readonly answers: readonly [
            LoopAnswerRule,
            {
                readonly on: 'result';
                readonly at: readonly [
                    "data",
                    "report"
                ];
                readonly fields: readonly [
                ];
            }
        ];
        readonly variants: readonly [
            {
                field: string;
                equals: boolean;
                outcomes: string[];
            }
        ];
    };
    readonly finish: {
        readonly where: 'top';
        readonly fields: {
            readonly reply: LoopFieldRule;
        };
        readonly outcomes: readonly [
            "vetoed"
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
        ];
    };
    readonly fail: {
        readonly where: 'top';
        readonly fields: {
            readonly reason: LoopFieldRule;
            readonly cause: LoopFieldRule;
            readonly vetoable: LoopFieldRule;
        };
        readonly outcomes: readonly [
        ];
        readonly uses: readonly [
        ];
        readonly variants: readonly [
            {
                readonly field: 'vetoable';
                readonly equals: true;
                readonly outcomes: readonly [
                    "vetoed"
                ];
            }
        ];
    };
};
```

## 声明文件 `loop-check.d.ts`

```ts
import type { JsonLimits } from '@omne-harness/json-text';
import { type Outcome } from '@omne-harness/operation-result';
import { type LoopNodeCatalog } from './loop-catalog.ts';
import { type LoopGraph, type LoopGraphProblem } from './loop-graph.ts';
export declare const LOOP_GRAPH_LIMITS: JsonLimits;
export declare function parseLoopGraph(raw: unknown, catalog: LoopNodeCatalog): Outcome<LoopGraph, readonly LoopGraphProblem[]>;
```

## 声明文件 `loop-definition.d.ts`

```ts
import { type CategoryDisplay, type JudgeContext } from '@omne-harness/assets';
import { type Outcome } from '@omne-harness/operation-result';
import type { LoopPointPosition } from './extensions.ts';
import { type LoopGraphProblem } from './loop-graph.ts';
import { OFFICIAL_LOOP_NAME, OFFICIAL_LOOP_NAMES } from './loop-name.ts';
import type { LoopData } from './loop-record.ts';
export declare const LOOP_FILE = "LOOP.md";
export declare const LOOP_GRAPH_FILE = "loop.json";
export declare const LOOP_POINT_ALLOWS: readonly [
    'rewrite',
    'inject',
    'veto',
    'ask'
];
export type LoopPointAllow = (typeof LOOP_POINT_ALLOWS)[number];
export type LoopPointDeclaration = Readonly<{
    name: string;
    side: 'before' | 'after';
    shape: Readonly<Record<string, unknown>>;
    allows: readonly LoopPointAllow[];
    rewritable: readonly (readonly string[])[];
}>;
export type LoopDefinition = Readonly<{
    name: string;
    summary: string;
    description: string;
    graph: LoopData;
    points: readonly LoopPointDeclaration[];
}>;
export type LoopDefinitionRefusal = 'invalid-name' | 'name-mismatch' | 'invalid-summary' | 'invalid-description' | 'invalid-graph' | 'invalid-points' | 'unknown-field';
export type LoopDefinitionProblem = Readonly<{
    code: LoopDefinitionRefusal;
    reason: string;
}>;
export declare const LOOP_POINT_POSITION: RegExp;
export { OFFICIAL_LOOP_NAME, OFFICIAL_LOOP_NAMES };
type Plain = Readonly<Record<string, unknown>>;
type Decoded<Value> = Outcome<Value, LoopDefinitionProblem>;
export declare const isPlain: (value: unknown) => value is Plain;
export declare const unread: (value: Plain, known: readonly string[]) => string | undefined;
export declare function freezeDeep<T>(value: T): T;
export declare const loopGraphProblemText: ({ node, exit, reason }: LoopGraphProblem) => string;
export declare function checkLoopGraph(value: unknown, points: readonly LoopPointDeclaration[]): Outcome<LoopData, string>;
export declare function plainOf(body: unknown): Plain | undefined;
export declare const loopPointPosition: (loop: string, point: string) => LoopPointPosition;
export declare const isLoopPointPosition: (value: unknown) => value is LoopPointPosition;
export declare function pointObjectProblem(point: LoopPointDeclaration, object: unknown): Promise<string | null>;
export declare function decodeLoopDefinition(body: unknown, context?: JudgeContext): Decoded<LoopDefinition>;
export declare const loopDefinitionCategoryDisplay: CategoryDisplay;
```

## 声明文件 `loop-expression.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import type { LoopData } from './loop-record.ts';
export declare function checkLoopExpression(source: string, readable: readonly string[]): string | null;
export type ReadPath = readonly (string | null)[];
export declare function pathsRead(source: string, name: string): readonly ReadPath[];
export declare function evaluateLoopExpression(source: string, data: Readonly<Record<string, LoopData>>): Outcome<LoopData, string>;
```

## 声明文件 `loop-fit.d.ts`

```ts
import type { ModelKind } from '@omne-harness/model-contract';
import type { AgentDefinition } from './definition.ts';
import type { LoopNodeCatalog } from './loop-catalog.ts';
import { type LoopCallNode, type LoopGraph, type LoopRegion } from './loop-graph.ts';
import type { LoopData } from './loop-record.ts';
export type LoopNeeds = Readonly<{
    tools: readonly string[];
    definitions: readonly string[];
    modelKinds: readonly ModelKind[];
    workflows: readonly string[];
}>;
export type LoopNames = Readonly<{
    kind: 'any';
}> | Readonly<{
    kind: 'listed';
    names: readonly string[];
}>;
export type LoopKinds = Readonly<{
    kind: 'any';
}> | Readonly<{
    kind: 'listed';
    kinds: readonly ModelKind[];
}>;
export type LoopStanding = Readonly<{
    default: string | null;
    scope: LoopNames;
    tools: readonly string[];
    definitions: LoopNames;
    modelKinds: LoopKinds;
    workflows: LoopNames;
}>;
export type LoopLack = Readonly<{
    what: 'scope';
    loop: string;
}> | Readonly<{
    what: 'tool' | 'definition' | 'workflow';
    name: string;
}> | Readonly<{
    what: 'model-kind';
    kind: ModelKind;
}> | Readonly<{
    what: 'live-loop';
    node: string;
    loop: string;
}>;
export type LoopFit = Readonly<{
    fits: true;
}> | Readonly<{
    fits: false;
    lacks: readonly [
        LoopLack,
        ...LoopLack[]
    ];
}>;
export declare function writtenNames(node: LoopCallNode, field: string): string[];
export declare const LIVE_FROM_LIVE = "a session a live loop dispatches cannot run a live loop";
export declare function loopNeeds(graph: LoopGraph, catalog: LoopNodeCatalog): LoopNeeds;
export declare function loopFit(loop: string, needs: LoopNeeds, standing: LoopStanding): LoopFit;
export declare function loopGraphDispatches(graph: LoopRegion): boolean;
export declare function loopGraphNeeds(graph: LoopData, catalog: LoopNodeCatalog): LoopNeeds;
export type LoopAsks = LoopNeeds;
export type LoopFacts = Pick<LoopStanding, 'definitions' | 'modelKinds' | 'workflows'> & Readonly<{
    found: readonly string[];
}>;
export declare const withLoopFacts: (standing: LoopStanding, { found, ...facts }: LoopFacts) => LoopStanding;
export declare const loopLackMayPass: (lack: LoopLack, { tools }: Pick<LoopStanding, 'tools'>) => boolean;
export declare function definitionLoopStanding(definition: Pick<AgentDefinition, 'references' | 'defaultLoop' | 'allowedLoops'>): LoopStanding;
export declare function loopLackText(lack: LoopLack): string;
```

## 声明文件 `loop-graph.d.ts`

```ts
import type { LoopData } from './loop-record.ts';
export type LoopBound = Readonly<{
    by: 'budget';
}> | Readonly<{
    by: 'count';
    max: number;
    exhausted: string;
}>;
export type LoopRoute = Readonly<{
    to: string;
    set: Readonly<Record<string, string>>;
    back: LoopBound | null;
}>;
export type LoopExit = Readonly<{
    guarded: readonly (LoopRoute & Readonly<{
        when: string;
    }>)[];
    otherwise: LoopRoute;
}>;
export type LoopField = Readonly<{
    form: 'expression';
    source: string;
}> | Readonly<{
    form: 'literal';
    value: LoopData;
}>;
export type LoopCallNode = Readonly<{
    kind: 'call';
    entry: string;
    request: Readonly<Record<string, LoopField>>;
    exits: Readonly<Record<string, LoopExit>>;
    unattended: string | null;
}>;
export type LoopChoiceNode = Readonly<{
    kind: 'choice';
    evaluated: LoopExit;
}>;
export type LoopMapNode = Readonly<{
    kind: 'map';
    over: string;
    limit: number | null;
    body: LoopRegion;
}> & (Readonly<{
    join: 'settle';
    done: LoopExit;
}> | Readonly<{
    join: 'first';
    won: LoopExit;
    none: LoopExit;
}>);
export type LoopReturnNode = Readonly<{
    kind: 'return';
    value: string | null;
}>;
export type LoopRaiseNode = Readonly<{
    kind: 'raise';
    reason: string | null;
}>;
export type LoopNode = LoopCallNode | LoopChoiceNode | LoopMapNode | LoopReturnNode | LoopRaiseNode;
export type LoopRegion = Readonly<{
    start: string;
    vars: Readonly<Record<string, LoopData>>;
    nodes: Readonly<Record<string, LoopNode>>;
}>;
declare const checked: unique symbol;
export type LoopGraph = LoopRegion & Readonly<{
    [checked]: true;
}>;
export type LoopGraphProblemCode = 'malformed' | 'unknown-start' | 'invalid-name' | 'unknown-kind' | 'misplaced-kind' | 'unknown-field' | 'missing-field' | 'invalid-field' | 'missing-exit' | 'extra-exit' | 'invalid-table' | 'invalid-bound' | 'unknown-target' | 'unknown-variable' | 'invalid-expression' | 'unbounded-cycle' | 'unreachable';
export type LoopGraphProblem = Readonly<{
    code: LoopGraphProblemCode;
    path: readonly string[];
    node: string | null;
    exit: string | null;
    reason: string;
}>;
export declare function loopNodeExits(node: LoopNode): readonly (readonly [
    string,
    LoopExit
])[];
export declare function loopExitRoutes(exit: LoopExit): readonly LoopRoute[];
export type LoopWay = Readonly<{
    outcome: string;
    to: string;
    bound: boolean;
}>;
export declare function loopNodeWays(node: LoopNode): readonly LoopWay[];
export declare function loopCalls(region: LoopRegion): [
    name: string,
    node: LoopCallNode
][];
export declare function loopRegionReach({ start, nodes }: LoopRegion): ReadonlySet<string>;
export declare function loopGraphData({ start, vars, nodes }: LoopRegion): LoopData;
export {};
```

## 声明文件 `loop-journal.d.ts`

```ts
import type { AdoptedRequest, InputBatch, ModelReplyAdmission, Reply } from './evaluation.ts';
import type { AgentEventBody, CommandReceipt, ControlRecord, ExecutionMutation, ExecutionState } from './execution.ts';
import type { Access, Adoption, AgentExecutionId, Authority, DurableEvidence, ExecutionRevision } from './identity.ts';
import type { CallerCommit, EffectIntent, HandoffChange, OriginalInputAcceptance } from './journal.ts';
import type { LoopAdoptionPin, LoopRecordEntry } from './loop-record.ts';
import type { InvokeRuntimeContext, PendingHandoff } from './passages.ts';
export declare const LOOP_RECORD_SCHEMA: Adoption;
export type LoopJournalOpen<P> = ExecutionMutation<P> & Readonly<{
    originals: readonly [
        OriginalInputAcceptance,
        ...OriginalInputAcceptance[]
    ];
    runtime: InvokeRuntimeContext;
    adoption: LoopAdoptionPin;
}>;
export type LoopJournalCommit<P> = ExecutionMutation<P> & Readonly<{
    authority: Authority;
    expected: ExecutionRevision;
    append: readonly LoopRecordEntry[];
    events: readonly Exclude<AgentEventBody, {
        kind: 'ended' | 'entry';
    }>[];
    effects: readonly EffectIntent[];
    caller: CallerCommit;
    handoff?: Extract<HandoffChange, {
        kind: 'prepare' | 'resolve';
    }>;
    replyAdmission?: ModelReplyAdmission;
    adopted?: Readonly<{
        request: AdoptedRequest;
        coverage: DurableEvidence | null;
    }>;
}>;
export type LoopRecordRead = Readonly<{
    revision: ExecutionRevision;
    entries: readonly LoopRecordEntry[];
    inputWatermark: DurableEvidence;
    effects: readonly EffectIntent[];
    history: DurableEvidence;
    executionAttachment: Authority | null;
    lastAttachment: Authority;
    definition: Adoption;
    inputBatch: InputBatch | null;
    controls: readonly ControlRecord[];
    state: ExecutionState;
    handoff: PendingHandoff | null;
}>;
export interface AgentLoopJournal<P> {
    openLoop(input: LoopJournalOpen<P>): Reply<Readonly<{
        receipt: CommandReceipt;
        authority: Authority;
    }>>;
    appendLoop(input: LoopJournalCommit<P>): Reply<CommandReceipt>;
    loadLoop(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
    }>): Reply<LoopRecordRead>;
}
```

## 声明文件 `loop-line.d.ts`

```ts
import type { ContentReference } from '@omne-harness/content-block';
import type { InputBatch, Reply } from './evaluation.ts';
import type { Access, ActionId, AgentExecutionId, Authority, ConsumerRef } from './identity.ts';
import type { LoopData } from './loop-record.ts';
import type { Opening, OpeningRecipient } from './request.ts';
export type LoopRelayed = Readonly<{
    kind: 'heard';
    said: LoopData;
    wake: boolean;
}> | Readonly<{
    kind: 'errand';
    id: string;
    text: string | null;
    media: readonly ContentReference[];
    seq: number | null;
}>;
export interface LoopLiveLine<P> {
    give(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        call: string;
        item: LoopRelayed;
    }>): Reply<'taken' | Readonly<{
        refused: string;
    }>>;
}
export interface LoopOpenings<P> {
    prepare(input: Access<P> & Readonly<{
        advance: Authority;
        action: ActionId;
        position: ConsumerRef;
        inputs: InputBatch;
        recipient: OpeningRecipient;
        instructions: string;
    }>): Reply<Opening>;
}
```

## 声明文件 `loop-live.d.ts`

```ts
import { type LoopRegion } from './loop-graph.ts';
import type { LoopData } from './loop-record.ts';
export { LIVE_LOOP_NAME } from './loop-name.ts';
export declare function isLiveLoop(graph: LoopRegion): boolean;
export declare function isLiveLoopGraph(raw: LoopData): boolean;
export type LiveLoopDispatch = Readonly<{
    node: string;
    loop: string;
}>;
export declare function liveLoopDispatches(graph: LoopRegion): readonly LiveLoopDispatch[];
```

## 声明文件 `loop-name.d.ts`

```ts
export declare const LOOP_NAME_TEXT = "[A-Za-z][A-Za-z0-9_-]{0,63}";
export declare const LOOP_NAME: RegExp;
export declare const OFFICIAL_LOOP_NAME = "default";
export declare const LIVE_LOOP_NAME = "live";
export declare const OFFICIAL_LOOP_NAMES: readonly string[];
export declare function definitionLoopsProblem(defaultLoop: unknown, allowedLoops: unknown): string | undefined;
```

## 声明文件 `loop-named.d.ts`

```ts
import type { LoopData, LoopNamedCommand } from './loop-record.ts';
export type LoopNamedCall = Readonly<{
    command: LoopNamedCommand;
    fields: Readonly<Record<string, LoopData>>;
}>;
type Target = Readonly<{
    kind: string;
    named?: LoopNamedCommand;
}>;
export declare function loopNamedCallOf(target: Target, request: LoopData | undefined): LoopNamedCall | null;
export {};
```

## 声明文件 `loop-outcome.d.ts`

```ts
import type { ModelCallId, ModelFault } from '@omne-harness/model-contract';
import type { COMPACTION_FAILURES } from './compaction.ts';
import type { AgentConclusion, Failure } from './evaluation.ts';
import type { DurableEvidence } from './identity.ts';
export type LoopFailureCause = Readonly<{
    kind: 'no-reply';
    call: ModelCallId;
    fault: ModelFault | null;
}> | Readonly<{
    kind: 'cannot-fit';
    reason: 'fixed' | 'protected-floor' | 'after-compaction' | 'handoffs-spent';
}> | Readonly<{
    kind: 'compaction-failed';
    reason: (typeof COMPACTION_FAILURES)[number] | 'cancelled';
}> | Readonly<{
    kind: 'message-rejected';
}> | Readonly<{
    kind: 'model-refused';
    failure: 'denied' | 'invalid' | 'unsupported';
}>;
export type LoopFailure = Readonly<{
    diagnostic: string;
    at: string;
    cause: DurableEvidence;
}> & (Readonly<{
    kind: 'node-failed';
    category: 'exception' | 'invariant' | 'rejected';
    failureKind: Failure['kind'];
    node?: string;
}> | Readonly<{
    kind: 'request-rejected';
    field: string;
    reason: string;
}> | Readonly<{
    kind: 'extension-stop';
}> | Readonly<{
    kind: 'guard';
    limit: 'calls' | 'transitions';
}> | LoopFailureCause);
export type LoopOutcome = Readonly<{
    kind: 'complete';
}> | Readonly<{
    kind: 'cancelled';
}> | Readonly<{
    kind: 'fail';
    failure: LoopFailure;
}>;
export declare const loopConclusion: (outcome: LoopOutcome, basis: DurableEvidence) => AgentConclusion;
```

## 声明文件 `loop-package.d.ts`

```ts
import { type SyncBodyContract, type PackageLayout } from '@omne-harness/assets';
export declare const loopDefinitionLayout: PackageLayout;
export declare function loopBodyContract(): SyncBodyContract;
```

## 声明文件 `loop-ports.d.ts`

```ts
import type { Reply } from './evaluation.ts';
import type { Access, ActionId, AgentExecutionId, AgentOperationId, DurableEvidence } from './identity.ts';
import type { LoopDefinition } from './loop-definition.ts';
import type { LoopAsks, LoopFacts } from './loop-fit.ts';
import type { LoopNamedCall } from './loop-named.ts';
import type { LoopData } from './loop-record.ts';
import type { OpeningRecipient } from './request.ts';
import type { FixedModelRequest, ModelModality, ResultPart, Termination } from '@omne-harness/model-contract';
import type { ToolCallId } from '@omne-harness/tool-contract';
import type { ContentBlock, ContentReference } from '@omne-harness/content-block';
export type LoopChoice = Readonly<{
    kind: 'none';
}> | Readonly<{
    kind: 'named';
    name: string;
}> | Readonly<{
    kind: 'graph';
    digest: string;
}>;
export interface LoopSelection<P> {
    read(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
    }>): Reply<LoopChoice>;
}
export type ResolvedLoop = Readonly<{
    name: string;
    version: string;
    definition: LoopDefinition;
}>;
export type RunCancelAnswer = 'requested' | 'ended';
export interface RunCancels<P> {
    request(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        operation: AgentOperationId;
        reason: DurableEvidence;
    }>): Reply<RunCancelAnswer>;
}
export interface LoopGraphs<P> {
    read(input: Access<P> & Readonly<{
        digest: string;
        execution?: AgentExecutionId;
    }>): Reply<LoopData>;
}
export interface LoopDefinitions<P> {
    resolve(input: Access<P> & Readonly<{
        name: string;
        version?: string;
    }>): Reply<ResolvedLoop>;
    facts(input: Access<P> & Readonly<{
        asks: LoopAsks;
    }>): Reply<LoopFacts>;
}
export type LoopLiveModel = (Readonly<{
    kind: 'live';
}> & OpeningRecipient) | Readonly<{
    kind: 'refused';
    text: string;
}>;
export type LoopDecisionsModel = Readonly<{
    kind: 'decisions';
    route: string;
}> | Readonly<{
    kind: 'refused';
    text: string;
}>;
export type LoopNamedFormed = Readonly<{
    kind: 'formed';
    request: FixedModelRequest;
    fixed: DurableEvidence;
}> | Readonly<{
    kind: 'refused';
    text: string;
}>;
export interface LoopNamedCalls<P> {
    gate(call: LoopNamedCall): Readonly<{
        name: string;
        arguments: LoopData;
    }>;
    form(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        action: ActionId;
        call: LoopNamedCall;
    }>): Reply<LoopNamedFormed>;
    read(input: Readonly<{
        call: LoopNamedCall;
        termination: Termination;
        parts: readonly ResultPart[];
    }>): LoopData;
    live(input: Access<P> & Readonly<{
        model: string | null;
    }>): Reply<LoopLiveModel>;
    decisions?(input: Access<P>): Reply<LoopDecisionsModel>;
}
export interface LoopCallDestinations<P> {
    of(input: Access<P> & Readonly<{
        tool: string;
        arguments: LoopData;
        call: ToolCallId;
    }>): Reply<Readonly<Record<string, LoopData>> | null>;
}
export type LoopContextRead = Readonly<{
    kind: 'read';
    values: Readonly<Record<string, LoopData>>;
    missing: readonly Readonly<{
        block: string;
        cause: string;
    }>[];
}> | Readonly<{
    kind: 'refused';
    reason: string;
}> | Readonly<{
    kind: 'unavailable';
    reason: string;
}>;
export interface LoopContextReads<P> {
    read(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        blocks: readonly string[];
    }>): Reply<LoopContextRead>;
}
export type LoopMediaAnswer = Readonly<{
    kind: 'result';
    data: Readonly<Record<string, LoopData>>;
}> | Readonly<{
    kind: 'failed';
    reason: string;
}>;
export interface LoopMedia<P> {
    represent(input: Access<P> & Readonly<{
        ref: ContentReference;
        as: 'original' | 'text';
    }>): Reply<LoopMediaAnswer>;
}
export interface ResultRepresentations<P> {
    prepare(input: Access<P> & Readonly<{
        blocks: readonly ContentBlock[];
        capability: Readonly<{
            input: readonly ModelModality[];
            fileTypes: readonly string[];
        }>;
        signal: AbortSignal;
    }>): Reply<readonly ContentBlock[]>;
}
```

## 声明文件 `loop-record-codec.d.ts`

```ts
import { type LoopData, type LoopRecordEntry } from './loop-record.ts';
import { type Read } from './loop-record-reading.ts';
export declare function isLoopData(value: unknown): value is LoopData;
export declare function decodeLoopRecordEntry(value: unknown): Read<LoopRecordEntry>;
```

## 声明文件 `loop-record-reading.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
export type Plain = Readonly<Record<string, unknown>>;
export type Read<T> = Outcome<T, string>;
export declare function isPlain(value: unknown): value is Plain;
export declare function fields(value: unknown, keys: readonly string[], what: string): Read<Plain>;
export declare function text(value: unknown, what: string): Read<string>;
export declare function whole(value: unknown, least: number, what: string): Read<number>;
export declare function each<T>(value: unknown, read: (item: unknown) => Read<T>, what: string): Read<T[]>;
export declare function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): Read<T>;
export declare function identity<T>(read: (value: unknown) => Outcome<T, unknown>, value: unknown, what: string): {
    ok: T;
} | {
    failure: string;
};
export declare function refusedRequest<C extends object>(value: unknown, common: C): Read<Readonly<{
    kind: 'request-rejected';
    field: string;
    reason: string;
}> & C>;
```

## 声明文件 `loop-record-rules.d.ts`

```ts
export type LoopRecordRule = 'not-adopted' | 'adopted-again' | 'call-out-of-order' | 'after-cancel' | 'after-finish' | 'unknown-call' | 'withdrawn-unwaited' | 'not-asked' | 'unanswered' | 'answer-shape' | 'pass-again' | 'members-open' | 'not-passed' | 'not-a-pass' | 'member-out-of-order' | 'settled' | 'not-truncated' | 'not-external' | 'custody-reason' | 'already-cancelled' | 'finish-outcome' | 'obligations-open' | 'batch-shape' | 'acted-again' | 'not-in-batch' | 'judged-again' | 'card-open' | 'not-allowed' | 'not-denied' | 'sent-again' | 'not-sent' | 'barrier-closed' | 'out-of-order' | 'round-again' | 'unknown-card' | 'not-presented' | 'closing-reason' | 'not-compactable' | 'compacted-already' | 'not-compacting' | 'parent-settled' | 'nested-again' | 'member-waits' | 'said-again' | 'unslotted' | 'unsaid' | 'not-voidable' | 'not-live' | 'stopping-before-cancel' | 'stopping-again';
export type LoopRecordBreak = Readonly<{
    at: number;
    rule: LoopRecordRule;
}>;
```

## 声明文件 `loop-record-shape.d.ts`

```ts
import type { ActionId, AgentOperationId, CardRoundId, ConsumptionId, DurableEvidence, InputBatchId, PassageId } from './identity.ts';
import type { TruncationSource } from '@omne-harness/model-contract';
import type { LoopAct, LoopSlot, LoopVerdict } from './loop-act.ts';
import type { Preparation } from './request.ts';
import type { CompactionTaskIdentity } from './compaction.ts';
import type { LoopFailure, LoopFailureCause, LoopOutcome } from './loop-outcome.ts';
import type { LoopAttendance } from './loop-unattended.ts';
import type { ConsumerRef } from './identity.ts';
export type CallNo = number;
export type LoopData = null | boolean | number | string | readonly LoopData[] | Readonly<{
    [key: string]: LoopData;
}>;
export type LoopClosing = 'custody' | 'withdraw';
type PinnedTerms = Readonly<{
    attendance: LoopAttendance;
    closing: LoopClosing;
}>;
export type LoopAdoptionPin = (Readonly<{
    name: string;
    version: string;
}> & PinnedTerms) | (Readonly<{
    digest: string;
}> & PinnedTerms);
export declare const LOOP_NAMED_COMMANDS: readonly [
    'chat',
    'decide',
    'generate',
    'embed',
    'rerank',
    'live'
];
export type LoopNamedCommand = (typeof LOOP_NAMED_COMMANDS)[number];
export type LoopIssueTarget = Readonly<{
    kind: 'model';
    action: ActionId;
    named?: LoopNamedCommand;
}> | Readonly<{
    kind: 'tool';
    tool: string;
    action: ActionId;
}> | Readonly<{
    kind: 'compact';
    action: ActionId;
}>;
export type LoopReadFrom = 'runtime_context' | 'media';
export type LoopActTarget = Readonly<{
    kind: 'act';
    actions: readonly ActionId[];
}>;
export type LoopReadTarget = Readonly<{
    kind: 'read';
    from: LoopReadFrom;
    action: ActionId;
}>;
export type LoopLiveTarget = Readonly<{
    kind: 'live';
    act: 'say' | 'end' | 'relay';
    action: ActionId;
}>;
export type LoopAtOnceTarget = LoopReadTarget | LoopLiveTarget;
export type LoopEffectTarget = LoopIssueTarget | LoopActTarget | LoopAtOnceTarget;
export type LoopFinishTarget = Readonly<{
    kind: 'finish';
    outcome: Readonly<{
        kind: 'complete';
    }> | Readonly<{
        kind: 'fail';
        failure: LoopFailure;
    }>;
    vetoable?: true;
}>;
export type LoopDroppedBlock = Readonly<{
    kind: 'text' | 'thinking' | 'voice';
}> | Readonly<{
    kind: 'tool-call';
    name: string;
}>;
export type LoopCutSource = TruncationSource | 'stream-broken';
export type LoopAnswer = Readonly<{
    kind: 'received';
    consumption: ConsumptionId;
}> | Readonly<{
    kind: 'truncated';
    consumption: ConsumptionId;
    source: LoopCutSource;
    dropped: readonly LoopDroppedBlock[];
    nothingKept?: true;
}> | Readonly<{
    kind: 'rejected';
    consumption: ConsumptionId;
    reason: string;
}> | Readonly<{
    kind: 'inline';
    value: LoopData;
}> | Readonly<{
    kind: 'slots';
}> | Readonly<{
    kind: 'failed';
    consumption: ConsumptionId | null;
    cause: LoopFailureCause;
    diagnostic: string;
}> | Readonly<{
    kind: 'handed-off';
    consumption: ConsumptionId;
    diagnostic: string;
}>;
export type NeededCompaction = Extract<Preparation, {
    kind: 'needs-compaction';
}>;
export type LoopCompactionTask = Readonly<{
    task: CompactionTaskIdentity;
    consumption: ConsumptionId;
    consumer: ConsumerRef;
}>;
export declare const LOOP_CARD_CLOSINGS: readonly [
    'invalidated',
    'superseded',
    'refused',
    'cancelled',
    'released',
    'withdrawn'
];
export type LoopCardClosing = (typeof LOOP_CARD_CLOSINGS)[number];
export declare const AGENT_POINTS: readonly [
    'execution_started',
    'before_model_call',
    'after_model_call',
    'before_action',
    'after_action',
    'before_terminal',
    'after_terminal'
];
export type AgentPoint = (typeof AGENT_POINTS)[number];
export type AgentPassOutcome = 'go' | 'veto';
export type LoopRecordEntry = Readonly<{
    kind: 'adopted';
    adoption: LoopAdoptionPin;
}> | Readonly<{
    kind: 'taken';
    call: CallNo;
    batch: InputBatchId;
}> | Readonly<{
    kind: 'asked';
    call: CallNo;
    target: LoopEffectTarget;
    request: LoopData;
}> | Readonly<{
    kind: 'issued';
    call: CallNo;
    target: LoopIssueTarget | LoopFinishTarget;
}> | Readonly<{
    kind: 'blocked';
    call: CallNo;
    target: LoopIssueTarget | LoopReadTarget;
    by: string;
    reason: string;
}> | Readonly<{
    kind: 'pass-opened';
    call: CallNo;
    point: string;
    object: LoopData;
    chain: readonly string[];
}> | Readonly<{
    kind: 'member';
    call: CallNo;
    index: number;
    conclusion: LoopData;
}> | Readonly<{
    kind: 'withdrawing';
    call: CallNo;
    of: CallNo;
}> | Readonly<{
    kind: 'agent-pass';
    call: number;
    point: AgentPoint;
    action: ActionId | null;
    chain: readonly string[];
}> | Readonly<{
    kind: 'agent-member';
    call: number;
    point: AgentPoint;
    action: ActionId | null;
    index: number;
    conclusion: LoopData;
}> | Readonly<{
    kind: 'agent-passed';
    call: number;
    point: AgentPoint;
    action: ActionId | null;
    outcome: AgentPassOutcome;
    effect: LoopData;
}> | Readonly<{
    kind: 'reminded';
    call: number;
    point: string;
    action: ActionId | null;
    index: number;
}> | Readonly<{
    kind: 'truncation-reminded';
    call: CallNo;
}> | Readonly<{
    kind: 'again-reminded';
    call: CallNo;
}> | Readonly<{
    kind: 'judged';
    call: CallNo;
    action: ActionId;
    verdict: LoopVerdict;
}> | Readonly<{
    kind: 'nested-asked';
    call: CallNo;
    parent: ActionId;
    ordinal: number;
    request: LoopData;
}> | Readonly<{
    kind: 'nested-judged';
    call: CallNo;
    parent: ActionId;
    ordinal: number;
    verdict: LoopVerdict;
}> | Readonly<{
    kind: 'member-asked';
    call: CallNo;
    action: ActionId;
    use: 'run' | 'judge';
    request: LoopData;
}> | Readonly<{
    kind: 'sent';
    call: CallNo;
    action: ActionId;
    untilMs?: number;
}> | Readonly<{
    kind: 'slot';
    call: CallNo;
    action: ActionId;
    slot: LoopSlot;
}> | Readonly<{
    kind: 'said';
    call: CallNo;
    action: ActionId;
}> | Readonly<{
    kind: 'card-opened';
    call: number;
    action: ActionId | null;
    point: string;
    passage: PassageId;
    round: CardRoundId;
    request: LoopData;
}> | Readonly<{
    kind: 'card-presented';
    round: CardRoundId;
    cards: readonly DurableEvidence[];
}> | Readonly<{
    kind: 'card-answered';
    round: CardRoundId;
    answer: LoopData;
}> | Readonly<{
    kind: 'card-closed';
    round: CardRoundId;
    why: Exclude<LoopCardClosing, 'released'>;
}> | Readonly<{
    kind: 'card-closed';
    round: CardRoundId;
    why: 'released';
    control: AgentOperationId;
}> | Readonly<{
    kind: 'fed';
    call: CallNo;
    answer: LoopAnswer;
}> | Readonly<{
    kind: 'live-ended';
    call: CallNo;
}> | Readonly<{
    kind: 'stopping';
    call: CallNo;
    action: ActionId;
}> | Readonly<{
    kind: 'compaction-needed';
    call: CallNo;
    preparation: NeededCompaction;
}> | Readonly<{
    kind: 'compacting';
    call: CallNo;
    task: LoopCompactionTask;
}> | Readonly<{
    kind: 'compacted';
    call: CallNo;
    transition: DurableEvidence;
}> | Readonly<{
    kind: 'custody';
    call: CallNo;
    action: ActionId | null;
    why: 'background' | 'cancel';
}> | Readonly<{
    kind: 'cancelled';
    control: AgentOperationId;
}> | Readonly<{
    kind: 'finished';
    outcome: LoopOutcome;
    standing: LoopFinalStanding;
}> | Readonly<{
    kind: 'voided';
    call: CallNo;
    action: ActionId;
    cause: 'not-accepted' | 'lost';
    again: ActionId | null;
    basis: DurableEvidence;
}>;
type CallOpening = Extract<LoopRecordEntry, {
    kind: 'taken' | 'asked';
}> | (Extract<LoopRecordEntry, {
    kind: 'issued' | 'blocked';
}> & Readonly<{
    request?: LoopData;
}>);
type CallSettling = Readonly<{
    fed: boolean;
    held: boolean;
}>;
export type LoopCall = (CallOpening & CallSettling) | (Readonly<{
    kind: 'withdrawal';
    call: CallNo;
    of: CallNo;
}> & CallSettling) | (Readonly<{
    kind: 'pass';
    call: CallNo;
    point: string;
    object: LoopData;
    chain: readonly string[];
}> & CallSettling & Readonly<{
    members: number;
    reminded: readonly number[];
}>);
export type LoopNested = Readonly<{
    call: CallNo;
    parent: ActionId;
    ordinal: number;
    action: ActionId;
    verdict: LoopVerdict | null;
}>;
export type LoopCardState = 'opened' | 'presented' | 'answered' | 'closed';
export type LoopCard = Readonly<{
    call: number;
    action: ActionId | null;
    point: string;
    passage: PassageId;
    round: CardRoundId;
    state: LoopCardState;
    closing: LoopCardClosing | null;
    cards: readonly DurableEvidence[];
}>;
export type LoopRecordState = Readonly<{
    kind: 'open';
}> | Readonly<{
    kind: 'cancelled';
    control: AgentOperationId;
}> | Readonly<{
    kind: 'finished';
    outcome: LoopOutcome;
    standing: LoopFinalStanding;
}>;
export type LoopCallAnswer = Readonly<{
    kind: 'heard';
    value: LoopData;
}> | Readonly<{
    kind: 'withdrawn';
}>;
export type LoopExitCount = Readonly<{
    node: string;
    exit: string;
    to: string;
    times: number;
}>;
export type LoopShareCount = Readonly<{
    node: string;
    returned: number;
    raised: number;
    withdrawn: number;
}>;
export type LoopStopCount = Readonly<{
    node: string;
    times: number;
}>;
export type LoopFinalStanding = Readonly<{
    exits: readonly LoopExitCount[];
    shares: readonly LoopShareCount[];
    stopped: readonly LoopStopCount[];
}>;
export type AgentPass = Readonly<{
    call: number;
    point: AgentPoint;
    action: ActionId | null;
    chain: readonly string[];
    members: number;
    outcome: AgentPassOutcome | null;
    effect: LoopData | null;
    reminded: readonly number[];
}>;
export type LoopCut = Readonly<{
    call: CallNo;
    source: LoopCutSource;
    dropped: readonly LoopDroppedBlock[];
    nothingKept?: true;
    reminded: boolean;
}>;
export type LoopCompaction = Readonly<{
    call: CallNo;
    preparation: NeededCompaction;
    compact: CallNo | null;
    task: LoopCompactionTask | null;
    transition: DurableEvidence | null;
}>;
export type LoopRecordView = Readonly<{
    adoption: LoopAdoptionPin;
    calls: readonly LoopCall[];
    passes: readonly AgentPass[];
    acts: readonly LoopAct[];
    cards: readonly LoopCard[];
    compactions: readonly LoopCompaction[];
    nested: readonly LoopNested[];
    cuts: readonly LoopCut[];
    fed: readonly CallNo[];
    openLive: readonly CallNo[];
    voided: readonly Pick<Extract<LoopRecordEntry, {
        kind: 'voided';
    }>, 'call' | 'action' | 'cause'>[];
    stopping: readonly ActionId[];
    state: LoopRecordState;
    length: number;
}>;
export type LoopObligation = Readonly<{
    call: CallNo;
    kind: 'model' | 'tool' | 'compact' | 'act';
    action: ActionId;
}> | Readonly<{
    call: CallNo;
    kind: 'pass';
}> | Readonly<{
    call: number;
    kind: 'card';
    round: CardRoundId;
}>;
export type LoopHumanWait = Readonly<{
    call: number;
    action: ActionId | null;
    point: string;
    passage: PassageId;
    round: CardRoundId;
    cards: readonly DurableEvidence[];
}>;
export declare const NEEDS_COMPACTION = "needs-compaction";
export {};
```

## 声明文件 `loop-record-slot.d.ts`

```ts
import type { LoopSlot } from './loop-act.ts';
import { type Read } from './loop-record-reading.ts';
export declare function slot(value: unknown): Read<LoopSlot>;
```

## 声明文件 `loop-record.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import type { ActionId } from './identity.ts';
import type { LoopAct } from './loop-act.ts';
import type { LoopRecordBreak } from './loop-record-rules.ts';
export * from './loop-record-shape.ts';
import type { CallNo, LoopAtOnceTarget, LoopEffectTarget, LoopRecordEntry, AgentPass, LoopRecordView, LoopObligation, LoopHumanWait } from './loop-record-shape.ts';
type FoldLoopRecord = (entries: readonly LoopRecordEntry[]) => Outcome<LoopRecordView, LoopRecordBreak>;
export declare function loopRecordFold(): FoldLoopRecord;
export declare function foldLoopRecord(entries: readonly LoopRecordEntry[]): Outcome<LoopRecordView, LoopRecordBreak>;
export declare function extendLoopRecord(view: LoopRecordView, entries: readonly LoopRecordEntry[]): Outcome<LoopRecordView, LoopRecordBreak>;
type Passing = Pick<AgentPass, 'call' | 'action'> & Readonly<{
    point: string;
}>;
export declare const loopPass: (view: LoopRecordView, passing: Passing) => AgentPass | undefined;
export declare const loopActs: (view: LoopRecordView, call: CallNo) => readonly LoopAct[];
export declare function loopOpenTail(view: Pick<LoopRecordView, 'calls' | 'acts' | 'openLive'>): Pick<LoopRecordView, 'calls' | 'acts'>;
export declare function loopObligations(view: LoopRecordView): readonly LoopObligation[];
export declare function loopHumanWaits(view: LoopRecordView): readonly LoopHumanWait[];
export declare function loopSendable(view: LoopRecordView, call: CallNo): readonly ActionId[];
export declare function loopVoidable(view: Pick<LoopRecordView, 'calls' | 'acts'>, call: CallNo, action: ActionId): 'model' | 'tool' | null;
export declare function answersAtOnce(target: LoopEffectTarget): target is LoopAtOnceTarget;
```

## 声明文件 `loop-standing.d.ts`

```ts
import type { ExecutionRevision } from './identity.ts';
import type { LoopExitCount } from './loop-record-shape.ts';
export type LoopWalked = Readonly<{
    node: string;
    exit: string;
    route: number;
    times: number;
    max: number | null;
}>;
export type LoopRegionStanding = Readonly<{
    node: string;
    call: number | null;
    walked: readonly LoopWalked[];
    shares: readonly LoopShareStanding[] | null;
}>;
export type LoopShareStanding = 'unopened' | 'returned' | 'raised' | 'withdrawn' | (LoopRegionStanding & Readonly<{
    withdrawn: boolean;
}>);
export type LoopDetachedStanding = Readonly<{
    node: string;
    call: number;
    reference: string;
    session?: string;
}>;
export type LoopStood = Readonly<{
    revision: ExecutionRevision;
    root: LoopRegionStanding;
    detached: readonly LoopDetachedStanding[];
    exits: readonly LoopExitCount[];
}>;
export type LoopStandingObservation = Readonly<{
    kind: 'standing';
    value: LoopStood;
}> | Readonly<{
    kind: 'absent';
}> | Readonly<{
    kind: 'ended';
    reason: 'closed' | 'denied' | 'retired' | 'unavailable';
}>;
```

## 声明文件 `loop-step-models.d.ts`

```ts
import type { LoopNodeCatalog } from './loop-catalog.ts';
import type { LoopData } from './loop-record.ts';
export type LoopStepModel = Readonly<{
    model?: string | undefined;
    effort?: string | undefined;
}>;
export declare function withStepModels(catalog: LoopNodeCatalog, graph: LoopData, models: Readonly<Record<string, LoopStepModel>>): Readonly<{
    graph: LoopData;
}> | Readonly<{
    problems: readonly string[];
}>;
```

## 声明文件 `loop-unattended.d.ts`

```ts
import { type LoopGraph } from './loop-graph.ts';
export type LoopAttendance = 'attended' | 'unattended';
export declare function unattendedLoopGraph(graph: LoopGraph): LoopGraph;
```

## 声明文件 `passages.d.ts`

```ts
import type { AgentPoint } from './loop-record.ts';
import type { PreparedCompactionCommit, CompactionOutcome } from './compaction.ts';
import type { Message } from '@omne-harness/message';
import type { ContentBlock } from '@omne-harness/content-block';
import type { JsonValue } from '@omne-harness/json-text';
import type { CallAccount } from '@omne-harness/call-account';
import type * as M from '@omne-harness/model-contract';
import type * as T from '@omne-harness/tool-contract';
import type { ActionToolCall, AgentConclusion, GuardFact, PendingCall, ProducedResult, Reply } from './evaluation.ts';
import type { AcceptedInput } from './execution.ts';
import type { Conclusion, DecisionCardDraft, Dimension, ExtensionInvocationMode, ExtensionOutput, ExtensionPosition, LoopExtensionDeclaration, LoopExtensionImplementation, LoopPointPosition } from './extensions.ts';
import type { Access, Adoption, ActionBatchId, ActionId, AgentExecutionId, AgentInstanceId, AgentOperationId, Authority, CardRoundId, ConsumerRef, DurableEvidence, ExecutionRevision, InputId, PassageId, StepId } from './identity.ts';
import type { Preparation } from './request.ts';
export type CapturedRead = Readonly<{
    schema: Adoption;
    value: JsonValue;
    source: DurableEvidence;
}>;
export type NamedCapturedRead = CapturedRead & Readonly<{
    need: string;
}>;
export type CardRequest = Readonly<{
    identity: string;
    schema: Adoption;
    value: JsonValue;
}>;
export type CardAnswer = Readonly<{
    kind: 'chosen';
    option: string;
    value: JsonValue | null;
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'declined';
    evidence: DurableEvidence;
}>;
export type CardRemark = Readonly<{
    kind: 'remark';
    text: string;
    evidence: DurableEvidence;
}>;
export type CardReply = CardAnswer | CardRemark | Readonly<{
    kind: 'pending';
}> | Readonly<{
    kind: 'invalidated';
    evidence: DurableEvidence;
}>;
export type PassageCard = Readonly<{
    identity: string;
    card: DurableEvidence;
    response: Exclude<CardReply, {
        kind: 'pending';
    }> | null;
    processed: DurableEvidence | null;
}>;
export type PassageOperationProgress<R> = Readonly<{
    kind: 'requested';
}> | Readonly<{
    kind: 'resolved';
    result: R;
}> | Readonly<{
    kind: 'applied';
    result: R;
    transition: DurableEvidence;
}>;
export type CardRoundProgress = Readonly<{
    kind: 'requested';
}> | Readonly<{
    kind: 'presented';
    cards: readonly PassageCard[];
}> | Readonly<{
    kind: 'answered';
    cards: readonly PassageCard[];
}> | Readonly<{
    kind: 'processed';
    cards: readonly PassageCard[];
    conclusion: DurableEvidence;
}> | Readonly<{
    kind: 'present-failed';
    failure: DurableEvidence;
}>;
export type CardRound = Readonly<{
    round: CardRoundId;
    ask: Conclusion & Readonly<{
        output: Extract<ExtensionOutput, {
            kind: 'ask';
        }>;
    }>;
    requests: readonly CardRequest[];
    progress: CardRoundProgress;
}>;
export type PassageOperation = Readonly<{
    action: ActionId;
    ordinal: number;
    input: DurableEvidence;
}> & (Readonly<{
    kind: 'producer';
    pending: Extract<PendingCall, {
        kind: 'model';
    }>;
    progress: PassageOperationProgress<Readonly<{
        result: ProducedResult;
        consumed: DurableEvidence;
    }>>;
}> | Readonly<{
    kind: 'read';
    owner: string;
    protocol: Adoption;
    query: JsonValue;
    progress: PassageOperationProgress<CapturedRead>;
}> | Readonly<{
    kind: 'guard';
    progress: PassageOperationProgress<GuardFact>;
}>);
export type PassageProgress = Readonly<{
    kind: 'requested';
    mode: ExtensionInvocationMode;
}> | Readonly<{
    kind: 'asked';
    rounds: readonly [
        CardRound,
        ...CardRound[]
    ];
}> | Readonly<{
    kind: 'resolved';
    rounds: readonly CardRound[];
    conclusion: Conclusion;
}> | Readonly<{
    kind: 'applied';
    rounds: readonly CardRound[];
    conclusion: Conclusion;
    transition: DurableEvidence;
}>;
export type Passage = Readonly<{
    id: PassageId;
    position: AgentPoint;
    dimension: Dimension | null;
    purpose: 'main' | null;
    action: ActionId | null;
    ordinal: number;
    declaration: LoopExtensionDeclaration;
    implementation: Adoption;
    input: DurableEvidence;
    effective: DurableEvidence;
    operations: readonly PassageOperation[];
    progress: PassageProgress;
}>;
export type Subject = Readonly<{
    execution: AgentExecutionId;
    conditions: DurableEvidence;
}> | Readonly<{
    preparation: Extract<Preparation, {
        kind: 'needs-compaction';
    }>;
}> | Readonly<{
    transition: PreparedCompactionCommit;
}> | Readonly<{
    purpose: 'main';
    preparation: Extract<Preparation, {
        kind: 'assembled';
    }>;
}> | Readonly<{
    purpose: 'main';
    call: M.ModelCallId;
    result: ProducedResult;
    reply: Message;
    termination: M.Termination;
    account: CallAccount | null;
}> | Readonly<{
    purpose: 'main';
    call: M.ModelCallId;
    request: M.LlmModelRequest;
    fault: M.ModelFault;
    dispatches: readonly M.DispatchRecord[];
    retry: M.RetryResolution | null;
}> | Readonly<{
    action: ActionId;
    original: ActionToolCall;
    effectiveArguments: string;
    definition: T.ToolDefinition;
    batch: readonly ActionId[];
}> | Readonly<{
    action: ActionId;
    candidate: Message;
    outcome: Readonly<{
        kind: 'denied';
        evidence: DurableEvidence;
    }> | Readonly<{
        kind: 'executed';
        result: ProducedResult;
        terminal: T.ToolTerminal;
    }>;
}> | Readonly<{
    batch: ActionBatchId;
    outcomes: readonly Readonly<{
        action: ActionId;
        outcome: 'denied' | 'executed';
        terminal: T.ToolTerminal | null;
    }>[];
}> | Readonly<{
    proposed: AgentConclusion;
    basis: DurableEvidence;
}> | Readonly<{
    terminal: AgentConclusion;
    disposition: DurableEvidence;
}>;
export type ChainSource = 'definition' | 'tenant' | 'system';
export type ChainMember = Readonly<{
    source: ChainSource;
    declaration: LoopExtensionDeclaration;
    implementation: Adoption;
}>;
export type ExtensionChain = Readonly<{
    pass: string;
    position: AgentPoint;
    dimension: Dimension | null;
    purpose: 'main' | null;
    members: readonly ChainMember[];
    basis: DurableEvidence | null;
    unread?: DurableEvidence;
}>;
export type EnabledExtension<Where extends ExtensionPosition = AgentPoint> = Readonly<{
    declaration: LoopExtensionDeclaration<Where>;
    implementation: Adoption;
}>;
export interface EnabledExtensions<P> {
    read(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        position: AgentPoint;
        dimension: Dimension | null;
        purpose: 'main' | null;
    }>): Reply<Readonly<{
        members: readonly EnabledExtension[];
        basis: DurableEvidence;
    }>>;
    readPoint?(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        point: LoopPointPosition;
    }>): Reply<Readonly<{
        members: readonly EnabledExtension<LoopPointPosition>[];
        basis: DurableEvidence;
    }>>;
}
export type LoopPointPassage = Readonly<{
    id: PassageId;
    position: LoopPointPosition;
    ordinal: number;
    declaration: LoopExtensionDeclaration<LoopPointPosition>;
    implementation: Adoption;
}>;
export interface ExtensionImplementations<P> {
    resolve(input: Access<P> & Readonly<{
        passage: Passage | LoopPointPassage;
    }>): Reply<LoopExtensionImplementation>;
}
export interface SystemExtensions<P> {
    resolve(input: Access<P> & Readonly<{
        passage: Passage | LoopPointPassage;
    }>): Reply<LoopExtensionImplementation>;
    readPoint(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        point: LoopPointPosition;
    }>): Reply<readonly EnabledExtension<LoopPointPosition>[]>;
    read(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        position: AgentPoint;
        dimension: Dimension | null;
        purpose: 'main' | null;
    }>): Reply<readonly EnabledExtension[]>;
}
export interface DecisionCards<P> {
    present(input: Access<P> & Readonly<{
        advance: Authority;
        passage: PassageId;
        round: CardRoundId;
        original: DurableEvidence;
        requests: readonly CardRequest[];
    }>): Reply<readonly DurableEvidence[]>;
    lookup(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        passage: PassageId;
        round: CardRoundId;
        original: DurableEvidence;
        requests: readonly CardRequest[];
    }>): Reply<Readonly<{
        kind: 'presented';
        cards: readonly DurableEvidence[];
    }> | Readonly<{
        kind: 'not-presented';
        exclusion: DurableEvidence;
    }> | Readonly<{
        kind: 'unknown';
    }>>;
    read(input: Access<P> & Readonly<{
        card: DurableEvidence;
    }>): Reply<CardReply>;
    invalidate(input: Access<P> & Readonly<{
        operation: AgentOperationId;
        execution: AgentExecutionId;
        passage: PassageId;
        round: CardRoundId;
        cards: readonly DurableEvidence[];
        reason: DurableEvidence;
    }>): Reply<readonly Readonly<{
        card: DurableEvidence;
        reply: Exclude<CardReply, {
            kind: 'pending';
        }>;
    }>[]>;
    changes(input: Access<P> & Readonly<{
        signal: AbortSignal;
    }>): AsyncIterable<void>;
}
export type DenialCategory = 'rule' | 'not-released' | 'prohibited' | 'card-closed' | 'guidance';
export type AdmissionDecision = Readonly<{
    kind: 'allow';
    evidence: DurableEvidence;
    notice?: string;
    releaseTarget?: string;
}> | Readonly<{
    kind: 'deny';
    category: DenialCategory;
    reason: string;
    evidence: DurableEvidence;
    notice?: string;
}> | Readonly<{
    kind: 'need-decision';
    card: DecisionCardDraft;
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'unavailable';
    diagnostic: string;
    wake?: Promise<void>;
}> | Readonly<{
    kind: 'undecidable';
    diagnostic: string;
    passing?: true;
}>;
export interface ActionAdmission<P> {
    admit(input: Access<P> & Readonly<{
        advance: Authority | null;
        execution: AgentExecutionId;
        passage: PassageId;
        action: ActionId;
        original: ActionToolCall;
        effectiveArguments: string;
        definition: Adoption;
        permissions: readonly NamedCapturedRead[];
        decision: Readonly<{
            card: DurableEvidence;
            answer: CardAnswer | CardRemark;
            questionDetail?: JsonValue;
        }> | null;
        batch?: Readonly<{
            id: ActionBatchId;
            pass: string;
        }>;
        nested?: Readonly<{
            parent: ActionId;
            ordinal: number;
        }>;
    }>): Reply<AdmissionDecision>;
}
export type NestedActionTarget = Readonly<{
    definition: Adoption;
    name: string;
    command: string | null;
    arguments: string;
}>;
export type NestedActionVerdict = Readonly<{
    kind: 'allowed';
    releaseTarget?: string;
}> | Readonly<{
    kind: 'denied';
    reason: string;
}> | Readonly<{
    kind: 'unanswerable';
    diagnostic: string;
}> | Readonly<{
    kind: 'moved';
}> | Readonly<{
    kind: 'asks';
}>;
export interface NestedActionAdmission<P> {
    admit(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        parent: ActionId;
        ordinal: number;
        target: NestedActionTarget;
        relation: 'foreground' | 'background';
        asking: boolean;
        signal: AbortSignal;
    }>): Promise<NestedActionVerdict>;
}
export type MessageSource = Readonly<{
    kind: 'external-input';
    input: InputId;
}> | Readonly<{
    kind: 'model-reply';
    step: StepId;
    action: ActionId;
    call: M.ModelCallId;
    result: ProducedResult;
}> | Readonly<{
    kind: 'tool-result';
    action: ActionId;
    call: T.ToolCallId;
    result: ProducedResult;
}> | Readonly<{
    kind: 'action-denied';
    action: ActionId;
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'reminder';
    passage: PassageId;
}> | Readonly<{
    kind: 'context-transition';
    transition: PreparedCompactionCommit;
}>;
export type InputEntry = Readonly<{
    kind: 'invoke';
    operation: AgentOperationId;
    execution: AgentExecutionId;
    initial: AcceptedInput;
}> | Readonly<{
    kind: 'submit';
    operation: AgentOperationId;
    execution: AgentExecutionId;
    value: AcceptedInput;
}>;
export type InvokeRuntimeContext = Readonly<{
    instance: AgentInstanceId;
    scope: DurableEvidence;
    definition: Adoption;
    grant: DurableEvidence | null;
}>;
export type SubmitDelivery = Readonly<{
    kind: 'runtime-view';
    instance: AgentInstanceId;
}> | Readonly<{
    kind: 'durable-view';
}>;
export type InputOrigin = Readonly<{
    kind: 'invoke';
    instance: AgentInstanceId;
    scope: DurableEvidence;
    definition: Adoption;
    grant: DurableEvidence | null;
}> | Readonly<{
    kind: 'submit';
    executionBinding: DurableEvidence;
    delivery: SubmitDelivery;
}>;
export type HandoffPosition = Readonly<{
    step: StepId;
    node: string;
    slot: string | null;
}>;
export type HandoffReference = Readonly<{
    kind: 'execution';
    execution: AgentExecutionId;
    operation: AgentOperationId;
}> | Readonly<{
    kind: 'input';
    execution: AgentExecutionId;
    entry: AgentOperationId;
    input: InputId;
}>;
export type PendingHandoff = Readonly<{
    kind: 'execution';
    reference: Extract<HandoffReference, {
        kind: 'execution';
    }>;
    predecessor: ExecutionRevision;
    position: HandoffPosition;
    source: Exclude<MessageSource, {
        kind: 'external-input';
    }>;
    candidate: Message;
    originalAdvance: Authority;
    predecessorHandoff: Extract<HandoffReference, {
        kind: 'execution';
    }> | null;
}>;
export type InputHandoff = Readonly<{
    kind: 'input';
    reference: Extract<HandoffReference, {
        kind: 'input';
    }>;
    entry: InputEntry;
    source: Extract<MessageSource, {
        kind: 'external-input';
    }>;
}>;
export type HandoffRequest = PendingHandoff | InputHandoff;
export type HandoffPrepare = Readonly<{
    kind: 'execution';
    request: PendingHandoff;
    advance: Authority;
}> | Readonly<{
    kind: 'invoke';
    request: InputHandoff;
    runtime: InvokeRuntimeContext;
}> | Readonly<{
    kind: 'submit';
    request: InputHandoff;
}>;
export type HandoffDecision = Readonly<{
    kind: 'prepared';
    message: Message;
    admission: DurableEvidence;
}> | Readonly<{
    kind: 'rejected';
    reason: string;
    evidence: DurableEvidence;
}>;
export type HandoffOutcome = Readonly<{
    request: HandoffRequest;
    origin: InputOrigin | null;
    provider: Adoption;
    qualification: DurableEvidence;
    record: DurableEvidence;
    decision: HandoffDecision;
}>;
export type HandoffResolution = Readonly<{
    kind: 'recorded';
    outcome: HandoffOutcome;
}> | Readonly<{
    kind: 'excluded';
    request: HandoffRequest;
    origin: InputOrigin | null;
    exclusion: DurableEvidence;
}> | Readonly<{
    kind: 'unknown';
    original: Readonly<{
        request: HandoffRequest;
        origin: InputOrigin | null;
        record: DurableEvidence;
    }> | null;
}>;
export type HandoffLookup = Readonly<{
    kind: 'execution';
    execution: AgentExecutionId;
    handoff: Extract<HandoffReference, {
        kind: 'execution';
    }>;
}> | Readonly<{
    kind: 'input-entry';
    execution: AgentExecutionId;
    operation: AgentOperationId;
    input: InputId;
}>;
export interface MessageHandoff<P> {
    prepare(input: Access<P> & HandoffPrepare): Reply<HandoffOutcome>;
    lookup(input: Access<P> & HandoffLookup): Reply<HandoffResolution>;
    exclude(input: Access<P> & Readonly<{
        request: PendingHandoff;
        control: AgentOperationId;
    }>): Reply<HandoffResolution>;
}
export type Material<B extends ContentBlock> = Readonly<{
    kind: 'model';
    result: ProducedResult;
    pages: readonly M.ResultPage[];
}> | Readonly<{
    kind: 'tool';
    result: ProducedResult;
    pages: readonly T.ResultPage<B>[];
}> | Readonly<{
    kind: 'facts';
    schema: Adoption;
    value: JsonValue;
}> | Readonly<{
    kind: 'compaction';
    result: ProducedResult;
    outcome: CompactionOutcome;
}>;
export type MaterialDescription = Readonly<{
    digest: string;
    size: number;
    kind: Material<ContentBlock>['kind'];
}>;
export type MaterialReaders = 'after-release' | 'until-release';
export interface AgentMaterials<P, B extends ContentBlock> {
    preserve(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        identity: string;
        consumer: ConsumerRef;
        value: Material<B>;
        readers?: MaterialReaders;
    }>): Reply<DurableEvidence>;
    read(input: Access<P> & Readonly<{
        source: DurableEvidence;
    }>): Reply<Material<B>>;
    describe(input: Access<P> & Readonly<{
        source: DurableEvidence;
    }>): Reply<MaterialDescription>;
}
export interface RegisteredReads<P> {
    read(input: Access<P> & Readonly<{
        action: ActionId;
        passage: PassageId;
        original: DurableEvidence;
        owner: string;
        protocol: Adoption;
        query: JsonValue;
    }>): Reply<Readonly<{
        kind: 'captured';
        value: CapturedRead;
    }> | Readonly<{
        kind: 'unknown';
    }>>;
    lookup(input: Access<P> & Readonly<{
        action: ActionId;
        passage: PassageId;
        original: DurableEvidence;
    }>): Reply<Readonly<{
        kind: 'captured';
        value: CapturedRead;
    }> | Readonly<{
        kind: 'excluded';
        evidence: DurableEvidence;
    }> | Readonly<{
        kind: 'unknown';
    }>>;
}
```

## 声明文件 `receiving.d.ts`

```ts
import type { CompactionTaskIdentity, CompactionResultIdentity } from './compaction.ts';
import type { CallAccount } from '@omne-harness/call-account';
import type { ContentBlock } from '@omne-harness/content-block';
import type * as M from '@omne-harness/model-contract';
import type * as T from '@omne-harness/tool-contract';
import type { PendingCall, Reply } from './evaluation.ts';
import type { CommandReceipt, ExecutionMutation } from './execution.ts';
import type { Access, Adoption, AgentExecutionId, AgentInstanceId, Authority, ConsumerRef, ConsumptionId, DurableEvidence } from './identity.ts';
import type { AgentJournal } from './journal.ts';
import type { AgentMaterials, Material } from './passages.ts';
export type StartFenceEntry = Readonly<{
    kind: 'start-fence';
    operation: T.ToolOperationId;
    guard: Readonly<{
        owner: string;
        resource: string;
        revision: string;
        evidence: DurableEvidence;
    }>;
    fence: DurableEvidence;
}>;
export type ReceivedDelivery = Readonly<{
    producer: 'compaction';
    key: Readonly<{
        kind: 'result';
        task: CompactionTaskIdentity;
        result: CompactionResultIdentity;
    }>;
}> | Readonly<{
    producer: 'model';
    key: Extract<M.ModelDeliveryKey, {
        kind: 'result';
    }>;
    accounts: readonly M.ModelAccountSnapshot[];
}> | Readonly<{
    producer: 'model';
    key: Extract<M.ModelDeliveryKey, {
        kind: 'account';
    }>;
    account: CallAccount;
}> | Readonly<{
    producer: 'model';
    key: Extract<M.ModelDeliveryKey, {
        kind: 'live';
    }>;
}> | Readonly<{
    producer: 'tool';
    key: Extract<T.ToolDeliveryKey, {
        kind: 'result';
    }>;
    account: CallAccount | null;
}> | Readonly<{
    producer: 'tool';
    key: Extract<T.ToolDeliveryKey, {
        kind: 'account';
    }>;
    account: CallAccount;
}> | Readonly<{
    producer: 'tool';
    key: Extract<T.ToolDeliveryKey, {
        kind: 'placeholder';
    }>;
}>;
export type ReceivedEntry = Readonly<{
    kind: 'received';
    delivery: ReceivedDelivery;
    consumer: ConsumerRef;
    consumption: ConsumptionId;
    material: DurableEvidence;
}>;
export type AgentJournalEntry = StartFenceEntry | ReceivedEntry;
export type JournalEntryRecord<P> = ExecutionMutation<P> & (Readonly<{
    authority: Authority;
    entry: StartFenceEntry;
}> | Readonly<{
    authority: null;
    entry: ReceivedEntry;
}>);
export type JournalEntryItem = Readonly<{
    sequence: string;
    entry: AgentJournalEntry;
}>;
export type JournalEntryPage = Readonly<{
    items: readonly JournalEntryItem[];
    next: string | null;
    caughtUp: boolean;
}>;
export interface AgentJournalEntries<P> {
    record(input: JournalEntryRecord<P>): Reply<CommandReceipt>;
    read(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        after: string | null;
        limit: number;
    }>): Reply<JournalEntryPage>;
    receivedOf(input: Access<P> & Readonly<{
        execution: AgentExecutionId;
        consumption: ConsumptionId;
    }>): Reply<readonly ReceivedEntry[]>;
}
export type ReceivedCommitInput<P, B extends ContentBlock> = ExecutionMutation<P> & Readonly<{
    entry: Omit<ReceivedEntry, 'material'>;
    material: Material<B>;
}>;
export type ReceivedCommitValue = Readonly<{
    receipt: CommandReceipt;
    entry: ReceivedEntry;
    saved: DurableEvidence;
}>;
export type ReceivedCommitResult = Readonly<{
    kind: 'committed';
    value: ReceivedCommitValue;
}> | Readonly<{
    kind: 'excluded';
    evidence: DurableEvidence;
}>;
export type ReceivedCommitQuery = ReceivedCommitResult | Readonly<{
    kind: 'unknown';
}>;
export interface AgentReceivedCommits<P, B extends ContentBlock> {
    commit(input: ReceivedCommitInput<P, B>): Reply<ReceivedCommitResult>;
    query(input: ExecutionMutation<P>): Reply<ReceivedCommitQuery>;
}
export interface AgentReceivedRecords<P> {
    query(input: ExecutionMutation<P>): Reply<ReceivedCommitQuery>;
}
export type ModelReceptionTarget = Readonly<{
    execution: AgentExecutionId;
    instance: AgentInstanceId;
    pending: Extract<PendingCall, {
        kind: 'model';
    }>;
}>;
export type ReceptionSettled = Readonly<{
    kind: 'settled';
    evidence: DurableEvidence;
}>;
export interface ModelReceptionTargets<P> {
    forExecution(input: Readonly<{
        access: Access<P>;
        execution: AgentExecutionId;
    }>): Reply<readonly ModelReceptionTarget[]>;
    resolve(input: Readonly<{
        access: Access<P>;
        consumer: ConsumerRef;
        reference: M.ModelInvocationRef;
        execution?: AgentExecutionId;
    }>): Reply<ModelReceptionTarget | ReceptionSettled>;
}
export type ToolReceptionTarget = Readonly<{
    execution: AgentExecutionId;
    instance: AgentInstanceId;
    definition: Adoption;
    pending: Extract<PendingCall, {
        kind: 'tool';
        association: 'associated';
    }>;
}>;
export interface ToolReceptionTargets<P> {
    resolve(input: Readonly<{
        access: Access<P>;
        consumer: ConsumerRef;
        reference: T.ToolInvocationRef;
        execution?: AgentExecutionId;
    }>): Reply<ToolReceptionTarget | ReceptionSettled | null>;
    forExecution(input: Readonly<{
        access: Access<P>;
        execution: AgentExecutionId;
    }>): Reply<readonly ToolReceptionTarget[]>;
}
export type AgentReceivedProvider<P, B extends ContentBlock> = Readonly<{
    journal: AgentJournal<P>;
    entries: AgentJournalEntries<P>;
    materials: AgentMaterials<P, B>;
    received: AgentReceivedCommits<P, B> | null;
}>;
```

## 声明文件 `request.d.ts`

```ts
import type { CompactionInputRef, CompactionResultIdentity, CompactionTaskIdentity, PreparedCompactionCommit } from './compaction.ts';
import type { CompactionMessage } from '@omne-harness/message';
import type { JsonValue } from '@omne-harness/json-text';
import type * as M from '@omne-harness/model-contract';
import type { CompactionSource } from './compaction-ending.ts';
import type { ModelPurpose, InputBatch, RuntimeConditions, Reply } from './evaluation.ts';
import type { Access, Adoption, ActionId, Authority, ConsumerRef, DurableEvidence, PassageId, ConsumptionId } from './identity.ts';
export type ModelRecipient = Readonly<{
    route: string;
    profile: Adoption;
}>;
export type SelectedModel = Readonly<{
    recipient: ModelRecipient;
    resolution: Extract<M.ProfileResolution<'llm'>, {
        kind: 'resolved';
    }> & Readonly<{
        selectable: true;
    }>;
    parameters: readonly M.Parameter[];
    tools: DurableEvidence;
    evidence: DurableEvidence;
}>;
export interface ModelSelection<P> {
    select(input: Access<P> & Readonly<{
        advance: Authority;
        scope: DurableEvidence;
        purpose: ModelPurpose;
        position: ConsumerRef;
        history: DurableEvidence;
        conditions: RuntimeConditions;
        alterations: readonly DurableEvidence[];
        asked?: M.ConversationRequest;
    }>): Reply<SelectedModel>;
}
export type Preparation = Readonly<{
    id: ActionId;
    purpose: ModelPurpose;
    position: ConsumerRef;
    source: DurableEvidence;
    state: JsonValue;
    schema: Adoption;
}> & (Readonly<{
    kind: 'assembled';
    input: M.AssembledModelInput;
    budget: DurableEvidence;
    recipient: ModelRecipient;
    coverage: DurableEvidence;
}> | Readonly<{
    kind: 'ready';
    request: M.LlmModelRequest;
    budget: DurableEvidence;
    recipient: ModelRecipient;
    coverage: DurableEvidence;
}> | Readonly<{
    kind: 'needs-compaction';
    calledFor: CompactionSource;
    original: Readonly<{
        input: DurableEvidence;
        alterations: readonly DurableEvidence[];
        beforeModelCall: readonly PassageId[] | null;
    }>;
    input: CompactionInputRef;
}> | Readonly<{
    kind: 'cannot-fit';
    reason: 'fixed' | 'after-compaction';
    diagnostic: string;
}>);
export type SavedPreparation = Extract<Preparation, {
    kind: 'needs-compaction' | 'cannot-fit';
}>;
export type CompactionState = Readonly<{
    action: ActionId;
    task: CompactionTaskIdentity;
    provider: Adoption;
    consumer: ConsumerRef;
    input: CompactionInputRef;
    consumption: ConsumptionId;
    result: CompactionResultIdentity | null;
    received: DurableEvidence | null;
    transition: DurableEvidence | null;
    ended: 'committed' | 'failed' | null;
}>;
export type CompactionAssessment = Readonly<{
    kind: 'accepted';
    value: PreparedCompactionCommit;
}> | Readonly<{
    kind: 'cannot-fit';
    diagnostic: string;
}>;
export type FinalRequest = Readonly<{
    preparation: ActionId;
    request: M.LlmModelRequest;
    recipient: ModelRecipient;
    coverage: DurableEvidence;
    alterations: readonly DurableEvidence[];
}>;
export type OpeningRecipient = Readonly<{
    route: string;
    profile: Adoption;
    limits: M.LiveLimits;
}>;
export type OpeningTurn = Readonly<{
    role: 'developer' | 'user' | 'assistant';
    text: string;
}>;
export type OpeningCoverage = Readonly<{
    history: Readonly<{
        epoch: string;
        read: number;
        dropped: number;
        delivered: number;
        tokens: number;
    }>;
    measurement: 'counted';
    instructions: Readonly<{
        tokens: number;
        cut: number;
    }>;
    placeholders: number;
    record: DurableEvidence;
}>;
export type Opening = Readonly<{
    kind: 'ready';
    instructions: string;
    history: readonly OpeningTurn[];
    shorter: readonly number[];
    coverage: OpeningCoverage;
}> | Readonly<{
    kind: 'unavailable';
    reason: string;
}>;
export declare const OPENING_INSTRUCTIONS_JOINT = "\n\n";
export declare function openingInstructions(prepared: string, own: string): string;
export interface RequestPreparation<P> {
    prepare(input: Access<P> & Readonly<{
        advance: Authority;
        action: ActionId;
        purpose: ModelPurpose;
        position: ConsumerRef;
        history: DurableEvidence;
        inputs: InputBatch;
        conditions: RuntimeConditions;
        selection: SelectedModel;
        previous: Preparation | null;
        afterCompaction?: true;
        asksNothing?: true;
        alterations: readonly DurableEvidence[];
        beforeModelCall: readonly PassageId[] | null;
        definition?: Adoption;
    }>): Reply<Preparation>;
    assessCompaction(input: Access<P> & Readonly<{
        advance: Authority;
        original: Extract<Preparation, {
            kind: 'needs-compaction';
        }>;
        task: CompactionTaskIdentity;
        consumption: ConsumptionId;
        result: CompactionResultIdentity;
        received: DurableEvidence;
        message: CompactionMessage;
    }>): Reply<CompactionAssessment>;
    resume(input: Access<P> & Readonly<{
        advance: Authority;
        original: Extract<Preparation, {
            kind: 'needs-compaction';
        }>;
        transition: DurableEvidence;
        history: DurableEvidence;
        selection: SelectedModel;
    }>): Reply<Exclude<Preparation, {
        kind: 'needs-compaction';
    }>>;
    prepareOpening(input: Access<P> & Readonly<{
        advance: Authority;
        action: ActionId;
        position: ConsumerRef;
        history: DurableEvidence;
        inputs: InputBatch;
        conditions: RuntimeConditions;
        recipient: OpeningRecipient;
        instructions: string;
        definition?: Adoption;
    }>): Reply<Opening>;
}
export interface CurrentConditions<P> {
    read(input: Access<P> & Readonly<{
        advance: Authority;
        previous: DurableEvidence | null;
    }>): Reply<RuntimeConditions>;
}
```

## 声明文件 `snapshot.d.ts`

```ts
import type { InputId } from './identity.ts';
import type { ExecutionHandoff, OriginalInputAcceptance } from './journal.ts';
type HandoffFacts = Pick<ExecutionHandoff, 'handoff' | 'request' | 'resolution' | 'history'>;
export declare function acceptanceIn(records: readonly HandoffFacts[], input: InputId): OriginalInputAcceptance | null;
export {};
```

## 声明文件 `structure.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import type { AgentIdentity, IdentityFailure, StructureFailure } from './identity.ts';
export type OwnMembers = Readonly<Record<string, unknown>>;
export declare function ownMembers(value: unknown): OwnMembers | undefined;
export declare const refusal: (field: string, reason: StructureFailure['reason']) => Outcome<never, Readonly<{
    field: string;
    reason: 'type' | 'empty' | 'unknown-field' | 'missing' | 'identity';
}>>;
export declare function textMember(members: OwnMembers, name: string): Outcome<string, StructureFailure>;
export declare function unknownMember(members: OwnMembers, known: readonly string[]): string | undefined;
export declare function identityMember<T extends AgentIdentity<string>>(members: OwnMembers, name: string, decode: (value: unknown) => Outcome<T, IdentityFailure>): Outcome<T, StructureFailure>;
```

## 声明文件 `testing-case.d.ts`

```ts
import { type TenantId } from '@omne-harness/legal-identity';
import type { AgentEvent, CommandReceipt } from './execution.ts';
import type { Authority, DurableEvidence } from './identity.ts';
import type { AgentJournalEntry } from './receiving.ts';
export type ConformanceCase = Readonly<{
    name: string;
    run: () => Promise<void>;
}> | Readonly<{
    name: string;
    uncovered: string;
    run: () => Promise<never>;
}>;
export declare function uncoveredCase(name: string, capability: string): ConformanceCase;
export type ProjectingExecution = Readonly<{
    authority: Authority;
    ended: boolean;
    events: AgentEvent[];
}>;
export declare function projectEntryEvent(execution: ProjectingExecution, entry: AgentJournalEntry, receipt: CommandReceipt): void;
export declare function canonicalText(value: unknown): string;
export declare function tenantText(tenant: TenantId): string;
export declare function doubleEvidence(owner: string, record: string, revision: string): DurableEvidence;
```

## 声明文件 `testing-compaction.d.ts`

```ts
import type { CompactionInput } from './compaction.ts';
export declare const sampleCompactionAdoption: {
    owner: string;
    name: string;
    revision: string;
    digest: string;
};
export declare function sampleCompactionInput(): CompactionInput;
```

## 声明文件 `testing-graphs.d.ts`

```ts
import type { LoopPointDeclaration } from './loop-definition.ts';
import type { LoopData, LoopFinalStanding } from './loop-record.ts';
export declare const NO_STANDING: LoopFinalStanding;
export declare const HEARD_POINT: LoopPointDeclaration;
export declare const hearThen: (to: string) => LoopData;
export type LoopStep = 'take' | 'hear' | 'model' | 'act' | 'compact' | readonly [
    'tool',
    name: string,
    argument?: LoopData
] | readonly [
    'extend',
    point: string,
    object: LoopData,
    side?: 'before' | 'after'
] | readonly [
    'if-actions',
    ...LoopStep[]
];
export type LoopEnd = Readonly<{
    finish?: string;
}> | Readonly<{
    reply: string;
}> | Readonly<{
    fail: string;
}>;
export declare function straightLoop(steps: readonly LoopStep[], end?: LoopEnd): LoopData;
type React = LoopEnd & Readonly<{
    compaction?: boolean;
    hear?: 'act' | 'all';
    after?: readonly LoopStep[];
}>;
export declare function reactLoop(options?: React): LoopData;
export {};
```

## 声明文件 `testing-journal-core.d.ts`

```ts
import { type ConformanceCase } from './testing-case.ts';
import { type AgentJournalCoreFixture } from './testing-journal-helpers.ts';
export type { AgentJournalCoreFixture, AgentJournalCoreJournal, AgentJournalCoreOpened, } from './testing-journal-helpers.ts';
export declare function agentJournalCoreConformance<P>(fixture: AgentJournalCoreFixture<P>): readonly ConformanceCase[];
```

## 声明文件 `testing-journal-entries.d.ts`

```ts
import type { ContentBlock } from '@omne-harness/content-block';
import type { RequiredReceivedCommits } from './testing-received-fixture.ts';
import type { TenantId } from '@omne-harness/legal-identity';
import type { AgentEvent } from './execution.ts';
import { type Access, type AgentExecutionId, type Authority } from './identity.ts';
import type { AgentJournalEntries, AgentJournalEntry } from './receiving.ts';
import { type ConformanceCase } from './testing-case.ts';
export { sampleReceivedModelAccount, sampleReceivedModelResult, sampleReceivedToolAccount, sampleStartFence, } from './testing-journal-samples.ts';
export interface MemoryAgentJournalEntries<P> extends AgentJournalEntries<P> {
    readonly durability: 'none';
    open(input: Readonly<{
        tenant: TenantId;
        authority: Authority;
    }>): void;
    supersede(input: Readonly<{
        tenant: TenantId;
        authority: Authority;
    }>): void;
    detach(input: Readonly<{
        tenant: TenantId;
        execution: AgentExecutionId;
    }>): void;
    end(input: Readonly<{
        tenant: TenantId;
        execution: AgentExecutionId;
    }>): void;
    failNextRecord(input: Readonly<{
        tenant: TenantId;
        execution: AgentExecutionId;
    }>, fault: RecordFault): void;
    entries(input: Readonly<{
        tenant: TenantId;
        execution: AgentExecutionId;
    }>): readonly AgentJournalEntry[] | undefined;
    events(input: Readonly<{
        tenant: TenantId;
        execution: AgentExecutionId;
    }>): readonly AgentEvent[] | undefined;
}
export declare function createMemoryAgentJournalEntries<P>(): MemoryAgentJournalEntries<P>;
export type RecordFault = Readonly<{
    kind: 'commit-unknown';
    outcome: 'applied';
}> | Readonly<{
    kind: 'unavailable';
}>;
export interface AgentJournalEntriesFixture<P> {
    readonly entries: AgentJournalEntries<P>;
    readonly access: Access<P>;
    readonly otherAccess: Access<P>;
    open(access: Access<P>, execution: AgentExecutionId): Promise<Authority>;
    supersede(access: Access<P>, execution: AgentExecutionId): Promise<Authority>;
    end(access: Access<P>, execution: AgentExecutionId): Promise<void>;
    read(access: Access<P>, execution: AgentExecutionId): Promise<readonly AgentJournalEntry[] | undefined>;
    events(access: Access<P>, execution: AgentExecutionId): Promise<readonly AgentEvent[] | undefined>;
    detach?(access: Access<P>, execution: AgentExecutionId): Promise<void>;
    failNextRecord?(access: Access<P>, execution: AgentExecutionId, fault: RecordFault): Promise<void>;
}
export declare function agentJournalEntriesConformance<P, B extends ContentBlock = ContentBlock>(fixture: AgentJournalEntriesFixture<P>, profile?: RequiredReceivedCommits<P, B>): readonly ConformanceCase[];
export declare function memoryAgentJournalEntriesFixture<P>(access: Access<P>, otherAccess: Access<P>): AgentJournalEntriesFixture<P> & Readonly<{
    double: MemoryAgentJournalEntries<P>;
}>;
```

## 声明文件 `testing-journal-helpers.d.ts`

```ts
import { type Message } from '@omne-harness/message';
import type { Outcome } from '@omne-harness/operation-result';
import type { Failure, ProducedResult, Reply } from './evaluation.ts';
import type { AcceptedInput, AgentEvent, CommandReceipt } from './execution.ts';
import { type Access, type AgentExecutionId, type AgentOperationId, type Authority, type ConsumptionId, type DurableEvidence } from './identity.ts';
import type { AgentJournal, OriginalInputAcceptance } from './journal.ts';
import type { AgentLoopJournal, LoopJournalCommit, LoopRecordRead } from './loop-journal.ts';
import { type LoopRecordEntry } from './loop-record.ts';
import type { HandoffOutcome, HandoffReference, PendingHandoff } from './passages.ts';
export type AgentJournalCoreJournal<P> = AgentJournal<P> & AgentLoopJournal<P>;
export interface AgentJournalCoreOpened<P> {
    readonly journal: AgentJournalCoreJournal<P>;
    readonly access: Access<P>;
    readonly execution: AgentExecutionId;
    readonly receipt: CommandReceipt;
    readonly authority: Authority;
    readonly acceptInput: (name: string) => Promise<AcceptedInput>;
    readonly produceResult?: (name: string) => Promise<Readonly<{
        result: ProducedResult;
        consumption: ConsumptionId;
        transfer: Parameters<AgentJournal<P>['recordResult']>[0]['transfer'];
    }>>;
    readonly faultNext?: (method: 'recordControl' | 'submit' | 'appendLoop', outcome: 'applied' | 'dropped' | 'pending') => void;
    readonly otherAccess?: Access<P>;
    readonly takeover?: (name: string) => Promise<Authority>;
}
export interface AgentJournalCoreFixture<P> {
    open(name: string): Promise<AgentJournalCoreOpened<P>>;
}
type Opened<P> = AgentJournalCoreOpened<P>;
export declare function identity<T>(decoded: Outcome<T, unknown>, what: string): T;
export declare const operation: (name: string) => AgentOperationId;
export declare const evidence: (record: string) => DurableEvidence;
export declare const PROVIDER: {
    owner: string;
    name: string;
    revision: string;
    digest: string;
};
export declare function input(id: string, text?: string): AcceptedInput;
export declare function ok<T>(reply: Reply<T>, what: string): Promise<T>;
export declare function refused<T>(reply: Reply<T>, kind: Failure['kind'], what: string): Promise<Failure>;
export declare function notSuccessful<T>(reply: Reply<T>, what: string): Promise<void>;
export declare function read<P>(opened: Opened<P>): Promise<LoopRecordRead>;
export declare function events<P>(opened: Opened<P>): Promise<readonly AgentEvent[]>;
export declare function query<P>(opened: Opened<P>, id: AgentOperationId): Promise<Readonly<{
    kind: 'committed';
    receipt: CommandReceipt;
}> | Readonly<{
    kind: 'rejected';
    failure: Extract<Failure, {
        kind: 'conflict';
    }>;
    audit: DurableEvidence;
    revision: import("./identity.ts").ExecutionRevision;
}> | Readonly<{
    kind: 'excluded';
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'unknown';
}>>;
export declare function nextCall(record: LoopRecordRead): number;
export declare function commitAt<P>(opened: Opened<P>, record: LoopRecordRead, name: string, authority?: Authority, overrides?: Partial<LoopJournalCommit<P>>): LoopJournalCommit<P>;
export declare function asked(call: number, name: string): LoopRecordEntry;
export declare function takeWrite<P>(opened: Opened<P>, name?: string): Promise<LoopJournalCommit<P>>;
export declare function take<P>(opened: Opened<P>, name?: string): Promise<CommandReceipt>;
export declare function finishWrite<P>(opened: Opened<P>, record: LoopRecordRead, name: string, authority?: Authority): LoopJournalCommit<P>;
export declare function end<P>(opened: Opened<P>, name?: string, authority?: Authority): Promise<CommandReceipt>;
export declare function endCancelled<P>(opened: Opened<P>, control: AgentOperationId, name?: string): Promise<CommandReceipt>;
export declare function submitAcceptance<P>(opened: Opened<P>, name: string, value: AcceptedInput, decision?: HandoffOutcome['decision']): OriginalInputAcceptance;
export declare function newSubmit<P>(opened: Opened<P>, name: string, value: AcceptedInput): {
    principal: P;
    tenant: import("@omne-harness/legal-identity").TenantId;
    execution: AgentExecutionId;
    operation: AgentOperationId;
    value: Readonly<{
        id: import("./identity.ts").InputId;
        content: Message;
        source: DurableEvidence | null;
        priority: 'ordinary' | 'urgent';
    }>;
    lineage: {
        kind: 'new-input';
        original: Readonly<{
            entry: import("./passages.ts").InputEntry;
            handoff: Extract<HandoffReference, {
                kind: 'input';
            }>;
            outcome: HandoffOutcome;
        }>;
    };
};
export declare function recognizingSubmit<P>(opened: Opened<P>, name: string, value: AcceptedInput, original: OriginalInputAcceptance): {
    principal: P;
    tenant: import("@omne-harness/legal-identity").TenantId;
    execution: AgentExecutionId;
    operation: AgentOperationId;
    value: Readonly<{
        id: import("./identity.ts").InputId;
        content: Message;
        source: DurableEvidence | null;
        priority: 'ordinary' | 'urgent';
    }>;
    lineage: {
        kind: 'recognize-input';
        original: Readonly<{
            entry: import("./passages.ts").InputEntry;
            handoff: Extract<HandoffReference, {
                kind: 'input';
            }>;
            outcome: HandoffOutcome;
        }>;
    };
};
export declare function pendingHandoff<P>(opened: Opened<P>, record: LoopRecordRead, name: string, node?: string): PendingHandoff;
export declare function outcomeOf(request: PendingHandoff, decision: HandoffOutcome['decision']): HandoffOutcome;
export declare function prepared(request: PendingHandoff): HandoffOutcome;
export declare function prepareWrite<P>(opened: Opened<P>, record: LoopRecordRead, name: string, request: PendingHandoff): LoopJournalCommit<P>;
export declare function resolveWrite<P>(opened: Opened<P>, record: LoopRecordRead, name: string, outcome: HandoffOutcome, overrides?: Partial<LoopJournalCommit<P>>): LoopJournalCommit<P>;
export declare function cancelControl<P>(opened: Opened<P>, name?: string): {
    principal: P;
    tenant: import("@omne-harness/legal-identity").TenantId;
    execution: AgentExecutionId;
    operation: AgentOperationId;
    command: {
        kind: 'cancel';
        reason: Readonly<{
            owner: string;
            record: string;
            revision: string;
            digest: string;
        }>;
    };
};
export declare function stage<P>(opened: Opened<P>, name: string, target: AgentOperationId, which: 'intent-established' | 'qualification-revoked' | 'producer-confirmed' | 'physically-stopped' | 'duty-released', state?: 'reached' | 'unresolved', source?: Readonly<{
    owner: string;
    record: string;
    revision: string;
    digest: string;
}>): {
    principal: P;
    tenant: import("@omne-harness/legal-identity").TenantId;
    execution: AgentExecutionId;
    operation: AgentOperationId;
    target: AgentOperationId;
    stage: "duty-released" | "intent-established" | "physically-stopped" | "producer-confirmed" | "qualification-revoked";
    state: "reached" | "unresolved";
    source: Readonly<{
        owner: string;
        record: string;
        revision: string;
        digest: string;
    }>;
};
export declare function controlEvents(all: readonly AgentEvent[]): (readonly [
    AgentOperationId,
    import("./execution.ts").ControlStage,
    "reached" | "unresolved"
])[];
export declare function advances<P>(opened: Opened<P>, write: () => Promise<unknown>): Promise<readonly [
    number,
    number
]>;
export declare const MISSING_EXECUTION: AgentExecutionId;
export declare function requireOtherAccess<P>(opened: Opened<P>): Promise<Access<P> | undefined>;
export {};
```

## 声明文件 `testing-journal-loop.d.ts`

```ts
import type { ConformanceCase } from './testing-case.ts';
import { type AgentJournalCoreFixture } from './testing-journal-helpers.ts';
export declare function loopRecordCases<P>(fixture: AgentJournalCoreFixture<P>): readonly ConformanceCase[];
```

## 声明文件 `testing-journal-reads.d.ts`

```ts
import type { ContentBlock } from '@omne-harness/content-block';
import type { ConsumptionId } from './identity.ts';
import type { Material, MaterialDescription } from './passages.ts';
import type { AgentJournalEntry, JournalEntryPage, ReceivedEntry } from './receiving.ts';
export declare function entryPage(entries: readonly AgentJournalEntry[], after: string | null, limit: number): JournalEntryPage | undefined;
export declare function receivedEntriesOf(entries: readonly AgentJournalEntry[], consumption: ConsumptionId): readonly ReceivedEntry[];
export declare function materialDigest<B extends ContentBlock>(value: Material<B>): string;
export declare function describeMaterial<B extends ContentBlock>(value: Material<B>): MaterialDescription;
```

## 声明文件 `testing-journal-samples.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import type { ReceivedEntry, StartFenceEntry } from './receiving.ts';
export declare function sampleStartFence(name: string): StartFenceEntry;
export declare function sampleReceivedModelResult(tenant: TenantId, name: string, dispatchRevision?: string): ReceivedEntry & {
    delivery: Extract<ReceivedEntry['delivery'], {
        producer: 'model';
    }>;
};
export declare function sampleReceivedModelAccount(tenant: TenantId, name: string, revision?: string): ReceivedEntry & {
    delivery: Extract<ReceivedEntry['delivery'], {
        producer: 'model';
    }>;
};
export declare function sampleReceivedToolAccount(tenant: TenantId, name: string, lexeme?: string): ReceivedEntry & {
    delivery: Extract<ReceivedEntry['delivery'], {
        producer: 'tool';
    }>;
};
```

## 声明文件 `testing-loops.d.ts`

```ts
import type { AssetReference } from './definition.ts';
import type { AgentLoopJournal } from './loop-journal.ts';
import type { LoopPointDeclaration } from './loop-definition.ts';
import type { LoopDefinitions, LoopGraphs, RunCancels, LoopSelection } from './loop-ports.ts';
import type { LoopData } from './loop-record.ts';
export declare function unchosenLoops<P>(): Readonly<{
    journal: AgentLoopJournal<P>;
    selection: LoopSelection<P>;
    definitions: LoopDefinitions<P>;
    graphs: LoopGraphs<P>;
    runs: RunCancels<P>;
}>;
export declare function graphLoops<P>(graphs: Readonly<Record<string, LoopData>>, points?: Readonly<Record<string, readonly LoopPointDeclaration[]>>, handed?: Readonly<Record<string, LoopData>>): Readonly<{
    selection: LoopSelection<P>;
    definitions: LoopDefinitions<P>;
    graphs: LoopGraphs<P>;
    choose(choice: string | Readonly<{
        digest: string;
    }> | null): void;
    references(): readonly AssetReference[];
}>;
```

## 声明文件 `testing-received-conformance.d.ts`

```ts
import type { ContentBlock } from '@omne-harness/content-block';
import type { AgentJournalEntriesFixture } from './testing-journal-entries.ts';
import type { RequiredReceivedCommits } from './testing-received-fixture.ts';
import { type ConformanceCase } from './testing-case.ts';
export declare function receivedCommitConformance<P, B extends ContentBlock>(fixture: AgentJournalEntriesFixture<P>, profile: RequiredReceivedCommits<P, B>): readonly ConformanceCase[];
```

## 声明文件 `testing-received-fixture.d.ts`

```ts
import type { ContentBlock } from '@omne-harness/content-block';
import type { Access, AgentExecutionId, DurableEvidence } from './identity.ts';
import type { ExecutionMutation } from './execution.ts';
import type { AgentJournal } from './journal.ts';
import type { AgentMaterials, Material } from './passages.ts';
import type { AgentJournalEntries, AgentReceivedCommits, ReceivedCommitInput } from './receiving.ts';
export interface ReceivedCommitFixture<P, B extends ContentBlock> {
    readonly entries: AgentJournalEntries<P>;
    readonly received: AgentReceivedCommits<P, B>;
    readonly materials: AgentMaterials<P, B>;
    readonly journal: Pick<AgentJournal<P>, 'query'>;
    bind(input: ReceivedCommitInput<P, B>): Promise<void>;
    material(name: string): Material<B>;
    inspect(access: Access<P>, execution: AgentExecutionId): Promise<Readonly<{
        revision: number;
        materials: number;
        entries: number;
    }>>;
    pause(input: ExecutionMutation<P>): Readonly<{
        reached: Promise<DurableEvidence>;
        release(): void;
    }>;
    fault(input: ExecutionMutation<P>, point: 'before-publish' | 'after-publish'): void;
    exclude(input: ReceivedCommitInput<P, B>, evidence: DurableEvidence): Promise<void>;
    qualify(access: Access<P>, execution: AgentExecutionId, status: 'allowed' | 'denied' | 'unavailable'): void;
    retainSaved(input: ExecutionMutation<P>, saved: DurableEvidence): void;
    loseMaterial(source: DurableEvidence): void;
}
export type RequiredReceivedCommits<P, B extends ContentBlock> = Readonly<{
    received: 'required';
    joint: ReceivedCommitFixture<P, B>;
}>;
```

## 声明文件 `testing-received-material.d.ts`

```ts
import { z } from 'zod';
export declare const materialShape: z.ZodType<unknown>;
```

## 声明文件 `testing-received-memory.d.ts`

```ts
import type { ContentBlock } from '@omne-harness/content-block';
import { type Access } from './identity.ts';
import type { AgentJournalEntriesFixture } from './testing-journal-entries.ts';
import type { ReceivedCommitFixture } from './testing-received-fixture.ts';
export declare function memoryReceivedCommitFixture<P, B extends ContentBlock = ContentBlock>(access: Access<P>, otherAccess: Access<P>): AgentJournalEntriesFixture<P> & Readonly<{
    durability: 'none';
    joint: ReceivedCommitFixture<P, B>;
}>;
```

## 声明文件 `testing-received-state.d.ts`

```ts
import type { ContentBlock } from '@omne-harness/content-block';
import { type Outcome } from '@omne-harness/operation-result';
import type { Failure } from './evaluation.ts';
import type { AgentEvent, CommandReceipt, ExecutionMutation } from './execution.ts';
import { type Authority, type AgentExecutionId, type DurableEvidence } from './identity.ts';
import type { Material } from './passages.ts';
import type { AgentJournalEntry, ReceivedCommitInput, ReceivedCommitValue, ReceivedEntry } from './receiving.ts';
import type { RecordFault } from './testing-journal-entries.ts';
type KeptOperation = {
    kind: 'record';
    text: string;
    receipt: CommandReceipt;
    entry: AgentJournalEntry;
} | {
    kind: 'received';
    text: string;
    value: ReceivedCommitValue;
} | {
    kind: 'excluded';
    text: string;
    evidence: DurableEvidence;
};
export type KeptDelivery = {
    entry: ReceivedEntry;
    receipt: CommandReceipt;
    saved: DurableEvidence | null;
};
export type MemoryExecution = {
    authority: Authority;
    detached: boolean;
    ended: boolean;
    revision: number;
    entries: AgentJournalEntry[];
    events: AgentEvent[];
    operations: Map<string, KeptOperation>;
    qualifications: Map<unknown, 'allowed' | 'denied' | 'unavailable'>;
    recordFaults: RecordFault[];
};
export type KeptMaterial<B extends ContentBlock> = {
    tenant: string;
    execution: AgentExecutionId;
    value: Material<B>;
};
export declare const executionKey: <P>(input: Pick<ExecutionMutation<P>, 'tenant' | 'execution'>) => string;
export declare const operationKey: <P>(input: ExecutionMutation<P>) => string;
export declare const deliveryKey: (entry: Omit<ReceivedEntry, 'material'>) => string;
export declare const semanticText: <P, B extends ContentBlock>(input: ReceivedCommitInput<P, B>) => string;
export declare const recordText: (entry: AgentJournalEntry, authority: Authority | null) => string;
export declare const conflict: <P>(input: ExecutionMutation<P>) => Failure;
export declare const unavailable: (diagnostic: string) => Failure;
export declare const denied: () => Failure;
export declare function identity<T>(result: Outcome<T, unknown>): T;
export declare function receiptOf<P>(state: MemoryExecution, input: ExecutionMutation<P>): CommandReceipt;
export declare function sourceOf<P, B extends ContentBlock>(input: ReceivedCommitInput<P, B>): DurableEvidence;
export declare function mutationFailure<P>(input: ExecutionMutation<P>): Failure | null;
export declare function receivedFailure<P, B extends ContentBlock>(input: ReceivedCommitInput<P, B>): Failure | null;
export {};
```

## 声明文件 `testing.d.ts`

```ts
export type { ConformanceCase } from './testing-case.ts';
export { agentJournalEntriesConformance, createMemoryAgentJournalEntries, memoryAgentJournalEntriesFixture, sampleReceivedModelAccount, sampleReceivedModelResult, sampleReceivedToolAccount, sampleStartFence, type AgentJournalEntriesFixture, type MemoryAgentJournalEntries, type RecordFault, } from './testing-journal-entries.ts';
export { agentJournalCoreConformance, type AgentJournalCoreFixture, type AgentJournalCoreJournal, type AgentJournalCoreOpened, } from './testing-journal-core.ts';
export { memoryReceivedCommitFixture } from './testing-received-memory.ts';
export type { ReceivedCommitFixture, RequiredReceivedCommits } from './testing-received-fixture.ts';
export { describeMaterial, entryPage, materialDigest, receivedEntriesOf, } from './testing-journal-reads.ts';
export { sampleCompactionInput, sampleCompactionAdoption } from './testing-compaction.ts';
export { graphLoops, unchosenLoops } from './testing-loops.ts';
export { HEARD_POINT, NO_STANDING, hearThen, reactLoop, straightLoop, type LoopEnd, type LoopStep, } from './testing-graphs.ts';
```

## 声明文件 `workflow-definition.d.ts`

```ts
import { type CategoryDisplay, type JudgeContext } from '@omne-harness/assets';
import { type Outcome } from '@omne-harness/operation-result';
import type { LoopNodeCatalog } from './loop-catalog.ts';
import type { LoopGraph } from './loop-graph.ts';
import type { LoopData } from './loop-record.ts';
export declare const WORKFLOW_FILE = "WORKFLOW.md";
export declare const WORKFLOW_GRAPH_FILE = "workflow.json";
export type WorkflowShape = Readonly<Record<string, unknown>>;
export type WorkflowDefinition = Readonly<{
    name: string;
    summary: string;
    description: string;
    graph: LoopData;
    input: WorkflowShape | null;
    outcome: WorkflowShape | null;
}>;
export type WorkflowRules = Readonly<{
    catalog: LoopNodeCatalog;
    graphDefects(graph: LoopGraph): readonly string[];
    shapeDefect(shape: WorkflowShape, of: 'input' | 'outcome'): string | null;
}>;
export type WorkflowDefinitionRefusal = 'invalid-name' | 'name-mismatch' | 'invalid-summary' | 'invalid-description' | 'invalid-graph' | 'invalid-shape' | 'unknown-field';
export type WorkflowDefinitionProblem = Readonly<{
    code: WorkflowDefinitionRefusal;
    reason: string;
}>;
type Decoded<Value> = Outcome<Value, WorkflowDefinitionProblem>;
export declare function decodeWorkflowDefinition(rules: WorkflowRules, body: unknown, context?: JudgeContext): Decoded<WorkflowDefinition>;
export declare function workflowDefinitionCategoryDisplay(rules: WorkflowRules): CategoryDisplay;
export {};
```

## 声明文件 `workflow-package.d.ts`

```ts
import { type SyncBodyContract } from '@omne-harness/assets';
import { type WorkflowRules } from './workflow-definition.ts';
export declare function workflowBodyContract(rules: WorkflowRules): SyncBodyContract;
```

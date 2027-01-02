# @omne-harness/session-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `AdmittedMessage` · `faces.d.ts`
- `AdmittedSource` · `input-sources.d.ts`
- `Adoption` · 包 `@omne-harness/exchange-refs`
- `AdoptionEvidenceCommand` · `ports.d.ts`
- `AdoptionNote` · `values.d.ts`
- `AdvanceClaim` · `judgments.d.ts`
- `AdvanceJudgment` · `judgments.d.ts`
- `AdvanceRef` · `identity.d.ts`
- `AgentDrivePort` · `ports.d.ts`
- `AgentInstanceRef` · `identity.d.ts`
- `AnswerLog` · `answered-call.d.ts`
- `ArchiveCollapse` · `call-control.d.ts`
- `ArchivedBy` · `faces.d.ts`
- `AtHand` · `mention-search.d.ts`
- `AttachedWorkspace` · `values.d.ts`
- `AttemptId` · `identity.d.ts`
- `Attendance` · `values.d.ts`
- `AuthorizationConsumer` · `authorizations.d.ts`
- `AuthorizationContext` · `authorizations.d.ts`
- `AuthorizationExpression` · `authorizations.d.ts`
- `AuthorizationScope` · `authorizations.d.ts`
- `AutoArchivePolicy` · `values.d.ts`
- `BackgroundCallLabel` · `background-calls.d.ts`
- `BackgroundCallRecord` · `background-calls.d.ts`
- `BackgroundCallResolution` · `background-calls.d.ts`
- `BackgroundCallSource` · `background-calls.d.ts`
- `BackgroundCallState` · `background-calls.d.ts`
- `BackgroundCallStatus` · `background-calls.d.ts`
- `BackgroundCallStop` · `background-calls.d.ts`
- `BackgroundCallView` · `background-calls.d.ts`
- `BackgroundDisposition` · `values.d.ts`
- `BackgroundOutcomeJudgment` · `background-outcome.d.ts`
- `BatchId` · `identity.d.ts`
- `BeforeIntakeRegistry` · `before-intake.d.ts`
- `BoundedClose` · `values.d.ts`
- `BudgetTerms` · `input-sources.d.ts`
- `CALL_ANSWER_KINDS` · `answered-call.d.ts`
- `COMPACTION_COMMIT_CLEARS` · `compaction-commit.d.ts`
- `CONTEXT_SCOPE_KINDS` · `context-scopes.d.ts`
- `CallAnswer` · `answered-call.d.ts`
- `CallBinding` · `values.d.ts`
- `CallRegistrationView` · `call-registration.d.ts`
- `CarriedPermission` · `values.d.ts`
- `ChangedBy` · `others-changes.d.ts`
- `CheckMention` · `mentions.d.ts`
- `ChildRecord` · `standing.d.ts`
- `ClockSample` · `values.d.ts`
- `ClosingDisposition` · `values.d.ts`
- `CommitReceipt` · `faces.d.ts`
- `CommittedBatch` · `judgments.d.ts`
- `CommittedBinding` · `committed-bindings.d.ts`
- `CompactionCommitState` · `compaction-commit.d.ts`
- `CompactionContextRead` · `faces.d.ts`
- `CompactionEnded` · `values.d.ts`
- `CompactionRequestAnswer` · `compaction-request.d.ts`
- `CompactionRequestOutcome` · `faces.d.ts`
- `CompactionRequestQuestion` · `compaction-request.d.ts`
- `Completion` · `faces.d.ts`
- `CompletionJudgment` · `judgments.d.ts`
- `ConsumerRef` · 包 `@omne-harness/exchange-refs`
- `Consumption` · `values.d.ts`
- `ConsumptionId` · `identity.d.ts`
- `ContextMaterial` · `values.d.ts`
- `ContextScopeBinding` · `values.d.ts`
- `Control` · `values.d.ts`
- `ControlIntent` · `values.d.ts`
- `ControlOperationResolution` · `control-values.d.ts`
- `ControlProgress` · `values.d.ts`
- `ControlRoutes` · `call-control.d.ts`
- `ControlScope` · `judgments.d.ts`
- `ControlTarget` · `values.d.ts`
- `DEFAULT_SESSION_INTAKE_LIMITS` · `intake.d.ts`
- `DEFAULT_TITLE_CHARACTERS` · `title.d.ts`
- `DELIVERED_PROVENANCE` · `model-provenance.d.ts`
- `DecideReads` · `judgments.d.ts`
- `Decision` · `judgments.d.ts`
- `DeclarationChange` · `values.d.ts`
- `DeliveredInputs` · `faces.d.ts`
- `Delivery` · `delivery.d.ts`
- `DerivedAdmission` · `input-sources.d.ts`
- `DerivedInputKind` · `input-sources.d.ts`
- `DerivedMessage` · `values.d.ts`
- `DirectCallControl` · `call-control.d.ts`
- `DirectoryStanding` · `directory-relation.d.ts`
- `DriveFailure` · `ports.d.ts`
- `DriveOperationElements` · `operations.d.ts`
- `DriveReceipt` · `ports.d.ts`
- `DriveReply` · `ports.d.ts`
- `DriveTarget` · `ports.d.ts`
- `DurableEvidence` · 包 `@omne-harness/exchange-refs`
- `EMPTY_AUTHORIZATIONS` · `authorizations.d.ts`
- `EncodedEntry` · `judgments.d.ts`
- `EntryClass` · `faces.d.ts`
- `EntryId` · `identity.d.ts`
- `ExecutionHistoryBoundary` · `history-values.d.ts`
- `ExecutionRef` · `values.d.ts`
- `ExecutionStatus` · `ports.d.ts`
- `ExternalCompletion` · `faces.d.ts`
- `FORK_SETTLED_WINDOW` · `fork-settled.d.ts`
- `FileMark` · `touched-files.d.ts`
- `FileTouch` · `touched-files.d.ts`
- `ForkFacts` · `fork.d.ts`
- `ForkPoint` · `fork.d.ts`
- `ForkPointJudgment` · `fork.d.ts`
- `ForkPointRead` · `faces.d.ts`
- `ForkRow` · `fork-settled.d.ts`
- `ForwardedCall` · `background-calls.d.ts`
- `FreedMark` · `values.d.ts`
- `FreezeVerdict` · `values.d.ts`
- `GoingOn` · `segment.d.ts`
- `GuardCommand` · `ports.d.ts`
- `HandoffBaton` · `values.d.ts`
- `HeardChange` · `others-changes.d.ts`
- `HeardFile` · `others-changes.d.ts`
- `HeardLanding` · `others-changes.d.ts`
- `HeardPlace` · `others-changes.d.ts`
- `HeldMention` · `mentions.d.ts`
- `HeldOperation` · `decide-withdrawal.d.ts`
- `HistoryEntry` · `faces.d.ts`
- `HistoryPage` · `faces.d.ts`
- `INGRESS_FAMILIES` · `operations.d.ts`
- `INITIALIZATION_PROTOCOL` · `initialization-schema.d.ts`
- `INPUT_FATE_KINDS` · `input-fate.d.ts`
- `INTAKE_ACCESS_VERDICT_ABSENT` · `decide-intake.d.ts`
- `INTAKE_BUDGET_REQUIRED` · `input-sources.d.ts`
- `INTAKE_GUARD_OWNER` · `input-sources.d.ts`
- `IdleCoverage` · `values.d.ts`
- `IdleJudgment` · `judgments.d.ts`
- `IdleObservation` · `values.d.ts`
- `IngressFacts` · `judgments.d.ts`
- `IngressFamily` · `operations.d.ts`
- `IngressLookup` · `decide-withdrawal.d.ts`
- `IngressOperations` · `operations.d.ts`
- `InitialAdoption` · `values.d.ts`
- `InitialBatch` · `identity.d.ts`
- `InitializationAdoption` · `values.d.ts`
- `InitializationConsequence` · `values.d.ts`
- `InitializationFactReference` · `values.d.ts`
- `InitializationGuardFacts` · `values.d.ts`
- `InitializationGuardResult` · `values.d.ts`
- `InitializationPlanItem` · `values.d.ts`
- `InitializationRegistration` · `values.d.ts`
- `InitializationRequirement` · `values.d.ts`
- `InitializationResult` · `values.d.ts`
- `InitializationSource` · `values.d.ts`
- `InitializationSources` · `values.d.ts`
- `InitializationState` · `values.d.ts`
- `InputAdmissionBoundary` · `history-values.d.ts`
- `InputAdmissionMember` · `history-values.d.ts`
- `InputAdmissionPage` · `history-values.d.ts`
- `InputBatch` · `values.d.ts`
- `InputFate` · `input-fate.d.ts`
- `InputId` · `identity.d.ts`
- `InputSourceDeclaration` · `input-sources.d.ts`
- `InputSourceLookup` · `input-sources.d.ts`
- `InputSourceName` · `input-sources.d.ts`
- `InputSourceRegistry` · `input-sources.d.ts`
- `InputSources` · `input-sources.d.ts`
- `InputWithdrawal` · `faces.d.ts`
- `IntakeAccessVerdict` · `input-sources.d.ts`
- `IntakeBasis` · `input-sources.d.ts`
- `IntakeBlockRefusal` · `before-intake.d.ts`
- `IntakeProcessor` · `before-intake.d.ts`
- `IntakeScreening` · `before-intake.d.ts`
- `IntakeSubject` · `input-sources.d.ts`
- `IntakeTerms` · `input-sources.d.ts`
- `IntakeVerdict` · `before-intake.d.ts`
- `KeptSession` · `kept-reads.d.ts`
- `LOOP_SELECTION_BLOCK` · `loop-selection.d.ts`
- `ListedWorkspace` · `workspace-selection.d.ts`
- `LiveFold` · `live-fold.d.ts`
- `LiveFrameFact` · `live-fold.d.ts`
- `LoopSelectionBlock` · `loop-selection.d.ts`
- `MAX_INPUT_SAID_BYTES` · `decide-intake.d.ts`
- `MAX_RIDING_INPUTS` · `intake.d.ts`
- `MAX_SESSION_DEPTH` · `standing.d.ts`
- `MENTION_LIMITS` · `mentions.d.ts`
- `Mention` · `mentions.d.ts`
- `MentionCheck` · `mentions.d.ts`
- `MentionChecks` · `mentions.d.ts`
- `MentionName` · `mention-search.d.ts`
- `MentionPlace` · `mention-search.d.ts`
- `MentionRefusal` · `mentions.d.ts`
- `MentionSearch` · `mention-search.d.ts`
- `MentionSpan` · `mentions.d.ts`
- `MentionText` · `mentions.d.ts`
- `MentionThing` · `mention-search.d.ts`
- `MentionedFile` · `mentions.d.ts`
- `MentionsAsked` · `mention-search.d.ts`
- `ModelViewBasis` · `faces.d.ts`
- `ModelViewRead` · `faces.d.ts`
- `ModelViewRow` · `faces.d.ts`
- `Modes` · `values.d.ts`
- `Mutation` · `identity.d.ts`
- `MutationName` · `ports.d.ts`
- `NO_SUCH_SEGMENT` · `segment.d.ts`
- `NotedStart` · `faces.d.ts`
- `NothingSelected` · `workspace-selection.d.ts`
- `OTHERS_CHANGED_EVIDENCE_OWNER` · `others-changes.d.ts`
- `OnceAuthorization` · `authorizations.d.ts`
- `OpenWork` · `judgments.d.ts`
- `OpenedIn` · `background-calls.d.ts`
- `OperationAsked` · `utterance-resolver.d.ts`
- `OperationJudgment` · `judgments.d.ts`
- `OperationRecord` · `judgments.d.ts`
- `OperationRequest` · `utterance-resolver.d.ts`
- `OperationResolution` · `faces.d.ts`
- `OthersChanges` · `others-changes.d.ts`
- `PENDING_PAGE_LIMIT` · `intake-reads.d.ts`
- `PENDING_PREVIEW_CHARS` · `intake-reads.d.ts`
- `Participation` · `values.d.ts`
- `PausedRunOutcome` · `faces.d.ts`
- `PendingInput` · `intake-reads.d.ts`
- `PendingPage` · `intake-reads.d.ts`
- `PendingReason` · `faces.d.ts`
- `PointedAt` · `utterance-resolver.d.ts`
- `ProducedResult` · `values.d.ts`
- `ProducerFact` · `faces.d.ts`
- `ProducerRef` · `values.d.ts`
- `RELATIONS_TO_REFERENCE` · `directory-relation.d.ts`
- `RUNTIME_CONTEXT_EVIDENCE_OWNER` · `values.d.ts`
- `RecoveryTask` · `values.d.ts`
- `ReduceResult` · `judgments.d.ts`
- `RelatedSession` · `standing.d.ts`
- `Relation` · `values.d.ts`
- `RelationToReference` · `directory-relation.d.ts`
- `ReleasedCall` · `authorizations.d.ts`
- `ReleasedScope` · `faces.d.ts`
- `ReloadOutcome` · `faces.d.ts`
- `Reply` · `faces.d.ts`
- `ResidentAdoption` · `values.d.ts`
- `ResidentKey` · `identity.d.ts`
- `ResidentReference` · `faces.d.ts`
- `ResidentSegment` · `values.d.ts`
- `ResidentSegmentSource` · `values.d.ts`
- `ResidentTool` · `values.d.ts`
- `Resolution` · `utterance-resolver.d.ts`
- `ResultConsumption` · `values.d.ts`
- `RouteJudgment` · `judgments.d.ts`
- `RoutedInput` · `values.d.ts`
- `RunAdoption` · `ports.d.ts`
- `RunAdoptionInput` · `ports.d.ts`
- `RunBoundaryView` · `run-boundary.d.ts`
- `RunCallRecord` · `values.d.ts`
- `RunEnd` · `values.d.ts`
- `RunExecution` · `values.d.ts`
- `RunFailure` · `values.d.ts`
- `RunId` · `identity.d.ts`
- `RunStanding` · `values.d.ts`
- `RunStartJudgment` · `judgments.d.ts`
- `RunState` · `values.d.ts`
- `RunTerminal` · `values.d.ts`
- `SESSION_ENTRY_KINDS` · `entries.d.ts`
- `SESSION_READINGS` · `moved-readings.d.ts`
- `SavedHandoff` · `segment.d.ts`
- `SavedModelSelection` · `control-values.d.ts`
- `ScopeReleaseDisposition` · `values.d.ts`
- `ScopeReleasePort` · `ports.d.ts`
- `ScopeReleaseReadback` · `ports.d.ts`
- `Screened` · `before-intake.d.ts`
- `SeenSelection` · `workspace-selection.d.ts`
- `SelectedDrb` · `values.d.ts`
- `SelectedResource` · `workspace-selection.d.ts`
- `SendRefusal` · `delivery.d.ts`
- `SenderView` · `utterance-resolver.d.ts`
- `SessionAccess` · `identity.d.ts`
- `SessionAccessCheck` · `access.d.ts`
- `SessionAccessDecision` · `access.d.ts`
- `SessionAccessOperation` · `access.d.ts`
- `SessionAccessRequest` · `access.d.ts`
- `SessionAccessTarget` · `access.d.ts`
- `SessionAdoptionPlanAnswer` · `ports.d.ts`
- `SessionAdoptionPlanInput` · `ports.d.ts`
- `SessionAdoptionRecorded` · `ports.d.ts`
- `SessionAdoptionSource` · `ports.d.ts`
- `SessionAttemptRecord` · `history-values.d.ts`
- `SessionAuthorization` · `authorizations.d.ts`
- `SessionBatchRecord` · `history-values.d.ts`
- `SessionBlockDeclaration` · `ports.d.ts`
- `SessionCall` · `call-settlement.d.ts`
- `SessionCallBinding` · `call-settlement.d.ts`
- `SessionCallControl` · `ports.d.ts`
- `SessionCallEntryReferences` · `work-entry-values.d.ts`
- `SessionCallKeys` · `call-settlement.d.ts`
- `SessionCallLookup` · `control-values.d.ts`
- `SessionCallRecord` · `call-values.d.ts`
- `SessionCallRegistration` · `call-values.d.ts`
- `SessionCallStates` · `ports.d.ts`
- `SessionCallTerminal` · `control-values.d.ts`
- `SessionCallWait` · `call-values.d.ts`
- `SessionCallerClass` · `identity.d.ts`
- `SessionCheckedAccess` · `access.d.ts`
- `SessionClock` · `ports.d.ts`
- `SessionCommand` · `ports.d.ts`
- `SessionContextInput` · `ports.d.ts`
- `SessionContextScope` · `context-scopes.d.ts`
- `SessionControlAnswer` · `control-values.d.ts`
- `SessionControlDecisionInput` · `control-normalization.d.ts`
- `SessionControlEntryReferences` · `work-entry-values.d.ts`
- `SessionControlEvidence` · `control-normalization.d.ts`
- `SessionControlOrigin` · `control-normalization.d.ts`
- `SessionControlReceipt` · `control-values.d.ts`
- `SessionControlRecordEvidence` · `control-normalization.d.ts`
- `SessionControlSettlement` · `control-normalization.d.ts`
- `SessionControlStage` · `control-normalization.d.ts`
- `SessionCreation` · `values.d.ts`
- `SessionDelegatedTransactions` · `access.d.ts`
- `SessionDerivedInputs` · `input-sources.d.ts`
- `SessionDirectory` · `faces.d.ts`
- `SessionEntriesBoundary` · `interpretation-values.d.ts`
- `SessionEntriesChannel` · `interpretation-values.d.ts`
- `SessionEntriesInterpretation` · `interpretation-values.d.ts`
- `SessionEntriesItem` · `interpretation-values.d.ts`
- `SessionEntriesObservation` · `interpretation-values.d.ts`
- `SessionEntriesProgress` · `interpretation-values.d.ts`
- `SessionEntriesReceipt` · `interpretation-values.d.ts`
- `SessionEntriesStart` · `interpretation-values.d.ts`
- `SessionEvidenceBridge` · `ports.d.ts`
- `SessionExecutionPrefix` · `history-values.d.ts`
- `SessionFaces` · `faces.d.ts`
- `SessionFactBoundary` · `history-values.d.ts`
- `SessionFactKind` · `history-values.d.ts`
- `SessionFailure` · `faces.d.ts`
- `SessionFileTouches` · `touched-files.d.ts`
- `SessionFork` · `fork.d.ts`
- `SessionFrozen` · `values.d.ts`
- `SessionHistory` · `faces.d.ts`
- `SessionHistoryIndex` · `history-values.d.ts`
- `SessionHistoryReads` · `history-values.d.ts`
- `SessionId` · `identity.d.ts`
- `SessionIdentity` · `identity.d.ts`
- `SessionIdentityBridge` · `ports.d.ts`
- `SessionIdleInput` · `ports.d.ts`
- `SessionInputAdmission` · `history-values.d.ts`
- `SessionInputScope` · `history-values.d.ts`
- `SessionIntakeBudget` · `input-sources.d.ts`
- `SessionIntakeLimits` · `intake.d.ts`
- `SessionInternalPrincipals` · `ports.d.ts`
- `SessionLateCallFact` · `call-settlement.d.ts`
- `SessionListFilter` · `faces.d.ts`
- `SessionListItem` · `faces.d.ts`
- `SessionListPage` · `faces.d.ts`
- `SessionListRelation` · `faces.d.ts`
- `SessionLogCommitObservation` · `interpretation-values.d.ts`
- `SessionLogConsequence` · `projection.d.ts`
- `SessionLogObservation` · `projection.d.ts`
- `SessionLogReceipt` · `interpretation-values.d.ts`
- `SessionLogRoot` · `history-values.d.ts`
- `SessionLoopSelection` · `loop-selection.d.ts`
- `SessionLoopSelections` · `loop-selection.d.ts`
- `SessionManagement` · `faces.d.ts`
- `SessionModelSelection` · `control-values.d.ts`
- `SessionNotifier` · `ports.d.ts`
- `SessionOperationElements` · `operations.d.ts`
- `SessionOperationId` · `identity.d.ts`
- `SessionPermissionAssignment` · `permission-values.d.ts`
- `SessionPermissionChangeBasis` · `permission-values.d.ts`
- `SessionPermissionHistory` · `permission-history.d.ts`
- `SessionPermissionWriteQualification` · `permission-values.d.ts`
- `SessionPermissions` · `permission-values.d.ts`
- `SessionPlace` · `session-place.d.ts`
- `SessionPrefixFact` · `history-values.d.ts`
- `SessionPrincipalBindingSource` · `ports.d.ts`
- `SessionReadAccessOperation` · `access.d.ts`
- `SessionReading` · `moved-readings.d.ts`
- `SessionReconciliation` · `faces.d.ts`
- `SessionRevision` · `identity.d.ts`
- `SessionRunLookup` · `control-values.d.ts`
- `SessionScopeOwnerSource` · `ports.d.ts`
- `SessionSegment` · `segment.d.ts`
- `SessionStopReceipt` · `control-values.d.ts`
- `SessionTakenRecord` · `history-values.d.ts`
- `SessionTodos` · `todos.d.ts`
- `SessionTransactionPort` · `ports.d.ts`
- `SessionTree` · `values.d.ts`
- `SessionUninterpretedCall` · `history-values.d.ts`
- `SessionWaiting` · `values.d.ts`
- `SessionWork` · `faces.d.ts`
- `SessionWorkEntryIndex` · `work-entry-values.d.ts`
- `SessionWorkPrincipals` · `ports.d.ts`
- `SettingName` · `session-settings.d.ts`
- `SettledCallLookup` · `call-settlement.d.ts`
- `SettledExecution` · `history-values.d.ts`
- `SettledMentions` · `mentions.d.ts`
- `SourceAdmission` · `input-sources.d.ts`
- `SourceAnswer` · `mention-search.d.ts`
- `SourceReach` · `source-reach.d.ts`
- `SourceReachQuestion` · `source-reach.d.ts`
- `SourceRefusal` · `input-sources.d.ts`
- `SourceRequest` · `source-requests.d.ts`
- `SourceRequestIdentities` · `source-requests.d.ts`
- `SourceTerms` · `input-sources.d.ts`
- `StartAdoption` · `faces.d.ts`
- `StartedRun` · `faces.d.ts`
- `StopInitiator` · `background-calls.d.ts`
- `StopView` · `background-calls.d.ts`
- `TAKE_BACK_KINDS` · `take-back.d.ts`
- `TITLE_CHARACTERS` · `title.d.ts`
- `TakeBackFacts` · `take-back.d.ts`
- `ThingsFound` · `mention-search.d.ts`
- `TodoItem` · `todos.d.ts`
- `TodoItemId` · `identity.d.ts`
- `TodoMutationReceipt` · `todos.d.ts`
- `TodoPage` · `todos.d.ts`
- `TodoPageCursor` · `todos.d.ts`
- `ToldMark` · `told-files.d.ts`
- `TouchedFile` · `touched-files.d.ts`
- `UNKNOWN_MODEL_PROVENANCE` · `model-provenance.d.ts`
- `UnarchivedLifecycle` · `faces.d.ts`
- `UnattachedThing` · `mention-search.d.ts`
- `Utterance` · `utterance-resolver.d.ts`
- `UtteranceResolver` · `utterance-resolver.d.ts`
- `UtteranceResolverRegistry` · `utterance-resolver.d.ts`
- `VisibleTodoItem` · `todos.d.ts`
- `Waiting` · `values.d.ts`
- `WaitingCall` · `intake-reads.d.ts`
- `WorkAt` · `work-port.d.ts`
- `WorkFate` · `work-port.d.ts`
- `WorkPort` · `work-port.d.ts`
- `WorkPorts` · `work-port.d.ts`
- `WorkRead` · `work-port.d.ts`
- `WorkReadAccess` · `identity.d.ts`
- `WorkRequest` · `work-port.d.ts`
- `WorkSent` · `work-port.d.ts`
- `WorkSnapshot` · `values.d.ts`
- `WorkStanding` · `work-port.d.ts`
- `WorkStands` · `work-port.d.ts`
- `WorkStop` · `work-port.d.ts`
- `WorkspaceAttachment` · `values.d.ts`
- `WorkspaceChanger` · `values.d.ts`
- `WorkspaceNamed` · `mention-search.d.ts`
- `admitDerived` · `input-sources.d.ts`
- `admitDerivedOf` · `input-sources.d.ts`
- `admitSource` · `input-sources.d.ts`
- `advanceAnswerOf` · `start-answer.d.ts`
- `archiveCollapse` · `call-control.d.ts`
- `atDeepestLayer` · `standing.d.ts`
- `atHandoffLimit` · `handoff-limit.d.ts`
- `attachedChangeOperation` · `attached-change.d.ts`
- `attachedWorkspaces` · `workspace-selection.d.ts`
- `backgroundCallView` · `background-calls.d.ts`
- `backgroundCalls` · `call-control.d.ts`
- `backgroundInputId` · `background-outcome.d.ts`
- `batchCallKeys` · `reduce.d.ts`
- `batchEvidence` · `batch-evidence.d.ts`
- `bindingOf` · `call-settlement.d.ts`
- `boundCall` · `call-settlement.d.ts`
- `boundConsumptions` · `committed-bindings.d.ts`
- `bringsOrigin` · `before-intake.d.ts`
- `budgetTermsOf` · `input-sources.d.ts`
- `callAnswerReads` · `answered-call.d.ts`
- `callKeysIn` · `call-settlement.d.ts`
- `callKeysOutside` · `call-settlement.d.ts`
- `callWithLate` · `call-settlement.d.ts`
- `cancelEstablished` · `judgments.d.ts`
- `cancellationDriveOf` · `decision-support.d.ts`
- `checkedDeclaration` · `input-sources.d.ts`
- `checkedProcessor` · `before-intake.d.ts`
- `checkedResolver` · `utterance-resolver.d.ts`
- `childRecorded` · `standing.d.ts`
- `closingOf` · `standing.d.ts`
- `commandControlOf` · `operations.d.ts`
- `commandDigest` · `command-digest.d.ts`
- `commandInput` · `input-sources.d.ts`
- `commitWithinBudget` · `input-sources.d.ts`
- `committedBindings` · `committed-bindings.d.ts`
- `compactionAfterTerminal` · `compaction-request.d.ts`
- `compactionCallChangeOf` · `work-entry-state.d.ts`
- `compactionContextForView` · `model-view.d.ts`
- `compactionInputId` · `compaction-input.d.ts`
- `consumptionIdOf` · `decide-results.d.ts`
- `contextScopeOf` · `context-scopes.d.ts`
- `contextScopesOf` · `context-scopes.d.ts`
- `controlAnswer` · `call-control.d.ts`
- `controlRoutes` · `call-control.d.ts`
- `createBeforeIntakeRegistry` · `before-intake.d.ts`
- `createInputSourceRegistry` · `input-sources.d.ts`
- `createUtteranceResolverRegistry` · `utterance-resolver.d.ts`
- `createWorkPort` · `work-port.d.ts`
- `decide` · `decide.d.ts`
- `decideCompactionCommit` · `compaction-commit.d.ts`
- `decideControlConsequences` · `control-normalization.d.ts`
- `defaultTitle` · `title.d.ts`
- `deliveryOf` · `delivery.d.ts`
- `deliveryReads` · `decide-delivery.d.ts`
- `deriveDriveOperation` · `operations.d.ts`
- `deriveIngressOperation` · `operations.d.ts`
- `deriveSessionOperation` · `operations.d.ts`
- `digestSessionEntries` · `entries-interpretation.d.ts`
- `digestSessionLog` · `log-interpretation.d.ts`
- `executionReadThrough` · `log-interpretation.d.ts`
- `expandHistoryEntries` · `entries.d.ts`
- `expectedHolds` · `judgments.d.ts`
- `expectedRevision` · `judgments.d.ts`
- `foldInputFate` · `input-fate.d.ts`
- `foldLive` · `live-fold.d.ts`
- `foldTitle` · `title.d.ts`
- `forkPointAtEnd` · `fork-settled.d.ts`
- `forkPointBefore` · `fork.d.ts`
- `forkPointText` · `fork.d.ts`
- `forkRowOf` · `fork-settled.d.ts`
- `forwardedCallView` · `background-calls.d.ts`
- `handedGraphProblem` · `loop-selection.d.ts`
- `handoffsSoFar` · `handoff-count.d.ts`
- `handsOff` · `segment.d.ts`
- `heardPlaceOf` · `others-changes.d.ts`
- `heldBack` · `intake.d.ts`
- `holdsTheRequest` · `compaction-input.d.ts`
- `inBackground` · `call-settlement.d.ts`
- `inSegment` · `segment.d.ts`
- `incompleteAuthorization` · `authorizations.d.ts`
- `ingressFacts` · `decide-withdrawal.d.ts`
- `ingressLookup` · `decide-withdrawal.d.ts`
- `ingressOperations` · `operations.d.ts`
- `initializationCommandInput` · `initialization-schema.d.ts`
- `initializationRegistrationCommit` · `initialization-plan.d.ts`
- `inputFateOfRows` · `intake-reads.d.ts`
- `inputSourceName` · `input-sources.d.ts`
- `inputsToDeliver` · `intake.d.ts`
- `intakeTermsOf` · `input-sources.d.ts`
- `isAcceptedInputRecord` · `model-view.d.ts`
- `isDeferredFact` · `history-values.d.ts`
- `isGoesOnInput` · `changeover.d.ts`
- `isTitle` · `title.d.ts`
- `judgeAdvance` · `judgments.d.ts`
- `judgeBackgroundOutcome` · `background-outcome.d.ts`
- `judgeCompactionRequest` · `compaction-request.d.ts`
- `judgeCompletion` · `judgments.d.ts`
- `judgeForkPoint` · `fork.d.ts`
- `judgeIdle` · `judgments.d.ts`
- `judgeIntakeBlocks` · `before-intake.d.ts`
- `judgeRunStart` · `judgments.d.ts`
- `judgeSessionIntake` · `intake.d.ts`
- `judgeSourceReach` · `source-reach.d.ts`
- `judgeStanding` · `standing.d.ts`
- `judgeWaiting` · `judgments.d.ts`
- `keepsTheWords` · `before-intake.d.ts`
- `keptReads` · `kept-reads.d.ts`
- `lastKnownOf` · `told-files.d.ts`
- `lendCalls` · `call-settlement.d.ts`
- `listedWorkspaces` · `workspace-selection.d.ts`
- `loopGraphDigest` · `loop-selection.d.ts`
- `loopSelection` · `loop-selection.d.ts`
- `loopSelectionBlock` · `loop-selection.d.ts`
- `loopSelectionText` · `loop-selection.d.ts`
- `loopSelections` · `loop-selection.d.ts`
- `mayHandOff` · `compaction-request.d.ts`
- `mentionProblem` · `mentions.d.ts`
- `movedReadings` · `moved-readings.d.ts`
- `mutationAccessRequest` · `access.d.ts`
- `onceAuthorizationOf` · `authorizations.d.ts`
- `openWork` · `judgments.d.ts`
- `originalContent` · `before-intake.d.ts`
- `originalModelRows` · `model-originals.d.ts`
- `othersChangedInput` · `others-changed-input.d.ts`
- `ownPositionAfter` · `fork.d.ts`
- `parseForkPoint` · `fork.d.ts`
- `parseInputSourceName` · `input-sources.d.ts`
- `parsePlace` · `session-place.d.ts`
- `pendingAcceptances` · `intake-reads.d.ts`
- `pendingInputOf` · `intake-reads.d.ts`
- `pendingIntakeCount` · `intake.d.ts`
- `pendingPageOf` · `intake-reads.d.ts`
- `placeOf` · `session-place.d.ts`
- `placeText` · `session-place.d.ts`
- `placedProvenance` · `model-provenance.d.ts`
- `prepareEntriesTerms` · `input-sources.d.ts`
- `prepareIntakeTerms` · `input-sources.d.ts`
- `prepareLogTerms` · `input-sources.d.ts`
- `previewOf` · `intake-reads.d.ts`
- `projectCompactionCommit` · `compaction-commit.d.ts`
- `projectModelMessage` · `model-projection.d.ts`
- `projectModelProvenance` · `model-provenance.d.ts`
- `projectSessionEntries` · `entries-interpretation.d.ts`
- `projectSessionLog` · `projection.d.ts`
- `quotedName` · `mentions.d.ts`
- `readAccessRequest` · `access.d.ts`
- `readCallRegistration` · `call-registration.d.ts`
- `readRunBoundary` · `run-boundary.d.ts`
- `rebuildSessionPermissions` · `permission-history.d.ts`
- `recordedInput` · `initialization-schema.d.ts`
- `reduce` · `reduce.d.ts`
- `reduceAuthorizations` · `authorizations.d.ts`
- `relatedOf` · `standing.d.ts`
- `relatedSessionOf` · `standing.d.ts`
- `relationToReference` · `directory-relation.d.ts`
- `requiredWorkEntries` · `work-entry-state.d.ts`
- `resolveCascade` · `judgments.d.ts`
- `resolveControlScope` · `judgments.d.ts`
- `resolveOperation` · `judgments.d.ts`
- `retireOnce` · `authorizations.d.ts`
- `routeInput` · `judgments.d.ts`
- `runCancelledBy` · `decision-support.d.ts`
- `runIdOf` · `decide.d.ts`
- `runLoopSelection` · `loop-selection.d.ts`
- `runStartBar` · `judgments.d.ts`
- `runStartInputs` · `intake.d.ts`
- `samePlace` · `session-place.d.ts`
- `screenInput` · `before-intake.d.ts`
- `segmentOf` · `segment.d.ts`
- `segmentRefusal` · `segment.d.ts`
- `selectedResource` · `workspace-selection.d.ts`
- `sessionInputBytes` · `intake.d.ts`
- `sessionIntakeLimits` · `intake.d.ts`
- `sessionModesBlock` · `block.d.ts`
- `settingItem` · `session-settings.d.ts`
- `settleMentions` · `mentions.d.ts`
- `settledAt` · `fork-settled.d.ts`
- `shortCallId` · `background-calls.d.ts`
- `sourceRequestIdentities` · `source-requests.d.ts`
- `spokenTitle` · `title.d.ts`
- `standingOf` · `standing.d.ts`
- `standsOf` · `work-port.d.ts`
- `startAnswerOf` · `start-answer.d.ts`
- `summarizeModelProvenance` · `model-provenance.d.ts`
- `takeBackFacts` · `take-back.d.ts`
- `takeBackOf` · `take-back.d.ts`
- `threadSetting` · `session-settings.d.ts`
- `touchedSince` · `touched-files.d.ts`
- `uninterpretedCalls` · `uninterpreted-calls.d.ts`
- `untaken` · `input-leases.d.ts`
- `waitingCalls` · `intake-reads.d.ts`
- `wakingInputs` · `intake.d.ts`
- `wasDelivered` · `model-provenance.d.ts`
- `withIntakeTerms` · `input-sources.d.ts`
- `withdrawalAnswer` · `decide-withdrawal.d.ts`
- `withdrawalOf` · `operations.d.ts`
- `withoutCommitted` · `committed-bindings.d.ts`
- `workspaceVisitsNow` · `workspace-visit.d.ts`
- `writtenAttached` · `workspace-selection.d.ts`

## 入口 `./testing` · `testing.d.ts`

- `CaseVerdict` · `testing-case.d.ts`
- `ConformanceCase` · `testing-case.d.ts`
- `IdentityScript` · `testing-ports.d.ts`
- `MemoryAgentDrive` · `testing-providers.d.ts`
- `MemoryInitializationSource` · `testing-initialization-source.d.ts`
- `MemoryInitializationTransactions` · `testing-transactions.d.ts`
- `MemoryScopeRelease` · `testing-providers.d.ts`
- `MemorySessionClock` · `testing-ports.d.ts`
- `MemorySessionContextInput` · `testing-ports.d.ts`
- `MemorySessionEvidenceBridge` · `testing-ports.d.ts`
- `MemorySessionHistorySource` · `testing-history-source.d.ts`
- `MemorySessionIdleInput` · `testing-providers.d.ts`
- `MemorySessionLogTransactions` · `testing-transactions.d.ts`
- `MemorySessionNotifier` · `testing-providers.d.ts`
- `MemorySessionTransactionOptions` · `testing-transactions.d.ts`
- `MemorySessionTransactionPair` · `testing-transactions.d.ts`
- `MemorySessionTransactions` · `testing-transactions.d.ts`
- `NotApplicable` · `testing-case.d.ts`
- `ScriptedSessionAccessCheck` · `testing-access.d.ts`
- `ScriptedSessionIdentityBridge` · `testing-ports.d.ts`
- `SessionAccessScript` · `testing-access.d.ts`
- `SessionDelegatedTransactionsFixture` · `testing-delegated.d.ts`
- `SessionLogFixture` · `testing-log.d.ts`
- `SessionTransactionsFixture` · `testing-transactions.d.ts`
- `TESTING_DECLARATIONS` · `testing-sources.d.ts`
- `TESTING_OWNER` · `testing-values.d.ts`
- `TESTING_SOURCES` · `testing-sources.d.ts`
- `TESTING_SYSTEM_COMPONENT` · `testing-sources.d.ts`
- `adoptedInitializationFixture` · `testing-initialization.d.ts`
- `adoption` · `testing-values.d.ts`
- `agentDriveConformance` · `testing-provider-conformance.d.ts`
- `assertIndistinguishable` · `testing-case.d.ts`
- `assistantMessage` · `testing-values.d.ts`
- `conformanceCase` · `testing-case.d.ts`
- `createMemoryAgentDrive` · `testing-providers.d.ts`
- `createMemoryInitializationSource` · `testing-initialization-source.d.ts`
- `createMemoryScopeRelease` · `testing-providers.d.ts`
- `createMemorySessionClock` · `testing-ports.d.ts`
- `createMemorySessionContextInput` · `testing-ports.d.ts`
- `createMemorySessionEvidenceBridge` · `testing-ports.d.ts`
- `createMemorySessionHistorySource` · `testing-history-source.d.ts`
- `createMemorySessionIdleInput` · `testing-providers.d.ts`
- `createMemorySessionNotifier` · `testing-providers.d.ts`
- `createMemorySessionTransactionPair` · `testing-transactions.d.ts`
- `createMemorySessionTransactions` · `testing-transactions.d.ts`
- `createPolicySessionAccessCheck` · `testing-access.d.ts`
- `createScriptedSessionAccessCheck` · `testing-access.d.ts`
- `createScriptedSessionIdentityBridge` · `testing-ports.d.ts`
- `creation` · `testing-values.d.ts`
- `entryIn` · `testing-history-cursor.d.ts`
- `evidence` · `testing-values.d.ts`
- `expectKind` · `testing-case.d.ts`
- `guard` · `testing-values.d.ts`
- `handle` · `testing-case.d.ts`
- `initializationFixtureFacts` · `testing-initialization.d.ts`
- `initializationFixtureGuard` · `testing-initialization.d.ts`
- `inputId` · `testing-values.d.ts`
- `isNotApplicable` · `testing-case.d.ts`
- `memoryAccess` · `testing-values.d.ts`
- `memoryOtherAccess` · `testing-values.d.ts`
- `memorySessionDelegatedTransactionsFixture` · `testing-delegated.d.ts`
- `memorySessionLogFixture` · `testing-log.d.ts`
- `memorySessionTransactionsFixture` · `testing-transactions.d.ts`
- `mintEvidence` · `testing-values.d.ts`
- `operationId` · `testing-values.d.ts`
- `ordinaryInput` · `testing-values.d.ts`
- `pendingReasonsOf` · `testing-pending.d.ts`
- `refused` · `testing-case.d.ts`
- `runConformanceCase` · `testing-case.d.ts`
- `scopeReleaseConformance` · `testing-provider-conformance.d.ts`
- `sessionClockConformance` · `testing-provider-conformance.d.ts`
- `sessionContextInputConformance` · `testing-provider-conformance.d.ts`
- `sessionDelegatedTransactionsConformance` · `testing-delegated.d.ts`
- `sessionEntriesConformance` · `testing-entries.d.ts`
- `sessionEvidenceBridgeConformance` · `testing-provider-conformance.d.ts`
- `sessionId` · `testing-values.d.ts`
- `sessionIdentityBridgeConformance` · `testing-provider-conformance.d.ts`
- `sessionIdleInputConformance` · `testing-provider-conformance.d.ts`
- `sessionLogConformance` · `testing-log.d.ts`
- `sessionNotifierConformance` · `testing-provider-conformance.d.ts`
- `sessionTransactionsConformance` · `testing-transactions.d.ts`
- `shapeOf` · `testing-case.d.ts`
- `succeeded` · `testing-case.d.ts`
- `testingDerivedInputs` · `testing-sources.d.ts`
- `testingInputSources` · `testing-sources.d.ts`
- `testingIntakeGuards` · `testing-sources.d.ts`
- `testingTenant` · `testing-values.d.ts`
- `testingWorkspace` · `testing-values.d.ts`
- `userMessage` · `testing-values.d.ts`
- `withMemberSubject` · `testing-access.d.ts`

## 声明文件 `accepted-ordinary.d.ts`

```ts
import type { AdmittedSource, IntakeAccessVerdict } from './input-sources.ts';
import type { RunId } from './identity.ts';
import type { EncodedEntry } from './judgments.ts';
import type { RoutedInput, WorkSnapshot } from './values.ts';
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export type IntakePlace = Readonly<{
    destination: 'current-run' | 'next-run';
    run: RunId | null;
    after?: boolean;
}>;
export declare function intakePlace(snapshot: Pick<WorkSnapshot, 'run' | 'handedOff' | 'goingOn'>, waits: boolean): IntakePlace;
export declare function acceptedOrdinary(input: Ordinary, { destination, run, after }: IntakePlace, source: AdmittedSource, verdict?: IntakeAccessVerdict): EncodedEntry[];
export {};
```

## 声明文件 `access.d.ts`

```ts
import type { SessionPermissionWriteQualification } from './permission-values.ts';
import type { Access, TenantId } from '@omne-harness/legal-identity';
import type { DurableEvidence, ResidentKey, SessionAccess, SessionId } from './identity.ts';
import type { MutationName, SessionCommand, SessionTransactionPort } from './ports.ts';
import type { IntakeSubject } from './input-sources.ts';
export type SessionReadAccessOperation = 'listTodos' | 'readWork' | 'readCurrentScope' | 'readWaiting' | 'readBackgroundCalls' | 'resolveBackgroundCall' | 'readInput' | 'readPending' | 'readWaitingCalls' | 'readInputFate' | 'queryOperation' | 'readModelSelection' | 'queryControlOperation' | 'loadRecovery' | 'inspectIdle' | 'history.begin' | 'history.next' | 'history.since' | 'history.readEntry' | 'history.readModelView' | 'history.readCompactionInput' | 'history.readCompactionContext' | 'history.readAdoptedRequest';
type SessionMutationAccess<P> = {
    readonly [K in MutationName]: Readonly<{
        access: Access<P>;
        operation: K;
        target: Readonly<{
            kind: 'session';
            session: SessionId;
            command: Extract<SessionCommand, {
                kind: K;
            }>;
        }>;
    }>;
}[MutationName];
export type SessionAccessRequest<P> = SessionMutationAccess<P> | Readonly<{
    access: Access<P>;
    operation: SessionReadAccessOperation;
    target: Readonly<{
        kind: 'session';
        session: SessionId;
    }>;
}> | Readonly<{
    access: Access<P>;
    operation: 'pending';
    target: Readonly<{
        kind: 'tenant';
        tenant: TenantId;
    }>;
}> | Readonly<{
    access: Access<P>;
    operation: 'directory.list';
    target: Readonly<{
        kind: 'tenant';
        tenant: TenantId;
    }>;
}> | Readonly<{
    access: Readonly<{
        principal: P;
        scope: 'system';
    }>;
    operation: 'references';
    target: Readonly<{
        kind: 'resident-references';
        key: ResidentKey;
    }>;
}> | Readonly<{
    access: Readonly<{
        principal: P;
        scope: 'system';
    }>;
    operation: 'releasedScopes';
    target: Readonly<{
        kind: 'released-scopes';
    }>;
}>;
export type SessionAccessOperation = SessionAccessRequest<unknown>['operation'];
export type SessionAccessTarget = SessionAccessRequest<unknown>['target'];
export type SessionAccessDecision = Readonly<{
    kind: 'allowed';
    evidence: DurableEvidence;
    writeQualification?: SessionPermissionWriteQualification;
    subject?: IntakeSubject;
}> | Readonly<{
    kind: 'denied';
}> | Readonly<{
    kind: 'unavailable';
    diagnostic: string;
}>;
export interface SessionAccessCheck<P> {
    check(input: SessionAccessRequest<P>): Promise<SessionAccessDecision>;
}
export type SessionCheckedAccess<P> = Readonly<{
    request: SessionAccessRequest<P>;
    evidence: DurableEvidence;
    writeQualification?: SessionPermissionWriteQualification;
    subject?: IntakeSubject;
}>;
export interface SessionDelegatedTransactions<P> {
    bind(checked: SessionCheckedAccess<P>): SessionTransactionPort<P>;
}
export declare function readAccessRequest<P>(access: SessionAccess<P>, operation: SessionReadAccessOperation): SessionAccessRequest<P>;
export declare function mutationAccessRequest<P>(access: SessionAccess<P>, command: SessionCommand): SessionAccessRequest<P>;
export {};
```

## 声明文件 `answered-call.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { CommitReceipt, HistoryEntry } from './faces.ts';
import type { SessionRevision } from './identity.ts';
import type { DecideReads, Decision } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
export type CallAnswer = Readonly<{
    message: Message;
    receipt: CommitReceipt | null;
}>;
export declare const CALL_ANSWER_KINDS: readonly [
    "message.tool",
    "message.assistant"
];
export type AnswerLog = Readonly<{
    newestFirst: () => Iterable<HistoryEntry>;
    receiptAt: (revision: SessionRevision) => CommitReceipt | null;
}>;
export declare function callAnswerReads(command: SessionCommand, snapshot: WorkSnapshot | null, log: AnswerLog): Pick<DecideReads, 'callAnswer'>;
export declare function judgeCallAnswer(snapshot: WorkSnapshot, message: Message, { callAnswer }: Pick<DecideReads, 'callAnswer'>): Decision | null;
```

## 声明文件 `attached-change.d.ts`

```ts
import type { SessionId, SessionOperationId } from './identity.ts';
import type { DeclarationChange, WorkSnapshot } from './values.ts';
type WorkspaceChange = Extract<DeclarationChange, {
    kind: 'workspace';
}>;
export declare function attachedChangeOperation({ tenant, session }: Readonly<{
    tenant: string;
    session: SessionId;
}>, snapshot: Pick<WorkSnapshot, 'creation' | 'changes' | 'lifecycle' | 'revisions'>, change: WorkspaceChange): SessionOperationId | null;
export {};
```

## 声明文件 `authorizations.d.ts`

```ts
import type { DurableEvidence } from './identity.ts';
export type AuthorizationConsumer = Readonly<{
    owner: string;
    work: string;
    position: string;
}>;
export type AuthorizationScope = Readonly<{
    kind: 'once';
    consumer: AuthorizationConsumer;
    target: string;
    argumentsDigest: string;
}> | Readonly<{
    kind: 'session';
    capabilityId: string;
    enforcementKey: string;
    basis: string;
    target?: string;
}>;
export type ReleasedCall = Readonly<{
    consumer: AuthorizationConsumer;
    target: string;
}>;
export type AuthorizationExpression = Readonly<{
    scope: AuthorizationScope;
    direction: 'grant' | 'revoke';
    source: DurableEvidence;
}>;
type Scoped<K extends AuthorizationScope['kind']> = Omit<Extract<AuthorizationScope, {
    kind: K;
}>, 'kind'> & Readonly<{
    source: DurableEvidence;
}>;
export type OnceAuthorization = Scoped<'once'>;
export type SessionAuthorization = Scoped<'session'>;
export type AuthorizationContext = Readonly<{
    revision: string;
    once: readonly OnceAuthorization[];
    session: readonly SessionAuthorization[];
}>;
export declare const EMPTY_AUTHORIZATIONS: AuthorizationContext;
export declare function incompleteAuthorization(expression: AuthorizationExpression): string | null;
export declare function reduceAuthorizations(context: AuthorizationContext, expression: AuthorizationExpression): AuthorizationContext;
export declare function retireOnce(context: AuthorizationContext): AuthorizationContext;
export declare function onceAuthorizationOf(context: AuthorizationContext, consumer: AuthorizationConsumer): OnceAuthorization | undefined;
export declare function isReleased(context: AuthorizationContext, { consumer, target }: ReleasedCall): boolean;
export {};
```

## 声明文件 `background-calls.d.ts`

```ts
import type { ConsumptionId, InputId, SessionOperationId } from './identity.ts';
import type { ProducerRef } from './values.ts';
type ToolProducer = Extract<ProducerRef, {
    kind: 'tool';
}>;
export type BackgroundCallLabel = Readonly<{
    intent: string | null;
    tool: string;
    command: string | null;
    preview: string;
}>;
export type BackgroundCallSource = 'launched' | 'control' | 'threshold' | 'foreground-limit';
export type StopInitiator = 'user' | 'agent' | 'system';
export type BackgroundCallStop = Readonly<{
    initiator: StopInitiator;
    reason: string | null;
    operation: SessionOperationId;
}>;
export type BackgroundCallRecord = Readonly<{
    consumption: ConsumptionId;
    producer: ToolProducer;
    ordinal: number;
    startedIn: number;
    label: BackgroundCallLabel;
    source: BackgroundCallSource;
    stop?: BackgroundCallStop;
    settled?: 'input' | 'kept';
    input?: InputId;
    ended?: string;
}>;
export type BackgroundCallResolution = Readonly<{
    producer: ToolProducer;
    settled: 'input' | 'kept' | null;
}>;
export type OpenedIn = Readonly<{
    workspace: string;
    instance: string;
}>;
export type BackgroundCallState = Readonly<{
    phase: 'queued' | 'running' | 'settled';
    stop: 'pending' | 'accepted' | 'stopped' | null;
    lastLine: string | null;
    note?: string;
    openedIn?: OpenedIn;
}>;
export type ForwardedCall = Readonly<{
    producer: ToolProducer;
    label: BackgroundCallLabel;
    state: BackgroundCallState;
}>;
export type BackgroundCallStatus = 'queued' | 'running' | 'ended-pending' | 'stopping' | 'unknown';
export type StopView = Readonly<{
    initiator: StopInitiator;
    reason: string | null;
    progress: 'requested' | 'accepted' | 'proven';
}>;
export type BackgroundCallView = Readonly<{
    id: string;
    producer: ToolProducer;
    label: BackgroundCallLabel;
    source: BackgroundCallSource;
    status: BackgroundCallStatus;
    stop: StopView | null;
    lastLine: string | null;
    note?: string;
    openedIn?: OpenedIn;
}>;
export declare function shortCallId(ordinal: number): string;
export declare function forwardedCallId({ call }: ToolProducer): string;
export declare function forwardedCallView({ producer, label, state }: ForwardedCall): BackgroundCallView;
export declare function backgroundCallView(record: BackgroundCallRecord, state: BackgroundCallState | null): BackgroundCallView;
export {};
```

## 声明文件 `background-outcome.d.ts`

```ts
import type { BackgroundCallRecord, BackgroundCallStop } from './background-calls.ts';
import type { SessionEntry } from './entries.ts';
import type { HistoryEntry, SessionFailure } from './faces.ts';
import type { ConsumptionId, InputId } from './identity.ts';
import type { SessionEntriesInterpretation } from './interpretation-values.ts';
import { type Decision, type EncodedEntry } from './judgments.ts';
import type { LiveFrameFact } from './live-fold.ts';
import type { HeardChange } from './others-changes.ts';
import type { BackgroundDisposition, ControlProgress, ProducerRef, RoutedInput, WorkSnapshot } from './values.ts';
import { type AdmittedSource, type IntakeTerms } from './input-sources.ts';
export declare const BACKGROUND_OUTCOME_EVIDENCE_OWNER = "background-tool-execution";
type Draft = {
    -readonly [K in keyof WorkSnapshot]: WorkSnapshot[K];
};
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
type Backgrounded = Extract<SessionEntriesInterpretation, {
    kind: 'backgrounded';
}>;
type Outcome = Extract<SessionEntriesInterpretation, {
    kind: 'background-outcome';
}>;
type EntriesDecided = Extract<Decision, {
    kind: 'entries';
}>;
export type BackgroundOutcomeJudgment = Readonly<{
    kind: 'refused';
}> | Readonly<{
    kind: 'kept';
    reason: Extract<BackgroundDisposition, {
        kind: 'kept';
    }>['reason'];
}> | Readonly<{
    kind: 'input';
    destination: 'current-run' | 'next-run';
    stop: BackgroundCallStop | null;
}>;
export type BackgroundStep = Readonly<{
    kind: 'entries';
    entries: readonly EncodedEntry[];
    admitted: readonly Ordinary[];
    placeholders: readonly ConsumptionId[];
    controls: readonly ControlProgress[];
    ordinal?: number;
    calls?: readonly BackgroundCallRecord[];
}> | Readonly<{
    kind: 'rejected';
    failure: SessionFailure;
}>;
export declare function backgroundInputId(producer: ProducerRef, result: string): InputId;
export declare function backgroundRecordOf(snapshot: WorkSnapshot, consumption: ConsumptionId): BackgroundCallRecord | null;
export type CameOutcome = Readonly<{
    result: string;
    awaitedBy?: string;
}>;
export declare function judgeBackgroundOutcome(snapshot: WorkSnapshot, consumption: ConsumptionId, came?: CameOutcome): BackgroundOutcomeJudgment;
export declare function reminderEntries(snapshot: WorkSnapshot, input: Ordinary, source: AdmittedSource, origin: HistoryEntry['origin'], carried?: Readonly<{
    said?: unknown;
    brief?: string;
    frame?: LiveFrameFact;
    othersChanged?: readonly HeardChange[];
}>): readonly EncodedEntry[];
export declare function withStopReminder(decision: EntriesDecided, snapshot: WorkSnapshot, record: BackgroundCallRecord, stop: BackgroundCallStop, terms: IntakeTerms | undefined): Decision;
export declare function decideBackground(snapshot: WorkSnapshot, fact: Backgrounded | Outcome, origin: HistoryEntry['origin'], derived: IntakeTerms['derived']): BackgroundStep;
export declare function applyBackgrounded(draft: Draft, entry: Extract<SessionEntry, {
    kind: 'call.backgrounded';
}>): string | null;
export declare function takeInCalls(draft: Draft): void;
export declare function applyBackgroundStop(draft: Draft, progress: ControlProgress): void;
export declare function applyBackgroundSettled(draft: Draft, entry: Extract<SessionEntry, {
    kind: 'call.background-settled';
}>): string | null;
export declare function pruneInputLists(draft: Draft): void;
export {};
```

## 声明文件 `batch-evidence.d.ts`

```ts
import type { DurableEvidence } from './identity.ts';
import type { CommittedBatch } from './judgments.ts';
export declare function batchEvidence(batch: CommittedBatch, session: string): DurableEvidence;
```

## 声明文件 `before-intake.d.ts`

```ts
import { type Message, type MessageContentBlock } from '@omne-harness/message';
import type { InputId, SessionAccess, SessionOperationId } from './identity.ts';
import type { InputSourceName } from './input-sources.ts';
import type { TenantId } from '@omne-harness/legal-identity';
type ContentBlock = MessageContentBlock;
type BlockId = ContentBlock['id'];
export type IntakeScreening<P> = Readonly<{
    original: Message;
    effective: Message;
    source: InputSourceName;
    request: Readonly<{
        input: InputId;
        operation: SessionOperationId;
    }>;
    access: SessionAccess<P>;
}>;
export type IntakeVerdict = Readonly<{
    kind: 'pass';
    effective?: Message;
}> | Readonly<{
    kind: 'block';
    block?: BlockId;
    reason: string;
}> | Readonly<{
    kind: 'unavailable';
    diagnostic: string;
}>;
export type IntakeProcessor<P> = Readonly<{
    name: string;
    run(input: IntakeScreening<P>): Promise<IntakeVerdict>;
}>;
export type BeforeIntakeRegistry<P> = Readonly<{
    register(processor: IntakeProcessor<P>): () => void;
    current(tenant: TenantId): readonly IntakeProcessor<P>[] | null;
}>;
export declare function checkedProcessor<P>(processor: IntakeProcessor<P>): IntakeProcessor<P>;
export declare function createBeforeIntakeRegistry<P>(): BeforeIntakeRegistry<P>;
export declare const bringsOrigin: (message: Message) => boolean;
export declare function originalContent<M extends Message>(message: M): M;
export declare function keepsTheWords(original: Message, effective: unknown): effective is Message;
export type Screened = Readonly<{
    kind: 'screened';
    effective: Message;
}> | Readonly<{
    kind: 'blocked';
    processor: string;
    block: BlockId | null;
    reason: string;
}> | Readonly<{
    kind: 'unavailable';
    processor: string;
    diagnostic: string;
}>;
export declare function screenInput<P>(input: Readonly<{
    processors: readonly IntakeProcessor<P>[];
    start?: Message;
}> & Omit<IntakeScreening<P>, 'effective'>): Promise<Screened>;
export type IntakeBlockRefusal = Readonly<{
    kind: 'inline' | 'unmeasured';
    index: number;
    block: BlockId;
}>;
export declare function judgeIntakeBlocks(message: Message): IntakeBlockRefusal | null;
export {};
```

## 声明文件 `block.d.ts`

```ts
import type { SessionBlockDeclaration } from './ports.ts';
export declare const sessionModesBlock: SessionBlockDeclaration;
```

## 声明文件 `call-control.d.ts`

```ts
import type { ControlProgress, ProducerRef, WorkSnapshot } from './values.ts';
type ToolProducer = Extract<ProducerRef, {
    kind: 'tool';
}>;
export type DirectCallControl = Readonly<{
    producer: ToolProducer;
    intent: 'stop' | 'withdraw';
}>;
export type ControlRoutes = Readonly<{
    agent: boolean;
    direct: readonly DirectCallControl[];
}>;
export declare function backgroundCalls(snapshot: WorkSnapshot): readonly ToolProducer[];
export declare function controlRoutes(snapshot: WorkSnapshot, progress: ControlProgress): ControlRoutes;
export type ArchiveCollapse = Readonly<{
    runs: number;
    backgroundCalls: number;
}>;
export declare function archiveCollapse(snapshot: WorkSnapshot, progress: ControlProgress): ArchiveCollapse | null;
export declare function controlAnswer(snapshot: WorkSnapshot, command: Readonly<{
    kind: 'control' | 'interrupt';
    input: Readonly<{
        operation: string;
    }>;
}>): Readonly<{
    progress: ControlProgress | null;
    collapsed?: ArchiveCollapse | null;
}>;
export declare function backgroundedControls(controls: readonly ControlProgress[], producer: ProducerRef): readonly ControlProgress[];
export declare function settledControls(controls: readonly ControlProgress[], producer: ProducerRef): readonly ControlProgress[];
export {};
```

## 声明文件 `call-registration.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
export type CallRegistrationView = Readonly<{
    kind: 'model' | 'tool';
    reference: string | null;
    purpose: 'main' | 'compaction' | 'extension' | 'named' | 'action';
}>;
export declare function readCallRegistration(payload: JsonValue): CallRegistrationView | null;
```

## 声明文件 `call-settlement.d.ts`

```ts
import type { SessionCallRecord } from './call-values.ts';
import type { ConsumptionId, DurableEvidence } from './identity.ts';
import type { CallBinding, Consumption, ProducedResult, ProducerRef, WorkSnapshot } from './values.ts';
import type { SessionCallEntryReferences } from './work-entry-values.ts';
type Draft = {
    -readonly [K in keyof WorkSnapshot]: WorkSnapshot[K];
};
export type SessionCall = Readonly<{
    record: SessionCallRecord;
    consumed: Consumption | null;
    references: SessionCallEntryReferences | null;
}>;
export type SessionLateCallFact = Readonly<{
    consumption: ConsumptionId;
    slot: 'association';
    record: SessionCallRecord;
}> | Readonly<{
    consumption: ConsumptionId;
    slot: 'result';
    version: string;
    result: ProducedResult;
}> | Readonly<{
    consumption: ConsumptionId;
    slot: 'custody' | 'completion';
    version: string;
    evidence: DurableEvidence;
}> | Readonly<{
    consumption: ConsumptionId;
    slot: 'release';
    version: string;
}>;
export type SessionCallKeys = Readonly<{
    consumptions: readonly ConsumptionId[];
    producers: readonly ProducerRef[];
}>;
export type SettledCallLookup = (keys: SessionCallKeys) => readonly SessionCall[];
export declare function callKeysIn(value: unknown): SessionCallKeys;
export declare function callOf(snapshot: WorkSnapshot, consumption: ConsumptionId): SessionCall | null;
export declare function unansweredCalls(snapshot: WorkSnapshot, execution: string): ConsumptionId[];
export declare const inBackground: (snapshot: WorkSnapshot, consumption: ConsumptionId) => boolean;
export declare function callOpen(snapshot: WorkSnapshot, call: SessionCall): boolean;
export declare function recordsOf(snapshot: WorkSnapshot, producer: ProducerRef): readonly SessionCallRecord[];
export declare function producerOut(snapshot: WorkSnapshot, producer: ProducerRef): boolean;
export declare function lendCalls(snapshot: WorkSnapshot, lent: readonly SessionCall[]): WorkSnapshot;
export type CallSettlement = Readonly<{
    settled: readonly SessionCall[];
    late: readonly SessionLateCallFact[];
}>;
export declare function settleCalls(draft: Draft, lent: readonly SessionCall[]): CallSettlement;
export declare function callWithLate(call: SessionCall, late: readonly SessionLateCallFact[]): SessionCall;
export declare function callNamed(call: SessionCall, keys: SessionCallKeys): boolean;
export declare function callKeysOutside(snapshot: WorkSnapshot, keys: SessionCallKeys): SessionCallKeys;
export type SessionCallBinding = Readonly<{
    consumption: ConsumptionId;
    binding: CallBinding;
}>;
export declare function bindingOf(call: SessionCall): SessionCallBinding | null;
export declare function boundCall(snapshot: WorkSnapshot, producer: ProducerRef): SessionCallBinding | null;
export {};
```

## 声明文件 `call-state.d.ts`

```ts
import type { ConsumptionId, DurableEvidence, RunId } from './identity.ts';
import type { CallBinding, WorkSnapshot, Waiting, ProducedResult } from './values.ts';
import type { SessionCallRegistration, SessionCallWait } from './call-values.ts';
type Draft = {
    -readonly [K in keyof WorkSnapshot]: WorkSnapshot[K];
};
export declare class CallConflict extends Error {
}
export declare function validateBinding(snapshot: WorkSnapshot, binding: CallBinding, run?: RunId): void;
export declare function associated(binding: CallBinding, purpose: string): SessionCallRegistration;
export declare function validateRegistration(snapshot: WorkSnapshot, registration: SessionCallRegistration, run?: RunId): void;
export declare function legacyRegistration(snapshot: WorkSnapshot, consumption: ConsumptionId, binding: CallBinding): SessionCallRegistration;
export declare function registerCall(draft: Draft, consumption: ConsumptionId, registration: SessionCallRegistration, source: DurableEvidence, association: DurableEvidence | null): void;
export declare function voidCall(draft: Draft, consumption: ConsumptionId, basis: DurableEvidence): null;
export declare function unassociateCall(draft: Draft, consumption: ConsumptionId): null;
export declare function registeredWaiting(draft: Draft, run: RunId, calls: readonly SessionCallWait[], other: readonly Waiting[]): void;
export declare function validateResult(binding: CallBinding, result: ProducedResult): void;
export declare const waitKey: (wait: SessionCallWait) => string;
export {};
```

## 声明文件 `call-values.d.ts`

```ts
import type { AttemptId, ConsumerRef, ConsumptionId, DurableEvidence } from './identity.ts';
import type { CallBinding, ProducerRef } from './values.ts';
export type SessionCallRegistration = Readonly<{
    kind: 'associated';
    binding: CallBinding & Readonly<{
        producer: Extract<ProducerRef, {
            kind: 'model';
        }>;
    }>;
    purpose: 'main' | 'compaction' | 'extension' | 'live' | 'named';
}> | Readonly<{
    kind: 'associated';
    binding: CallBinding & Readonly<{
        producer: Extract<ProducerRef, {
            kind: 'tool';
        }>;
    }>;
    purpose: 'action';
}> | Readonly<{
    kind: 'tool-intent';
    action: string;
    consumer: ConsumerRef;
    request: DurableEvidence;
    initiatingAttempt: AttemptId | null;
    purpose: 'action';
}>;
export type SessionCallRecord = Readonly<{
    consumption: ConsumptionId;
    registration: SessionCallRegistration;
    registered: DurableEvidence;
    association: DurableEvidence | null;
    voided?: DurableEvidence;
}>;
export type SessionCallWait = Readonly<{
    consumption: ConsumptionId;
    position: string;
}>;
```

## 声明文件 `changeover.d.ts`

```ts
import { type SystemReminderMessage } from '@omne-harness/message';
import type { DurableEvidence, RunId } from './identity.ts';
import { type IntakeTerms } from './input-sources.ts';
import type { EncodedEntry } from './judgments.ts';
import type { HandoffBaton, RoutedInput, RunTerminal, WorkSnapshot } from './values.ts';
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export declare const isGoesOnInput: (input: string) => boolean;
export declare const batonMessage: (run: RunId, baton: HandoffBaton) => SystemReminderMessage | null;
export type Changeover = Readonly<{
    entries: readonly EncodedEntry[];
    admitted: Ordinary | null;
}>;
export declare const NO_SOURCE = "no-source";
export declare const NO_CHANGEOVER: Changeover;
export type Closing = Readonly<{
    paused: boolean;
    terms: IntakeTerms['derived'];
}>;
export declare function changeover(snapshot: WorkSnapshot, terminal: RunTerminal, source: DurableEvidence, closing: Closing): Changeover | typeof NO_SOURCE;
export {};
```

## 声明文件 `command-digest.d.ts`

```ts
import type { SessionCommand } from './ports.ts';
export declare function commandDigest(command: SessionCommand): string;
```

## 声明文件 `committed-bindings.d.ts`

```ts
import type { ConsumptionId } from './identity.ts';
import type { WorkSnapshot } from './values.ts';
export type CommittedBinding = Readonly<{
    kind: 'call-registration' | 'call-association';
    consumption: ConsumptionId;
}>;
export declare function boundConsumptions(snapshot: Pick<WorkSnapshot, 'callRegistrations'>, consumptions: Iterable<ConsumptionId>): ConsumptionId[];
export declare function committedBindings(bound: Iterable<ConsumptionId>): CommittedBinding[];
export declare function withoutCommitted<T>(items: readonly T[], committed: readonly CommittedBinding[], kindOf: (item: T) => string): T[];
```

## 声明文件 `compaction-commit.d.ts`

```ts
import { type CommittedBatch, type DecideReads, type Decision } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
import type { RunExecution, WorkSnapshot } from './values.ts';
export type CompactionCommitState = Pick<WorkSnapshot, 'tenant' | 'session' | 'lifecycle' | 'run' | 'revision' | 'source' | 'interpreter'>;
export declare const COMPACTION_COMMIT_CLEARS: readonly [
    "compactionRequest"
];
export declare function decideCompactionCommit(state: CompactionCommitState, command: Extract<SessionCommand, {
    kind: 'commitDerived';
}>, reads: Pick<DecideReads, 'compaction' | 'compactionEpoch'>, protectedEntries: readonly string[]): Decision;
export declare function projectCompactionCommit(state: CompactionCommitState, execution: RunExecution, batch: CommittedBatch): Readonly<{
    state: CompactionCommitState;
    execution: RunExecution;
}> | string;
```

## 声明文件 `compaction-input.d.ts`

```ts
import type { InputId, SessionId, SessionOperationId } from './identity.ts';
import type { WorkSnapshot } from './values.ts';
export declare const compactionRequestOf: (session: SessionId, request: SessionOperationId) => {
    kind: string;
    session: SessionId;
    request: SessionOperationId;
};
export declare const compactionInputId: (session: SessionId, request: SessionOperationId) => InputId;
export declare const holdsTheRequest: (snapshot: Pick<WorkSnapshot, 'session' | 'compactionRequest' | 'pending' | 'taken'>) => boolean;
export declare const endsWithTheRequestHeld: (snapshot: Pick<WorkSnapshot, 'run' | 'session' | 'compactionRequest' | 'handed'>) => boolean;
```

## 声明文件 `compaction-request.d.ts`

```ts
import type { SessionId, SessionOperationId } from './identity.ts';
import { type InputSourceName, type IntakeTerms } from './input-sources.ts';
import type { RoutedInput } from './values.ts';
import { type Decision } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
export type CompactionRequestQuestion = Readonly<{
    eligible: boolean;
    replayed: boolean;
    standing: 'open' | 'archived' | 'frozen';
    pending: boolean;
    run: 'none' | 'running' | 'ending';
}>;
export type CompactionRequestAnswer = Readonly<{
    kind: 'accepted';
    starts: 'compact-only-run' | 'before-next-request' | 'after-this-run';
}> | Readonly<{
    kind: 'already';
}> | Readonly<{
    kind: 'recalled';
}> | Readonly<{
    kind: 'refused';
    as: 'absent' | 'reload-in-this-standing';
}>;
export declare function judgeCompactionRequest(question: CompactionRequestQuestion): CompactionRequestAnswer;
export declare function compactionAfterTerminal(held: Readonly<{
    pending: boolean;
    standing: CompactionRequestQuestion['standing'];
}>): 'compact-only-run' | 'nothing';
export declare function decideCompactionEnd(snapshot: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'endCompaction';
}>): Decision;
type Work = Pick<WorkSnapshot, 'relation' | 'handedOff' | 'creation' | 'lifecycle' | 'frozen'>;
export declare const goesOnInTheNext: (snapshot: Work) => boolean;
export declare const mayHandOff: (snapshot: Work & Pick<WorkSnapshot, 'run' | 'session' | 'compactionRequest'>) => boolean;
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export declare function compactionRequestInput(session: SessionId, request: SessionOperationId, source: InputSourceName): Ordinary;
export declare function decideCompactionStart(snapshot: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'startCompaction';
}>, terms: IntakeTerms | undefined): Decision;
export {};
```

## 声明文件 `context-scopes.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import { type Outcome } from '@omne-harness/operation-result';
import type { HistoryEntry } from './faces.ts';
import type { DurableEvidence, SessionId } from './identity.ts';
export declare const CONTEXT_SCOPE_KINDS: readonly [
    'session.archived',
    'session.unarchived'
];
export type SessionContextScope = Readonly<{
    generation: string;
    scope: string;
    ended: DurableEvidence | null;
}>;
export declare function contextScopeOf(input: Readonly<{
    tenant: TenantId;
    session: SessionId;
    generation: string;
}>): string;
type Holder = Readonly<{
    tenant: TenantId;
    session: SessionId;
}>;
export declare function contextScopesOf(session: Holder, entries: readonly Pick<HistoryEntry, 'kind' | 'payload'>[]): Outcome<readonly SessionContextScope[], string>;
export {};
```

## 声明文件 `control-normalization.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import type { Message } from '@omne-harness/message';
import type { SessionFailure } from './faces.ts';
import type { SessionAttemptRecord } from './history-values.ts';
import type { DurableEvidence, InputId, RunId, SessionOperationId } from './identity.ts';
import type { SessionLogConsequence } from './projection.ts';
import type { CallBinding, WorkSnapshot } from './values.ts';
export type SessionControlStage = 'intent-established' | 'qualification-revoked' | 'producer-confirmed' | 'physically-stopped' | 'duty-released';
export type SessionControlRecordEvidence = Readonly<{
    operation: string;
    command: 'cancel' | 'interrupt-model' | 'interrupt-tool' | 'background-tool' | 'release-tool' | 'withdraw-tool';
    references: readonly string[];
    invocation: string | null;
    reached: readonly SessionControlStage[];
    accepted: string;
}>;
export type SessionControlSettlement = Readonly<{
    kind: 'background' | 'result' | 'model';
    binding: CallBinding;
    revision: string;
}>;
export type SessionControlEvidence = Readonly<{
    through: string;
    records: readonly SessionControlRecordEvidence[];
    settled: readonly SessionControlSettlement[];
    urgent: readonly Readonly<{
        input: InputId;
        message: Message;
        origin: DurableEvidence | null;
    }>[];
}>;
export type SessionControlOrigin = Readonly<{
    operation: SessionOperationId;
    execution: string | null;
}>;
export type SessionControlDecisionInput = Readonly<{
    snapshot: WorkSnapshot;
    execution: string;
    run: RunId;
    attempts: readonly SessionAttemptRecord[];
    origins: readonly SessionControlOrigin[];
    evidence: SessionControlEvidence;
}>;
export declare function decideControlConsequences(input: SessionControlDecisionInput): Outcome<readonly SessionLogConsequence[], SessionFailure>;
```

## 声明文件 `control-release.d.ts`

```ts
import type { SessionCallRegistration } from './call-values.ts';
import type { SessionAttemptRecord, SessionHistoryIndex } from './history-values.ts';
import type { AttemptId, RunId } from './identity.ts';
import type { ControlProgress, WorkSnapshot } from './values.ts';
export type ExecutionStanding = 'read-out' | 'open' | 'unknown';
export declare function executionStanding(index: SessionHistoryIndex | undefined, execution: string): ExecutionStanding;
export declare const attemptOf: (registration: SessionCallRegistration) => AttemptId | null;
export declare function releasedControls(snapshot: WorkSnapshot, run: RunId, attempts: readonly SessionAttemptRecord[]): readonly ControlProgress[];
```

## 声明文件 `control-state.d.ts`

```ts
import type { ControlProgress, WorkSnapshot } from './values.ts';
type Draft = {
    -readonly [K in keyof WorkSnapshot]: WorkSnapshot[K];
};
export declare function validateControlIdentity(snapshot: WorkSnapshot, progress: ControlProgress): void;
export declare function validateControlProgress(snapshot: WorkSnapshot, progress: ControlProgress): void;
export declare function requestControl(draft: Draft, progress: ControlProgress): void;
export {};
```

## 声明文件 `control-values.d.ts`

```ts
import type { DurableEvidence, RunId, SessionRevision } from './identity.ts';
import type { ControlProgress, ProducerRef, RunTerminal } from './values.ts';
import type { SessionOperationId } from './identity.ts';
declare const EFFORTS: readonly [
    'low',
    'medium',
    'high',
    'xhigh',
    'max'
];
export declare function validSelectionEffort(effort: unknown): boolean;
export type SavedModelSelection = Readonly<{
    name: string;
    reasoningEffort?: (typeof EFFORTS)[number];
    basis: DurableEvidence;
}>;
export type SavedLoopSelection = Readonly<{
    name: string;
    basis: DurableEvidence;
}> | Readonly<{
    digest: string;
    basis: DurableEvidence;
}>;
export type SessionModelSelection = Readonly<{
    selection: SavedModelSelection;
    revision: SessionRevision;
    source: DurableEvidence;
}>;
export type SessionCallTerminal = Readonly<{
    producer: ProducerRef;
    version: string;
    outcome: 'completed' | 'failed' | 'interrupted' | 'unavailable' | 'no-response';
    source: DurableEvidence;
    recorded: DurableEvidence;
}>;
export type SessionControlAnswer<T> = Readonly<{
    kind: 'requested';
    progress: ControlProgress;
}> | Readonly<{
    kind: 'ended';
    terminal: T;
}> | Readonly<{
    kind: 'not-found';
}>;
export type SessionControlReceipt<T> = Readonly<{
    operation: SessionOperationId;
    source: DurableEvidence;
    answer: SessionControlAnswer<T>;
}>;
export type SessionStopReceipt = Omit<SessionControlReceipt<SessionCallTerminal>, 'answer'> & Readonly<{
    answer: SessionControlAnswer<SessionCallTerminal> | Readonly<{
        kind: 'handed-to-tool';
    }>;
}>;
export type ControlOperationResolution = Readonly<{
    kind: 'committed';
    receipt: SessionControlReceipt<RunTerminal | SessionCallTerminal>;
}> | Readonly<{
    kind: 'not-committed';
    exclusion: DurableEvidence;
}> | Readonly<{
    kind: 'attempt-rejected';
    original: 'unknown';
    reason: string;
}> | Readonly<{
    kind: 'unknown';
}>;
export type SessionCallLookup = Readonly<{
    kind: 'bound';
    producer: ProducerRef;
    bound: DurableEvidence;
    terminal: SessionCallTerminal | null;
}> | Readonly<{
    kind: 'absent';
    producer: ProducerRef;
    covered: SessionRevision;
}>;
export type SessionRunLookup = Readonly<{
    kind: 'bound';
    run: RunId;
    bound: DurableEvidence;
    terminal: RunTerminal | null;
}> | Readonly<{
    kind: 'absent';
    run: RunId;
    covered: SessionRevision;
}>;
export {};
```

## 声明文件 `decide-accept.d.ts`

```ts
import type { SessionIntakeLimits } from './intake.ts';
import { type DecideReads, type Decision } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
type AcceptCommand = Extract<SessionCommand, {
    kind: 'accept';
}>;
export declare function decideAccept(snapshot: WorkSnapshot, command: AcceptCommand, limits: SessionIntakeLimits, reads: DecideReads): Decision;
export {};
```

## 声明文件 `decide-control.d.ts`

```ts
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
import type { Decision } from './judgments.ts';
import type { DecideReads } from './judgments.ts';
export declare function decideNamedControl(snapshot: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'cancelRun' | 'stopCall' | 'retryRun';
}>, reads: DecideReads): Decision;
export declare function closeControlFailure(decision: Decision, command: SessionCommand): Decision;
export declare function decideCancelRun(snapshot: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'cancelRun';
}>, reads: DecideReads): Decision;
export declare function decideStopCall(snapshot: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'stopCall';
}>, reads: DecideReads): Decision;
```

## 声明文件 `decide-delivery.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { DeliveredInputs } from './faces.ts';
import type { InputId } from './identity.ts';
import { type DecideReads, type Decision } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
import type { Participation, WorkSnapshot } from './values.ts';
export declare function deliveryReads(command: SessionCommand, admitted: (input: InputId) => Message | undefined): Pick<DecideReads, 'delivered'>;
export declare function decideDelivery(snapshot: WorkSnapshot, participation: Participation, value: DeliveredInputs, admitted: DecideReads['delivered']): Decision;
```

## 声明文件 `decide-initialization.d.ts`

```ts
import type { SessionCommand, GuardCommand } from './ports.ts';
import type { Decision, DecideReads } from './judgments.ts';
import type { WorkSnapshot, SessionTree } from './values.ts';
import type { IntakeAccessVerdict } from './input-sources.ts';
export declare function decideInitializationCreate(command: Extract<SessionCommand, {
    kind: 'create';
}>, guards: readonly GuardCommand[], tree: SessionTree | null, verdict: IntakeAccessVerdict): Decision;
export declare function decideInitializationComplete(snapshot: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'completeInitialization';
}>, guards: readonly GuardCommand[], reads: DecideReads): Decision;
export declare function validateInitializationRecall(previous: WorkSnapshot | null, command: Extract<SessionCommand, {
    kind: 'create' | 'completeInitialization';
}>, guards: readonly GuardCommand[]): Decision | null;
```

## 声明文件 `decide-intake.d.ts`

```ts
import type { GuardCommand } from './ports.ts';
import { type AdmittedSource, type IntakeAccessVerdict, type SourceTerms } from './input-sources.ts';
import { type SessionIntakeLimits } from './intake.ts';
import type { DecideReads, Decision } from './judgments.ts';
import type { RoutedInput, WorkSnapshot } from './values.ts';
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
type JudgedTerms = Exclude<SourceTerms, {
    kind: 'unavailable';
}>;
export declare function sourceTermsOf(reads: DecideReads): JudgedTerms | Extract<Decision, {
    kind: 'rejected';
}>;
export declare const MAX_INPUT_SAID_BYTES = 1048576;
type Admitted = Readonly<{
    source: AdmittedSource;
}>;
type Intake = Readonly<{
    reads: DecideReads;
    limits: SessionIntakeLimits;
}>;
export declare function admitInput(input: Ordinary, previous: Pick<WorkSnapshot, 'pending' | 'handed' | 'uncountedInputs' | 'ridingInputs'> | null, intake: Intake, field: string): Admitted | Decision;
export declare const INTAKE_ACCESS_VERDICT_ABSENT = "the access verdict of this intake was not prepared";
export declare function intakeAccessVerdictOf(reads: DecideReads): IntakeAccessVerdict | Decision;
export declare function readsWithTerms(reads: DecideReads, guards: readonly GuardCommand[]): DecideReads;
export {};
```

## 声明文件 `decide-management.d.ts`

```ts
import type { SessionCommand } from './ports.ts';
import type { ContextScopeBinding, ControlIntent, WorkSnapshot } from './values.ts';
import type { Decision, DecideReads } from './judgments.ts';
import type { SessionOperationId } from './identity.ts';
export declare function scopeBinding(snapshot: Pick<WorkSnapshot, 'tenant' | 'session' | 'contextScopes'>, operation: SessionOperationId): ContextScopeBinding;
export declare function decideControl(snapshot: WorkSnapshot, asked: ControlIntent, operation: SessionOperationId, reads: DecideReads): Decision;
export declare function decideManagement(snapshot: WorkSnapshot, command: SessionCommand, reads: DecideReads): Decision;
```

## 声明文件 `decide-receive.d.ts`

```ts
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
import type { Decision } from './judgments.ts';
import type { HistoryEntry } from './faces.ts';
import type { SessionHistoryReads } from './history-values.ts';
export declare function decideProducerFact(snapshot: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'receive';
}>, entryOrigin?: HistoryEntry['origin'], history?: SessionHistoryReads): Decision;
```

## 声明文件 `decide-results.d.ts`

```ts
import type { ConsumptionId } from './identity.ts';
import type { WorkSnapshot, ProducedResult } from './values.ts';
import type { SessionCommand } from './ports.ts';
import { type Decision } from './judgments.ts';
import type { SessionHistoryReads, SessionUninterpretedCall } from './history-values.ts';
export declare const consumptionIdOf: (binding: unknown) => ConsumptionId;
export declare function uninterpretedBinding(history: SessionHistoryReads | undefined, matches: (call: SessionUninterpretedCall) => boolean): boolean;
export declare const NOT_INTERPRETED: Decision;
export declare function resultRefusal(snapshot: WorkSnapshot, consumption: ConsumptionId, result: ProducedResult, operation: SessionCommand['input']['operation'], history?: SessionHistoryReads): Decision | null;
export declare function decideResults(snapshot: WorkSnapshot, command: SessionCommand, history?: SessionHistoryReads): Decision;
```

## 声明文件 `decide-retry.d.ts`

```ts
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
import type { Decision, DecideReads } from './judgments.ts';
export declare function decideRetryRun(snapshot: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'retryRun';
}>, reads: DecideReads): Decision;
```

## 声明文件 `decide-todos.d.ts`

```ts
import type { DurableEvidence } from './identity.ts';
import type { WorkSnapshot } from './values.ts';
import type { Decision } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
export declare function decideTodos(snapshot: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'addTodo' | 'removeTodo' | 'markTodoComplete';
}>, source: DurableEvidence): Decision;
```

## 声明文件 `decide-withdrawal.d.ts`

```ts
import type { SessionOperationId } from './identity.ts';
import type { CommitReceipt, InputWithdrawal } from './faces.ts';
import type { Decision, DecideReads, IngressFacts } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
export type IngressLookup = Readonly<{
    message: SessionOperationId;
    command: SessionOperationId | null;
    withdrawal: SessionOperationId;
}>;
type Withdrawal = Extract<SessionCommand, {
    kind: 'withdrawInput';
}>;
export declare function ingressLookup(command: SessionCommand): IngressLookup | undefined;
export type HeldOperation = Readonly<{
    admission: CommitReceipt | null;
}> | undefined;
export declare function ingressFacts(lookup: IngressLookup, held: (operation: SessionOperationId) => HeldOperation): IngressFacts;
export declare function ingressGate(command: SessionCommand, reads: DecideReads): Decision | null;
export declare function withdrawalAnswer(found: Pick<IngressFacts, 'admitted'>, receipt: CommitReceipt): InputWithdrawal;
export declare function decideWithdrawal(command: Withdrawal, reads: DecideReads): Decision;
export {};
```

## 声明文件 `decide.d.ts`

```ts
import type { AttemptId, InputId, RunId, SessionId } from './identity.ts';
import type { WorkSnapshot } from './values.ts';
import type { GuardCommand, SessionCommand } from './ports.ts';
import { type DecideReads, type Decision, type OperationRecord } from './judgments.ts';
export declare const PATH_MUTATIONS: readonly [
    "create",
    "completeInitialization",
    "accept",
    "startRun",
    "recordMessage",
    "receive",
    "finishRun"
];
export declare function runIdOf(session: SessionId, first: InputId, predecessor: RunId | null): RunId;
export declare function attemptIdOf(run: RunId, ordinal: string): AttemptId;
export declare function executionIdOf(run: RunId): string;
export declare function decide(previous: WorkSnapshot | null, command: SessionCommand, guards: readonly GuardCommand[], record: OperationRecord | null, reads: DecideReads): Decision;
```

## 声明文件 `decision-support.d.ts`

```ts
import { type TenantId } from '@omne-harness/legal-identity';
import type { Adoption, DurableEvidence, RunId, SessionOperationId } from './identity.ts';
import type { AdoptionNote, BoundedClose, WorkSnapshot, ResidentAdoption, RunEnd, RunTerminal } from './values.ts';
import type { HistoryEntry, SessionFailure, StartAdoption } from './faces.ts';
import type { Decision, EncodedEntry } from './judgments.ts';
import { NO_SOURCE, type Changeover } from './changeover.ts';
import { type IntakeTerms } from './input-sources.ts';
type Origin = HistoryEntry['origin'];
export declare function sessionOrigin(source: DurableEvidence, via?: Origin['via']): Origin;
export declare const rejected: (failure: SessionFailure) => Decision;
export declare const invalid: (field: string, reason: string) => Decision;
export declare const entries: (values: readonly EncodedEntry[]) => Decision;
export declare const sourceOf: (operation: SessionOperationId, what: string) => DurableEvidence;
export declare function withChangeover(values: readonly EncodedEntry[], next: Changeover | typeof NO_SOURCE): Decision;
export declare const controlSource: (operation: SessionOperationId) => DurableEvidence;
export declare function cancellationDriveOf(terminal: RunTerminal, execution: string): string | null;
export declare function runCancelledBy(snapshot: WorkSnapshot, operation: SessionOperationId): RunId | null;
export declare function tenantTextOf(tenant: TenantId): string;
export declare const originOf: (source: DurableEvidence) => HistoryEntry['origin'];
export declare function residentEntries(snapshot: Pick<WorkSnapshot, 'residents' | 'segments'> | null, material: ResidentAdoption | undefined, source: DurableEvidence): Decision;
export declare function adoptionEntries(snapshot: WorkSnapshot, given: StartAdoption | undefined, candidate: Adoption, current: Adoption, source: DurableEvidence): Decision;
export declare function adoptionNoted(note: AdoptionNote | undefined, source: DurableEvidence): Decision;
type Interpreted = Readonly<{
    sequence: string | null;
    cause: DurableEvidence | null;
    disposition: DurableEvidence | null;
    end: RunEnd | null;
    bounded?: BoundedClose;
}>;
export declare function endRun(snapshot: WorkSnapshot, asked: RunTerminal, source: DurableEvidence, { sequence, cause, disposition, end, bounded }: Interpreted, terms: IntakeTerms['derived']): Readonly<{
    entries: readonly EncodedEntry[];
    next: Changeover | typeof NO_SOURCE;
}>;
export {};
```

## 声明文件 `declared-entries.d.ts`

```ts
import type { SessionOperationId } from './identity.ts';
import type { EncodedEntry } from './judgments.ts';
import type { DeclarationChange, WorkSnapshot } from './values.ts';
export declare function declaredEntries(snapshot: WorkSnapshot, operation: SessionOperationId, declaration: Exclude<DeclarationChange, {
    kind: 'workspace';
}>): EncodedEntry[];
```

## 声明文件 `delivery.d.ts`

```ts
import type { Outcome } from '@omne-harness/operation-result';
import type { SessionFailure } from './faces.ts';
export type SendRefusal = 'archived' | 'frozen' | 'denied' | 'invalid';
export type Delivery = Readonly<{
    kind: 'arrived';
}> | Readonly<{
    kind: 'later';
    diagnostic: string;
    full?: true;
}> | Readonly<{
    kind: 'unknown';
}> | Readonly<{
    kind: 'refused';
    reason: SendRefusal;
    detail: string;
}>;
export declare function deliveryOf(answer: Outcome<unknown, SessionFailure>): Delivery;
```

## 声明文件 `directory-relation.d.ts`

```ts
import type { SessionId } from './identity.ts';
export declare const RELATIONS_TO_REFERENCE: readonly [
    'self',
    'parent',
    'child',
    'sibling',
    'upper',
    'lower',
    'rest',
    'handed-off',
    'handed-from',
    'unrelated'
];
export type RelationToReference = (typeof RELATIONS_TO_REFERENCE)[number];
export type DirectoryStanding = Readonly<{
    session: SessionId;
    parent: SessionId | null;
    origin: SessionId | null;
    root: SessionId;
    depth: number;
}>;
export declare function relationToReference(row: DirectoryStanding, reference: DirectoryStanding): RelationToReference;
```

## 声明文件 `entries-interpretation.d.ts`

```ts
import type { Decision, OperationRecord } from './judgments.ts';
import type { SessionEntriesObservation, SessionEntriesProgress, SessionEntriesStart } from './interpretation-values.ts';
import type { WorkSnapshot } from './values.ts';
import type { IntakeTerms } from './input-sources.ts';
export declare const SAME_LOG_ENTRIES_VIA = "same-log-entries";
type EntriesDecision = Exclude<Decision, {
    kind: 'control-answer';
}>;
export declare function digestSessionEntries(observation: SessionEntriesObservation): string;
export declare function projectSessionEntries(snapshot: WorkSnapshot, input: Readonly<{
    observation: SessionEntriesObservation;
    start: SessionEntriesStart;
    saved: readonly SessionEntriesProgress[];
    record: OperationRecord | null;
    derived?: IntakeTerms['derived'];
}>): EntriesDecision;
export {};
```

## 声明文件 `entries.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
import { type TenantId, type WorkspaceId } from '@omne-harness/legal-identity';
import type { Message } from '@omne-harness/message';
import type { Adoption, AgentInstanceRef, AttemptId, ConsumptionId, DurableEvidence, InitialBatch, InputId, RunId, SessionId, SessionOperationId, TodoItemId } from './identity.ts';
import type { BoundedClose, ModelProvenance, InitializationResult, Participation, RecoveryTask, RunCallRecord, RunEnd, RunStanding, RunTerminal, AttachedWorkspace, FreedMark, WorkspaceChanger, SessionCreation, ResidentAdoption, ResidentSegment, ResidentTool, DeclarationChange, SessionTree, AutoArchivePolicy, IdleObservation, ControlProgress, ContextScopeBinding, CallBinding, ProducedResult, ProducerRef, InputBatch, Waiting, ExecutionRef, BackgroundDisposition, AdoptionNote, CompactionEnded, HandoffBaton } from './values.ts';
import type { EntryClass, HistoryEntry } from './faces.ts';
import type { AdmittedSource, IntakeAccessVerdict } from './input-sources.ts';
import type { EncodedEntry } from './judgments.ts';
import type { InitialAdoption, InitializationAdoption, InitializationGuardResult, InitializationFactReference, InitializationPlanItem, InitializationRequirement, InitializationRegistration } from './values.ts';
import type { SessionCallRegistration, SessionCallWait } from './call-values.ts';
import type { SessionEntriesChannel } from './interpretation-values.ts';
import type { BackgroundCallLabel, BackgroundCallSource } from './background-calls.ts';
import type { AuthorizationExpression } from './authorizations.ts';
import type { LiveFrameFact } from './live-fold.ts';
import type { SessionLoopSelection } from './loop-selection.ts';
import type { HeardChange } from './others-changes.ts';
export declare const SESSION_INTERPRETER: Adoption;
export declare function readsSessionInterpreter(schema: Adoption): boolean;
export type InitializationItem = Omit<Extract<RecoveryTask, {
    kind: 'initialization';
}>, 'kind' | 'originalOperation' | 'state' | 'diagnostic'>;
export type SessionEntry = Readonly<{
    kind: 'session.model-projected';
    epoch: string;
    restoreOriginals?: true;
    blocks: readonly string[];
    source: DurableEvidence;
}> | Readonly<{
    kind: 'session.permission-assigned';
    declaration: Extract<DeclarationChange, {
        kind: 'permission-assignment';
    }>;
    previousRevision: string;
    revision: string;
    authority: DurableEvidence;
}> | Readonly<{
    kind: 'session.authorization-expressed';
    expression: AuthorizationExpression;
    authority: DurableEvidence;
}> | Readonly<{
    kind: 'session.todo-added';
    item: TodoItemId;
    text: string;
}> | Readonly<{
    kind: 'session.todo-completed' | 'session.todo-removed';
    item: TodoItemId;
}> | Readonly<{
    kind: 'session.created';
    tenant: TenantId;
    session: SessionId;
    operation: SessionOperationId;
    creation: SessionCreation;
    tree?: SessionTree;
    items: readonly InitializationItem[];
    initializationProtocol: 1;
    initialAdoption: InitialAdoption;
    requirements: readonly InitializationRequirement[];
    plan: readonly InitializationPlanItem[];
    input: JsonValue;
    verdict?: IntakeAccessVerdict;
}> | Readonly<{
    kind: 'session.initialization-item';
    result: InitializationResult;
    createOperation: SessionOperationId;
    operation: SessionOperationId;
    plan: InitializationPlanItem;
    outcome: InitializationGuardResult;
    facts: readonly InitializationFactReference[];
}> | Readonly<{
    kind: 'session.adoption';
    adopted: Adoption;
    residentKeys?: ResidentAdoption['keys'];
    initialization?: Readonly<{
        createOperation: SessionOperationId;
        item: Readonly<{
            owner: string;
            item: string;
        }> | null;
        adoption: InitializationAdoption;
    }>;
}> | Readonly<{
    kind: `message.${Message['role']}`;
    provenance?: readonly ModelProvenance[];
    message: Message;
    source: DurableEvidence;
    sender?: SessionId;
    mentions?: readonly import('./mentions.ts').HeldMention[];
    admission: DurableEvidence | null;
    consumption: ConsumptionId | null;
    participation: Participation | null;
}> | Readonly<{
    kind: 'message.delivered';
    input: InputId;
    message: Message;
    source: DurableEvidence;
    admission: DurableEvidence;
    consumption: null;
    participation: Participation;
}> | Readonly<{
    kind: 'intake.routed';
    input: InputId;
    destination: 'current-run' | 'next-run';
    run: RunId | null;
    origin: DurableEvidence;
    source: AdmittedSource;
    verdict?: IntakeAccessVerdict;
    said?: unknown;
    brief?: string;
    frame?: LiveFrameFact;
    othersChanged?: readonly HeardChange[];
    after?: true;
}> | Readonly<{
    kind: 'intake.handed-over';
    input: InputId;
    execution: string;
    result: Readonly<{
        kind: 'accepted';
        receipt: DurableEvidence;
    }> | Readonly<{
        kind: 'rejected';
        reason: string;
        rejection: DurableEvidence;
    }>;
}> | Readonly<{
    kind: 'run.started';
    run: RunId;
    execution: string;
    entry: EntryClass;
    initial: InitialBatch;
    predecessor: RunId | null;
    adoption: Adoption;
}> | Readonly<{
    kind: 'run.attempt-started';
    run: RunId;
    attempt: AttemptId;
    ordinal: string;
    instance: AgentInstanceRef;
    reason: 'start' | 'claim' | 'reload';
}> | Readonly<{
    kind: 'run.attempt-released';
    run: RunId;
    attempt: AttemptId;
    reason: 'ended' | 'bounded' | 'cancelled' | 'released' | 'superseded';
}> | Readonly<{
    kind: 'run.terminal';
    terminal: RunTerminal;
    sequence: string | null;
    cause: DurableEvidence | null;
    disposition: DurableEvidence | null;
    bounded: BoundedClose | null;
    end: RunEnd | null;
}> | Readonly<{
    kind: 'run.call-recorded';
    run: RunId;
    record: RunCallRecord;
}> | Readonly<{
    kind: 'session.tool-resident-admitted';
    resident: ResidentTool;
}> | Readonly<{
    kind: 'session.prompt-segment-admitted';
    segment: ResidentSegment;
}> | Readonly<{
    kind: 'session.mode-changed' | 'session.model-selected' | 'session.loop-selected' | 'session.declaration-adopted' | 'session.context-registration-changed' | 'session.recovery-input-adopted';
    declaration: DeclarationChange;
    scope: string | null;
    initialization?: Readonly<{
        createOperation: SessionOperationId;
        plan: InitializationPlanItem;
        prepared: DurableEvidence;
        decision: InitializationRegistration;
    }>;
}> | Readonly<{
    kind: 'session.workspace-changed';
    workspace: WorkspaceId | null;
    workspaceAttachment: SessionCreation['workspaceAttachment'];
    drb?: SessionCreation['drb'];
    emptied?: true;
    attached: readonly AttachedWorkspace[];
    attachedBefore?: readonly AttachedWorkspace[];
    frees?: readonly FreedMark[];
    by: WorkspaceChanger;
    duringRun: boolean;
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'session.declaration-adopted';
    policy: AutoArchivePolicy;
}> | Readonly<{
    kind: 'session.resident';
    resident: boolean;
}> | Readonly<{
    kind: 'session.command-recorded';
    name: string;
    args: string;
}> | Readonly<{
    kind: 'intake.withdrawn';
    original: SessionOperationId;
}> | Readonly<{
    kind: 'intake.taken-back';
    input: InputId;
}> | Readonly<{
    kind: 'intake.acceptance-confirmed';
    original: SessionOperationId;
    admitted: SessionOperationId;
}> | Readonly<{
    kind: 'session.adoption-noted';
    note: AdoptionNote;
}> | Readonly<{
    kind: 'session.compaction-requested';
    request: SessionOperationId;
}> | Readonly<{
    kind: 'session.compaction-ended';
    ended: CompactionEnded;
}> | Readonly<{
    kind: 'session.handed-off';
    baton: HandoffBaton;
    calledFor: CompactionEnded['calledFor'];
    reason: string;
}> | Readonly<{
    kind: 'session.handoff-limit-reached';
    handoffs: number;
}> | Readonly<{
    kind: 'session.opened';
    ordinal: number;
    after: RunId;
    goesOn: Readonly<{
        input: InputId;
        loop: SessionLoopSelection;
    }> | null;
    waits?: true;
}> | Readonly<{
    kind: 'intake.dropped';
    input: InputId;
}> | Readonly<{
    kind: 'session.child-recorded';
    child: SessionId;
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'session.idle-evidence';
    observation: IdleObservation | null;
}> | Readonly<{
    kind: 'session.frozen';
    capability: string;
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'intake.released';
    inputs: readonly InputId[];
}> | Readonly<{
    kind: 'intake.routed';
    task: Extract<RecoveryTask, {
        kind: 'routed-input';
    }>;
    verdict?: IntakeAccessVerdict;
}> | Readonly<{
    kind: 'hitl.decision';
    value: Extract<import('./values.ts').RoutedInput, {
        kind: 'card-decision';
    }>;
}> | Readonly<{
    kind: 'run.attempt-exited';
    advance: import('./identity.ts').AdvanceRef;
}> | Readonly<{
    kind: 'run.batch-taken';
    run: RunId;
    batch: InputBatch;
}> | Readonly<{
    kind: 'call.bound';
    consumption: ConsumptionId;
    registration: SessionCallRegistration;
    association: DurableEvidence | null;
}> | Readonly<{
    kind: 'call.bound';
    consumption: ConsumptionId;
    binding: CallBinding;
    reference: string;
    purpose: 'main' | 'action';
}> | Readonly<{
    kind: 'call.execution-fact' | 'account.linked';
    fact: import('./faces.ts').ProducerFact;
    consumption?: ConsumptionId;
    result?: ProducedResult | null;
    delivered?: ConsumptionId;
}> | Readonly<{
    kind: 'call.result-preserved';
    consumption: ConsumptionId;
    result: ProducedResult;
    custody: DurableEvidence;
    participation: Participation | null;
}> | Readonly<{
    kind: 'call.result-processed';
    consumption: ConsumptionId;
    result: ProducedResult;
    completion: DurableEvidence;
    participation: Participation | null;
    position: string | null;
}> | Readonly<{
    kind: 'call.voided';
    consumption: ConsumptionId;
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'call.unassociated';
    consumption: ConsumptionId;
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'call.backgrounded';
    consumption: ConsumptionId;
    producer: ProducerRef;
    ordinal: number;
    label: BackgroundCallLabel;
    source: BackgroundCallSource;
}> | Readonly<{
    kind: 'call.background-settled';
    consumption: ConsumptionId;
    result: string;
    ended?: string;
    disposition: BackgroundDisposition;
}> | Readonly<{
    kind: 'extension.passage';
    run: RunId;
    waiting: readonly Waiting[];
}> | Readonly<{
    kind: 'extension.passage';
    run: RunId;
    calls: readonly SessionCallWait[];
    other: readonly Exclude<Waiting, {
        kind: 'producer';
    }>[];
}> | Readonly<{
    kind: 'control.requested';
    progress: ControlProgress;
}> | Readonly<{
    kind: 'control.progress';
    progress: ControlProgress | null;
    fact: import('./faces.ts').ProducerFact | null;
}> | Readonly<{
    kind: 'session.archived';
    operation: SessionOperationId;
    scope: ContextScopeBinding;
    tasks: readonly RecoveryTask[];
}> | Readonly<{
    kind: 'session.unarchived';
    scope: ContextScopeBinding;
}> | Readonly<{
    kind: 'history.annotated';
    targets: readonly string[];
    source: DurableEvidence;
}> | Readonly<{
    kind: 'history.annotated';
    run: RunId;
    execution: ExecutionRef;
}> | Readonly<{
    kind: 'history.annotated';
    run: RunId;
    terminal: RunTerminal;
    standing?: RunStanding;
}> | Readonly<{
    kind: 'entries.interpreted';
    run: RunId;
    execution: string;
    channel: SessionEntriesChannel;
    after: string;
    through: string;
    position: string;
    boundary: Readonly<{
        revision: string;
        executionEvidence: DurableEvidence;
        count: string;
    }>;
    interpreted: readonly Readonly<{
        ordinal: string;
        key: string;
    }>[];
}>;
export type SessionEntryKind = SessionEntry['kind'];
export declare function toJsonValue(plain: unknown): JsonValue;
export declare function fromJsonValue(tree: JsonValue): unknown;
export type EntryReferences = Readonly<{
    created?: InitialAdoption | null;
    residents?: readonly ResidentTool[];
    segments?: readonly ResidentSegment[];
}>;
export declare function encodeEntry(entry: SessionEntry, origin: HistoryEntry['origin'], references?: EntryReferences): EncodedEntry;
export type DecodedEntry = Readonly<{
    ok: SessionEntry;
}> | Readonly<{
    unknown: string;
}> | Readonly<{
    malformed: string;
}>;
export declare const SESSION_ENTRY_KINDS: readonly SessionEntryKind[];
export type StoredEntry = Pick<HistoryEntry, 'kind' | 'payload'> & Partial<Pick<HistoryEntry, 'schema' | 'origin'>>;
export declare function decodeEntry(entry: StoredEntry, references?: EntryReferences): DecodedEntry;
export declare function decodeEntries(rows: readonly StoredEntry[], created: InitialAdoption | null): DecodedEntry[];
export declare function expandHistoryEntries(rows: readonly HistoryEntry[], created: InitialAdoption | null): Readonly<{
    ok: readonly HistoryEntry[];
}> | Readonly<{
    missing: 'created';
}> | Readonly<{
    malformed: string;
}>;
```

## 声明文件 `faces.d.ts`

```ts
import type { BackgroundCallResolution, BackgroundCallView } from './background-calls.ts';
import type { ArchiveCollapse } from './call-control.ts';
import type { CompactionEnded, ContextScopeBinding } from './values.ts';
import type { RelationToReference } from './directory-relation.ts';
import type { ListedWorkspace } from './workspace-selection.ts';
import type { SessionCallBinding } from './call-settlement.ts';
import type { TodoMutationReceipt, TodoPage, TodoPageCursor } from './todos.ts';
import type { Mention, MentionRefusal } from './mentions.ts';
import type { OperationRequest, SenderView } from './utterance-resolver.ts';
import type { JsonValue } from '@omne-harness/json-text';
import type { TenantId } from '@omne-harness/legal-identity';
import type { CompactionContext, Message, RecordEntryRef } from '@omne-harness/message';
import type { Outcome } from '@omne-harness/operation-result';
import type { Adoption, AdvanceRef, AgentInstanceRef, ConsumptionId, DurableEvidence, EntryId, InitialBatch, InputId, Mutation, ResidentKey, RunId, SessionAccess, SessionId, SessionOperationId, SessionRevision, TodoItemId, WorkReadAccess } from './identity.ts';
import type { ControlOperationResolution, SessionControlReceipt, SessionStopReceipt, SessionModelSelection } from './control-values.ts';
import type { AutoArchivePolicy, BoundedClose, CallBinding, Control, ControlProgress, DeclarationChange, DerivedMessage, ModelProvenance, AdoptionNote, FreezeVerdict, IdleObservation, InitializationResult, Participation, ProducedResult, ProducerRef, ResidentAdoption, RoutedInput, RunTerminal, ScopeReleaseDisposition, SessionCreation, SessionWaiting, WorkSnapshot, Attendance } from './values.ts';
import type { InputFate } from './input-fate.ts';
import type { PendingPage, WaitingCall } from './intake-reads.ts';
export type SessionFailure = Readonly<{
    kind: 'limited';
    resource: 'pending-inputs' | 'input-bytes';
    limit: number;
    mention?: number;
}> | Readonly<{
    kind: 'denied';
    action: string;
}> | Readonly<{
    kind: 'invalid';
    field: string;
    reason: string;
    mention?: MentionRefusal;
}> | Readonly<{
    kind: 'todo-not-found';
    item: TodoItemId;
}> | Readonly<{
    kind: 'conflict';
    operation: SessionOperationId;
}> | Readonly<{
    kind: 'changed';
    revision: SessionRevision;
}> | Readonly<{
    kind: 'commit-unknown';
    operation: SessionOperationId;
}> | Readonly<{
    kind: 'unavailable';
    owner: string;
    diagnostic: string;
}> | Readonly<{
    kind: 'quarantined';
    diagnostic: string;
}> | Readonly<{
    kind: 'unsupported';
    request?: OperationRequest;
}> | Readonly<{
    kind: 'terminal';
    terminal: RunTerminal;
}> | Readonly<{
    kind: 'stale-advance';
    current: AdvanceRef | null;
}> | Readonly<{
    kind: 'frozen';
    verdict: FreezeVerdict | null;
}> | Readonly<{
    kind: 'archived' | 'no-input' | 'run-active' | 'not-ready' | 'login-required' | 'not-found' | 'nothing-pending' | 'cancelled';
}>;
export type Reply<T> = Promise<Outcome<T, SessionFailure>>;
export type InputWithdrawal = Readonly<{
    kind: 'withdrawn';
    receipt: CommitReceipt;
}> | Readonly<{
    kind: 'already-accepted';
    receipt: CommitReceipt;
    admitted: CommitReceipt;
}>;
export type CommitReceipt = Readonly<{
    operation: SessionOperationId;
    revision: SessionRevision;
    first: EntryId;
    last: EntryId;
    recovered: boolean;
    source: DurableEvidence;
}>;
export type OperationResolution = Readonly<{
    kind: 'committed';
    receipt: CommitReceipt;
}> | Readonly<{
    kind: 'attempt-rejected';
    original: 'unknown';
    reason: string;
}> | Readonly<{
    kind: 'not-committed';
    exclusion: DurableEvidence;
}> | Readonly<{
    kind: 'unknown';
}>;
export type EntryClass = 'interactive' | 'dispatch';
export type ReloadOutcome = Readonly<{
    kind: 'adopted';
    receipt: CommitReceipt;
}> | Readonly<{
    kind: 'no-change';
}> | Readonly<{
    kind: 'handed-over';
    receipt: CommitReceipt;
}>;
export type PausedRunOutcome = Readonly<{
    kind: 'ended';
    receipt: CommitReceipt;
    terminal: RunTerminal;
}> | Readonly<{
    kind: 'no-open-run';
}>;
export type CompactionRequestOutcome = Readonly<{
    kind: 'accepted';
    starts: 'compact-only-run' | 'before-next-request' | 'after-this-run';
    receipt: CommitReceipt;
}> | Readonly<{
    kind: 'recalled';
    receipt: CommitReceipt;
}> | Readonly<{
    kind: 'already';
    request: SessionOperationId;
}>;
export type StartedRun = Readonly<{
    receipt: CommitReceipt;
    advance: AdvanceRef;
    adopted: Adoption;
    initial: InitialBatch;
    execution: string;
}>;
export type NotedStart = Readonly<{
    receipt: CommitReceipt;
    noted: AdoptionNote;
}>;
export type Completion = Readonly<{
    consumption: ConsumptionId;
    result: ProducedResult;
    completion: DurableEvidence;
}>;
export type ExternalCompletion = Readonly<{
    consumption: ConsumptionId;
    result: ProducedResult;
    position: string;
    processing: DurableEvidence;
    message: Message | null;
}>;
export type AdmittedMessage = Readonly<{
    message: Message;
    source: DurableEvidence;
    admission: DurableEvidence;
    consumption: ConsumptionId | null;
}>;
export type DeliveredInputs = Readonly<{
    inputs: readonly InputId[];
    source: DurableEvidence;
    admission: DurableEvidence;
}>;
export type StartAdoption = ResidentAdoption & Readonly<{
    verdict?: FreezeVerdict;
}>;
export interface SessionWork<P> {
    addTodo(input: Mutation<P> & Readonly<{
        text: string;
    }>): Reply<TodoMutationReceipt>;
    removeTodo(input: Mutation<P> & Readonly<{
        item: TodoItemId;
    }>): Reply<TodoMutationReceipt>;
    markTodoComplete(input: Mutation<P> & Readonly<{
        item: TodoItemId;
    }>): Reply<TodoMutationReceipt>;
    listTodos(input: SessionAccess<P> & Readonly<{
        after: TodoPageCursor | null;
        limit: number;
    }>): Reply<TodoPage>;
    accept(input: Mutation<P> & Readonly<{
        value: RoutedInput;
        seen?: SenderView;
        mentions?: readonly Mention[];
    }>): Reply<CommitReceipt>;
    withdrawInput(input: Mutation<P> & Readonly<{
        acceptId: string;
    }>): Reply<InputWithdrawal>;
    takeBackInput(input: Mutation<P> & Readonly<{
        input: InputId;
    }>): Reply<CommitReceipt>;
    readWork(input: WorkReadAccess<P>): Reply<WorkSnapshot>;
    readCurrentScope(input: SessionAccess<P>): Reply<ContextScopeBinding | null>;
    readWaiting(input: SessionAccess<P>): Reply<SessionWaiting | null>;
    readBackgroundCalls(input: SessionAccess<P>): Reply<readonly BackgroundCallView[]>;
    resolveBackgroundCall(input: SessionAccess<P> & Readonly<{
        id: string;
    }>): Reply<BackgroundCallResolution>;
    readCall(input: SessionAccess<P> & Readonly<{
        producer: ProducerRef;
    }>): Reply<SessionCallBinding | null>;
    readInput(input: SessionAccess<P> & Readonly<{
        input: InputId;
    }>): Reply<Extract<RoutedInput, {
        kind: 'ordinary';
    }>>;
    readPending(input: SessionAccess<P> & Readonly<{
        after: EntryId | null;
        limit: number;
    }>): Reply<PendingPage>;
    readWaitingCalls(input: SessionAccess<P>): Reply<readonly WaitingCall[]>;
    readInputFate(input: SessionAccess<P> & Readonly<{
        input: InputId;
    }>): Reply<InputFate>;
    startRun(input: Mutation<P> & Readonly<{
        entry: EntryClass;
        candidate: Adoption;
        instance: AgentInstanceRef;
        residentAdoption?: StartAdoption;
        note?: AdoptionNote;
    }>): Reply<StartedRun | NotedStart>;
    claim(input: Mutation<P> & Readonly<{
        run: RunId;
        instance: AgentInstanceRef;
        continuity: DurableEvidence;
        expected: SessionRevision;
    }>): Reply<Readonly<{
        receipt: CommitReceipt;
        advance: AdvanceRef;
    }>>;
    reload(input: Mutation<P> & Readonly<{
        run: RunId | null;
        candidate: Adoption;
        instance?: AgentInstanceRef;
        expected: SessionRevision;
        handover?: DurableEvidence;
        residentAdoption?: StartAdoption;
    }>): Reply<Readonly<{
        receipt: CommitReceipt;
        advance: AdvanceRef | null;
    }>>;
    reloadSession(input: Mutation<P>): Reply<ReloadOutcome>;
    pauseRun(input: SessionAccess<P> & Readonly<{
        interruptions: number;
        traced: string | null;
    }>): Reply<PausedRunOutcome>;
    compactSession(input: Mutation<P>): Reply<CompactionRequestOutcome>;
    recordMessage(input: Mutation<P> & Readonly<{
        participation: Participation;
        value: AdmittedMessage | DeliveredInputs;
    }>): Reply<CommitReceipt>;
    preserveResult(input: Mutation<P> & Readonly<{
        participation: Participation | null;
        consumption: ConsumptionId;
        result: ProducedResult;
        custody: DurableEvidence;
    }>): Reply<DurableEvidence>;
    completeConsumption(input: Mutation<P> & Readonly<{
        participation: Participation;
        completion: Completion;
    }>): Reply<DurableEvidence>;
    endCompaction(input: Mutation<P> & Readonly<{
        participation: Participation;
        ended: CompactionEnded;
        completion: DurableEvidence;
    }>): Reply<CommitReceipt>;
    noteHandoffLimit(input: Mutation<P> & Readonly<{
        limit: number;
    }>): Reply<CommitReceipt>;
    completeExternalConsumption(input: Mutation<P> & Readonly<{
        expected: SessionRevision;
        qualification: DurableEvidence;
        completion: ExternalCompletion;
    }>): Reply<DurableEvidence>;
    bindExternalCall(input: Mutation<P> & Readonly<{
        expected: SessionRevision;
        qualification: DurableEvidence;
        binding: CallBinding & Readonly<{
            initiatingAttempt: null;
        }>;
    }>): Reply<Readonly<{
        receipt: CommitReceipt;
        consumption: ConsumptionId;
    }>>;
    commitDerived(input: (Mutation<P> & Readonly<{
        participation: Participation;
        value: Extract<DerivedMessage, {
            kind: 'compaction';
        }>;
        judgment: DurableEvidence;
    }>) | (Mutation<P> & Readonly<{
        expected: SessionRevision;
        value: Extract<DerivedMessage, {
            kind: 'context-reminder' | 'model-projection';
        }>;
    }>)): Reply<CommitReceipt>;
    release(input: Mutation<P> & Readonly<{
        advance: AdvanceRef;
        expected: SessionRevision;
        handover: DurableEvidence;
    }>): Reply<CommitReceipt>;
    control(input: Mutation<P> & Readonly<{
        intent: Control;
    }>): Reply<Readonly<{
        receipt: CommitReceipt;
        progress: ControlProgress;
        collapsed?: ArchiveCollapse | null;
    }>>;
    finishRun(input: Mutation<P> & Readonly<{
        run: RunId;
        expected: SessionRevision;
        bounded: BoundedClose;
    }>): Reply<Readonly<{
        receipt: CommitReceipt;
        terminal: RunTerminal;
    }>>;
    queryOperation(input: SessionAccess<P> & Readonly<{
        operation: SessionOperationId;
    }>): Reply<OperationResolution>;
    loadRecovery(input: SessionAccess<P>): Reply<WorkSnapshot>;
    readModelSelection(input: SessionAccess<P>): Reply<SessionModelSelection>;
    cancelRun(input: Mutation<P> & Readonly<{
        run: RunId;
        urgency: 'graceful' | 'force';
    }>): Reply<SessionControlReceipt<RunTerminal>>;
    stopCall(input: Mutation<P> & Readonly<{
        producer: ProducerRef;
        reason?: string | null;
    }>): Reply<SessionStopReceipt>;
    retryRun(input: Mutation<P> & Readonly<{
        run: RunId;
    }>): Reply<CommitReceipt>;
    queryControlOperation(input: SessionAccess<P> & Readonly<{
        operation: SessionOperationId;
    }>): Reply<ControlOperationResolution>;
}
export interface SessionManagement<P> {
    inspectIdle(input: SessionAccess<P>): Reply<IdleObservation>;
    recordIdle(input: Mutation<P> & Readonly<{
        expected: SessionRevision;
        observation: IdleObservation;
    }>): Reply<CommitReceipt>;
    create(input: Mutation<P> & Readonly<{
        creation: SessionCreation;
        loopGraph?: JsonValue;
    }>): Reply<Readonly<{
        receipt: CommitReceipt;
    }>>;
    completeInitialization(input: Mutation<P> & Readonly<{
        result: InitializationResult;
    }>): Reply<CommitReceipt>;
    change(input: Mutation<P> & Readonly<{
        declaration: DeclarationChange;
    }>): Reply<CommitReceipt | null>;
    setResident(input: Mutation<P> & Readonly<{
        resident: boolean;
    }>): Reply<CommitReceipt>;
    recordCommand(input: Mutation<P> & Readonly<{
        name: string;
        args: string;
        acceptId: string;
    }>): Reply<CommitReceipt>;
    requestCompaction(input: Mutation<P>): Reply<CommitReceipt>;
    startCompaction(input: Mutation<P> & Readonly<{
        request: SessionOperationId;
    }>): Reply<CommitReceipt>;
    configureAutoArchive(input: Mutation<P> & Readonly<{
        policy: AutoArchivePolicy;
    }>): Reply<CommitReceipt>;
    considerAutoArchive(input: Mutation<P> & Readonly<{
        idleEvidence: DurableEvidence;
    }>): Reply<Readonly<{
        result: 'archived' | 'not-due' | 'exempt' | 'disabled';
        receipt: CommitReceipt | null;
    }>>;
    interrupt(input: Mutation<P> & Readonly<{
        run: RunId | null;
        urgent: Extract<RoutedInput, {
            kind: 'ordinary';
        }>;
        decision: DurableEvidence;
        seen?: SenderView;
        mentions?: readonly Mention[];
    }>): Reply<Readonly<{
        receipt: CommitReceipt;
        progress: ControlProgress | null;
    }>>;
    freeze(input: Mutation<P> & Readonly<{
        verdict: FreezeVerdict;
    }>): Reply<CommitReceipt>;
}
export type ProducerFact = Readonly<{
    kind: 'input-handover';
    execution: string;
    input: InputId;
    result: Readonly<{
        kind: 'accepted';
        receipt: DurableEvidence;
    }> | Readonly<{
        kind: 'rejected';
        reason: string;
        rejection: DurableEvidence;
    }> | Readonly<{
        kind: 'refused';
        failure: 'invalid' | 'unsupported';
        field: string | null;
        reason: string | null;
    }>;
}> | Readonly<{
    kind: 'agent-exit';
    advance: AdvanceRef;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'execution';
    producer: ProducerRef;
    source: DurableEvidence;
    directoryVisits?: readonly import('./values.ts').WorkspaceDirectoryVisit[];
    directoryVisit?: import('./values.ts').WorkspaceDirectoryVisit;
    fileTouches?: readonly import('./touched-files.ts').SessionFileTouches[];
}> | Readonly<{
    kind: 'account';
    producer: ProducerRef;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'files-touched';
    producer: ProducerRef;
    source: DurableEvidence;
    fileTouches: readonly import('./touched-files.ts').SessionFileTouches[];
}> | (Readonly<{
    kind: 'others-changed';
    source: DurableEvidence;
    reminder: import('@omne-harness/message').SystemReminderMessage | null;
}> & import('./others-changes.ts').OthersChanges) | Readonly<{
    kind: 'release';
    consumption: ConsumptionId;
    result: ProducedResult;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'cascade';
    child: SessionId;
    childOperation: SessionOperationId;
    source: DurableEvidence;
    refusal?: Readonly<{
        reason: string;
    }>;
}> | Readonly<{
    kind: 'routed-input';
    originalOperation: SessionOperationId;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'scope-release';
    archive: SessionOperationId;
    scope: string;
    dispositions: readonly ScopeReleaseDisposition[];
    source: DurableEvidence;
}> | Readonly<{
    kind: 'control-refused';
    control: SessionOperationId;
    execution: string;
    source: DurableEvidence;
}>;
export type PendingReason = 'initialization' | 'unresolved' | 'controls' | 'tasks' | 'inputs' | 'run' | 'execution' | 'idle-armed' | 'release';
export type ResidentReference = Readonly<{
    tenant: TenantId;
    session: SessionId;
    capability: string;
    shape: JsonValue;
}>;
export type ReleasedScope = Readonly<{
    tenant: TenantId;
    session: SessionId;
    task: SessionOperationId;
    scope: string;
}>;
export interface SessionReconciliation<P> {
    receive(input: Mutation<P> & Readonly<{
        fact: ProducerFact;
    }>): Reply<CommitReceipt>;
    pending(input: Readonly<{
        principal: P;
        tenant: TenantId;
        after: string | null;
        limit: number;
        reason?: PendingReason;
    }>): Reply<Readonly<{
        sessions: readonly SessionId[];
        next: string | null;
    }>>;
    references(input: Readonly<{
        principal: P;
        scope: 'system';
        key: ResidentKey;
        after: string | null;
        limit: number;
    }>): Reply<Readonly<{
        sessions: readonly ResidentReference[];
        next: string | null;
    }>>;
    releasedScopes(input: Readonly<{
        principal: P;
        scope: 'system';
        after: string | null;
        limit: number;
    }>): Reply<Readonly<{
        scopes: readonly ReleasedScope[];
        next: string | null;
    }>>;
}
export type HistoryEntry = Readonly<{
    id: EntryId;
    revision: SessionRevision;
    kind: string;
    schema: Adoption;
    payload: JsonValue;
    origin: Readonly<{
        owner: string;
        via: string | null;
        source: DurableEvidence;
    }>;
    at?: string;
}>;
export type HistoryPage = Readonly<{
    source: string;
    interpreter: Adoption;
    upper: SessionRevision;
    entries: readonly HistoryEntry[];
    scannedThrough: string;
    next: string | null;
    exhausted: boolean;
    annotations: readonly HistoryEntry[];
    segment?: number;
    from?: SessionId;
}>;
export type ModelViewBasis = Readonly<{
    epoch: string;
    upper: string;
}>;
export type ModelViewRow = Readonly<{
    provenance?: readonly ModelProvenance[];
    seq: string;
    entry: EntryId;
    bytes: number;
    prefixDigest: string;
    message: Message;
}>;
export type ModelViewRead = Readonly<{
    kind: 'page';
    basis: ModelViewBasis;
    rows: readonly ModelViewRow[];
    resume?: string;
    next: string | null;
}> | Readonly<{
    kind: 'epoch-changed';
    current: ModelViewBasis;
}>;
export type CompactionContextRead = Readonly<{
    kind: 'context';
    value: CompactionContext;
    basis: ModelViewBasis;
}> | Readonly<{
    kind: 'epoch-changed';
    current: ModelViewBasis;
}>;
export type ForkPointRead = Readonly<{
    kind: 'point';
    point: import('./fork.ts').ForkPoint;
}> | Readonly<{
    kind: 'none';
}>;
export interface SessionHistory<P> {
    readForkPoint(input: SessionAccess<P> & Readonly<{
        asking: string | null;
    }>): Reply<ForkPointRead>;
    readCompactionContext(input: SessionAccess<P> & Readonly<{
        basis: ModelViewBasis;
        coverTo: RecordEntryRef | null;
    }>): Reply<CompactionContextRead>;
    begin(input: SessionAccess<P> & Readonly<{
        kinds: readonly string[];
        from: EntryId | null;
        direction: 'forward' | 'backward';
        pageBytes: number;
        inherited?: true;
        segment?: number;
        withoutMessages?: true;
    }>): Reply<HistoryPage>;
    next(input: SessionAccess<P> & Readonly<{
        cursor: string;
    }>): Reply<HistoryPage>;
    since(input: SessionAccess<P> & Readonly<{
        after: EntryId;
        kinds: readonly string[];
        pageBytes: number;
    }>): Reply<HistoryPage>;
    readEntry(input: SessionAccess<P> & Readonly<{
        entry: EntryId;
        kinds: readonly string[];
    }>): Reply<HistoryEntry | null>;
    readModelView(input: SessionAccess<P> & Readonly<{
        basis: ModelViewBasis | null;
        after: string | null;
        pageBytes: number;
        resumeAtEnd?: true;
    }>): Reply<ModelViewRead>;
}
export type ArchivedBy = 'person' | 'auto' | 'parent';
export type SessionListRelation = Readonly<{
    kind: 'main';
}> | Readonly<{
    kind: 'child';
    parent: SessionId;
}> | Readonly<{
    kind: 'handoff';
    origin: SessionId;
}>;
export type SessionListItem = Readonly<{
    session: SessionId;
    createdAt: string | null;
    lastActivityAt: string | null;
    lifecycle: WorkSnapshot['lifecycle'];
    title: string | null;
    pinned?: true;
    backgroundCalls?: number;
    archivedAt: string | null;
    archivedBy: ArchivedBy | null;
    relation: SessionListRelation;
    root: SessionId;
    depth: number;
    attendance: Attendance;
    definition: string;
    workspaces?: readonly ListedWorkspace[];
    selects?: Readonly<{
        drb: string | null;
        working: boolean;
    }>;
    toReference: RelationToReference | null;
}>;
export type SessionListFilter = Readonly<{
    conversations?: true;
    kind?: SessionListRelation['kind'];
    parent?: SessionId;
    root?: SessionId;
    attendance?: Attendance;
    definition?: string;
    workspace?: string;
    drbs?: readonly string[] | 'any';
    toReference?: RelationToReference;
}>;
export type SessionListPage = Readonly<{
    items: readonly SessionListItem[];
    next: string | null;
    completeness: 'complete' | 'partial';
    workspaces?: readonly ListedWorkspace[];
    moreWorkspaces?: true;
}>;
type DirectoryAccess<P> = Readonly<{
    principal: P;
    tenant: TenantId;
    after: string | null;
    limit: number;
    filter?: SessionListFilter;
    reference?: SessionId;
}>;
export type UnarchivedLifecycle = Exclude<WorkSnapshot['lifecycle'], 'archived'>;
export interface SessionDirectory<P> {
    list(input: DirectoryAccess<P> & Readonly<{
        lifecycle?: UnarchivedLifecycle;
        titleContains?: string;
        withWorkspaces?: true;
        pinnedFirst?: true;
    }>): Reply<SessionListPage>;
    listArchived(input: DirectoryAccess<P> & Readonly<{
        from: string | null;
        to: string | null;
        by: ArchivedBy | null;
        titleContains: string | null;
    }>): Reply<SessionListPage>;
}
export type SessionFaces<P> = Readonly<{
    work: SessionWork<P>;
    management: SessionManagement<P>;
    reconciliation: SessionReconciliation<P>;
    history: SessionHistory<P>;
}>;
export {};
```

## 声明文件 `fork-settled.d.ts`

```ts
import type { ForkPoint } from './fork.ts';
export type ForkRow = Readonly<{
    role: string;
    calls: readonly string[];
    answers: readonly string[];
}>;
export declare const FORK_SETTLED_WINDOW = 64;
export declare function forkRowOf(message: unknown): ForkRow;
export declare function settledAt(rows: readonly ForkRow[], upper: string): boolean;
export declare function forkPointAtEnd(epoch: string, view: Readonly<{
    upper: string;
    rows: readonly ForkRow[];
}>, tail: string): ForkPoint | null;
```

## 声明文件 `fork.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { SessionId } from './identity.ts';
export type ForkPoint = Readonly<{
    epoch: string;
    upper: string;
    position: string;
}>;
export type SessionFork = Readonly<{
    source: SessionId;
    point: ForkPoint;
}>;
export type ForkFacts = Readonly<{
    rows: string | null;
    next: Message['role'] | null;
    current: boolean;
    running: boolean;
    floor: string;
    tail: string;
    settled?: boolean;
}>;
export type ForkPointJudgment = 'boundary' | 'unknown-epoch' | 'out-of-bounds' | 'not-a-boundary';
export declare function judgeForkPoint(point: ForkPoint, facts: ForkFacts): ForkPointJudgment;
export declare function ownPositionAfter(last: string | null, point: ForkPoint | null): bigint;
export declare function forkPointBefore(epoch: string, asking: Readonly<{
    seq: string;
    role: string;
}> | undefined, tail: string): ForkPoint | null;
export declare function forkPointText(point: ForkPoint): string;
export declare function parseForkPoint(text: string): ForkPoint | null;
```

## 声明文件 `frontier-state.d.ts`

```ts
import type { SessionEntry } from './entries.ts';
import type { RunId } from './identity.ts';
import type { HistoryEntry } from './faces.ts';
import { type SessionHistoryReads } from './history-values.ts';
import type { WorkSnapshot } from './values.ts';
export declare function validateFrontierBatch(snapshot: WorkSnapshot, entries: readonly SessionEntry[], reads?: SessionHistoryReads): void;
export declare function validateInterpretationEntry(snapshot: WorkSnapshot, entry: SessionEntry, run: RunId | undefined): void;
export declare function validateReplayHistory(snapshot: WorkSnapshot, entries: readonly SessionEntry[], rows: readonly HistoryEntry[], reads?: SessionHistoryReads): ReadonlyMap<string, RunId>;
```

## 声明文件 `handoff-count.d.ts`

```ts
import type { WorkSnapshot } from './values.ts';
type Counted = Pick<WorkSnapshot, 'segment'>;
export declare const handoffsSoFar: (snapshot: Counted) => number;
export declare const handedOffEnough: (snapshot: Counted, limit: number) => boolean;
export {};
```

## 声明文件 `handoff-limit.d.ts`

```ts
import { goesOnInTheNext } from './compaction-request.ts';
import type { Decision } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
export declare const atHandoffLimit: (snapshot: Parameters<typeof goesOnInTheNext>[0] & Pick<WorkSnapshot, 'segment'>, limit: number) => boolean;
export declare function decideHandoffLimit(snapshot: WorkSnapshot, { input }: Extract<SessionCommand, {
    kind: 'noteHandoffLimit';
}>): Decision;
```

## 声明文件 `history-validation.d.ts`

```ts
import type { AttemptId, DurableEvidence, InputId, RunId } from './identity.ts';
import type { WorkSnapshot, InputBatch } from './values.ts';
import type { ExecutionHistoryBoundary, SessionHistoryIndex, SessionHistoryReads, SessionInputAdmission, SessionInputScope, SessionBatchRecord, SessionExecutionPrefix } from './history-values.ts';
export type HistoryContext = Readonly<{
    snapshot: WorkSnapshot;
    index: SessionHistoryIndex;
    reads: SessionHistoryReads | undefined;
}>;
export declare function historyContext(snapshot: WorkSnapshot, reads?: SessionHistoryReads): HistoryContext;
export declare function executionBoundary(context: HistoryContext, execution: string, run?: RunId): ExecutionHistoryBoundary;
export declare function originalAttempt(snapshot: WorkSnapshot, attempt: AttemptId, run?: RunId): RunId;
export declare function inputAdmissions(context: HistoryContext, input: InputId): readonly SessionInputAdmission[];
export declare function validatePrefix(context: HistoryContext, prefix: SessionExecutionPrefix): void;
export declare function requirePrepared(context: HistoryContext, scope: SessionInputScope): void;
export declare function originalBatch(context: HistoryContext, run: RunId, execution: string, sequence: string, source: DurableEvidence, batch: InputBatch): SessionBatchRecord;
```

## 声明文件 `history-values.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import type { AttemptId, DurableEvidence, InputId, RunId, SessionId } from './identity.ts';
import type { InputBatch, ProducerRef } from './values.ts';
import type { ConsumptionId } from './identity.ts';
import type { SessionLogConsequence } from './projection.ts';
import type { SessionControlOrigin } from './control-normalization.ts';
export type SessionLogRoot = Readonly<{
    tenant: TenantId;
    session: SessionId;
    position: string;
    source: DurableEvidence;
}>;
export type InputAdmissionMember = Readonly<{
    ordinal: string;
    run: RunId;
    execution: string;
    operation: string;
    accepted: DurableEvidence;
    attempt: AttemptId;
}>;
export type InputAdmissionBoundary = Readonly<{
    input: InputId;
    directory: string;
    version: string;
    count: string;
    members: readonly InputAdmissionMember[];
    source: DurableEvidence;
}>;
export type SessionFactKind = SessionLogConsequence['kind'] | 'deferred';
export type SessionFactBoundary = Readonly<{
    sequence: string;
    source: DurableEvidence;
    kinds: readonly SessionFactKind[];
}>;
export declare const isDeferredFact: (kinds: readonly SessionFactKind[]) => boolean;
export type ExecutionHistoryBoundary = Readonly<{
    run: RunId;
    execution: string;
    started: DurableEvidence;
    revision: string;
    executionEvidence: DurableEvidence;
    emittedThrough: string;
    readThrough: string;
    interpreted: DurableEvidence | null;
    ended: Readonly<{
        sequence: string;
        source: DurableEvidence;
    }> | null;
    facts: readonly SessionFactBoundary[];
}>;
export type SessionBatchRecord = Readonly<{
    run: RunId;
    execution: string;
    sequence: string;
    source: DurableEvidence;
    batch: InputBatch;
}>;
export type SessionAttemptRecord = Readonly<{
    run: RunId;
    attempt: AttemptId;
    execution: string;
    ordinal: string;
    started: DurableEvidence;
    grant?: DurableEvidence;
}>;
export type SessionTakenRecord = SessionBatchRecord & Readonly<{
    commit: DurableEvidence;
}>;
export type SettledExecution = Readonly<{
    run: RunId;
    execution: string;
    started: DurableEvidence;
}>;
export type SessionHistoryIndex = Readonly<{
    root: SessionLogRoot;
    inputs: readonly InputAdmissionBoundary[];
    executions: readonly ExecutionHistoryBoundary[];
    settled: readonly SettledExecution[];
    attempts: readonly SessionAttemptRecord[];
    batches: readonly SessionBatchRecord[];
    taken: readonly SessionTakenRecord[];
}>;
export type SessionInputScope = Readonly<{
    kind: 'pending' | 'selected';
    inputs: readonly InputId[];
}>;
export type SessionInputAdmission = InputAdmissionMember & Readonly<{
    runStarted: DurableEvidence;
    attemptStarted: DurableEvidence;
    attachment: string;
    grant: DurableEvidence;
}>;
export type InputAdmissionPage = Readonly<{
    input: InputId;
    directory: string;
    version: string;
    offset: string;
    next: string | null;
    records: readonly SessionInputAdmission[];
}>;
export type SessionPrefixFact = Readonly<{
    sequence: string;
    source: DurableEvidence;
    consequences: readonly SessionLogConsequence[];
}>;
export type SessionExecutionPrefix = Readonly<{
    execution: string;
    run: RunId;
    after: string;
    through: string;
    facts: readonly SessionPrefixFact[];
}>;
export type SessionUninterpretedCall = Readonly<{
    execution: string;
    sequence: string;
    consumption: ConsumptionId;
    producer: ProducerRef | null;
}>;
export type SessionHistoryReads = Readonly<{
    root: SessionLogRoot;
    scope: SessionInputScope;
    admissions: readonly InputAdmissionPage[];
    prefixes: readonly SessionExecutionPrefix[];
    attempts: readonly SessionAttemptRecord[];
    taken: readonly SessionTakenRecord[];
    controls?: readonly SessionControlOrigin[];
    uninterpreted: readonly SessionUninterpretedCall[];
}>;
```

## 声明文件 `identity.d.ts`

```ts
import type { DurableEvidence } from '@omne-harness/exchange-refs';
import type { Access } from '@omne-harness/legal-identity';
export type { Adoption, ConsumerRef, DurableEvidence } from '@omne-harness/exchange-refs';
declare const sessionIdentity: unique symbol;
export type SessionIdentity<K extends string> = string & {
    readonly [sessionIdentity]: K;
};
export type SessionId = SessionIdentity<'SessionId'>;
export type RunId = SessionIdentity<'RunId'>;
export type AttemptId = SessionIdentity<'AttemptId'>;
export type InputId = SessionIdentity<'SessionInputId'>;
export type InitialBatch = readonly [
    InputId,
    ...InputId[]
];
export type BatchId = SessionIdentity<'SessionBatchId'>;
export type SessionOperationId = SessionIdentity<'SessionOperationId'>;
export type TodoItemId = SessionIdentity<'TodoItemId'>;
export type SessionRevision = SessionIdentity<'SessionRevision'>;
export type ConsumptionId = SessionIdentity<'SessionConsumptionId'>;
export type EntryId = SessionIdentity<'SessionEntryId'>;
export type ResidentKey = SessionIdentity<'ResidentKey'>;
export type AgentInstanceRef = Readonly<{
    owner: 'agent';
    id: string;
}>;
export type SessionCallerClass = 'intake' | 'coordinator' | 'maintainer' | 'reader';
export type SessionAccess<P> = Access<P> & Readonly<{
    session: SessionId;
}>;
export type WorkReadAccess<P> = SessionAccess<P> & Readonly<{
    opensAtRest?: boolean;
}>;
export type Mutation<P> = SessionAccess<P> & Readonly<{
    operation: SessionOperationId;
}>;
export type AdvanceRef = Readonly<{
    run: RunId;
    attempt: AttemptId;
    instance: AgentInstanceRef;
}>;
export declare const completeEvidence: (source: DurableEvidence) => boolean;
```

## 声明文件 `index.d.ts`

```ts
export type { Adoption, AdvanceRef, AgentInstanceRef, AttemptId, BatchId, ConsumerRef, ConsumptionId, DurableEvidence, EntryId, InitialBatch, InputId, Mutation, ResidentKey, RunId, SessionAccess, SessionCallerClass, SessionId, SessionIdentity, SessionOperationId, SessionRevision, TodoItemId, WorkReadAccess, } from './identity.ts';
export { advanceAnswerOf, startAnswerOf } from './start-answer.ts';
export { requiredWorkEntries, compactionCallChangeOf } from './work-entry-state.ts';
export type { AutoArchivePolicy, BoundedClose, CallBinding, ClockSample, Consumption, ContextMaterial, Control, ControlIntent, ControlProgress, ControlTarget, DeclarationChange, AdoptionNote, DerivedMessage, ExecutionRef, FreezeVerdict, IdleCoverage, IdleObservation, InitializationResult, InitializationSource, InitializationSources, InputBatch, Modes, Participation, ProducedResult, ProducerRef, RecoveryTask, HandoffBaton, CompactionEnded, CarriedPermission, Relation, Attendance, ClosingDisposition, SessionTree, ResidentTool, ResultConsumption, RoutedInput, RunCallRecord, RunEnd, RunFailure, RunStanding, RunState, RunTerminal, ScopeReleaseDisposition, BackgroundDisposition, SessionCreation, SessionFrozen, SessionWaiting, Waiting, WorkSnapshot, AttachedWorkspace, SelectedDrb, FreedMark, WorkspaceChanger, WorkspaceAttachment, } from './values.ts';
export type { AdmittedMessage, DeliveredInputs, CommitReceipt, InputWithdrawal, CompactionContextRead, Completion, EntryClass, ExternalCompletion, HistoryEntry, HistoryPage, ModelViewBasis, ForkPointRead, ModelViewRead, ModelViewRow, OperationResolution, PendingReason, ProducerFact, ReleasedScope, Reply, ResidentReference, SessionDirectory, SessionFaces, SessionFailure, SessionHistory, ArchivedBy, SessionListFilter, SessionListItem, SessionListPage, SessionListRelation, UnarchivedLifecycle, SessionManagement, SessionReconciliation, SessionWork, StartAdoption, NotedStart, ReloadOutcome, PausedRunOutcome, CompactionRequestOutcome, StartedRun, } from './faces.ts';
export { compactionAfterTerminal, judgeCompactionRequest, type CompactionRequestAnswer, type CompactionRequestQuestion, mayHandOff, } from './compaction-request.ts';
export { compactionInputId, holdsTheRequest } from './compaction-input.ts';
export { INGRESS_FAMILIES, deriveDriveOperation, deriveIngressOperation, deriveSessionOperation, commandControlOf, ingressOperations, withdrawalOf, type DriveOperationElements, type IngressFamily, type IngressOperations, type SessionOperationElements, } from './operations.ts';
export type { ControlOperationResolution, SavedModelSelection, SessionCallLookup, SessionCallTerminal, SessionControlAnswer, SessionControlReceipt, SessionStopReceipt, SessionModelSelection, SessionRunLookup, } from './control-values.ts';
export type { SessionEntriesBoundary, SessionEntriesChannel, SessionEntriesInterpretation, SessionEntriesItem, SessionEntriesObservation, SessionEntriesProgress, SessionEntriesReceipt, SessionEntriesStart, SessionLogCommitObservation, SessionLogReceipt, } from './interpretation-values.ts';
export type { AdoptionEvidenceCommand, AgentDrivePort, RunAdoption, RunAdoptionInput, SessionAdoptionPlanAnswer, SessionAdoptionPlanInput, SessionAdoptionRecorded, SessionAdoptionSource, DriveFailure, DriveReceipt, DriveReply, DriveTarget, ExecutionStatus, GuardCommand, MutationName, ScopeReleasePort, ScopeReleaseReadback, SessionCallControl, SessionCallStates, SessionBlockDeclaration, SessionClock, SessionCommand, SessionContextInput, SessionEvidenceBridge, SessionIdentityBridge, SessionIdleInput, SessionInternalPrincipals, SessionNotifier, SessionPrincipalBindingSource, SessionScopeOwnerSource, SessionTransactionPort, SessionWorkPrincipals, } from './ports.ts';
export { sessionModesBlock } from './block.ts';
export { cancelEstablished, expectedHolds, expectedRevision, judgeAdvance, judgeCompletion, judgeIdle, judgeRunStart, judgeWaiting, openWork, runStartBar, resolveCascade, resolveControlScope, resolveOperation, routeInput, type AdvanceClaim, type AdvanceJudgment, type CommittedBatch, type CompletionJudgment, type ControlScope, type DecideReads, type IngressFacts, type Decision, type EncodedEntry, type IdleJudgment, type OpenWork, type OperationJudgment, type OperationRecord, type ReduceResult, type RouteJudgment, type RunStartJudgment, } from './judgments.ts';
export { commandDigest } from './command-digest.ts';
export { decide, runIdOf } from './decide.ts';
export { ingressFacts, ingressLookup, withdrawalAnswer, type HeldOperation, type IngressLookup, } from './decide-withdrawal.ts';
export { CALL_ANSWER_KINDS, callAnswerReads, type AnswerLog, type CallAnswer, } from './answered-call.ts';
export { keptReads, type KeptSession } from './kept-reads.ts';
export { TAKE_BACK_KINDS, takeBackFacts, takeBackOf, type TakeBackFacts } from './take-back.ts';
export { RELATIONS_TO_REFERENCE, relationToReference, type DirectoryStanding, type RelationToReference, } from './directory-relation.ts';
export { settingItem, threadSetting, type SettingName } from './session-settings.ts';
export { atHandoffLimit } from './handoff-limit.ts';
export { handoffsSoFar } from './handoff-count.ts';
export { segmentOf, inSegment, handsOff, NO_SUCH_SEGMENT, segmentRefusal } from './segment.ts';
export type { GoingOn, SavedHandoff, SessionSegment } from './segment.ts';
export { isGoesOnInput } from './changeover.ts';
export { untaken } from './input-leases.ts';
export { createWorkPort, standsOf } from './work-port.ts';
export type { WorkAt, WorkFate, WorkPort, WorkPorts, WorkRead, WorkRequest, WorkSent, WorkStanding, WorkStands, WorkStop, } from './work-port.ts';
export { deliveryOf, type Delivery, type SendRefusal } from './delivery.ts';
export { MAX_SESSION_DEPTH, atDeepestLayer, childRecorded, judgeStanding, relatedOf, relatedSessionOf, standingOf, closingOf, type ChildRecord, type RelatedSession, } from './standing.ts';
export { DEFAULT_TITLE_CHARACTERS, spokenTitle, TITLE_CHARACTERS, defaultTitle, foldTitle, isTitle, } from './title.ts';
export { attachedChangeOperation } from './attached-change.ts';
export { parsePlace, placeOf, placeText, samePlace, type SessionPlace } from './session-place.ts';
export { attachedWorkspaces, listedWorkspaces, type ListedWorkspace, writtenAttached, selectedResource, type NothingSelected, type SeenSelection, type SelectedResource, } from './workspace-selection.ts';
export { workspaceVisitsNow } from './workspace-visit.ts';
export { handedGraphProblem, LOOP_SELECTION_BLOCK, loopGraphDigest, loopSelection, loopSelectionBlock, loopSelections, runLoopSelection, loopSelectionText, type LoopSelectionBlock, type SessionLoopSelection, type SessionLoopSelections, } from './loop-selection.ts';
export { cancellationDriveOf, runCancelledBy } from './decision-support.ts';
export { batchEvidence } from './batch-evidence.ts';
export { EMPTY_AUTHORIZATIONS, incompleteAuthorization, onceAuthorizationOf, reduceAuthorizations, retireOnce, type AuthorizationConsumer, type AuthorizationContext, type AuthorizationExpression, type AuthorizationScope, type OnceAuthorization, type ReleasedCall, type SessionAuthorization, } from './authorizations.ts';
export { batchCallKeys, reduce } from './reduce.ts';
export { consumptionIdOf } from './decide-results.ts';
export { judgeSourceReach, type SourceReach, type SourceReachQuestion } from './source-reach.ts';
export { foldLive, type LiveFold, type LiveFrameFact } from './live-fold.ts';
export { decideCompactionCommit, projectCompactionCommit, COMPACTION_COMMIT_CLEARS, type CompactionCommitState, } from './compaction-commit.ts';
export { expandHistoryEntries, SESSION_ENTRY_KINDS } from './entries.ts';
export { CONTEXT_SCOPE_KINDS, contextScopeOf, contextScopesOf, type SessionContextScope, } from './context-scopes.ts';
export { projectSessionLog, type SessionLogObservation, type SessionLogConsequence, } from './projection.ts';
export { projectSessionEntries, digestSessionEntries } from './entries-interpretation.ts';
export { digestSessionLog, executionReadThrough } from './log-interpretation.ts';
export { decideControlConsequences, type SessionControlDecisionInput, type SessionControlEvidence, type SessionControlOrigin, type SessionControlRecordEvidence, type SessionControlSettlement, type SessionControlStage, } from './control-normalization.ts';
export { isDeferredFact, type SessionFactKind } from './history-values.ts';
export type { ResidentAdoption, ResidentSegment, ResidentSegmentSource, RunExecution, ContextScopeBinding, } from './values.ts';
export { RUNTIME_CONTEXT_EVIDENCE_OWNER } from './values.ts';
export { INITIALIZATION_PROTOCOL, initializationCommandInput, recordedInput, } from './initialization-schema.ts';
export type { InitialAdoption, InitializationAdoption, InitializationGuardFacts, InitializationGuardResult, InitializationConsequence, InitializationState, InitializationFactReference, } from './initialization-schema.ts';
export { initializationRegistrationCommit } from './initialization-plan.ts';
export type { InitializationPlanItem } from './initialization-plan.ts';
export type { InitializationRegistration } from './initialization-registration.ts';
export type { InitializationRequirement } from './initialization-requirements.ts';
export type { SessionLogRoot, SessionHistoryIndex, InputAdmissionBoundary, InputAdmissionMember, ExecutionHistoryBoundary, SettledExecution, SessionFactBoundary, SessionBatchRecord, SessionAttemptRecord, SessionTakenRecord, SessionHistoryReads, SessionInputScope, InputAdmissionPage, SessionInputAdmission, SessionExecutionPrefix, SessionPrefixFact, SessionUninterpretedCall, } from './history-values.ts';
export { uninterpretedCalls } from './uninterpreted-calls.ts';
export { boundConsumptions, committedBindings, withoutCommitted } from './committed-bindings.ts';
export type { CommittedBinding } from './committed-bindings.ts';
export type { SessionCallRegistration, SessionCallRecord, SessionCallWait } from './call-values.ts';
export { bindingOf, boundCall, callKeysIn, callKeysOutside, callWithLate, lendCalls, inBackground, type SessionCallBinding, type SessionCall, type SessionCallKeys, type SessionLateCallFact, type SettledCallLookup, } from './call-settlement.ts';
export { readCallRegistration } from './call-registration.ts';
export type { CallRegistrationView } from './call-registration.ts';
export { readRunBoundary } from './run-boundary.ts';
export type { RunBoundaryView } from './run-boundary.ts';
export type { SessionWorkEntryIndex, SessionCallEntryReferences, SessionControlEntryReferences, } from './work-entry-values.ts';
export { mutationAccessRequest, readAccessRequest, type SessionAccessCheck, type SessionAccessDecision, type SessionAccessOperation, type SessionAccessRequest, type SessionAccessTarget, type SessionCheckedAccess, type SessionDelegatedTransactions, type SessionReadAccessOperation, } from './access.ts';
export { DEFAULT_SESSION_INTAKE_LIMITS, sessionIntakeLimits, sessionInputBytes, judgeSessionIntake, MAX_RIDING_INPUTS, pendingIntakeCount, inputsToDeliver, runStartInputs, wakingInputs, heldBack, } from './intake.ts';
export { deliveryReads } from './decide-delivery.ts';
export { INTAKE_ACCESS_VERDICT_ABSENT, MAX_INPUT_SAID_BYTES } from './decide-intake.ts';
export { archiveCollapse, backgroundCalls, controlAnswer, controlRoutes, type ArchiveCollapse, type ControlRoutes, type DirectCallControl, } from './call-control.ts';
export { backgroundInputId, judgeBackgroundOutcome, type BackgroundOutcomeJudgment, } from './background-outcome.ts';
export type { SessionIntakeLimits } from './intake.ts';
export { INTAKE_BUDGET_REQUIRED, INTAKE_GUARD_OWNER, admitDerived, admitDerivedOf, admitSource, createInputSourceRegistry, inputSourceName, commandInput, prepareEntriesTerms, prepareIntakeTerms, prepareLogTerms, budgetTermsOf, commitWithinBudget, withIntakeTerms, intakeTermsOf, parseInputSourceName, checkedDeclaration, type AdmittedSource, type DerivedAdmission, type DerivedInputKind, type InputSourceDeclaration, type InputSourceLookup, type InputSourceName, type InputSourceRegistry, type InputSources, type IntakeBasis, type IntakeAccessVerdict, type IntakeSubject, type SourceTerms, type IntakeTerms, type SessionDerivedInputs, type SessionIntakeBudget, type BudgetTerms, type SourceAdmission, type SourceRefusal, } from './input-sources.ts';
export type { TodoItem, VisibleTodoItem, TodoMutationReceipt, TodoPageCursor, TodoPage, SessionTodos, } from './todos.ts';
export type { SessionPermissionAssignment, SessionPermissions, SessionPermissionChangeBasis, SessionPermissionWriteQualification, } from './permission-values.ts';
export { rebuildSessionPermissions, type SessionPermissionHistory } from './permission-history.ts';
export { backgroundCallView, forwardedCallView, shortCallId } from './background-calls.ts';
export type { BackgroundCallLabel, BackgroundCallResolution, BackgroundCallRecord, BackgroundCallSource, BackgroundCallState, ForwardedCall, BackgroundCallStatus, BackgroundCallStop, BackgroundCallView, OpenedIn, StopInitiator, StopView, } from './background-calls.ts';
export { compactionContextForView, isAcceptedInputRecord } from './model-view.ts';
export { forkPointBefore, forkPointText, judgeForkPoint, ownPositionAfter, parseForkPoint, type ForkFacts, type ForkPoint, type ForkPointJudgment, type SessionFork, } from './fork.ts';
export { FORK_SETTLED_WINDOW, forkPointAtEnd, forkRowOf, settledAt, type ForkRow, } from './fork-settled.ts';
export { sourceRequestIdentities, type SourceRequest, type SourceRequestIdentities, } from './source-requests.ts';
export { INPUT_FATE_KINDS, foldInputFate, type InputFate } from './input-fate.ts';
export { SESSION_READINGS, movedReadings, type SessionReading } from './moved-readings.ts';
export { PENDING_PAGE_LIMIT, PENDING_PREVIEW_CHARS, inputFateOfRows, pendingAcceptances, pendingInputOf, pendingPageOf, previewOf, waitingCalls, type PendingInput, type PendingPage, type WaitingCall, } from './intake-reads.ts';
export { checkedProcessor, createBeforeIntakeRegistry, judgeIntakeBlocks, bringsOrigin, keepsTheWords, originalContent, screenInput, type BeforeIntakeRegistry, type IntakeBlockRefusal, type IntakeProcessor, type IntakeScreening, type IntakeVerdict, type Screened, } from './before-intake.ts';
export { projectModelMessage } from './model-projection.ts';
export { DELIVERED_PROVENANCE, wasDelivered, placedProvenance, summarizeModelProvenance, projectModelProvenance, UNKNOWN_MODEL_PROVENANCE, } from './model-provenance.ts';
export { originalModelRows } from './model-originals.ts';
export { MENTION_LIMITS, type CheckMention, type HeldMention, type MentionedFile, type Mention, type MentionCheck, type MentionChecks, mentionProblem, type MentionRefusal, type MentionSpan, type MentionText, quotedName, settleMentions, type SettledMentions, } from './mentions.ts';
export type { AtHand, MentionName, MentionPlace, MentionsAsked, MentionSearch, MentionThing, SourceAnswer, ThingsFound, UnattachedThing, WorkspaceNamed, } from './mention-search.ts';
export { checkedResolver, createUtteranceResolverRegistry, type OperationAsked, type OperationRequest, type PointedAt, type Resolution, type SenderView, type Utterance, type UtteranceResolver, type UtteranceResolverRegistry, } from './utterance-resolver.ts';
export { heardPlaceOf, OTHERS_CHANGED_EVIDENCE_OWNER, type ChangedBy, type HeardChange, type HeardFile, type HeardLanding, type HeardPlace, type OthersChanges, } from './others-changes.ts';
export { othersChangedInput } from './others-changed-input.ts';
export { lastKnownOf, type ToldMark } from './told-files.ts';
export { touchedSince, type FileMark, type FileTouch, type SessionFileTouches, type TouchedFile, } from './touched-files.ts';
```

## 声明文件 `initialization-parse.d.ts`

```ts
import { type JsonValue } from '@omne-harness/json-text';
import type { Adoption, DurableEvidence } from './identity.ts';
import type { SessionOperationId } from './identity.ts';
import type { ContextMaterial, InitializationResult } from './values.ts';
export declare class InitializationInvalid extends Error {
}
export declare class OtherInitialAdoption extends Error {
    readonly operation: SessionOperationId;
    constructor(operation: SessionOperationId);
}
export declare function object(value: unknown, keys: readonly string[]): Record<string, unknown>;
export declare function text(value: unknown): string;
export declare function list<T>(value: unknown, parse: (item: unknown) => T): readonly T[];
export declare function adoption(value: unknown): Adoption;
export declare function evidence(value: unknown): DurableEvidence;
export declare function json(value: unknown): JsonValue;
export declare function material(value: unknown): ContextMaterial;
export declare function result(value: unknown): InitializationResult;
```

## 声明文件 `initialization-plan.d.ts`

```ts
import { type TenantId } from '@omne-harness/legal-identity';
import { type JsonValue } from '@omne-harness/json-text';
import type { SessionId, SessionOperationId } from './identity.ts';
import type { SessionCreation } from './values.ts';
import type { InitializationPlanItem } from './values.ts';
export type { InitializationPlanItem } from './values.ts';
export declare function canonicalInitializationValue(value: unknown): unknown;
export declare const sameInitializationValue: (left: unknown, right: unknown) => boolean;
export declare const initializationKey: (item: Readonly<{
    owner: string;
    item: string;
}>) => string;
export declare function planItem(value: unknown): InitializationPlanItem;
export declare function tenantText(tenant: TenantId): string;
export declare function withoutRead<P extends Pick<SessionCreation, 'attached'>>(place: P): Omit<P, "attached">;
export declare function creationInput(creation: Pick<SessionCreation, 'workspace' | 'attached'>): JsonValue;
export declare function initializationRegistrationCommit(input: Readonly<{
    tenant: TenantId;
    session: SessionId;
    createOperation: SessionOperationId;
    owner: string;
    item: string;
}>): string;
export declare function initializationPlan(creation: SessionCreation): readonly InitializationPlanItem[];
```

## 声明文件 `initialization-registration.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
import type { TenantId } from '@omne-harness/legal-identity';
import type { SessionId, SessionOperationId } from './identity.ts';
import { type InitializationPlanItem } from './initialization-plan.ts';
import type { InitializationRegistration } from './values.ts';
export type { InitializationRegistration } from './values.ts';
export declare function registration(value: unknown): InitializationRegistration;
export declare function registrationInput(value: JsonValue): Pick<InitializationRegistration, 'need' | 'binding' | 'parameters'>;
export declare function validateRegistrationBinding(decision: InitializationRegistration, plan: InitializationPlanItem, binding: Readonly<{
    tenant: TenantId;
    session: SessionId;
    createOperation: SessionOperationId;
}>): void;
```

## 声明文件 `initialization-requirements.d.ts`

```ts
import type { InitializationPlanItem } from './initialization-plan.ts';
import type { InitializationRequirement } from './values.ts';
export type { InitializationRequirement } from './values.ts';
export declare function requirements(value: unknown): readonly InitializationRequirement[];
export declare function validateRequirementPlan(values: readonly InitializationRequirement[], plan: readonly InitializationPlanItem[]): void;
```

## 声明文件 `initialization-schema.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
import type { InitializationAdoption, InitialAdoption, InitializationConsequence, InitializationGuardResult, InitializationGuardFacts } from './values.ts';
import type { Adoption } from './identity.ts';
import type { GuardCommand, SessionCommand } from './ports.ts';
export declare const INITIALIZATION_PROTOCOL: Adoption;
export type { InitializationAdoption, InitialAdoption, InitializationConsequence, InitializationGuardResult, InitializationGuardFacts, InitializationFactReference, } from './values.ts';
export declare function adoptionMaterial(value: unknown, initial: true): InitialAdoption;
export declare function adoptionMaterial(value: unknown, initial: false): InitializationAdoption;
export declare function consequence(value: unknown): InitializationConsequence | null;
export declare function guardResult(value: unknown): InitializationGuardResult;
export declare function parseInitializationFacts(guard: GuardCommand): InitializationGuardFacts;
export declare function recordedInput<I extends object>(input: I): Omit<I, 'loopGraph'>;
export declare function initializationCommandInput(command: Extract<SessionCommand, {
    kind: 'create' | 'completeInitialization';
}>): JsonValue;
export type { InitializationResultRecord, InitializationState } from './values.ts';
```

## 声明文件 `initialization-validation.d.ts`

```ts
import type { GuardCommand, SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
import { type InitializationPlanItem } from './initialization-plan.ts';
import { type InitialAdoption, type InitializationAdoption, type InitializationGuardFacts, type InitializationGuardResult } from './initialization-schema.ts';
export declare function validateAdoption(value: InitializationAdoption, original: Pick<InitialAdoption, 'definitionName' | 'adopted'>): void;
export declare function initializationGuard(previous: WorkSnapshot | null, command: Extract<SessionCommand, {
    kind: 'create' | 'completeInitialization';
}>, guards: readonly GuardCommand[]): InitializationGuardFacts;
export declare function validateResult(value: InitializationGuardResult, plan: InitializationPlanItem): void;
```

## 声明文件 `input-fate.d.ts`

```ts
import type { SessionEntry, SessionEntryKind } from './entries.ts';
import type { InputId, RunId } from './identity.ts';
import type { Attendance, RunTerminal } from './values.ts';
export type InputFate = Readonly<{
    kind: 'pending';
    returnedFrom: RunId | null;
}> | Readonly<{
    kind: 'taken';
    run: RunId;
}> | Readonly<{
    kind: 'answered';
    run: RunId;
    terminal: 'active' | Concluded;
}> | Readonly<{
    kind: 'settled';
    by: 'cancelled' | 'archived' | 'frozen';
    run: RunId | null;
}> | Readonly<{
    kind: 'refused';
    reason: string;
}>;
type Concluded = Exclude<RunTerminal['outcome'], 'handed-off'>;
export declare const INPUT_FATE_KINDS: readonly SessionEntryKind[];
export type FateEntry = Exclude<SessionEntry, {
    kind: 'message.delivered' | 'message.assistant';
}> | Readonly<{
    kind: 'message.assistant';
}> | Readonly<{
    kind: 'message.delivered';
    input: InputId;
}>;
export declare function foldInputFate(asked: InputId, entries: Iterable<FateEntry>, attendance: Attendance): InputFate | null;
export {};
```

## 声明文件 `input-leases.d.ts`

```ts
import type { SessionEntry, SessionEntryKind } from './entries.ts';
import type { InputId, RunId } from './identity.ts';
import type { RunTerminal, WorkSnapshot } from './values.ts';
type Inputs = readonly InputId[];
export type Bracket = Readonly<Record<'pending' | 'taken' | 'unanswered' | 'tail', Inputs>>;
type Told = 'message.delivered' | 'run.batch-taken' | 'run.started' | 'intake.handed-over';
type BracketEntry = Readonly<{
    kind: 'message.delivered';
    input: InputId;
}> | Extract<SessionEntry, {
    kind: Exclude<Told, 'message.delivered'>;
}> | Readonly<{
    kind: Exclude<SessionEntryKind, Told>;
}>;
export declare function bracketAfter(at: Bracket, entry: BracketEntry, active: RunId | null): Bracket;
export declare const untaken: ({ pending, taken }: Pick<WorkSnapshot, 'pending' | 'taken'>) => Inputs;
export declare function pendingAfterTerminal(snapshot: Pick<WorkSnapshot, 'pending' | 'taken' | 'unanswered' | 'ridingInputs'>, initial: Inputs, outcome: RunTerminal['outcome']): Inputs;
export {};
```

## 声明文件 `input-sources.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import type { Outcome } from '@omne-harness/operation-result';
import type { SessionFailure } from './faces.ts';
import { type SessionIntakeLimits } from './intake.ts';
import type { GuardCommand, SessionCommand } from './ports.ts';
import type { RoutedInput } from './values.ts';
export type InputSourceName = string & {
    readonly __inputSource: unique symbol;
};
export declare function parseInputSourceName(text: unknown): InputSourceName | null;
export declare function inputSourceName(text: string): InputSourceName;
export type InputSourceDeclaration = Readonly<{
    name: InputSourceName;
    label: string;
    accepts: Readonly<{
        subject: 'member';
    }> | Readonly<{
        subject: 'system';
        component: string;
        screened: boolean;
    }>;
    wake: 'always' | 'never' | 'as-requested';
    rides?: true;
}>;
export type IntakeSubject = Readonly<{
    kind: 'member';
    actor?: string;
}> | Readonly<{
    kind: 'system';
    component: string;
}>;
export type IntakeAccessVerdict = Readonly<{
    access: 'allowed';
    subject: IntakeSubject | null;
}>;
export type AdmittedSource = Readonly<{
    name: InputSourceName;
    label: string;
    role: 'user' | 'system_reminder';
    wakes: boolean;
    entry: 'login' | 'trusted';
    countsTowardCapacity: boolean;
    rides?: true;
}>;
export type SourceRefusal = 'subject-not-accepted' | 'wake-flag-not-allowed';
export type SourceAdmission = Readonly<{
    kind: 'admitted';
    source: AdmittedSource;
    parse: boolean;
    screened: boolean;
}> | Readonly<{
    kind: 'refused';
    reason: SourceRefusal;
}>;
export declare function admitSource(declaration: InputSourceDeclaration, subject: IntakeSubject, request: Readonly<{
    wake?: boolean;
}>): SourceAdmission;
export type InputSourceLookup = Readonly<{
    kind: 'registered';
    declaration: InputSourceDeclaration;
}> | Readonly<{
    kind: 'absent';
}>;
export interface InputSources {
    lookup(name: InputSourceName, tenant: TenantId): InputSourceLookup;
    official(name: InputSourceName): InputSourceLookup;
}
export type InputSourceRegistry = InputSources & Readonly<{
    register(declaration: InputSourceDeclaration): () => void;
}>;
export declare function checkedDeclaration(declaration: InputSourceDeclaration): InputSourceDeclaration;
export declare function createInputSourceRegistry(): InputSourceRegistry;
export type DerivedInputKind = 'background-outcome' | 'background-stop' | 'live-call' | 'live-trace' | 'compaction-request' | 'others-changed' | 'goes-on';
export type DerivedAdmission = Readonly<{
    declaration: InputSourceDeclaration;
    subject: IntakeSubject;
}>;
export interface SessionDerivedInputs {
    admission(kind: DerivedInputKind): DerivedAdmission | null;
}
export type SourceTerms = Readonly<{
    kind: 'admitted';
    source: AdmittedSource;
    spoken?: true;
}> | Readonly<{
    kind: 'refused';
    reason: SourceRefusal;
}> | Readonly<{
    kind: 'unavailable';
    reason: 'source-absent' | 'subject-absent';
}>;
export type BudgetTerms = Readonly<{
    kind: 'given';
    limits: SessionIntakeLimits;
}> | Readonly<{
    kind: 'unavailable';
}> | Readonly<{
    kind: 'deferred';
}>;
export interface SessionIntakeBudget {
    read(tenant: TenantId): Promise<SessionIntakeLimits | null>;
}
export type IntakeTerms = Readonly<{
    source?: SourceTerms;
    budget?: BudgetTerms;
    derived?: Readonly<Partial<Record<DerivedInputKind, DerivedAdmission>>>;
    verdict?: IntakeAccessVerdict;
}>;
export declare const INTAKE_GUARD_OWNER = "session-intake";
export declare const INTAKE_BUDGET_REQUIRED = "the answer depends on the intake budget of the tenant";
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export declare function commandInput(command: SessionCommand): Ordinary | null;
export type IntakeBasis = Readonly<{
    subject: IntakeSubject | undefined;
    sources: InputSources | null;
    derived: SessionDerivedInputs | null;
    budget?: BudgetTerms | undefined;
    access?: 'allowed';
}>;
export declare function budgetTermsOf(budget: SessionIntakeBudget | null | undefined, command: SessionCommand): Promise<BudgetTerms | undefined>;
type Attempt<R> = (budget: BudgetTerms | undefined) => Promise<Outcome<R, SessionFailure>>;
export declare function commitWithinBudget<R>(budget: SessionIntakeBudget | null | undefined, command: SessionCommand, attempt: Attempt<R>): Promise<Outcome<R, SessionFailure>>;
export declare function prepareIntakeTerms(command: SessionCommand, basis: IntakeBasis): IntakeTerms | null;
export declare function prepareLogTerms({ consequences, }: Readonly<{
    consequences: readonly Readonly<{
        kind: string;
        outcome?: string;
    }>[];
}>, derived: SessionDerivedInputs | null): IntakeTerms['derived'];
export declare function prepareEntriesTerms(derived: SessionDerivedInputs | null): IntakeTerms['derived'];
export declare function withIntakeTerms(guards: readonly GuardCommand[], terms: IntakeTerms | null): readonly GuardCommand[];
export declare function intakeTermsOf(guards: readonly GuardCommand[]): IntakeTerms | null;
export declare function admitDerivedOf(derived: IntakeTerms['derived'], kind: DerivedInputKind, request: Readonly<{
    wake?: boolean;
}>): AdmittedSource | null;
export declare function admitDerived(admission: DerivedAdmission | undefined, request: Readonly<{
    wake?: boolean;
}>): AdmittedSource | null;
export declare const noTerms: (what: string) => Extract<SessionFailure, {
    kind: 'unavailable';
}>;
export {};
```

## 声明文件 `intake-reads.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { HistoryEntry } from './faces.ts';
import type { DurableEvidence, EntryId, InputId, RunId } from './identity.ts';
import { type InputFate } from './input-fate.ts';
import type { AdmittedSource } from './input-sources.ts';
import type { Attendance, RoutedInput, WorkSnapshot } from './values.ts';
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export type PendingInput = Readonly<{
    input: InputId;
    position: EntryId;
    source: Pick<AdmittedSource, 'name' | 'label'>;
    role: AdmittedSource['role'];
    wakes: boolean;
    preview: string;
}>;
export type PendingPage = Readonly<{
    inputs: readonly PendingInput[];
    next: EntryId | null;
}>;
export type WaitingCall = Readonly<{
    card: DurableEvidence;
    action: string | null;
    passage: string;
    position: string;
    run: RunId | null;
}>;
export declare const PENDING_PREVIEW_CHARS = 160;
export declare const PENDING_PAGE_LIMIT = 100;
export declare function waitingCalls(snapshot: WorkSnapshot): readonly WaitingCall[];
export declare function previewOf(message: Message): string;
type Accepted = Readonly<{
    position: EntryId;
    source: AdmittedSource;
    said?: unknown;
}>;
export declare function pendingAcceptances(rows: Iterable<HistoryEntry>): ReadonlyMap<InputId, Accepted> | null;
export declare function pendingInputOf(stored: Ordinary, accepted: Readonly<{
    position: EntryId;
    source: AdmittedSource;
}>): PendingInput;
export declare function pendingPageOf(inputs: readonly PendingInput[], after: EntryId | null, limit: number): PendingPage;
export declare function inputFateOfRows(input: InputId, rows: Iterable<HistoryEntry>, attendance: Attendance): Readonly<{
    fate: InputFate | null;
}> | 'unreadable';
export {};
```

## 声明文件 `intake.d.ts`

```ts
import type { SessionFailure } from './faces.ts';
import type { InputId } from './identity.ts';
import type { RoutedInput, WorkSnapshot } from './values.ts';
export type SessionIntakeLimits = Readonly<{
    maxPendingInputs: number;
    maxInputBytes: number;
}>;
export declare const DEFAULT_SESSION_INTAKE_LIMITS: SessionIntakeLimits;
export declare const MAX_RIDING_INPUTS = 1000;
export declare function sessionIntakeLimits(value?: SessionIntakeLimits): SessionIntakeLimits;
export declare function sessionInputBytes(value: Extract<RoutedInput, {
    kind: 'ordinary';
}>): number;
export declare function judgeSessionIntake(pending: number, value: Extract<RoutedInput, {
    kind: 'ordinary';
}>, limits: SessionIntakeLimits): Extract<SessionFailure, {
    kind: 'limited';
}> | null;
export declare function pendingIntakeCount(snapshot: Pick<WorkSnapshot, 'pending' | 'handed' | 'uncountedInputs'>): number;
export declare function judgeRiding({ pending, ridingInputs, }: Pick<WorkSnapshot, 'pending' | 'ridingInputs'>): Extract<SessionFailure, {
    kind: 'limited';
}> | null;
export declare function inputsToDeliver(snapshot: Pick<WorkSnapshot, 'deliveredTail'>, ordered: readonly InputId[]): readonly InputId[];
export declare function runStartInputs(snapshot: Pick<WorkSnapshot, 'pending' | 'quietInputs' | 'deferredInputs'> | null | undefined): readonly InputId[];
export declare function wakingInputs(snapshot: Pick<WorkSnapshot, 'pending' | 'quietInputs' | 'deferredInputs'>): readonly InputId[];
export declare function heldBack(snapshot: Pick<WorkSnapshot, 'deferredInputs'>): ReadonlySet<InputId>;
```

## 声明文件 `interpretation-values.d.ts`

```ts
import type { DurableEvidence, RunId, SessionAccess, SessionOperationId } from './identity.ts';
import type { Message } from '@omne-harness/message';
import type { ProducerFact } from './faces.ts';
import type { ProducerRef } from './values.ts';
import type { BackgroundCallLabel, BackgroundCallSource } from './background-calls.ts';
import type { SessionLogObservation } from './projection.ts';
import type { LiveFrameFact } from './live-fold.ts';
export type SessionEntriesChannel = 'model-received' | 'tool-received';
export type SessionEntriesBoundary = Readonly<{
    execution: string;
    channel: SessionEntriesChannel;
    revision: string;
    executionEvidence: DurableEvidence;
    count: string;
}>;
export type SessionEntriesInterpretation = Extract<ProducerFact, {
    kind: 'execution' | 'account';
}> | Readonly<{
    kind: 'backgrounded';
    producer: ProducerRef;
    source: DurableEvidence;
    label: BackgroundCallLabel;
    how: BackgroundCallSource;
}> | Readonly<{
    kind: 'background-outcome';
    producer: ProducerRef;
    result: string;
    ended: string;
    reminder: Message;
    brief?: string;
    source: DurableEvidence;
    awaitedBy?: string;
}> | Readonly<{
    kind: 'live-heard';
    producer: ProducerRef;
    at: string;
    said: unknown;
    frame: LiveFrameFact;
    reminder: Message;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'observed';
}>;
export type SessionEntriesItem = Readonly<{
    ordinal: string;
    key: string;
    fact: DurableEvidence;
    interpretation: readonly SessionEntriesInterpretation[];
}>;
export type SessionEntriesObservation = Omit<SessionAccess<never>, 'principal'> & Readonly<{
    run: RunId;
    execution: string;
    channel: SessionEntriesChannel;
    operation: SessionOperationId;
    after: string;
    through: string;
    position: string;
    boundary: SessionEntriesBoundary;
    items: readonly SessionEntriesItem[];
}>;
export type SessionEntriesProgress = Readonly<{
    run: RunId;
    execution: string;
    channel: SessionEntriesChannel;
    through: string;
    position: string;
    interpreted: DurableEvidence;
}>;
export type SessionEntriesStart = Readonly<{
    kind: 'initial';
}> | Readonly<{
    kind: 'saved';
    progress: SessionEntriesProgress;
}>;
export type SessionEntriesReceipt = Readonly<{
    operation: SessionOperationId;
    through: string;
    interpreted: DurableEvidence;
}>;
export type SessionLogCommitObservation = SessionLogObservation & Readonly<{
    operation: SessionOperationId;
    executionEvidence: DurableEvidence;
}>;
export type SessionLogReceipt = Readonly<{
    operation: SessionOperationId;
    execution: string;
    readThrough: string;
    interpreted: DurableEvidence;
    recovered: boolean;
}>;
```

## 声明文件 `judge-selected.d.ts`

```ts
import { type WorkspaceId } from '@omne-harness/legal-identity';
import type { Decision } from './judgments.ts';
import type { AttachedWorkspace, SelectedDrb, WorkspaceAttachment } from './values.ts';
type Selected = Readonly<{
    workspace: WorkspaceId | null;
    drb?: SelectedDrb | undefined;
    emptied?: true | undefined;
    attached?: readonly AttachedWorkspace[] | undefined;
}>;
type Paths = Readonly<{
    workspace: string;
    attachment: string;
    drb: string;
    none: string;
}>;
export declare function judgeSelected(selected: Selected, attachment: WorkspaceAttachment | null | undefined, path: Paths): Decision | null;
export {};
```

## 声明文件 `judgments.d.ts`

```ts
import type { SessionPermissionChangeBasis } from './permission-values.ts';
import { type SessionIntakeLimits } from './intake.ts';
import type { IntakeTerms } from './input-sources.ts';
import type { TakeBackFacts } from './take-back.ts';
import type { CompactionContext, Message } from '@omne-harness/message';
import type { AdvanceRef, InitialBatch, InputId, RunId, SessionId, SessionOperationId, SessionRevision } from './identity.ts';
import type { AutoArchivePolicy, BoundedClose, ControlIntent, IdleCoverage, IdleObservation, Participation, ProducerRef, RecoveryTask, RoutedInput, RunTerminal, SessionWaiting, Waiting, WorkSnapshot } from './values.ts';
import type { CommitReceipt, EntryClass, HistoryEntry, SessionFailure } from './faces.ts';
import type { GuardCommand, MutationName, SessionCommand } from './ports.ts';
import type { ConsumptionId, DurableEvidence } from './identity.ts';
import type { SessionHistoryReads } from './history-values.ts';
import type { SessionCallWait } from './call-values.ts';
import { type SessionCall, type SessionLateCallFact } from './call-settlement.ts';
import type { SessionCallLookup, SessionCallTerminal, SessionControlAnswer, SessionRunLookup } from './control-values.ts';
import type { SessionEntriesChannel } from './interpretation-values.ts';
export type AdvanceJudgment = Readonly<{
    kind: 'ok';
}> | Readonly<{
    kind: 'stale-advance';
    current: AdvanceRef | null;
}> | Readonly<{
    kind: 'changed';
    revision: SessionRevision;
}> | Readonly<{
    kind: 'terminal';
    terminal: RunTerminal;
}> | Readonly<{
    kind: 'archived';
}>;
export type AdvanceClaim = Readonly<{
    kind: 'attempt';
    advance: AdvanceRef;
    expected: SessionRevision;
}> | Readonly<{
    kind: 'bounded';
    run: RunId;
    expected: SessionRevision;
    basis: BoundedClose;
}> | Readonly<{
    kind: 'participation';
    execution: string;
    joint: Participation['joint'];
}>;
export type RouteJudgment = Readonly<{
    kind: 'queue';
    destination: 'current-run' | 'next-run';
}> | Readonly<{
    kind: 'card';
    destination: DurableEvidence;
}> | Readonly<{
    kind: 'business';
    owner: string;
}> | Readonly<{
    kind: 'rejected';
    reason: 'archived' | 'frozen' | 'invalid';
}>;
export type RunStartJudgment = Readonly<{
    kind: 'eligible';
    initial: InitialBatch;
}> | Readonly<{
    kind: 'not-ready' | 'archived' | 'frozen' | 'run-active' | 'awaiting-person' | 'no-input' | 'login-required';
}>;
export type OpenWork = Readonly<{
    unassociatedWaiting?: readonly SessionCallWait[];
    unsettledControls?: readonly SessionOperationId[];
    pending: readonly InputId[];
    handed: readonly InputId[];
    taken: readonly InputId[];
    waiting: readonly Waiting[];
    backgroundPlaceholders: readonly ConsumptionId[];
    unresolved: readonly SessionOperationId[];
    unreadEvents: readonly Readonly<{
        execution: string;
        after: string;
    }>[];
}>;
export type CompletionJudgment = Readonly<{
    kind: 'allowed';
}> | Readonly<{
    kind: 'blocked';
    pendingInputs: readonly InputId[];
}> | Readonly<{
    kind: 'cancelled';
    terminal: RunTerminal;
}> | Readonly<{
    kind: 'terminal';
    terminal: RunTerminal;
}>;
export type ControlScope = Readonly<{
    kind: 'scope';
    unassociatedWaiting?: readonly SessionCallWait[];
    producers: readonly ProducerRef[];
    revokes: readonly ('advance' | 'pending' | 'delivery')[];
    cancelsRun: RunId | null;
    cascade: readonly RecoveryTask[];
    scopeRelease: boolean;
    drops?: InputId;
}> | Readonly<{
    kind: 'terminal';
    terminal: RunTerminal;
}> | Readonly<{
    kind: 'invalid';
    reason: string;
}>;
export type IdleJudgment = Readonly<{
    kind: 'due' | 'not-due' | 'exempt' | 'disabled';
}> | Readonly<{
    kind: 'unavailable';
    reason: string;
}>;
export type OperationJudgment = Readonly<{
    kind: 'new';
}> | Readonly<{
    kind: 'recovered';
    receipt: CommitReceipt;
}> | Readonly<{
    kind: 'conflict';
    operation: SessionOperationId;
}>;
export type OperationRecord = Readonly<{
    operation: SessionOperationId;
    digest: string;
    receipt: CommitReceipt;
}>;
export type CommittedBatch = Readonly<{
    revision: SessionRevision;
    entries: readonly HistoryEntry[];
}>;
export type ReduceResult = Readonly<{
    kind: 'reduced';
    snapshot: WorkSnapshot;
    settled: readonly SessionCall[];
    late: readonly SessionLateCallFact[];
}> | Readonly<{
    kind: 'quarantined';
    diagnostic: string;
}>;
export type EncodedEntry = Omit<HistoryEntry, 'id' | 'revision'>;
export type Decision = Readonly<{
    kind: 'entries';
    entries: readonly EncodedEntry[];
    withdrawal?: Pick<IngressFacts, 'admitted'>;
    progress?: Readonly<{
        run: RunId;
        execution: string;
        channel: SessionEntriesChannel;
        through: string;
    }>;
    interpreted?: readonly Readonly<{
        ordinal: string;
        key: string;
    }>[];
    admitted?: readonly Extract<RoutedInput, {
        kind: 'ordinary';
    }>[];
}> | Readonly<{
    kind: 'control-answer';
    answer: SessionControlAnswer<RunTerminal | SessionCallTerminal>;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'recovered';
    receipt: CommitReceipt;
}> | Readonly<{
    kind: 'rejected';
    failure: SessionFailure;
}>;
export type IngressFacts = Readonly<{
    withdrawn: boolean;
    admitted: CommitReceipt | null;
}>;
export type DecideReads = Readonly<{
    ingress?: IngressFacts;
    takeBack?: TakeBackFacts | null;
    permissionChange?: SessionPermissionChangeBasis;
    intakeLimits?: SessionIntakeLimits;
    history?: SessionHistoryReads;
    compaction: CompactionContext | null;
    compactionEpoch?: string;
    related?: import('./standing.ts').RelatedSession | null;
    fork?: import('./fork.ts').ForkFacts;
    idleObservation?: IdleObservation;
    idleCoverage?: IdleCoverage;
    frozenReceipt?: CommitReceipt;
    initializationReceipts?: readonly CommitReceipt[];
    calls?: readonly SessionCallLookup[];
    runs?: readonly SessionRunLookup[];
    intake?: IntakeTerms;
    delivered?: readonly Readonly<{
        input: InputId;
        message: Message;
    }>[];
    callAnswer?: import('./answered-call.ts').CallAnswer | null;
}>;
export declare const OFF_PATH_DIAGNOSTIC = "not on the M2 first tenant path; the judgment lands with #756 (S-1b)";
export declare const OFF_PATH_FAILURE: Extract<SessionFailure, {
    kind: 'unavailable';
}>;
export declare function expectedRevision(snapshot: Pick<WorkSnapshot, 'run' | 'revision'>, kind: MutationName): SessionRevision;
export declare function expectedHolds(snapshot: Pick<WorkSnapshot, 'run' | 'revision'>, kind: MutationName, expected: SessionRevision): boolean;
export declare function judgeAdvance(snapshot: Pick<WorkSnapshot, 'lifecycle' | 'run' | 'revision'>, claim: AdvanceClaim): AdvanceJudgment;
export declare function routeInput(snapshot: WorkSnapshot, input: RoutedInput): RouteJudgment;
type RunStartBar = 'archived' | 'frozen' | 'not-ready' | 'run-active' | 'awaiting-person';
export declare function runStartBar(snapshot: Pick<WorkSnapshot, 'lifecycle' | 'frozen' | 'run' | 'awaitingPerson'>): RunStartBar | null;
export declare function judgeRunStart(snapshot: WorkSnapshot, _entry: EntryClass): RunStartJudgment;
export declare function judgeWaiting(snapshot: WorkSnapshot): SessionWaiting | null;
export declare function judgeRetryRun(snapshot: WorkSnapshot, run: RunId): 'archived' | 'frozen' | 'not-found' | 'nothing-pending' | null;
export declare function openWork(snapshot: WorkSnapshot): OpenWork;
export declare function judgeCompletion(snapshot: WorkSnapshot, execution: string, conclusion?: 'complete' | 'failed' | 'cancelled'): CompletionJudgment;
export declare function resolveControlScope(snapshot: WorkSnapshot, intent: ControlIntent): ControlScope;
export declare function resolveCascade(snapshot: WorkSnapshot, children: readonly SessionId[]): readonly RecoveryTask[];
export declare function judgeIdle(snapshot: WorkSnapshot, input: Readonly<{
    observation: IdleObservation;
    policy: AutoArchivePolicy;
    coverage: IdleCoverage;
}>): IdleJudgment;
export declare function resolveOperation(record: OperationRecord | null, operation: SessionOperationId, digest: string): OperationJudgment;
export type { GuardCommand, SessionCommand };
export declare const cancelEstablished: (snapshot: Pick<WorkSnapshot, 'controls'>, run: string) => boolean;
export declare function reloadRefusal(snapshot: Pick<WorkSnapshot, 'controls' | 'frozen' | 'run' | 'revision'>, run: string, expected: SessionRevision): SessionFailure | null;
```

## 声明文件 `kept-declarations.d.ts`

```ts
import type { DeclarationChange, WorkSnapshot } from './values.ts';
type Recorded = NonNullable<WorkSnapshot['contextRecords']>[number];
export declare const keptChanges: (changes: readonly DeclarationChange[]) => readonly DeclarationChange[];
export declare const keptRecords: (records: readonly Recorded[]) => readonly Recorded[];
export {};
```

## 声明文件 `kept-reads.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { CommitReceipt, HistoryEntry } from './faces.ts';
import type { InputId, SessionOperationId } from './identity.ts';
import type { DecideReads } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
type KeptOperation = Readonly<{
    form?: 'control';
    record: Readonly<{
        receipt: CommitReceipt;
    }>;
}>;
export type KeptSession = Readonly<{
    snapshot: WorkSnapshot;
    entries: readonly HistoryEntry[];
    operations: ReadonlyMap<SessionOperationId, KeptOperation>;
    inputs: ReadonlyMap<InputId, Readonly<{
        message: Message;
    }>>;
}>;
export declare function keptReads(command: SessionCommand, kept: KeptSession | undefined): Pick<DecideReads, 'delivered' | 'ingress' | 'takeBack' | 'callAnswer'>;
export {};
```

## 声明文件 `live-fold.d.ts`

```ts
import type { SystemReminderMessage } from '@omne-harness/message';
export type LiveFrameFact = Readonly<{
    call: string;
    kind: 'transcript';
    seq: number;
    who: 'caller' | 'model';
    text: string;
    startMs?: number;
    endMs?: number;
}> | Readonly<{
    call: string;
    kind: 'gap';
    from: number;
    to: number;
}> | Readonly<{
    call: string;
    kind: 'started';
    seq: number;
    at?: string;
}> | Readonly<{
    call: string;
    kind: 'answer' | 'delegation' | 'asleep' | 'awake' | 'command';
    seq: number;
}> | Readonly<{
    call: string;
    kind: 'ended';
    outcome?: 'completed' | 'interrupted' | 'failed';
    reason?: string;
}>;
type Folded = Extract<LiveFrameFact, {
    kind: 'transcript' | 'gap';
}>;
export type LiveFold = Readonly<{
    call: string;
    first: number;
    last: number;
    message: SystemReminderMessage;
}>;
export declare const foldsInto: (frame: LiveFrameFact) => frame is Folded;
export declare function foldLive(frames: readonly LiveFrameFact[]): readonly LiveFold[];
export {};
```

## 声明文件 `live-heard.d.ts`

```ts
import type { SessionCallRecord } from './call-values.ts';
import type { HistoryEntry, SessionFailure } from './faces.ts';
import type { InputId } from './identity.ts';
import { type IntakeTerms } from './input-sources.ts';
import type { SessionEntriesInterpretation } from './interpretation-values.ts';
import type { EncodedEntry } from './judgments.ts';
import type { ProducerRef, RoutedInput, WorkSnapshot } from './values.ts';
export declare const LIVE_CALL_EVIDENCE_OWNER = "model-live-call";
type Heard = Extract<SessionEntriesInterpretation, {
    kind: 'live-heard';
}>;
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export type LiveStep = Readonly<{
    kind: 'entries';
    entries: readonly EncodedEntry[];
    admitted: readonly Ordinary[];
}> | Readonly<{
    kind: 'rejected';
    failure: SessionFailure;
}>;
export declare function liveInputId(producer: ProducerRef, at: string): InputId;
export declare const isLiveInput: (input: string) => boolean;
export declare const isLiveCallOf: (record: SessionCallRecord, execution: string) => boolean;
export declare function decideLive(snapshot: WorkSnapshot, fact: Heard, origin: HistoryEntry['origin'], derived: IntakeTerms['derived']): LiveStep;
export {};
```

## 声明文件 `log-interpretation.d.ts`

```ts
import type { SessionLogCommitObservation } from './interpretation-values.ts';
import type { RunId } from './identity.ts';
import type { WorkSnapshot } from './values.ts';
export declare function digestSessionLog(observation: SessionLogCommitObservation): string;
export declare function executionReadThrough(snapshot: WorkSnapshot, run: RunId, execution: string): string | null;
```

## 声明文件 `loop-selection.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
import type { SessionCreation } from './values.ts';
import type { WorkSnapshot } from './values.ts';
import type { DurableEvidence } from './identity.ts';
export type SessionLoopSelection = Readonly<{
    kind: 'none';
}> | Readonly<{
    kind: 'named';
    name: string;
}> | Readonly<{
    kind: 'graph';
    digest: string;
}>;
type LoopHistory = Pick<WorkSnapshot, 'changes' | 'creation'>;
export declare function loopSelection(snapshot: LoopHistory): SessionLoopSelection;
export declare function runLoopSelection(snapshot: LoopHistory & Pick<WorkSnapshot, 'run'>, run: string): SessionLoopSelection;
export type SessionLoopSelections = Readonly<{
    current: SessionLoopSelection;
    previous: SessionLoopSelection;
}>;
export declare function loopSelections(snapshot: LoopHistory): SessionLoopSelections;
export declare const LOOP_SELECTION_BLOCK = "session.loop-selection";
export type LoopSelectionBlock = Readonly<{
    current: string | null;
    previous: string | null;
}>;
export declare function loopSelectionBlock(snapshot: LoopHistory): LoopSelectionBlock;
export declare function loopSelectionText(selection: SessionLoopSelection): string | null;
export declare const loopGraphDigest: (graph: JsonValue) => string;
type Problem = Readonly<{
    field: string;
    reason: string;
}> | null;
type LoopChoice = Readonly<{
    name: string | null;
    authorization: DurableEvidence;
}>;
export declare function loopChoiceProblem(snapshot: LoopHistory, choice: LoopChoice, fields: Readonly<{
    choice: string;
    name: string;
}>): Problem;
export declare function initialLoopProblem(loop: SessionCreation['initialLoop']): Problem;
export declare function handedGraphProblem(loop: SessionCreation['initialLoop'], graph: JsonValue | undefined): Problem;
export {};
```

## 声明文件 `mention-search.d.ts`

```ts
import type { SessionAccess } from './identity.ts';
import type { Mention } from './mentions.ts';
export type MentionName = Readonly<Pick<Mention, 'source' | 'identity'>>;
export type AtHand = 'open' | 'changed' | 'pointed';
export type WorkspaceNamed = Readonly<{
    workspace: string;
    instance: string;
}>;
export type MentionThing = Readonly<{
    identity: string;
    version: string | null;
    shown: string;
    name: string;
    kind: string;
    icon: string;
    directory: string;
    workspace: string | null;
    match: 'name-start' | 'name' | 'path' | null;
    why: AtHand | null;
    opens: boolean;
    isIgnored: boolean;
    isLink: boolean;
    atMs?: number;
}>;
export type UnattachedThing = Readonly<{
    thing: MentionThing;
    attach: WorkspaceNamed;
    holds: string | null;
}>;
export type ThingsFound = Readonly<{
    kind: 'found';
    things: readonly MentionThing[];
    unattached: readonly UnattachedThing[];
    missing: readonly Readonly<{
        name: string;
        reason: string;
    }>[];
    end: Readonly<{
        kind: 'all';
    }> | Readonly<{
        kind: 'more';
        after: string;
        stopped: 'page' | 'time';
    }>;
}>;
export type MentionsAsked = Readonly<{
    opening: string;
    words: string;
    within: MentionName | null;
    from: readonly Readonly<{
        source: string;
        after: string | null;
    }>[] | null;
    recent: readonly (MentionName & Readonly<{
        why: AtHand;
    }>)[];
    used: readonly WorkspaceNamed[];
}>;
export type SourceAnswer = Readonly<{
    source: string;
    title: string;
    icon: string;
    answer: ThingsFound | Readonly<{
        kind: 'unavailable';
        why: 'late' | 'failed' | 'conflict';
    }>;
}>;
export type MentionPlace = Readonly<{
    path: string;
}> | MentionName;
export type MentionSearch<P> = Readonly<{
    find(access: SessionAccess<P>, asked: MentionsAsked, signal: AbortSignal): Promise<Readonly<{
        kind: 'found';
        sources: readonly SourceAnswer[];
    }> | Readonly<{
        kind: 'unavailable';
    }>>;
    locate(access: SessionAccess<P>, at: MentionPlace, signal: AbortSignal): Promise<Readonly<{
        kind: 'located';
        found: Readonly<{
            source: string;
            thing: MentionThing;
        }> | null;
    }> | Readonly<{
        kind: 'unavailable';
    }>>;
}>;
```

## 声明文件 `mentions.d.ts`

```ts
import { type Message } from '@omne-harness/message';
import type { SessionAccess } from './identity.ts';
import type { InInstance } from './touched-files.ts';
export declare const MENTION_LIMITS: Readonly<{
    most: 64;
    quoteLines: 200;
    quoteCharacters: 8000;
    checkedWithinMs: 3000;
}>;
export type MentionSpan = Readonly<{
    from: number;
    to: number;
}>;
export type Mention = Readonly<{
    source: string;
    identity: string;
    version: string | null;
    shown: string;
    by: 'person' | 'interface';
    at: MentionSpan | null;
    isDrafted: boolean;
    lines?: MentionSpan;
    place?: string;
    quote?: Readonly<{
        text: string;
        isDrafted: boolean;
    }>;
}>;
export type HeldMention = Omit<Mention, 'quote' | 'isDrafted'> & Readonly<{
    shownFile?: MentionedFile;
}>;
export type MentionedFile = InInstance & Readonly<{
    path: string;
    atMs: number;
}>;
export type MentionCheck = Readonly<{
    kind: 'here';
    version: string | null;
    says: string;
    file?: MentionedFile;
}> | Readonly<{
    kind: 'gone';
    movedTo?: string;
}> | Readonly<{
    kind: 'no-source';
}> | Readonly<{
    kind: 'unavailable';
    diagnostic: string;
}>;
export type MentionChecks<P> = Readonly<{
    open(access: SessionAccess<P>, signal: AbortSignal): CheckMention;
}>;
export type CheckMention = (mention: Mention) => Promise<MentionCheck>;
export type MentionRefusal = Readonly<{
    mention: number;
    why: Exclude<MentionCheck['kind'], 'here'>;
    movedTo?: string;
}>;
export type MentionText = Readonly<{
    text: string;
    origin: Readonly<{
        name: string;
        layer: string;
        version: string;
        digest: string;
    }>;
}>;
export type SettledMentions = Readonly<{
    kind: 'settled';
    held: readonly HeldMention[];
    appended: readonly MentionText[];
}> | (Readonly<{
    kind: 'refused';
}> & MentionRefusal);
export declare function mentionProblem(message: Message, mentions: readonly Mention[]): Readonly<{
    mention: number;
    reason: string;
}> | null;
export declare const quotedName: (name: string) => string;
export declare function settleMentions(brought: readonly Mention[], open: (signal: AbortSignal) => CheckMention, withinMs?: number): Promise<SettledMentions>;
```

## 声明文件 `model-originals.d.ts`

```ts
import type { HistoryEntry, ModelViewRow } from './faces.ts';
export declare function originalModelRows(inherited: readonly ModelViewRow[], entries: readonly HistoryEntry[], denied: ReadonlySet<string>): readonly ModelViewRow[];
```

## 声明文件 `model-projection.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { SessionCommand } from './ports.ts';
import type { DecideReads, Decision } from './judgments.ts';
import type { DurableEvidence } from './identity.ts';
import type { WorkSnapshot } from './values.ts';
export declare function projectModelMessage(message: Message, blocks: ReadonlySet<string>): Message | null;
export declare function decideModelProjection(state: WorkSnapshot, command: Extract<SessionCommand, {
    kind: 'commitDerived';
}>, reads: DecideReads, source: DurableEvidence): Decision;
```

## 声明文件 `model-provenance.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { ModelProvenance } from './values.ts';
export declare const UNKNOWN_MODEL_PROVENANCE = "@omne-harness/session-contract/unknown-model-provenance";
export declare const DELIVERED_PROVENANCE = "@omne-harness/session-contract/delivered-input";
export declare function deliveredProvenance(message: Pick<Message, 'blocks'>): readonly ModelProvenance[];
export declare function placedProvenance(kind: string, message: Pick<Message, 'role' | 'blocks'>): readonly ModelProvenance[] | undefined;
export declare const wasDelivered: (row: Readonly<{
    message: Pick<Message, 'role'>;
    provenance?: readonly ModelProvenance[];
}>) => boolean;
export declare function summarizeModelProvenance(inputs: readonly (readonly ModelProvenance[] | undefined)[], blocks: readonly string[]): readonly ModelProvenance[];
export declare function projectModelProvenance(sources: readonly ModelProvenance[] | undefined, withdrawn: ReadonlySet<string>): readonly ModelProvenance[] | undefined;
```

## 声明文件 `model-view.d.ts`

```ts
import { type CompactionContext, type Message } from '@omne-harness/message';
import type { HistoryEntry, ModelViewRow } from './faces.ts';
import type { WorkSnapshot } from './values.ts';
export type MaterializedModelView = Readonly<{
    epoch: string;
    rows: readonly ModelViewRow[];
    past?: ReadonlyMap<string, readonly ModelViewRow[]>;
}>;
export declare function isAcceptedInputRecord(entries: readonly Pick<HistoryEntry, 'kind'>[], index: number): boolean;
export declare function viewMessageOf(entries: readonly HistoryEntry[], index: number): Message | null;
export declare function materializeModelView(previous: MaterializedModelView, committed: readonly HistoryEntry[], originals?: () => {
    inherited: readonly ModelViewRow[];
    entries: readonly HistoryEntry[];
}): MaterializedModelView;
export declare function compactionReads(log: readonly HistoryEntry[], snapshot: WorkSnapshot, through: string, forked?: number, visible?: ReadonlySet<string>): CompactionContext | null;
export declare function compactionContextForView(entries: readonly HistoryEntry[], snapshot: WorkSnapshot, rows: readonly ModelViewRow[], upper: number | null, through: string | null, inherited?: number): CompactionContext | null;
```

## 声明文件 `moved-readings.d.ts`

```ts
export declare const SESSION_READINGS: readonly [
    'model',
    'mode',
    'places',
    'queue',
    'calls'
];
export type SessionReading = (typeof SESSION_READINGS)[number];
export declare const movedReadings: (kinds: readonly string[]) => readonly SessionReading[];
```

## 声明文件 `observation-validation.d.ts`

```ts
import type { WorkSnapshot } from './values.ts';
import type { SessionLogObservation } from './projection.ts';
import { type SessionHistoryReads } from './history-values.ts';
export declare function validateObservation(snapshot: WorkSnapshot, observation: SessionLogObservation, reads?: SessionHistoryReads): {
    context: Readonly<{
        snapshot: WorkSnapshot;
        index: import("./history-values.ts").SessionHistoryIndex;
        reads: SessionHistoryReads | undefined;
    }>;
    boundary: Readonly<{
        run: import("./identity.ts").RunId;
        execution: string;
        started: import("@omne-harness/exchange-refs").DurableEvidence;
        revision: string;
        executionEvidence: import("@omne-harness/exchange-refs").DurableEvidence;
        emittedThrough: string;
        readThrough: string;
        interpreted: import("@omne-harness/exchange-refs").DurableEvidence | null;
        ended: Readonly<{
            sequence: string;
            source: import("@omne-harness/exchange-refs").DurableEvidence;
        }> | null;
        facts: readonly import("./history-values.ts").SessionFactBoundary[];
    }>;
    head: Readonly<{
        owner: string;
        record: string;
        revision: string;
        digest: string;
    }>;
    deferred: boolean;
    repeated: boolean;
};
```

## 声明文件 `operations.d.ts`

```ts
import type { Adoption, AdvanceRef, AgentInstanceRef, ConsumptionId, DurableEvidence, InitialBatch, InputId, RunId, SessionId, SessionOperationId } from './identity.ts';
import type { BoundedClose, CallBinding, Participation } from './values.ts';
import type { ProducerFact } from './faces.ts';
export type SessionOperationElements = Readonly<{
    kind: 'todo-tool-call' | 'stop-tool-call' | 'workspace-tool-call' | 'loop-tool-call';
    tenant: string;
    session: SessionId;
    call: string;
}> | Readonly<{
    kind: 'selection-request';
    tenant: string;
    session: SessionId;
    owner: string;
    request: string;
}> | Readonly<{
    kind: 'startRun';
    session: SessionId;
    first: InputId;
    predecessor: RunId | null;
}> | Readonly<{
    kind: 'compaction-start';
    session: SessionId;
    request: SessionOperationId;
}> | Readonly<{
    kind: 'adoption-note';
    session: SessionId;
    first: InputId;
    reason: string;
}> | Readonly<{
    kind: 'handoff-limit';
    session: SessionId;
    ordinal: number;
}> | Readonly<{
    kind: 'participation';
    execution: string;
    operation: string;
    joint: Participation['joint'];
}> | Readonly<{
    kind: 'claim';
    run: RunId;
    instance: AgentInstanceRef;
    continuity: DurableEvidence;
}> | Readonly<{
    kind: 'reload';
    run: RunId;
    candidate: Adoption;
    handover: DurableEvidence;
}> | Readonly<{
    kind: 'release';
    advance: AdvanceRef;
    handover: DurableEvidence;
}> | Readonly<{
    kind: 'bounded-close';
    run: RunId;
    basis: BoundedClose;
}> | Readonly<{
    kind: 'agent-cancel';
    run: RunId;
    stop: string;
}> | Readonly<{
    kind: 'result';
    command: 'preserveResult' | 'completeExternalConsumption';
    consumption: ConsumptionId;
    version: string;
}> | Readonly<{
    kind: 'external-call';
    binding: CallBinding;
}> | Readonly<{
    kind: 'context-reminder' | 'model-projection';
    session: SessionId;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'context-step';
    session: SessionId;
    scope: string;
    at: string;
    value: string;
}> | Readonly<{
    kind: 'authorization';
    session: SessionId;
    card: DurableEvidence;
    decision: DurableEvidence;
}> | Readonly<{
    kind: 'idle';
    session: SessionId;
    observation: DurableEvidence;
}> | Readonly<{
    kind: 'auto-archive';
    session: SessionId;
    idleEvidence: DurableEvidence;
}> | Readonly<{
    kind: 'freeze';
    session: SessionId;
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'fact';
    fact: ProducerFact;
}> | Readonly<{
    kind: 'work-stop';
    session: SessionId;
    run: RunId;
    request: string;
}>;
export type DriveOperationElements = Readonly<{
    kind: 'invoke';
    execution: string;
    initial: InitialBatch;
    started: DurableEvidence;
}> | Readonly<{
    kind: 'submit';
    execution: string;
    input: InputId;
}> | Readonly<{
    kind: 'resume';
    execution: string;
    grant: DurableEvidence;
}> | Readonly<{
    kind: 'detach';
    execution: string;
    advance: AdvanceRef;
}> | Readonly<{
    kind: 'hand-over';
    execution: string;
    advance: AdvanceRef;
    reload: SessionOperationId;
}> | Readonly<{
    kind: 'control';
    execution: string;
    control: SessionOperationId;
}> | Readonly<{
    kind: 'recordResult';
    execution: string;
    consumption: ConsumptionId;
    version: string;
    transfer: 'custody' | 'processed' | 'none';
}>;
export declare function canonicalText(value: unknown): string;
export declare function digestOf(value: unknown): string;
export declare function deriveSessionOperation(elements: SessionOperationElements): SessionOperationId;
export declare function deriveDriveOperation(elements: DriveOperationElements): string;
export declare const INGRESS_FAMILIES: Readonly<{
    readonly control: 'session-public/1-control';
    readonly accept: 'session-public/1-accept';
    readonly create: 'session-public/1-create';
    readonly mode: 'session-public/1-mode';
    readonly withdraw: 'session-public/1-withdraw';
    readonly takeBack: 'session-public/1-take-back';
}>;
export type IngressFamily = (typeof INGRESS_FAMILIES)[keyof typeof INGRESS_FAMILIES];
export declare function deriveIngressOperation(family: IngressFamily, fields: readonly string[]): SessionOperationId;
export type IngressOperations = Readonly<{
    message: SessionOperationId;
    command: SessionOperationId;
    withdrawal: SessionOperationId;
}>;
export declare function ingressOperations(tenantText: string, sessionText: string, acceptId: string): IngressOperations;
export declare const commandControlOf: (message: string) => string;
export declare function withdrawalOf(message: SessionOperationId): SessionOperationId;
```

## 声明文件 `others-changed-input.d.ts`

```ts
import type { InputId } from './identity.ts';
import type { OthersChanges } from './others-changes.ts';
export declare const isOthersChangedInput: (input: string) => boolean;
export declare function othersChangedInput(session: string, { from, heard, changes }: Pick<OthersChanges, 'from' | 'heard' | 'changes'>): InputId;
```

## 声明文件 `others-changes.d.ts`

```ts
import type { ProducerFact } from './faces.ts';
import { type IntakeTerms } from './input-sources.ts';
import type { Decision } from './judgments.ts';
import { type FileMarked } from './told-files.ts';
import type { InInstance, TouchedFile } from './touched-files.ts';
import type { WorkSnapshot } from './values.ts';
export type HeardPlace = InInstance & Readonly<{
    position: number;
}>;
export type ChangedBy = Readonly<{
    kind: 'person';
}> | Readonly<{
    kind: 'agent';
    session: string | null;
    landedLine?: string;
}> | Readonly<{
    kind: 'participant';
}> | Readonly<{
    kind: 'unknown';
}>;
export type HeardFile = Readonly<{
    path: string;
    how: 'changed' | 'moved' | 'removed' | 'returned';
    from?: string;
    version?: string;
    lines: readonly Readonly<{
        start: number;
        count: number;
    }>[] | null;
}>;
export type HeardLanding = Readonly<{
    landing: string;
    name: string;
    toward: 'out' | 'in';
    is: 'done' | 'asked';
    count: number;
}>;
export type HeardChange = InInstance & Readonly<{
    id: string;
    by: ChangedBy;
    name: string | null;
    files: readonly HeardFile[];
    landing?: HeardLanding;
}>;
export type OthersChanges = Readonly<{
    from: readonly HeardPlace[];
    heard: readonly HeardPlace[];
    marks: readonly FileMarked[];
    changes: readonly HeardChange[];
}>;
type Fact = Extract<ProducerFact, {
    kind: 'others-changed';
}>;
export declare const heardPlaceOf: ({ heardPlaces }: Pick<WorkSnapshot, 'heardPlaces'>, at: InInstance) => number | null;
export declare function heardPlacesAfter(before: readonly HeardPlace[], heard: readonly HeardPlace[], files: readonly TouchedFile[]): readonly HeardPlace[];
export declare function applyOthersChanged(draft: {
    touchedFiles?: readonly TouchedFile[];
    heardPlaces?: readonly HeardPlace[];
}, { heard, marks }: OthersChanges): void;
export declare const OTHERS_CHANGED_EVIDENCE_OWNER = "session-others-changed";
export declare function decideOthersChanged(snapshot: WorkSnapshot, fact: Fact, terms: IntakeTerms | undefined): Decision;
export {};
```

## 声明文件 `payload-members.d.ts`

```ts
import type { JsonValue } from '@omne-harness/json-text';
export declare function member(value: JsonValue | undefined, key: string): JsonValue | undefined;
export declare function text(value: JsonValue | undefined): string | undefined;
```

## 声明文件 `permission-history.d.ts`

```ts
import type { DurableEvidence } from './identity.ts';
import type { CommittedBatch } from './judgments.ts';
import type { Modes, WorkSnapshot, SessionCreation } from './values.ts';
import type { SessionPermissions } from './permission-values.ts';
export type SessionPermissionHistory = Readonly<{
    permissions: SessionPermissions;
    mode: Readonly<{
        adopted: SessionCreation['modes'];
        override: Readonly<{
            value: Modes['permission'];
            source: DurableEvidence;
        }> | null;
    }>;
    source: DurableEvidence;
}>;
export declare function rebuildSessionPermissions(snapshot: WorkSnapshot, batches: Iterable<CommittedBatch>): Readonly<{
    kind: 'rebuilt';
    value: SessionPermissionHistory;
    snapshot: WorkSnapshot;
}> | Readonly<{
    kind: 'invalid';
    diagnostic: string;
}>;
```

## 声明文件 `permission-state.d.ts`

```ts
import type { DeclarationChange, WorkSnapshot } from './values.ts';
import type { SessionPermissionChangeBasis, SessionPermissions } from './permission-values.ts';
import type { SessionOperationId, DurableEvidence } from './identity.ts';
import type { Decision } from './judgments.ts';
import type { SessionEntry } from './entries.ts';
type AssignmentChange = Extract<DeclarationChange, {
    kind: 'permission-assignment';
}>;
export declare function decidePermissionAssignment(input: Readonly<{
    snapshot: WorkSnapshot;
    change: AssignmentChange;
    operation: SessionOperationId;
    commandDigest: string;
    basis: SessionPermissionChangeBasis | undefined;
    source: DurableEvidence;
}>): Decision;
export declare function applyPermissionEvent(state: SessionPermissions, entry: SessionEntry, source: DurableEvidence): SessionPermissions;
export {};
```

## 声明文件 `permission-values.d.ts`

```ts
import type { PermissionDefinition, PermissionDefinitionRef, PermissionRule } from '@omne-harness/permissions';
import type { TenantId } from '@omne-harness/legal-identity';
import type { DurableEvidence, SessionId, SessionOperationId } from './identity.ts';
export type SessionPermissionAssignment = Readonly<{
    capabilityId: string;
    enforcementKey: string;
    definition: PermissionDefinitionRef;
    rule: PermissionRule;
    source: DurableEvidence;
}>;
export type SessionPermissions = Readonly<{
    revision: string;
    assignments: readonly SessionPermissionAssignment[];
}>;
export type SessionPermissionChangeBasis = Readonly<{
    operation: SessionOperationId;
    commandDigest: string;
    revision: string;
    definition: PermissionDefinition | null;
    authority: DurableEvidence;
}>;
export type SessionPermissionWriteQualification = Readonly<{
    tenant: TenantId;
    session: SessionId;
    operation: SessionOperationId;
    commandDigest: string;
    permissionRevision: string;
    principalRef: string;
    policy: DurableEvidence;
}>;
```

## 声明文件 `ports.d.ts`

```ts
import type { ContextScopeBinding } from './values.ts';
import type { SessionCallBinding } from './call-settlement.ts';
import type { JsonValue } from '@omne-harness/json-text';
import type { TenantId } from '@omne-harness/legal-identity';
import type { Outcome } from '@omne-harness/operation-result';
import type { Adoption, AdvanceRef, ConsumptionId, DurableEvidence, InitialBatch, InputId, ResidentKey, RunId, SessionAccess, SessionId, SessionOperationId, SessionRevision, WorkReadAccess } from './identity.ts';
import type { ClockSample, Control, FreezeVerdict, IdleObservation, ProducedResult, ProducerRef, ResidentAdoption, RoutedInput, ScopeReleaseDisposition, WorkSnapshot } from './values.ts';
import type { BackgroundCallState, ForwardedCall } from './background-calls.ts';
import type { ControlOperationResolution, SessionModelSelection } from './control-values.ts';
import type { SessionEntriesObservation, SessionEntriesReceipt, SessionEntriesStart, SessionLogCommitObservation, SessionLogReceipt } from './interpretation-values.ts';
import type { OperationResolution, PendingReason, SessionFailure, ReleasedScope, Reply, ResidentReference, SessionDirectory, SessionHistory, SessionManagement, SessionReconciliation, SessionWork } from './faces.ts';
export type DriveFailure = Readonly<{
    kind: 'denied' | 'busy' | 'terminal' | 'changed' | 'stale-advance' | 'unsupported' | 'conflict';
}> | Readonly<{
    kind: 'invalid';
    input: InputId;
    reason: string;
    rejection: DurableEvidence;
}> | Readonly<{
    kind: 'refused';
    failure: 'invalid' | 'unsupported';
    field: string | null;
    reason: string | null;
}> | Readonly<{
    kind: 'unavailable';
    diagnostic: string;
}> | Readonly<{
    kind: 'commit-unknown';
    operation: string;
}>;
export type DriveReply<T> = Promise<Outcome<T, DriveFailure>>;
export type DriveTarget = Readonly<{
    tenant: TenantId;
    session: SessionId;
    execution: string;
    operation: string;
}>;
export type DriveReceipt = Readonly<{
    revision: string;
    evidence: DurableEvidence;
}>;
export type ExecutionStatus = Readonly<{
    revision: string | null;
    state: 'missing' | 'open' | 'suspended' | 'ended';
    attachment: 'active' | 'detached' | 'superseded' | null;
    lost: DurableEvidence | null;
    conclusion: Readonly<{
        outcome: 'complete' | 'fail' | 'cancelled';
        cause: DurableEvidence | null;
        disposition: DurableEvidence;
    }> | null;
    evidence: DurableEvidence;
}>;
export interface AgentDrivePort {
    invoke(input: DriveTarget & Readonly<{
        initial: InitialBatch;
        source: DurableEvidence;
        grant: DurableEvidence;
    }>): DriveReply<DriveReceipt>;
    submit(input: DriveTarget & Readonly<{
        input: InputId;
        source: DurableEvidence;
    }>): DriveReply<DriveReceipt>;
    resume(input: DriveTarget & Readonly<{
        recovery: DurableEvidence;
        grant: DurableEvidence;
    }>): DriveReply<DriveReceipt>;
    control(input: DriveTarget & Readonly<{
        control: SessionOperationId;
        intent: Control;
    }>): DriveReply<DriveReceipt>;
    detach(input: DriveTarget & Readonly<{
        advance: AdvanceRef;
    }>): DriveReply<DurableEvidence>;
    handOver(input: DriveTarget & Readonly<{
        advance: AdvanceRef;
    }>): DriveReply<DurableEvidence>;
    recordResult(input: DriveTarget & Readonly<{
        consumption: ConsumptionId;
        result: ProducedResult;
        transfer: Readonly<{
            kind: 'custody';
            retained: DurableEvidence;
        }> | Readonly<{
            kind: 'processed';
            completion: DurableEvidence;
        }> | Readonly<{
            kind: 'none';
        }>;
        release: Readonly<{
            kind: 'pending';
        }> | Readonly<{
            kind: 'confirmed';
            receipt: DurableEvidence;
        }>;
    }>): DriveReply<DriveReceipt>;
    close(input: Readonly<{
        tenant: TenantId;
        session: SessionId;
    }>): DriveReply<'closing' | 'settled'>;
    query(input: DriveTarget): DriveReply<'committed' | 'excluded' | 'unknown'>;
    inspect(input: Omit<DriveTarget, 'operation'>): DriveReply<ExecutionStatus>;
    prewarm(input: Readonly<{
        tenant: TenantId;
        session: SessionId;
        adoption: Adoption;
        counters: DurableEvidence;
    }>): DriveReply<'requested'>;
}
export type ScopeReleaseReadback = Readonly<{
    dispositions: readonly ScopeReleaseDisposition[];
    source: DurableEvidence;
}>;
export interface SessionCallControl {
    control(input: Readonly<{
        tenant: TenantId;
        session: SessionId;
        control: SessionOperationId;
        producer: Extract<ProducerRef, {
            kind: 'tool';
        }>;
        intent: 'stop' | 'withdraw';
    }>): Reply<'recorded' | 'ended'>;
}
export interface SessionCallStates {
    read(input: Readonly<{
        tenant: TenantId;
        session: SessionId;
        producer: Extract<ProducerRef, {
            kind: 'tool';
        }>;
    }>): Reply<BackgroundCallState>;
    forwarded(input: Readonly<{
        tenant: TenantId;
        session: SessionId;
        scope: string;
    }>): Reply<readonly ForwardedCall[]>;
}
export interface ScopeReleasePort {
    release(input: Readonly<{
        tenant: TenantId;
        session: SessionId;
        task: SessionOperationId;
        scope: string;
    }>): Promise<ScopeReleaseReadback>;
}
export type SessionBlockDeclaration = Readonly<{
    name: 'session.modes';
    kind: 'supplied';
    recovery: 'persisted';
    volatility: 'stable';
    consumers: readonly ('model' | 'coordinator')[];
    schema: Adoption;
}>;
export type MutationName = 'addTodo' | 'removeTodo' | 'markTodoComplete' | 'accept' | 'withdrawInput' | 'takeBackInput' | 'startRun' | 'claim' | 'reload' | 'recordMessage' | 'preserveResult' | 'completeConsumption' | 'completeExternalConsumption' | 'bindExternalCall' | 'commitDerived' | 'release' | 'control' | 'finishRun' | 'create' | 'completeInitialization' | 'change' | 'setResident' | 'recordCommand' | 'requestCompaction' | 'startCompaction' | 'endCompaction' | 'noteHandoffLimit' | 'configureAutoArchive' | 'considerAutoArchive' | 'recordIdle' | 'interrupt' | 'cancelRun' | 'stopCall' | 'retryRun' | 'freeze' | 'receive';
export type Mutations = Pick<SessionWork<never> & SessionManagement<never> & SessionReconciliation<never>, MutationName>;
export type SessionCommand = {
    readonly [K in MutationName]: Readonly<{
        kind: K;
        input: Omit<Parameters<Mutations[K]>[0], 'principal'> & (K extends 'commitDerived' ? Readonly<{
            participation?: import('./values.ts').Participation;
            judgment?: DurableEvidence;
            expected?: SessionRevision;
        }> : K extends 'change' ? Readonly<{
            expected?: SessionRevision;
        }> : K extends 'stopCall' ? Readonly<{
            initiator?: import('./background-calls.ts').StopInitiator;
        }> : unknown);
    }>;
}[MutationName];
export type GuardCommand = Readonly<{
    owner: string;
    participant: string;
    protocol: Adoption;
    facts: JsonValue;
}>;
export interface SessionIdentityBridge<P> {
    prepare(input: SessionAccess<P>, command: SessionCommand): Reply<GuardCommand>;
}
export type RunAdoption = Readonly<{
    kind: 'adopt';
    candidate: Adoption;
    residentAdoption?: ResidentAdoption & Readonly<{
        verdict?: FreezeVerdict;
    }>;
}> | Readonly<{
    kind: 'keep';
    reason: string;
}> | Readonly<{
    kind: 'none';
    reason: string;
}>;
export type RunAdoptionInput = Readonly<{
    work: WorkSnapshot;
    run: RunId | null;
    point?: SessionOperationId;
}>;
export interface SessionEvidenceBridge<P = unknown> {
    prepare(command: SessionCommand, access?: SessionAccess<P>): Reply<readonly GuardCommand[]>;
    runAdoption?(access: SessionAccess<P>, input: RunAdoptionInput): Reply<RunAdoption>;
}
export interface SessionClock {
    sample(): Reply<ClockSample>;
    waitUntil(instant: string, signal: AbortSignal): Promise<'elapsed' | 'cancelled'>;
}
export interface SessionIdleInput<P> {
    inspect(input: SessionAccess<P> & Readonly<{
        time: ClockSample;
    }>): Reply<IdleObservation>;
    prepare(input: SessionAccess<P>, command: Extract<SessionCommand, {
        kind: 'recordIdle' | 'considerAutoArchive';
    }>): Reply<readonly GuardCommand[]>;
}
export interface SessionContextInput<P> {
    prepare(input: SessionAccess<P>, command: Extract<SessionCommand, {
        kind: 'create' | 'change' | 'startRun' | 'reload';
    }>): Reply<readonly GuardCommand[]>;
}
export type AdoptionEvidenceCommand = Extract<SessionCommand, {
    kind: 'create' | 'startRun' | 'reload' | 'completeInitialization' | 'change' | 'freeze';
}>;
export type SessionAdoptionRecorded = Readonly<{
    capability: string;
    key: string;
    shape: JsonValue;
}>;
export type SessionAdoptionPlanInput = Readonly<{
    recorded: readonly SessionAdoptionRecorded[];
    capabilities: readonly string[];
}>;
export type SessionAdoptionPlanAnswer = Readonly<{
    material: ResidentAdoption;
    verdict: FreezeVerdict | null;
}>;
export interface SessionAdoptionSource<P = unknown> {
    prepare(command: AdoptionEvidenceCommand, access?: SessionAccess<P>): Reply<readonly GuardCommand[]>;
    plan?: (access: SessionAccess<P>, input: SessionAdoptionPlanInput) => Promise<Outcome<SessionAdoptionPlanAnswer, Readonly<{
        kind: 'unavailable';
    }>>>;
    forRun?(access: SessionAccess<P>, input: RunAdoptionInput): Reply<RunAdoption>;
}
export interface SessionTransactionPort<P> {
    commit<K extends MutationName>(input: Readonly<{
        access: SessionAccess<P>;
        command: Extract<SessionCommand, {
            kind: K;
        }>;
        guards: readonly GuardCommand[];
    }>): ReturnType<Mutations[K]>;
    readWork(input: WorkReadAccess<P>): Reply<WorkSnapshot>;
    readCurrentScope(input: SessionAccess<P>): Reply<ContextScopeBinding | null>;
    readCall(input: SessionAccess<P> & Readonly<{
        producer: ProducerRef;
    }>): Reply<SessionCallBinding | null>;
    readInput(input: SessionAccess<P> & Readonly<{
        input: InputId;
    }>): Reply<Extract<RoutedInput, {
        kind: 'ordinary';
    }>>;
    queryOperation(input: SessionAccess<P> & Readonly<{
        operation: SessionOperationId;
    }>): Reply<OperationResolution>;
    readModelSelection(input: SessionAccess<P>): Reply<SessionModelSelection>;
    queryControlOperation(input: SessionAccess<P> & Readonly<{
        operation: SessionOperationId;
    }>): Reply<ControlOperationResolution>;
    commitEntries(input: Readonly<{
        observation: SessionEntriesObservation;
        start: SessionEntriesStart;
    }>): Reply<SessionEntriesReceipt>;
    commitLog?: (input: Readonly<{
        observation: SessionLogCommitObservation;
    }>) => Reply<SessionLogReceipt>;
    readonly history: SessionHistory<P>;
    pending(input: Readonly<{
        principal: P;
        tenant: TenantId;
        after: string | null;
        limit: number;
        reason?: PendingReason;
    }>): Reply<Readonly<{
        sessions: readonly SessionId[];
        next: string | null;
    }>>;
    readonly directory?: SessionDirectory<P>;
    references(input: Readonly<{
        principal: P;
        scope: 'system';
        key: ResidentKey;
        after: string | null;
        limit: number;
    }>): Reply<Readonly<{
        sessions: readonly ResidentReference[];
        next: string | null;
    }>>;
    releasedScopes(input: Readonly<{
        principal: P;
        scope: 'system';
        after: string | null;
        limit: number;
    }>): Reply<Readonly<{
        scopes: readonly ReleasedScope[];
        next: string | null;
    }>>;
}
export type SessionInternalPrincipals<P> = Readonly<{
    coordinator: P;
    maintainer: P;
}>;
type InTurn = Readonly<{
    afterAllWritesSent?: true;
}>;
export interface SessionPrincipalBindingSource {
    read(input: Readonly<{
        tenant: TenantId;
        session: SessionId;
    }> & InTurn): Promise<Outcome<Readonly<{
        kind: 'bound';
        tenant: TenantId;
        session: SessionId;
        source: DurableEvidence;
    }> | Readonly<{
        kind: 'not-bound';
    }>, Extract<SessionFailure, {
        kind: 'unavailable' | 'quarantined';
    }>>>;
}
export interface SessionScopeOwnerSource {
    lookup(input: Readonly<{
        scope: string;
    }>): Promise<Outcome<Readonly<{
        kind: 'owned';
        tenant: TenantId;
        session: SessionId;
        generation: string;
    }> | Readonly<{
        kind: 'unknown';
    }>, Extract<SessionFailure, {
        kind: 'unavailable';
    }>>>;
}
export interface SessionWorkPrincipals<P> {
    forSession(input: Readonly<{
        actor: 'coordinator' | 'maintainer';
        tenant: TenantId;
        session: SessionId;
    }> & InTurn): Promise<Outcome<P, Extract<SessionFailure, {
        kind: 'denied' | 'unavailable' | 'quarantined';
    }>>>;
}
export interface SessionNotifier {
    committed(input: Readonly<{
        tenant: TenantId;
        session: SessionId;
        revision: SessionRevision;
        source: DurableEvidence;
        kinds: readonly string[];
    }>): Promise<void>;
}
export {};
```

## 声明文件 `projection.d.ts`

```ts
import type { SessionCallRegistration, SessionCallWait } from './call-values.ts';
import type { SessionHistoryReads } from './history-values.ts';
import { type SessionControlEvidence } from './control-normalization.ts';
import type { DurableEvidence, RunId, SessionAccess, ConsumptionId, SessionOperationId } from './identity.ts';
import type { CallBinding, ControlProgress, InputBatch, RunCallRecord, RunEnd, RunTerminal, Waiting, WorkSnapshot, ProducedResult } from './values.ts';
import type { Decision } from './judgments.ts';
import type { IntakeTerms } from './input-sources.ts';
export type SessionLogConsequence = Readonly<{
    kind: 'call-registration';
    consumption: ConsumptionId;
    registration: SessionCallRegistration;
}> | Readonly<{
    kind: 'call-association';
    consumption: ConsumptionId;
    binding: CallBinding;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'registered-waiting';
    calls: readonly SessionCallWait[];
    other: readonly Exclude<Waiting, {
        kind: 'producer';
    }>[];
}> | Readonly<{
    kind: 'input-taken';
    batch: InputBatch;
}> | Readonly<{
    kind: 'call';
    consumption: ConsumptionId;
    binding: CallBinding;
}> | Readonly<{
    kind: 'call-voided';
    consumption: ConsumptionId;
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'call-unassociated';
    consumption: ConsumptionId;
    basis: DurableEvidence;
}> | Readonly<{
    kind: 'producer';
    consumption: ConsumptionId;
    binding: CallBinding;
    result: ProducedResult | null;
}> | Readonly<{
    kind: 'waiting';
    waiting: readonly Waiting[];
}> | Readonly<{
    kind: 'control';
    progress: ControlProgress;
}> | Readonly<{
    kind: 'ended';
    outcome: RunTerminal['outcome'];
    cause: DurableEvidence | null;
    disposition: DurableEvidence;
    end: RunEnd | null;
}> | Readonly<{
    kind: 'call-recorded';
    record: RunCallRecord;
}> | Readonly<{
    kind: 'observed';
}>;
export type SessionLogObservation = Omit<SessionAccess<never>, 'principal'> & Readonly<{
    run: RunId;
    execution: string;
    sequence: string | null;
    revision: string;
    executionEvidence?: DurableEvidence;
    operation?: SessionOperationId;
    source: DurableEvidence;
    consequences: readonly SessionLogConsequence[];
    control?: SessionControlEvidence;
}>;
export declare function projectSessionLog(snapshot: WorkSnapshot, observation: SessionLogObservation, reads?: SessionHistoryReads, terms?: IntakeTerms['derived']): Decision;
```

## 声明文件 `reduce-extended.d.ts`

```ts
import type { SessionEntry } from './entries.ts';
import type { WorkSnapshot } from './values.ts';
import type { DurableEvidence, EntryId } from './identity.ts';
import type { SessionEntriesProgress } from './interpretation-values.ts';
type Draft = {
    -readonly [K in keyof WorkSnapshot]: WorkSnapshot[K];
};
export declare function trackBracket(draft: Draft, entry: SessionEntry): void;
export declare function applyOpened(draft: Draft, entry: Extract<SessionEntry, {
    kind: 'session.opened';
}>, from: EntryId): string | null;
export declare function applyExtended(draft: Draft, entry: SessionEntry, source: DurableEvidence): string | null;
type ProgressRow = Extract<SessionEntry, {
    kind: 'entries.interpreted';
}>;
export declare function advanceEntriesProgress(saved: readonly SessionEntriesProgress[], rows: readonly ProgressRow[], evidence: DurableEvidence): readonly SessionEntriesProgress[] | string;
export {};
```

## 声明文件 `reduce-initialization.d.ts`

```ts
import type { CommittedBatch } from './judgments.ts';
import type { HistoryEntry } from './faces.ts';
import type { WorkSnapshot } from './values.ts';
import type { SessionEntry } from './entries.ts';
export declare function validateInitializationBatch(previous: WorkSnapshot | null, batch: CommittedBatch, decoded: readonly SessionEntry[]): string | null;
export declare function initializationProjection(snapshot: WorkSnapshot, entry: SessionEntry, row: HistoryEntry, batch: CommittedBatch): WorkSnapshot['initialization'];
```

## 声明文件 `reduce-results.d.ts`

```ts
import type { SessionEntry } from './entries.ts';
import type { WorkSnapshot } from './values.ts';
type Draft = {
    -readonly [K in keyof WorkSnapshot]: WorkSnapshot[K];
};
type ResultEntry = Extract<SessionEntry, {
    kind: 'call.result-preserved' | 'call.result-processed';
}>;
export declare function applyResult(draft: Draft, entry: ResultEntry): string | null;
export declare function applyProducerFact(draft: Draft, entry: Extract<SessionEntry, {
    kind: 'call.execution-fact' | 'account.linked';
}>): string | null;
export {};
```

## 声明文件 `reduce-todos.d.ts`

```ts
import type { SessionEntry } from './entries.ts';
import type { WorkSnapshot } from './values.ts';
type Draft = {
    -readonly [K in keyof WorkSnapshot]: WorkSnapshot[K];
};
export declare function applyTodo(draft: Draft, entry: Extract<SessionEntry, {
    kind: 'session.todo-added' | 'session.todo-completed' | 'session.todo-removed';
}>, revision: WorkSnapshot['revision']): string | null;
export {};
```

## 声明文件 `reduce.d.ts`

```ts
import type { SessionHistoryReads } from './history-values.ts';
import type { WorkSnapshot } from './values.ts';
import type { CommittedBatch, ReduceResult } from './judgments.ts';
import { type SessionCallKeys, type SettledCallLookup } from './call-settlement.ts';
export declare function batchCallKeys(previous: WorkSnapshot, batch: CommittedBatch): SessionCallKeys | null;
export declare function reduce(previous: WorkSnapshot | null, batch: CommittedBatch, reads?: SessionHistoryReads, lookup?: SettledCallLookup): ReduceResult;
```

## 声明文件 `release-digests.d.ts`

```ts
export declare const INITIALIZATION_RELEASE_DIGEST = "sha256:fad8994222ee3c54621a7a70116dec183449f0bbfd5741be509870ab46f22e30";
export declare const SESSION_RELEASE_DIGEST = "sha256:fad8994222ee3c54621a7a70116dec183449f0bbfd5741be509870ab46f22e30";
```

## 声明文件 `replay-validation.d.ts`

```ts
import type { SessionLogObservation } from './projection.ts';
import type { WorkSnapshot } from './values.ts';
export declare function validateReplayedConsequences(snapshot: WorkSnapshot, observation: SessionLogObservation): void;
```

## 声明文件 `result-state.d.ts`

```ts
import type { RunId } from './identity.ts';
import type { CallBinding, Participation, WorkSnapshot } from './values.ts';
type ParticipationState = Pick<WorkSnapshot, 'run' | 'executions'>;
type Draft = {
    -readonly [K in keyof ParticipationState]: ParticipationState[K];
};
export declare function bindingRun(snapshot: WorkSnapshot, binding: CallBinding): RunId | null;
export declare function resultParticipationError(snapshot: WorkSnapshot, binding: CallBinding, participation: Participation): string | null;
export declare function applyParticipation(draft: Draft, participation: Participation): string | null;
export {};
```

## 声明文件 `run-boundary.d.ts`

```ts
import type { HistoryEntry } from './faces.ts';
import type { RunId } from './identity.ts';
export type RunBoundaryView = Readonly<{
    kind: 'started';
    run: RunId;
}> | Readonly<{
    kind: 'terminal';
    run: RunId;
}>;
export declare function readRunBoundary(entry: Pick<HistoryEntry, 'kind' | 'payload'>): RunBoundaryView | null;
```

## 声明文件 `run-closure.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { DurableEvidence } from './identity.ts';
import type { RunTerminal, WorkSnapshot } from './values.ts';
import type { EncodedEntry } from './judgments.ts';
import type { HistoryEntry } from './faces.ts';
type MessageBlock = Message['blocks'][number];
type CallBlock = Extract<MessageBlock, {
    kind: 'tool_call' | 'tool_call_unparsed';
}>;
export declare function writesCall(block: MessageBlock): block is CallBlock;
export declare function answersCall(message: Message): string | null;
export declare function unansweredAfter(open: readonly string[], message: Message): readonly string[];
export declare function trackCalls(draft: {
    unansweredCalls?: readonly string[];
}, message: Message): void;
export declare function hasUnansweredCalls(snapshot: {
    unansweredCalls?: readonly string[];
}): boolean;
export declare function closingEntries(snapshot: WorkSnapshot, terminal: RunTerminal, source: DurableEvidence, origin: HistoryEntry['origin']): EncodedEntry[];
export {};
```

## 声明文件 `scope-registrations.d.ts`

```ts
import type { SessionEntry } from './entries.ts';
import type { ContextScopeBinding, WorkSnapshot } from './values.ts';
type Registered = Extract<SessionEntry, {
    declaration: unknown;
    scope: string | null;
}>;
export declare function bornRegistrations(snapshot: Pick<WorkSnapshot, 'tenant' | 'session' | 'contextScopes' | 'initialization'>, scope: ContextScopeBinding): Registered[];
export {};
```

## 声明文件 `segment.d.ts`

```ts
import type { EntryId, InputId, RunId } from './identity.ts';
import type { SessionLoopSelection } from './loop-selection.ts';
import type { HandoffBaton, WorkSnapshot } from './values.ts';
export type SessionSegment = Readonly<{
    ordinal: number;
    from: EntryId;
}>;
export type SavedHandoff = Readonly<{
    run: RunId;
    baton: HandoffBaton;
}>;
export type GoingOn = Readonly<{
    input: InputId;
    runs: readonly RunId[];
    loop: SessionLoopSelection;
}>;
export declare const segmentOf: (snapshot: Pick<WorkSnapshot, 'segment'>) => number;
export declare const inSegment: (snapshot: Pick<WorkSnapshot, 'segment'>, entry: string) => boolean;
declare const wrong: (field: 'segment' | 'withoutMessages', reason: string) => {
    readonly kind: 'invalid';
    readonly field: "segment" | "withoutMessages";
    readonly reason: string;
};
export declare const NO_SUCH_SEGMENT: {
    readonly kind: 'invalid';
    readonly field: "segment" | "withoutMessages";
    readonly reason: string;
};
export declare function segmentRefusal(asked: Readonly<{
    segment?: number;
    inherited?: true;
    withoutMessages?: true;
}>): ReturnType<typeof wrong> | null;
export declare const handsOff: (snapshot: Pick<WorkSnapshot, 'run' | 'handedOff'>) => boolean;
export declare function workOf(snapshot: Pick<WorkSnapshot, 'run' | 'goingOn'>, run: RunId): RunId | 'not-started';
type SessionField = 'segment' | 'adoptsAnew' | 'handedOff' | 'limitTold' | 'outOfHandoffs' | 'frozen' | 'definition' | 'residents' | 'residentKeys' | 'segments' | 'run' | 'executions' | 'handed' | 'taken' | 'unanswered' | 'deliveredTail' | 'takenBack' | 'waiting' | 'callWaits' | 'unansweredCalls' | 'compactionRequest' | 'consumptions' | 'callRegistrations' | 'workEntryIndex' | 'controls' | 'unresolved' | 'backgroundPlaceholders' | 'takenInCalls' | 'entriesProgress' | 'historyIndex' | 'touchedFiles' | 'heardPlaces' | 'workspaceVisits' | 'workspaceVisit';
type ThreadField = 'tenant' | 'session' | 'revision' | 'interpreter' | 'source' | 'lifecycle' | 'execution' | 'declarations' | 'permissions' | 'authorizations' | 'revisions' | 'pending' | 'creation' | 'tasks' | 'idle' | 'todos' | 'relation' | 'tree' | 'attendance' | 'resident' | 'children' | 'autoArchive' | 'awaitingPerson' | 'goingOn' | 'spokenTitle' | 'backgroundCalls' | 'backgroundOrdinal' | 'uncountedInputs' | 'quietInputs' | 'ridingInputs' | 'deferredInputs' | 'liveFrames' | 'releasedScopes' | 'contextScopes' | 'contextRecords' | 'workspaceBackgroundVisits' | 'changes' | 'initialization';
type Same<A, B> = [
    A
] extends [
    B
] ? ([
    B
] extends [
    A
] ? true : false) : false;
export declare const FIELDS_HAVE_ONE_OWNER: Same<SessionField | ThreadField, keyof WorkSnapshot> & Same<SessionField & ThreadField, never>;
type Next = {
    readonly [K in SessionField]: WorkSnapshot[K] | undefined;
};
export declare function nextSession(closed: WorkSnapshot, segment: SessionSegment): Next;
type Resident = Pick<WorkSnapshot, 'adoptsAnew' | 'residents' | 'residentKeys' | 'segments'>;
export declare function beginAdoption(draft: {
    -readonly [K in keyof Resident]: Resident[K];
}): void;
export {};
```

## 声明文件 `session-place.d.ts`

```ts
import type { DeclarationChange, SessionCreation, WorkSnapshot } from './values.ts';
export type SessionPlace = Pick<SessionCreation, 'workspace' | 'workspaceAttachment' | 'drb' | 'emptied' | 'attached' | 'carried' | 'sealed'>;
export declare function placeOf(origin: Pick<WorkSnapshot, 'creation' | 'changes'>): SessionPlace;
export declare function samePlace(one: SessionPlace, other: SessionPlace): boolean;
export declare function standsAlready(snapshot: Pick<WorkSnapshot, 'creation' | 'changes'>, change: Extract<DeclarationChange, {
    kind: 'workspace';
}>): boolean;
export declare function placeText(place: SessionPlace): string;
export declare function parsePlace(text: string): SessionPlace | null;
```

## 声明文件 `session-settings.d.ts`

```ts
import type { WorkSnapshot } from './values.ts';
export type SettingName = Readonly<{
    providerId: string;
    definitionId: string;
    itemId: string;
}>;
export declare const settingItem: ({ providerId, definitionId, itemId }: SettingName) => string;
export declare function threadSetting(snapshot: Pick<WorkSnapshot, 'changes'>, name: SettingName): unknown;
```

## 声明文件 `session-validation.d.ts`

```ts
import type { SessionFailure } from './faces.ts';
export declare class SessionValidationFailure extends Error {
    readonly failure: SessionFailure;
    constructor(failure: SessionFailure);
}
export declare function invalidAt(field: string, reason: string): never;
export declare function unavailableAt(field: string): never;
export declare function missingAt(field: string): never;
export declare function inconsistent(field: string): never;
export declare function nonempty(value: unknown, field: string): asserts value is string;
export declare function decimal(value: unknown, field: string): bigint;
export declare function callRecordFields(record: Readonly<Record<string, unknown>>): void;
export declare function evidenceFields(value: unknown, field: string): void;
export declare const equalValue: (left: unknown, right: unknown) => boolean;
export declare function unique<T>(items: readonly T[], key: (item: T) => string, field: string): void;
export declare function annotationTargets(value: unknown): void;
```

## 声明文件 `source-reach.d.ts`

```ts
import type { InputSourceName } from './input-sources.ts';
import type { WorkSnapshot } from './values.ts';
export type SourceReach = 'unreachable' | 'waiting' | 'not-interpreted';
export type SourceReachQuestion = Readonly<{
    snapshot: Pick<WorkSnapshot, 'entriesProgress' | 'pending' | 'backgroundPlaceholders' | 'backgroundCalls' | 'callRegistrations' | 'consumptions'>;
    execution: string;
    toolEntriesThrough: string;
    modelEntriesThrough: string;
    named: readonly string[];
    background: InputSourceName;
    live: readonly InputSourceName[];
}>;
export declare function judgeSourceReach(question: SourceReachQuestion): SourceReach;
```

## 声明文件 `source-requests.d.ts`

```ts
import { type TenantId } from '@omne-harness/legal-identity';
import type { InputId, SessionId, SessionOperationId } from './identity.ts';
import type { InputSourceName } from './input-sources.ts';
export type SourceRequest = Readonly<{
    tenant: TenantId;
    source: InputSourceName;
    request: string;
    session?: SessionId;
}>;
export type SourceRequestIdentities = Readonly<{
    session: SessionId;
    input: InputId;
    create: SessionOperationId;
    accept: SessionOperationId;
}>;
export declare function sourceRequestIdentities(request: SourceRequest): SourceRequestIdentities;
```

## 声明文件 `standing.d.ts`

```ts
import { type ForkFacts } from './fork.ts';
import type { SessionId, SessionOperationId } from './identity.ts';
import type { Decision, EncodedEntry } from './judgments.ts';
import type { Attendance, ClosingDisposition, Relation, SessionCreation, SessionTree, WorkSnapshot } from './values.ts';
export declare const MAX_SESSION_DEPTH = 3;
export declare const atDeepestLayer: (tree: SessionTree) => boolean;
export type RelatedSession = Readonly<{
    session: SessionId;
    lifecycle: WorkSnapshot['lifecycle'];
    tree: SessionTree;
}>;
type Standing = Readonly<{
    relation: Relation;
    attendance: Attendance;
    tree: SessionTree;
}>;
export declare function standingOf(snapshot: Pick<WorkSnapshot, 'session' | 'relation' | 'attendance' | 'tree'>): Standing;
export declare const closingOf: (snapshot: Pick<WorkSnapshot, 'creation'>) => ClosingDisposition;
export declare function relatedOf(snapshot: WorkSnapshot): RelatedSession;
export declare function judgeStanding(session: SessionId, creation: Pick<SessionCreation, 'relation' | 'attendance'>, related: RelatedSession | null | undefined): Decision | Readonly<{
    tree: SessionTree | null;
}>;
type Created = Readonly<{
    session: SessionId;
    operation: SessionOperationId;
    creation: SessionCreation;
}>;
export declare function relatedSessionOf(creation: Pick<SessionCreation, 'relation'>): SessionId | null;
export type ChildRecord = Readonly<{
    parent: SessionId;
    operation: SessionOperationId;
    entry: EncodedEntry;
}>;
export declare function childRecorded(created: Created): ChildRecord | null;
export declare function relatedAsRecorded(creation: Pick<SessionCreation, 'relation'>, tree: SessionTree | undefined): Readonly<{
    related?: RelatedSession;
}>;
export declare function judgeFork(creation: Pick<SessionCreation, 'fork' | 'relation'>, facts: ForkFacts | undefined): Decision | null;
export declare function forkAsRecorded(creation: Pick<SessionCreation, 'fork'>): Readonly<{
    fork?: ForkFacts;
}>;
export {};
```

## 声明文件 `start-answer.d.ts`

```ts
import type { AdvanceRef } from './identity.ts';
import type { CommitReceipt, NotedStart, StartedRun } from './faces.ts';
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
export declare function startAnswerOf(command: Extract<SessionCommand, {
    kind: 'startRun';
}>, snapshot: WorkSnapshot, receipt: CommitReceipt): StartedRun | NotedStart;
export declare function advanceAnswerOf(command: Extract<SessionCommand, {
    kind: 'claim' | 'reload';
}>, snapshot: WorkSnapshot, receipt: CommitReceipt): Readonly<{
    receipt: CommitReceipt;
    advance: AdvanceRef | null;
}>;
```

## 声明文件 `stop-reminder.d.ts`

```ts
import type { SystemReminderMessage } from '@omne-harness/message';
import type { BackgroundCallRecord, BackgroundCallStop } from './background-calls.ts';
import type { InputId, SessionOperationId } from './identity.ts';
import type { InputSourceName } from './input-sources.ts';
import type { RoutedInput } from './values.ts';
type Block = SystemReminderMessage['blocks'][number];
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export declare function stoppedText(message: string, stop: BackgroundCallStop): Block;
export declare function stopInputId(record: BackgroundCallRecord, operation: SessionOperationId): InputId;
export declare const callOpening: (record: BackgroundCallRecord) => string;
export declare function namedText(message: string, record: BackgroundCallRecord, current: number): Block;
export declare function stopReminderInput(record: BackgroundCallRecord, stop: BackgroundCallStop, source: InputSourceName): Ordinary;
export {};
```

## 声明文件 `take-back.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import type { HistoryEntry } from './faces.ts';
import type { InputId, SessionId, SessionOperationId } from './identity.ts';
import type { AdmittedSource } from './input-sources.ts';
import type { DecideReads, Decision } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
type TakeBack = Extract<SessionCommand, {
    kind: 'takeBackInput';
}>;
export type TakeBackFacts = Readonly<{
    role: AdmittedSource['role'];
    read: boolean;
}>;
export declare const TAKE_BACK_KINDS: readonly [
    "intake.routed",
    "message.delivered"
];
export declare const takeBackOf: (tenant: TenantId, session: SessionId, input: InputId) => SessionOperationId;
type Row = Pick<HistoryEntry, 'kind' | 'payload'>;
export declare function takeBackFacts(input: InputId, newestFirst: Iterable<Row>): TakeBackFacts | null | 'unreadable';
export declare function takeBackReads(command: SessionCommand, log: readonly HistoryEntry[] | undefined): Pick<DecideReads, 'takeBack'>;
export declare function decideTakeBack(snapshot: WorkSnapshot, command: TakeBack, { takeBack }: Pick<DecideReads, 'takeBack'>): Decision;
export {};
```

## 声明文件 `testing-access.d.ts`

```ts
import type { SessionAccessCheck, SessionAccessDecision, SessionAccessRequest } from './access.ts';
export type SessionAccessScript = SessionAccessDecision | Readonly<{
    kind: 'throw';
    error: unknown;
}>;
export interface ScriptedSessionAccessCheck<P> extends SessionAccessCheck<P> {
    readonly durability: 'none';
    readonly controls: Readonly<{
        asked(): readonly SessionAccessRequest<P>[];
    }>;
}
export declare function createScriptedSessionAccessCheck<P>(answers: readonly SessionAccessScript[]): ScriptedSessionAccessCheck<P>;
export declare function createPolicySessionAccessCheck<P>(policy: (request: SessionAccessRequest<P>) => SessionAccessScript): ScriptedSessionAccessCheck<P>;
export declare function withMemberSubject<P>(check: SessionAccessCheck<P>): SessionAccessCheck<P>;
```

## 声明文件 `testing-call-answers.d.ts`

```ts
import { type ConformanceCase } from './testing-case.ts';
import type { scene, SessionTransactionsFixture } from './testing-transactions.ts';
export declare function callAnswerCases<P>(sceneOf: typeof scene<P>): readonly ConformanceCase<SessionTransactionsFixture<P>>[];
```

## 声明文件 `testing-calls-left.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import { type SessionCall, type SessionCallBinding, type SessionLateCallFact, type SettledCallLookup } from './call-settlement.ts';
import type { ProducerRef, WorkSnapshot } from './values.ts';
export type CallsLeft = Readonly<{
    settled: readonly SessionCall[];
    late: readonly SessionLateCallFact[];
}>;
type Held = Readonly<{
    snapshot: WorkSnapshot;
    left: CallsLeft;
}>;
export declare const lookupOf: (store: Held | undefined) => SettledCallLookup;
export declare const leftAfter: (store: Held | undefined, reduced: CallsLeft) => CallsLeft;
export declare const lentFor: <T extends WorkSnapshot | null>(store: Held | undefined, snapshot: T, named: unknown) => T;
export declare function callIn(store: Held | undefined, consumption: string): SessionCall | null;
export declare function autoArchiveVerdict(snapshot: WorkSnapshot): "disabled" | "due" | "exempt" | "not-due" | "unavailable";
export declare const bindingFor: <F>(store: Outcome<Held, F>, producer: ProducerRef) => Outcome<SessionCallBinding | null, F>;
export declare const callAt: (stores: ReadonlyMap<string, Held>, key: Outcome<string, unknown>, consumption: string) => SessionCall | null;
export {};
```

## 声明文件 `testing-case.d.ts`

```ts
import type { Outcome } from '@omne-harness/operation-result';
import type { SessionFailure } from './faces.ts';
export type ConformanceCase<F> = Readonly<{
    name: string;
    clause: string;
    run(fixture: F): Promise<void>;
}>;
export declare class NotApplicable extends Error {
    readonly handle: string;
    constructor(handle: string);
}
export declare function isNotApplicable(error: unknown): error is NotApplicable;
export type CaseVerdict = Readonly<{
    kind: 'passed';
}> | Readonly<{
    kind: 'not-applicable';
    handle: string;
}>;
export declare function runConformanceCase<F>(conformance: ConformanceCase<F>, fixture: F): Promise<CaseVerdict>;
export declare function conformanceCase<F>(clause: string, name: string, run: (fixture: F) => Promise<void>): ConformanceCase<F>;
export declare function handle<T>(offered: T | undefined, name: string): T;
export declare function succeeded<T>(outcome: Outcome<T, SessionFailure>, what: string): T;
export declare function refused(outcome: Outcome<unknown, SessionFailure>, what: string): SessionFailure;
export declare function expectKind<T extends {
    kind: string;
}, K extends T['kind']>(value: T, kind: K, what: string): Extract<T, {
    kind: K;
}>;
export declare function shapeOf(answer: Outcome<unknown, SessionFailure>): string;
export declare function assertIndistinguishable(answers: Readonly<{
    real: Outcome<unknown, SessionFailure>;
    ghost: Outcome<unknown, SessionFailure>;
}>, what: string): void;
```

## 声明文件 `testing-delegated.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import { type SessionDelegatedTransactions } from './access.ts';
import type { DurableEvidence, SessionAccess, SessionId, SessionOperationId } from './identity.ts';
import type { SessionCreation } from './values.ts';
import type { GuardCommand, SessionCommand, SessionTransactionPort } from './ports.ts';
import { type ConformanceCase } from './testing-case.ts';
export interface SessionDelegatedTransactionsFixture<P> {
    readonly transactions: SessionTransactionPort<P>;
    readonly delegated: SessionDelegatedTransactions<P>;
    readonly access: SessionAccess<P>;
    readonly otherAccess: SessionAccess<P>;
    readonly creation: SessionCreation;
    operation(name: string): SessionOperationId;
    initializationGuards?(command: Extract<SessionCommand, {
        kind: 'create';
    }>): Promise<readonly GuardCommand[]>;
    checks(): number;
    decisionOf?(tenant: TenantId, session: SessionId, operation: SessionOperationId): DurableEvidence | null;
}
export declare function sessionDelegatedTransactionsConformance<P>(): readonly ConformanceCase<SessionDelegatedTransactionsFixture<P>>[];
export declare function memorySessionDelegatedTransactionsFixture(): SessionDelegatedTransactionsFixture<string>;
```

## 声明文件 `testing-entries.d.ts`

```ts
import { type ConformanceCase } from './testing-case.ts';
import { type SessionTransactionsFixture } from './testing-transactions.ts';
export declare function sessionEntriesConformance<P>(): readonly ConformanceCase<SessionTransactionsFixture<P>>[];
```

## 声明文件 `testing-fork.d.ts`

```ts
import { type ForkFacts, type SessionFork } from './fork.ts';
import { type Outcome } from '@omne-harness/operation-result';
import type { TenantId } from '@omne-harness/legal-identity';
import type { ForkPointRead, HistoryEntry, HistoryPage, ModelViewRow, SessionFailure } from './faces.ts';
import type { EntryId, SessionId, SessionRevision } from './identity.ts';
import type { EncodedEntry, DecideReads } from './judgments.ts';
import { type MaterializedModelView } from './model-view.ts';
import type { SessionCommand } from './ports.ts';
import { type Cursor } from './testing-history-cursor.ts';
import type { WorkSnapshot } from './values.ts';
export type MemoryFork = Readonly<{
    fork: SessionFork;
    inherited: readonly HistoryEntry[];
    prefix: readonly string[];
    owners: ReadonlyMap<string, SessionId>;
}>;
type Held = Readonly<{
    snapshot: WorkSnapshot;
    modelView: MaterializedModelView;
    entries: readonly HistoryEntry[];
    fork?: MemoryFork;
}>;
export declare function chainOf(store: Pick<Held, 'entries' | 'fork'>): readonly HistoryEntry[];
export declare function entryIdAt(store: Pick<Held, 'entries' | 'fork'>, index: number): EntryId;
export type ForkStart = Readonly<{
    facts: ForkFacts;
    modelView: MaterializedModelView;
    fork: MemoryFork;
}>;
type KeyOf = (tenant: TenantId, session: SessionId) => Outcome<string, SessionFailure>;
export declare function committedModelView(store: Held | undefined, start: ForkStart | undefined, entries: readonly HistoryEntry[]): Readonly<{
    epoch: string;
    rows: readonly ModelViewRow[];
    past?: ReadonlyMap<string, readonly ModelViewRow[]>;
}>;
export declare function startOf(stores: ReadonlyMap<string, Held>, keyOf: KeyOf, command: SessionCommand, readable: boolean): ForkStart | undefined;
export declare const reads: (start: ForkStart | undefined) => Readonly<{
    fork?: ForkFacts;
}>;
export declare const kept: (store: Pick<Held, 'fork'> | undefined, start?: ForkStart) => Readonly<{
    fork?: MemoryFork;
}>;
export declare function numbered(store: Pick<Held, 'entries' | 'fork'> | undefined, start: ForkStart | undefined, revision: SessionRevision, entries: readonly EncodedEntry[]): HistoryEntry[];
export declare const compactionOf: (store: Held, through: string) => Readonly<{
    origin: import("@omne-harness/message").RecordEntryRef;
    base: import("@omne-harness/message").CompactionBase;
    covered: readonly import("@omne-harness/message").CoveredEntry[];
    after: readonly import("@omne-harness/message").CoveredEntry[];
    open: readonly import("@omne-harness/message").RecordEntryRef[];
}> | null;
export declare const chained: <S extends Held>(store: S) => S & {
    entries: readonly Readonly<{
        id: EntryId;
        revision: SessionRevision;
        kind: string;
        schema: import("@omne-harness/exchange-refs").Adoption;
        payload: import("@omne-harness/json-text").JsonValue;
        origin: Readonly<{
            owner: string;
            via: string | null;
            source: import("@omne-harness/exchange-refs").DurableEvidence;
        }>;
        at?: string;
    }>[];
    inherited: number;
};
export declare function pointRead(store: Outcome<Held, SessionFailure>, key: Outcome<string, SessionFailure>, asking: string | null): Outcome<ForkPointRead, SessionFailure>;
type HistoryAsk = Readonly<{
    inherited?: true;
    from: unknown;
    direction: string;
}>;
export declare function inheritedRefusal(input: HistoryAsk): SessionFailure | null;
export declare function prefixPage(store: Held, cursor: Cursor, issued: Set<string>): HistoryPage | null;
export declare function contextReads(store: Held | undefined, key: string, command: SessionCommand): Pick<DecideReads, 'compaction' | 'compactionEpoch'>;
export {};
```

## 声明文件 `testing-history-cursor.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import { type TenantId } from '@omne-harness/legal-identity';
import type { HistoryEntry, SessionFailure, SessionHistory } from './faces.ts';
import type { EntryId, SessionId } from './identity.ts';
export type Cursor = Readonly<{
    tenant: string;
    session: SessionId;
    kinds: readonly string[];
    direction: 'forward' | 'backward';
    lower?: number;
    upper: number;
    scanned: number;
    pageBytes: number;
    inherited?: number;
    withoutMessages?: true;
}>;
export declare function encodeCursor(cursor: Cursor): string;
export declare function decodeCursor(text: string): Cursor | null;
type Held = Readonly<{
    entries: readonly HistoryEntry[];
}>;
export declare function beginCursor({ entries }: Held, input: Parameters<SessionHistory<unknown>['begin']>[0]): Outcome<Cursor, SessionFailure>;
export declare function sinceCursor(store: Readonly<{
    entries: readonly HistoryEntry[];
}>, input: Readonly<{
    tenant: TenantId;
    session: SessionId;
    after: EntryId;
    kinds: readonly string[];
    pageBytes: number;
}>): Outcome<Cursor, SessionFailure>;
export declare const withoutMessage: (entry: HistoryEntry) => HistoryEntry;
export declare function entryIn(entries: readonly HistoryEntry[], input: Readonly<{
    entry: EntryId;
    kinds: readonly string[];
}>): HistoryEntry | null;
export {};
```

## 声明文件 `testing-history-source.d.ts`

```ts
import type { HistoryEntry } from './faces.ts';
import type { SessionHistoryIndex, SessionHistoryReads, SessionInputAdmission, SessionInputScope } from './history-values.ts';
import type { DurableEvidence, InputId, SessionAccess } from './identity.ts';
import type { SessionLogObservation } from './projection.ts';
import type { WorkSnapshot } from './values.ts';
export declare function entryEvidence(row: HistoryEntry): DurableEvidence;
export interface MemorySessionHistorySource {
    observe(observation: SessionLogObservation): void;
    admit(scope: Pick<SessionAccess<never>, 'tenant' | 'session'>, input: InputId, admission: SessionInputAdmission): void;
    read(snapshot: WorkSnapshot, entries: readonly HistoryEntry[], scope: SessionInputScope): Readonly<{
        index: SessionHistoryIndex;
        reads: SessionHistoryReads;
    }>;
}
export declare function createMemorySessionHistorySource(): MemorySessionHistorySource;
```

## 声明文件 `testing-initialization-source.d.ts`

```ts
import type { SessionFailure, Reply } from './faces.ts';
import type { GuardCommand, SessionCommand } from './ports.ts';
export type InitializationCommand = Extract<SessionCommand, {
    kind: 'create' | 'completeInitialization';
}>;
export interface MemoryInitializationSource {
    readonly durability: 'none';
    prepare(command: InitializationCommand): Reply<readonly GuardCommand[]>;
    verify(command: InitializationCommand, guards: readonly GuardCommand[]): SessionFailure | null;
    readonly controls: Readonly<{
        register(command: InitializationCommand, guard: GuardCommand): void;
        eligible(value: boolean): void;
        available(value: boolean): void;
    }>;
}
export declare function createMemoryInitializationSource(): MemoryInitializationSource;
```

## 声明文件 `testing-initialization.d.ts`

```ts
import type { WorkSnapshot } from './values.ts';
import type { GuardCommand } from './ports.ts';
import type { InitializationCommand } from './testing-initialization-source.ts';
import { type InitialAdoption, type InitializationGuardFacts, type InitializationGuardResult } from './initialization-schema.ts';
export declare function adoptedInitializationFixture(command: Extract<InitializationCommand, {
    kind: 'create';
}>): InitialAdoption;
export declare function initializationFixtureFacts(command: InitializationCommand, snapshot: WorkSnapshot | null, initialAdoption: InitialAdoption | null, results?: readonly InitializationGuardResult[]): InitializationGuardFacts;
export declare function initializationFixtureGuard(facts: InitializationGuardFacts): GuardCommand;
```

## 声明文件 `testing-inputs.d.ts`

```ts
import type { SessionInputScope } from './history-values.ts';
import type { InputId } from './identity.ts';
import type { SessionCommand } from './ports.ts';
import type { RoutedInput, WorkSnapshot } from './values.ts';
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export declare function admittedInputs(command: SessionCommand, decided?: readonly Ordinary[]): readonly Ordinary[];
export declare function withInputs(kept: ReadonlyMap<InputId, Ordinary> | undefined, added: readonly Ordinary[]): Map<InputId, Ordinary>;
export declare function inputScope(command: SessionCommand, snapshot: WorkSnapshot | undefined): SessionInputScope;
export {};
```

## 声明文件 `testing-log.d.ts`

```ts
import type { SessionTransactionPort } from './ports.ts';
import type { SessionLogObservation } from './projection.ts';
import { type ConformanceCase } from './testing-case.ts';
import { type SessionTransactionsFixture } from './testing-transactions.ts';
export interface SessionLogFixture<P> extends SessionTransactionsFixture<P> {
    readonly port: SessionTransactionPort<P> & Readonly<{
        commitLog: NonNullable<SessionTransactionPort<P>['commitLog']>;
    }>;
    observe(observation: SessionLogObservation): Promise<void>;
    delegatedView?(): SessionTransactionPort<P>;
}
export declare function sessionLogConformance<P>(): readonly ConformanceCase<SessionLogFixture<P>>[];
export declare function memorySessionLogFixture(): SessionLogFixture<string>;
```

## 声明文件 `testing-model-view-reads.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import { type MaterializedModelView } from './model-view.ts';
import type { HistoryEntry, SessionFailure, SessionHistory } from './faces.ts';
import type { WorkSnapshot } from './values.ts';
type ModelViewInput<P> = Parameters<SessionHistory<P>['readModelView']>[0];
type CompactionContextInput<P> = Parameters<SessionHistory<P>['readCompactionContext']>[0];
type Answer<P, K extends 'readModelView' | 'readCompactionContext'> = Awaited<ReturnType<SessionHistory<P>[K]>>;
export declare function memoryModelViewPage<P>(view: MaterializedModelView, key: Outcome<string, SessionFailure>, input: ModelViewInput<P>): Answer<P, 'readModelView'>;
export declare function memoryCompactionContext<P>(store: Readonly<{
    entries: readonly HistoryEntry[];
    snapshot: WorkSnapshot;
    modelView: MaterializedModelView;
    inherited?: number;
}>, key: Outcome<string, SessionFailure>, input: CompactionContextInput<P>): Answer<P, 'readCompactionContext'>;
export {};
```

## 声明文件 `testing-pending.d.ts`

```ts
import type { PendingReason } from './faces.ts';
import type { WorkSnapshot } from './values.ts';
export declare function pendingReasonsOf(snapshot: WorkSnapshot): readonly PendingReason[];
```

## 声明文件 `testing-ports.d.ts`

```ts
import type { SessionClock, SessionContextInput, SessionEvidenceBridge, SessionIdentityBridge, SessionCommand } from './ports.ts';
import type { MemoryInitializationSource } from './testing-initialization-source.ts';
export type IdentityScript = 'allow' | 'deny' | 'unavailable';
export interface ScriptedSessionIdentityBridge<P> extends SessionIdentityBridge<P> {
    readonly durability: 'none';
    readonly controls: Readonly<{
        script(next: IdentityScript): void;
        asked(): readonly SessionCommand[];
    }>;
}
export declare function createScriptedSessionIdentityBridge<P>(initial?: IdentityScript): ScriptedSessionIdentityBridge<P>;
export interface MemorySessionEvidenceBridge extends SessionEvidenceBridge {
    readonly durability: 'none';
    readonly controls: Readonly<{
        unavailable(down: boolean): void;
    }>;
}
export declare function createMemorySessionEvidenceBridge(options?: Readonly<{
    initialization?: MemoryInitializationSource;
}>): MemorySessionEvidenceBridge;
export interface MemorySessionContextInput<P> extends SessionContextInput<P> {
    readonly durability: 'none';
    readonly controls: Readonly<{
        unavailable(down: boolean): void;
    }>;
}
export declare function createMemorySessionContextInput<P>(): MemorySessionContextInput<P>;
export interface MemorySessionClock extends SessionClock {
    readonly durability: 'none';
    readonly controls: Readonly<{
        advance(milliseconds: number): void;
        instantAfter(milliseconds: number): string;
        unavailable(down: boolean): void;
    }>;
}
export declare function createMemorySessionClock(): MemorySessionClock;
```

## 声明文件 `testing-provider-conformance.d.ts`

```ts
import { type ConformanceCase } from './testing-case.ts';
import type { MemoryAgentDrive, MemoryScopeRelease, MemorySessionIdleInput, MemorySessionNotifier } from './testing-providers.ts';
import type { MemorySessionClock, MemorySessionContextInput, MemorySessionEvidenceBridge, ScriptedSessionIdentityBridge } from './testing-ports.ts';
export declare function sessionIdentityBridgeConformance(): readonly ConformanceCase<ScriptedSessionIdentityBridge<string>>[];
export declare function sessionEvidenceBridgeConformance(): readonly ConformanceCase<MemorySessionEvidenceBridge>[];
export declare function sessionContextInputConformance(): readonly ConformanceCase<MemorySessionContextInput<string>>[];
export declare function sessionClockConformance(): readonly ConformanceCase<MemorySessionClock>[];
export declare function sessionIdleInputConformance(): readonly ConformanceCase<MemorySessionIdleInput<string>>[];
export declare function sessionNotifierConformance(): readonly ConformanceCase<MemorySessionNotifier>[];
export declare function scopeReleaseConformance(): readonly ConformanceCase<MemoryScopeRelease>[];
export declare function agentDriveConformance(): readonly ConformanceCase<MemoryAgentDrive>[];
```

## 声明文件 `testing-providers.d.ts`

```ts
import type { IdleObservation, ScopeReleaseDisposition } from './values.ts';
import type { AgentDrivePort, DriveTarget, ExecutionStatus, ScopeReleasePort, SessionIdleInput, SessionNotifier } from './ports.ts';
export interface MemorySessionIdleInput<P> extends SessionIdleInput<P> {
    readonly durability: 'none';
    readonly controls: Readonly<{
        observation(value: IdleObservation): void;
        unavailable(value: boolean): void;
    }>;
}
export declare function createMemorySessionIdleInput<P>(initial: IdleObservation): MemorySessionIdleInput<P>;
export interface MemorySessionNotifier extends SessionNotifier {
    readonly durability: 'none';
    readonly controls: Readonly<{
        drop(value: boolean): void;
        notifications(): readonly Parameters<SessionNotifier['committed']>[0][];
    }>;
}
export declare function createMemorySessionNotifier(): MemorySessionNotifier;
export interface MemoryScopeRelease extends ScopeReleasePort {
    readonly durability: 'none';
    readonly controls: Readonly<{
        dispositions(values: readonly ScopeReleaseDisposition[]): void;
        requests(): readonly Parameters<ScopeReleasePort['release']>[0][];
    }>;
}
export declare function createMemoryScopeRelease(): MemoryScopeRelease;
export interface MemoryAgentDrive extends AgentDrivePort {
    readonly durability: 'none';
    readonly controls: Readonly<{
        denied(value: boolean): void;
        unavailable(value: boolean): void;
        status(input: Omit<DriveTarget, 'operation'>, value: ExecutionStatus): void;
    }>;
}
export declare function createMemoryAgentDrive(): MemoryAgentDrive;
```

## 声明文件 `testing-residents.d.ts`

```ts
import type { HistoryEntry, ResidentReference } from './faces.ts';
import type { WorkSnapshot } from './values.ts';
export declare function residentReferences({ lifecycle, tenant, session, residents, residentKeys }: WorkSnapshot, key: string): readonly ResidentReference[];
export declare function pageSegment(entries: readonly HistoryEntry[], earliest: HistoryEntry | undefined): Readonly<{
    segment?: number;
}>;
export declare function segmentRange(entries: readonly HistoryEntry[], segment: number | undefined): Readonly<{
    lower: number;
    upper: number;
}> | null;
```

## 声明文件 `testing-results.d.ts`

```ts
import type { CommitReceipt } from './faces.ts';
import type { Decision } from './judgments.ts';
import type { SessionCommand } from './ports.ts';
import type { WorkSnapshot } from './values.ts';
export type Recall = (receipt: CommitReceipt) => unknown;
export declare function resultOf(command: SessionCommand, snapshot: WorkSnapshot, decided: Pick<Extract<Decision, {
    kind: 'entries';
}>, 'withdrawal'>): Recall | null;
```

## 声明文件 `testing-selections.d.ts`

```ts
import { type ConformanceCase } from './testing-case.ts';
import type { scene, SessionTransactionsFixture } from './testing-transactions.ts';
export declare function selectionCases<P>(sceneOf: typeof scene<P>): readonly ConformanceCase<SessionTransactionsFixture<P>>[];
```

## 声明文件 `testing-sources.d.ts`

```ts
import { prepareLogTerms, type InputSources, type IntakeSubject, type IntakeTerms, type InputSourceDeclaration, type InputSourceName, type InputSourceRegistry, type SessionDerivedInputs, type SessionIntakeBudget } from './input-sources.ts';
import type { SessionAccessCheck } from './access.ts';
import type { GuardCommand, SessionCommand } from './ports.ts';
export declare const TESTING_SYSTEM_COMPONENT = "session-testing";
export declare const TESTING_SOURCES: Readonly<{
    person: InputSourceName;
    system: InputSourceName;
    quiet: InputSourceName;
    riding: InputSourceName;
    outcome: InputSourceName;
    stop: InputSourceName;
    compaction: InputSourceName;
    live: InputSourceName;
    trace: InputSourceName;
    others: InputSourceName;
    goesOn: InputSourceName;
}>;
export declare const TESTING_DECLARATIONS: readonly InputSourceDeclaration[];
export declare function testingInputSources(): InputSourceRegistry;
export declare function testingDerivedInputs(sources?: Pick<InputSourceRegistry, 'official'>): SessionDerivedInputs;
export declare function testingIntakeGuards(command: SessionCommand, given?: IntakeSubject | null): readonly GuardCommand[];
export type TestingWriterOptions = Readonly<{
    sources?: InputSources | null;
    derived?: SessionDerivedInputs | null;
    budget?: SessionIntakeBudget;
    subjects?: 'strict' | 'member-by-default';
}>;
export declare function testingWriter<P>(options: TestingWriterOptions): {
    check: (check: SessionAccessCheck<P>) => SessionAccessCheck<P>;
    guards: (command: SessionCommand, guards: readonly GuardCommand[], subject: IntakeSubject | undefined) => Promise<readonly GuardCommand[]>;
    entries: () => IntakeTerms['derived'];
    log: (observation: Parameters<typeof prepareLogTerms>[0]) => IntakeTerms['derived'];
};
```

## 声明文件 `testing-store-reads.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import { type Outcome } from '@omne-harness/operation-result';
import type { SessionModelSelection } from './control-values.ts';
import type { HistoryEntry, SessionFailure } from './faces.ts';
import type { SessionId } from './identity.ts';
import type { DecideReads, OperationRecord } from './judgments.ts';
import { type MaterializedModelView } from './model-view.ts';
import type { SessionCommand } from './ports.ts';
import * as gone from './testing-calls-left.ts';
import { type MemoryFork } from './testing-fork.ts';
import type { WorkSnapshot } from './values.ts';
type Held = Readonly<{
    snapshot: WorkSnapshot;
    left: gone.CallsLeft;
    modelView: MaterializedModelView;
    entries: HistoryEntry[];
    fork?: MemoryFork;
}>;
type KeyOf = (tenant: TenantId, session: SessionId) => Outcome<string, SessionFailure>;
export declare function relatedReads<S extends Held>(stores: ReadonlyMap<string, S>, keyOf: KeyOf, command: SessionCommand): Pick<DecideReads, 'related'>;
export declare function recordChild<S extends Held>(stores: Map<string, S>, keyOf: KeyOf, command: SessionCommand): void;
type Operated<O> = Readonly<{
    operations: ReadonlyMap<unknown, O>;
    entries: readonly HistoryEntry[];
}>;
export declare function frozenOperation<O extends Readonly<{
    record: OperationRecord;
}>>(store: Operated<O> | undefined): O | undefined;
export declare function readStoredModelSelection(store: Operated<{
    record: OperationRecord;
}> & Pick<Held, 'snapshot'>): Outcome<SessionModelSelection, SessionFailure>;
export {};
```

## 声明文件 `testing-transactions.d.ts`

```ts
import { type SessionIntakeLimits } from './intake.ts';
import { type MemorySessionHistorySource } from './testing-history-source.ts';
import { type Outcome } from '@omne-harness/operation-result';
import { type TenantId } from '@omne-harness/legal-identity';
import { type SessionAccessCheck, type SessionDelegatedTransactions } from './access.ts';
import type { DurableEvidence, EntryId, InputId, RunId, SessionAccess, SessionId, SessionOperationId, SessionRevision } from './identity.ts';
import type { SessionCallTerminal } from './control-values.ts';
import type { BoundedClose, RoutedInput, RunTerminal, SessionCreation, Participation } from './values.ts';
import type { CommitReceipt, AdmittedMessage, EntryClass, HistoryEntry, SessionFailure } from './faces.ts';
import type { GuardCommand, MutationName, Mutations, SessionCommand, SessionTransactionPort } from './ports.ts';
import { type SessionLogObservation } from './projection.ts';
import type { SessionCall } from './call-settlement.ts';
import { type TestingWriterOptions } from './testing-sources.ts';
import { type MemoryInitializationSource } from './testing-initialization-source.ts';
import { type ConformanceCase } from './testing-case.ts';
export interface MemorySessionTransactions<P> extends SessionTransactionPort<P> {
    readonly durability: 'none';
    readonly commitLog: NonNullable<SessionTransactionPort<P>['commitLog']>;
    readonly controls: Readonly<{
        entriesOf(tenant: TenantId, session: SessionId): readonly HistoryEntry[];
        callOf(tenant: TenantId, session: SessionId, consumption: string): SessionCall | null;
        decisionOf(tenant: TenantId, session: SessionId, operation: SessionOperationId): DurableEvidence | null;
    }>;
}
export interface MemorySessionLogTransactions<P> extends MemorySessionTransactions<P> {
    readonly controls: MemorySessionTransactions<P>['controls'] & Readonly<{
        project(observation: SessionLogObservation, operation: SessionOperationId): Promise<Outcome<CommitReceipt, SessionFailure>>;
        directoryAvailable(available: boolean): void;
        forkSourceAvailable(available: boolean): void;
        recordCallTerminal(tenant: TenantId, session: SessionId, terminal: SessionCallTerminal): void;
    }>;
}
export interface MemoryInitializationTransactions<P> extends MemorySessionLogTransactions<P> {
    readonly controls: MemorySessionLogTransactions<P>['controls'] & Readonly<{
        failNextInitializationCommit(): void;
        loseNextInitializationReply(): void;
    }>;
}
export type MemorySessionTransactionOptions<P> = TestingWriterOptions & Readonly<{
    intakeLimits?: SessionIntakeLimits;
    initialization?: MemoryInitializationSource;
    history?: MemorySessionHistorySource;
    accessCheck: SessionAccessCheck<P>;
}>;
export type MemorySessionTransactionPair<P> = Readonly<{
    transactions: MemoryInitializationTransactions<P>;
    delegated: SessionDelegatedTransactions<P>;
}>;
export declare function createMemorySessionTransactionPair<P>(options: MemorySessionTransactionOptions<P>): MemorySessionTransactionPair<P>;
export declare function createMemorySessionTransactions<P>(options: MemorySessionTransactionOptions<P>): MemoryInitializationTransactions<P>;
export interface SessionTransactionsFixture<P> {
    readonly port: SessionTransactionPort<P>;
    readonly access: SessionAccess<P>;
    readonly otherAccess?: SessionAccess<P>;
    readonly creation: SessionCreation;
    operation(name: string): SessionOperationId;
    prepareInputAdmission?(input: Readonly<{
        execution: string;
        input: InputId;
        operation: SessionOperationId;
        receipt: DurableEvidence;
    }>): Promise<void>;
    publishMessageParticipation?(input: Readonly<{
        execution: string;
        operation: string;
        value: AdmittedMessage;
    }>): Promise<Participation>;
    initializationGuards?(command: Extract<SessionCommand, {
        kind: 'create';
    }>): Promise<readonly GuardCommand[]>;
    readonly askedAccessChecks?: () => number;
}
type Commit<K extends MutationName> = Awaited<ReturnType<Mutations[K]>>;
export declare function scene<P>(fixture: SessionTransactionsFixture<P>): {
    port: SessionTransactionPort<P>;
    access: SessionAccess<P>;
    base: {
        tenant: TenantId;
        session: SessionId;
    };
    commit: <K extends MutationName>(command: Extract<SessionCommand, {
        kind: K;
    }>, guards?: readonly GuardCommand[], as?: SessionAccess<P>) => Promise<Commit<K>>;
    create: (name?: string, creation?: Readonly<{
        definition: Readonly<{
            name: string;
            candidate: import("@omne-harness/exchange-refs").Adoption;
        }>;
        execution: import("@omne-harness/exchange-refs").Adoption;
        purpose: string;
        workspace: import("@omne-harness/legal-identity").WorkspaceId | null;
        workspaceAttachment: import("./values.ts").WorkspaceAttachment | null;
        drb?: import("./values.ts").SelectedDrb;
        emptied?: true;
        attached?: readonly import("./values.ts").AttachedWorkspace[];
        carried?: readonly import("@omne-harness/json-text").JsonValue[];
        sealed?: true;
        modes: Readonly<{
            kind: 'explicit';
            value: import("./values.ts").Modes;
        }> | Readonly<{
            kind: 'tenant-default';
            source: import("@omne-harness/exchange-refs").Adoption;
        }>;
        initial: Extract<RoutedInput, {
            kind: 'ordinary';
        }> | null;
        entryContract: import("@omne-harness/exchange-refs").Adoption;
        initialModelSelection?: import("./control-values.ts").SavedModelSelection;
        initialLoop?: import("./control-values.ts").SavedLoopSelection;
        residentAdoption?: import("./values.ts").ResidentAdoption;
        initialization?: import("./values.ts").InitializationSources;
        relation?: import("./values.ts").Relation;
        attendance?: import("./values.ts").Attendance;
        closing?: import("./values.ts").ClosingDisposition;
        once?: true;
        title?: string;
        noHandoff?: true;
        fork?: import('./fork.ts').SessionFork;
    }>) => Promise<Outcome<Readonly<{
        receipt: CommitReceipt;
    }>, SessionFailure>>;
    accept: (input: string, name?: string, value?: Extract<RoutedInput, {
        kind: 'ordinary';
    }>) => Promise<Outcome<Readonly<{
        operation: SessionOperationId;
        revision: SessionRevision;
        first: EntryId;
        last: EntryId;
        recovered: boolean;
        source: DurableEvidence;
    }>, SessionFailure>>;
    startRun: (name?: string, entry?: EntryClass) => Promise<Outcome<Readonly<{
        receipt: CommitReceipt;
        advance: import("./identity.ts").AdvanceRef;
        adopted: import("@omne-harness/exchange-refs").Adoption;
        initial: import("./identity.ts").InitialBatch;
        execution: string;
    }>, SessionFailure>>;
    handover: (execution: string, input: string, name?: string) => Promise<Outcome<Readonly<{
        operation: SessionOperationId;
        revision: SessionRevision;
        first: EntryId;
        last: EntryId;
        recovered: boolean;
        source: DurableEvidence;
    }>, SessionFailure>>;
    message: (execution: string, text: string, name?: string) => Promise<Outcome<Readonly<{
        operation: SessionOperationId;
        revision: SessionRevision;
        first: EntryId;
        last: EntryId;
        recovered: boolean;
        source: DurableEvidence;
    }>, SessionFailure>>;
    publishMessage: (execution: string, text: string) => Promise<Participation | null>;
    finish: (name?: string, bounded?: BoundedClose) => Promise<Outcome<Readonly<{
        receipt: CommitReceipt;
        terminal: RunTerminal;
    }>, SessionFailure>>;
    readWork: () => Promise<Readonly<{
        workEntryIndex?: import("./work-entry-values.ts").SessionWorkEntryIndex;
        session: SessionId;
        tenant: TenantId;
        revision: SessionRevision;
        interpreter: import("@omne-harness/exchange-refs").Adoption;
        source: DurableEvidence;
        lifecycle: 'initializing' | 'dormant' | 'active' | 'frozen' | 'archived';
        frozen: import("./values.ts").SessionFrozen | null;
        residents: readonly import("./values.ts").ResidentTool[];
        definition: Readonly<{
            name: string;
            adopted: import("@omne-harness/exchange-refs").Adoption;
        }>;
        execution: import("@omne-harness/exchange-refs").Adoption;
        declarations: DurableEvidence;
        permissions: import("./permission-values.ts").SessionPermissions;
        authorizations: import("./authorizations.ts").AuthorizationContext;
        revisions: Readonly<{
            workspace: string;
            declarations: string;
        }>;
        run: import("./values.ts").RunState;
        pending: readonly InputId[];
        handed: readonly InputId[];
        waiting: readonly import("./values.ts").Waiting[];
        consumptions: readonly import("./values.ts").Consumption[];
        controls: readonly import("./values.ts").ControlProgress[];
        unresolved: readonly SessionOperationId[];
        creation: SessionCreation;
        tasks: readonly import("./values.ts").RecoveryTask[];
        idle: Readonly<{
            observation: import("./values.ts").IdleObservation;
            commit: DurableEvidence;
        }> | null;
        todos?: readonly import("./todos.ts").TodoItem[];
        executions?: readonly import("./values.ts").RunExecution[];
        residentKeys?: import("./values.ts").ResidentAdoption['keys'];
        segments?: readonly import("./values.ts").ResidentSegment[];
        relation?: import("./values.ts").Relation;
        tree?: import("./values.ts").SessionTree;
        attendance?: import("./values.ts").Attendance;
        resident?: boolean;
        children?: readonly SessionId[];
        autoArchive?: import("./values.ts").AutoArchivePolicy;
        taken?: readonly InputId[];
        unanswered?: readonly InputId[];
        awaitingPerson?: true;
        compactionRequest?: SessionOperationId;
        segment?: import("./segment.ts").SessionSegment;
        adoptsAnew?: true;
        handedOff?: import("./segment.ts").SavedHandoff;
        limitTold?: true;
        outOfHandoffs?: true;
        goingOn?: import("./segment.ts").GoingOn;
        spokenTitle?: string;
        backgroundPlaceholders?: readonly import("./identity.ts").ConsumptionId[];
        takenInCalls?: readonly import("./identity.ts").ConsumptionId[];
        backgroundCalls?: readonly import("./background-calls.ts").BackgroundCallRecord[];
        backgroundOrdinal?: number;
        uncountedInputs?: readonly InputId[];
        quietInputs?: readonly InputId[];
        ridingInputs?: readonly InputId[];
        deferredInputs?: readonly Readonly<{
            input: InputId;
            run: RunId | null;
        }>[];
        deliveredTail?: readonly InputId[];
        takenBack?: readonly InputId[];
        liveFrames?: readonly Readonly<{
            input: InputId;
            frame: import("./live-fold.ts").LiveFrameFact;
        }>[];
        releasedScopes?: readonly Readonly<{
            task: SessionOperationId;
            scope: string;
        }>[];
        contextScopes?: readonly import("./values.ts").ContextScopeBinding[];
        contextRecords?: readonly Readonly<{
            scope: string;
            declaration: import("./values.ts").DeclarationChange;
        }>[];
        touchedFiles?: readonly import("./touched-files.ts").TouchedFile[];
        heardPlaces?: readonly import("./others-changes.ts").HeardPlace[];
        workspaceVisits?: readonly import("./values.ts").WorkspaceDirectoryVisit[];
        workspaceVisit?: import("./values.ts").WorkspaceDirectoryVisit;
        workspaceBackgroundVisits?: readonly Readonly<{
            consumption: import("./identity.ts").ConsumptionId;
            visit: import("./values.ts").WorkspaceDirectoryVisit;
            input?: InputId;
        }>[];
        changes?: readonly import("./values.ts").DeclarationChange[];
        initialization?: import("./values.ts").InitializationState;
        historyIndex?: import("./history-values.ts").SessionHistoryIndex;
        callRegistrations?: readonly import("./call-values.ts").SessionCallRecord[];
        callWaits?: readonly import("./call-values.ts").SessionCallWait[];
        unansweredCalls?: readonly string[];
        entriesProgress?: readonly import("./interpretation-values.ts").SessionEntriesProgress[];
    }>>;
    openRun: () => Promise<string>;
};
export declare function sessionTransactionsConformance<P>(): readonly ConformanceCase<SessionTransactionsFixture<P>>[];
export declare function memorySessionTransactionsFixture(): SessionTransactionsFixture<string>;
export declare function memoryFixtureParts(): Readonly<{
    fixture: SessionTransactionsFixture<string> & Readonly<{
        port: MemoryInitializationTransactions<string>;
    }>;
    history: MemorySessionHistorySource;
    delegated: SessionDelegatedTransactions<string>;
}>;
export declare function memoryInitializationGuards(initialization: MemoryInitializationSource): (command: Extract<SessionCommand, {
    kind: 'create';
}>) => Promise<readonly GuardCommand[]>;
export {};
```

## 声明文件 `testing-values.d.ts`

```ts
import { type TenantId, type WorkspaceId } from '@omne-harness/legal-identity';
import type { Message } from '@omne-harness/message';
import type { Adoption, DurableEvidence, InputId, SessionAccess, SessionId, SessionOperationId } from './identity.ts';
import type { RoutedInput, SessionCreation } from './values.ts';
import type { GuardCommand } from './ports.ts';
export declare const TESTING_OWNER = "@omne-harness/session-contract/testing";
export declare function adoption(name: string): Adoption;
export declare function evidence(record: string): DurableEvidence;
export declare function mintEvidence(record: string, content: unknown): DurableEvidence;
export declare function testingTenant(organization: string, account: string): TenantId;
export declare function testingWorkspace(text: string): WorkspaceId;
export declare const sessionId: (text: string) => SessionId;
export declare const inputId: (text: string) => InputId;
export declare const operationId: (text: string) => SessionOperationId;
export declare function memoryAccess<P>(principal: P, session?: string): SessionAccess<P>;
export declare function memoryOtherAccess<P>(principal: P, session?: string): SessionAccess<P>;
export declare function userMessage(text: string, id?: string): Message;
export declare function assistantMessage(text: string, id?: string): Message;
export declare function ordinaryInput(input: string, text?: string): Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export declare function creation(overrides?: Partial<SessionCreation>): SessionCreation;
export declare function guard(participant: string, owner: string, facts: unknown): GuardCommand;
```

## 声明文件 `testing.d.ts`

```ts
export { NotApplicable, assertIndistinguishable, conformanceCase, expectKind, handle, isNotApplicable, refused, runConformanceCase, shapeOf, succeeded, type CaseVerdict, type ConformanceCase, } from './testing-case.ts';
export { createMemorySessionTransactionPair, createMemorySessionTransactions, memorySessionTransactionsFixture, sessionTransactionsConformance, type MemorySessionTransactionPair, type MemorySessionTransactions, type MemorySessionLogTransactions, type MemoryInitializationTransactions, type SessionTransactionsFixture, } from './testing-transactions.ts';
export { pendingReasonsOf } from './testing-pending.ts';
export { entryIn } from './testing-history-cursor.ts';
export { sessionEntriesConformance } from './testing-entries.ts';
export { memorySessionLogFixture, sessionLogConformance, type SessionLogFixture, } from './testing-log.ts';
export { memorySessionDelegatedTransactionsFixture, sessionDelegatedTransactionsConformance, type SessionDelegatedTransactionsFixture, } from './testing-delegated.ts';
export { createMemorySessionClock, createMemorySessionContextInput, createMemorySessionEvidenceBridge, createScriptedSessionIdentityBridge, type IdentityScript, type MemorySessionClock, type MemorySessionContextInput, type MemorySessionEvidenceBridge, type ScriptedSessionIdentityBridge, } from './testing-ports.ts';
export { TESTING_OWNER, adoption, assistantMessage, creation, evidence, guard, inputId, memoryAccess, memoryOtherAccess, mintEvidence, operationId, ordinaryInput, sessionId, testingTenant, testingWorkspace, userMessage, } from './testing-values.ts';
export * from './testing-providers.ts';
export { createMemoryInitializationSource, type MemoryInitializationSource, } from './testing-initialization-source.ts';
export { adoptedInitializationFixture, initializationFixtureFacts, initializationFixtureGuard, } from './testing-initialization.ts';
export type { MemorySessionTransactionOptions } from './testing-transactions.ts';
export { sessionIdentityBridgeConformance, sessionEvidenceBridgeConformance, sessionContextInputConformance, sessionClockConformance, sessionIdleInputConformance, sessionNotifierConformance, scopeReleaseConformance, agentDriveConformance, } from './testing-provider-conformance.ts';
export { createMemorySessionHistorySource, type MemorySessionHistorySource, } from './testing-history-source.ts';
export { createPolicySessionAccessCheck, createScriptedSessionAccessCheck, type ScriptedSessionAccessCheck, type SessionAccessScript, } from './testing-access.ts';
export { TESTING_DECLARATIONS, TESTING_SOURCES, TESTING_SYSTEM_COMPONENT, testingDerivedInputs, testingInputSources, testingIntakeGuards, } from './testing-sources.ts';
export { withMemberSubject } from './testing-access.ts';
```

## 声明文件 `title.d.ts`

```ts
import type { Message } from '@omne-harness/message';
export declare const DEFAULT_TITLE_CHARACTERS = 32;
export declare const TITLE_CHARACTERS = 80;
export declare function foldTitle(value: string): string | null;
export declare function defaultTitle(value: string): string | null;
export declare function isTitle(value: string): boolean;
export declare function spokenTitle(message: Pick<Message, 'blocks'>): string | null;
```

## 声明文件 `todos.d.ts`

```ts
import type { CommitReceipt, SessionWork } from './faces.ts';
import type { SessionId, SessionRevision, TodoItemId } from './identity.ts';
export type TodoItem = Readonly<{
    id: TodoItemId;
    text: string;
    status: 'pending' | 'completed' | 'removed';
    createdAt: SessionRevision;
    changedAt: SessionRevision;
}>;
export type VisibleTodoItem = TodoItem & Readonly<{
    status: 'pending' | 'completed';
}>;
export type TodoMutationReceipt = Readonly<{
    receipt: CommitReceipt;
    item: TodoItem;
}>;
export type TodoPageCursor = Readonly<{
    tenant: string;
    session: SessionId;
    revision: SessionRevision;
    after: TodoItemId;
}>;
export type TodoPage = Readonly<{
    revision: SessionRevision;
    items: readonly VisibleTodoItem[];
    next: TodoPageCursor | null;
}>;
export type SessionTodos<P> = Pick<SessionWork<P>, 'addTodo' | 'removeTodo' | 'markTodoComplete' | 'listTodos'>;
export declare const validTodoId: (id: unknown) => id is TodoItemId;
export declare function validTodoText(text: unknown): text is string;
```

## 声明文件 `told-files.d.ts`

```ts
import { type FileMark, type InInstance, type TouchedFile } from './touched-files.ts';
export type ToldMark = Readonly<{
    atMs: number;
    isGone: boolean;
    isCompared: boolean;
}> & FileMark;
export declare function lastKnownOf(file: TouchedFile): Omit<ToldMark, 'atMs'>;
export type FileMarked = InInstance & Readonly<{
    path: string;
    from?: string;
    askedMs: number;
}> & ToldMark;
export declare function isToldSince(files: readonly TouchedFile[], marks: readonly FileMarked[]): boolean;
export declare function toldFilesAfter(before: readonly TouchedFile[], marks: readonly FileMarked[]): readonly TouchedFile[];
```

## 声明文件 `touched-files.d.ts`

```ts
import type { ToldMark } from './told-files.ts';
export type FileMark = Readonly<{
    version: string | null;
    stamp: Readonly<{
        sizeBytes: number;
        modifiedMs: number;
    }> | null;
}>;
export type FileTouch = Readonly<{
    atMs: number;
    path: string;
}> & (Readonly<{
    kind: 'seen';
} & FileMark> | Readonly<{
    kind: 'moved';
    from: string;
    isDirectory: boolean;
} & FileMark> | Readonly<{
    kind: 'gone';
    isDirectory: boolean;
}>);
export type InInstance = Readonly<{
    workspace: string;
    instance: string;
}>;
export type SessionFileTouches = InInstance & Readonly<{
    files: readonly FileTouch[];
}>;
export type TouchedFile = InInstance & Readonly<{
    path: string;
    atMs: number;
    sinceMs?: number;
    told?: ToldMark;
}> & (Readonly<{
    kind: 'seen';
} & FileMark> | Readonly<{
    kind: 'gone';
    isDirectory: boolean;
}>);
export declare const TOUCHED_FILES = 1000;
export declare const isDirectoryGone: (file: TouchedFile) => boolean;
export declare const touchedSince: ({ sinceMs, atMs }: TouchedFile) => number;
export declare function shownFilesAfter(before: readonly TouchedFile[], shown: readonly (InInstance & Readonly<{
    path: string;
    atMs: number;
    version: string | null;
}>)[]): readonly TouchedFile[];
export declare function touchedFilesAfter(before: readonly TouchedFile[], { files, ...place }: SessionFileTouches): readonly TouchedFile[];
```

## 声明文件 `uninterpreted-calls.d.ts`

```ts
import type { SessionLogConsequence } from './projection.ts';
import type { SessionUninterpretedCall } from './history-values.ts';
export declare function uninterpretedCalls(execution: string, facts: Iterable<Readonly<{
    sequence: string;
    consequences: readonly SessionLogConsequence[];
}>>): SessionUninterpretedCall[];
```

## 声明文件 `utterance-resolver.d.ts`

```ts
import type { Message } from '@omne-harness/message';
import type { InputId, SessionAccess, SessionOperationId } from './identity.ts';
import type { InputSourceName } from './input-sources.ts';
import type { HeldMention, MentionRefusal, MentionSpan, SettledMentions } from './mentions.ts';
import type { TenantId } from '@omne-harness/legal-identity';
export type SenderView = Readonly<{
    command: string | null;
    references: readonly string[];
}>;
export type PointedAt = Readonly<{
    byPerson: boolean;
    spans: readonly MentionSpan[];
    settle(): Promise<SettledMentions>;
}>;
export type Utterance<P> = Readonly<{
    original: Message;
    seen: SenderView | null;
    pointed?: PointedAt;
    source: InputSourceName;
    request: Readonly<{
        input: InputId;
        operation: SessionOperationId;
    }>;
    access: SessionAccess<P>;
}>;
export type OperationAsked = Readonly<{
    protocol: Readonly<{
        name: string;
        major: number;
    }>;
    operation: string;
    fields: Readonly<Record<string, unknown>>;
}> | Readonly<{
    invalid: string;
}>;
export type OperationRequest = Readonly<{
    name: string;
    args: string;
    asked: OperationAsked;
}>;
export type Resolution = Readonly<{
    kind: 'input';
    effective: Message;
    mentions?: readonly HeldMention[];
}> | (Readonly<{
    kind: 'operation';
}> & OperationRequest) | Readonly<{
    kind: 'refused';
    reason: string;
    mention?: MentionRefusal;
}> | Readonly<{
    kind: 'unavailable';
    diagnostic: string;
}>;
export type UtteranceResolver<P> = Readonly<{
    name: string;
    resolve(utterance: Utterance<P>): Promise<Resolution>;
}>;
export type UtteranceResolverRegistry<P> = Readonly<{
    register(resolver: UtteranceResolver<P>): () => void;
    current(tenant: TenantId): UtteranceResolver<P> | null;
}>;
export declare function checkedResolver<P>(resolver: UtteranceResolver<P>): UtteranceResolver<P>;
export declare function createUtteranceResolverRegistry<P>(): UtteranceResolverRegistry<P>;
```

## 声明文件 `values.d.ts`

```ts
import type { HeardChange } from './others-changes.ts';
import type { GoingOn, SavedHandoff, SessionSegment } from './segment.ts';
import type { SessionLoopSelection } from './loop-selection.ts';
import type { SavedLoopSelection, SavedModelSelection } from './control-values.ts';
import type { SessionPermissions } from './permission-values.ts';
import type { AuthorizationContext, AuthorizationExpression, ReleasedCall } from './authorizations.ts';
import type { PermissionDefinitionRef, PermissionRule } from '@omne-harness/permissions';
import type { TodoItem } from './todos.ts';
import type { BackgroundCallRecord, StopInitiator } from './background-calls.ts';
import type { SessionWorkEntryIndex } from './work-entry-values.ts';
import type { JsonValue } from '@omne-harness/json-text';
import type { CompactionMessage, Message } from '@omne-harness/message';
import type { TenantId, WorkspaceId } from '@omne-harness/legal-identity';
import type { SeenSelection } from './workspace-selection.ts';
import type { SessionHistoryIndex } from './history-values.ts';
import type { SessionCallRecord, SessionCallWait } from './call-values.ts';
import type { SessionEntriesProgress } from './interpretation-values.ts';
import type { Adoption, AdvanceRef, AttemptId, ConsumerRef, ConsumptionId, DurableEvidence, InitialBatch, InputId, ResidentKey, BatchId, RunId, SessionId, SessionOperationId, SessionRevision } from './identity.ts';
import type { InputSourceName } from './input-sources.ts';
import type { HeldMention } from './mentions.ts';
import type { LiveFrameFact } from './live-fold.ts';
import type { HeardPlace } from './others-changes.ts';
import type { TouchedFile } from './touched-files.ts';
export type ResidentTool = Readonly<{
    capability: string;
    version: string;
    shape: JsonValue;
    admitted: DurableEvidence;
    definition?: JsonValue;
}>;
export type ResidentSegment = Readonly<{
    key: string;
    text: string;
    sources: readonly ResidentSegmentSource[];
}>;
export type ResidentSegmentSource = Readonly<{
    category: string;
    name: string;
    digest: string;
}>;
export type AdoptionNote = Readonly<{
    kind: 'kept' | 'waiting';
    reason: string;
}>;
export type HandoffBaton = Readonly<{
    text: string;
    archive: string | null;
    diagnostic: string;
}>;
export type CompactionEnded = Readonly<{
    calledFor: 'budget' | 'requested' | 'before-rewrite';
    reason: string;
}> & (Readonly<{
    ending: 'nothing-to-compact' | 'handoffs-spent' | 'failed' | 'cancelled' | 'adoption-refused' | 'cannot-fit';
}> | Readonly<{
    ending: 'handoff-advised';
    baton: HandoffBaton;
}>);
export type SessionFrozen = Readonly<{
    cause: 'tool-shape-lost';
    capability: string;
    evidence: DurableEvidence;
    commit: DurableEvidence;
}>;
export type ExecutionRef = Readonly<{
    execution: string;
    revision: string | null;
    evidence: DurableEvidence | null;
    readThrough: string;
}>;
export type Participation = Readonly<{
    execution: string;
    operation: string;
    joint: 'message' | 'context-transition' | 'custody' | 'processed' | 'delivered';
    written: string;
    handover: DurableEvidence;
}>;
export type ProducerRef = Readonly<{
    kind: 'model';
    call: string;
}> | Readonly<{
    kind: 'tool';
    call: string;
}>;
export type CallBinding = Readonly<{
    producer: ProducerRef;
    action: string;
    consumer: ConsumerRef;
    request: DurableEvidence;
    initiatingAttempt: AttemptId | null;
}>;
export type ProducedResult = Readonly<{
    producer: ProducerRef;
    version: string;
    delivery: string | null;
    source: DurableEvidence;
}>;
export type ResultConsumption = Readonly<{
    result: ProducedResult;
    custody: DurableEvidence | null;
    completion: DurableEvidence | null;
    release: 'pending' | 'confirmed';
}>;
export type WorkspaceDirectoryVisit = Readonly<{
    batch?: string;
    workspace: string;
    instance: string;
    generation: string;
    directories: readonly string[];
}>;
export type Consumption = Readonly<{
    id: ConsumptionId;
    binding: CallBinding;
    results: readonly ResultConsumption[];
    delivered?: DurableEvidence;
}>;
export type InputBatch = Readonly<{
    id: BatchId;
    watermark: DurableEvidence;
    ordered: readonly InputId[];
}>;
export type RunFailure = Readonly<{
    kind: 'node-failed';
    node: string;
    category: string;
    failureKind: string;
    diagnostic?: string;
}> | Readonly<{
    kind: 'request-rejected';
    field: string;
    reason: string;
    diagnostic: string;
}> | Readonly<{
    kind: 'model-refused';
    failure: string;
}> | Readonly<{
    kind: 'no-reply';
    cause: string | null;
    upstreamStatus: string | null;
    diagnostic: string | null;
    throttled?: true;
}> | Readonly<{
    kind: 'cannot-fit';
    reason: string;
}> | Readonly<{
    kind: 'unit-paused';
    interruptions: number;
    traced: string | null;
}> | Readonly<{
    kind: 'compaction-invalid' | 'compaction-failed' | 'message-rejected' | 'extension-stop' | 'guard';
}>;
export type RunStanding = Readonly<Record<string, unknown>>;
export type RunCallRecord = Readonly<{
    call: number;
    node: string;
    request: string;
    outcome: Readonly<{
        kind: string;
        answer: string;
    }>;
}>;
export type RunEnd = Readonly<{
    conclusion: 'complete' | 'fail' | 'cancelled';
    failure: RunFailure | null;
    standing?: RunStanding;
    abandoned?: true;
}>;
export type RunTerminal = Readonly<{
    run: RunId;
    outcome: 'completed' | 'failed' | 'cancelled' | 'handed-off';
    evidence: DurableEvidence;
}>;
export type RunState = Readonly<{
    kind: 'none';
}> | Readonly<{
    kind: 'active';
    run: RunId;
    adoption: Adoption;
    initial: InitialBatch;
    advance: AdvanceRef | null;
    ordinal: string;
    execution: ExecutionRef;
    revision: SessionRevision;
    loop?: SessionLoopSelection;
}> | Readonly<{
    kind: 'terminal';
    terminal: RunTerminal;
}>;
export type Waiting = Readonly<{
    kind: 'producer';
    binding: CallBinding;
    position: string;
}> | Readonly<{
    kind: 'extension-batch';
    passage: string;
    position: string;
    members: readonly Readonly<{
        action: string;
        card: DurableEvidence;
        decision: DurableEvidence | null;
    }>[];
}> | Readonly<{
    kind: 'extension-passage';
    passage: string;
    position: string;
    members: readonly Readonly<{
        card: DurableEvidence;
        decision: DurableEvidence | null;
    }>[];
}> | Readonly<{
    kind: 'dependency';
    owner: string;
    position: string;
}>;
export type BackgroundDisposition = Readonly<{
    kind: 'input';
    input: InputId;
}> | Readonly<{
    kind: 'kept';
    reason: 'archived' | 'frozen' | 'awaited' | 'once';
}>;
export type ControlTarget = Readonly<{
    kind: 'run';
    run: RunId;
}> | Readonly<{
    kind: 'producer';
    producer: ProducerRef;
}> | Readonly<{
    kind: 'session';
}>;
export type RoutedInput = Readonly<{
    kind: 'ordinary';
    input: InputId;
    message: Message;
    origin: DurableEvidence;
    source: InputSourceName;
    wake?: boolean;
    afterRun?: true;
    said?: unknown;
    frame?: LiveFrameFact;
    othersChanged?: readonly HeardChange[];
    sender?: SessionId;
    mentions?: readonly HeldMention[];
}> | Readonly<{
    kind: 'card-decision';
    card: DurableEvidence;
    decision: DurableEvidence;
    destination: DurableEvidence;
}> | Readonly<{
    kind: 'business';
    owner: string;
    input: DurableEvidence;
    destination: DurableEvidence;
}>;
export type ArchiveCascade = Readonly<{
    parent: SessionId;
    control: SessionOperationId;
}>;
export type Control = Readonly<{
    kind: 'cancel-run';
    run: RunId;
    urgency: 'graceful' | 'force';
}> | Readonly<{
    kind: 'stop-call';
    producer: ProducerRef;
    initiator?: StopInitiator;
    reason?: string | null;
}> | Readonly<{
    kind: 'background-tool';
    producer: Extract<ProducerRef, {
        kind: 'tool';
    }>;
}> | Readonly<{
    kind: 'archive';
    cascade?: ArchiveCascade;
}> | Readonly<{
    kind: 'unarchive';
}> | Readonly<{
    kind: 'retry-run';
    run: RunId;
}>;
export type ControlIntent = Readonly<{
    kind: 'control';
    value: Control;
}> | Readonly<{
    kind: 'interrupt';
    run: RunId;
    urgent: Extract<RoutedInput, {
        kind: 'ordinary';
    }>;
    decision: DurableEvidence;
}> | Readonly<{
    kind: 'auto-archive';
    idleEvidence: DurableEvidence;
}>;
export type ControlProgress = Readonly<{
    operation: SessionOperationId;
    target: ControlTarget;
    intent: ControlIntent;
    state: 'committed' | 'propagating' | 'reconciled';
    pending: readonly ProducerRef[];
    pendingUnassociatedWaiting?: readonly SessionCallWait[];
}>;
export type ScopeReleaseDisposition = 'released' | 'pending' | 'unsupported' | 'unavailable' | 'not-authorized';
export type RecoveryTask = Readonly<{
    kind: 'initialization';
    item: string;
    owner: string;
    protocol: Adoption;
    input: JsonValue;
    originalOperation: SessionOperationId;
    state: 'pending' | 'unknown' | 'failed';
    diagnostic: string | null;
}> | Readonly<{
    kind: 'cascade';
    child: SessionId;
    parentControl: SessionOperationId;
    childOperation: SessionOperationId;
    intent: Extract<Control, {
        kind: 'archive';
    }>;
    basis: DurableEvidence;
    state: 'pending' | 'unknown' | 'denied';
}> | Readonly<{
    kind: 'routed-input';
    originalOperation: SessionOperationId;
    value: Exclude<RoutedInput, {
        kind: 'ordinary';
    }>;
    state: 'pending' | 'unknown';
}> | Readonly<{
    kind: 'scope-release';
    archive: SessionOperationId;
    scope: string;
    state: 'pending' | 'unknown';
    last: readonly ScopeReleaseDisposition[];
}>;
export type BoundedClose = Readonly<{
    kind: 'uninterpretable';
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'admission-rejected';
    input: InputId;
    rejection: DurableEvidence;
}> | Readonly<{
    kind: 'drive-refused';
    failure: 'invalid' | 'unsupported';
    field: string | null;
    reason: string | null;
    inputs: readonly InputId[];
}> | Readonly<{
    kind: 'unit-paused';
    interruptions: number;
    traced: string | null;
}>;
export type ModelProvenance = Readonly<{
    owner: string;
    key: string;
    blocks: readonly string[];
}>;
export declare const RUNTIME_CONTEXT_EVIDENCE_OWNER = "runtime-context";
export type DerivedMessage = Readonly<{
    kind: 'model-projection';
    epoch: string;
    restoreOriginals?: true;
    blocks: readonly string[];
    source: DurableEvidence;
}> | Readonly<{
    kind: 'compaction';
    message: CompactionMessage;
    epoch: string;
}> | Readonly<{
    kind: 'context-reminder';
    message: Message;
    source: DurableEvidence;
    provenance?: readonly ModelProvenance[];
}>;
export type Modes = Readonly<{
    permission: 'never' | 'auto_permission' | 'bypass-permissions';
    environment: Adoption;
    collaboration: 'co-work' | 'auto-drive';
}>;
export type WorkspaceAttachment = Readonly<{
    instance: string;
    basis: string;
}>;
export type SelectedDrb = Readonly<{
    drb: string;
    basis: string;
}>;
export type AttachedWorkspace = Readonly<{
    workspace: string;
    instance: string;
    subdirectory?: string;
    name: string;
    writable: boolean;
    unread?: true;
}>;
export type FreedMark = Readonly<{
    mark: string;
    allows: string | null;
}>;
export type WorkspaceChanger = Readonly<{
    who: 'person' | 'agent';
    session: 'this' | 'another';
}>;
export type SessionCreation = Readonly<{
    definition: Readonly<{
        name: string;
        candidate: Adoption;
    }>;
    execution: Adoption;
    purpose: string;
    workspace: WorkspaceId | null;
    workspaceAttachment: WorkspaceAttachment | null;
    drb?: SelectedDrb;
    emptied?: true;
    attached?: readonly AttachedWorkspace[];
    carried?: readonly JsonValue[];
    sealed?: true;
    modes: Readonly<{
        kind: 'explicit';
        value: Modes;
    }> | Readonly<{
        kind: 'tenant-default';
        source: Adoption;
    }>;
    initial: Extract<RoutedInput, {
        kind: 'ordinary';
    }> | null;
    entryContract: Adoption;
    initialModelSelection?: SavedModelSelection;
    initialLoop?: SavedLoopSelection;
    residentAdoption?: ResidentAdoption;
    initialization?: InitializationSources;
    relation?: Relation;
    attendance?: Attendance;
    closing?: ClosingDisposition;
    once?: true;
    title?: string;
    noHandoff?: true;
    fork?: import('./fork.ts').SessionFork;
}>;
export type InitializationSource = Readonly<{
    item: string;
    owner: string;
    protocol: Adoption;
}> & (Readonly<{
    kind: 'context-registration';
    input: Omit<Extract<DeclarationChange, {
        kind: 'context-registration';
    }>, 'kind' | 'registration'>;
}> | Readonly<{
    kind: 'workspace-load';
}> | Readonly<{
    kind: 'execution-adoption';
}>);
export type InitializationSources = Readonly<{
    sources: readonly InitializationSource[];
    results: readonly InitializationResult[];
}>;
export type InitializationResult = Readonly<{
    item: string;
    owner: string;
    result: Readonly<{
        kind: 'ready';
        evidence: DurableEvidence;
    }> | Readonly<{
        kind: 'failed';
        diagnostic: string;
        recovery: DurableEvidence;
    }>;
}>;
export type ContextMaterial = Readonly<{
    schema: Adoption;
    value: JsonValue;
}>;
export type DeclarationChange = Readonly<{
    kind: 'permission-assignment';
    capabilityId: string;
    enforcementKey: string;
    definition: PermissionDefinitionRef;
    rule: PermissionRule | null;
    expectedRevision: string;
    authorization: DurableEvidence;
    answer?: DurableEvidence;
}> | Readonly<{
    kind: 'authorization-expression';
    expression: AuthorizationExpression;
    authorization: DurableEvidence;
}> | Readonly<{
    kind: 'permission-mode';
    value: Modes['permission'];
    expectedRevision: string;
    authorization: DurableEvidence;
}> | Readonly<{
    kind: 'collaboration-mode';
    value: Modes['collaboration'];
    authorization: DurableEvidence;
}> | Readonly<{
    kind: 'environment-mode';
    value: Adoption;
    authorization: DurableEvidence;
    setting: DurableEvidence;
}> | Readonly<{
    kind: 'workspace';
    value: WorkspaceId | null;
    workspaceAttachment: WorkspaceAttachment | null;
    drb?: SelectedDrb;
    emptied?: true;
    attached: readonly AttachedWorkspace[];
    frees?: readonly FreedMark[];
    by: WorkspaceChanger;
    basis: DurableEvidence;
    seen?: SeenSelection;
}> | (Readonly<{
    kind: 'model';
}> & SavedModelSelection) | Readonly<{
    kind: 'loop';
    name: string | null;
    authorization: DurableEvidence;
}> | Readonly<{
    kind: 'title';
    value: string | null;
    authorization: DurableEvidence;
}> | Readonly<{
    kind: 'pinned';
    value: boolean;
    authorization: DurableEvidence;
}> | Readonly<{
    kind: 'declaration';
    item: string;
    value: JsonValue | null;
    basis: DurableEvidence;
    allowedBy?: ReleasedCall;
}> | Readonly<{
    kind: 'context-registration';
    registration: DurableEvidence;
    need: ContextMaterial;
    binding: ContextMaterial;
    parameters: ContextMaterial;
}> | Readonly<{
    kind: 'context-step-commit';
    basis: DurableEvidence;
    updates: readonly Readonly<{
        block: string;
        value: ContextMaterial;
    }>[];
}> | Readonly<{
    kind: 'recovery-input';
    item: string;
    value: DurableEvidence;
    basis: DurableEvidence;
}>;
export type CarriedPermission = Readonly<{
    capabilityId: string;
    enforcementKey: string;
    target?: string;
}>;
export type Relation = Readonly<{
    kind: 'main';
}> | Readonly<{
    kind: 'child';
    parent: SessionId;
    basis: DurableEvidence;
    carried?: readonly CarriedPermission[];
}> | Readonly<{
    kind: 'handoff';
    origin: SessionId;
    basis: DurableEvidence;
}>;
export type Attendance = 'attended' | 'unattended';
export type ClosingDisposition = 'custody' | 'withdraw';
export type SessionTree = Readonly<{
    root: SessionId;
    depth: number;
}>;
export type ClockSample = Readonly<{
    at: string;
    protocol: Adoption;
    source: DurableEvidence;
}>;
export type IdleCoverage = Readonly<{
    own: DurableEvidence;
    relations: DurableEvidence;
    children: readonly Readonly<{
        session: SessionId;
        work: DurableEvidence;
    }>[];
    calls: readonly Readonly<{
        producer: ProducerRef;
        state: DurableEvidence;
    }>[];
    completeScope: DurableEvidence;
}>;
export type IdleObservation = Readonly<{
    kind: 'interval';
    started: string;
    through: ClockSample;
    elapsedMs: string;
    coverage: IdleCoverage;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'interrupted';
    at: ClockSample;
    cause: DurableEvidence;
    source: DurableEvidence;
}> | Readonly<{
    kind: 'unknown';
    at: ClockSample;
    scope: DurableEvidence;
    source: DurableEvidence;
}>;
export type AutoArchivePolicy = Readonly<{
    kind: 'disabled';
}> | Readonly<{
    kind: 'enabled';
    idleMs: string;
}>;
export type FreezeVerdict = Readonly<{
    cause: 'tool-shape-lost';
    capability: string;
    evidence: DurableEvidence;
}>;
export type WorkSnapshot = Readonly<{
    workEntryIndex?: SessionWorkEntryIndex;
    session: SessionId;
    tenant: TenantId;
    revision: SessionRevision;
    interpreter: Adoption;
    source: DurableEvidence;
    lifecycle: 'initializing' | 'dormant' | 'active' | 'frozen' | 'archived';
    frozen: SessionFrozen | null;
    residents: readonly ResidentTool[];
    definition: Readonly<{
        name: string;
        adopted: Adoption;
    }>;
    execution: Adoption;
    declarations: DurableEvidence;
    permissions: SessionPermissions;
    authorizations: AuthorizationContext;
    revisions: Readonly<{
        workspace: string;
        declarations: string;
    }>;
    run: RunState;
    pending: readonly InputId[];
    handed: readonly InputId[];
    waiting: readonly Waiting[];
    consumptions: readonly Consumption[];
    controls: readonly ControlProgress[];
    unresolved: readonly SessionOperationId[];
    creation: SessionCreation;
    tasks: readonly RecoveryTask[];
    idle: Readonly<{
        observation: IdleObservation;
        commit: DurableEvidence;
    }> | null;
    todos?: readonly TodoItem[];
    executions?: readonly RunExecution[];
    residentKeys?: ResidentAdoption['keys'];
    segments?: readonly ResidentSegment[];
    relation?: Relation;
    tree?: SessionTree;
    attendance?: Attendance;
    resident?: boolean;
    children?: readonly SessionId[];
    autoArchive?: AutoArchivePolicy;
    taken?: readonly InputId[];
    unanswered?: readonly InputId[];
    awaitingPerson?: true;
    compactionRequest?: SessionOperationId;
    segment?: SessionSegment;
    adoptsAnew?: true;
    handedOff?: SavedHandoff;
    limitTold?: true;
    outOfHandoffs?: true;
    goingOn?: GoingOn;
    spokenTitle?: string;
    backgroundPlaceholders?: readonly ConsumptionId[];
    takenInCalls?: readonly ConsumptionId[];
    backgroundCalls?: readonly BackgroundCallRecord[];
    backgroundOrdinal?: number;
    uncountedInputs?: readonly InputId[];
    quietInputs?: readonly InputId[];
    ridingInputs?: readonly InputId[];
    deferredInputs?: readonly Readonly<{
        input: InputId;
        run: RunId | null;
    }>[];
    deliveredTail?: readonly InputId[];
    takenBack?: readonly InputId[];
    liveFrames?: readonly Readonly<{
        input: InputId;
        frame: LiveFrameFact;
    }>[];
    releasedScopes?: readonly Readonly<{
        task: SessionOperationId;
        scope: string;
    }>[];
    contextScopes?: readonly ContextScopeBinding[];
    contextRecords?: readonly Readonly<{
        scope: string;
        declaration: DeclarationChange;
    }>[];
    touchedFiles?: readonly TouchedFile[];
    heardPlaces?: readonly HeardPlace[];
    workspaceVisits?: readonly WorkspaceDirectoryVisit[];
    workspaceVisit?: WorkspaceDirectoryVisit;
    workspaceBackgroundVisits?: readonly Readonly<{
        consumption: ConsumptionId;
        visit: WorkspaceDirectoryVisit;
        input?: InputId;
    }>[];
    changes?: readonly DeclarationChange[];
    initialization?: InitializationState;
    historyIndex?: SessionHistoryIndex;
    callRegistrations?: readonly SessionCallRecord[];
    callWaits?: readonly SessionCallWait[];
    unansweredCalls?: readonly string[];
    entriesProgress?: readonly SessionEntriesProgress[];
}>;
export type SessionWaiting = Readonly<{
    run: RunId;
    pending: number;
    execution: string | null;
}>;
export type ResidentAdoption = Readonly<{
    residents: readonly ResidentTool[];
    keys: readonly Readonly<{
        capability: string;
        key: ResidentKey;
    }>[];
    segments?: readonly ResidentSegment[];
    notice?: Message;
}>;
export type RunExecution = Readonly<{
    run: RunId;
    execution: ExecutionRef;
    terminal: RunTerminal | null;
    uninterpretable?: true;
}>;
export type ContextScopeBinding = Readonly<{
    generation: string;
    scope: string;
    operation: SessionOperationId;
    ended: DurableEvidence | null;
}>;
export type InitializationPlanItem = Readonly<{
    kind: InitializationSource['kind'];
    owner: string;
    item: string;
    protocol: Adoption;
    originalInput: JsonValue;
}>;
export type InitializationRegistration = Readonly<{
    scope: string;
    tenant: string;
    key: string;
    commit: string;
    basedOn: number;
    revision: number;
    creating: true;
    required: true;
    need: ContextMaterial;
    binding: ContextMaterial;
    parameters: ContextMaterial;
}>;
export type InitializationRequirement = Readonly<{
    kind: 'entry-contract' | 'context-registration' | 'workspace-load' | 'execution-preparation';
    key: string;
    requirement: DurableEvidence;
    resolution: Readonly<{
        kind: 'satisfied';
        evidence: DurableEvidence;
    }> | Readonly<{
        kind: 'planned';
        owner: string;
        item: string;
    }>;
}>;
export type InitializationAdoption = Readonly<{
    definitionName: string;
    adopted: Adoption;
    source: DurableEvidence;
    boundary: DurableEvidence;
    inputSnapshot: ContextMaterial;
    capabilities: ContextMaterial;
    residentBindings: ResidentAdoption['keys'];
    newResidents: ResidentAdoption['residents'];
    newSegments?: readonly ResidentSegment[];
}>;
export type InitialAdoption = InitializationAdoption & Readonly<{
    candidate: Adoption;
}>;
export type InitializationConsequence = Readonly<{
    kind: 'workspace-load';
    evidence: DurableEvidence;
}> | Readonly<{
    kind: 'context-registration';
    prepared: DurableEvidence;
    decision: InitializationRegistration;
}> | Readonly<{
    kind: 'execution-ready';
    evidence: DurableEvidence;
    adoption: InitializationAdoption | null;
}>;
export type InitializationGuardResult = Readonly<{
    owner: string;
    item: string;
    result: InitializationResult;
    consequence: InitializationConsequence | null;
}>;
export type InitializationGuardFacts = Readonly<{
    version: 1;
    command: 'create' | 'completeInitialization';
    binding: Readonly<{
        tenant: string;
        session: string;
        operation: string;
        createOperation: string;
    }>;
    input: JsonValue;
    initialAdoption: InitialAdoption | null;
    requirements: readonly InitializationRequirement[] | null;
    plan: readonly InitializationPlanItem[];
    results: readonly InitializationGuardResult[];
}>;
export type InitializationFactReference = Readonly<{
    kind: 'batch';
    ordinal: number;
}> | Readonly<{
    kind: 'committed';
    entry: DurableEvidence;
}>;
export type InitializationResultRecord = Readonly<{
    operation: SessionOperationId;
    outcome: InitializationGuardResult;
    facts: readonly InitializationFactReference[];
    entry: DurableEvidence;
    revision: string;
    range: Readonly<{
        first: import('./identity.ts').EntryId;
        last: import('./identity.ts').EntryId;
    }>;
}>;
export type InitializationState = Readonly<{
    protocol: 1;
    createOperation: SessionOperationId;
    initialAdoption: InitialAdoption;
    input: JsonValue;
    requirements: readonly InitializationRequirement[];
    plan: readonly InitializationPlanItem[];
    results: readonly InitializationResultRecord[];
    registrations: readonly Readonly<{
        plan: InitializationPlanItem;
        prepared: DurableEvidence;
        decision: InitializationRegistration;
        entry: DurableEvidence;
    }>[];
}>;
```

## 声明文件 `work-entry-state.d.ts`

```ts
import { type Outcome } from '@omne-harness/operation-result';
import type { SessionEntry } from './entries.ts';
import type { HistoryEntry } from './faces.ts';
import type { EntryId } from './identity.ts';
import type { ControlProgress, WorkSnapshot } from './values.ts';
import type { SessionWorkEntryIndex } from './work-entry-values.ts';
export declare function unsettled(control: ControlProgress): boolean;
export declare function requiredWorkEntries(snapshot: WorkSnapshot): readonly EntryId[];
export declare function projectWorkEntries(before: WorkSnapshot, after: WorkSnapshot, entry: SessionEntry, row: HistoryEntry): SessionWorkEntryIndex | undefined;
export type CompactionCallChange = Readonly<{
    kind: 'bound';
    consumption: string;
    associated: boolean;
}> | Readonly<{
    kind: 'result';
    consumption: string;
    version: string;
    processed: boolean;
}> | Readonly<{
    kind: 'voided';
    consumption: string;
}> | Readonly<{
    kind: 'unassociated';
    consumption: string;
}>;
export declare function compactionCallChangeOf(row: HistoryEntry): Outcome<CompactionCallChange | null, string>;
```

## 声明文件 `work-entry-values.d.ts`

```ts
import type { ConsumptionId, EntryId, SessionOperationId } from './identity.ts';
export type SessionCallEntryReferences = Readonly<{
    consumption: ConsumptionId;
    registered: EntryId;
    association: EntryId | null;
    waits: readonly Readonly<{
        position: string;
        entry: EntryId;
    }>[];
}>;
export type SessionControlEntryReferences = Readonly<{
    operation: SessionOperationId;
    intent: EntryId;
    progress: EntryId | null;
    selected: readonly Readonly<{
        consumption: ConsumptionId;
        position: string;
        registered: EntryId;
        waiting: EntryId;
        association: EntryId | null;
    }>[];
}>;
export type SessionWorkEntryIndex = Readonly<{
    calls: readonly SessionCallEntryReferences[];
    controls: readonly SessionControlEntryReferences[];
}>;
```

## 声明文件 `work-port.d.ts`

```ts
import type { TenantId } from '@omne-harness/legal-identity';
import type { Outcome } from '@omne-harness/operation-result';
import { type Delivery } from './delivery.ts';
import type { SessionFailure } from './faces.ts';
import type { InputId, RunId, SessionId, SessionOperationId } from './identity.ts';
import type { InputFate } from './input-fate.ts';
import type { InputSourceName } from './input-sources.ts';
import type { RoutedInput, WorkSnapshot } from './values.ts';
type Ordinary = Extract<RoutedInput, {
    kind: 'ordinary';
}>;
export type WorkAt = Readonly<{
    tenant: TenantId;
    session: SessionId;
}>;
type Unread = Readonly<{
    kind: 'none';
}> | Readonly<{
    kind: 'unavailable';
}>;
export type WorkStands = 'running' | 'waiting' | 'quiet' | 'archived' | 'frozen';
export type WorkStanding = Readonly<{
    kind: 'work';
    stands: WorkStands;
    work: WorkSnapshot;
}> | Unread;
export type WorkRequest = WorkAt & Readonly<{
    source: InputSourceName;
    request: string;
}>;
export type WorkSent = Readonly<{
    kind: 'arrived';
    input: InputId;
}> | Exclude<Delivery, {
    kind: 'arrived';
}>;
export type WorkFate = Readonly<{
    kind: 'known';
    fate: InputFate;
}> | Readonly<{
    kind: 'absent';
}> | Readonly<{
    kind: 'unavailable';
    diagnostic: string;
}>;
export type WorkStop = 'stopped' | 'asked' | 'later';
export interface WorkPort {
    standing(at: WorkAt): Promise<WorkStanding>;
    send(request: WorkRequest & Readonly<{
        about?: string;
        input(id: InputId, opening: string | null): Ordinary;
    }>): Promise<WorkSent>;
    fate(request: WorkRequest): Promise<WorkFate>;
    stop(at: WorkAt & Readonly<{
        request: string;
        urgency: 'graceful' | 'force';
        run?: RunId;
    }>): Promise<WorkStop>;
}
export type WorkRead = WorkSnapshot | 'none' | 'unavailable';
type Answered = Promise<Outcome<unknown, SessionFailure>>;
export type WorkPorts = Readonly<{
    callOf(reference: string): string | null;
    read(at: WorkAt): Promise<WorkRead>;
    accept(input: WorkAt & Readonly<{
        operation: SessionOperationId;
        value: Ordinary;
    }>): Answered;
    fate(input: WorkAt & Readonly<{
        input: InputId;
    }>): Promise<Outcome<InputFate, SessionFailure>>;
    cancelRun(input: WorkAt & Readonly<{
        operation: SessionOperationId;
        run: RunId;
        urgency: 'graceful' | 'force';
    }>): Answered;
}>;
export declare function standsOf(work: WorkSnapshot): WorkStands;
export declare function createWorkPort(ports: WorkPorts): WorkPort;
export {};
```

## 声明文件 `workspace-selection.d.ts`

```ts
import type { WorkspaceId } from '@omne-harness/legal-identity';
import type { AttachedWorkspace, SelectedDrb, WorkSnapshot, WorkspaceAttachment } from './values.ts';
export type WorkspaceSelection = Readonly<{
    workspace: WorkspaceId;
    attachment: WorkspaceAttachment;
}>;
export type SelectedResource = (WorkspaceSelection & Readonly<{
    kind: 'workspace';
}>) | (SelectedDrb & Readonly<{
    kind: 'drb';
}>);
export type NothingSelected = Readonly<{
    kind: 'none';
    why: 'never' | 'opted-out' | 'emptied';
}>;
export type SeenSelection = Readonly<{
    kind: 'none';
    emptied: boolean;
}> | Readonly<{
    kind: 'workspace';
    workspace: string;
    instance: string;
}> | Readonly<{
    kind: 'drb';
    drb: string;
}>;
type Standing = Pick<WorkSnapshot, 'creation' | 'changes'>;
export declare function selectedResource(snapshot: Standing): SelectedResource | NothingSelected;
export declare function selectionIs(snapshot: Standing, seen: SeenSelection): boolean;
export declare function writtenAttached(snapshot: Standing): readonly AttachedWorkspace[] | null;
export declare function attachedWorkspaces(snapshot: Standing): readonly AttachedWorkspace[] | null;
export type ListedWorkspace = Readonly<{
    workspace: string;
    name: string | null;
}>;
export declare function listedWorkspaces(snapshot: Standing): readonly ListedWorkspace[] | null;
export declare function workspaceSelection(snapshot: Standing): WorkspaceSelection | null;
type Instance = Readonly<{
    workspace: string;
    instance: string;
}>;
export declare function hasBeenAttached({ creation, changes }: Standing, { generation, ...at }: Instance & Readonly<{
    generation: string;
}>): boolean;
export {};
```

## 声明文件 `workspace-visit.d.ts`

```ts
import type { ConsumptionId } from './identity.ts';
import type { WorkSnapshot, WorkspaceDirectoryVisit } from './values.ts';
export declare function activeWorkspaceVisit(previous: WorkspaceDirectoryVisit | undefined, visit: WorkspaceDirectoryVisit): WorkspaceDirectoryVisit;
type VisitFields = 'workspaceVisits' | 'workspaceVisit' | 'workspaceBackgroundVisits';
type VisitState = Pick<WorkSnapshot, 'creation' | 'changes' | 'segment' | 'workEntryIndex'> & {
    -readonly [K in VisitFields]?: NonNullable<WorkSnapshot[K]>;
};
type Visited = Pick<WorkSnapshot, 'creation' | 'changes' | VisitFields>;
export declare const directoryVisitsIn: ({ directoryVisits, directoryVisit, }: Readonly<{
    directoryVisits?: readonly WorkspaceDirectoryVisit[];
    directoryVisit?: WorkspaceDirectoryVisit;
}>) => readonly WorkspaceDirectoryVisit[];
export declare function workspaceVisitsNow(state: Visited): readonly WorkspaceDirectoryVisit[];
export declare function applyWorkspaceVisit(state: VisitState, consumption: ConsumptionId, visit: WorkspaceDirectoryVisit): void;
export {};
```

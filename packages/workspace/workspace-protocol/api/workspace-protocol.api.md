# @omne-harness/workspace-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `WorkspaceConventionHereBody` · `workspace-protocol.d.ts`
- `WorkspaceConventionProposalBody` · `workspace-protocol.d.ts`
- `WorkspaceConventionsBody` · `workspace-protocol.d.ts`
- `WorkspaceCopyBody` · `copy-shapes.d.ts`
- `WorkspaceCopyClashBody` · `copy-shapes.d.ts`
- `WorkspaceCopyLookedBody` · `copy-shapes.d.ts`
- `WorkspaceCopyMarkBody` · `copy-shapes.d.ts`
- `WorkspaceCopyPlaceBody` · `copy-shapes.d.ts`
- `WorkspaceCopyReworkBody` · `copy-shapes.d.ts`
- `WorkspaceCopyStageBody` · `copy-shapes.d.ts`
- `WorkspaceCopyStopBody` · `copy-shapes.d.ts`
- `WorkspaceFileChangeBody` · `workspace-protocol.d.ts`
- `WorkspaceFileEntryBody` · `workspace-protocol.d.ts`
- `WorkspaceFileHitBody` · `workspace-protocol.d.ts`
- `WorkspaceFileLookBody` · `workspace-protocol.d.ts`
- `WorkspaceFilesNamedBody` · `copy-shapes.d.ts`
- `WorkspaceInstanceBody` · `workspace-protocol.d.ts`
- `WorkspaceLandingBody` · `copy-shapes.d.ts`
- `WorkspaceLandingReadBody` · `copy-shapes.d.ts`
- `WorkspaceLandingStandingBody` · `copy-shapes.d.ts`
- `WorkspaceOwnCopyBody` · `copy-shapes.d.ts`
- `WorkspaceOwnLandingBody` · `copy-shapes.d.ts`
- `WorkspaceProtocol` · `workspace-protocol.d.ts`
- `WorkspaceRecordedChangeBody` · `workspace-protocol.d.ts`
- `WorkspaceSummaryBody` · `workspace-protocol.d.ts`
- `WorkspaceViewBody` · `workspace-protocol.d.ts`
- `WorkspaceWhoseBody` · `copy-shapes.d.ts`
- `workspaceProtocol` · `workspace-protocol.d.ts`

## 入口 `./testing` · `testing/index.d.ts`

- `CREW_STEPS` · `testing/crew.d.ts`
- `CrewStep` · `testing/crew.d.ts`
- `FakeCopies` · `testing/fake-copies.d.ts`
- `FakeCopiesOptions` · `testing/fake-copies.d.ts`
- `KEPT_COPY_MS` · `testing/fake-copies.d.ts`
- `KEPT_LANDING_MS` · `testing/fake-copies.d.ts`
- `SideOfFile` · `testing/fake-copies.d.ts`
- `crewOf` · `testing/crew.d.ts`
- `fakeCopies` · `testing/fake-copies.d.ts`

## 声明文件 `copy-operations.d.ts`

```ts
export declare const copyOperations: {
  readonly 'list-copies': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly after?: string
      readonly limit?: number
      readonly source?: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{
        readonly copies: readonly (
          | {
              readonly changedAtMs: number
              readonly copy: string
              readonly directory: string
              readonly kind: 'own'
              readonly marks: readonly (
                | {
                    readonly atMs: number
                    readonly by: readonly (
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                    )[]
                    readonly files: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly kind: 'took'
                    readonly notTaken: readonly {
                      readonly how:
                        | 'file-and-directory'
                        | 'gone-and-changed'
                        | 'same-lines'
                        | 'whole-file'
                      readonly inCopy: 'both' | 'own' | 'theirs'
                      readonly lines: readonly number[]
                      readonly path: string
                      readonly with: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                    }[]
                  }
                | {
                    readonly atMs: number
                    readonly kind: 'sent-back'
                    readonly why:
                      | 'brought-in'
                      | 'check-failed'
                      | 'clashing'
                      | 'markers-left'
                      | 'settings-unreadable'
                      | 'still-changing'
                      | 'unchecked'
                  }
                | {
                    readonly atMs: number
                    readonly kind: 'landed'
                    readonly landing: string
                  }
              )[]
              readonly name: string
              readonly session: {
                readonly callId: string | null
                readonly dispatchedBy: string | null
                readonly isArchived: boolean
                readonly session: string
              } | null
              readonly source: string
              readonly stage:
                | {
                    readonly kind: 'building' | 'taking-in' | 'writing'
                  }
                | {
                    readonly kind: 'working'
                    readonly notYet: string | null
                  }
                | {
                    readonly ahead: number
                    readonly kind: 'waiting'
                  }
                | {
                    readonly command: string
                    readonly kind: 'checking'
                    readonly sinceMs: number
                  }
                | {
                    readonly isPartly: boolean
                    readonly kind: 'rework'
                    readonly timesSentBack: number
                    readonly why:
                      | {
                          readonly clashes: readonly {
                            readonly how:
                              | 'file-and-directory'
                              | 'gone-and-changed'
                              | 'same-lines'
                              | 'whole-file'
                            readonly inCopy: 'both' | 'own' | 'theirs'
                            readonly lines: readonly number[]
                            readonly path: string
                            readonly with: readonly (
                              | {
                                  readonly kind: 'named'
                                  readonly landing: string
                                  readonly name: string
                                }
                              | {
                                  readonly kind: 'another-participant'
                                }
                            )[]
                          }[]
                          readonly count: number
                          readonly kind: 'clashing'
                        }
                      | {
                          readonly files: {
                            readonly count: number
                            readonly first: readonly string[]
                          }
                          readonly kind: 'markers-left' | 'still-changing'
                        }
                      | {
                          readonly by: readonly (
                            | {
                                readonly kind: 'named'
                                readonly landing: string
                                readonly name: string
                              }
                            | {
                                readonly kind: 'another-participant'
                              }
                          )[]
                          readonly files: {
                            readonly count: number
                            readonly first: readonly string[]
                          }
                          readonly kind: 'brought-in'
                        }
                      | {
                          readonly brief: string | null
                          readonly command: string
                          readonly kind: 'check-failed'
                          readonly said: string
                        }
                      | {
                          readonly command: string
                          readonly kind: 'unchecked'
                          readonly reason: string
                        }
                      | {
                          readonly file: string
                          readonly kind: 'settings-unreadable'
                          readonly reason: string
                        }
                  }
                | {
                    readonly isPartly: boolean
                    readonly kind: 'stopped'
                    readonly why:
                      | {
                          readonly kind:
                            | 'copy-away'
                            | 'copy-gone'
                            | 'round-failed'
                            | 'source-away'
                            | 'source-gone'
                            | 'unsupported'
                          readonly reason: string
                        }
                      | {
                          readonly kind:
                            | 'not-permitted'
                            | 'out-of-time'
                            | 'round-cancelled'
                            | 'source-keeps-changing'
                        }
                      | {
                          readonly kind: 'other-branch'
                          readonly now: string | null
                          readonly was: string | null
                        }
                      | {
                          readonly kind: 'under-way'
                          readonly what: string
                        }
                      | {
                          readonly count: number
                          readonly files: readonly {
                            readonly path: string
                            readonly why:
                              | 'changing'
                              | 'file-system'
                              | 'in-the-way'
                              | 'link'
                              | 'not-allowed'
                              | 'read-only'
                              | 'shared'
                              | 'too-large'
                          }[]
                          readonly kind: 'cannot-write' | 'copy-cannot-take'
                        }
                      | {
                          readonly kind: 'no-room'
                          readonly missingBytes: number | null
                        }
                      | {
                          readonly kind: 'given-up'
                          readonly rework:
                            | {
                                readonly clashes: readonly {
                                  readonly how:
                                    | 'file-and-directory'
                                    | 'gone-and-changed'
                                    | 'same-lines'
                                    | 'whole-file'
                                  readonly inCopy: 'both' | 'own' | 'theirs'
                                  readonly lines: readonly number[]
                                  readonly path: string
                                  readonly with: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                }[]
                                readonly count: number
                                readonly kind: 'clashing'
                              }
                            | {
                                readonly files: {
                                  readonly count: number
                                  readonly first: readonly string[]
                                }
                                readonly kind: 'markers-left' | 'still-changing'
                              }
                            | {
                                readonly by: readonly (
                                  | {
                                      readonly kind: 'named'
                                      readonly landing: string
                                      readonly name: string
                                    }
                                  | {
                                      readonly kind: 'another-participant'
                                    }
                                )[]
                                readonly files: {
                                  readonly count: number
                                  readonly first: readonly string[]
                                }
                                readonly kind: 'brought-in'
                              }
                            | {
                                readonly brief: string | null
                                readonly command: string
                                readonly kind: 'check-failed'
                                readonly said: string
                              }
                            | {
                                readonly command: string
                                readonly kind: 'unchecked'
                                readonly reason: string
                              }
                            | {
                                readonly file: string
                                readonly kind: 'settings-unreadable'
                                readonly reason: string
                              }
                        }
                  }
                | {
                    readonly kind: 'done'
                    readonly landed: {
                      readonly isOut: boolean
                      readonly landing: string
                    } | null
                  }
                | {
                    readonly as:
                      | {
                          readonly why: 'all-landed'
                        }
                      | {
                          readonly repositoriesNotKept: {
                            readonly count: number
                            readonly first: readonly string[]
                          } | null
                          readonly why: 'discarded'
                        }
                      | {
                          readonly reason: string
                          readonly why: 'not-built'
                        }
                    readonly keptUntilMs: number
                    readonly kind: 'closed'
                    readonly landed: {
                      readonly isOut: boolean
                      readonly landing: string
                    } | null
                  }
              readonly startedAtMs: number
            }
          | {
              readonly changedAtMs: number
              readonly copy: string
              readonly keptUntilMs: number | null
              readonly kind: 'another-participant'
              readonly mayDiscard: boolean
              readonly source: string
              readonly stage:
                | 'building'
                | 'checking'
                | 'closed'
                | 'done'
                | 'rework'
                | 'stopped'
                | 'taking-in'
                | 'waiting'
                | 'working'
                | 'writing'
              readonly startedAtMs: number
            }
        )[]
        readonly next: string | null
        readonly support:
          | {
              readonly kind: 'supported'
            }
          | {
              readonly kind: 'unsupported'
              readonly reason: string
            }
      }>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason: string
      }>
    }
  }
  readonly 'look-at-copy': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly copy: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{
        readonly copy:
          | {
              readonly changedAtMs: number
              readonly copy: string
              readonly directory: string
              readonly kind: 'own'
              readonly marks: readonly (
                | {
                    readonly atMs: number
                    readonly by: readonly (
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                    )[]
                    readonly files: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly kind: 'took'
                    readonly notTaken: readonly {
                      readonly how:
                        | 'file-and-directory'
                        | 'gone-and-changed'
                        | 'same-lines'
                        | 'whole-file'
                      readonly inCopy: 'both' | 'own' | 'theirs'
                      readonly lines: readonly number[]
                      readonly path: string
                      readonly with: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                    }[]
                  }
                | {
                    readonly atMs: number
                    readonly kind: 'sent-back'
                    readonly why:
                      | 'brought-in'
                      | 'check-failed'
                      | 'clashing'
                      | 'markers-left'
                      | 'settings-unreadable'
                      | 'still-changing'
                      | 'unchecked'
                  }
                | {
                    readonly atMs: number
                    readonly kind: 'landed'
                    readonly landing: string
                  }
              )[]
              readonly name: string
              readonly session: {
                readonly callId: string | null
                readonly dispatchedBy: string | null
                readonly isArchived: boolean
                readonly session: string
              } | null
              readonly source: string
              readonly stage:
                | {
                    readonly kind: 'building' | 'taking-in' | 'writing'
                  }
                | {
                    readonly kind: 'working'
                    readonly notYet: string | null
                  }
                | {
                    readonly ahead: number
                    readonly kind: 'waiting'
                  }
                | {
                    readonly command: string
                    readonly kind: 'checking'
                    readonly sinceMs: number
                  }
                | {
                    readonly isPartly: boolean
                    readonly kind: 'rework'
                    readonly timesSentBack: number
                    readonly why:
                      | {
                          readonly clashes: readonly {
                            readonly how:
                              | 'file-and-directory'
                              | 'gone-and-changed'
                              | 'same-lines'
                              | 'whole-file'
                            readonly inCopy: 'both' | 'own' | 'theirs'
                            readonly lines: readonly number[]
                            readonly path: string
                            readonly with: readonly (
                              | {
                                  readonly kind: 'named'
                                  readonly landing: string
                                  readonly name: string
                                }
                              | {
                                  readonly kind: 'another-participant'
                                }
                            )[]
                          }[]
                          readonly count: number
                          readonly kind: 'clashing'
                        }
                      | {
                          readonly files: {
                            readonly count: number
                            readonly first: readonly string[]
                          }
                          readonly kind: 'markers-left' | 'still-changing'
                        }
                      | {
                          readonly by: readonly (
                            | {
                                readonly kind: 'named'
                                readonly landing: string
                                readonly name: string
                              }
                            | {
                                readonly kind: 'another-participant'
                              }
                          )[]
                          readonly files: {
                            readonly count: number
                            readonly first: readonly string[]
                          }
                          readonly kind: 'brought-in'
                        }
                      | {
                          readonly brief: string | null
                          readonly command: string
                          readonly kind: 'check-failed'
                          readonly said: string
                        }
                      | {
                          readonly command: string
                          readonly kind: 'unchecked'
                          readonly reason: string
                        }
                      | {
                          readonly file: string
                          readonly kind: 'settings-unreadable'
                          readonly reason: string
                        }
                  }
                | {
                    readonly isPartly: boolean
                    readonly kind: 'stopped'
                    readonly why:
                      | {
                          readonly kind:
                            | 'copy-away'
                            | 'copy-gone'
                            | 'round-failed'
                            | 'source-away'
                            | 'source-gone'
                            | 'unsupported'
                          readonly reason: string
                        }
                      | {
                          readonly kind:
                            | 'not-permitted'
                            | 'out-of-time'
                            | 'round-cancelled'
                            | 'source-keeps-changing'
                        }
                      | {
                          readonly kind: 'other-branch'
                          readonly now: string | null
                          readonly was: string | null
                        }
                      | {
                          readonly kind: 'under-way'
                          readonly what: string
                        }
                      | {
                          readonly count: number
                          readonly files: readonly {
                            readonly path: string
                            readonly why:
                              | 'changing'
                              | 'file-system'
                              | 'in-the-way'
                              | 'link'
                              | 'not-allowed'
                              | 'read-only'
                              | 'shared'
                              | 'too-large'
                          }[]
                          readonly kind: 'cannot-write' | 'copy-cannot-take'
                        }
                      | {
                          readonly kind: 'no-room'
                          readonly missingBytes: number | null
                        }
                      | {
                          readonly kind: 'given-up'
                          readonly rework:
                            | {
                                readonly clashes: readonly {
                                  readonly how:
                                    | 'file-and-directory'
                                    | 'gone-and-changed'
                                    | 'same-lines'
                                    | 'whole-file'
                                  readonly inCopy: 'both' | 'own' | 'theirs'
                                  readonly lines: readonly number[]
                                  readonly path: string
                                  readonly with: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                }[]
                                readonly count: number
                                readonly kind: 'clashing'
                              }
                            | {
                                readonly files: {
                                  readonly count: number
                                  readonly first: readonly string[]
                                }
                                readonly kind: 'markers-left' | 'still-changing'
                              }
                            | {
                                readonly by: readonly (
                                  | {
                                      readonly kind: 'named'
                                      readonly landing: string
                                      readonly name: string
                                    }
                                  | {
                                      readonly kind: 'another-participant'
                                    }
                                )[]
                                readonly files: {
                                  readonly count: number
                                  readonly first: readonly string[]
                                }
                                readonly kind: 'brought-in'
                              }
                            | {
                                readonly brief: string | null
                                readonly command: string
                                readonly kind: 'check-failed'
                                readonly said: string
                              }
                            | {
                                readonly command: string
                                readonly kind: 'unchecked'
                                readonly reason: string
                              }
                            | {
                                readonly file: string
                                readonly kind: 'settings-unreadable'
                                readonly reason: string
                              }
                        }
                  }
                | {
                    readonly kind: 'done'
                    readonly landed: {
                      readonly isOut: boolean
                      readonly landing: string
                    } | null
                  }
                | {
                    readonly as:
                      | {
                          readonly why: 'all-landed'
                        }
                      | {
                          readonly repositoriesNotKept: {
                            readonly count: number
                            readonly first: readonly string[]
                          } | null
                          readonly why: 'discarded'
                        }
                      | {
                          readonly reason: string
                          readonly why: 'not-built'
                        }
                    readonly keptUntilMs: number
                    readonly kind: 'closed'
                    readonly landed: {
                      readonly isOut: boolean
                      readonly landing: string
                    } | null
                  }
              readonly startedAtMs: number
            }
          | {
              readonly changedAtMs: number
              readonly copy: string
              readonly keptUntilMs: number | null
              readonly kind: 'another-participant'
              readonly mayDiscard: boolean
              readonly source: string
              readonly stage:
                | 'building'
                | 'checking'
                | 'closed'
                | 'done'
                | 'rework'
                | 'stopped'
                | 'taking-in'
                | 'waiting'
                | 'working'
                | 'writing'
              readonly startedAtMs: number
            }
        readonly left:
          | {
              readonly count: number
              readonly files: readonly (
                | {
                    readonly how: 'added' | 'changed' | 'removed'
                    readonly path: string
                  }
                | {
                    readonly from: string
                    readonly how: 'renamed'
                    readonly path: string
                  }
              )[]
              readonly kind: 'read'
            }
          | {
              readonly kind: 'unread'
              readonly reason: string
            }
        readonly places: readonly {
          readonly how: 'file-and-directory' | 'gone-and-changed' | 'same-lines' | 'whole-file'
          readonly inCopy: 'both' | 'own' | 'theirs'
          readonly path: string
          readonly sides: {
            readonly own: {
              readonly line: number
              readonly lines: readonly string[]
              readonly more: number
            }
            readonly theirs: {
              readonly line: number
              readonly lines: readonly string[]
              readonly more: number
            }
          } | null
          readonly with: readonly (
            | {
                readonly kind: 'named'
                readonly landing: string
                readonly name: string
              }
            | {
                readonly kind: 'another-participant'
              }
          )[]
        }[]
        readonly repositories: {
          readonly count: number
          readonly first: readonly string[]
        }
      }>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason: string
      }>
    }
  }
  readonly 'discard-copy': {
    readonly identity: 'login'
    readonly effect: 'commit'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly copy: string
      readonly operation: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{
        readonly inSource: {
          readonly count: number
          readonly first: readonly string[]
        } | null
        readonly keptUntilMs: number
      }>
      readonly 'no-change': import('@omne-harness/public-contract').Codec<{
        readonly inSource: {
          readonly count: number
          readonly first: readonly string[]
        } | null
        readonly keptUntilMs: number
      }>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason: 'being-written' | 'invalid-request' | 'partly-in-source'
      }>
      readonly conflict: import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'query-discard-copy': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly copy: string
      readonly operation: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{
        readonly inSource: {
          readonly count: number
          readonly first: readonly string[]
        } | null
        readonly keptUntilMs: number
      }>
      readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'bring-back-copy': {
    readonly identity: 'login'
    readonly effect: 'commit'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly copy: string
      readonly operation: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason: 'expired' | 'invalid-request' | 'not-built' | 'source-gone'
      }>
      readonly limited: import('@omne-harness/public-contract').Codec<
        | {
            readonly missingBytes: number
            readonly what: 'disk'
          }
        | {
            readonly most: number
            readonly what: 'copies'
          }
      >
      readonly conflict: import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'query-bring-back-copy': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly copy: string
      readonly operation: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'continue-copy': {
    readonly identity: 'login'
    readonly effect: 'commit'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly copy: string
      readonly operation: string
      readonly session: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason:
          | 'closed'
          | 'invalid-request'
          | 'landing'
          | 'no-session'
          | 'not-built'
          | 'not-in-copy'
          | 'round-running'
      }>
      readonly conflict: import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'query-continue-copy': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly copy: string
      readonly operation: string
      readonly session: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'list-landings': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly after?: number
      readonly limit?: number
      readonly source: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{
        readonly landings: readonly (
          | {
              readonly about: string
              readonly aside: readonly {
                readonly overwritten: string
                readonly path: string
              }[]
              readonly atMs: number
              readonly checked:
                | {
                    readonly command: string
                    readonly kind: 'passed'
                  }
                | {
                    readonly kind: 'no-check'
                  }
                | {
                    readonly kind: 'unchecked'
                    readonly reason: string
                  }
              readonly commits: number
              readonly copy: string
              readonly files: {
                readonly count: number
                readonly first: readonly string[]
              }
              readonly isPartly: boolean
              readonly kind: 'own'
              readonly landing: string
              readonly name: string
              readonly source: string
              readonly standing:
                | {
                    readonly couldNot?: {
                      readonly atMs: number
                      readonly toward: 'in' | 'out'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                    readonly kind: 'in'
                    readonly untilMs: number | null
                  }
                | {
                    readonly atMs: number
                    readonly couldNot?: {
                      readonly atMs: number
                      readonly toward: 'in' | 'out'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                    readonly kind: 'out'
                    readonly notThere?: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly untilMs: number | null
                  }
                | {
                    readonly kind: 'going'
                    readonly toward: 'in' | 'out'
                    readonly waitsFor:
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                      | null
                  }
                | {
                    readonly kind: 'entangled'
                    readonly moved: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly places: readonly {
                      readonly lines: readonly number[]
                      readonly path: string
                    }[]
                    readonly sorting:
                      | {
                          readonly kind: 'asked'
                          readonly session: string
                        }
                      | {
                          readonly kind: 'nobody'
                        }
                      | {
                          readonly atMs: number
                          readonly kind: 'sorted'
                          readonly landing: string | null
                          readonly session: string
                        }
                      | {
                          readonly kind: 'not-sorted'
                          readonly reason: string
                          readonly session: string
                        }
                    readonly toward: 'in' | 'out'
                    readonly with: readonly (
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                    )[]
                  }
            }
          | {
              readonly atMs: number
              readonly checked: 'no-check' | 'passed' | 'unchecked'
              readonly files: {
                readonly count: number
                readonly first: readonly string[]
              }
              readonly isPartly: boolean
              readonly kind: 'another-participant'
              readonly landing: string
              readonly mayUndo: boolean
              readonly source: string
              readonly standing:
                | {
                    readonly couldNot?: {
                      readonly atMs: number
                      readonly toward: 'in' | 'out'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                    readonly kind: 'in'
                    readonly untilMs: number | null
                  }
                | {
                    readonly atMs: number
                    readonly couldNot?: {
                      readonly atMs: number
                      readonly toward: 'in' | 'out'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                    readonly kind: 'out'
                    readonly notThere?: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly untilMs: number | null
                  }
                | {
                    readonly kind: 'going'
                    readonly toward: 'in' | 'out'
                    readonly waitsFor:
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                      | null
                  }
                | {
                    readonly kind: 'entangled'
                    readonly moved: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly places: readonly {
                      readonly lines: readonly number[]
                      readonly path: string
                    }[]
                    readonly sorting:
                      | {
                          readonly kind: 'asked'
                          readonly session: string
                        }
                      | {
                          readonly kind: 'nobody'
                        }
                      | {
                          readonly atMs: number
                          readonly kind: 'sorted'
                          readonly landing: string | null
                          readonly session: string
                        }
                      | {
                          readonly kind: 'not-sorted'
                          readonly reason: string
                          readonly session: string
                        }
                    readonly toward: 'in' | 'out'
                    readonly with: readonly (
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                    )[]
                  }
            }
        )[]
        readonly next: number | null
      }>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason: string
      }>
    }
  }
  readonly 'read-landing': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly landing: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{
        readonly count: number
        readonly files: readonly (
          | {
              readonly how: 'added' | 'changed' | 'removed'
              readonly path: string
            }
          | {
              readonly from: string
              readonly how: 'renamed'
              readonly path: string
            }
        )[]
        readonly landing:
          | {
              readonly about: string
              readonly aside: readonly {
                readonly overwritten: string
                readonly path: string
              }[]
              readonly atMs: number
              readonly checked:
                | {
                    readonly command: string
                    readonly kind: 'passed'
                  }
                | {
                    readonly kind: 'no-check'
                  }
                | {
                    readonly kind: 'unchecked'
                    readonly reason: string
                  }
              readonly commits: number
              readonly copy: string
              readonly files: {
                readonly count: number
                readonly first: readonly string[]
              }
              readonly isPartly: boolean
              readonly kind: 'own'
              readonly landing: string
              readonly name: string
              readonly source: string
              readonly standing:
                | {
                    readonly couldNot?: {
                      readonly atMs: number
                      readonly toward: 'in' | 'out'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                    readonly kind: 'in'
                    readonly untilMs: number | null
                  }
                | {
                    readonly atMs: number
                    readonly couldNot?: {
                      readonly atMs: number
                      readonly toward: 'in' | 'out'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                    readonly kind: 'out'
                    readonly notThere?: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly untilMs: number | null
                  }
                | {
                    readonly kind: 'going'
                    readonly toward: 'in' | 'out'
                    readonly waitsFor:
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                      | null
                  }
                | {
                    readonly kind: 'entangled'
                    readonly moved: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly places: readonly {
                      readonly lines: readonly number[]
                      readonly path: string
                    }[]
                    readonly sorting:
                      | {
                          readonly kind: 'asked'
                          readonly session: string
                        }
                      | {
                          readonly kind: 'nobody'
                        }
                      | {
                          readonly atMs: number
                          readonly kind: 'sorted'
                          readonly landing: string | null
                          readonly session: string
                        }
                      | {
                          readonly kind: 'not-sorted'
                          readonly reason: string
                          readonly session: string
                        }
                    readonly toward: 'in' | 'out'
                    readonly with: readonly (
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                    )[]
                  }
            }
          | {
              readonly atMs: number
              readonly checked: 'no-check' | 'passed' | 'unchecked'
              readonly files: {
                readonly count: number
                readonly first: readonly string[]
              }
              readonly isPartly: boolean
              readonly kind: 'another-participant'
              readonly landing: string
              readonly mayUndo: boolean
              readonly source: string
              readonly standing:
                | {
                    readonly couldNot?: {
                      readonly atMs: number
                      readonly toward: 'in' | 'out'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                    readonly kind: 'in'
                    readonly untilMs: number | null
                  }
                | {
                    readonly atMs: number
                    readonly couldNot?: {
                      readonly atMs: number
                      readonly toward: 'in' | 'out'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                    readonly kind: 'out'
                    readonly notThere?: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly untilMs: number | null
                  }
                | {
                    readonly kind: 'going'
                    readonly toward: 'in' | 'out'
                    readonly waitsFor:
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                      | null
                  }
                | {
                    readonly kind: 'entangled'
                    readonly moved: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly places: readonly {
                      readonly lines: readonly number[]
                      readonly path: string
                    }[]
                    readonly sorting:
                      | {
                          readonly kind: 'asked'
                          readonly session: string
                        }
                      | {
                          readonly kind: 'nobody'
                        }
                      | {
                          readonly atMs: number
                          readonly kind: 'sorted'
                          readonly landing: string | null
                          readonly session: string
                        }
                      | {
                          readonly kind: 'not-sorted'
                          readonly reason: string
                          readonly session: string
                        }
                    readonly toward: 'in' | 'out'
                    readonly with: readonly (
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                    )[]
                  }
            }
        readonly settled: readonly {
          readonly now: {
            readonly line: number
            readonly lines: readonly string[]
            readonly more: number
          }
          readonly path: string
          readonly with: readonly (
            | {
                readonly kind: 'named'
                readonly landing: string
                readonly name: string
              }
            | {
                readonly kind: 'another-participant'
              }
          )[]
        }[]
      }>
    }
  }
  readonly 'read-landed-file': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly from?: number
      readonly landing: string
      readonly limit?: number
      readonly path: string
      readonly side: 'after' | 'before'
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<
        | {
            readonly bytes: number
            readonly from: number
            readonly kind: 'file'
            readonly part: Uint8Array<ArrayBufferLike>
            readonly version: string
          }
        | {
            readonly kind: 'link'
            readonly to: string
          }
        | {
            readonly kind: 'absent'
          }
      >
      readonly 'not-found': import('@omne-harness/public-contract').Codec<{
        readonly what: 'contents' | 'path'
      }>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason: string
      }>
    }
  }
  readonly 'undo-landing': {
    readonly identity: 'login'
    readonly effect: 'commit'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly landing: string
      readonly operation: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason: 'entangled' | 'going' | 'invalid-request' | 'kept-no-more'
      }>
      readonly conflict: import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'query-undo-landing': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly landing: string
      readonly operation: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'redo-landing': {
    readonly identity: 'login'
    readonly effect: 'commit'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly landing: string
      readonly operation: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason: 'entangled' | 'going' | 'invalid-request' | 'kept-no-more'
      }>
      readonly conflict: import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'query-redo-landing': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly landing: string
      readonly operation: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'sort-out-landing': {
    readonly identity: 'login'
    readonly effect: 'commit'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly landing: string
      readonly operation: string
      readonly session: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
      readonly invalid: import('@omne-harness/public-contract').Codec<{
        readonly reason: 'invalid-request' | 'no-session' | 'not-entangled'
      }>
      readonly conflict: import('@omne-harness/public-contract').Codec<{}>
    }
  }
  readonly 'query-sort-out-landing': {
    readonly identity: 'login'
    readonly effect: 'read'
    readonly limit: 'small'
    readonly countsAsAccess: true
    readonly since: number
    readonly body: import('@omne-harness/public-contract').Codec<{
      readonly landing: string
      readonly operation: string
      readonly session: string
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly outcomes: {
      readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
      readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
    }
  }
}
export declare const copyObservations: {
  readonly 'observe-copies': {
    readonly identity: 'login'
    readonly since: 5
    readonly open: import('@omne-harness/public-contract').Codec<{
      readonly tenant: import('@omne-harness/legal-identity').TenantId
      readonly workspace: string
    }>
    readonly frame: import('@omne-harness/public-contract').Codec<{
      readonly kind: 'changed'
      readonly source?: string
    }>
    readonly ends: readonly []
  }
}
```

## 声明文件 `copy-shapes.d.ts`

```ts
import type { RuleValue } from '@omne-harness/public-contract'
export declare const filesNamed: {
  readonly kind: 'object'
  readonly fields: {
    readonly count: {
      rule: {
        readonly kind: 'count'
      }
    }
    readonly first: {
      rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'string'
        }
      }
    }
  }
}
declare const whose: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['named']
          }
        }
        readonly landing: {
          rule: {
            readonly kind: 'text'
          }
        }
        readonly name: {
          rule: {
            readonly kind: 'string'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['another-participant']
          }
        }
      }
    },
  ]
}
declare const clash: {
  readonly kind: 'object'
  readonly fields: {
    readonly path: {
      rule: {
        readonly kind: 'string'
      }
    }
    readonly how: {
      rule: {
        readonly kind: 'literal'
        readonly values: readonly [
          'same-lines',
          'gone-and-changed',
          'whole-file',
          'file-and-directory',
        ]
      }
    }
    readonly lines: {
      rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'count'
        }
      }
    }
    readonly with: {
      readonly rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'one-of'
          readonly rules: readonly [
            {
              readonly kind: 'object'
              readonly fields: {
                readonly kind: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: ['named']
                  }
                }
                readonly landing: {
                  rule: {
                    readonly kind: 'text'
                  }
                }
                readonly name: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
              }
            },
            {
              readonly kind: 'object'
              readonly fields: {
                readonly kind: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: ['another-participant']
                  }
                }
              }
            },
          ]
        }
      }
    }
    readonly inCopy: {
      rule: {
        readonly kind: 'literal'
        readonly values: readonly ['own', 'theirs', 'both']
      }
    }
  }
}
declare const rework: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['clashing']
          }
        }
        readonly count: {
          rule: {
            readonly kind: 'count'
          }
        }
        readonly clashes: {
          rule: {
            readonly kind: 'array'
            readonly item: {
              readonly kind: 'object'
              readonly fields: {
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
                readonly how: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: readonly [
                      'same-lines',
                      'gone-and-changed',
                      'whole-file',
                      'file-and-directory',
                    ]
                  }
                }
                readonly lines: {
                  rule: {
                    readonly kind: 'array'
                    readonly item: {
                      readonly kind: 'count'
                    }
                  }
                }
                readonly with: {
                  readonly rule: {
                    readonly kind: 'array'
                    readonly item: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['named']
                              }
                            }
                            readonly landing: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                            readonly name: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['another-participant']
                              }
                            }
                          }
                        },
                      ]
                    }
                  }
                }
                readonly inCopy: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: readonly ['own', 'theirs', 'both']
                  }
                }
              }
            }
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['markers-left', 'still-changing']
          }
        }
        readonly files: {
          rule: {
            readonly kind: 'object'
            readonly fields: {
              readonly count: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly first: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'string'
                  }
                }
              }
            }
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['brought-in']
          }
        }
        readonly files: {
          rule: {
            readonly kind: 'object'
            readonly fields: {
              readonly count: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly first: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'string'
                  }
                }
              }
            }
          }
        }
        readonly by: {
          readonly rule: {
            readonly kind: 'array'
            readonly item: {
              readonly kind: 'one-of'
              readonly rules: readonly [
                {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly kind: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: ['named']
                      }
                    }
                    readonly landing: {
                      rule: {
                        readonly kind: 'text'
                      }
                    }
                    readonly name: {
                      rule: {
                        readonly kind: 'string'
                      }
                    }
                  }
                },
                {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly kind: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: ['another-participant']
                      }
                    }
                  }
                },
              ]
            }
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['check-failed']
          }
        }
        readonly command: {
          rule: {
            readonly kind: 'string'
          }
        }
        readonly brief: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'string'
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
        readonly said: {
          rule: {
            readonly kind: 'string'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['unchecked']
          }
        }
        readonly command: {
          rule: {
            readonly kind: 'string'
          }
        }
        readonly reason: {
          rule: {
            readonly kind: 'string'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['settings-unreadable']
          }
        }
        readonly file: {
          rule: {
            readonly kind: 'string'
          }
        }
        readonly reason: {
          rule: {
            readonly kind: 'string'
          }
        }
      }
    },
  ]
}
declare const stop: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: [
              'source-gone',
              'source-away',
              'copy-gone',
              'copy-away',
              'unsupported',
              'round-failed',
            ]
          }
        }
        readonly reason: {
          rule: {
            readonly kind: 'string'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: [
              'not-permitted',
              'source-keeps-changing',
              'out-of-time',
              'round-cancelled',
            ]
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['other-branch']
          }
        }
        readonly now: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'string'
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
        readonly was: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'string'
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['under-way']
          }
        }
        readonly what: {
          rule: {
            readonly kind: 'string'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['cannot-write', 'copy-cannot-take']
          }
        }
        readonly count: {
          rule: {
            readonly kind: 'count'
          }
        }
        readonly files: {
          rule: {
            readonly kind: 'array'
            readonly item: {
              readonly kind: 'object'
              readonly fields: {
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
                readonly why: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: readonly [
                      'link',
                      'in-the-way',
                      'too-large',
                      'read-only',
                      'shared',
                      'file-system',
                      'not-allowed',
                      'changing',
                    ]
                  }
                }
              }
            }
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['no-room']
          }
        }
        readonly missingBytes: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'count'
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['given-up']
          }
        }
        readonly rework: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['clashing']
                    }
                  }
                  readonly count: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                  readonly clashes: {
                    rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly path: {
                            rule: {
                              readonly kind: 'string'
                            }
                          }
                          readonly how: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: readonly [
                                'same-lines',
                                'gone-and-changed',
                                'whole-file',
                                'file-and-directory',
                              ]
                            }
                          }
                          readonly lines: {
                            rule: {
                              readonly kind: 'array'
                              readonly item: {
                                readonly kind: 'count'
                              }
                            }
                          }
                          readonly with: {
                            readonly rule: {
                              readonly kind: 'array'
                              readonly item: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['named']
                                        }
                                      }
                                      readonly landing: {
                                        rule: {
                                          readonly kind: 'text'
                                        }
                                      }
                                      readonly name: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['another-participant']
                                        }
                                      }
                                    }
                                  },
                                ]
                              }
                            }
                          }
                          readonly inCopy: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: readonly ['own', 'theirs', 'both']
                            }
                          }
                        }
                      }
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['markers-left', 'still-changing']
                    }
                  }
                  readonly files: {
                    rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly first: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      }
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['brought-in']
                    }
                  }
                  readonly files: {
                    rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly first: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      }
                    }
                  }
                  readonly by: {
                    readonly rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'one-of'
                        readonly rules: readonly [
                          {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly kind: {
                                rule: {
                                  readonly kind: 'literal'
                                  readonly values: ['named']
                                }
                              }
                              readonly landing: {
                                rule: {
                                  readonly kind: 'text'
                                }
                              }
                              readonly name: {
                                rule: {
                                  readonly kind: 'string'
                                }
                              }
                            }
                          },
                          {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly kind: {
                                rule: {
                                  readonly kind: 'literal'
                                  readonly values: ['another-participant']
                                }
                              }
                            }
                          },
                        ]
                      }
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['check-failed']
                    }
                  }
                  readonly command: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                  readonly brief: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'string'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly said: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['unchecked']
                    }
                  }
                  readonly command: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                  readonly reason: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['settings-unreadable']
                    }
                  }
                  readonly file: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                  readonly reason: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
            ]
          }
        }
      }
    },
  ]
}
declare const stage: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['building', 'taking-in', 'writing']
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['working']
          }
        }
        readonly notYet: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'string'
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['waiting']
          }
        }
        readonly ahead: {
          rule: {
            readonly kind: 'count'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['checking']
          }
        }
        readonly command: {
          rule: {
            readonly kind: 'string'
          }
        }
        readonly sinceMs: {
          rule: {
            readonly kind: 'count'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['rework']
          }
        }
        readonly why: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['clashing']
                    }
                  }
                  readonly count: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                  readonly clashes: {
                    rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly path: {
                            rule: {
                              readonly kind: 'string'
                            }
                          }
                          readonly how: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: readonly [
                                'same-lines',
                                'gone-and-changed',
                                'whole-file',
                                'file-and-directory',
                              ]
                            }
                          }
                          readonly lines: {
                            rule: {
                              readonly kind: 'array'
                              readonly item: {
                                readonly kind: 'count'
                              }
                            }
                          }
                          readonly with: {
                            readonly rule: {
                              readonly kind: 'array'
                              readonly item: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['named']
                                        }
                                      }
                                      readonly landing: {
                                        rule: {
                                          readonly kind: 'text'
                                        }
                                      }
                                      readonly name: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['another-participant']
                                        }
                                      }
                                    }
                                  },
                                ]
                              }
                            }
                          }
                          readonly inCopy: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: readonly ['own', 'theirs', 'both']
                            }
                          }
                        }
                      }
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['markers-left', 'still-changing']
                    }
                  }
                  readonly files: {
                    rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly first: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      }
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['brought-in']
                    }
                  }
                  readonly files: {
                    rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly first: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      }
                    }
                  }
                  readonly by: {
                    readonly rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'one-of'
                        readonly rules: readonly [
                          {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly kind: {
                                rule: {
                                  readonly kind: 'literal'
                                  readonly values: ['named']
                                }
                              }
                              readonly landing: {
                                rule: {
                                  readonly kind: 'text'
                                }
                              }
                              readonly name: {
                                rule: {
                                  readonly kind: 'string'
                                }
                              }
                            }
                          },
                          {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly kind: {
                                rule: {
                                  readonly kind: 'literal'
                                  readonly values: ['another-participant']
                                }
                              }
                            }
                          },
                        ]
                      }
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['check-failed']
                    }
                  }
                  readonly command: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                  readonly brief: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'string'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly said: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['unchecked']
                    }
                  }
                  readonly command: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                  readonly reason: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['settings-unreadable']
                    }
                  }
                  readonly file: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                  readonly reason: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
            ]
          }
        }
        readonly timesSentBack: {
          rule: {
            readonly kind: 'count'
          }
        }
        readonly isPartly: {
          rule: {
            readonly kind: 'boolean'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['stopped']
          }
        }
        readonly why: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: [
                        'source-gone',
                        'source-away',
                        'copy-gone',
                        'copy-away',
                        'unsupported',
                        'round-failed',
                      ]
                    }
                  }
                  readonly reason: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: [
                        'not-permitted',
                        'source-keeps-changing',
                        'out-of-time',
                        'round-cancelled',
                      ]
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['other-branch']
                    }
                  }
                  readonly now: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'string'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly was: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'string'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['under-way']
                    }
                  }
                  readonly what: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['cannot-write', 'copy-cannot-take']
                    }
                  }
                  readonly count: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                  readonly files: {
                    rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly path: {
                            rule: {
                              readonly kind: 'string'
                            }
                          }
                          readonly why: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: readonly [
                                'link',
                                'in-the-way',
                                'too-large',
                                'read-only',
                                'shared',
                                'file-system',
                                'not-allowed',
                                'changing',
                              ]
                            }
                          }
                        }
                      }
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['no-room']
                    }
                  }
                  readonly missingBytes: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'count'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['given-up']
                    }
                  }
                  readonly rework: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['clashing']
                              }
                            }
                            readonly count: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                            readonly clashes: {
                              rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'object'
                                  readonly fields: {
                                    readonly path: {
                                      rule: {
                                        readonly kind: 'string'
                                      }
                                    }
                                    readonly how: {
                                      rule: {
                                        readonly kind: 'literal'
                                        readonly values: readonly [
                                          'same-lines',
                                          'gone-and-changed',
                                          'whole-file',
                                          'file-and-directory',
                                        ]
                                      }
                                    }
                                    readonly lines: {
                                      rule: {
                                        readonly kind: 'array'
                                        readonly item: {
                                          readonly kind: 'count'
                                        }
                                      }
                                    }
                                    readonly with: {
                                      readonly rule: {
                                        readonly kind: 'array'
                                        readonly item: {
                                          readonly kind: 'one-of'
                                          readonly rules: readonly [
                                            {
                                              readonly kind: 'object'
                                              readonly fields: {
                                                readonly kind: {
                                                  rule: {
                                                    readonly kind: 'literal'
                                                    readonly values: ['named']
                                                  }
                                                }
                                                readonly landing: {
                                                  rule: {
                                                    readonly kind: 'text'
                                                  }
                                                }
                                                readonly name: {
                                                  rule: {
                                                    readonly kind: 'string'
                                                  }
                                                }
                                              }
                                            },
                                            {
                                              readonly kind: 'object'
                                              readonly fields: {
                                                readonly kind: {
                                                  rule: {
                                                    readonly kind: 'literal'
                                                    readonly values: ['another-participant']
                                                  }
                                                }
                                              }
                                            },
                                          ]
                                        }
                                      }
                                    }
                                    readonly inCopy: {
                                      rule: {
                                        readonly kind: 'literal'
                                        readonly values: readonly ['own', 'theirs', 'both']
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['markers-left', 'still-changing']
                              }
                            }
                            readonly files: {
                              rule: {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly first: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'string'
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['brought-in']
                              }
                            }
                            readonly files: {
                              rule: {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly first: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'string'
                                      }
                                    }
                                  }
                                }
                              }
                            }
                            readonly by: {
                              readonly rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'one-of'
                                  readonly rules: readonly [
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['named']
                                          }
                                        }
                                        readonly landing: {
                                          rule: {
                                            readonly kind: 'text'
                                          }
                                        }
                                        readonly name: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['another-participant']
                                          }
                                        }
                                      }
                                    },
                                  ]
                                }
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['check-failed']
                              }
                            }
                            readonly command: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                            readonly brief: {
                              rule: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'string'
                                  },
                                  {
                                    readonly kind: 'null'
                                  },
                                ]
                              }
                            }
                            readonly said: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['unchecked']
                              }
                            }
                            readonly command: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                            readonly reason: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['settings-unreadable']
                              }
                            }
                            readonly file: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                            readonly reason: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                      ]
                    }
                  }
                }
              },
            ]
          }
        }
        readonly isPartly: {
          rule: {
            readonly kind: 'boolean'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['done']
          }
        }
        readonly landed: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly landing: {
                    rule: {
                      readonly kind: 'text'
                    }
                  }
                  readonly isOut: {
                    rule: {
                      readonly kind: 'boolean'
                    }
                  }
                }
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['closed']
          }
        }
        readonly as: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly why: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['all-landed']
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly why: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['discarded']
                    }
                  }
                  readonly repositoriesNotKept: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly count: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                            readonly first: {
                              rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'string'
                                }
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly why: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['not-built']
                    }
                  }
                  readonly reason: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
            ]
          }
        }
        readonly landed: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly landing: {
                    rule: {
                      readonly kind: 'text'
                    }
                  }
                  readonly isOut: {
                    rule: {
                      readonly kind: 'boolean'
                    }
                  }
                }
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
        readonly keptUntilMs: {
          rule: {
            readonly kind: 'count'
          }
        }
      }
    },
  ]
}
declare const mark: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['took']
          }
        }
        readonly atMs: {
          rule: {
            readonly kind: 'count'
          }
        }
        readonly files: {
          rule: {
            readonly kind: 'object'
            readonly fields: {
              readonly count: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly first: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'string'
                  }
                }
              }
            }
          }
        }
        readonly by: {
          readonly rule: {
            readonly kind: 'array'
            readonly item: {
              readonly kind: 'one-of'
              readonly rules: readonly [
                {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly kind: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: ['named']
                      }
                    }
                    readonly landing: {
                      rule: {
                        readonly kind: 'text'
                      }
                    }
                    readonly name: {
                      rule: {
                        readonly kind: 'string'
                      }
                    }
                  }
                },
                {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly kind: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: ['another-participant']
                      }
                    }
                  }
                },
              ]
            }
          }
        }
        readonly notTaken: {
          rule: {
            readonly kind: 'array'
            readonly item: {
              readonly kind: 'object'
              readonly fields: {
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
                readonly how: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: readonly [
                      'same-lines',
                      'gone-and-changed',
                      'whole-file',
                      'file-and-directory',
                    ]
                  }
                }
                readonly lines: {
                  rule: {
                    readonly kind: 'array'
                    readonly item: {
                      readonly kind: 'count'
                    }
                  }
                }
                readonly with: {
                  readonly rule: {
                    readonly kind: 'array'
                    readonly item: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['named']
                              }
                            }
                            readonly landing: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                            readonly name: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['another-participant']
                              }
                            }
                          }
                        },
                      ]
                    }
                  }
                }
                readonly inCopy: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: readonly ['own', 'theirs', 'both']
                  }
                }
              }
            }
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['sent-back']
          }
        }
        readonly atMs: {
          rule: {
            readonly kind: 'count'
          }
        }
        readonly why: {
          rule: {
            readonly kind: 'literal'
            readonly values: readonly [
              'clashing',
              'markers-left',
              'still-changing',
              'brought-in',
              'check-failed',
              'unchecked',
              'settings-unreadable',
            ]
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['landed']
          }
        }
        readonly atMs: {
          rule: {
            readonly kind: 'count'
          }
        }
        readonly landing: {
          rule: {
            readonly kind: 'text'
          }
        }
      }
    },
  ]
}
export declare const copy: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly copy: {
          readonly rule: {
            readonly kind: 'text'
          }
        }
        readonly source: {
          readonly rule: {
            readonly kind: 'text'
          }
        }
        readonly startedAtMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly changedAtMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['own']
          }
        }
        readonly name: {
          rule: {
            readonly kind: 'string'
          }
        }
        readonly directory: {
          rule: {
            readonly kind: 'string'
          }
        }
        readonly stage: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['building', 'taking-in', 'writing']
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['working']
                    }
                  }
                  readonly notYet: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'string'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['waiting']
                    }
                  }
                  readonly ahead: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['checking']
                    }
                  }
                  readonly command: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                  readonly sinceMs: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['rework']
                    }
                  }
                  readonly why: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['clashing']
                              }
                            }
                            readonly count: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                            readonly clashes: {
                              rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'object'
                                  readonly fields: {
                                    readonly path: {
                                      rule: {
                                        readonly kind: 'string'
                                      }
                                    }
                                    readonly how: {
                                      rule: {
                                        readonly kind: 'literal'
                                        readonly values: readonly [
                                          'same-lines',
                                          'gone-and-changed',
                                          'whole-file',
                                          'file-and-directory',
                                        ]
                                      }
                                    }
                                    readonly lines: {
                                      rule: {
                                        readonly kind: 'array'
                                        readonly item: {
                                          readonly kind: 'count'
                                        }
                                      }
                                    }
                                    readonly with: {
                                      readonly rule: {
                                        readonly kind: 'array'
                                        readonly item: {
                                          readonly kind: 'one-of'
                                          readonly rules: readonly [
                                            {
                                              readonly kind: 'object'
                                              readonly fields: {
                                                readonly kind: {
                                                  rule: {
                                                    readonly kind: 'literal'
                                                    readonly values: ['named']
                                                  }
                                                }
                                                readonly landing: {
                                                  rule: {
                                                    readonly kind: 'text'
                                                  }
                                                }
                                                readonly name: {
                                                  rule: {
                                                    readonly kind: 'string'
                                                  }
                                                }
                                              }
                                            },
                                            {
                                              readonly kind: 'object'
                                              readonly fields: {
                                                readonly kind: {
                                                  rule: {
                                                    readonly kind: 'literal'
                                                    readonly values: ['another-participant']
                                                  }
                                                }
                                              }
                                            },
                                          ]
                                        }
                                      }
                                    }
                                    readonly inCopy: {
                                      rule: {
                                        readonly kind: 'literal'
                                        readonly values: readonly ['own', 'theirs', 'both']
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['markers-left', 'still-changing']
                              }
                            }
                            readonly files: {
                              rule: {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly first: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'string'
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['brought-in']
                              }
                            }
                            readonly files: {
                              rule: {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly first: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'string'
                                      }
                                    }
                                  }
                                }
                              }
                            }
                            readonly by: {
                              readonly rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'one-of'
                                  readonly rules: readonly [
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['named']
                                          }
                                        }
                                        readonly landing: {
                                          rule: {
                                            readonly kind: 'text'
                                          }
                                        }
                                        readonly name: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['another-participant']
                                          }
                                        }
                                      }
                                    },
                                  ]
                                }
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['check-failed']
                              }
                            }
                            readonly command: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                            readonly brief: {
                              rule: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'string'
                                  },
                                  {
                                    readonly kind: 'null'
                                  },
                                ]
                              }
                            }
                            readonly said: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['unchecked']
                              }
                            }
                            readonly command: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                            readonly reason: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['settings-unreadable']
                              }
                            }
                            readonly file: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                            readonly reason: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                      ]
                    }
                  }
                  readonly timesSentBack: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                  readonly isPartly: {
                    rule: {
                      readonly kind: 'boolean'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['stopped']
                    }
                  }
                  readonly why: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: [
                                  'source-gone',
                                  'source-away',
                                  'copy-gone',
                                  'copy-away',
                                  'unsupported',
                                  'round-failed',
                                ]
                              }
                            }
                            readonly reason: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: [
                                  'not-permitted',
                                  'source-keeps-changing',
                                  'out-of-time',
                                  'round-cancelled',
                                ]
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['other-branch']
                              }
                            }
                            readonly now: {
                              rule: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'string'
                                  },
                                  {
                                    readonly kind: 'null'
                                  },
                                ]
                              }
                            }
                            readonly was: {
                              rule: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'string'
                                  },
                                  {
                                    readonly kind: 'null'
                                  },
                                ]
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['under-way']
                              }
                            }
                            readonly what: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['cannot-write', 'copy-cannot-take']
                              }
                            }
                            readonly count: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                            readonly files: {
                              rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'object'
                                  readonly fields: {
                                    readonly path: {
                                      rule: {
                                        readonly kind: 'string'
                                      }
                                    }
                                    readonly why: {
                                      rule: {
                                        readonly kind: 'literal'
                                        readonly values: readonly [
                                          'link',
                                          'in-the-way',
                                          'too-large',
                                          'read-only',
                                          'shared',
                                          'file-system',
                                          'not-allowed',
                                          'changing',
                                        ]
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['no-room']
                              }
                            }
                            readonly missingBytes: {
                              rule: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'count'
                                  },
                                  {
                                    readonly kind: 'null'
                                  },
                                ]
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['given-up']
                              }
                            }
                            readonly rework: {
                              rule: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['clashing']
                                        }
                                      }
                                      readonly count: {
                                        rule: {
                                          readonly kind: 'count'
                                        }
                                      }
                                      readonly clashes: {
                                        rule: {
                                          readonly kind: 'array'
                                          readonly item: {
                                            readonly kind: 'object'
                                            readonly fields: {
                                              readonly path: {
                                                rule: {
                                                  readonly kind: 'string'
                                                }
                                              }
                                              readonly how: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: readonly [
                                                    'same-lines',
                                                    'gone-and-changed',
                                                    'whole-file',
                                                    'file-and-directory',
                                                  ]
                                                }
                                              }
                                              readonly lines: {
                                                rule: {
                                                  readonly kind: 'array'
                                                  readonly item: {
                                                    readonly kind: 'count'
                                                  }
                                                }
                                              }
                                              readonly with: {
                                                readonly rule: {
                                                  readonly kind: 'array'
                                                  readonly item: {
                                                    readonly kind: 'one-of'
                                                    readonly rules: readonly [
                                                      {
                                                        readonly kind: 'object'
                                                        readonly fields: {
                                                          readonly kind: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: ['named']
                                                            }
                                                          }
                                                          readonly landing: {
                                                            rule: {
                                                              readonly kind: 'text'
                                                            }
                                                          }
                                                          readonly name: {
                                                            rule: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                        }
                                                      },
                                                      {
                                                        readonly kind: 'object'
                                                        readonly fields: {
                                                          readonly kind: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: [
                                                                'another-participant',
                                                              ]
                                                            }
                                                          }
                                                        }
                                                      },
                                                    ]
                                                  }
                                                }
                                              }
                                              readonly inCopy: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: readonly [
                                                    'own',
                                                    'theirs',
                                                    'both',
                                                  ]
                                                }
                                              }
                                            }
                                          }
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['markers-left', 'still-changing']
                                        }
                                      }
                                      readonly files: {
                                        rule: {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly count: {
                                              rule: {
                                                readonly kind: 'count'
                                              }
                                            }
                                            readonly first: {
                                              rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'string'
                                                }
                                              }
                                            }
                                          }
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['brought-in']
                                        }
                                      }
                                      readonly files: {
                                        rule: {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly count: {
                                              rule: {
                                                readonly kind: 'count'
                                              }
                                            }
                                            readonly first: {
                                              rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'string'
                                                }
                                              }
                                            }
                                          }
                                        }
                                      }
                                      readonly by: {
                                        readonly rule: {
                                          readonly kind: 'array'
                                          readonly item: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['named']
                                                    }
                                                  }
                                                  readonly landing: {
                                                    rule: {
                                                      readonly kind: 'text'
                                                    }
                                                  }
                                                  readonly name: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['another-participant']
                                                    }
                                                  }
                                                }
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['check-failed']
                                        }
                                      }
                                      readonly command: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                      readonly brief: {
                                        rule: {
                                          readonly kind: 'one-of'
                                          readonly rules: readonly [
                                            {
                                              readonly kind: 'string'
                                            },
                                            {
                                              readonly kind: 'null'
                                            },
                                          ]
                                        }
                                      }
                                      readonly said: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['unchecked']
                                        }
                                      }
                                      readonly command: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                      readonly reason: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['settings-unreadable']
                                        }
                                      }
                                      readonly file: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                      readonly reason: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                    }
                                  },
                                ]
                              }
                            }
                          }
                        },
                      ]
                    }
                  }
                  readonly isPartly: {
                    rule: {
                      readonly kind: 'boolean'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['done']
                    }
                  }
                  readonly landed: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly landing: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                            readonly isOut: {
                              rule: {
                                readonly kind: 'boolean'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['closed']
                    }
                  }
                  readonly as: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly why: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['all-landed']
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly why: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['discarded']
                              }
                            }
                            readonly repositoriesNotKept: {
                              rule: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly count: {
                                        rule: {
                                          readonly kind: 'count'
                                        }
                                      }
                                      readonly first: {
                                        rule: {
                                          readonly kind: 'array'
                                          readonly item: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'null'
                                  },
                                ]
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly why: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['not-built']
                              }
                            }
                            readonly reason: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                      ]
                    }
                  }
                  readonly landed: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly landing: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                            readonly isOut: {
                              rule: {
                                readonly kind: 'boolean'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly keptUntilMs: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                }
              },
            ]
          }
        }
        readonly session: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly session: {
                    rule: {
                      readonly kind: 'text'
                    }
                  }
                  readonly dispatchedBy: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'text'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly callId: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'text'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly isArchived: {
                    rule: {
                      readonly kind: 'boolean'
                    }
                  }
                }
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
        readonly marks: {
          rule: {
            readonly kind: 'array'
            readonly item: {
              readonly kind: 'one-of'
              readonly rules: readonly [
                {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly kind: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: ['took']
                      }
                    }
                    readonly atMs: {
                      rule: {
                        readonly kind: 'count'
                      }
                    }
                    readonly files: {
                      rule: {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly count: {
                            rule: {
                              readonly kind: 'count'
                            }
                          }
                          readonly first: {
                            rule: {
                              readonly kind: 'array'
                              readonly item: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        }
                      }
                    }
                    readonly by: {
                      readonly rule: {
                        readonly kind: 'array'
                        readonly item: {
                          readonly kind: 'one-of'
                          readonly rules: readonly [
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['named']
                                  }
                                }
                                readonly landing: {
                                  rule: {
                                    readonly kind: 'text'
                                  }
                                }
                                readonly name: {
                                  rule: {
                                    readonly kind: 'string'
                                  }
                                }
                              }
                            },
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['another-participant']
                                  }
                                }
                              }
                            },
                          ]
                        }
                      }
                    }
                    readonly notTaken: {
                      rule: {
                        readonly kind: 'array'
                        readonly item: {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly path: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                            readonly how: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: readonly [
                                  'same-lines',
                                  'gone-and-changed',
                                  'whole-file',
                                  'file-and-directory',
                                ]
                              }
                            }
                            readonly lines: {
                              rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'count'
                                }
                              }
                            }
                            readonly with: {
                              readonly rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'one-of'
                                  readonly rules: readonly [
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['named']
                                          }
                                        }
                                        readonly landing: {
                                          rule: {
                                            readonly kind: 'text'
                                          }
                                        }
                                        readonly name: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['another-participant']
                                          }
                                        }
                                      }
                                    },
                                  ]
                                }
                              }
                            }
                            readonly inCopy: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: readonly ['own', 'theirs', 'both']
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                },
                {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly kind: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: ['sent-back']
                      }
                    }
                    readonly atMs: {
                      rule: {
                        readonly kind: 'count'
                      }
                    }
                    readonly why: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: readonly [
                          'clashing',
                          'markers-left',
                          'still-changing',
                          'brought-in',
                          'check-failed',
                          'unchecked',
                          'settings-unreadable',
                        ]
                      }
                    }
                  }
                },
                {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly kind: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: ['landed']
                      }
                    }
                    readonly atMs: {
                      rule: {
                        readonly kind: 'count'
                      }
                    }
                    readonly landing: {
                      rule: {
                        readonly kind: 'text'
                      }
                    }
                  }
                },
              ]
            }
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly copy: {
          readonly rule: {
            readonly kind: 'text'
          }
        }
        readonly source: {
          readonly rule: {
            readonly kind: 'text'
          }
        }
        readonly startedAtMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly changedAtMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['another-participant']
          }
        }
        readonly stage: {
          rule: {
            readonly kind: 'literal'
            readonly values: readonly [
              'building',
              'working',
              'waiting',
              'taking-in',
              'checking',
              'writing',
              'rework',
              'stopped',
              'done',
              'closed',
            ]
          }
        }
        readonly keptUntilMs: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'count'
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
        readonly mayDiscard: {
          rule: {
            readonly kind: 'boolean'
          }
        }
      }
    },
  ]
}
declare const place: {
  readonly kind: 'object'
  readonly fields: {
    readonly path: {
      rule: {
        readonly kind: 'string'
      }
    }
    readonly how: {
      rule: {
        readonly kind: 'literal'
        readonly values: readonly [
          'same-lines',
          'gone-and-changed',
          'whole-file',
          'file-and-directory',
        ]
      }
    }
    readonly with: {
      readonly rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'one-of'
          readonly rules: readonly [
            {
              readonly kind: 'object'
              readonly fields: {
                readonly kind: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: ['named']
                  }
                }
                readonly landing: {
                  rule: {
                    readonly kind: 'text'
                  }
                }
                readonly name: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
              }
            },
            {
              readonly kind: 'object'
              readonly fields: {
                readonly kind: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: ['another-participant']
                  }
                }
              }
            },
          ]
        }
      }
    }
    readonly inCopy: {
      rule: {
        readonly kind: 'literal'
        readonly values: readonly ['own', 'theirs', 'both']
      }
    }
    readonly sides: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly own: {
                rule: {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly line: {
                      rule: {
                        readonly kind: 'count'
                      }
                    }
                    readonly lines: {
                      rule: {
                        readonly kind: 'array'
                        readonly item: {
                          readonly kind: 'string'
                        }
                      }
                    }
                    readonly more: {
                      rule: {
                        readonly kind: 'count'
                      }
                    }
                  }
                }
              }
              readonly theirs: {
                rule: {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly line: {
                      rule: {
                        readonly kind: 'count'
                      }
                    }
                    readonly lines: {
                      rule: {
                        readonly kind: 'array'
                        readonly item: {
                          readonly kind: 'string'
                        }
                      }
                    }
                    readonly more: {
                      rule: {
                        readonly kind: 'count'
                      }
                    }
                  }
                }
              }
            }
          },
          {
            readonly kind: 'null'
          },
        ]
      }
    }
  }
}
export declare const copyLooked: {
  readonly kind: 'object'
  readonly fields: {
    readonly copy: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly copy: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
              readonly source: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
              readonly startedAtMs: {
                readonly rule: {
                  readonly kind: 'count'
                }
              }
              readonly changedAtMs: {
                readonly rule: {
                  readonly kind: 'count'
                }
              }
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['own']
                }
              }
              readonly name: {
                rule: {
                  readonly kind: 'string'
                }
              }
              readonly directory: {
                rule: {
                  readonly kind: 'string'
                }
              }
              readonly stage: {
                rule: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['building', 'taking-in', 'writing']
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['working']
                          }
                        }
                        readonly notYet: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'string'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['waiting']
                          }
                        }
                        readonly ahead: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['checking']
                          }
                        }
                        readonly command: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                        readonly sinceMs: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['rework']
                          }
                        }
                        readonly why: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['clashing']
                                    }
                                  }
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly clashes: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'object'
                                        readonly fields: {
                                          readonly path: {
                                            rule: {
                                              readonly kind: 'string'
                                            }
                                          }
                                          readonly how: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly [
                                                'same-lines',
                                                'gone-and-changed',
                                                'whole-file',
                                                'file-and-directory',
                                              ]
                                            }
                                          }
                                          readonly lines: {
                                            rule: {
                                              readonly kind: 'array'
                                              readonly item: {
                                                readonly kind: 'count'
                                              }
                                            }
                                          }
                                          readonly with: {
                                            readonly rule: {
                                              readonly kind: 'array'
                                              readonly item: {
                                                readonly kind: 'one-of'
                                                readonly rules: readonly [
                                                  {
                                                    readonly kind: 'object'
                                                    readonly fields: {
                                                      readonly kind: {
                                                        rule: {
                                                          readonly kind: 'literal'
                                                          readonly values: ['named']
                                                        }
                                                      }
                                                      readonly landing: {
                                                        rule: {
                                                          readonly kind: 'text'
                                                        }
                                                      }
                                                      readonly name: {
                                                        rule: {
                                                          readonly kind: 'string'
                                                        }
                                                      }
                                                    }
                                                  },
                                                  {
                                                    readonly kind: 'object'
                                                    readonly fields: {
                                                      readonly kind: {
                                                        rule: {
                                                          readonly kind: 'literal'
                                                          readonly values: ['another-participant']
                                                        }
                                                      }
                                                    }
                                                  },
                                                ]
                                              }
                                            }
                                          }
                                          readonly inCopy: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly ['own', 'theirs', 'both']
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['markers-left', 'still-changing']
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly first: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'string'
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['brought-in']
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly first: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'string'
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                  readonly by: {
                                    readonly rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'one-of'
                                        readonly rules: readonly [
                                          {
                                            readonly kind: 'object'
                                            readonly fields: {
                                              readonly kind: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: ['named']
                                                }
                                              }
                                              readonly landing: {
                                                rule: {
                                                  readonly kind: 'text'
                                                }
                                              }
                                              readonly name: {
                                                rule: {
                                                  readonly kind: 'string'
                                                }
                                              }
                                            }
                                          },
                                          {
                                            readonly kind: 'object'
                                            readonly fields: {
                                              readonly kind: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: ['another-participant']
                                                }
                                              }
                                            }
                                          },
                                        ]
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['check-failed']
                                    }
                                  }
                                  readonly command: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly brief: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                  readonly said: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['unchecked']
                                    }
                                  }
                                  readonly command: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['settings-unreadable']
                                    }
                                  }
                                  readonly file: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                        readonly timesSentBack: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly isPartly: {
                          rule: {
                            readonly kind: 'boolean'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['stopped']
                          }
                        }
                        readonly why: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'source-gone',
                                        'source-away',
                                        'copy-gone',
                                        'copy-away',
                                        'unsupported',
                                        'round-failed',
                                      ]
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'not-permitted',
                                        'source-keeps-changing',
                                        'out-of-time',
                                        'round-cancelled',
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['other-branch']
                                    }
                                  }
                                  readonly now: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                  readonly was: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['under-way']
                                    }
                                  }
                                  readonly what: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['cannot-write', 'copy-cannot-take']
                                    }
                                  }
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'object'
                                        readonly fields: {
                                          readonly path: {
                                            rule: {
                                              readonly kind: 'string'
                                            }
                                          }
                                          readonly why: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly [
                                                'link',
                                                'in-the-way',
                                                'too-large',
                                                'read-only',
                                                'shared',
                                                'file-system',
                                                'not-allowed',
                                                'changing',
                                              ]
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['no-room']
                                    }
                                  }
                                  readonly missingBytes: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'count'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['given-up']
                                    }
                                  }
                                  readonly rework: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['clashing']
                                              }
                                            }
                                            readonly count: {
                                              rule: {
                                                readonly kind: 'count'
                                              }
                                            }
                                            readonly clashes: {
                                              rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'object'
                                                  readonly fields: {
                                                    readonly path: {
                                                      rule: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                    readonly how: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'same-lines',
                                                          'gone-and-changed',
                                                          'whole-file',
                                                          'file-and-directory',
                                                        ]
                                                      }
                                                    }
                                                    readonly lines: {
                                                      rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'count'
                                                        }
                                                      }
                                                    }
                                                    readonly with: {
                                                      readonly rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'one-of'
                                                          readonly rules: readonly [
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: ['named']
                                                                  }
                                                                }
                                                                readonly landing: {
                                                                  rule: {
                                                                    readonly kind: 'text'
                                                                  }
                                                                }
                                                                readonly name: {
                                                                  rule: {
                                                                    readonly kind: 'string'
                                                                  }
                                                                }
                                                              }
                                                            },
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: [
                                                                      'another-participant',
                                                                    ]
                                                                  }
                                                                }
                                                              }
                                                            },
                                                          ]
                                                        }
                                                      }
                                                    }
                                                    readonly inCopy: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'own',
                                                          'theirs',
                                                          'both',
                                                        ]
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['markers-left', 'still-changing']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['brought-in']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                            readonly by: {
                                              readonly rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'one-of'
                                                  readonly rules: readonly [
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['named']
                                                          }
                                                        }
                                                        readonly landing: {
                                                          rule: {
                                                            readonly kind: 'text'
                                                          }
                                                        }
                                                        readonly name: {
                                                          rule: {
                                                            readonly kind: 'string'
                                                          }
                                                        }
                                                      }
                                                    },
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['another-participant']
                                                          }
                                                        }
                                                      }
                                                    },
                                                  ]
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['check-failed']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly brief: {
                                              rule: {
                                                readonly kind: 'one-of'
                                                readonly rules: readonly [
                                                  {
                                                    readonly kind: 'string'
                                                  },
                                                  {
                                                    readonly kind: 'null'
                                                  },
                                                ]
                                              }
                                            }
                                            readonly said: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['unchecked']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['settings-unreadable']
                                              }
                                            }
                                            readonly file: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                        readonly isPartly: {
                          rule: {
                            readonly kind: 'boolean'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['done']
                          }
                        }
                        readonly landed: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly landing: {
                                    rule: {
                                      readonly kind: 'text'
                                    }
                                  }
                                  readonly isOut: {
                                    rule: {
                                      readonly kind: 'boolean'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['closed']
                          }
                        }
                        readonly as: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly why: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['all-landed']
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly why: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['discarded']
                                    }
                                  }
                                  readonly repositoriesNotKept: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly count: {
                                              rule: {
                                                readonly kind: 'count'
                                              }
                                            }
                                            readonly first: {
                                              rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'string'
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly why: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['not-built']
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                        readonly landed: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly landing: {
                                    rule: {
                                      readonly kind: 'text'
                                    }
                                  }
                                  readonly isOut: {
                                    rule: {
                                      readonly kind: 'boolean'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                        readonly keptUntilMs: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                      }
                    },
                  ]
                }
              }
              readonly session: {
                rule: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly session: {
                          rule: {
                            readonly kind: 'text'
                          }
                        }
                        readonly dispatchedBy: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'text'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                        readonly callId: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'text'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                        readonly isArchived: {
                          rule: {
                            readonly kind: 'boolean'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'null'
                    },
                  ]
                }
              }
              readonly marks: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'one-of'
                    readonly rules: readonly [
                      {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly kind: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: ['took']
                            }
                          }
                          readonly atMs: {
                            rule: {
                              readonly kind: 'count'
                            }
                          }
                          readonly files: {
                            rule: {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly count: {
                                  rule: {
                                    readonly kind: 'count'
                                  }
                                }
                                readonly first: {
                                  rule: {
                                    readonly kind: 'array'
                                    readonly item: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              }
                            }
                          }
                          readonly by: {
                            readonly rule: {
                              readonly kind: 'array'
                              readonly item: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['named']
                                        }
                                      }
                                      readonly landing: {
                                        rule: {
                                          readonly kind: 'text'
                                        }
                                      }
                                      readonly name: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['another-participant']
                                        }
                                      }
                                    }
                                  },
                                ]
                              }
                            }
                          }
                          readonly notTaken: {
                            rule: {
                              readonly kind: 'array'
                              readonly item: {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly path: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly how: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: readonly [
                                        'same-lines',
                                        'gone-and-changed',
                                        'whole-file',
                                        'file-and-directory',
                                      ]
                                    }
                                  }
                                  readonly lines: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'count'
                                      }
                                    }
                                  }
                                  readonly with: {
                                    readonly rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'one-of'
                                        readonly rules: readonly [
                                          {
                                            readonly kind: 'object'
                                            readonly fields: {
                                              readonly kind: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: ['named']
                                                }
                                              }
                                              readonly landing: {
                                                rule: {
                                                  readonly kind: 'text'
                                                }
                                              }
                                              readonly name: {
                                                rule: {
                                                  readonly kind: 'string'
                                                }
                                              }
                                            }
                                          },
                                          {
                                            readonly kind: 'object'
                                            readonly fields: {
                                              readonly kind: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: ['another-participant']
                                                }
                                              }
                                            }
                                          },
                                        ]
                                      }
                                    }
                                  }
                                  readonly inCopy: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: readonly ['own', 'theirs', 'both']
                                    }
                                  }
                                }
                              }
                            }
                          }
                        }
                      },
                      {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly kind: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: ['sent-back']
                            }
                          }
                          readonly atMs: {
                            rule: {
                              readonly kind: 'count'
                            }
                          }
                          readonly why: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: readonly [
                                'clashing',
                                'markers-left',
                                'still-changing',
                                'brought-in',
                                'check-failed',
                                'unchecked',
                                'settings-unreadable',
                              ]
                            }
                          }
                        }
                      },
                      {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly kind: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: ['landed']
                            }
                          }
                          readonly atMs: {
                            rule: {
                              readonly kind: 'count'
                            }
                          }
                          readonly landing: {
                            rule: {
                              readonly kind: 'text'
                            }
                          }
                        }
                      },
                    ]
                  }
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly copy: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
              readonly source: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
              readonly startedAtMs: {
                readonly rule: {
                  readonly kind: 'count'
                }
              }
              readonly changedAtMs: {
                readonly rule: {
                  readonly kind: 'count'
                }
              }
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['another-participant']
                }
              }
              readonly stage: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: readonly [
                    'building',
                    'working',
                    'waiting',
                    'taking-in',
                    'checking',
                    'writing',
                    'rework',
                    'stopped',
                    'done',
                    'closed',
                  ]
                }
              }
              readonly keptUntilMs: {
                rule: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'count'
                    },
                    {
                      readonly kind: 'null'
                    },
                  ]
                }
              }
              readonly mayDiscard: {
                rule: {
                  readonly kind: 'boolean'
                }
              }
            }
          },
        ]
      }
    }
    readonly left: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly count: {
                readonly rule: {
                  readonly kind: 'count'
                }
              }
              readonly files: {
                readonly rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'one-of'
                    readonly rules: readonly [
                      {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly how: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: ['added', 'changed', 'removed']
                            }
                          }
                          readonly path: {
                            rule: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      },
                      {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly how: {
                            rule: {
                              readonly kind: 'literal'
                              readonly values: ['renamed']
                            }
                          }
                          readonly from: {
                            rule: {
                              readonly kind: 'string'
                            }
                          }
                          readonly path: {
                            rule: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      },
                    ]
                  }
                }
              }
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['read']
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['unread']
                }
              }
              readonly reason: {
                rule: {
                  readonly kind: 'string'
                }
              }
            }
          },
        ]
      }
    }
    readonly repositories: {
      rule: {
        readonly kind: 'object'
        readonly fields: {
          readonly count: {
            rule: {
              readonly kind: 'count'
            }
          }
          readonly first: {
            rule: {
              readonly kind: 'array'
              readonly item: {
                readonly kind: 'string'
              }
            }
          }
        }
      }
    }
    readonly places: {
      rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'object'
          readonly fields: {
            readonly path: {
              rule: {
                readonly kind: 'string'
              }
            }
            readonly how: {
              rule: {
                readonly kind: 'literal'
                readonly values: readonly [
                  'same-lines',
                  'gone-and-changed',
                  'whole-file',
                  'file-and-directory',
                ]
              }
            }
            readonly with: {
              readonly rule: {
                readonly kind: 'array'
                readonly item: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['named']
                          }
                        }
                        readonly landing: {
                          rule: {
                            readonly kind: 'text'
                          }
                        }
                        readonly name: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['another-participant']
                          }
                        }
                      }
                    },
                  ]
                }
              }
            }
            readonly inCopy: {
              rule: {
                readonly kind: 'literal'
                readonly values: readonly ['own', 'theirs', 'both']
              }
            }
            readonly sides: {
              rule: {
                readonly kind: 'one-of'
                readonly rules: readonly [
                  {
                    readonly kind: 'object'
                    readonly fields: {
                      readonly own: {
                        rule: {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly line: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                            readonly lines: {
                              rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'string'
                                }
                              }
                            }
                            readonly more: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                          }
                        }
                      }
                      readonly theirs: {
                        rule: {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly line: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                            readonly lines: {
                              rule: {
                                readonly kind: 'array'
                                readonly item: {
                                  readonly kind: 'string'
                                }
                              }
                            }
                            readonly more: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                          }
                        }
                      }
                    }
                  },
                  {
                    readonly kind: 'null'
                  },
                ]
              }
            }
          }
        }
      }
    }
  }
}
declare const landingStanding: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['in']
          }
        }
        readonly untilMs: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'count'
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
        readonly couldNot: {
          readonly rule: {
            readonly kind: 'object'
            readonly fields: {
              readonly toward: {
                readonly rule: {
                  readonly kind: 'literal'
                  readonly values: readonly ['out', 'in']
                }
              }
              readonly atMs: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly why: {
                rule: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: [
                              'source-gone',
                              'source-away',
                              'copy-gone',
                              'copy-away',
                              'unsupported',
                              'round-failed',
                            ]
                          }
                        }
                        readonly reason: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: [
                              'not-permitted',
                              'source-keeps-changing',
                              'out-of-time',
                              'round-cancelled',
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['other-branch']
                          }
                        }
                        readonly now: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'string'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                        readonly was: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'string'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['under-way']
                          }
                        }
                        readonly what: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['cannot-write', 'copy-cannot-take']
                          }
                        }
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly files: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly path: {
                                  rule: {
                                    readonly kind: 'string'
                                  }
                                }
                                readonly why: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: readonly [
                                      'link',
                                      'in-the-way',
                                      'too-large',
                                      'read-only',
                                      'shared',
                                      'file-system',
                                      'not-allowed',
                                      'changing',
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['no-room']
                          }
                        }
                        readonly missingBytes: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'count'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['given-up']
                          }
                        }
                        readonly rework: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['clashing']
                                    }
                                  }
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly clashes: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'object'
                                        readonly fields: {
                                          readonly path: {
                                            rule: {
                                              readonly kind: 'string'
                                            }
                                          }
                                          readonly how: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly [
                                                'same-lines',
                                                'gone-and-changed',
                                                'whole-file',
                                                'file-and-directory',
                                              ]
                                            }
                                          }
                                          readonly lines: {
                                            rule: {
                                              readonly kind: 'array'
                                              readonly item: {
                                                readonly kind: 'count'
                                              }
                                            }
                                          }
                                          readonly with: {
                                            readonly rule: {
                                              readonly kind: 'array'
                                              readonly item: {
                                                readonly kind: 'one-of'
                                                readonly rules: readonly [
                                                  {
                                                    readonly kind: 'object'
                                                    readonly fields: {
                                                      readonly kind: {
                                                        rule: {
                                                          readonly kind: 'literal'
                                                          readonly values: ['named']
                                                        }
                                                      }
                                                      readonly landing: {
                                                        rule: {
                                                          readonly kind: 'text'
                                                        }
                                                      }
                                                      readonly name: {
                                                        rule: {
                                                          readonly kind: 'string'
                                                        }
                                                      }
                                                    }
                                                  },
                                                  {
                                                    readonly kind: 'object'
                                                    readonly fields: {
                                                      readonly kind: {
                                                        rule: {
                                                          readonly kind: 'literal'
                                                          readonly values: ['another-participant']
                                                        }
                                                      }
                                                    }
                                                  },
                                                ]
                                              }
                                            }
                                          }
                                          readonly inCopy: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly ['own', 'theirs', 'both']
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['markers-left', 'still-changing']
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly first: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'string'
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['brought-in']
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly first: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'string'
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                  readonly by: {
                                    readonly rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'one-of'
                                        readonly rules: readonly [
                                          {
                                            readonly kind: 'object'
                                            readonly fields: {
                                              readonly kind: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: ['named']
                                                }
                                              }
                                              readonly landing: {
                                                rule: {
                                                  readonly kind: 'text'
                                                }
                                              }
                                              readonly name: {
                                                rule: {
                                                  readonly kind: 'string'
                                                }
                                              }
                                            }
                                          },
                                          {
                                            readonly kind: 'object'
                                            readonly fields: {
                                              readonly kind: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: ['another-participant']
                                                }
                                              }
                                            }
                                          },
                                        ]
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['check-failed']
                                    }
                                  }
                                  readonly command: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly brief: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                  readonly said: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['unchecked']
                                    }
                                  }
                                  readonly command: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['settings-unreadable']
                                    }
                                  }
                                  readonly file: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                      }
                    },
                  ]
                }
              }
            }
          }
          readonly optional: true
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['out']
          }
        }
        readonly atMs: {
          rule: {
            readonly kind: 'count'
          }
        }
        readonly untilMs: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'count'
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
        readonly couldNot: {
          readonly rule: {
            readonly kind: 'object'
            readonly fields: {
              readonly toward: {
                readonly rule: {
                  readonly kind: 'literal'
                  readonly values: readonly ['out', 'in']
                }
              }
              readonly atMs: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly why: {
                rule: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: [
                              'source-gone',
                              'source-away',
                              'copy-gone',
                              'copy-away',
                              'unsupported',
                              'round-failed',
                            ]
                          }
                        }
                        readonly reason: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: [
                              'not-permitted',
                              'source-keeps-changing',
                              'out-of-time',
                              'round-cancelled',
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['other-branch']
                          }
                        }
                        readonly now: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'string'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                        readonly was: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'string'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['under-way']
                          }
                        }
                        readonly what: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['cannot-write', 'copy-cannot-take']
                          }
                        }
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly files: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly path: {
                                  rule: {
                                    readonly kind: 'string'
                                  }
                                }
                                readonly why: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: readonly [
                                      'link',
                                      'in-the-way',
                                      'too-large',
                                      'read-only',
                                      'shared',
                                      'file-system',
                                      'not-allowed',
                                      'changing',
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['no-room']
                          }
                        }
                        readonly missingBytes: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'count'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['given-up']
                          }
                        }
                        readonly rework: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['clashing']
                                    }
                                  }
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly clashes: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'object'
                                        readonly fields: {
                                          readonly path: {
                                            rule: {
                                              readonly kind: 'string'
                                            }
                                          }
                                          readonly how: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly [
                                                'same-lines',
                                                'gone-and-changed',
                                                'whole-file',
                                                'file-and-directory',
                                              ]
                                            }
                                          }
                                          readonly lines: {
                                            rule: {
                                              readonly kind: 'array'
                                              readonly item: {
                                                readonly kind: 'count'
                                              }
                                            }
                                          }
                                          readonly with: {
                                            readonly rule: {
                                              readonly kind: 'array'
                                              readonly item: {
                                                readonly kind: 'one-of'
                                                readonly rules: readonly [
                                                  {
                                                    readonly kind: 'object'
                                                    readonly fields: {
                                                      readonly kind: {
                                                        rule: {
                                                          readonly kind: 'literal'
                                                          readonly values: ['named']
                                                        }
                                                      }
                                                      readonly landing: {
                                                        rule: {
                                                          readonly kind: 'text'
                                                        }
                                                      }
                                                      readonly name: {
                                                        rule: {
                                                          readonly kind: 'string'
                                                        }
                                                      }
                                                    }
                                                  },
                                                  {
                                                    readonly kind: 'object'
                                                    readonly fields: {
                                                      readonly kind: {
                                                        rule: {
                                                          readonly kind: 'literal'
                                                          readonly values: ['another-participant']
                                                        }
                                                      }
                                                    }
                                                  },
                                                ]
                                              }
                                            }
                                          }
                                          readonly inCopy: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly ['own', 'theirs', 'both']
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['markers-left', 'still-changing']
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly first: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'string'
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['brought-in']
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly first: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'string'
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                  readonly by: {
                                    readonly rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'one-of'
                                        readonly rules: readonly [
                                          {
                                            readonly kind: 'object'
                                            readonly fields: {
                                              readonly kind: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: ['named']
                                                }
                                              }
                                              readonly landing: {
                                                rule: {
                                                  readonly kind: 'text'
                                                }
                                              }
                                              readonly name: {
                                                rule: {
                                                  readonly kind: 'string'
                                                }
                                              }
                                            }
                                          },
                                          {
                                            readonly kind: 'object'
                                            readonly fields: {
                                              readonly kind: {
                                                rule: {
                                                  readonly kind: 'literal'
                                                  readonly values: ['another-participant']
                                                }
                                              }
                                            }
                                          },
                                        ]
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['check-failed']
                                    }
                                  }
                                  readonly command: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly brief: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                  readonly said: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['unchecked']
                                    }
                                  }
                                  readonly command: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['settings-unreadable']
                                    }
                                  }
                                  readonly file: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                      }
                    },
                  ]
                }
              }
            }
          }
          readonly optional: true
        }
        readonly notThere: {
          readonly rule: {
            readonly kind: 'object'
            readonly fields: {
              readonly count: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly first: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'string'
                  }
                }
              }
            }
          }
          readonly optional: true
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['going']
          }
        }
        readonly toward: {
          readonly rule: {
            readonly kind: 'literal'
            readonly values: readonly ['out', 'in']
          }
        }
        readonly waitsFor: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'one-of'
                readonly rules: readonly [
                  {
                    readonly kind: 'object'
                    readonly fields: {
                      readonly kind: {
                        rule: {
                          readonly kind: 'literal'
                          readonly values: ['named']
                        }
                      }
                      readonly landing: {
                        rule: {
                          readonly kind: 'text'
                        }
                      }
                      readonly name: {
                        rule: {
                          readonly kind: 'string'
                        }
                      }
                    }
                  },
                  {
                    readonly kind: 'object'
                    readonly fields: {
                      readonly kind: {
                        rule: {
                          readonly kind: 'literal'
                          readonly values: ['another-participant']
                        }
                      }
                    }
                  },
                ]
              },
              {
                readonly kind: 'null'
              },
            ]
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['entangled']
          }
        }
        readonly toward: {
          readonly rule: {
            readonly kind: 'literal'
            readonly values: readonly ['out', 'in']
          }
        }
        readonly with: {
          readonly rule: {
            readonly kind: 'array'
            readonly item: {
              readonly kind: 'one-of'
              readonly rules: readonly [
                {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly kind: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: ['named']
                      }
                    }
                    readonly landing: {
                      rule: {
                        readonly kind: 'text'
                      }
                    }
                    readonly name: {
                      rule: {
                        readonly kind: 'string'
                      }
                    }
                  }
                },
                {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly kind: {
                      rule: {
                        readonly kind: 'literal'
                        readonly values: ['another-participant']
                      }
                    }
                  }
                },
              ]
            }
          }
        }
        readonly places: {
          rule: {
            readonly kind: 'array'
            readonly item: {
              readonly kind: 'object'
              readonly fields: {
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
                readonly lines: {
                  rule: {
                    readonly kind: 'array'
                    readonly item: {
                      readonly kind: 'count'
                    }
                  }
                }
              }
            }
          }
        }
        readonly moved: {
          rule: {
            readonly kind: 'object'
            readonly fields: {
              readonly count: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly first: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'string'
                  }
                }
              }
            }
          }
        }
        readonly sorting: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['asked']
                    }
                  }
                  readonly session: {
                    rule: {
                      readonly kind: 'text'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['nobody']
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['sorted']
                    }
                  }
                  readonly session: {
                    rule: {
                      readonly kind: 'text'
                    }
                  }
                  readonly atMs: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                  readonly landing: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'text'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['not-sorted']
                    }
                  }
                  readonly session: {
                    rule: {
                      readonly kind: 'text'
                    }
                  }
                  readonly reason: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
            ]
          }
        }
      }
    },
  ]
}
export declare const landing: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly landing: {
          readonly rule: {
            readonly kind: 'text'
          }
        }
        readonly source: {
          readonly rule: {
            readonly kind: 'text'
          }
        }
        readonly atMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly files: {
          readonly rule: {
            readonly kind: 'object'
            readonly fields: {
              readonly count: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly first: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'string'
                  }
                }
              }
            }
          }
        }
        readonly isPartly: {
          readonly rule: {
            readonly kind: 'boolean'
          }
        }
        readonly standing: {
          readonly rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['in']
                    }
                  }
                  readonly untilMs: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'count'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly couldNot: {
                    readonly rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly toward: {
                          readonly rule: {
                            readonly kind: 'literal'
                            readonly values: readonly ['out', 'in']
                          }
                        }
                        readonly atMs: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly why: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'source-gone',
                                        'source-away',
                                        'copy-gone',
                                        'copy-away',
                                        'unsupported',
                                        'round-failed',
                                      ]
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'not-permitted',
                                        'source-keeps-changing',
                                        'out-of-time',
                                        'round-cancelled',
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['other-branch']
                                    }
                                  }
                                  readonly now: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                  readonly was: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['under-way']
                                    }
                                  }
                                  readonly what: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['cannot-write', 'copy-cannot-take']
                                    }
                                  }
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'object'
                                        readonly fields: {
                                          readonly path: {
                                            rule: {
                                              readonly kind: 'string'
                                            }
                                          }
                                          readonly why: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly [
                                                'link',
                                                'in-the-way',
                                                'too-large',
                                                'read-only',
                                                'shared',
                                                'file-system',
                                                'not-allowed',
                                                'changing',
                                              ]
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['no-room']
                                    }
                                  }
                                  readonly missingBytes: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'count'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['given-up']
                                    }
                                  }
                                  readonly rework: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['clashing']
                                              }
                                            }
                                            readonly count: {
                                              rule: {
                                                readonly kind: 'count'
                                              }
                                            }
                                            readonly clashes: {
                                              rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'object'
                                                  readonly fields: {
                                                    readonly path: {
                                                      rule: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                    readonly how: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'same-lines',
                                                          'gone-and-changed',
                                                          'whole-file',
                                                          'file-and-directory',
                                                        ]
                                                      }
                                                    }
                                                    readonly lines: {
                                                      rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'count'
                                                        }
                                                      }
                                                    }
                                                    readonly with: {
                                                      readonly rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'one-of'
                                                          readonly rules: readonly [
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: ['named']
                                                                  }
                                                                }
                                                                readonly landing: {
                                                                  rule: {
                                                                    readonly kind: 'text'
                                                                  }
                                                                }
                                                                readonly name: {
                                                                  rule: {
                                                                    readonly kind: 'string'
                                                                  }
                                                                }
                                                              }
                                                            },
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: [
                                                                      'another-participant',
                                                                    ]
                                                                  }
                                                                }
                                                              }
                                                            },
                                                          ]
                                                        }
                                                      }
                                                    }
                                                    readonly inCopy: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'own',
                                                          'theirs',
                                                          'both',
                                                        ]
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['markers-left', 'still-changing']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['brought-in']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                            readonly by: {
                                              readonly rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'one-of'
                                                  readonly rules: readonly [
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['named']
                                                          }
                                                        }
                                                        readonly landing: {
                                                          rule: {
                                                            readonly kind: 'text'
                                                          }
                                                        }
                                                        readonly name: {
                                                          rule: {
                                                            readonly kind: 'string'
                                                          }
                                                        }
                                                      }
                                                    },
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['another-participant']
                                                          }
                                                        }
                                                      }
                                                    },
                                                  ]
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['check-failed']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly brief: {
                                              rule: {
                                                readonly kind: 'one-of'
                                                readonly rules: readonly [
                                                  {
                                                    readonly kind: 'string'
                                                  },
                                                  {
                                                    readonly kind: 'null'
                                                  },
                                                ]
                                              }
                                            }
                                            readonly said: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['unchecked']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['settings-unreadable']
                                              }
                                            }
                                            readonly file: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                      }
                    }
                    readonly optional: true
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['out']
                    }
                  }
                  readonly atMs: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                  readonly untilMs: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'count'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly couldNot: {
                    readonly rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly toward: {
                          readonly rule: {
                            readonly kind: 'literal'
                            readonly values: readonly ['out', 'in']
                          }
                        }
                        readonly atMs: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly why: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'source-gone',
                                        'source-away',
                                        'copy-gone',
                                        'copy-away',
                                        'unsupported',
                                        'round-failed',
                                      ]
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'not-permitted',
                                        'source-keeps-changing',
                                        'out-of-time',
                                        'round-cancelled',
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['other-branch']
                                    }
                                  }
                                  readonly now: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                  readonly was: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['under-way']
                                    }
                                  }
                                  readonly what: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['cannot-write', 'copy-cannot-take']
                                    }
                                  }
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'object'
                                        readonly fields: {
                                          readonly path: {
                                            rule: {
                                              readonly kind: 'string'
                                            }
                                          }
                                          readonly why: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly [
                                                'link',
                                                'in-the-way',
                                                'too-large',
                                                'read-only',
                                                'shared',
                                                'file-system',
                                                'not-allowed',
                                                'changing',
                                              ]
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['no-room']
                                    }
                                  }
                                  readonly missingBytes: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'count'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['given-up']
                                    }
                                  }
                                  readonly rework: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['clashing']
                                              }
                                            }
                                            readonly count: {
                                              rule: {
                                                readonly kind: 'count'
                                              }
                                            }
                                            readonly clashes: {
                                              rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'object'
                                                  readonly fields: {
                                                    readonly path: {
                                                      rule: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                    readonly how: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'same-lines',
                                                          'gone-and-changed',
                                                          'whole-file',
                                                          'file-and-directory',
                                                        ]
                                                      }
                                                    }
                                                    readonly lines: {
                                                      rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'count'
                                                        }
                                                      }
                                                    }
                                                    readonly with: {
                                                      readonly rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'one-of'
                                                          readonly rules: readonly [
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: ['named']
                                                                  }
                                                                }
                                                                readonly landing: {
                                                                  rule: {
                                                                    readonly kind: 'text'
                                                                  }
                                                                }
                                                                readonly name: {
                                                                  rule: {
                                                                    readonly kind: 'string'
                                                                  }
                                                                }
                                                              }
                                                            },
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: [
                                                                      'another-participant',
                                                                    ]
                                                                  }
                                                                }
                                                              }
                                                            },
                                                          ]
                                                        }
                                                      }
                                                    }
                                                    readonly inCopy: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'own',
                                                          'theirs',
                                                          'both',
                                                        ]
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['markers-left', 'still-changing']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['brought-in']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                            readonly by: {
                                              readonly rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'one-of'
                                                  readonly rules: readonly [
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['named']
                                                          }
                                                        }
                                                        readonly landing: {
                                                          rule: {
                                                            readonly kind: 'text'
                                                          }
                                                        }
                                                        readonly name: {
                                                          rule: {
                                                            readonly kind: 'string'
                                                          }
                                                        }
                                                      }
                                                    },
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['another-participant']
                                                          }
                                                        }
                                                      }
                                                    },
                                                  ]
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['check-failed']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly brief: {
                                              rule: {
                                                readonly kind: 'one-of'
                                                readonly rules: readonly [
                                                  {
                                                    readonly kind: 'string'
                                                  },
                                                  {
                                                    readonly kind: 'null'
                                                  },
                                                ]
                                              }
                                            }
                                            readonly said: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['unchecked']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['settings-unreadable']
                                              }
                                            }
                                            readonly file: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                      }
                    }
                    readonly optional: true
                  }
                  readonly notThere: {
                    readonly rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly first: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      }
                    }
                    readonly optional: true
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['going']
                    }
                  }
                  readonly toward: {
                    readonly rule: {
                      readonly kind: 'literal'
                      readonly values: readonly ['out', 'in']
                    }
                  }
                  readonly waitsFor: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'one-of'
                          readonly rules: readonly [
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['named']
                                  }
                                }
                                readonly landing: {
                                  rule: {
                                    readonly kind: 'text'
                                  }
                                }
                                readonly name: {
                                  rule: {
                                    readonly kind: 'string'
                                  }
                                }
                              }
                            },
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['another-participant']
                                  }
                                }
                              }
                            },
                          ]
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['entangled']
                    }
                  }
                  readonly toward: {
                    readonly rule: {
                      readonly kind: 'literal'
                      readonly values: readonly ['out', 'in']
                    }
                  }
                  readonly with: {
                    readonly rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'one-of'
                        readonly rules: readonly [
                          {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly kind: {
                                rule: {
                                  readonly kind: 'literal'
                                  readonly values: ['named']
                                }
                              }
                              readonly landing: {
                                rule: {
                                  readonly kind: 'text'
                                }
                              }
                              readonly name: {
                                rule: {
                                  readonly kind: 'string'
                                }
                              }
                            }
                          },
                          {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly kind: {
                                rule: {
                                  readonly kind: 'literal'
                                  readonly values: ['another-participant']
                                }
                              }
                            }
                          },
                        ]
                      }
                    }
                  }
                  readonly places: {
                    rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly path: {
                            rule: {
                              readonly kind: 'string'
                            }
                          }
                          readonly lines: {
                            rule: {
                              readonly kind: 'array'
                              readonly item: {
                                readonly kind: 'count'
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                  readonly moved: {
                    rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly first: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      }
                    }
                  }
                  readonly sorting: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['asked']
                              }
                            }
                            readonly session: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['nobody']
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['sorted']
                              }
                            }
                            readonly session: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                            readonly atMs: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                            readonly landing: {
                              rule: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'text'
                                  },
                                  {
                                    readonly kind: 'null'
                                  },
                                ]
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['not-sorted']
                              }
                            }
                            readonly session: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                            readonly reason: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                      ]
                    }
                  }
                }
              },
            ]
          }
        }
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['own']
          }
        }
        readonly copy: {
          rule: {
            readonly kind: 'text'
          }
        }
        readonly name: {
          rule: {
            readonly kind: 'string'
          }
        }
        readonly about: {
          rule: {
            readonly kind: 'string'
          }
        }
        readonly checked: {
          rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['passed']
                    }
                  }
                  readonly command: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['no-check']
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['unchecked']
                    }
                  }
                  readonly reason: {
                    rule: {
                      readonly kind: 'string'
                    }
                  }
                }
              },
            ]
          }
        }
        readonly commits: {
          rule: {
            readonly kind: 'count'
          }
        }
        readonly aside: {
          rule: {
            readonly kind: 'array'
            readonly item: {
              readonly kind: 'object'
              readonly fields: {
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
                readonly overwritten: {
                  rule: {
                    readonly kind: 'text'
                  }
                }
              }
            }
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly landing: {
          readonly rule: {
            readonly kind: 'text'
          }
        }
        readonly source: {
          readonly rule: {
            readonly kind: 'text'
          }
        }
        readonly atMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly files: {
          readonly rule: {
            readonly kind: 'object'
            readonly fields: {
              readonly count: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly first: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'string'
                  }
                }
              }
            }
          }
        }
        readonly isPartly: {
          readonly rule: {
            readonly kind: 'boolean'
          }
        }
        readonly standing: {
          readonly rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['in']
                    }
                  }
                  readonly untilMs: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'count'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly couldNot: {
                    readonly rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly toward: {
                          readonly rule: {
                            readonly kind: 'literal'
                            readonly values: readonly ['out', 'in']
                          }
                        }
                        readonly atMs: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly why: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'source-gone',
                                        'source-away',
                                        'copy-gone',
                                        'copy-away',
                                        'unsupported',
                                        'round-failed',
                                      ]
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'not-permitted',
                                        'source-keeps-changing',
                                        'out-of-time',
                                        'round-cancelled',
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['other-branch']
                                    }
                                  }
                                  readonly now: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                  readonly was: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['under-way']
                                    }
                                  }
                                  readonly what: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['cannot-write', 'copy-cannot-take']
                                    }
                                  }
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'object'
                                        readonly fields: {
                                          readonly path: {
                                            rule: {
                                              readonly kind: 'string'
                                            }
                                          }
                                          readonly why: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly [
                                                'link',
                                                'in-the-way',
                                                'too-large',
                                                'read-only',
                                                'shared',
                                                'file-system',
                                                'not-allowed',
                                                'changing',
                                              ]
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['no-room']
                                    }
                                  }
                                  readonly missingBytes: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'count'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['given-up']
                                    }
                                  }
                                  readonly rework: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['clashing']
                                              }
                                            }
                                            readonly count: {
                                              rule: {
                                                readonly kind: 'count'
                                              }
                                            }
                                            readonly clashes: {
                                              rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'object'
                                                  readonly fields: {
                                                    readonly path: {
                                                      rule: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                    readonly how: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'same-lines',
                                                          'gone-and-changed',
                                                          'whole-file',
                                                          'file-and-directory',
                                                        ]
                                                      }
                                                    }
                                                    readonly lines: {
                                                      rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'count'
                                                        }
                                                      }
                                                    }
                                                    readonly with: {
                                                      readonly rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'one-of'
                                                          readonly rules: readonly [
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: ['named']
                                                                  }
                                                                }
                                                                readonly landing: {
                                                                  rule: {
                                                                    readonly kind: 'text'
                                                                  }
                                                                }
                                                                readonly name: {
                                                                  rule: {
                                                                    readonly kind: 'string'
                                                                  }
                                                                }
                                                              }
                                                            },
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: [
                                                                      'another-participant',
                                                                    ]
                                                                  }
                                                                }
                                                              }
                                                            },
                                                          ]
                                                        }
                                                      }
                                                    }
                                                    readonly inCopy: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'own',
                                                          'theirs',
                                                          'both',
                                                        ]
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['markers-left', 'still-changing']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['brought-in']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                            readonly by: {
                                              readonly rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'one-of'
                                                  readonly rules: readonly [
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['named']
                                                          }
                                                        }
                                                        readonly landing: {
                                                          rule: {
                                                            readonly kind: 'text'
                                                          }
                                                        }
                                                        readonly name: {
                                                          rule: {
                                                            readonly kind: 'string'
                                                          }
                                                        }
                                                      }
                                                    },
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['another-participant']
                                                          }
                                                        }
                                                      }
                                                    },
                                                  ]
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['check-failed']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly brief: {
                                              rule: {
                                                readonly kind: 'one-of'
                                                readonly rules: readonly [
                                                  {
                                                    readonly kind: 'string'
                                                  },
                                                  {
                                                    readonly kind: 'null'
                                                  },
                                                ]
                                              }
                                            }
                                            readonly said: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['unchecked']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['settings-unreadable']
                                              }
                                            }
                                            readonly file: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                      }
                    }
                    readonly optional: true
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['out']
                    }
                  }
                  readonly atMs: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                  readonly untilMs: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'count'
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                  readonly couldNot: {
                    readonly rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly toward: {
                          readonly rule: {
                            readonly kind: 'literal'
                            readonly values: readonly ['out', 'in']
                          }
                        }
                        readonly atMs: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly why: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'source-gone',
                                        'source-away',
                                        'copy-gone',
                                        'copy-away',
                                        'unsupported',
                                        'round-failed',
                                      ]
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: [
                                        'not-permitted',
                                        'source-keeps-changing',
                                        'out-of-time',
                                        'round-cancelled',
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['other-branch']
                                    }
                                  }
                                  readonly now: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                  readonly was: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'string'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['under-way']
                                    }
                                  }
                                  readonly what: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['cannot-write', 'copy-cannot-take']
                                    }
                                  }
                                  readonly count: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly files: {
                                    rule: {
                                      readonly kind: 'array'
                                      readonly item: {
                                        readonly kind: 'object'
                                        readonly fields: {
                                          readonly path: {
                                            rule: {
                                              readonly kind: 'string'
                                            }
                                          }
                                          readonly why: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly [
                                                'link',
                                                'in-the-way',
                                                'too-large',
                                                'read-only',
                                                'shared',
                                                'file-system',
                                                'not-allowed',
                                                'changing',
                                              ]
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['no-room']
                                    }
                                  }
                                  readonly missingBytes: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'count'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['given-up']
                                    }
                                  }
                                  readonly rework: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['clashing']
                                              }
                                            }
                                            readonly count: {
                                              rule: {
                                                readonly kind: 'count'
                                              }
                                            }
                                            readonly clashes: {
                                              rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'object'
                                                  readonly fields: {
                                                    readonly path: {
                                                      rule: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                    readonly how: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'same-lines',
                                                          'gone-and-changed',
                                                          'whole-file',
                                                          'file-and-directory',
                                                        ]
                                                      }
                                                    }
                                                    readonly lines: {
                                                      rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'count'
                                                        }
                                                      }
                                                    }
                                                    readonly with: {
                                                      readonly rule: {
                                                        readonly kind: 'array'
                                                        readonly item: {
                                                          readonly kind: 'one-of'
                                                          readonly rules: readonly [
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: ['named']
                                                                  }
                                                                }
                                                                readonly landing: {
                                                                  rule: {
                                                                    readonly kind: 'text'
                                                                  }
                                                                }
                                                                readonly name: {
                                                                  rule: {
                                                                    readonly kind: 'string'
                                                                  }
                                                                }
                                                              }
                                                            },
                                                            {
                                                              readonly kind: 'object'
                                                              readonly fields: {
                                                                readonly kind: {
                                                                  rule: {
                                                                    readonly kind: 'literal'
                                                                    readonly values: [
                                                                      'another-participant',
                                                                    ]
                                                                  }
                                                                }
                                                              }
                                                            },
                                                          ]
                                                        }
                                                      }
                                                    }
                                                    readonly inCopy: {
                                                      rule: {
                                                        readonly kind: 'literal'
                                                        readonly values: readonly [
                                                          'own',
                                                          'theirs',
                                                          'both',
                                                        ]
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['markers-left', 'still-changing']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['brought-in']
                                              }
                                            }
                                            readonly files: {
                                              rule: {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly first: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'string'
                                                      }
                                                    }
                                                  }
                                                }
                                              }
                                            }
                                            readonly by: {
                                              readonly rule: {
                                                readonly kind: 'array'
                                                readonly item: {
                                                  readonly kind: 'one-of'
                                                  readonly rules: readonly [
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['named']
                                                          }
                                                        }
                                                        readonly landing: {
                                                          rule: {
                                                            readonly kind: 'text'
                                                          }
                                                        }
                                                        readonly name: {
                                                          rule: {
                                                            readonly kind: 'string'
                                                          }
                                                        }
                                                      }
                                                    },
                                                    {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly kind: {
                                                          rule: {
                                                            readonly kind: 'literal'
                                                            readonly values: ['another-participant']
                                                          }
                                                        }
                                                      }
                                                    },
                                                  ]
                                                }
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['check-failed']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly brief: {
                                              rule: {
                                                readonly kind: 'one-of'
                                                readonly rules: readonly [
                                                  {
                                                    readonly kind: 'string'
                                                  },
                                                  {
                                                    readonly kind: 'null'
                                                  },
                                                ]
                                              }
                                            }
                                            readonly said: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['unchecked']
                                              }
                                            }
                                            readonly command: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                        {
                                          readonly kind: 'object'
                                          readonly fields: {
                                            readonly kind: {
                                              rule: {
                                                readonly kind: 'literal'
                                                readonly values: ['settings-unreadable']
                                              }
                                            }
                                            readonly file: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                            readonly reason: {
                                              rule: {
                                                readonly kind: 'string'
                                              }
                                            }
                                          }
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                      }
                    }
                    readonly optional: true
                  }
                  readonly notThere: {
                    readonly rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly first: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      }
                    }
                    readonly optional: true
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['going']
                    }
                  }
                  readonly toward: {
                    readonly rule: {
                      readonly kind: 'literal'
                      readonly values: readonly ['out', 'in']
                    }
                  }
                  readonly waitsFor: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'one-of'
                          readonly rules: readonly [
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['named']
                                  }
                                }
                                readonly landing: {
                                  rule: {
                                    readonly kind: 'text'
                                  }
                                }
                                readonly name: {
                                  rule: {
                                    readonly kind: 'string'
                                  }
                                }
                              }
                            },
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['another-participant']
                                  }
                                }
                              }
                            },
                          ]
                        },
                        {
                          readonly kind: 'null'
                        },
                      ]
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['entangled']
                    }
                  }
                  readonly toward: {
                    readonly rule: {
                      readonly kind: 'literal'
                      readonly values: readonly ['out', 'in']
                    }
                  }
                  readonly with: {
                    readonly rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'one-of'
                        readonly rules: readonly [
                          {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly kind: {
                                rule: {
                                  readonly kind: 'literal'
                                  readonly values: ['named']
                                }
                              }
                              readonly landing: {
                                rule: {
                                  readonly kind: 'text'
                                }
                              }
                              readonly name: {
                                rule: {
                                  readonly kind: 'string'
                                }
                              }
                            }
                          },
                          {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly kind: {
                                rule: {
                                  readonly kind: 'literal'
                                  readonly values: ['another-participant']
                                }
                              }
                            }
                          },
                        ]
                      }
                    }
                  }
                  readonly places: {
                    rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'object'
                        readonly fields: {
                          readonly path: {
                            rule: {
                              readonly kind: 'string'
                            }
                          }
                          readonly lines: {
                            rule: {
                              readonly kind: 'array'
                              readonly item: {
                                readonly kind: 'count'
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                  readonly moved: {
                    rule: {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly count: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly first: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'string'
                            }
                          }
                        }
                      }
                    }
                  }
                  readonly sorting: {
                    rule: {
                      readonly kind: 'one-of'
                      readonly rules: readonly [
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['asked']
                              }
                            }
                            readonly session: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['nobody']
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['sorted']
                              }
                            }
                            readonly session: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                            readonly atMs: {
                              rule: {
                                readonly kind: 'count'
                              }
                            }
                            readonly landing: {
                              rule: {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'text'
                                  },
                                  {
                                    readonly kind: 'null'
                                  },
                                ]
                              }
                            }
                          }
                        },
                        {
                          readonly kind: 'object'
                          readonly fields: {
                            readonly kind: {
                              rule: {
                                readonly kind: 'literal'
                                readonly values: ['not-sorted']
                              }
                            }
                            readonly session: {
                              rule: {
                                readonly kind: 'text'
                              }
                            }
                            readonly reason: {
                              rule: {
                                readonly kind: 'string'
                              }
                            }
                          }
                        },
                      ]
                    }
                  }
                }
              },
            ]
          }
        }
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['another-participant']
          }
        }
        readonly checked: {
          rule: {
            readonly kind: 'literal'
            readonly values: readonly ['passed', 'no-check', 'unchecked']
          }
        }
        readonly mayUndo: {
          rule: {
            readonly kind: 'boolean'
          }
        }
      }
    },
  ]
}
export declare const landingRead: {
  readonly kind: 'object'
  readonly fields: {
    readonly count: {
      readonly rule: {
        readonly kind: 'count'
      }
    }
    readonly files: {
      readonly rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'one-of'
          readonly rules: readonly [
            {
              readonly kind: 'object'
              readonly fields: {
                readonly how: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: ['added', 'changed', 'removed']
                  }
                }
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
              }
            },
            {
              readonly kind: 'object'
              readonly fields: {
                readonly how: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: ['renamed']
                  }
                }
                readonly from: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
              }
            },
          ]
        }
      }
    }
    readonly landing: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly landing: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
              readonly source: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
              readonly atMs: {
                readonly rule: {
                  readonly kind: 'count'
                }
              }
              readonly files: {
                readonly rule: {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly count: {
                      rule: {
                        readonly kind: 'count'
                      }
                    }
                    readonly first: {
                      rule: {
                        readonly kind: 'array'
                        readonly item: {
                          readonly kind: 'string'
                        }
                      }
                    }
                  }
                }
              }
              readonly isPartly: {
                readonly rule: {
                  readonly kind: 'boolean'
                }
              }
              readonly standing: {
                readonly rule: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['in']
                          }
                        }
                        readonly untilMs: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'count'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                        readonly couldNot: {
                          readonly rule: {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly toward: {
                                readonly rule: {
                                  readonly kind: 'literal'
                                  readonly values: readonly ['out', 'in']
                                }
                              }
                              readonly atMs: {
                                rule: {
                                  readonly kind: 'count'
                                }
                              }
                              readonly why: {
                                rule: {
                                  readonly kind: 'one-of'
                                  readonly rules: readonly [
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: [
                                              'source-gone',
                                              'source-away',
                                              'copy-gone',
                                              'copy-away',
                                              'unsupported',
                                              'round-failed',
                                            ]
                                          }
                                        }
                                        readonly reason: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: [
                                              'not-permitted',
                                              'source-keeps-changing',
                                              'out-of-time',
                                              'round-cancelled',
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['other-branch']
                                          }
                                        }
                                        readonly now: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'string'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                        readonly was: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'string'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['under-way']
                                          }
                                        }
                                        readonly what: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['cannot-write', 'copy-cannot-take']
                                          }
                                        }
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly files: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'object'
                                              readonly fields: {
                                                readonly path: {
                                                  rule: {
                                                    readonly kind: 'string'
                                                  }
                                                }
                                                readonly why: {
                                                  rule: {
                                                    readonly kind: 'literal'
                                                    readonly values: readonly [
                                                      'link',
                                                      'in-the-way',
                                                      'too-large',
                                                      'read-only',
                                                      'shared',
                                                      'file-system',
                                                      'not-allowed',
                                                      'changing',
                                                    ]
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['no-room']
                                          }
                                        }
                                        readonly missingBytes: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'count'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['given-up']
                                          }
                                        }
                                        readonly rework: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['clashing']
                                                    }
                                                  }
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly clashes: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'object'
                                                        readonly fields: {
                                                          readonly path: {
                                                            rule: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                          readonly how: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: readonly [
                                                                'same-lines',
                                                                'gone-and-changed',
                                                                'whole-file',
                                                                'file-and-directory',
                                                              ]
                                                            }
                                                          }
                                                          readonly lines: {
                                                            rule: {
                                                              readonly kind: 'array'
                                                              readonly item: {
                                                                readonly kind: 'count'
                                                              }
                                                            }
                                                          }
                                                          readonly with: {
                                                            readonly rule: {
                                                              readonly kind: 'array'
                                                              readonly item: {
                                                                readonly kind: 'one-of'
                                                                readonly rules: readonly [
                                                                  {
                                                                    readonly kind: 'object'
                                                                    readonly fields: {
                                                                      readonly kind: {
                                                                        rule: {
                                                                          readonly kind: 'literal'
                                                                          readonly values: ['named']
                                                                        }
                                                                      }
                                                                      readonly landing: {
                                                                        rule: {
                                                                          readonly kind: 'text'
                                                                        }
                                                                      }
                                                                      readonly name: {
                                                                        rule: {
                                                                          readonly kind: 'string'
                                                                        }
                                                                      }
                                                                    }
                                                                  },
                                                                  {
                                                                    readonly kind: 'object'
                                                                    readonly fields: {
                                                                      readonly kind: {
                                                                        rule: {
                                                                          readonly kind: 'literal'
                                                                          readonly values: [
                                                                            'another-participant',
                                                                          ]
                                                                        }
                                                                      }
                                                                    }
                                                                  },
                                                                ]
                                                              }
                                                            }
                                                          }
                                                          readonly inCopy: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: readonly [
                                                                'own',
                                                                'theirs',
                                                                'both',
                                                              ]
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: [
                                                        'markers-left',
                                                        'still-changing',
                                                      ]
                                                    }
                                                  }
                                                  readonly files: {
                                                    rule: {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly count: {
                                                          rule: {
                                                            readonly kind: 'count'
                                                          }
                                                        }
                                                        readonly first: {
                                                          rule: {
                                                            readonly kind: 'array'
                                                            readonly item: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['brought-in']
                                                    }
                                                  }
                                                  readonly files: {
                                                    rule: {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly count: {
                                                          rule: {
                                                            readonly kind: 'count'
                                                          }
                                                        }
                                                        readonly first: {
                                                          rule: {
                                                            readonly kind: 'array'
                                                            readonly item: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                  readonly by: {
                                                    readonly rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'one-of'
                                                        readonly rules: readonly [
                                                          {
                                                            readonly kind: 'object'
                                                            readonly fields: {
                                                              readonly kind: {
                                                                rule: {
                                                                  readonly kind: 'literal'
                                                                  readonly values: ['named']
                                                                }
                                                              }
                                                              readonly landing: {
                                                                rule: {
                                                                  readonly kind: 'text'
                                                                }
                                                              }
                                                              readonly name: {
                                                                rule: {
                                                                  readonly kind: 'string'
                                                                }
                                                              }
                                                            }
                                                          },
                                                          {
                                                            readonly kind: 'object'
                                                            readonly fields: {
                                                              readonly kind: {
                                                                rule: {
                                                                  readonly kind: 'literal'
                                                                  readonly values: [
                                                                    'another-participant',
                                                                  ]
                                                                }
                                                              }
                                                            }
                                                          },
                                                        ]
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['check-failed']
                                                    }
                                                  }
                                                  readonly command: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly brief: {
                                                    rule: {
                                                      readonly kind: 'one-of'
                                                      readonly rules: readonly [
                                                        {
                                                          readonly kind: 'string'
                                                        },
                                                        {
                                                          readonly kind: 'null'
                                                        },
                                                      ]
                                                    }
                                                  }
                                                  readonly said: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['unchecked']
                                                    }
                                                  }
                                                  readonly command: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly reason: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['settings-unreadable']
                                                    }
                                                  }
                                                  readonly file: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly reason: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                  ]
                                }
                              }
                            }
                          }
                          readonly optional: true
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['out']
                          }
                        }
                        readonly atMs: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly untilMs: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'count'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                        readonly couldNot: {
                          readonly rule: {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly toward: {
                                readonly rule: {
                                  readonly kind: 'literal'
                                  readonly values: readonly ['out', 'in']
                                }
                              }
                              readonly atMs: {
                                rule: {
                                  readonly kind: 'count'
                                }
                              }
                              readonly why: {
                                rule: {
                                  readonly kind: 'one-of'
                                  readonly rules: readonly [
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: [
                                              'source-gone',
                                              'source-away',
                                              'copy-gone',
                                              'copy-away',
                                              'unsupported',
                                              'round-failed',
                                            ]
                                          }
                                        }
                                        readonly reason: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: [
                                              'not-permitted',
                                              'source-keeps-changing',
                                              'out-of-time',
                                              'round-cancelled',
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['other-branch']
                                          }
                                        }
                                        readonly now: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'string'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                        readonly was: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'string'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['under-way']
                                          }
                                        }
                                        readonly what: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['cannot-write', 'copy-cannot-take']
                                          }
                                        }
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly files: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'object'
                                              readonly fields: {
                                                readonly path: {
                                                  rule: {
                                                    readonly kind: 'string'
                                                  }
                                                }
                                                readonly why: {
                                                  rule: {
                                                    readonly kind: 'literal'
                                                    readonly values: readonly [
                                                      'link',
                                                      'in-the-way',
                                                      'too-large',
                                                      'read-only',
                                                      'shared',
                                                      'file-system',
                                                      'not-allowed',
                                                      'changing',
                                                    ]
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['no-room']
                                          }
                                        }
                                        readonly missingBytes: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'count'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['given-up']
                                          }
                                        }
                                        readonly rework: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['clashing']
                                                    }
                                                  }
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly clashes: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'object'
                                                        readonly fields: {
                                                          readonly path: {
                                                            rule: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                          readonly how: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: readonly [
                                                                'same-lines',
                                                                'gone-and-changed',
                                                                'whole-file',
                                                                'file-and-directory',
                                                              ]
                                                            }
                                                          }
                                                          readonly lines: {
                                                            rule: {
                                                              readonly kind: 'array'
                                                              readonly item: {
                                                                readonly kind: 'count'
                                                              }
                                                            }
                                                          }
                                                          readonly with: {
                                                            readonly rule: {
                                                              readonly kind: 'array'
                                                              readonly item: {
                                                                readonly kind: 'one-of'
                                                                readonly rules: readonly [
                                                                  {
                                                                    readonly kind: 'object'
                                                                    readonly fields: {
                                                                      readonly kind: {
                                                                        rule: {
                                                                          readonly kind: 'literal'
                                                                          readonly values: ['named']
                                                                        }
                                                                      }
                                                                      readonly landing: {
                                                                        rule: {
                                                                          readonly kind: 'text'
                                                                        }
                                                                      }
                                                                      readonly name: {
                                                                        rule: {
                                                                          readonly kind: 'string'
                                                                        }
                                                                      }
                                                                    }
                                                                  },
                                                                  {
                                                                    readonly kind: 'object'
                                                                    readonly fields: {
                                                                      readonly kind: {
                                                                        rule: {
                                                                          readonly kind: 'literal'
                                                                          readonly values: [
                                                                            'another-participant',
                                                                          ]
                                                                        }
                                                                      }
                                                                    }
                                                                  },
                                                                ]
                                                              }
                                                            }
                                                          }
                                                          readonly inCopy: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: readonly [
                                                                'own',
                                                                'theirs',
                                                                'both',
                                                              ]
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: [
                                                        'markers-left',
                                                        'still-changing',
                                                      ]
                                                    }
                                                  }
                                                  readonly files: {
                                                    rule: {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly count: {
                                                          rule: {
                                                            readonly kind: 'count'
                                                          }
                                                        }
                                                        readonly first: {
                                                          rule: {
                                                            readonly kind: 'array'
                                                            readonly item: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['brought-in']
                                                    }
                                                  }
                                                  readonly files: {
                                                    rule: {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly count: {
                                                          rule: {
                                                            readonly kind: 'count'
                                                          }
                                                        }
                                                        readonly first: {
                                                          rule: {
                                                            readonly kind: 'array'
                                                            readonly item: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                  readonly by: {
                                                    readonly rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'one-of'
                                                        readonly rules: readonly [
                                                          {
                                                            readonly kind: 'object'
                                                            readonly fields: {
                                                              readonly kind: {
                                                                rule: {
                                                                  readonly kind: 'literal'
                                                                  readonly values: ['named']
                                                                }
                                                              }
                                                              readonly landing: {
                                                                rule: {
                                                                  readonly kind: 'text'
                                                                }
                                                              }
                                                              readonly name: {
                                                                rule: {
                                                                  readonly kind: 'string'
                                                                }
                                                              }
                                                            }
                                                          },
                                                          {
                                                            readonly kind: 'object'
                                                            readonly fields: {
                                                              readonly kind: {
                                                                rule: {
                                                                  readonly kind: 'literal'
                                                                  readonly values: [
                                                                    'another-participant',
                                                                  ]
                                                                }
                                                              }
                                                            }
                                                          },
                                                        ]
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['check-failed']
                                                    }
                                                  }
                                                  readonly command: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly brief: {
                                                    rule: {
                                                      readonly kind: 'one-of'
                                                      readonly rules: readonly [
                                                        {
                                                          readonly kind: 'string'
                                                        },
                                                        {
                                                          readonly kind: 'null'
                                                        },
                                                      ]
                                                    }
                                                  }
                                                  readonly said: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['unchecked']
                                                    }
                                                  }
                                                  readonly command: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly reason: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['settings-unreadable']
                                                    }
                                                  }
                                                  readonly file: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly reason: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                  ]
                                }
                              }
                            }
                          }
                          readonly optional: true
                        }
                        readonly notThere: {
                          readonly rule: {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly count: {
                                rule: {
                                  readonly kind: 'count'
                                }
                              }
                              readonly first: {
                                rule: {
                                  readonly kind: 'array'
                                  readonly item: {
                                    readonly kind: 'string'
                                  }
                                }
                              }
                            }
                          }
                          readonly optional: true
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['going']
                          }
                        }
                        readonly toward: {
                          readonly rule: {
                            readonly kind: 'literal'
                            readonly values: readonly ['out', 'in']
                          }
                        }
                        readonly waitsFor: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['named']
                                        }
                                      }
                                      readonly landing: {
                                        rule: {
                                          readonly kind: 'text'
                                        }
                                      }
                                      readonly name: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['another-participant']
                                        }
                                      }
                                    }
                                  },
                                ]
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['entangled']
                          }
                        }
                        readonly toward: {
                          readonly rule: {
                            readonly kind: 'literal'
                            readonly values: readonly ['out', 'in']
                          }
                        }
                        readonly with: {
                          readonly rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'one-of'
                              readonly rules: readonly [
                                {
                                  readonly kind: 'object'
                                  readonly fields: {
                                    readonly kind: {
                                      rule: {
                                        readonly kind: 'literal'
                                        readonly values: ['named']
                                      }
                                    }
                                    readonly landing: {
                                      rule: {
                                        readonly kind: 'text'
                                      }
                                    }
                                    readonly name: {
                                      rule: {
                                        readonly kind: 'string'
                                      }
                                    }
                                  }
                                },
                                {
                                  readonly kind: 'object'
                                  readonly fields: {
                                    readonly kind: {
                                      rule: {
                                        readonly kind: 'literal'
                                        readonly values: ['another-participant']
                                      }
                                    }
                                  }
                                },
                              ]
                            }
                          }
                        }
                        readonly places: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly path: {
                                  rule: {
                                    readonly kind: 'string'
                                  }
                                }
                                readonly lines: {
                                  rule: {
                                    readonly kind: 'array'
                                    readonly item: {
                                      readonly kind: 'count'
                                    }
                                  }
                                }
                              }
                            }
                          }
                        }
                        readonly moved: {
                          rule: {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly count: {
                                rule: {
                                  readonly kind: 'count'
                                }
                              }
                              readonly first: {
                                rule: {
                                  readonly kind: 'array'
                                  readonly item: {
                                    readonly kind: 'string'
                                  }
                                }
                              }
                            }
                          }
                        }
                        readonly sorting: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['asked']
                                    }
                                  }
                                  readonly session: {
                                    rule: {
                                      readonly kind: 'text'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['nobody']
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['sorted']
                                    }
                                  }
                                  readonly session: {
                                    rule: {
                                      readonly kind: 'text'
                                    }
                                  }
                                  readonly atMs: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly landing: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'text'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['not-sorted']
                                    }
                                  }
                                  readonly session: {
                                    rule: {
                                      readonly kind: 'text'
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                      }
                    },
                  ]
                }
              }
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['own']
                }
              }
              readonly copy: {
                rule: {
                  readonly kind: 'text'
                }
              }
              readonly name: {
                rule: {
                  readonly kind: 'string'
                }
              }
              readonly about: {
                rule: {
                  readonly kind: 'string'
                }
              }
              readonly checked: {
                rule: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['passed']
                          }
                        }
                        readonly command: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['no-check']
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['unchecked']
                          }
                        }
                        readonly reason: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                      }
                    },
                  ]
                }
              }
              readonly commits: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly aside: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'object'
                    readonly fields: {
                      readonly path: {
                        rule: {
                          readonly kind: 'string'
                        }
                      }
                      readonly overwritten: {
                        rule: {
                          readonly kind: 'text'
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly landing: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
              readonly source: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
              readonly atMs: {
                readonly rule: {
                  readonly kind: 'count'
                }
              }
              readonly files: {
                readonly rule: {
                  readonly kind: 'object'
                  readonly fields: {
                    readonly count: {
                      rule: {
                        readonly kind: 'count'
                      }
                    }
                    readonly first: {
                      rule: {
                        readonly kind: 'array'
                        readonly item: {
                          readonly kind: 'string'
                        }
                      }
                    }
                  }
                }
              }
              readonly isPartly: {
                readonly rule: {
                  readonly kind: 'boolean'
                }
              }
              readonly standing: {
                readonly rule: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['in']
                          }
                        }
                        readonly untilMs: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'count'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                        readonly couldNot: {
                          readonly rule: {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly toward: {
                                readonly rule: {
                                  readonly kind: 'literal'
                                  readonly values: readonly ['out', 'in']
                                }
                              }
                              readonly atMs: {
                                rule: {
                                  readonly kind: 'count'
                                }
                              }
                              readonly why: {
                                rule: {
                                  readonly kind: 'one-of'
                                  readonly rules: readonly [
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: [
                                              'source-gone',
                                              'source-away',
                                              'copy-gone',
                                              'copy-away',
                                              'unsupported',
                                              'round-failed',
                                            ]
                                          }
                                        }
                                        readonly reason: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: [
                                              'not-permitted',
                                              'source-keeps-changing',
                                              'out-of-time',
                                              'round-cancelled',
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['other-branch']
                                          }
                                        }
                                        readonly now: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'string'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                        readonly was: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'string'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['under-way']
                                          }
                                        }
                                        readonly what: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['cannot-write', 'copy-cannot-take']
                                          }
                                        }
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly files: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'object'
                                              readonly fields: {
                                                readonly path: {
                                                  rule: {
                                                    readonly kind: 'string'
                                                  }
                                                }
                                                readonly why: {
                                                  rule: {
                                                    readonly kind: 'literal'
                                                    readonly values: readonly [
                                                      'link',
                                                      'in-the-way',
                                                      'too-large',
                                                      'read-only',
                                                      'shared',
                                                      'file-system',
                                                      'not-allowed',
                                                      'changing',
                                                    ]
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['no-room']
                                          }
                                        }
                                        readonly missingBytes: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'count'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['given-up']
                                          }
                                        }
                                        readonly rework: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['clashing']
                                                    }
                                                  }
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly clashes: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'object'
                                                        readonly fields: {
                                                          readonly path: {
                                                            rule: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                          readonly how: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: readonly [
                                                                'same-lines',
                                                                'gone-and-changed',
                                                                'whole-file',
                                                                'file-and-directory',
                                                              ]
                                                            }
                                                          }
                                                          readonly lines: {
                                                            rule: {
                                                              readonly kind: 'array'
                                                              readonly item: {
                                                                readonly kind: 'count'
                                                              }
                                                            }
                                                          }
                                                          readonly with: {
                                                            readonly rule: {
                                                              readonly kind: 'array'
                                                              readonly item: {
                                                                readonly kind: 'one-of'
                                                                readonly rules: readonly [
                                                                  {
                                                                    readonly kind: 'object'
                                                                    readonly fields: {
                                                                      readonly kind: {
                                                                        rule: {
                                                                          readonly kind: 'literal'
                                                                          readonly values: ['named']
                                                                        }
                                                                      }
                                                                      readonly landing: {
                                                                        rule: {
                                                                          readonly kind: 'text'
                                                                        }
                                                                      }
                                                                      readonly name: {
                                                                        rule: {
                                                                          readonly kind: 'string'
                                                                        }
                                                                      }
                                                                    }
                                                                  },
                                                                  {
                                                                    readonly kind: 'object'
                                                                    readonly fields: {
                                                                      readonly kind: {
                                                                        rule: {
                                                                          readonly kind: 'literal'
                                                                          readonly values: [
                                                                            'another-participant',
                                                                          ]
                                                                        }
                                                                      }
                                                                    }
                                                                  },
                                                                ]
                                                              }
                                                            }
                                                          }
                                                          readonly inCopy: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: readonly [
                                                                'own',
                                                                'theirs',
                                                                'both',
                                                              ]
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: [
                                                        'markers-left',
                                                        'still-changing',
                                                      ]
                                                    }
                                                  }
                                                  readonly files: {
                                                    rule: {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly count: {
                                                          rule: {
                                                            readonly kind: 'count'
                                                          }
                                                        }
                                                        readonly first: {
                                                          rule: {
                                                            readonly kind: 'array'
                                                            readonly item: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['brought-in']
                                                    }
                                                  }
                                                  readonly files: {
                                                    rule: {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly count: {
                                                          rule: {
                                                            readonly kind: 'count'
                                                          }
                                                        }
                                                        readonly first: {
                                                          rule: {
                                                            readonly kind: 'array'
                                                            readonly item: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                  readonly by: {
                                                    readonly rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'one-of'
                                                        readonly rules: readonly [
                                                          {
                                                            readonly kind: 'object'
                                                            readonly fields: {
                                                              readonly kind: {
                                                                rule: {
                                                                  readonly kind: 'literal'
                                                                  readonly values: ['named']
                                                                }
                                                              }
                                                              readonly landing: {
                                                                rule: {
                                                                  readonly kind: 'text'
                                                                }
                                                              }
                                                              readonly name: {
                                                                rule: {
                                                                  readonly kind: 'string'
                                                                }
                                                              }
                                                            }
                                                          },
                                                          {
                                                            readonly kind: 'object'
                                                            readonly fields: {
                                                              readonly kind: {
                                                                rule: {
                                                                  readonly kind: 'literal'
                                                                  readonly values: [
                                                                    'another-participant',
                                                                  ]
                                                                }
                                                              }
                                                            }
                                                          },
                                                        ]
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['check-failed']
                                                    }
                                                  }
                                                  readonly command: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly brief: {
                                                    rule: {
                                                      readonly kind: 'one-of'
                                                      readonly rules: readonly [
                                                        {
                                                          readonly kind: 'string'
                                                        },
                                                        {
                                                          readonly kind: 'null'
                                                        },
                                                      ]
                                                    }
                                                  }
                                                  readonly said: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['unchecked']
                                                    }
                                                  }
                                                  readonly command: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly reason: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['settings-unreadable']
                                                    }
                                                  }
                                                  readonly file: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly reason: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                  ]
                                }
                              }
                            }
                          }
                          readonly optional: true
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['out']
                          }
                        }
                        readonly atMs: {
                          rule: {
                            readonly kind: 'count'
                          }
                        }
                        readonly untilMs: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'count'
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                        readonly couldNot: {
                          readonly rule: {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly toward: {
                                readonly rule: {
                                  readonly kind: 'literal'
                                  readonly values: readonly ['out', 'in']
                                }
                              }
                              readonly atMs: {
                                rule: {
                                  readonly kind: 'count'
                                }
                              }
                              readonly why: {
                                rule: {
                                  readonly kind: 'one-of'
                                  readonly rules: readonly [
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: [
                                              'source-gone',
                                              'source-away',
                                              'copy-gone',
                                              'copy-away',
                                              'unsupported',
                                              'round-failed',
                                            ]
                                          }
                                        }
                                        readonly reason: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: [
                                              'not-permitted',
                                              'source-keeps-changing',
                                              'out-of-time',
                                              'round-cancelled',
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['other-branch']
                                          }
                                        }
                                        readonly now: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'string'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                        readonly was: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'string'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['under-way']
                                          }
                                        }
                                        readonly what: {
                                          rule: {
                                            readonly kind: 'string'
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['cannot-write', 'copy-cannot-take']
                                          }
                                        }
                                        readonly count: {
                                          rule: {
                                            readonly kind: 'count'
                                          }
                                        }
                                        readonly files: {
                                          rule: {
                                            readonly kind: 'array'
                                            readonly item: {
                                              readonly kind: 'object'
                                              readonly fields: {
                                                readonly path: {
                                                  rule: {
                                                    readonly kind: 'string'
                                                  }
                                                }
                                                readonly why: {
                                                  rule: {
                                                    readonly kind: 'literal'
                                                    readonly values: readonly [
                                                      'link',
                                                      'in-the-way',
                                                      'too-large',
                                                      'read-only',
                                                      'shared',
                                                      'file-system',
                                                      'not-allowed',
                                                      'changing',
                                                    ]
                                                  }
                                                }
                                              }
                                            }
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['no-room']
                                          }
                                        }
                                        readonly missingBytes: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'count'
                                              },
                                              {
                                                readonly kind: 'null'
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                    {
                                      readonly kind: 'object'
                                      readonly fields: {
                                        readonly kind: {
                                          rule: {
                                            readonly kind: 'literal'
                                            readonly values: ['given-up']
                                          }
                                        }
                                        readonly rework: {
                                          rule: {
                                            readonly kind: 'one-of'
                                            readonly rules: readonly [
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['clashing']
                                                    }
                                                  }
                                                  readonly count: {
                                                    rule: {
                                                      readonly kind: 'count'
                                                    }
                                                  }
                                                  readonly clashes: {
                                                    rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'object'
                                                        readonly fields: {
                                                          readonly path: {
                                                            rule: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                          readonly how: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: readonly [
                                                                'same-lines',
                                                                'gone-and-changed',
                                                                'whole-file',
                                                                'file-and-directory',
                                                              ]
                                                            }
                                                          }
                                                          readonly lines: {
                                                            rule: {
                                                              readonly kind: 'array'
                                                              readonly item: {
                                                                readonly kind: 'count'
                                                              }
                                                            }
                                                          }
                                                          readonly with: {
                                                            readonly rule: {
                                                              readonly kind: 'array'
                                                              readonly item: {
                                                                readonly kind: 'one-of'
                                                                readonly rules: readonly [
                                                                  {
                                                                    readonly kind: 'object'
                                                                    readonly fields: {
                                                                      readonly kind: {
                                                                        rule: {
                                                                          readonly kind: 'literal'
                                                                          readonly values: ['named']
                                                                        }
                                                                      }
                                                                      readonly landing: {
                                                                        rule: {
                                                                          readonly kind: 'text'
                                                                        }
                                                                      }
                                                                      readonly name: {
                                                                        rule: {
                                                                          readonly kind: 'string'
                                                                        }
                                                                      }
                                                                    }
                                                                  },
                                                                  {
                                                                    readonly kind: 'object'
                                                                    readonly fields: {
                                                                      readonly kind: {
                                                                        rule: {
                                                                          readonly kind: 'literal'
                                                                          readonly values: [
                                                                            'another-participant',
                                                                          ]
                                                                        }
                                                                      }
                                                                    }
                                                                  },
                                                                ]
                                                              }
                                                            }
                                                          }
                                                          readonly inCopy: {
                                                            rule: {
                                                              readonly kind: 'literal'
                                                              readonly values: readonly [
                                                                'own',
                                                                'theirs',
                                                                'both',
                                                              ]
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: [
                                                        'markers-left',
                                                        'still-changing',
                                                      ]
                                                    }
                                                  }
                                                  readonly files: {
                                                    rule: {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly count: {
                                                          rule: {
                                                            readonly kind: 'count'
                                                          }
                                                        }
                                                        readonly first: {
                                                          rule: {
                                                            readonly kind: 'array'
                                                            readonly item: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['brought-in']
                                                    }
                                                  }
                                                  readonly files: {
                                                    rule: {
                                                      readonly kind: 'object'
                                                      readonly fields: {
                                                        readonly count: {
                                                          rule: {
                                                            readonly kind: 'count'
                                                          }
                                                        }
                                                        readonly first: {
                                                          rule: {
                                                            readonly kind: 'array'
                                                            readonly item: {
                                                              readonly kind: 'string'
                                                            }
                                                          }
                                                        }
                                                      }
                                                    }
                                                  }
                                                  readonly by: {
                                                    readonly rule: {
                                                      readonly kind: 'array'
                                                      readonly item: {
                                                        readonly kind: 'one-of'
                                                        readonly rules: readonly [
                                                          {
                                                            readonly kind: 'object'
                                                            readonly fields: {
                                                              readonly kind: {
                                                                rule: {
                                                                  readonly kind: 'literal'
                                                                  readonly values: ['named']
                                                                }
                                                              }
                                                              readonly landing: {
                                                                rule: {
                                                                  readonly kind: 'text'
                                                                }
                                                              }
                                                              readonly name: {
                                                                rule: {
                                                                  readonly kind: 'string'
                                                                }
                                                              }
                                                            }
                                                          },
                                                          {
                                                            readonly kind: 'object'
                                                            readonly fields: {
                                                              readonly kind: {
                                                                rule: {
                                                                  readonly kind: 'literal'
                                                                  readonly values: [
                                                                    'another-participant',
                                                                  ]
                                                                }
                                                              }
                                                            }
                                                          },
                                                        ]
                                                      }
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['check-failed']
                                                    }
                                                  }
                                                  readonly command: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly brief: {
                                                    rule: {
                                                      readonly kind: 'one-of'
                                                      readonly rules: readonly [
                                                        {
                                                          readonly kind: 'string'
                                                        },
                                                        {
                                                          readonly kind: 'null'
                                                        },
                                                      ]
                                                    }
                                                  }
                                                  readonly said: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['unchecked']
                                                    }
                                                  }
                                                  readonly command: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly reason: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                              {
                                                readonly kind: 'object'
                                                readonly fields: {
                                                  readonly kind: {
                                                    rule: {
                                                      readonly kind: 'literal'
                                                      readonly values: ['settings-unreadable']
                                                    }
                                                  }
                                                  readonly file: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                  readonly reason: {
                                                    rule: {
                                                      readonly kind: 'string'
                                                    }
                                                  }
                                                }
                                              },
                                            ]
                                          }
                                        }
                                      }
                                    },
                                  ]
                                }
                              }
                            }
                          }
                          readonly optional: true
                        }
                        readonly notThere: {
                          readonly rule: {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly count: {
                                rule: {
                                  readonly kind: 'count'
                                }
                              }
                              readonly first: {
                                rule: {
                                  readonly kind: 'array'
                                  readonly item: {
                                    readonly kind: 'string'
                                  }
                                }
                              }
                            }
                          }
                          readonly optional: true
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['going']
                          }
                        }
                        readonly toward: {
                          readonly rule: {
                            readonly kind: 'literal'
                            readonly values: readonly ['out', 'in']
                          }
                        }
                        readonly waitsFor: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'one-of'
                                readonly rules: readonly [
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['named']
                                        }
                                      }
                                      readonly landing: {
                                        rule: {
                                          readonly kind: 'text'
                                        }
                                      }
                                      readonly name: {
                                        rule: {
                                          readonly kind: 'string'
                                        }
                                      }
                                    }
                                  },
                                  {
                                    readonly kind: 'object'
                                    readonly fields: {
                                      readonly kind: {
                                        rule: {
                                          readonly kind: 'literal'
                                          readonly values: ['another-participant']
                                        }
                                      }
                                    }
                                  },
                                ]
                              },
                              {
                                readonly kind: 'null'
                              },
                            ]
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['entangled']
                          }
                        }
                        readonly toward: {
                          readonly rule: {
                            readonly kind: 'literal'
                            readonly values: readonly ['out', 'in']
                          }
                        }
                        readonly with: {
                          readonly rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'one-of'
                              readonly rules: readonly [
                                {
                                  readonly kind: 'object'
                                  readonly fields: {
                                    readonly kind: {
                                      rule: {
                                        readonly kind: 'literal'
                                        readonly values: ['named']
                                      }
                                    }
                                    readonly landing: {
                                      rule: {
                                        readonly kind: 'text'
                                      }
                                    }
                                    readonly name: {
                                      rule: {
                                        readonly kind: 'string'
                                      }
                                    }
                                  }
                                },
                                {
                                  readonly kind: 'object'
                                  readonly fields: {
                                    readonly kind: {
                                      rule: {
                                        readonly kind: 'literal'
                                        readonly values: ['another-participant']
                                      }
                                    }
                                  }
                                },
                              ]
                            }
                          }
                        }
                        readonly places: {
                          rule: {
                            readonly kind: 'array'
                            readonly item: {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly path: {
                                  rule: {
                                    readonly kind: 'string'
                                  }
                                }
                                readonly lines: {
                                  rule: {
                                    readonly kind: 'array'
                                    readonly item: {
                                      readonly kind: 'count'
                                    }
                                  }
                                }
                              }
                            }
                          }
                        }
                        readonly moved: {
                          rule: {
                            readonly kind: 'object'
                            readonly fields: {
                              readonly count: {
                                rule: {
                                  readonly kind: 'count'
                                }
                              }
                              readonly first: {
                                rule: {
                                  readonly kind: 'array'
                                  readonly item: {
                                    readonly kind: 'string'
                                  }
                                }
                              }
                            }
                          }
                        }
                        readonly sorting: {
                          rule: {
                            readonly kind: 'one-of'
                            readonly rules: readonly [
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['asked']
                                    }
                                  }
                                  readonly session: {
                                    rule: {
                                      readonly kind: 'text'
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['nobody']
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['sorted']
                                    }
                                  }
                                  readonly session: {
                                    rule: {
                                      readonly kind: 'text'
                                    }
                                  }
                                  readonly atMs: {
                                    rule: {
                                      readonly kind: 'count'
                                    }
                                  }
                                  readonly landing: {
                                    rule: {
                                      readonly kind: 'one-of'
                                      readonly rules: readonly [
                                        {
                                          readonly kind: 'text'
                                        },
                                        {
                                          readonly kind: 'null'
                                        },
                                      ]
                                    }
                                  }
                                }
                              },
                              {
                                readonly kind: 'object'
                                readonly fields: {
                                  readonly kind: {
                                    rule: {
                                      readonly kind: 'literal'
                                      readonly values: ['not-sorted']
                                    }
                                  }
                                  readonly session: {
                                    rule: {
                                      readonly kind: 'text'
                                    }
                                  }
                                  readonly reason: {
                                    rule: {
                                      readonly kind: 'string'
                                    }
                                  }
                                }
                              },
                            ]
                          }
                        }
                      }
                    },
                  ]
                }
              }
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['another-participant']
                }
              }
              readonly checked: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: readonly ['passed', 'no-check', 'unchecked']
                }
              }
              readonly mayUndo: {
                rule: {
                  readonly kind: 'boolean'
                }
              }
            }
          },
        ]
      }
    }
    readonly settled: {
      rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'object'
          readonly fields: {
            readonly path: {
              rule: {
                readonly kind: 'string'
              }
            }
            readonly with: {
              readonly rule: {
                readonly kind: 'array'
                readonly item: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['named']
                          }
                        }
                        readonly landing: {
                          rule: {
                            readonly kind: 'text'
                          }
                        }
                        readonly name: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly kind: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: ['another-participant']
                          }
                        }
                      }
                    },
                  ]
                }
              }
            }
            readonly now: {
              rule: {
                readonly kind: 'object'
                readonly fields: {
                  readonly line: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                  readonly lines: {
                    rule: {
                      readonly kind: 'array'
                      readonly item: {
                        readonly kind: 'string'
                      }
                    }
                  }
                  readonly more: {
                    rule: {
                      readonly kind: 'count'
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
export type WorkspaceCopyBody = RuleValue<typeof copy>
export type WorkspaceOwnCopyBody = Extract<
  WorkspaceCopyBody,
  {
    kind: 'own'
  }
>
export type WorkspaceCopyStageBody = RuleValue<typeof stage>
export type WorkspaceCopyMarkBody = RuleValue<typeof mark>
export type WorkspaceCopyReworkBody = RuleValue<typeof rework>
export type WorkspaceCopyStopBody = RuleValue<typeof stop>
export type WorkspaceCopyClashBody = RuleValue<typeof clash>
export type WorkspaceCopyPlaceBody = RuleValue<typeof place>
export type WorkspaceCopyLookedBody = RuleValue<typeof copyLooked>
export type WorkspaceLandingBody = RuleValue<typeof landing>
export type WorkspaceOwnLandingBody = Extract<
  WorkspaceLandingBody,
  {
    kind: 'own'
  }
>
export type WorkspaceLandingStandingBody = RuleValue<typeof landingStanding>
export type WorkspaceLandingReadBody = RuleValue<typeof landingRead>
export type WorkspaceFilesNamedBody = RuleValue<typeof filesNamed>
export type WorkspaceWhoseBody = RuleValue<typeof whose>
export {}
```

## 声明文件 `index.d.ts`

```ts
export {
  workspaceProtocol,
  type WorkspaceConventionHereBody,
  type WorkspaceConventionProposalBody,
  type WorkspaceConventionsBody,
  type WorkspaceFileChangeBody,
  type WorkspaceFileEntryBody,
  type WorkspaceFileHitBody,
  type WorkspaceFileLookBody,
  type WorkspaceInstanceBody,
  type WorkspaceProtocol,
  type WorkspaceRecordedChangeBody,
  type WorkspaceSummaryBody,
  type WorkspaceViewBody,
} from './workspace-protocol.ts'
export type {
  WorkspaceCopyBody,
  WorkspaceCopyClashBody,
  WorkspaceCopyLookedBody,
  WorkspaceCopyMarkBody,
  WorkspaceCopyPlaceBody,
  WorkspaceCopyReworkBody,
  WorkspaceCopyStageBody,
  WorkspaceCopyStopBody,
  WorkspaceFilesNamedBody,
  WorkspaceLandingBody,
  WorkspaceLandingReadBody,
  WorkspaceLandingStandingBody,
  WorkspaceOwnCopyBody,
  WorkspaceOwnLandingBody,
  WorkspaceWhoseBody,
} from './copy-shapes.ts'
```

## 声明文件 `rules.d.ts`

```ts
import { type Rule } from '@omne-harness/public-contract'
export type Fields = Readonly<
  Record<
    string,
    {
      readonly rule: Rule
      readonly optional?: true
    }
  >
>
export declare const text: {
  readonly kind: 'text'
}
export declare const tenant: {
  readonly kind: 'tenant'
}
export declare const string: {
  readonly kind: 'string'
}
export declare const count: {
  readonly kind: 'count'
}
export declare const boolean: {
  readonly kind: 'boolean'
}
export declare const object: <const F extends Fields>(
  fields: F,
) => {
  readonly kind: 'object'
  readonly fields: F
}
export declare const literal: <const V extends readonly string[]>(
  ...values: V
) => {
  readonly kind: 'literal'
  readonly values: V
}
export declare const array: <const R extends Rule>(
  item: R,
) => {
  readonly kind: 'array'
  readonly item: R
}
export declare const oneOf: <const R extends readonly Rule[]>(
  ...rules: R
) => {
  readonly kind: 'one-of'
  readonly rules: R
}
export declare const nullable: <const R extends Rule>(
  rule: R,
) => {
  readonly kind: 'one-of'
  readonly rules: readonly [
    R,
    {
      readonly kind: 'null'
    },
  ]
}
export declare const kind: <const K extends readonly string[]>(
  ...values: K
) => {
  rule: {
    readonly kind: 'literal'
    readonly values: [...K]
  }
}
export declare const ofTenant: {
  readonly tenant: {
    readonly rule: {
      readonly kind: 'tenant'
    }
  }
}
export declare const none: import('@omne-harness/public-contract').Codec<{}>
export declare const refused: import('@omne-harness/public-contract').Codec<{
  readonly reason: string
}>
export declare const read: {
  readonly identity: 'login'
  readonly effect: 'read'
  readonly limit: 'small'
  readonly countsAsAccess: true
}
export declare const commit: {
  readonly identity: 'login'
  readonly effect: 'commit'
  readonly limit: 'small'
  readonly countsAsAccess: true
}
```

## 声明文件 `testing/answering.d.ts`

```ts
import { type Codec } from '@omne-harness/public-contract'
import { copyOperations, copyObservations } from '../copy-operations.ts'
type Operations = typeof copyOperations
export type CopyOperationName = keyof Operations
type ValueOf<C> = C extends Codec<infer T> ? T : never
export type AskedOf<K extends CopyOperationName> = ValueOf<Operations[K]['body']>
export type AnswerOf<K extends CopyOperationName> =
  | {
      [O in keyof Operations[K]['outcomes'] & string]: Readonly<{
        outcome: O
        body: ValueOf<Operations[K]['outcomes'][O]>
      }>
    }[keyof Operations[K]['outcomes'] & string]
  | Readonly<{
      outcome: 'denied' | 'basis-unavailable' | 'unavailable' | 'uncertain'
    }>
export type Answers = {
  readonly [K in CopyOperationName]: (asked: AskedOf<K>) => AnswerOf<K>
}
export type CopyCalls = {
  readonly [K in CopyOperationName]: (asked: AskedOf<K>) => Promise<AnswerOf<K>>
}
export type CopiesFrame = ValueOf<(typeof copyObservations)['observe-copies']['frame']>
export declare function carried(
  name: CopyOperationName,
  answer: Readonly<{
    outcome: string
  }>,
): unknown
export {}
```

## 声明文件 `testing/crew.d.ts`

```ts
import { type FakeCopies } from './fake-copies.ts'
export declare const CREW_STEPS: readonly [
  'dispatched',
  'coupon-landed',
  'brought-along',
  'shipping-clashes',
  'shipping-landed',
  'tax-fails',
  'tax-landed',
  'shipping-undone',
  'shipping-again',
]
export type CrewStep = (typeof CREW_STEPS)[number]
export declare function crewOf(fake: FakeCopies): {
  lines: {
    coupon: string
    shipping: string
    tax: string
  }
  landings: {
    coupon: string
    shipping: string
    tax: string
  }
  through(step: CrewStep): void
}
```

## 声明文件 `testing/fake-copies.d.ts`

```ts
import type {
  WorkspaceCopyBody,
  WorkspaceCopyLookedBody,
  WorkspaceCopyMarkBody,
  WorkspaceCopyStageBody,
  WorkspaceLandingBody,
  WorkspaceLandingReadBody,
  WorkspaceLandingStandingBody,
  WorkspaceOwnCopyBody,
  WorkspaceOwnLandingBody,
} from '../copy-shapes.ts'
import { type AnswerOf, type CopyCalls, type CopyOperationName } from './answering.ts'
export declare const KEPT_COPY_MS: number
export declare const KEPT_LANDING_MS: number
type Look = Omit<WorkspaceCopyLookedBody, 'copy'>
type Entangled = Extract<
  WorkspaceLandingStandingBody,
  {
    kind: 'entangled'
  }
>
export type SideOfFile = string | Uint8Array | null
type Files = Readonly<Record<string, readonly [before: SideOfFile, after: SideOfFile]>>
type Held = {
  row: WorkspaceLandingBody
  files: Files
  settled: WorkspaceLandingReadBody['settled']
}
export type FakeCopiesOptions = Readonly<{
  workspace?: string
  source?: string
  now?: () => number
  moves?: 'at-once' | 'held'
}>
export type FakeCopies = ReturnType<typeof fakeCopies>
export declare function fakeCopies(options?: FakeCopiesOptions): {
  copy(
    given: Readonly<{
      name: string
    }> &
      Partial<WorkspaceOwnCopyBody>,
  ): string
  copyOfAnother(
    given?: Partial<
      Extract<
        WorkspaceCopyBody,
        {
          kind: 'another-participant'
        }
      >
    >,
  ): string
  change: (id: string, to: Partial<WorkspaceOwnCopyBody>) => void
  stage: (id: string, stage: WorkspaceCopyStageBody) => void
  took: (
    id: string,
    came: Omit<
      Extract<
        WorkspaceCopyMarkBody,
        {
          kind: 'took'
        }
      >,
      'kind' | 'atMs'
    >,
  ) => void
  sentBack: (
    id: string,
    why: Extract<
      WorkspaceCopyStageBody,
      {
        kind: 'rework'
      }
    >['why'],
    places?: Look['places'],
  ) => void
  look: (id: string, look: Partial<Look>) => undefined
  land(
    id: string,
    files: Files,
    given?: Partial<WorkspaceOwnLandingBody> & Partial<Pick<Held, 'settled'>>,
  ): string
  landingOfAnother(files: Files): string
  copies: () => (
    | {
        readonly changedAtMs: number
        readonly copy: string
        readonly directory: string
        readonly kind: 'own'
        readonly marks: readonly (
          | {
              readonly atMs: number
              readonly by: readonly (
                | {
                    readonly kind: 'named'
                    readonly landing: string
                    readonly name: string
                  }
                | {
                    readonly kind: 'another-participant'
                  }
              )[]
              readonly files: {
                readonly count: number
                readonly first: readonly string[]
              }
              readonly kind: 'took'
              readonly notTaken: readonly {
                readonly how:
                  | 'file-and-directory'
                  | 'gone-and-changed'
                  | 'same-lines'
                  | 'whole-file'
                readonly inCopy: 'both' | 'own' | 'theirs'
                readonly lines: readonly number[]
                readonly path: string
                readonly with: readonly (
                  | {
                      readonly kind: 'named'
                      readonly landing: string
                      readonly name: string
                    }
                  | {
                      readonly kind: 'another-participant'
                    }
                )[]
              }[]
            }
          | {
              readonly atMs: number
              readonly kind: 'sent-back'
              readonly why:
                | 'brought-in'
                | 'check-failed'
                | 'clashing'
                | 'markers-left'
                | 'settings-unreadable'
                | 'still-changing'
                | 'unchecked'
            }
          | {
              readonly atMs: number
              readonly kind: 'landed'
              readonly landing: string
            }
        )[]
        readonly name: string
        readonly session: {
          readonly callId: string | null
          readonly dispatchedBy: string | null
          readonly isArchived: boolean
          readonly session: string
        } | null
        readonly source: string
        readonly stage:
          | {
              readonly kind: 'building' | 'taking-in' | 'writing'
            }
          | {
              readonly kind: 'working'
              readonly notYet: string | null
            }
          | {
              readonly ahead: number
              readonly kind: 'waiting'
            }
          | {
              readonly command: string
              readonly kind: 'checking'
              readonly sinceMs: number
            }
          | {
              readonly isPartly: boolean
              readonly kind: 'rework'
              readonly timesSentBack: number
              readonly why:
                | {
                    readonly clashes: readonly {
                      readonly how:
                        | 'file-and-directory'
                        | 'gone-and-changed'
                        | 'same-lines'
                        | 'whole-file'
                      readonly inCopy: 'both' | 'own' | 'theirs'
                      readonly lines: readonly number[]
                      readonly path: string
                      readonly with: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                    }[]
                    readonly count: number
                    readonly kind: 'clashing'
                  }
                | {
                    readonly files: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly kind: 'markers-left' | 'still-changing'
                  }
                | {
                    readonly by: readonly (
                      | {
                          readonly kind: 'named'
                          readonly landing: string
                          readonly name: string
                        }
                      | {
                          readonly kind: 'another-participant'
                        }
                    )[]
                    readonly files: {
                      readonly count: number
                      readonly first: readonly string[]
                    }
                    readonly kind: 'brought-in'
                  }
                | {
                    readonly brief: string | null
                    readonly command: string
                    readonly kind: 'check-failed'
                    readonly said: string
                  }
                | {
                    readonly command: string
                    readonly kind: 'unchecked'
                    readonly reason: string
                  }
                | {
                    readonly file: string
                    readonly kind: 'settings-unreadable'
                    readonly reason: string
                  }
            }
          | {
              readonly isPartly: boolean
              readonly kind: 'stopped'
              readonly why:
                | {
                    readonly kind:
                      | 'copy-away'
                      | 'copy-gone'
                      | 'round-failed'
                      | 'source-away'
                      | 'source-gone'
                      | 'unsupported'
                    readonly reason: string
                  }
                | {
                    readonly kind:
                      | 'not-permitted'
                      | 'out-of-time'
                      | 'round-cancelled'
                      | 'source-keeps-changing'
                  }
                | {
                    readonly kind: 'other-branch'
                    readonly now: string | null
                    readonly was: string | null
                  }
                | {
                    readonly kind: 'under-way'
                    readonly what: string
                  }
                | {
                    readonly count: number
                    readonly files: readonly {
                      readonly path: string
                      readonly why:
                        | 'changing'
                        | 'file-system'
                        | 'in-the-way'
                        | 'link'
                        | 'not-allowed'
                        | 'read-only'
                        | 'shared'
                        | 'too-large'
                    }[]
                    readonly kind: 'cannot-write' | 'copy-cannot-take'
                  }
                | {
                    readonly kind: 'no-room'
                    readonly missingBytes: number | null
                  }
                | {
                    readonly kind: 'given-up'
                    readonly rework:
                      | {
                          readonly clashes: readonly {
                            readonly how:
                              | 'file-and-directory'
                              | 'gone-and-changed'
                              | 'same-lines'
                              | 'whole-file'
                            readonly inCopy: 'both' | 'own' | 'theirs'
                            readonly lines: readonly number[]
                            readonly path: string
                            readonly with: readonly (
                              | {
                                  readonly kind: 'named'
                                  readonly landing: string
                                  readonly name: string
                                }
                              | {
                                  readonly kind: 'another-participant'
                                }
                            )[]
                          }[]
                          readonly count: number
                          readonly kind: 'clashing'
                        }
                      | {
                          readonly files: {
                            readonly count: number
                            readonly first: readonly string[]
                          }
                          readonly kind: 'markers-left' | 'still-changing'
                        }
                      | {
                          readonly by: readonly (
                            | {
                                readonly kind: 'named'
                                readonly landing: string
                                readonly name: string
                              }
                            | {
                                readonly kind: 'another-participant'
                              }
                          )[]
                          readonly files: {
                            readonly count: number
                            readonly first: readonly string[]
                          }
                          readonly kind: 'brought-in'
                        }
                      | {
                          readonly brief: string | null
                          readonly command: string
                          readonly kind: 'check-failed'
                          readonly said: string
                        }
                      | {
                          readonly command: string
                          readonly kind: 'unchecked'
                          readonly reason: string
                        }
                      | {
                          readonly file: string
                          readonly kind: 'settings-unreadable'
                          readonly reason: string
                        }
                  }
            }
          | {
              readonly kind: 'done'
              readonly landed: {
                readonly isOut: boolean
                readonly landing: string
              } | null
            }
          | {
              readonly as:
                | {
                    readonly why: 'all-landed'
                  }
                | {
                    readonly repositoriesNotKept: {
                      readonly count: number
                      readonly first: readonly string[]
                    } | null
                    readonly why: 'discarded'
                  }
                | {
                    readonly reason: string
                    readonly why: 'not-built'
                  }
              readonly keptUntilMs: number
              readonly kind: 'closed'
              readonly landed: {
                readonly isOut: boolean
                readonly landing: string
              } | null
            }
        readonly startedAtMs: number
      }
    | {
        readonly changedAtMs: number
        readonly copy: string
        readonly keptUntilMs: number | null
        readonly kind: 'another-participant'
        readonly mayDiscard: boolean
        readonly source: string
        readonly stage:
          | 'building'
          | 'checking'
          | 'closed'
          | 'done'
          | 'rework'
          | 'stopped'
          | 'taking-in'
          | 'waiting'
          | 'working'
          | 'writing'
        readonly startedAtMs: number
      }
  )[]
  landings: () => (
    | {
        readonly about: string
        readonly aside: readonly {
          readonly overwritten: string
          readonly path: string
        }[]
        readonly atMs: number
        readonly checked:
          | {
              readonly command: string
              readonly kind: 'passed'
            }
          | {
              readonly kind: 'no-check'
            }
          | {
              readonly kind: 'unchecked'
              readonly reason: string
            }
        readonly commits: number
        readonly copy: string
        readonly files: {
          readonly count: number
          readonly first: readonly string[]
        }
        readonly isPartly: boolean
        readonly kind: 'own'
        readonly landing: string
        readonly name: string
        readonly source: string
        readonly standing:
          | {
              readonly couldNot?: {
                readonly atMs: number
                readonly toward: 'in' | 'out'
                readonly why:
                  | {
                      readonly kind:
                        | 'copy-away'
                        | 'copy-gone'
                        | 'round-failed'
                        | 'source-away'
                        | 'source-gone'
                        | 'unsupported'
                      readonly reason: string
                    }
                  | {
                      readonly kind:
                        | 'not-permitted'
                        | 'out-of-time'
                        | 'round-cancelled'
                        | 'source-keeps-changing'
                    }
                  | {
                      readonly kind: 'other-branch'
                      readonly now: string | null
                      readonly was: string | null
                    }
                  | {
                      readonly kind: 'under-way'
                      readonly what: string
                    }
                  | {
                      readonly count: number
                      readonly files: readonly {
                        readonly path: string
                        readonly why:
                          | 'changing'
                          | 'file-system'
                          | 'in-the-way'
                          | 'link'
                          | 'not-allowed'
                          | 'read-only'
                          | 'shared'
                          | 'too-large'
                      }[]
                      readonly kind: 'cannot-write' | 'copy-cannot-take'
                    }
                  | {
                      readonly kind: 'no-room'
                      readonly missingBytes: number | null
                    }
                  | {
                      readonly kind: 'given-up'
                      readonly rework:
                        | {
                            readonly clashes: readonly {
                              readonly how:
                                | 'file-and-directory'
                                | 'gone-and-changed'
                                | 'same-lines'
                                | 'whole-file'
                              readonly inCopy: 'both' | 'own' | 'theirs'
                              readonly lines: readonly number[]
                              readonly path: string
                              readonly with: readonly (
                                | {
                                    readonly kind: 'named'
                                    readonly landing: string
                                    readonly name: string
                                  }
                                | {
                                    readonly kind: 'another-participant'
                                  }
                              )[]
                            }[]
                            readonly count: number
                            readonly kind: 'clashing'
                          }
                        | {
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'markers-left' | 'still-changing'
                          }
                        | {
                            readonly by: readonly (
                              | {
                                  readonly kind: 'named'
                                  readonly landing: string
                                  readonly name: string
                                }
                              | {
                                  readonly kind: 'another-participant'
                                }
                            )[]
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'brought-in'
                          }
                        | {
                            readonly brief: string | null
                            readonly command: string
                            readonly kind: 'check-failed'
                            readonly said: string
                          }
                        | {
                            readonly command: string
                            readonly kind: 'unchecked'
                            readonly reason: string
                          }
                        | {
                            readonly file: string
                            readonly kind: 'settings-unreadable'
                            readonly reason: string
                          }
                    }
              }
              readonly kind: 'in'
              readonly untilMs: number | null
            }
          | {
              readonly atMs: number
              readonly couldNot?: {
                readonly atMs: number
                readonly toward: 'in' | 'out'
                readonly why:
                  | {
                      readonly kind:
                        | 'copy-away'
                        | 'copy-gone'
                        | 'round-failed'
                        | 'source-away'
                        | 'source-gone'
                        | 'unsupported'
                      readonly reason: string
                    }
                  | {
                      readonly kind:
                        | 'not-permitted'
                        | 'out-of-time'
                        | 'round-cancelled'
                        | 'source-keeps-changing'
                    }
                  | {
                      readonly kind: 'other-branch'
                      readonly now: string | null
                      readonly was: string | null
                    }
                  | {
                      readonly kind: 'under-way'
                      readonly what: string
                    }
                  | {
                      readonly count: number
                      readonly files: readonly {
                        readonly path: string
                        readonly why:
                          | 'changing'
                          | 'file-system'
                          | 'in-the-way'
                          | 'link'
                          | 'not-allowed'
                          | 'read-only'
                          | 'shared'
                          | 'too-large'
                      }[]
                      readonly kind: 'cannot-write' | 'copy-cannot-take'
                    }
                  | {
                      readonly kind: 'no-room'
                      readonly missingBytes: number | null
                    }
                  | {
                      readonly kind: 'given-up'
                      readonly rework:
                        | {
                            readonly clashes: readonly {
                              readonly how:
                                | 'file-and-directory'
                                | 'gone-and-changed'
                                | 'same-lines'
                                | 'whole-file'
                              readonly inCopy: 'both' | 'own' | 'theirs'
                              readonly lines: readonly number[]
                              readonly path: string
                              readonly with: readonly (
                                | {
                                    readonly kind: 'named'
                                    readonly landing: string
                                    readonly name: string
                                  }
                                | {
                                    readonly kind: 'another-participant'
                                  }
                              )[]
                            }[]
                            readonly count: number
                            readonly kind: 'clashing'
                          }
                        | {
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'markers-left' | 'still-changing'
                          }
                        | {
                            readonly by: readonly (
                              | {
                                  readonly kind: 'named'
                                  readonly landing: string
                                  readonly name: string
                                }
                              | {
                                  readonly kind: 'another-participant'
                                }
                            )[]
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'brought-in'
                          }
                        | {
                            readonly brief: string | null
                            readonly command: string
                            readonly kind: 'check-failed'
                            readonly said: string
                          }
                        | {
                            readonly command: string
                            readonly kind: 'unchecked'
                            readonly reason: string
                          }
                        | {
                            readonly file: string
                            readonly kind: 'settings-unreadable'
                            readonly reason: string
                          }
                    }
              }
              readonly kind: 'out'
              readonly notThere?: {
                readonly count: number
                readonly first: readonly string[]
              }
              readonly untilMs: number | null
            }
          | {
              readonly kind: 'going'
              readonly toward: 'in' | 'out'
              readonly waitsFor:
                | {
                    readonly kind: 'named'
                    readonly landing: string
                    readonly name: string
                  }
                | {
                    readonly kind: 'another-participant'
                  }
                | null
            }
          | {
              readonly kind: 'entangled'
              readonly moved: {
                readonly count: number
                readonly first: readonly string[]
              }
              readonly places: readonly {
                readonly lines: readonly number[]
                readonly path: string
              }[]
              readonly sorting:
                | {
                    readonly kind: 'asked'
                    readonly session: string
                  }
                | {
                    readonly kind: 'nobody'
                  }
                | {
                    readonly atMs: number
                    readonly kind: 'sorted'
                    readonly landing: string | null
                    readonly session: string
                  }
                | {
                    readonly kind: 'not-sorted'
                    readonly reason: string
                    readonly session: string
                  }
              readonly toward: 'in' | 'out'
              readonly with: readonly (
                | {
                    readonly kind: 'named'
                    readonly landing: string
                    readonly name: string
                  }
                | {
                    readonly kind: 'another-participant'
                  }
              )[]
            }
      }
    | {
        readonly atMs: number
        readonly checked: 'no-check' | 'passed' | 'unchecked'
        readonly files: {
          readonly count: number
          readonly first: readonly string[]
        }
        readonly isPartly: boolean
        readonly kind: 'another-participant'
        readonly landing: string
        readonly mayUndo: boolean
        readonly source: string
        readonly standing:
          | {
              readonly couldNot?: {
                readonly atMs: number
                readonly toward: 'in' | 'out'
                readonly why:
                  | {
                      readonly kind:
                        | 'copy-away'
                        | 'copy-gone'
                        | 'round-failed'
                        | 'source-away'
                        | 'source-gone'
                        | 'unsupported'
                      readonly reason: string
                    }
                  | {
                      readonly kind:
                        | 'not-permitted'
                        | 'out-of-time'
                        | 'round-cancelled'
                        | 'source-keeps-changing'
                    }
                  | {
                      readonly kind: 'other-branch'
                      readonly now: string | null
                      readonly was: string | null
                    }
                  | {
                      readonly kind: 'under-way'
                      readonly what: string
                    }
                  | {
                      readonly count: number
                      readonly files: readonly {
                        readonly path: string
                        readonly why:
                          | 'changing'
                          | 'file-system'
                          | 'in-the-way'
                          | 'link'
                          | 'not-allowed'
                          | 'read-only'
                          | 'shared'
                          | 'too-large'
                      }[]
                      readonly kind: 'cannot-write' | 'copy-cannot-take'
                    }
                  | {
                      readonly kind: 'no-room'
                      readonly missingBytes: number | null
                    }
                  | {
                      readonly kind: 'given-up'
                      readonly rework:
                        | {
                            readonly clashes: readonly {
                              readonly how:
                                | 'file-and-directory'
                                | 'gone-and-changed'
                                | 'same-lines'
                                | 'whole-file'
                              readonly inCopy: 'both' | 'own' | 'theirs'
                              readonly lines: readonly number[]
                              readonly path: string
                              readonly with: readonly (
                                | {
                                    readonly kind: 'named'
                                    readonly landing: string
                                    readonly name: string
                                  }
                                | {
                                    readonly kind: 'another-participant'
                                  }
                              )[]
                            }[]
                            readonly count: number
                            readonly kind: 'clashing'
                          }
                        | {
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'markers-left' | 'still-changing'
                          }
                        | {
                            readonly by: readonly (
                              | {
                                  readonly kind: 'named'
                                  readonly landing: string
                                  readonly name: string
                                }
                              | {
                                  readonly kind: 'another-participant'
                                }
                            )[]
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'brought-in'
                          }
                        | {
                            readonly brief: string | null
                            readonly command: string
                            readonly kind: 'check-failed'
                            readonly said: string
                          }
                        | {
                            readonly command: string
                            readonly kind: 'unchecked'
                            readonly reason: string
                          }
                        | {
                            readonly file: string
                            readonly kind: 'settings-unreadable'
                            readonly reason: string
                          }
                    }
              }
              readonly kind: 'in'
              readonly untilMs: number | null
            }
          | {
              readonly atMs: number
              readonly couldNot?: {
                readonly atMs: number
                readonly toward: 'in' | 'out'
                readonly why:
                  | {
                      readonly kind:
                        | 'copy-away'
                        | 'copy-gone'
                        | 'round-failed'
                        | 'source-away'
                        | 'source-gone'
                        | 'unsupported'
                      readonly reason: string
                    }
                  | {
                      readonly kind:
                        | 'not-permitted'
                        | 'out-of-time'
                        | 'round-cancelled'
                        | 'source-keeps-changing'
                    }
                  | {
                      readonly kind: 'other-branch'
                      readonly now: string | null
                      readonly was: string | null
                    }
                  | {
                      readonly kind: 'under-way'
                      readonly what: string
                    }
                  | {
                      readonly count: number
                      readonly files: readonly {
                        readonly path: string
                        readonly why:
                          | 'changing'
                          | 'file-system'
                          | 'in-the-way'
                          | 'link'
                          | 'not-allowed'
                          | 'read-only'
                          | 'shared'
                          | 'too-large'
                      }[]
                      readonly kind: 'cannot-write' | 'copy-cannot-take'
                    }
                  | {
                      readonly kind: 'no-room'
                      readonly missingBytes: number | null
                    }
                  | {
                      readonly kind: 'given-up'
                      readonly rework:
                        | {
                            readonly clashes: readonly {
                              readonly how:
                                | 'file-and-directory'
                                | 'gone-and-changed'
                                | 'same-lines'
                                | 'whole-file'
                              readonly inCopy: 'both' | 'own' | 'theirs'
                              readonly lines: readonly number[]
                              readonly path: string
                              readonly with: readonly (
                                | {
                                    readonly kind: 'named'
                                    readonly landing: string
                                    readonly name: string
                                  }
                                | {
                                    readonly kind: 'another-participant'
                                  }
                              )[]
                            }[]
                            readonly count: number
                            readonly kind: 'clashing'
                          }
                        | {
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'markers-left' | 'still-changing'
                          }
                        | {
                            readonly by: readonly (
                              | {
                                  readonly kind: 'named'
                                  readonly landing: string
                                  readonly name: string
                                }
                              | {
                                  readonly kind: 'another-participant'
                                }
                            )[]
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'brought-in'
                          }
                        | {
                            readonly brief: string | null
                            readonly command: string
                            readonly kind: 'check-failed'
                            readonly said: string
                          }
                        | {
                            readonly command: string
                            readonly kind: 'unchecked'
                            readonly reason: string
                          }
                        | {
                            readonly file: string
                            readonly kind: 'settings-unreadable'
                            readonly reason: string
                          }
                    }
              }
              readonly kind: 'out'
              readonly notThere?: {
                readonly count: number
                readonly first: readonly string[]
              }
              readonly untilMs: number | null
            }
          | {
              readonly kind: 'going'
              readonly toward: 'in' | 'out'
              readonly waitsFor:
                | {
                    readonly kind: 'named'
                    readonly landing: string
                    readonly name: string
                  }
                | {
                    readonly kind: 'another-participant'
                  }
                | null
            }
          | {
              readonly kind: 'entangled'
              readonly moved: {
                readonly count: number
                readonly first: readonly string[]
              }
              readonly places: readonly {
                readonly lines: readonly number[]
                readonly path: string
              }[]
              readonly sorting:
                | {
                    readonly kind: 'asked'
                    readonly session: string
                  }
                | {
                    readonly kind: 'nobody'
                  }
                | {
                    readonly atMs: number
                    readonly kind: 'sorted'
                    readonly landing: string | null
                    readonly session: string
                  }
                | {
                    readonly kind: 'not-sorted'
                    readonly reason: string
                    readonly session: string
                  }
              readonly toward: 'in' | 'out'
              readonly with: readonly (
                | {
                    readonly kind: 'named'
                    readonly landing: string
                    readonly name: string
                  }
                | {
                    readonly kind: 'another-participant'
                  }
              )[]
            }
      }
  )[]
  standing: (landing: string) =>
    | {
        readonly couldNot?: {
          readonly atMs: number
          readonly toward: 'in' | 'out'
          readonly why:
            | {
                readonly kind:
                  | 'copy-away'
                  | 'copy-gone'
                  | 'round-failed'
                  | 'source-away'
                  | 'source-gone'
                  | 'unsupported'
                readonly reason: string
              }
            | {
                readonly kind:
                  | 'not-permitted'
                  | 'out-of-time'
                  | 'round-cancelled'
                  | 'source-keeps-changing'
              }
            | {
                readonly kind: 'other-branch'
                readonly now: string | null
                readonly was: string | null
              }
            | {
                readonly kind: 'under-way'
                readonly what: string
              }
            | {
                readonly count: number
                readonly files: readonly {
                  readonly path: string
                  readonly why:
                    | 'changing'
                    | 'file-system'
                    | 'in-the-way'
                    | 'link'
                    | 'not-allowed'
                    | 'read-only'
                    | 'shared'
                    | 'too-large'
                }[]
                readonly kind: 'cannot-write' | 'copy-cannot-take'
              }
            | {
                readonly kind: 'no-room'
                readonly missingBytes: number | null
              }
            | {
                readonly kind: 'given-up'
                readonly rework:
                  | {
                      readonly clashes: readonly {
                        readonly how:
                          | 'file-and-directory'
                          | 'gone-and-changed'
                          | 'same-lines'
                          | 'whole-file'
                        readonly inCopy: 'both' | 'own' | 'theirs'
                        readonly lines: readonly number[]
                        readonly path: string
                        readonly with: readonly (
                          | {
                              readonly kind: 'named'
                              readonly landing: string
                              readonly name: string
                            }
                          | {
                              readonly kind: 'another-participant'
                            }
                        )[]
                      }[]
                      readonly count: number
                      readonly kind: 'clashing'
                    }
                  | {
                      readonly files: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly kind: 'markers-left' | 'still-changing'
                    }
                  | {
                      readonly by: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                      readonly files: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly kind: 'brought-in'
                    }
                  | {
                      readonly brief: string | null
                      readonly command: string
                      readonly kind: 'check-failed'
                      readonly said: string
                    }
                  | {
                      readonly command: string
                      readonly kind: 'unchecked'
                      readonly reason: string
                    }
                  | {
                      readonly file: string
                      readonly kind: 'settings-unreadable'
                      readonly reason: string
                    }
              }
        }
        readonly kind: 'in'
        readonly untilMs: number | null
      }
    | {
        readonly atMs: number
        readonly couldNot?: {
          readonly atMs: number
          readonly toward: 'in' | 'out'
          readonly why:
            | {
                readonly kind:
                  | 'copy-away'
                  | 'copy-gone'
                  | 'round-failed'
                  | 'source-away'
                  | 'source-gone'
                  | 'unsupported'
                readonly reason: string
              }
            | {
                readonly kind:
                  | 'not-permitted'
                  | 'out-of-time'
                  | 'round-cancelled'
                  | 'source-keeps-changing'
              }
            | {
                readonly kind: 'other-branch'
                readonly now: string | null
                readonly was: string | null
              }
            | {
                readonly kind: 'under-way'
                readonly what: string
              }
            | {
                readonly count: number
                readonly files: readonly {
                  readonly path: string
                  readonly why:
                    | 'changing'
                    | 'file-system'
                    | 'in-the-way'
                    | 'link'
                    | 'not-allowed'
                    | 'read-only'
                    | 'shared'
                    | 'too-large'
                }[]
                readonly kind: 'cannot-write' | 'copy-cannot-take'
              }
            | {
                readonly kind: 'no-room'
                readonly missingBytes: number | null
              }
            | {
                readonly kind: 'given-up'
                readonly rework:
                  | {
                      readonly clashes: readonly {
                        readonly how:
                          | 'file-and-directory'
                          | 'gone-and-changed'
                          | 'same-lines'
                          | 'whole-file'
                        readonly inCopy: 'both' | 'own' | 'theirs'
                        readonly lines: readonly number[]
                        readonly path: string
                        readonly with: readonly (
                          | {
                              readonly kind: 'named'
                              readonly landing: string
                              readonly name: string
                            }
                          | {
                              readonly kind: 'another-participant'
                            }
                        )[]
                      }[]
                      readonly count: number
                      readonly kind: 'clashing'
                    }
                  | {
                      readonly files: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly kind: 'markers-left' | 'still-changing'
                    }
                  | {
                      readonly by: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                      readonly files: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly kind: 'brought-in'
                    }
                  | {
                      readonly brief: string | null
                      readonly command: string
                      readonly kind: 'check-failed'
                      readonly said: string
                    }
                  | {
                      readonly command: string
                      readonly kind: 'unchecked'
                      readonly reason: string
                    }
                  | {
                      readonly file: string
                      readonly kind: 'settings-unreadable'
                      readonly reason: string
                    }
              }
        }
        readonly kind: 'out'
        readonly notThere?: {
          readonly count: number
          readonly first: readonly string[]
        }
        readonly untilMs: number | null
      }
    | {
        readonly kind: 'going'
        readonly toward: 'in' | 'out'
        readonly waitsFor:
          | {
              readonly kind: 'named'
              readonly landing: string
              readonly name: string
            }
          | {
              readonly kind: 'another-participant'
            }
          | null
      }
    | {
        readonly kind: 'entangled'
        readonly moved: {
          readonly count: number
          readonly first: readonly string[]
        }
        readonly places: readonly {
          readonly lines: readonly number[]
          readonly path: string
        }[]
        readonly sorting:
          | {
              readonly kind: 'asked'
              readonly session: string
            }
          | {
              readonly kind: 'nobody'
            }
          | {
              readonly atMs: number
              readonly kind: 'sorted'
              readonly landing: string | null
              readonly session: string
            }
          | {
              readonly kind: 'not-sorted'
              readonly reason: string
              readonly session: string
            }
        readonly toward: 'in' | 'out'
        readonly with: readonly (
          | {
              readonly kind: 'named'
              readonly landing: string
              readonly name: string
            }
          | {
              readonly kind: 'another-participant'
            }
        )[]
      }
  entangle: (landing: string, knot: Omit<Entangled, 'kind' | 'toward'>) => undefined
  renamedSince: (landing: string, ...paths: readonly string[]) => undefined
  settle(): void
  stand: (id: string, standing: WorkspaceLandingStandingBody) => void
  calls: CopyCalls
  observe: {
    'observe-copies': (
      _asked: unknown,
      {
        signal,
      }: Readonly<{
        signal: AbortSignal
      }>,
    ) => AsyncGenerator<import('./answering.ts').CopiesFrame, import('./observing.ts').CopiesEnd>
  }
  observers: () => number
  tell: (source?: string) => void
  asked: Readonly<{
    operation: CopyOperationName
    body: unknown
  }>[]
  now: () => number
  supports: (
    now:
      | {
          readonly kind: 'supported'
        }
      | {
          readonly kind: 'unsupported'
          readonly reason: string
        },
  ) => void
  answers: <K extends CopyOperationName>(name: K, answer: AnswerOf<K>) => undefined
  offline(now: boolean): void
}
export {}
```

## 声明文件 `testing/index.d.ts`

```ts
export { CREW_STEPS, crewOf, type CrewStep } from './crew.ts'
export {
  fakeCopies,
  KEPT_COPY_MS,
  KEPT_LANDING_MS,
  type FakeCopies,
  type FakeCopiesOptions,
  type SideOfFile,
} from './fake-copies.ts'
```

## 声明文件 `testing/observing.d.ts`

```ts
import type { CopiesFrame } from './answering.ts'
export type CopiesEnd =
  | Readonly<{
      kind: 'aborted' | 'unavailable' | 'uncertain'
    }>
  | Readonly<{
      kind: 'ended'
      reason: 'denied' | 'unavailable'
    }>
export declare function createObserving(): {
  observe: (
    _asked: unknown,
    {
      signal,
    }: Readonly<{
      signal: AbortSignal
    }>,
  ) => AsyncGenerator<CopiesFrame, CopiesEnd>
  observers: () => number
  tell: (source?: string) => void
  end: (why: CopiesEnd) => void
}
```

## 声明文件 `workspace-protocol.d.ts`

```ts
import { type RuleValue } from '@omne-harness/public-contract'
declare const summary: {
  readonly kind: 'object'
  readonly fields: {
    readonly workspace: {
      readonly rule: {
        readonly kind: 'text'
      }
    }
    readonly type: {
      readonly rule: {
        readonly kind: 'text'
      }
    }
    readonly standing: {
      readonly rule: {
        readonly kind: 'literal'
        readonly values: readonly ['participant', 'admin', 'owner']
      }
    }
  }
}
declare const instance: {
  readonly kind: 'object'
  readonly fields: {
    readonly instance: {
      rule: {
        readonly kind: 'text'
      }
    }
    readonly address: {
      rule: {
        readonly kind: 'text'
      }
    }
    readonly copyOf: {
      readonly rule: {
        readonly kind: 'text'
      }
      readonly optional: true
      readonly since: 5
    }
    readonly availability: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['available']
                }
              }
              readonly directory: {
                rule: {
                  readonly kind: 'text'
                }
              }
              readonly basis: {
                rule: {
                  readonly kind: 'text'
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['unavailable']
                }
              }
              readonly reason: {
                rule: {
                  readonly kind: 'text'
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['unknown']
                }
              }
            }
          },
        ]
      }
    }
  }
}
declare const view: {
  readonly kind: 'object'
  readonly fields: {
    readonly workspace: {
      readonly rule: {
        readonly kind: 'text'
      }
    }
    readonly type: {
      readonly rule: {
        readonly kind: 'text'
      }
    }
    readonly standing: {
      readonly rule: {
        readonly kind: 'literal'
        readonly values: readonly ['participant', 'admin', 'owner']
      }
    }
    readonly instances: {
      rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'object'
          readonly fields: {
            readonly instance: {
              rule: {
                readonly kind: 'text'
              }
            }
            readonly address: {
              rule: {
                readonly kind: 'text'
              }
            }
            readonly copyOf: {
              readonly rule: {
                readonly kind: 'text'
              }
              readonly optional: true
              readonly since: 5
            }
            readonly availability: {
              rule: {
                readonly kind: 'one-of'
                readonly rules: readonly [
                  {
                    readonly kind: 'object'
                    readonly fields: {
                      readonly kind: {
                        rule: {
                          readonly kind: 'literal'
                          readonly values: ['available']
                        }
                      }
                      readonly directory: {
                        rule: {
                          readonly kind: 'text'
                        }
                      }
                      readonly basis: {
                        rule: {
                          readonly kind: 'text'
                        }
                      }
                    }
                  },
                  {
                    readonly kind: 'object'
                    readonly fields: {
                      readonly kind: {
                        rule: {
                          readonly kind: 'literal'
                          readonly values: ['unavailable']
                        }
                      }
                      readonly reason: {
                        rule: {
                          readonly kind: 'text'
                        }
                      }
                    }
                  },
                  {
                    readonly kind: 'object'
                    readonly fields: {
                      readonly kind: {
                        rule: {
                          readonly kind: 'literal'
                          readonly values: ['unknown']
                        }
                      }
                    }
                  },
                ]
              }
            }
          }
        }
      }
    }
  }
}
declare const fileEntry: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['file']
          }
        }
        readonly bytes: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly modifiedMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly name: {
          readonly rule: {
            readonly kind: 'string'
          }
        }
        readonly ignored: {
          readonly rule: {
            readonly kind: 'boolean'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['directory']
          }
        }
        readonly modifiedMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly name: {
          readonly rule: {
            readonly kind: 'string'
          }
        }
        readonly ignored: {
          readonly rule: {
            readonly kind: 'boolean'
          }
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['link']
          }
        }
        readonly name: {
          readonly rule: {
            readonly kind: 'string'
          }
        }
        readonly ignored: {
          readonly rule: {
            readonly kind: 'boolean'
          }
        }
      }
    },
  ]
}
declare const hit: {
  readonly kind: 'object'
  readonly fields: {
    readonly path: {
      rule: {
        readonly kind: 'string'
      }
    }
    readonly kind: {
      rule: {
        readonly kind: 'literal'
        readonly values: readonly ['file', 'directory', 'link']
      }
    }
    readonly line: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly number: {
                rule: {
                  readonly kind: 'count'
                }
              }
              readonly excerpt: {
                rule: {
                  readonly kind: 'string'
                }
              }
            }
          },
          {
            readonly kind: 'null'
          },
        ]
      }
    }
  }
}
declare const looked: {
  readonly kind: 'one-of'
  readonly rules: readonly [
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['file']
          }
        }
        readonly bytes: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly modifiedMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly ignored: {
          readonly rule: {
            readonly kind: 'boolean'
          }
        }
        readonly saving: {
          readonly rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['offered']
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['absent']
                    }
                  }
                  readonly why: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: readonly [
                        'platform',
                        'file-system',
                        'nowhere-to-keep',
                        'no-access',
                        'too-large',
                        'shared',
                      ]
                    }
                  }
                }
              },
            ]
          }
          readonly optional: true
          readonly since: 3
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['directory']
          }
        }
        readonly modifiedMs: {
          readonly rule: {
            readonly kind: 'count'
          }
        }
        readonly ignored: {
          readonly rule: {
            readonly kind: 'boolean'
          }
        }
        readonly saving: {
          readonly rule: {
            readonly kind: 'one-of'
            readonly rules: readonly [
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['offered']
                    }
                  }
                }
              },
              {
                readonly kind: 'object'
                readonly fields: {
                  readonly kind: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: ['absent']
                    }
                  }
                  readonly why: {
                    rule: {
                      readonly kind: 'literal'
                      readonly values: readonly [
                        'platform',
                        'file-system',
                        'nowhere-to-keep',
                        'no-access',
                        'too-large',
                        'shared',
                      ]
                    }
                  }
                }
              },
            ]
          }
          readonly optional: true
          readonly since: 3
        }
      }
    },
    {
      readonly kind: 'object'
      readonly fields: {
        readonly kind: {
          rule: {
            readonly kind: 'literal'
            readonly values: ['link']
          }
        }
        readonly ignored: {
          readonly rule: {
            readonly kind: 'boolean'
          }
        }
      }
    },
  ]
}
declare const change: {
  readonly kind: 'object'
  readonly fields: {
    readonly files: {
      rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'string'
        }
      }
    }
    readonly moved: {
      rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'object'
          readonly fields: {
            readonly from: {
              rule: {
                readonly kind: 'string'
              }
            }
            readonly to: {
              rule: {
                readonly kind: 'string'
              }
            }
          }
        }
      }
    }
    readonly by: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['named']
                }
              }
              readonly name: {
                rule: {
                  readonly kind: 'string'
                }
              }
              readonly who: {
                readonly rule: {
                  readonly kind: 'literal'
                  readonly values: readonly ['person', 'agent']
                }
                readonly optional: true
                readonly since: 3
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['another-participant']
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['unknown']
                }
              }
            }
          },
        ]
      }
    }
  }
}
declare const recorded: {
  readonly kind: 'object'
  readonly fields: {
    readonly position: {
      rule: {
        readonly kind: 'count'
      }
    }
    readonly by: {
      rule: {
        readonly kind: 'object'
        readonly fields: {
          readonly kind: {
            rule: {
              readonly kind: 'literal'
              readonly values: readonly ['person', 'agent', 'another-participant']
            }
          }
        }
      }
    }
    readonly files: {
      rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'one-of'
          readonly rules: readonly [
            {
              readonly kind: 'object'
              readonly fields: {
                readonly kind: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: ['written']
                  }
                }
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
                readonly version: {
                  rule: {
                    readonly kind: 'one-of'
                    readonly rules: readonly [
                      {
                        readonly kind: 'text'
                      },
                      {
                        readonly kind: 'null'
                      },
                    ]
                  }
                }
              }
            },
            {
              readonly kind: 'object'
              readonly fields: {
                readonly kind: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: ['removed']
                  }
                }
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
              }
            },
            {
              readonly kind: 'object'
              readonly fields: {
                readonly kind: {
                  rule: {
                    readonly kind: 'literal'
                    readonly values: ['moved']
                  }
                }
                readonly from: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
                readonly path: {
                  rule: {
                    readonly kind: 'string'
                  }
                }
              }
            },
          ]
        }
      }
    }
  }
}
declare const conventionHere: {
  readonly kind: 'object'
  readonly fields: {
    readonly path: {
      rule: {
        readonly kind: 'string'
      }
    }
    readonly convention: {
      rule: {
        readonly kind: 'text'
      }
    }
    readonly writtenIn: {
      rule: {
        readonly kind: 'literal'
        readonly values: readonly ['shared', 'local']
      }
    }
    readonly standing: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['in-effect']
                }
              }
              readonly isThere: {
                rule: {
                  readonly kind: 'boolean'
                }
              }
              readonly title: {
                rule: {
                  readonly kind: 'string'
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['not-installed']
                }
              }
              readonly isThere: {
                rule: {
                  readonly kind: 'boolean'
                }
              }
              readonly stocked: {
                rule: {
                  readonly kind: 'one-of'
                  readonly rules: readonly [
                    {
                      readonly kind: 'object'
                      readonly fields: {
                        readonly plugin: {
                          readonly rule: {
                            readonly kind: 'text'
                          }
                        }
                        readonly version: {
                          readonly rule: {
                            readonly kind: 'text'
                          }
                        }
                        readonly title: {
                          rule: {
                            readonly kind: 'string'
                          }
                        }
                        readonly standing: {
                          rule: {
                            readonly kind: 'literal'
                            readonly values: readonly ['absent', 'held', 'disabled', 'other']
                          }
                        }
                      }
                    },
                    {
                      readonly kind: 'null'
                    },
                  ]
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['conflict']
                }
              }
              readonly by: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'text'
                  }
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['uninterpreted']
                }
              }
              readonly reason: {
                rule: {
                  readonly kind: 'string'
                }
              }
            }
          },
        ]
      }
    }
  }
}
declare const proposal: {
  readonly kind: 'object'
  readonly fields: {
    readonly path: {
      rule: {
        readonly kind: 'string'
      }
    }
    readonly convention: {
      rule: {
        readonly kind: 'text'
      }
    }
    readonly title: {
      rule: {
        readonly kind: 'string'
      }
    }
    readonly offer: {
      rule: {
        readonly kind: 'string'
      }
    }
    readonly from: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly plugin: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
              readonly version: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
            }
          },
          {
            readonly kind: 'null'
          },
        ]
      }
    }
  }
}
declare const conventionsHere: {
  readonly kind: 'object'
  readonly fields: {
    readonly declared: {
      rule: {
        readonly kind: 'one-of'
        readonly rules: readonly [
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['read']
                }
              }
              readonly directories: {
                rule: {
                  readonly kind: 'array'
                  readonly item: {
                    readonly kind: 'object'
                    readonly fields: {
                      readonly path: {
                        rule: {
                          readonly kind: 'string'
                        }
                      }
                      readonly convention: {
                        rule: {
                          readonly kind: 'text'
                        }
                      }
                      readonly writtenIn: {
                        rule: {
                          readonly kind: 'literal'
                          readonly values: readonly ['shared', 'local']
                        }
                      }
                      readonly standing: {
                        rule: {
                          readonly kind: 'one-of'
                          readonly rules: readonly [
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['in-effect']
                                  }
                                }
                                readonly isThere: {
                                  rule: {
                                    readonly kind: 'boolean'
                                  }
                                }
                                readonly title: {
                                  rule: {
                                    readonly kind: 'string'
                                  }
                                }
                              }
                            },
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['not-installed']
                                  }
                                }
                                readonly isThere: {
                                  rule: {
                                    readonly kind: 'boolean'
                                  }
                                }
                                readonly stocked: {
                                  rule: {
                                    readonly kind: 'one-of'
                                    readonly rules: readonly [
                                      {
                                        readonly kind: 'object'
                                        readonly fields: {
                                          readonly plugin: {
                                            readonly rule: {
                                              readonly kind: 'text'
                                            }
                                          }
                                          readonly version: {
                                            readonly rule: {
                                              readonly kind: 'text'
                                            }
                                          }
                                          readonly title: {
                                            rule: {
                                              readonly kind: 'string'
                                            }
                                          }
                                          readonly standing: {
                                            rule: {
                                              readonly kind: 'literal'
                                              readonly values: readonly [
                                                'absent',
                                                'held',
                                                'disabled',
                                                'other',
                                              ]
                                            }
                                          }
                                        }
                                      },
                                      {
                                        readonly kind: 'null'
                                      },
                                    ]
                                  }
                                }
                              }
                            },
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['conflict']
                                  }
                                }
                                readonly by: {
                                  rule: {
                                    readonly kind: 'array'
                                    readonly item: {
                                      readonly kind: 'text'
                                    }
                                  }
                                }
                              }
                            },
                            {
                              readonly kind: 'object'
                              readonly fields: {
                                readonly kind: {
                                  rule: {
                                    readonly kind: 'literal'
                                    readonly values: ['uninterpreted']
                                  }
                                }
                                readonly reason: {
                                  rule: {
                                    readonly kind: 'string'
                                  }
                                }
                              }
                            },
                          ]
                        }
                      }
                    }
                  }
                }
              }
              readonly total: {
                rule: {
                  readonly kind: 'count'
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['unreadable']
                }
              }
              readonly file: {
                readonly rule: {
                  readonly kind: 'string'
                }
              }
              readonly reason: {
                readonly rule: {
                  readonly kind: 'string'
                }
              }
            }
          },
          {
            readonly kind: 'object'
            readonly fields: {
              readonly kind: {
                rule: {
                  readonly kind: 'literal'
                  readonly values: ['file-refused']
                }
              }
              readonly file: {
                readonly rule: {
                  readonly kind: 'string'
                }
              }
              readonly refused: {
                readonly rule: {
                  readonly kind: 'text'
                }
              }
            }
          },
        ]
      }
    }
    readonly proposed: {
      rule: {
        readonly kind: 'array'
        readonly item: {
          readonly kind: 'object'
          readonly fields: {
            readonly path: {
              rule: {
                readonly kind: 'string'
              }
            }
            readonly convention: {
              rule: {
                readonly kind: 'text'
              }
            }
            readonly title: {
              rule: {
                readonly kind: 'string'
              }
            }
            readonly offer: {
              rule: {
                readonly kind: 'string'
              }
            }
            readonly from: {
              rule: {
                readonly kind: 'one-of'
                readonly rules: readonly [
                  {
                    readonly kind: 'object'
                    readonly fields: {
                      readonly plugin: {
                        readonly rule: {
                          readonly kind: 'text'
                        }
                      }
                      readonly version: {
                        readonly rule: {
                          readonly kind: 'text'
                        }
                      }
                    }
                  },
                  {
                    readonly kind: 'null'
                  },
                ]
              }
            }
          }
        }
      }
    }
  }
}
export declare const workspaceProtocol: {
  readonly operations: {
    readonly 'list-copies': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly copies: readonly (
            | {
                readonly changedAtMs: number
                readonly copy: string
                readonly directory: string
                readonly kind: 'own'
                readonly marks: readonly (
                  | {
                      readonly atMs: number
                      readonly by: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                      readonly files: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly kind: 'took'
                      readonly notTaken: readonly {
                        readonly how:
                          | 'file-and-directory'
                          | 'gone-and-changed'
                          | 'same-lines'
                          | 'whole-file'
                        readonly inCopy: 'both' | 'own' | 'theirs'
                        readonly lines: readonly number[]
                        readonly path: string
                        readonly with: readonly (
                          | {
                              readonly kind: 'named'
                              readonly landing: string
                              readonly name: string
                            }
                          | {
                              readonly kind: 'another-participant'
                            }
                        )[]
                      }[]
                    }
                  | {
                      readonly atMs: number
                      readonly kind: 'sent-back'
                      readonly why:
                        | 'brought-in'
                        | 'check-failed'
                        | 'clashing'
                        | 'markers-left'
                        | 'settings-unreadable'
                        | 'still-changing'
                        | 'unchecked'
                    }
                  | {
                      readonly atMs: number
                      readonly kind: 'landed'
                      readonly landing: string
                    }
                )[]
                readonly name: string
                readonly session: {
                  readonly callId: string | null
                  readonly dispatchedBy: string | null
                  readonly isArchived: boolean
                  readonly session: string
                } | null
                readonly source: string
                readonly stage:
                  | {
                      readonly kind: 'building' | 'taking-in' | 'writing'
                    }
                  | {
                      readonly kind: 'working'
                      readonly notYet: string | null
                    }
                  | {
                      readonly ahead: number
                      readonly kind: 'waiting'
                    }
                  | {
                      readonly command: string
                      readonly kind: 'checking'
                      readonly sinceMs: number
                    }
                  | {
                      readonly isPartly: boolean
                      readonly kind: 'rework'
                      readonly timesSentBack: number
                      readonly why:
                        | {
                            readonly clashes: readonly {
                              readonly how:
                                | 'file-and-directory'
                                | 'gone-and-changed'
                                | 'same-lines'
                                | 'whole-file'
                              readonly inCopy: 'both' | 'own' | 'theirs'
                              readonly lines: readonly number[]
                              readonly path: string
                              readonly with: readonly (
                                | {
                                    readonly kind: 'named'
                                    readonly landing: string
                                    readonly name: string
                                  }
                                | {
                                    readonly kind: 'another-participant'
                                  }
                              )[]
                            }[]
                            readonly count: number
                            readonly kind: 'clashing'
                          }
                        | {
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'markers-left' | 'still-changing'
                          }
                        | {
                            readonly by: readonly (
                              | {
                                  readonly kind: 'named'
                                  readonly landing: string
                                  readonly name: string
                                }
                              | {
                                  readonly kind: 'another-participant'
                                }
                            )[]
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'brought-in'
                          }
                        | {
                            readonly brief: string | null
                            readonly command: string
                            readonly kind: 'check-failed'
                            readonly said: string
                          }
                        | {
                            readonly command: string
                            readonly kind: 'unchecked'
                            readonly reason: string
                          }
                        | {
                            readonly file: string
                            readonly kind: 'settings-unreadable'
                            readonly reason: string
                          }
                    }
                  | {
                      readonly isPartly: boolean
                      readonly kind: 'stopped'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                  | {
                      readonly kind: 'done'
                      readonly landed: {
                        readonly isOut: boolean
                        readonly landing: string
                      } | null
                    }
                  | {
                      readonly as:
                        | {
                            readonly why: 'all-landed'
                          }
                        | {
                            readonly repositoriesNotKept: {
                              readonly count: number
                              readonly first: readonly string[]
                            } | null
                            readonly why: 'discarded'
                          }
                        | {
                            readonly reason: string
                            readonly why: 'not-built'
                          }
                      readonly keptUntilMs: number
                      readonly kind: 'closed'
                      readonly landed: {
                        readonly isOut: boolean
                        readonly landing: string
                      } | null
                    }
                readonly startedAtMs: number
              }
            | {
                readonly changedAtMs: number
                readonly copy: string
                readonly keptUntilMs: number | null
                readonly kind: 'another-participant'
                readonly mayDiscard: boolean
                readonly source: string
                readonly stage:
                  | 'building'
                  | 'checking'
                  | 'closed'
                  | 'done'
                  | 'rework'
                  | 'stopped'
                  | 'taking-in'
                  | 'waiting'
                  | 'working'
                  | 'writing'
                readonly startedAtMs: number
              }
          )[]
          readonly next: string | null
          readonly support:
            | {
                readonly kind: 'supported'
              }
            | {
                readonly kind: 'unsupported'
                readonly reason: string
              }
        }>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly after?: string
        readonly limit?: number
        readonly source?: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'look-at-copy': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly copy:
            | {
                readonly changedAtMs: number
                readonly copy: string
                readonly directory: string
                readonly kind: 'own'
                readonly marks: readonly (
                  | {
                      readonly atMs: number
                      readonly by: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                      readonly files: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly kind: 'took'
                      readonly notTaken: readonly {
                        readonly how:
                          | 'file-and-directory'
                          | 'gone-and-changed'
                          | 'same-lines'
                          | 'whole-file'
                        readonly inCopy: 'both' | 'own' | 'theirs'
                        readonly lines: readonly number[]
                        readonly path: string
                        readonly with: readonly (
                          | {
                              readonly kind: 'named'
                              readonly landing: string
                              readonly name: string
                            }
                          | {
                              readonly kind: 'another-participant'
                            }
                        )[]
                      }[]
                    }
                  | {
                      readonly atMs: number
                      readonly kind: 'sent-back'
                      readonly why:
                        | 'brought-in'
                        | 'check-failed'
                        | 'clashing'
                        | 'markers-left'
                        | 'settings-unreadable'
                        | 'still-changing'
                        | 'unchecked'
                    }
                  | {
                      readonly atMs: number
                      readonly kind: 'landed'
                      readonly landing: string
                    }
                )[]
                readonly name: string
                readonly session: {
                  readonly callId: string | null
                  readonly dispatchedBy: string | null
                  readonly isArchived: boolean
                  readonly session: string
                } | null
                readonly source: string
                readonly stage:
                  | {
                      readonly kind: 'building' | 'taking-in' | 'writing'
                    }
                  | {
                      readonly kind: 'working'
                      readonly notYet: string | null
                    }
                  | {
                      readonly ahead: number
                      readonly kind: 'waiting'
                    }
                  | {
                      readonly command: string
                      readonly kind: 'checking'
                      readonly sinceMs: number
                    }
                  | {
                      readonly isPartly: boolean
                      readonly kind: 'rework'
                      readonly timesSentBack: number
                      readonly why:
                        | {
                            readonly clashes: readonly {
                              readonly how:
                                | 'file-and-directory'
                                | 'gone-and-changed'
                                | 'same-lines'
                                | 'whole-file'
                              readonly inCopy: 'both' | 'own' | 'theirs'
                              readonly lines: readonly number[]
                              readonly path: string
                              readonly with: readonly (
                                | {
                                    readonly kind: 'named'
                                    readonly landing: string
                                    readonly name: string
                                  }
                                | {
                                    readonly kind: 'another-participant'
                                  }
                              )[]
                            }[]
                            readonly count: number
                            readonly kind: 'clashing'
                          }
                        | {
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'markers-left' | 'still-changing'
                          }
                        | {
                            readonly by: readonly (
                              | {
                                  readonly kind: 'named'
                                  readonly landing: string
                                  readonly name: string
                                }
                              | {
                                  readonly kind: 'another-participant'
                                }
                            )[]
                            readonly files: {
                              readonly count: number
                              readonly first: readonly string[]
                            }
                            readonly kind: 'brought-in'
                          }
                        | {
                            readonly brief: string | null
                            readonly command: string
                            readonly kind: 'check-failed'
                            readonly said: string
                          }
                        | {
                            readonly command: string
                            readonly kind: 'unchecked'
                            readonly reason: string
                          }
                        | {
                            readonly file: string
                            readonly kind: 'settings-unreadable'
                            readonly reason: string
                          }
                    }
                  | {
                      readonly isPartly: boolean
                      readonly kind: 'stopped'
                      readonly why:
                        | {
                            readonly kind:
                              | 'copy-away'
                              | 'copy-gone'
                              | 'round-failed'
                              | 'source-away'
                              | 'source-gone'
                              | 'unsupported'
                            readonly reason: string
                          }
                        | {
                            readonly kind:
                              | 'not-permitted'
                              | 'out-of-time'
                              | 'round-cancelled'
                              | 'source-keeps-changing'
                          }
                        | {
                            readonly kind: 'other-branch'
                            readonly now: string | null
                            readonly was: string | null
                          }
                        | {
                            readonly kind: 'under-way'
                            readonly what: string
                          }
                        | {
                            readonly count: number
                            readonly files: readonly {
                              readonly path: string
                              readonly why:
                                | 'changing'
                                | 'file-system'
                                | 'in-the-way'
                                | 'link'
                                | 'not-allowed'
                                | 'read-only'
                                | 'shared'
                                | 'too-large'
                            }[]
                            readonly kind: 'cannot-write' | 'copy-cannot-take'
                          }
                        | {
                            readonly kind: 'no-room'
                            readonly missingBytes: number | null
                          }
                        | {
                            readonly kind: 'given-up'
                            readonly rework:
                              | {
                                  readonly clashes: readonly {
                                    readonly how:
                                      | 'file-and-directory'
                                      | 'gone-and-changed'
                                      | 'same-lines'
                                      | 'whole-file'
                                    readonly inCopy: 'both' | 'own' | 'theirs'
                                    readonly lines: readonly number[]
                                    readonly path: string
                                    readonly with: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                  }[]
                                  readonly count: number
                                  readonly kind: 'clashing'
                                }
                              | {
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'markers-left' | 'still-changing'
                                }
                              | {
                                  readonly by: readonly (
                                    | {
                                        readonly kind: 'named'
                                        readonly landing: string
                                        readonly name: string
                                      }
                                    | {
                                        readonly kind: 'another-participant'
                                      }
                                  )[]
                                  readonly files: {
                                    readonly count: number
                                    readonly first: readonly string[]
                                  }
                                  readonly kind: 'brought-in'
                                }
                              | {
                                  readonly brief: string | null
                                  readonly command: string
                                  readonly kind: 'check-failed'
                                  readonly said: string
                                }
                              | {
                                  readonly command: string
                                  readonly kind: 'unchecked'
                                  readonly reason: string
                                }
                              | {
                                  readonly file: string
                                  readonly kind: 'settings-unreadable'
                                  readonly reason: string
                                }
                          }
                    }
                  | {
                      readonly kind: 'done'
                      readonly landed: {
                        readonly isOut: boolean
                        readonly landing: string
                      } | null
                    }
                  | {
                      readonly as:
                        | {
                            readonly why: 'all-landed'
                          }
                        | {
                            readonly repositoriesNotKept: {
                              readonly count: number
                              readonly first: readonly string[]
                            } | null
                            readonly why: 'discarded'
                          }
                        | {
                            readonly reason: string
                            readonly why: 'not-built'
                          }
                      readonly keptUntilMs: number
                      readonly kind: 'closed'
                      readonly landed: {
                        readonly isOut: boolean
                        readonly landing: string
                      } | null
                    }
                readonly startedAtMs: number
              }
            | {
                readonly changedAtMs: number
                readonly copy: string
                readonly keptUntilMs: number | null
                readonly kind: 'another-participant'
                readonly mayDiscard: boolean
                readonly source: string
                readonly stage:
                  | 'building'
                  | 'checking'
                  | 'closed'
                  | 'done'
                  | 'rework'
                  | 'stopped'
                  | 'taking-in'
                  | 'waiting'
                  | 'working'
                  | 'writing'
                readonly startedAtMs: number
              }
          readonly left:
            | {
                readonly count: number
                readonly files: readonly (
                  | {
                      readonly how: 'added' | 'changed' | 'removed'
                      readonly path: string
                    }
                  | {
                      readonly from: string
                      readonly how: 'renamed'
                      readonly path: string
                    }
                )[]
                readonly kind: 'read'
              }
            | {
                readonly kind: 'unread'
                readonly reason: string
              }
          readonly places: readonly {
            readonly how: 'file-and-directory' | 'gone-and-changed' | 'same-lines' | 'whole-file'
            readonly inCopy: 'both' | 'own' | 'theirs'
            readonly path: string
            readonly sides: {
              readonly own: {
                readonly line: number
                readonly lines: readonly string[]
                readonly more: number
              }
              readonly theirs: {
                readonly line: number
                readonly lines: readonly string[]
                readonly more: number
              }
            } | null
            readonly with: readonly (
              | {
                  readonly kind: 'named'
                  readonly landing: string
                  readonly name: string
                }
              | {
                  readonly kind: 'another-participant'
                }
            )[]
          }[]
          readonly repositories: {
            readonly count: number
            readonly first: readonly string[]
          }
        }>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly copy: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'discard-copy': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly inSource: {
            readonly count: number
            readonly first: readonly string[]
          } | null
          readonly keptUntilMs: number
        }>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{
          readonly inSource: {
            readonly count: number
            readonly first: readonly string[]
          } | null
          readonly keptUntilMs: number
        }>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: 'being-written' | 'invalid-request' | 'partly-in-source'
        }>
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly copy: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-discard-copy': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly inSource: {
            readonly count: number
            readonly first: readonly string[]
          } | null
          readonly keptUntilMs: number
        }>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly copy: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'bring-back-copy': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: 'expired' | 'invalid-request' | 'not-built' | 'source-gone'
        }>
        readonly limited: import('@omne-harness/public-contract').Codec<
          | {
              readonly missingBytes: number
              readonly what: 'disk'
            }
          | {
              readonly most: number
              readonly what: 'copies'
            }
        >
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly copy: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-bring-back-copy': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly copy: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'continue-copy': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason:
            | 'closed'
            | 'invalid-request'
            | 'landing'
            | 'no-session'
            | 'not-built'
            | 'not-in-copy'
            | 'round-running'
        }>
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly copy: string
        readonly operation: string
        readonly session: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-continue-copy': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly copy: string
        readonly operation: string
        readonly session: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'list-landings': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly landings: readonly (
            | {
                readonly about: string
                readonly aside: readonly {
                  readonly overwritten: string
                  readonly path: string
                }[]
                readonly atMs: number
                readonly checked:
                  | {
                      readonly command: string
                      readonly kind: 'passed'
                    }
                  | {
                      readonly kind: 'no-check'
                    }
                  | {
                      readonly kind: 'unchecked'
                      readonly reason: string
                    }
                readonly commits: number
                readonly copy: string
                readonly files: {
                  readonly count: number
                  readonly first: readonly string[]
                }
                readonly isPartly: boolean
                readonly kind: 'own'
                readonly landing: string
                readonly name: string
                readonly source: string
                readonly standing:
                  | {
                      readonly couldNot?: {
                        readonly atMs: number
                        readonly toward: 'in' | 'out'
                        readonly why:
                          | {
                              readonly kind:
                                | 'copy-away'
                                | 'copy-gone'
                                | 'round-failed'
                                | 'source-away'
                                | 'source-gone'
                                | 'unsupported'
                              readonly reason: string
                            }
                          | {
                              readonly kind:
                                | 'not-permitted'
                                | 'out-of-time'
                                | 'round-cancelled'
                                | 'source-keeps-changing'
                            }
                          | {
                              readonly kind: 'other-branch'
                              readonly now: string | null
                              readonly was: string | null
                            }
                          | {
                              readonly kind: 'under-way'
                              readonly what: string
                            }
                          | {
                              readonly count: number
                              readonly files: readonly {
                                readonly path: string
                                readonly why:
                                  | 'changing'
                                  | 'file-system'
                                  | 'in-the-way'
                                  | 'link'
                                  | 'not-allowed'
                                  | 'read-only'
                                  | 'shared'
                                  | 'too-large'
                              }[]
                              readonly kind: 'cannot-write' | 'copy-cannot-take'
                            }
                          | {
                              readonly kind: 'no-room'
                              readonly missingBytes: number | null
                            }
                          | {
                              readonly kind: 'given-up'
                              readonly rework:
                                | {
                                    readonly clashes: readonly {
                                      readonly how:
                                        | 'file-and-directory'
                                        | 'gone-and-changed'
                                        | 'same-lines'
                                        | 'whole-file'
                                      readonly inCopy: 'both' | 'own' | 'theirs'
                                      readonly lines: readonly number[]
                                      readonly path: string
                                      readonly with: readonly (
                                        | {
                                            readonly kind: 'named'
                                            readonly landing: string
                                            readonly name: string
                                          }
                                        | {
                                            readonly kind: 'another-participant'
                                          }
                                      )[]
                                    }[]
                                    readonly count: number
                                    readonly kind: 'clashing'
                                  }
                                | {
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'markers-left' | 'still-changing'
                                  }
                                | {
                                    readonly by: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'brought-in'
                                  }
                                | {
                                    readonly brief: string | null
                                    readonly command: string
                                    readonly kind: 'check-failed'
                                    readonly said: string
                                  }
                                | {
                                    readonly command: string
                                    readonly kind: 'unchecked'
                                    readonly reason: string
                                  }
                                | {
                                    readonly file: string
                                    readonly kind: 'settings-unreadable'
                                    readonly reason: string
                                  }
                            }
                      }
                      readonly kind: 'in'
                      readonly untilMs: number | null
                    }
                  | {
                      readonly atMs: number
                      readonly couldNot?: {
                        readonly atMs: number
                        readonly toward: 'in' | 'out'
                        readonly why:
                          | {
                              readonly kind:
                                | 'copy-away'
                                | 'copy-gone'
                                | 'round-failed'
                                | 'source-away'
                                | 'source-gone'
                                | 'unsupported'
                              readonly reason: string
                            }
                          | {
                              readonly kind:
                                | 'not-permitted'
                                | 'out-of-time'
                                | 'round-cancelled'
                                | 'source-keeps-changing'
                            }
                          | {
                              readonly kind: 'other-branch'
                              readonly now: string | null
                              readonly was: string | null
                            }
                          | {
                              readonly kind: 'under-way'
                              readonly what: string
                            }
                          | {
                              readonly count: number
                              readonly files: readonly {
                                readonly path: string
                                readonly why:
                                  | 'changing'
                                  | 'file-system'
                                  | 'in-the-way'
                                  | 'link'
                                  | 'not-allowed'
                                  | 'read-only'
                                  | 'shared'
                                  | 'too-large'
                              }[]
                              readonly kind: 'cannot-write' | 'copy-cannot-take'
                            }
                          | {
                              readonly kind: 'no-room'
                              readonly missingBytes: number | null
                            }
                          | {
                              readonly kind: 'given-up'
                              readonly rework:
                                | {
                                    readonly clashes: readonly {
                                      readonly how:
                                        | 'file-and-directory'
                                        | 'gone-and-changed'
                                        | 'same-lines'
                                        | 'whole-file'
                                      readonly inCopy: 'both' | 'own' | 'theirs'
                                      readonly lines: readonly number[]
                                      readonly path: string
                                      readonly with: readonly (
                                        | {
                                            readonly kind: 'named'
                                            readonly landing: string
                                            readonly name: string
                                          }
                                        | {
                                            readonly kind: 'another-participant'
                                          }
                                      )[]
                                    }[]
                                    readonly count: number
                                    readonly kind: 'clashing'
                                  }
                                | {
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'markers-left' | 'still-changing'
                                  }
                                | {
                                    readonly by: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'brought-in'
                                  }
                                | {
                                    readonly brief: string | null
                                    readonly command: string
                                    readonly kind: 'check-failed'
                                    readonly said: string
                                  }
                                | {
                                    readonly command: string
                                    readonly kind: 'unchecked'
                                    readonly reason: string
                                  }
                                | {
                                    readonly file: string
                                    readonly kind: 'settings-unreadable'
                                    readonly reason: string
                                  }
                            }
                      }
                      readonly kind: 'out'
                      readonly notThere?: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly untilMs: number | null
                    }
                  | {
                      readonly kind: 'going'
                      readonly toward: 'in' | 'out'
                      readonly waitsFor:
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                        | null
                    }
                  | {
                      readonly kind: 'entangled'
                      readonly moved: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly places: readonly {
                        readonly lines: readonly number[]
                        readonly path: string
                      }[]
                      readonly sorting:
                        | {
                            readonly kind: 'asked'
                            readonly session: string
                          }
                        | {
                            readonly kind: 'nobody'
                          }
                        | {
                            readonly atMs: number
                            readonly kind: 'sorted'
                            readonly landing: string | null
                            readonly session: string
                          }
                        | {
                            readonly kind: 'not-sorted'
                            readonly reason: string
                            readonly session: string
                          }
                      readonly toward: 'in' | 'out'
                      readonly with: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                    }
              }
            | {
                readonly atMs: number
                readonly checked: 'no-check' | 'passed' | 'unchecked'
                readonly files: {
                  readonly count: number
                  readonly first: readonly string[]
                }
                readonly isPartly: boolean
                readonly kind: 'another-participant'
                readonly landing: string
                readonly mayUndo: boolean
                readonly source: string
                readonly standing:
                  | {
                      readonly couldNot?: {
                        readonly atMs: number
                        readonly toward: 'in' | 'out'
                        readonly why:
                          | {
                              readonly kind:
                                | 'copy-away'
                                | 'copy-gone'
                                | 'round-failed'
                                | 'source-away'
                                | 'source-gone'
                                | 'unsupported'
                              readonly reason: string
                            }
                          | {
                              readonly kind:
                                | 'not-permitted'
                                | 'out-of-time'
                                | 'round-cancelled'
                                | 'source-keeps-changing'
                            }
                          | {
                              readonly kind: 'other-branch'
                              readonly now: string | null
                              readonly was: string | null
                            }
                          | {
                              readonly kind: 'under-way'
                              readonly what: string
                            }
                          | {
                              readonly count: number
                              readonly files: readonly {
                                readonly path: string
                                readonly why:
                                  | 'changing'
                                  | 'file-system'
                                  | 'in-the-way'
                                  | 'link'
                                  | 'not-allowed'
                                  | 'read-only'
                                  | 'shared'
                                  | 'too-large'
                              }[]
                              readonly kind: 'cannot-write' | 'copy-cannot-take'
                            }
                          | {
                              readonly kind: 'no-room'
                              readonly missingBytes: number | null
                            }
                          | {
                              readonly kind: 'given-up'
                              readonly rework:
                                | {
                                    readonly clashes: readonly {
                                      readonly how:
                                        | 'file-and-directory'
                                        | 'gone-and-changed'
                                        | 'same-lines'
                                        | 'whole-file'
                                      readonly inCopy: 'both' | 'own' | 'theirs'
                                      readonly lines: readonly number[]
                                      readonly path: string
                                      readonly with: readonly (
                                        | {
                                            readonly kind: 'named'
                                            readonly landing: string
                                            readonly name: string
                                          }
                                        | {
                                            readonly kind: 'another-participant'
                                          }
                                      )[]
                                    }[]
                                    readonly count: number
                                    readonly kind: 'clashing'
                                  }
                                | {
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'markers-left' | 'still-changing'
                                  }
                                | {
                                    readonly by: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'brought-in'
                                  }
                                | {
                                    readonly brief: string | null
                                    readonly command: string
                                    readonly kind: 'check-failed'
                                    readonly said: string
                                  }
                                | {
                                    readonly command: string
                                    readonly kind: 'unchecked'
                                    readonly reason: string
                                  }
                                | {
                                    readonly file: string
                                    readonly kind: 'settings-unreadable'
                                    readonly reason: string
                                  }
                            }
                      }
                      readonly kind: 'in'
                      readonly untilMs: number | null
                    }
                  | {
                      readonly atMs: number
                      readonly couldNot?: {
                        readonly atMs: number
                        readonly toward: 'in' | 'out'
                        readonly why:
                          | {
                              readonly kind:
                                | 'copy-away'
                                | 'copy-gone'
                                | 'round-failed'
                                | 'source-away'
                                | 'source-gone'
                                | 'unsupported'
                              readonly reason: string
                            }
                          | {
                              readonly kind:
                                | 'not-permitted'
                                | 'out-of-time'
                                | 'round-cancelled'
                                | 'source-keeps-changing'
                            }
                          | {
                              readonly kind: 'other-branch'
                              readonly now: string | null
                              readonly was: string | null
                            }
                          | {
                              readonly kind: 'under-way'
                              readonly what: string
                            }
                          | {
                              readonly count: number
                              readonly files: readonly {
                                readonly path: string
                                readonly why:
                                  | 'changing'
                                  | 'file-system'
                                  | 'in-the-way'
                                  | 'link'
                                  | 'not-allowed'
                                  | 'read-only'
                                  | 'shared'
                                  | 'too-large'
                              }[]
                              readonly kind: 'cannot-write' | 'copy-cannot-take'
                            }
                          | {
                              readonly kind: 'no-room'
                              readonly missingBytes: number | null
                            }
                          | {
                              readonly kind: 'given-up'
                              readonly rework:
                                | {
                                    readonly clashes: readonly {
                                      readonly how:
                                        | 'file-and-directory'
                                        | 'gone-and-changed'
                                        | 'same-lines'
                                        | 'whole-file'
                                      readonly inCopy: 'both' | 'own' | 'theirs'
                                      readonly lines: readonly number[]
                                      readonly path: string
                                      readonly with: readonly (
                                        | {
                                            readonly kind: 'named'
                                            readonly landing: string
                                            readonly name: string
                                          }
                                        | {
                                            readonly kind: 'another-participant'
                                          }
                                      )[]
                                    }[]
                                    readonly count: number
                                    readonly kind: 'clashing'
                                  }
                                | {
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'markers-left' | 'still-changing'
                                  }
                                | {
                                    readonly by: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'brought-in'
                                  }
                                | {
                                    readonly brief: string | null
                                    readonly command: string
                                    readonly kind: 'check-failed'
                                    readonly said: string
                                  }
                                | {
                                    readonly command: string
                                    readonly kind: 'unchecked'
                                    readonly reason: string
                                  }
                                | {
                                    readonly file: string
                                    readonly kind: 'settings-unreadable'
                                    readonly reason: string
                                  }
                            }
                      }
                      readonly kind: 'out'
                      readonly notThere?: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly untilMs: number | null
                    }
                  | {
                      readonly kind: 'going'
                      readonly toward: 'in' | 'out'
                      readonly waitsFor:
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                        | null
                    }
                  | {
                      readonly kind: 'entangled'
                      readonly moved: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly places: readonly {
                        readonly lines: readonly number[]
                        readonly path: string
                      }[]
                      readonly sorting:
                        | {
                            readonly kind: 'asked'
                            readonly session: string
                          }
                        | {
                            readonly kind: 'nobody'
                          }
                        | {
                            readonly atMs: number
                            readonly kind: 'sorted'
                            readonly landing: string | null
                            readonly session: string
                          }
                        | {
                            readonly kind: 'not-sorted'
                            readonly reason: string
                            readonly session: string
                          }
                      readonly toward: 'in' | 'out'
                      readonly with: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                    }
              }
          )[]
          readonly next: number | null
        }>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly after?: number
        readonly limit?: number
        readonly source: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'read-landing': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly count: number
          readonly files: readonly (
            | {
                readonly how: 'added' | 'changed' | 'removed'
                readonly path: string
              }
            | {
                readonly from: string
                readonly how: 'renamed'
                readonly path: string
              }
          )[]
          readonly landing:
            | {
                readonly about: string
                readonly aside: readonly {
                  readonly overwritten: string
                  readonly path: string
                }[]
                readonly atMs: number
                readonly checked:
                  | {
                      readonly command: string
                      readonly kind: 'passed'
                    }
                  | {
                      readonly kind: 'no-check'
                    }
                  | {
                      readonly kind: 'unchecked'
                      readonly reason: string
                    }
                readonly commits: number
                readonly copy: string
                readonly files: {
                  readonly count: number
                  readonly first: readonly string[]
                }
                readonly isPartly: boolean
                readonly kind: 'own'
                readonly landing: string
                readonly name: string
                readonly source: string
                readonly standing:
                  | {
                      readonly couldNot?: {
                        readonly atMs: number
                        readonly toward: 'in' | 'out'
                        readonly why:
                          | {
                              readonly kind:
                                | 'copy-away'
                                | 'copy-gone'
                                | 'round-failed'
                                | 'source-away'
                                | 'source-gone'
                                | 'unsupported'
                              readonly reason: string
                            }
                          | {
                              readonly kind:
                                | 'not-permitted'
                                | 'out-of-time'
                                | 'round-cancelled'
                                | 'source-keeps-changing'
                            }
                          | {
                              readonly kind: 'other-branch'
                              readonly now: string | null
                              readonly was: string | null
                            }
                          | {
                              readonly kind: 'under-way'
                              readonly what: string
                            }
                          | {
                              readonly count: number
                              readonly files: readonly {
                                readonly path: string
                                readonly why:
                                  | 'changing'
                                  | 'file-system'
                                  | 'in-the-way'
                                  | 'link'
                                  | 'not-allowed'
                                  | 'read-only'
                                  | 'shared'
                                  | 'too-large'
                              }[]
                              readonly kind: 'cannot-write' | 'copy-cannot-take'
                            }
                          | {
                              readonly kind: 'no-room'
                              readonly missingBytes: number | null
                            }
                          | {
                              readonly kind: 'given-up'
                              readonly rework:
                                | {
                                    readonly clashes: readonly {
                                      readonly how:
                                        | 'file-and-directory'
                                        | 'gone-and-changed'
                                        | 'same-lines'
                                        | 'whole-file'
                                      readonly inCopy: 'both' | 'own' | 'theirs'
                                      readonly lines: readonly number[]
                                      readonly path: string
                                      readonly with: readonly (
                                        | {
                                            readonly kind: 'named'
                                            readonly landing: string
                                            readonly name: string
                                          }
                                        | {
                                            readonly kind: 'another-participant'
                                          }
                                      )[]
                                    }[]
                                    readonly count: number
                                    readonly kind: 'clashing'
                                  }
                                | {
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'markers-left' | 'still-changing'
                                  }
                                | {
                                    readonly by: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'brought-in'
                                  }
                                | {
                                    readonly brief: string | null
                                    readonly command: string
                                    readonly kind: 'check-failed'
                                    readonly said: string
                                  }
                                | {
                                    readonly command: string
                                    readonly kind: 'unchecked'
                                    readonly reason: string
                                  }
                                | {
                                    readonly file: string
                                    readonly kind: 'settings-unreadable'
                                    readonly reason: string
                                  }
                            }
                      }
                      readonly kind: 'in'
                      readonly untilMs: number | null
                    }
                  | {
                      readonly atMs: number
                      readonly couldNot?: {
                        readonly atMs: number
                        readonly toward: 'in' | 'out'
                        readonly why:
                          | {
                              readonly kind:
                                | 'copy-away'
                                | 'copy-gone'
                                | 'round-failed'
                                | 'source-away'
                                | 'source-gone'
                                | 'unsupported'
                              readonly reason: string
                            }
                          | {
                              readonly kind:
                                | 'not-permitted'
                                | 'out-of-time'
                                | 'round-cancelled'
                                | 'source-keeps-changing'
                            }
                          | {
                              readonly kind: 'other-branch'
                              readonly now: string | null
                              readonly was: string | null
                            }
                          | {
                              readonly kind: 'under-way'
                              readonly what: string
                            }
                          | {
                              readonly count: number
                              readonly files: readonly {
                                readonly path: string
                                readonly why:
                                  | 'changing'
                                  | 'file-system'
                                  | 'in-the-way'
                                  | 'link'
                                  | 'not-allowed'
                                  | 'read-only'
                                  | 'shared'
                                  | 'too-large'
                              }[]
                              readonly kind: 'cannot-write' | 'copy-cannot-take'
                            }
                          | {
                              readonly kind: 'no-room'
                              readonly missingBytes: number | null
                            }
                          | {
                              readonly kind: 'given-up'
                              readonly rework:
                                | {
                                    readonly clashes: readonly {
                                      readonly how:
                                        | 'file-and-directory'
                                        | 'gone-and-changed'
                                        | 'same-lines'
                                        | 'whole-file'
                                      readonly inCopy: 'both' | 'own' | 'theirs'
                                      readonly lines: readonly number[]
                                      readonly path: string
                                      readonly with: readonly (
                                        | {
                                            readonly kind: 'named'
                                            readonly landing: string
                                            readonly name: string
                                          }
                                        | {
                                            readonly kind: 'another-participant'
                                          }
                                      )[]
                                    }[]
                                    readonly count: number
                                    readonly kind: 'clashing'
                                  }
                                | {
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'markers-left' | 'still-changing'
                                  }
                                | {
                                    readonly by: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'brought-in'
                                  }
                                | {
                                    readonly brief: string | null
                                    readonly command: string
                                    readonly kind: 'check-failed'
                                    readonly said: string
                                  }
                                | {
                                    readonly command: string
                                    readonly kind: 'unchecked'
                                    readonly reason: string
                                  }
                                | {
                                    readonly file: string
                                    readonly kind: 'settings-unreadable'
                                    readonly reason: string
                                  }
                            }
                      }
                      readonly kind: 'out'
                      readonly notThere?: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly untilMs: number | null
                    }
                  | {
                      readonly kind: 'going'
                      readonly toward: 'in' | 'out'
                      readonly waitsFor:
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                        | null
                    }
                  | {
                      readonly kind: 'entangled'
                      readonly moved: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly places: readonly {
                        readonly lines: readonly number[]
                        readonly path: string
                      }[]
                      readonly sorting:
                        | {
                            readonly kind: 'asked'
                            readonly session: string
                          }
                        | {
                            readonly kind: 'nobody'
                          }
                        | {
                            readonly atMs: number
                            readonly kind: 'sorted'
                            readonly landing: string | null
                            readonly session: string
                          }
                        | {
                            readonly kind: 'not-sorted'
                            readonly reason: string
                            readonly session: string
                          }
                      readonly toward: 'in' | 'out'
                      readonly with: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                    }
              }
            | {
                readonly atMs: number
                readonly checked: 'no-check' | 'passed' | 'unchecked'
                readonly files: {
                  readonly count: number
                  readonly first: readonly string[]
                }
                readonly isPartly: boolean
                readonly kind: 'another-participant'
                readonly landing: string
                readonly mayUndo: boolean
                readonly source: string
                readonly standing:
                  | {
                      readonly couldNot?: {
                        readonly atMs: number
                        readonly toward: 'in' | 'out'
                        readonly why:
                          | {
                              readonly kind:
                                | 'copy-away'
                                | 'copy-gone'
                                | 'round-failed'
                                | 'source-away'
                                | 'source-gone'
                                | 'unsupported'
                              readonly reason: string
                            }
                          | {
                              readonly kind:
                                | 'not-permitted'
                                | 'out-of-time'
                                | 'round-cancelled'
                                | 'source-keeps-changing'
                            }
                          | {
                              readonly kind: 'other-branch'
                              readonly now: string | null
                              readonly was: string | null
                            }
                          | {
                              readonly kind: 'under-way'
                              readonly what: string
                            }
                          | {
                              readonly count: number
                              readonly files: readonly {
                                readonly path: string
                                readonly why:
                                  | 'changing'
                                  | 'file-system'
                                  | 'in-the-way'
                                  | 'link'
                                  | 'not-allowed'
                                  | 'read-only'
                                  | 'shared'
                                  | 'too-large'
                              }[]
                              readonly kind: 'cannot-write' | 'copy-cannot-take'
                            }
                          | {
                              readonly kind: 'no-room'
                              readonly missingBytes: number | null
                            }
                          | {
                              readonly kind: 'given-up'
                              readonly rework:
                                | {
                                    readonly clashes: readonly {
                                      readonly how:
                                        | 'file-and-directory'
                                        | 'gone-and-changed'
                                        | 'same-lines'
                                        | 'whole-file'
                                      readonly inCopy: 'both' | 'own' | 'theirs'
                                      readonly lines: readonly number[]
                                      readonly path: string
                                      readonly with: readonly (
                                        | {
                                            readonly kind: 'named'
                                            readonly landing: string
                                            readonly name: string
                                          }
                                        | {
                                            readonly kind: 'another-participant'
                                          }
                                      )[]
                                    }[]
                                    readonly count: number
                                    readonly kind: 'clashing'
                                  }
                                | {
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'markers-left' | 'still-changing'
                                  }
                                | {
                                    readonly by: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'brought-in'
                                  }
                                | {
                                    readonly brief: string | null
                                    readonly command: string
                                    readonly kind: 'check-failed'
                                    readonly said: string
                                  }
                                | {
                                    readonly command: string
                                    readonly kind: 'unchecked'
                                    readonly reason: string
                                  }
                                | {
                                    readonly file: string
                                    readonly kind: 'settings-unreadable'
                                    readonly reason: string
                                  }
                            }
                      }
                      readonly kind: 'in'
                      readonly untilMs: number | null
                    }
                  | {
                      readonly atMs: number
                      readonly couldNot?: {
                        readonly atMs: number
                        readonly toward: 'in' | 'out'
                        readonly why:
                          | {
                              readonly kind:
                                | 'copy-away'
                                | 'copy-gone'
                                | 'round-failed'
                                | 'source-away'
                                | 'source-gone'
                                | 'unsupported'
                              readonly reason: string
                            }
                          | {
                              readonly kind:
                                | 'not-permitted'
                                | 'out-of-time'
                                | 'round-cancelled'
                                | 'source-keeps-changing'
                            }
                          | {
                              readonly kind: 'other-branch'
                              readonly now: string | null
                              readonly was: string | null
                            }
                          | {
                              readonly kind: 'under-way'
                              readonly what: string
                            }
                          | {
                              readonly count: number
                              readonly files: readonly {
                                readonly path: string
                                readonly why:
                                  | 'changing'
                                  | 'file-system'
                                  | 'in-the-way'
                                  | 'link'
                                  | 'not-allowed'
                                  | 'read-only'
                                  | 'shared'
                                  | 'too-large'
                              }[]
                              readonly kind: 'cannot-write' | 'copy-cannot-take'
                            }
                          | {
                              readonly kind: 'no-room'
                              readonly missingBytes: number | null
                            }
                          | {
                              readonly kind: 'given-up'
                              readonly rework:
                                | {
                                    readonly clashes: readonly {
                                      readonly how:
                                        | 'file-and-directory'
                                        | 'gone-and-changed'
                                        | 'same-lines'
                                        | 'whole-file'
                                      readonly inCopy: 'both' | 'own' | 'theirs'
                                      readonly lines: readonly number[]
                                      readonly path: string
                                      readonly with: readonly (
                                        | {
                                            readonly kind: 'named'
                                            readonly landing: string
                                            readonly name: string
                                          }
                                        | {
                                            readonly kind: 'another-participant'
                                          }
                                      )[]
                                    }[]
                                    readonly count: number
                                    readonly kind: 'clashing'
                                  }
                                | {
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'markers-left' | 'still-changing'
                                  }
                                | {
                                    readonly by: readonly (
                                      | {
                                          readonly kind: 'named'
                                          readonly landing: string
                                          readonly name: string
                                        }
                                      | {
                                          readonly kind: 'another-participant'
                                        }
                                    )[]
                                    readonly files: {
                                      readonly count: number
                                      readonly first: readonly string[]
                                    }
                                    readonly kind: 'brought-in'
                                  }
                                | {
                                    readonly brief: string | null
                                    readonly command: string
                                    readonly kind: 'check-failed'
                                    readonly said: string
                                  }
                                | {
                                    readonly command: string
                                    readonly kind: 'unchecked'
                                    readonly reason: string
                                  }
                                | {
                                    readonly file: string
                                    readonly kind: 'settings-unreadable'
                                    readonly reason: string
                                  }
                            }
                      }
                      readonly kind: 'out'
                      readonly notThere?: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly untilMs: number | null
                    }
                  | {
                      readonly kind: 'going'
                      readonly toward: 'in' | 'out'
                      readonly waitsFor:
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                        | null
                    }
                  | {
                      readonly kind: 'entangled'
                      readonly moved: {
                        readonly count: number
                        readonly first: readonly string[]
                      }
                      readonly places: readonly {
                        readonly lines: readonly number[]
                        readonly path: string
                      }[]
                      readonly sorting:
                        | {
                            readonly kind: 'asked'
                            readonly session: string
                          }
                        | {
                            readonly kind: 'nobody'
                          }
                        | {
                            readonly atMs: number
                            readonly kind: 'sorted'
                            readonly landing: string | null
                            readonly session: string
                          }
                        | {
                            readonly kind: 'not-sorted'
                            readonly reason: string
                            readonly session: string
                          }
                      readonly toward: 'in' | 'out'
                      readonly with: readonly (
                        | {
                            readonly kind: 'named'
                            readonly landing: string
                            readonly name: string
                          }
                        | {
                            readonly kind: 'another-participant'
                          }
                      )[]
                    }
              }
          readonly settled: readonly {
            readonly now: {
              readonly line: number
              readonly lines: readonly string[]
              readonly more: number
            }
            readonly path: string
            readonly with: readonly (
              | {
                  readonly kind: 'named'
                  readonly landing: string
                  readonly name: string
                }
              | {
                  readonly kind: 'another-participant'
                }
            )[]
          }[]
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly landing: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'read-landed-file': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<
          | {
              readonly bytes: number
              readonly from: number
              readonly kind: 'file'
              readonly part: Uint8Array<ArrayBufferLike>
              readonly version: string
            }
          | {
              readonly kind: 'link'
              readonly to: string
            }
          | {
              readonly kind: 'absent'
            }
        >
        readonly 'not-found': import('@omne-harness/public-contract').Codec<{
          readonly what: 'contents' | 'path'
        }>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly from?: number
        readonly landing: string
        readonly limit?: number
        readonly path: string
        readonly side: 'after' | 'before'
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'undo-landing': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: 'entangled' | 'going' | 'invalid-request' | 'kept-no-more'
        }>
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly landing: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-undo-landing': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly landing: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'redo-landing': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: 'entangled' | 'going' | 'invalid-request' | 'kept-no-more'
        }>
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly landing: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-redo-landing': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly landing: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'sort-out-landing': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: 'invalid-request' | 'no-session' | 'not-entangled'
        }>
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly landing: string
        readonly operation: string
        readonly session: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-sort-out-landing': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: number
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly landing: string
        readonly operation: string
        readonly session: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly register: {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly instance: string
          readonly type: string
          readonly workspace: string
        }>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{
          readonly instance: string
          readonly type: string
          readonly workspace: string
        }>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly address: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly type?: string
      }>
    }
    readonly 'query-register': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly instance: string
          readonly type: string
          readonly workspace: string
        }>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly address: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly type?: string
      }>
    }
    readonly claim: {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly by: 'associated' | 'known' | 'registered'
          readonly instance: string
          readonly workspace: string
        }>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{
          readonly by: 'associated' | 'known' | 'registered'
          readonly instance: string
          readonly workspace: string
        }>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly address: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
      }>
      readonly since: 3
    }
    readonly list: {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly workspaces: readonly {
            readonly standing: 'admin' | 'owner' | 'participant'
            readonly type: string
            readonly workspace: string
          }[]
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly tenant: import('@omne-harness/legal-identity').TenantId
      }>
    }
    readonly describe: {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly instances: readonly {
            readonly address: string
            readonly availability:
              | {
                  readonly basis: string
                  readonly directory: string
                  readonly kind: 'available'
                }
              | {
                  readonly kind: 'unavailable'
                  readonly reason: string
                }
              | {
                  readonly kind: 'unknown'
                }
            readonly copyOf?: string
            readonly instance: string
          }[]
          readonly standing: 'admin' | 'owner' | 'participant'
          readonly type: string
          readonly workspace: string
        }>
        readonly 'not-found': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly associate: {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly instance: string
        }>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{
          readonly instance: string
        }>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly address: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-associate': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly instance: string
        }>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly address: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly dissociate: {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'no-change': import('@omne-harness/public-contract').Codec<{}>
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      identity: 'login'
      effect: 'commit'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly instance: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-dissociate': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly instance: string
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'grant-participation': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'no-change': import('@omne-harness/public-contract').Codec<{}>
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      identity: 'login'
      effect: 'commit'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly target: import('@omne-harness/legal-identity').TenantId
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-grant-participation': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly target: import('@omne-harness/legal-identity').TenantId
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'grant-admin': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'no-change': import('@omne-harness/public-contract').Codec<{}>
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      identity: 'login'
      effect: 'commit'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly target: import('@omne-harness/legal-identity').TenantId
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-grant-admin': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly target: import('@omne-harness/legal-identity').TenantId
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'revoke-admin': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'no-change': import('@omne-harness/public-contract').Codec<{}>
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      identity: 'login'
      effect: 'commit'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly target: import('@omne-harness/legal-identity').TenantId
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-revoke-admin': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly target: import('@omne-harness/legal-identity').TenantId
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly remove: {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'no-change': import('@omne-harness/public-contract').Codec<{}>
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      identity: 'login'
      effect: 'commit'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly target: import('@omne-harness/legal-identity').TenantId
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-remove': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly target: import('@omne-harness/legal-identity').TenantId
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly leave: {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'no-change': import('@omne-harness/public-contract').Codec<{}>
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      identity: 'login'
      effect: 'commit'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-leave': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly destroy: {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly 'no-change': import('@omne-harness/public-contract').Codec<{}>
        readonly conflict: import('@omne-harness/public-contract').Codec<{}>
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly copies?: readonly {
            readonly copy: string
            readonly name: string | null
          }[]
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-destroy': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{}>
        'not-committed': import('@omne-harness/public-contract').Codec<{}>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      body: import('@omne-harness/public-contract').Codec<{
        readonly operation: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'list-files': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{
          readonly entries: readonly (
            | {
                readonly bytes: number
                readonly ignored: boolean
                readonly kind: 'file'
                readonly modifiedMs: number
                readonly name: string
              }
            | {
                readonly ignored: boolean
                readonly kind: 'directory'
                readonly modifiedMs: number
                readonly name: string
              }
            | {
                readonly ignored: boolean
                readonly kind: 'link'
                readonly name: string
              }
          )[]
          readonly next: string | null
          readonly skipped: readonly {
            readonly count: number
            readonly first: readonly string[]
            readonly why: string
          }[]
        }>
        'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      since: number
      body: import('@omne-harness/public-contract').Codec<{
        readonly after?: string
        readonly instance: string
        readonly limit?: number
        readonly path: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'look-at-file': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<
          | {
              readonly bytes: number
              readonly ignored: boolean
              readonly kind: 'file'
              readonly modifiedMs: number
              readonly saving?:
                | {
                    readonly kind: 'offered'
                  }
                | {
                    readonly kind: 'absent'
                    readonly why:
                      | 'file-system'
                      | 'no-access'
                      | 'nowhere-to-keep'
                      | 'platform'
                      | 'shared'
                      | 'too-large'
                  }
            }
          | {
              readonly ignored: boolean
              readonly kind: 'directory'
              readonly modifiedMs: number
              readonly saving?:
                | {
                    readonly kind: 'offered'
                  }
                | {
                    readonly kind: 'absent'
                    readonly why:
                      | 'file-system'
                      | 'no-access'
                      | 'nowhere-to-keep'
                      | 'platform'
                      | 'shared'
                      | 'too-large'
                  }
            }
          | {
              readonly ignored: boolean
              readonly kind: 'link'
            }
        >
        'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      since: number
      body: import('@omne-harness/public-contract').Codec<{
        readonly instance: string
        readonly path: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'read-file': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{
          readonly bytes: number
          readonly from: number
          readonly part: Uint8Array<ArrayBufferLike>
          readonly version: string
        }>
        'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      since: number
      body: import('@omne-harness/public-contract').Codec<{
        readonly from?: number
        readonly instance: string
        readonly limit?: number
        readonly path: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'find-files': {
      readonly outcomes: {
        succeeded: import('@omne-harness/public-contract').Codec<{
          readonly end:
            | {
                readonly kind: 'complete'
              }
            | {
                readonly after: {
                  readonly line?: number
                  readonly path: string
                }
                readonly kind: 'more'
                readonly stopped: 'entries' | 'hits' | 'time'
              }
          readonly hits: readonly {
            readonly kind: 'directory' | 'file' | 'link'
            readonly line: {
              readonly excerpt: string
              readonly number: number
            } | null
            readonly path: string
          }[]
          readonly skipped: readonly {
            readonly count: number
            readonly first: readonly string[]
            readonly why: string
          }[]
        }>
        'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      identity: 'login'
      effect: 'read'
      limit: 'small'
      countsAsAccess: true
      since: number
      body: import('@omne-harness/public-contract').Codec<{
        readonly after?: {
          readonly line?: number
          readonly path: string
        }
        readonly everything?: boolean
        readonly ignoreCase?: boolean
        readonly instance: string
        readonly limit?: number
        readonly path: string
        readonly pattern:
          | {
              readonly by: 'name'
              readonly name: string
            }
          | {
              readonly by: 'text'
              readonly text: string
            }
          | {
              readonly by: 'regex'
              readonly regex: string
            }
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'write-file': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly leftover: string | null
          readonly overwritten: string | null
          readonly version: string | null
        }>
        readonly conflict: import('@omne-harness/public-contract').Codec<{
          readonly overwritten: string | null
          readonly path: string
          readonly present: string | null
        }>
        readonly limited: import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'disk'
            }
          | {
              readonly freesAtMs: number
              readonly what: 'overwritten'
            }
          | {
              readonly mostBytes: number
              readonly what: 'too-large-to-keep'
            }
        >
        readonly 'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<
          | {
              readonly missing: readonly number[]
              readonly of: 'base' | 'content' | 'left' | 'right'
              readonly why: 'parts-missing'
            }
          | {
              readonly of: 'base' | 'content' | 'left' | 'right'
              readonly why: 'parts-unseen'
            }
          | {
              readonly why: 'asked-before'
            }
          | {
              readonly afterMs: number
              readonly why: 'forgotten'
            }
          | {
              readonly nowMs: number
              readonly why: 'ahead'
            }
        >
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly countsAsAccess: true
      readonly since: 3
      readonly limit: 'input'
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly instance: string
        readonly operation: {
          readonly atMs: number
          readonly id: string
        }
        readonly path: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
        readonly write:
          | {
              readonly content:
                | {
                    readonly bytes: Uint8Array<ArrayBufferLike>
                    readonly kind: 'whole'
                  }
                | {
                    readonly count: number
                    readonly kind: 'parts'
                    readonly version: string
                  }
              readonly kind: 'put'
              readonly over: string | null
            }
          | {
              readonly kind: 'make-directory'
            }
          | {
              readonly kind: 'move'
              readonly seen:
                | {
                    readonly kind: 'file'
                    readonly version: string
                  }
                | {
                    readonly kind: 'directory'
                    readonly modifiedMs: number
                  }
              readonly to: string
            }
          | {
              readonly kind: 'remove'
              readonly seen:
                | {
                    readonly kind: 'file'
                    readonly version: string
                  }
                | {
                    readonly kind: 'directory'
                    readonly modifiedMs: number
                  }
            }
      }>
    }
    readonly 'query-write-file': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<
          | {
              readonly end:
                | {
                    readonly kind: 'written'
                    readonly leftover: string | null
                    readonly overwritten: string | null
                    readonly version: string | null
                  }
                | {
                    readonly kind: 'conflict'
                    readonly overwritten: string | null
                    readonly path: string
                    readonly present: string | null
                  }
                | {
                    readonly kind: 'refused'
                    readonly reason: string
                  }
                | {
                    readonly kind: 'full'
                    readonly room:
                      | {
                          readonly what: 'disk'
                        }
                      | {
                          readonly freesAtMs: number
                          readonly what: 'overwritten'
                        }
                      | {
                          readonly mostBytes: number
                          readonly what: 'too-large-to-keep'
                        }
                  }
                | {
                    readonly kind: 'absent' | 'unavailable'
                  }
                | {
                    readonly kind: 'unknown'
                    readonly leftover: string | null
                    readonly overwritten: string | null
                  }
                | {
                    readonly kind: 'instance-unavailable'
                    readonly reason: string
                  }
              readonly kind: 'ended'
            }
          | {
              readonly kind: 'never-seen'
            }
          | {
              readonly afterMs: number
              readonly kind: 'forgotten'
            }
        >
        readonly 'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: 3
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly instance: string
        readonly operation: {
          readonly atMs: number
          readonly id: string
        }
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'send-file-part': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{}>
        readonly conflict: import('@omne-harness/public-contract').Codec<{
          readonly why: 'other-bytes' | 'too-late'
        }>
        readonly limited: import('@omne-harness/public-contract').Codec<{}>
        readonly 'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly countsAsAccess: true
      readonly since: 3
      readonly limit: 'input'
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly bytes: Uint8Array<ArrayBufferLike>
        readonly index: number
        readonly instance: string
        readonly of: 'base' | 'content' | 'left' | 'right'
        readonly operation: {
          readonly atMs: number
          readonly id: string
        }
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly version: string
        readonly workspace: string
      }>
    }
    readonly 'merge-files': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<
          | {
              readonly bytes: number
              readonly changes: readonly {
                readonly base: {
                  readonly count: number
                  readonly start: number
                }
                readonly by: 'both' | 'left' | 'right'
                readonly left: {
                  readonly count: number
                  readonly start: number
                }
                readonly merged: {
                  readonly count: number
                  readonly start: number
                }
                readonly right: {
                  readonly count: number
                  readonly start: number
                }
              }[]
              readonly kind: 'merged'
              readonly version: string
            }
          | {
              readonly changes: readonly {
                readonly base: {
                  readonly count: number
                  readonly start: number
                }
                readonly by: 'both' | 'left' | 'right'
                readonly left: {
                  readonly count: number
                  readonly start: number
                }
                readonly right: {
                  readonly count: number
                  readonly start: number
                }
              }[]
              readonly kind: 'overlapping'
              readonly overlaps: readonly {
                readonly base: {
                  readonly count: number
                  readonly start: number
                }
                readonly left: {
                  readonly count: number
                  readonly start: number
                }
                readonly right: {
                  readonly count: number
                  readonly start: number
                }
              }[]
            }
          | {
              readonly kind: 'not-lines'
            }
        >
        readonly unsupported: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<
          | {
              readonly missing: readonly number[]
              readonly of: 'base' | 'content' | 'left' | 'right'
              readonly why: 'parts-missing'
            }
          | {
              readonly of: 'base' | 'content' | 'left' | 'right'
              readonly why: 'parts-unseen'
            }
        >
        readonly 'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly countsAsAccess: true
      readonly since: 3
      readonly limit: 'input'
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly base:
          | {
              readonly bytes: Uint8Array<ArrayBufferLike>
              readonly kind: 'whole'
            }
          | {
              readonly count: number
              readonly kind: 'parts'
              readonly version: string
            }
        readonly instance: string
        readonly left:
          | {
              readonly bytes: Uint8Array<ArrayBufferLike>
              readonly kind: 'whole'
            }
          | {
              readonly count: number
              readonly kind: 'parts'
              readonly version: string
            }
        readonly operation: {
          readonly atMs: number
          readonly id: string
        }
        readonly right:
          | {
              readonly bytes: Uint8Array<ArrayBufferLike>
              readonly kind: 'whole'
            }
          | {
              readonly count: number
              readonly kind: 'parts'
              readonly version: string
            }
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'read-overwritten': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly atMs: number
          readonly bytes: number
          readonly from: number
          readonly part: Uint8Array<ArrayBufferLike>
          readonly path: string
          readonly version: string
        }>
        readonly 'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: 3
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly from?: number
        readonly instance: string
        readonly limit?: number
        readonly overwritten: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'read-changes': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly changes: readonly {
            readonly by: {
              readonly kind: 'agent' | 'another-participant' | 'person'
            }
            readonly files: readonly (
              | {
                  readonly kind: 'written'
                  readonly path: string
                  readonly version: string | null
                }
              | {
                  readonly kind: 'removed'
                  readonly path: string
                }
              | {
                  readonly from: string
                  readonly kind: 'moved'
                  readonly path: string
                }
            )[]
            readonly position: number
          }[]
          readonly isAll: boolean
          readonly isWhole: boolean
          readonly position: number
        }>
        readonly 'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: 3
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly after: number
        readonly instance: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'read-conventions': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly declared:
            | {
                readonly file: string
                readonly kind: 'unreadable'
                readonly reason: string
              }
            | {
                readonly file: string
                readonly kind: 'file-refused'
                readonly refused: string
              }
            | {
                readonly directories: readonly {
                  readonly convention: string
                  readonly path: string
                  readonly standing:
                    | {
                        readonly isThere: boolean
                        readonly kind: 'in-effect'
                        readonly title: string
                      }
                    | {
                        readonly isThere: boolean
                        readonly kind: 'not-installed'
                        readonly stocked: {
                          readonly plugin: string
                          readonly standing: 'absent' | 'disabled' | 'held' | 'other'
                          readonly title: string
                          readonly version: string
                        } | null
                      }
                    | {
                        readonly by: readonly string[]
                        readonly kind: 'conflict'
                      }
                    | {
                        readonly kind: 'uninterpreted'
                        readonly reason: string
                      }
                  readonly writtenIn: 'local' | 'shared'
                }[]
                readonly kind: 'read'
                readonly total: number
              }
          readonly proposed: readonly {
            readonly convention: string
            readonly from: {
              readonly plugin: string
              readonly version: string
            } | null
            readonly offer: string
            readonly path: string
            readonly title: string
          }[]
        }>
        readonly 'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly countsAsAccess: true
      readonly since: 4
      readonly limit: 'input'
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly instance: string
        readonly lookedAt: readonly string[]
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'declare-convention': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<{
          readonly aside: readonly {
            readonly id: string
            readonly what: 'leftover' | 'overwritten'
          }[]
          readonly changed: boolean
        }>
        readonly 'not-committed': import('@omne-harness/public-contract').Codec<
          | {
              readonly detail: string | null
              readonly reason:
                | 'denied'
                | 'disabled'
                | 'held-other'
                | 'not-stocked'
                | 'other-version'
                | 'refused'
                | 'unavailable'
              readonly why: 'not-installed'
            }
          | {
              readonly aside: readonly {
                readonly id: string
                readonly what: 'leftover' | 'overwritten'
              }[]
              readonly because:
                | {
                    readonly file: string
                    readonly kind: 'unreadable'
                    readonly reason: string
                  }
                | {
                    readonly file: string
                    readonly kind: 'file-refused'
                    readonly refused: string
                  }
                | {
                    readonly kind: 'conflict' | 'overridden' | 'unavailable'
                  }
                | {
                    readonly file: string
                    readonly kind: 'not-editable'
                  }
                | {
                    readonly kind: 'refused'
                    readonly reason: string
                  }
                | {
                    readonly kind: 'full'
                    readonly room:
                      | {
                          readonly what: 'disk'
                        }
                      | {
                          readonly freesAtMs: number
                          readonly what: 'overwritten'
                        }
                      | {
                          readonly mostBytes: number
                          readonly what: 'too-large-to-keep'
                        }
                  }
              readonly isInstalled: boolean
              readonly why: 'not-declared'
            }
          | {
              readonly afterMs: number
              readonly why: 'forgotten'
            }
          | {
              readonly nowMs: number
              readonly why: 'ahead'
            }
        >
        readonly 'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
        readonly unknown: true
      }
      readonly identity: 'login'
      readonly effect: 'commit'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: 4
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly act: 'follow' | 'not-here' | 'withdraw'
        readonly convention: string
        readonly install: {
          readonly plugin: string
          readonly version: string
        } | null
        readonly instance: string
        readonly into: 'local' | 'shared'
        readonly operation: {
          readonly atMs: number
          readonly id: string
        }
        readonly path: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
    readonly 'query-declare-convention': {
      readonly outcomes: {
        readonly succeeded: import('@omne-harness/public-contract').Codec<
          | {
              readonly aside: readonly {
                readonly id: string
                readonly what: 'leftover' | 'overwritten'
              }[]
              readonly kind: 'declared'
            }
          | {
              readonly kind: 'unknown'
            }
          | {
              readonly aside: readonly {
                readonly id: string
                readonly what: 'leftover' | 'overwritten'
              }[]
              readonly isInstalled: boolean | null
              readonly kind: 'not-declared'
            }
        >
        readonly 'not-found': import('@omne-harness/public-contract').Codec<
          | {
              readonly what: 'path'
            }
          | {
              readonly reason: string
              readonly what: 'instance'
            }
        >
        readonly invalid: import('@omne-harness/public-contract').Codec<{
          readonly reason: string
        }>
        readonly 'basis-unavailable': true
        readonly denied: true
        readonly 'protocol-rejected': true
      }
      readonly identity: 'login'
      readonly effect: 'read'
      readonly limit: 'small'
      readonly countsAsAccess: true
      readonly since: 4
      readonly body: import('@omne-harness/public-contract').Codec<{
        readonly act: 'follow' | 'not-here' | 'withdraw'
        readonly convention: string
        readonly install: {
          readonly plugin: string
          readonly version: string
        } | null
        readonly instance: string
        readonly into: 'local' | 'shared'
        readonly operation: {
          readonly atMs: number
          readonly id: string
        }
        readonly path: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
    }
  }
  readonly name: 'workspace'
  readonly major: 1
  readonly observations: {
    readonly 'observe-copies': {
      readonly identity: 'login'
      readonly since: 5
      readonly open: import('@omne-harness/public-contract').Codec<{
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
      readonly frame: import('@omne-harness/public-contract').Codec<{
        readonly kind: 'changed'
        readonly source?: string
      }>
      readonly ends: readonly []
    }
    readonly 'observe-files': {
      readonly identity: 'login'
      readonly since: 2
      readonly open: import('@omne-harness/public-contract').Codec<{
        readonly instance: string
        readonly tenant: import('@omne-harness/legal-identity').TenantId
        readonly workspace: string
      }>
      readonly frame: import('@omne-harness/public-contract').Codec<{
        readonly change?: {
          readonly by:
            | {
                readonly kind: 'named'
                readonly name: string
                readonly who?: 'agent' | 'person'
              }
            | {
                readonly kind: 'another-participant'
              }
            | {
                readonly kind: 'unknown'
              }
          readonly files: readonly string[]
          readonly moved: readonly {
            readonly from: string
            readonly to: string
          }[]
        }
        readonly kind: 'changed'
      }>
      readonly ends: readonly []
    }
  }
}
export type WorkspaceProtocol = typeof workspaceProtocol
export type WorkspaceSummaryBody = RuleValue<typeof summary>
export type WorkspaceViewBody = RuleValue<typeof view>
export type WorkspaceInstanceBody = RuleValue<typeof instance>
export type WorkspaceFileLookBody = RuleValue<typeof looked>
export type WorkspaceFileEntryBody = RuleValue<typeof fileEntry>
export type WorkspaceFileHitBody = RuleValue<typeof hit>
export type WorkspaceFileChangeBody = RuleValue<typeof change>
export type WorkspaceRecordedChangeBody = RuleValue<typeof recorded>
export type WorkspaceConventionHereBody = RuleValue<typeof conventionHere>
export type WorkspaceConventionProposalBody = RuleValue<typeof proposal>
export type WorkspaceConventionsBody = RuleValue<typeof conventionsHere>
export {}
```

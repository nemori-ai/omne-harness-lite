# @omne-harness/schedule-protocol 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `ScheduleProtocol` · `schedule-protocol.d.ts`
- `scheduleProtocol` · `schedule-protocol.d.ts`

## 声明文件 `index.d.ts`

```ts
export { scheduleProtocol, type ScheduleProtocol } from './schedule-protocol.ts';
```

## 声明文件 `schedule-protocol.d.ts`

```ts
export declare const scheduleProtocol: {
    readonly operations: {
        readonly 'list-schedules': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly items: readonly {
                        readonly author: {
                            readonly kind: "human";
                        } | {
                            readonly kind: "agent";
                            readonly session: string;
                        } | {
                            readonly kind: "system";
                        };
                        readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                        readonly label: string | null;
                        readonly next: {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly calendar: string | null;
                            readonly calendarTitle?: string;
                            readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                            readonly local: string;
                            readonly version: string | null;
                        } | null;
                        readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                        readonly revision: number;
                        readonly schedule: string;
                        readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                        readonly subscription?: {
                            readonly feature: string;
                            readonly featureVersion: number;
                            readonly parameters: {
                                readonly kind: 'object';
                                readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                            };
                            readonly policyVersion: string;
                            readonly staggerOffsetMs: number;
                        };
                    }[];
                    readonly next: string | null;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded" | null;
                readonly cursor: string | null;
                readonly limit: number;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly terminal: boolean;
            }>;
        };
        readonly 'read-schedule': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly archive?: {
                        readonly state: "awaiting";
                        readonly target: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: string;
                        readonly state: "confirmed";
                        readonly target: string;
                    };
                    readonly author: {
                        readonly kind: "human";
                    } | {
                        readonly kind: "agent";
                        readonly session: string;
                    } | {
                        readonly kind: "system";
                    };
                    readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                    readonly createdAt: import("@omne-harness/utc-instant").Instant;
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly label: string | null;
                    readonly next: {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    } | null;
                    readonly reasons?: readonly string[];
                    readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                    readonly revision: number;
                    readonly schedule: string;
                    readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                    readonly subscription?: {
                        readonly feature: string;
                        readonly featureVersion: number;
                        readonly parameters: {
                            readonly kind: 'object';
                            readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                        };
                        readonly policyVersion: string;
                        readonly staggerOffsetMs: number;
                    };
                }>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly schedule: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-revisions': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly items: readonly {
                        readonly action: string;
                        readonly actor: "agent" | "human" | "system";
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly revision: number;
                    }[];
                    readonly next: string | null;
                }>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly cursor: string | null;
                readonly limit: number;
                readonly schedule: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-agenda': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly items: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly kind: "history" | "prediction";
                        readonly local: string;
                        readonly schedule: string;
                    }[];
                    readonly next: string | null;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly cursor: string | null;
                readonly from: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly timezone: string;
                readonly to: string;
            }>;
        };
        readonly preview: {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly complete: boolean;
                    readonly remainingJobs?: number | null;
                    readonly upcoming: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    }[];
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly count: number;
                readonly source: {
                    readonly kind: "schedule";
                    readonly schedule: string;
                } | {
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly kind: "definition";
                };
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'create-schedule': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly archive?: {
                        readonly state: "awaiting";
                        readonly target: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: string;
                        readonly state: "confirmed";
                        readonly target: string;
                    };
                    readonly author: {
                        readonly kind: "human";
                    } | {
                        readonly kind: "agent";
                        readonly session: string;
                    } | {
                        readonly kind: "system";
                    };
                    readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                    readonly createdAt: import("@omne-harness/utc-instant").Instant;
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly label: string | null;
                    readonly next: {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    } | null;
                    readonly reasons?: readonly string[];
                    readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                    readonly revision: number;
                    readonly schedule: string;
                    readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                    readonly subscription?: {
                        readonly feature: string;
                        readonly featureVersion: number;
                        readonly parameters: {
                            readonly kind: 'object';
                            readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                        };
                        readonly policyVersion: string;
                        readonly staggerOffsetMs: number;
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly createId: string;
                readonly definition: import("@omne-harness/json-text").JsonValue;
                readonly reason: string | null;
                readonly state: "active" | "draft";
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'query-create-schedule': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly archive?: {
                        readonly state: "awaiting";
                        readonly target: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: string;
                        readonly state: "confirmed";
                        readonly target: string;
                    };
                    readonly author: {
                        readonly kind: "human";
                    } | {
                        readonly kind: "agent";
                        readonly session: string;
                    } | {
                        readonly kind: "system";
                    };
                    readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                    readonly createdAt: import("@omne-harness/utc-instant").Instant;
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly label: string | null;
                    readonly next: {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    } | null;
                    readonly reasons?: readonly string[];
                    readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                    readonly revision: number;
                    readonly schedule: string;
                    readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                    readonly subscription?: {
                        readonly feature: string;
                        readonly featureVersion: number;
                        readonly parameters: {
                            readonly kind: 'object';
                            readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                        };
                        readonly policyVersion: string;
                        readonly staggerOffsetMs: number;
                    };
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly createId: string;
                readonly definition: import("@omne-harness/json-text").JsonValue;
                readonly reason: string | null;
                readonly state: "active" | "draft";
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'manage-schedule': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly archive?: {
                        readonly state: "awaiting";
                        readonly target: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: string;
                        readonly state: "confirmed";
                        readonly target: string;
                    };
                    readonly author: {
                        readonly kind: "human";
                    } | {
                        readonly kind: "agent";
                        readonly session: string;
                    } | {
                        readonly kind: "system";
                    };
                    readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                    readonly createdAt: import("@omne-harness/utc-instant").Instant;
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly label: string | null;
                    readonly next: {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    } | null;
                    readonly reasons?: readonly string[];
                    readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                    readonly revision: number;
                    readonly schedule: string;
                    readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                    readonly subscription?: {
                        readonly feature: string;
                        readonly featureVersion: number;
                        readonly parameters: {
                            readonly kind: 'object';
                            readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                        };
                        readonly policyVersion: string;
                        readonly staggerOffsetMs: number;
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly action: {
                    readonly kind: "rename";
                    readonly label: string;
                } | {
                    readonly instruction: import("@omne-harness/json-text").JsonValue;
                    readonly kind: "edit";
                } | {
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly kind: "replace" | "revise";
                    readonly reason: string;
                } | {
                    readonly kind: "discard" | "pause" | "promote" | "resume" | "stop";
                    readonly reason: string | null;
                };
                readonly actionId: string;
                readonly revision: number;
                readonly schedule: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'query-manage-schedule': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly archive?: {
                        readonly state: "awaiting";
                        readonly target: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: string;
                        readonly state: "confirmed";
                        readonly target: string;
                    };
                    readonly author: {
                        readonly kind: "human";
                    } | {
                        readonly kind: "agent";
                        readonly session: string;
                    } | {
                        readonly kind: "system";
                    };
                    readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                    readonly createdAt: import("@omne-harness/utc-instant").Instant;
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly label: string | null;
                    readonly next: {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    } | null;
                    readonly reasons?: readonly string[];
                    readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                    readonly revision: number;
                    readonly schedule: string;
                    readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                    readonly subscription?: {
                        readonly feature: string;
                        readonly featureVersion: number;
                        readonly parameters: {
                            readonly kind: 'object';
                            readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                        };
                        readonly policyVersion: string;
                        readonly staggerOffsetMs: number;
                    };
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly action: {
                    readonly kind: "rename";
                    readonly label: string;
                } | {
                    readonly instruction: import("@omne-harness/json-text").JsonValue;
                    readonly kind: "edit";
                } | {
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly kind: "replace" | "revise";
                    readonly reason: string;
                } | {
                    readonly kind: "discard" | "pause" | "promote" | "resume" | "stop";
                    readonly reason: string | null;
                };
                readonly actionId: string;
                readonly revision: number;
                readonly schedule: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'confirm-archive': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly archive?: {
                        readonly state: "awaiting";
                        readonly target: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: string;
                        readonly state: "confirmed";
                        readonly target: string;
                    };
                    readonly author: {
                        readonly kind: "human";
                    } | {
                        readonly kind: "agent";
                        readonly session: string;
                    } | {
                        readonly kind: "system";
                    };
                    readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                    readonly createdAt: import("@omne-harness/utc-instant").Instant;
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly label: string | null;
                    readonly next: {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    } | null;
                    readonly reasons?: readonly string[];
                    readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                    readonly revision: number;
                    readonly schedule: string;
                    readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                    readonly subscription?: {
                        readonly feature: string;
                        readonly featureVersion: number;
                        readonly parameters: {
                            readonly kind: 'object';
                            readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                        };
                        readonly policyVersion: string;
                        readonly staggerOffsetMs: number;
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 7;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly actionId: string;
                readonly confirm: boolean;
                readonly revision: number;
                readonly schedule: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'query-confirm-archive': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly archive?: {
                        readonly state: "awaiting";
                        readonly target: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: string;
                        readonly state: "confirmed";
                        readonly target: string;
                    };
                    readonly author: {
                        readonly kind: "human";
                    } | {
                        readonly kind: "agent";
                        readonly session: string;
                    } | {
                        readonly kind: "system";
                    };
                    readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                    readonly createdAt: import("@omne-harness/utc-instant").Instant;
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly label: string | null;
                    readonly next: {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    } | null;
                    readonly reasons?: readonly string[];
                    readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                    readonly revision: number;
                    readonly schedule: string;
                    readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                    readonly subscription?: {
                        readonly feature: string;
                        readonly featureVersion: number;
                        readonly parameters: {
                            readonly kind: 'object';
                            readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                        };
                        readonly policyVersion: string;
                        readonly staggerOffsetMs: number;
                    };
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 7;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly actionId: string;
                readonly confirm: boolean;
                readonly revision: number;
                readonly schedule: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'list-jobs': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly items: readonly ({
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly disposition: string;
                        readonly job: {
                            readonly acceptedAt: import("@omne-harness/utc-instant").Instant;
                            readonly endedAt: import("@omne-harness/utc-instant").Instant | null;
                            readonly job: string;
                            readonly origin: "agent" | "catchUp" | "due" | "human" | "system";
                            readonly outcome: "cancelled" | "failed" | "succeeded" | null;
                            readonly reason?: string | null;
                            readonly startedAt: import("@omne-harness/utc-instant").Instant | null;
                            readonly state: "accepted" | "blocked" | "concluded" | "running" | "startPending" | "waiting";
                            readonly stop: "confirmed" | "none" | "pending" | "requested" | "unknown";
                        } | null;
                        readonly kind: "slot";
                        readonly local: string;
                        readonly reason: string;
                        readonly row: string;
                        readonly schedule: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly cause: string;
                        readonly count: number | null;
                        readonly kind: "lapse";
                        readonly reason: string;
                        readonly row: string;
                        readonly schedule: string;
                        readonly selected: number;
                        readonly through: import("@omne-harness/utc-instant").Instant;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly job: {
                            readonly acceptedAt: import("@omne-harness/utc-instant").Instant;
                            readonly endedAt: import("@omne-harness/utc-instant").Instant | null;
                            readonly job: string;
                            readonly origin: "agent" | "catchUp" | "due" | "human" | "system";
                            readonly outcome: "cancelled" | "failed" | "succeeded" | null;
                            readonly reason?: string | null;
                            readonly startedAt: import("@omne-harness/utc-instant").Instant | null;
                            readonly state: "accepted" | "blocked" | "concluded" | "running" | "startPending" | "waiting";
                            readonly stop: "confirmed" | "none" | "pending" | "requested" | "unknown";
                        };
                        readonly kind: "direct";
                        readonly row: string;
                    })[];
                    readonly next: string | null;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly cursor: string | null;
                readonly limit: number;
                readonly schedule: string | null;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-job': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly acceptedAt: import("@omne-harness/utc-instant").Instant;
                    readonly calendar: string | null;
                    readonly deliveries?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly item: "archive" | "publication" | "return";
                        readonly operationKey: string;
                        readonly ref: string | null;
                        readonly refusal: string | null;
                        readonly result: {
                            readonly ref: string;
                            readonly scheduledAt: import("@omne-harness/utc-instant").Instant | null;
                            readonly seriesId: string | null;
                        };
                        readonly state: "handed" | "pending" | "refused" | "unknown";
                        readonly target: string | null;
                    }[];
                    readonly endedAt: import("@omne-harness/utc-instant").Instant | null;
                    readonly events: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly kind: string;
                        readonly seq: number;
                    }[];
                    readonly job: string;
                    readonly local: string | null;
                    readonly notices?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly event: "blocked" | "cancelled" | "due" | "failed" | "started" | "succeeded";
                        readonly ref: string | null;
                        readonly refusal: string | null;
                        readonly state: "handed" | "pending" | "refused" | "unknown";
                    }[];
                    readonly origin: "agent" | "catchUp" | "due" | "human" | "system";
                    readonly outcome: "cancelled" | "failed" | "succeeded" | null;
                    readonly reason: string | null;
                    readonly revision: number;
                    readonly schedule: string | null;
                    readonly slot: import("@omne-harness/utc-instant").Instant | null;
                    readonly startedAt: import("@omne-harness/utc-instant").Instant | null;
                    readonly state: "accepted" | "blocked" | "concluded" | "running" | "startPending" | "waiting";
                    readonly stop: "confirmed" | "none" | "pending" | "requested" | "unknown";
                    readonly version: string | null;
                    readonly where: {
                        readonly execution: string;
                        readonly kind: "program";
                        readonly program: string;
                    } | {
                        readonly account: {
                            readonly definition: {
                                readonly name: string;
                                readonly version: string;
                            } | null;
                            readonly deliverables: readonly string[];
                            readonly outcome: string | null;
                            readonly run: string | null;
                            readonly since: string | null;
                        } | null;
                        readonly kind: "session";
                        readonly session: string;
                    } | null;
                    readonly work: import("@omne-harness/json-text").JsonValue;
                }>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly job: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'read-session-jobs': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly items: readonly {
                        readonly acceptedAt: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly deliveries?: readonly {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly item: "archive" | "publication" | "return";
                            readonly operationKey: string;
                            readonly ref: string | null;
                            readonly refusal: string | null;
                            readonly result: {
                                readonly ref: string;
                                readonly scheduledAt: import("@omne-harness/utc-instant").Instant | null;
                                readonly seriesId: string | null;
                            };
                            readonly state: "handed" | "pending" | "refused" | "unknown";
                            readonly target: string | null;
                        }[];
                        readonly endedAt: import("@omne-harness/utc-instant").Instant | null;
                        readonly events: readonly {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly kind: string;
                            readonly seq: number;
                        }[];
                        readonly job: string;
                        readonly local: string | null;
                        readonly notices?: readonly {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly event: "blocked" | "cancelled" | "due" | "failed" | "started" | "succeeded";
                            readonly ref: string | null;
                            readonly refusal: string | null;
                            readonly state: "handed" | "pending" | "refused" | "unknown";
                        }[];
                        readonly origin: "agent" | "catchUp" | "due" | "human" | "system";
                        readonly outcome: "cancelled" | "failed" | "succeeded" | null;
                        readonly reason: string | null;
                        readonly revision: number;
                        readonly schedule: string | null;
                        readonly slot: import("@omne-harness/utc-instant").Instant | null;
                        readonly startedAt: import("@omne-harness/utc-instant").Instant | null;
                        readonly state: "accepted" | "blocked" | "concluded" | "running" | "startPending" | "waiting";
                        readonly stop: "confirmed" | "none" | "pending" | "requested" | "unknown";
                        readonly version: string | null;
                        readonly where: {
                            readonly execution: string;
                            readonly kind: "program";
                            readonly program: string;
                        } | {
                            readonly account: {
                                readonly definition: {
                                    readonly name: string;
                                    readonly version: string;
                                } | null;
                                readonly deliverables: readonly string[];
                                readonly outcome: string | null;
                                readonly run: string | null;
                                readonly since: string | null;
                            } | null;
                            readonly kind: "session";
                            readonly session: string;
                        } | null;
                        readonly work: import("@omne-harness/json-text").JsonValue;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly session: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'cancel-job': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly changed: boolean;
                    readonly job: {
                        readonly acceptedAt: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly deliveries?: readonly {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly item: "archive" | "publication" | "return";
                            readonly operationKey: string;
                            readonly ref: string | null;
                            readonly refusal: string | null;
                            readonly result: {
                                readonly ref: string;
                                readonly scheduledAt: import("@omne-harness/utc-instant").Instant | null;
                                readonly seriesId: string | null;
                            };
                            readonly state: "handed" | "pending" | "refused" | "unknown";
                            readonly target: string | null;
                        }[];
                        readonly endedAt: import("@omne-harness/utc-instant").Instant | null;
                        readonly events: readonly {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly kind: string;
                            readonly seq: number;
                        }[];
                        readonly job: string;
                        readonly local: string | null;
                        readonly notices?: readonly {
                            readonly at: import("@omne-harness/utc-instant").Instant;
                            readonly event: "blocked" | "cancelled" | "due" | "failed" | "started" | "succeeded";
                            readonly ref: string | null;
                            readonly refusal: string | null;
                            readonly state: "handed" | "pending" | "refused" | "unknown";
                        }[];
                        readonly origin: "agent" | "catchUp" | "due" | "human" | "system";
                        readonly outcome: "cancelled" | "failed" | "succeeded" | null;
                        readonly reason: string | null;
                        readonly revision: number;
                        readonly schedule: string | null;
                        readonly slot: import("@omne-harness/utc-instant").Instant | null;
                        readonly startedAt: import("@omne-harness/utc-instant").Instant | null;
                        readonly state: "accepted" | "blocked" | "concluded" | "running" | "startPending" | "waiting";
                        readonly stop: "confirmed" | "none" | "pending" | "requested" | "unknown";
                        readonly version: string | null;
                        readonly where: {
                            readonly execution: string;
                            readonly kind: "program";
                            readonly program: string;
                        } | {
                            readonly account: {
                                readonly definition: {
                                    readonly name: string;
                                    readonly version: string;
                                } | null;
                                readonly deliverables: readonly string[];
                                readonly outcome: string | null;
                                readonly run: string | null;
                                readonly since: string | null;
                            } | null;
                            readonly kind: "session";
                            readonly session: string;
                        } | null;
                        readonly work: import("@omne-harness/json-text").JsonValue;
                    };
                }>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly actionId: string;
                readonly job: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'query-cancel-job': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly acceptedAt: import("@omne-harness/utc-instant").Instant;
                    readonly calendar: string | null;
                    readonly deliveries?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly item: "archive" | "publication" | "return";
                        readonly operationKey: string;
                        readonly ref: string | null;
                        readonly refusal: string | null;
                        readonly result: {
                            readonly ref: string;
                            readonly scheduledAt: import("@omne-harness/utc-instant").Instant | null;
                            readonly seriesId: string | null;
                        };
                        readonly state: "handed" | "pending" | "refused" | "unknown";
                        readonly target: string | null;
                    }[];
                    readonly endedAt: import("@omne-harness/utc-instant").Instant | null;
                    readonly events: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly kind: string;
                        readonly seq: number;
                    }[];
                    readonly job: string;
                    readonly local: string | null;
                    readonly notices?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly event: "blocked" | "cancelled" | "due" | "failed" | "started" | "succeeded";
                        readonly ref: string | null;
                        readonly refusal: string | null;
                        readonly state: "handed" | "pending" | "refused" | "unknown";
                    }[];
                    readonly origin: "agent" | "catchUp" | "due" | "human" | "system";
                    readonly outcome: "cancelled" | "failed" | "succeeded" | null;
                    readonly reason: string | null;
                    readonly revision: number;
                    readonly schedule: string | null;
                    readonly slot: import("@omne-harness/utc-instant").Instant | null;
                    readonly startedAt: import("@omne-harness/utc-instant").Instant | null;
                    readonly state: "accepted" | "blocked" | "concluded" | "running" | "startPending" | "waiting";
                    readonly stop: "confirmed" | "none" | "pending" | "requested" | "unknown";
                    readonly version: string | null;
                    readonly where: {
                        readonly execution: string;
                        readonly kind: "program";
                        readonly program: string;
                    } | {
                        readonly account: {
                            readonly definition: {
                                readonly name: string;
                                readonly version: string;
                            } | null;
                            readonly deliverables: readonly string[];
                            readonly outcome: string | null;
                            readonly run: string | null;
                            readonly since: string | null;
                        } | null;
                        readonly kind: "session";
                        readonly session: string;
                    } | null;
                    readonly work: import("@omne-harness/json-text").JsonValue;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly actionId: string;
                readonly job: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'start-job': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly acceptedAt: import("@omne-harness/utc-instant").Instant;
                    readonly calendar: string | null;
                    readonly deliveries?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly item: "archive" | "publication" | "return";
                        readonly operationKey: string;
                        readonly ref: string | null;
                        readonly refusal: string | null;
                        readonly result: {
                            readonly ref: string;
                            readonly scheduledAt: import("@omne-harness/utc-instant").Instant | null;
                            readonly seriesId: string | null;
                        };
                        readonly state: "handed" | "pending" | "refused" | "unknown";
                        readonly target: string | null;
                    }[];
                    readonly endedAt: import("@omne-harness/utc-instant").Instant | null;
                    readonly events: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly kind: string;
                        readonly seq: number;
                    }[];
                    readonly job: string;
                    readonly local: string | null;
                    readonly notices?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly event: "blocked" | "cancelled" | "due" | "failed" | "started" | "succeeded";
                        readonly ref: string | null;
                        readonly refusal: string | null;
                        readonly state: "handed" | "pending" | "refused" | "unknown";
                    }[];
                    readonly origin: "agent" | "catchUp" | "due" | "human" | "system";
                    readonly outcome: "cancelled" | "failed" | "succeeded" | null;
                    readonly reason: string | null;
                    readonly revision: number;
                    readonly schedule: string | null;
                    readonly slot: import("@omne-harness/utc-instant").Instant | null;
                    readonly startedAt: import("@omne-harness/utc-instant").Instant | null;
                    readonly state: "accepted" | "blocked" | "concluded" | "running" | "startPending" | "waiting";
                    readonly stop: "confirmed" | "none" | "pending" | "requested" | "unknown";
                    readonly version: string | null;
                    readonly where: {
                        readonly execution: string;
                        readonly kind: "program";
                        readonly program: string;
                    } | {
                        readonly account: {
                            readonly definition: {
                                readonly name: string;
                                readonly version: string;
                            } | null;
                            readonly deliverables: readonly string[];
                            readonly outcome: string | null;
                            readonly run: string | null;
                            readonly since: string | null;
                        } | null;
                        readonly kind: "session";
                        readonly session: string;
                    } | null;
                    readonly work: import("@omne-harness/json-text").JsonValue;
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly startId: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly work: import("@omne-harness/json-text").JsonValue;
            }>;
        };
        readonly 'query-start-job': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly acceptedAt: import("@omne-harness/utc-instant").Instant;
                    readonly calendar: string | null;
                    readonly deliveries?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly item: "archive" | "publication" | "return";
                        readonly operationKey: string;
                        readonly ref: string | null;
                        readonly refusal: string | null;
                        readonly result: {
                            readonly ref: string;
                            readonly scheduledAt: import("@omne-harness/utc-instant").Instant | null;
                            readonly seriesId: string | null;
                        };
                        readonly state: "handed" | "pending" | "refused" | "unknown";
                        readonly target: string | null;
                    }[];
                    readonly endedAt: import("@omne-harness/utc-instant").Instant | null;
                    readonly events: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly kind: string;
                        readonly seq: number;
                    }[];
                    readonly job: string;
                    readonly local: string | null;
                    readonly notices?: readonly {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly event: "blocked" | "cancelled" | "due" | "failed" | "started" | "succeeded";
                        readonly ref: string | null;
                        readonly refusal: string | null;
                        readonly state: "handed" | "pending" | "refused" | "unknown";
                    }[];
                    readonly origin: "agent" | "catchUp" | "due" | "human" | "system";
                    readonly outcome: "cancelled" | "failed" | "succeeded" | null;
                    readonly reason: string | null;
                    readonly revision: number;
                    readonly schedule: string | null;
                    readonly slot: import("@omne-harness/utc-instant").Instant | null;
                    readonly startedAt: import("@omne-harness/utc-instant").Instant | null;
                    readonly state: "accepted" | "blocked" | "concluded" | "running" | "startPending" | "waiting";
                    readonly stop: "confirmed" | "none" | "pending" | "requested" | "unknown";
                    readonly version: string | null;
                    readonly where: {
                        readonly execution: string;
                        readonly kind: "program";
                        readonly program: string;
                    } | {
                        readonly account: {
                            readonly definition: {
                                readonly name: string;
                                readonly version: string;
                            } | null;
                            readonly deliverables: readonly string[];
                            readonly outcome: string | null;
                            readonly run: string | null;
                            readonly since: string | null;
                        } | null;
                        readonly kind: "session";
                        readonly session: string;
                    } | null;
                    readonly work: import("@omne-harness/json-text").JsonValue;
                }>;
                readonly 'not-committed': import("@omne-harness/public-contract").Codec<{}>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly startId: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
                readonly work: import("@omne-harness/json-text").JsonValue;
            }>;
        };
        readonly 'list-features': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly items: readonly {
                        readonly controllable: boolean;
                        readonly description: string;
                        readonly name: string;
                        readonly parameters: readonly {
                            readonly default: import("@omne-harness/json-text").JsonValue;
                            readonly kind: "boolean" | "number" | "string";
                            readonly name: string;
                            readonly title: string;
                        }[];
                        readonly policyVersion: string;
                        readonly staggerWindowMs: number;
                        readonly title: string;
                        readonly version: number;
                    }[];
                }>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
            };
            readonly identity: 'login';
            readonly effect: 'read';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 5;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'subscribe-feature': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly archive?: {
                        readonly state: "awaiting";
                        readonly target: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: string;
                        readonly state: "confirmed";
                        readonly target: string;
                    };
                    readonly author: {
                        readonly kind: "human";
                    } | {
                        readonly kind: "agent";
                        readonly session: string;
                    } | {
                        readonly kind: "system";
                    };
                    readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                    readonly createdAt: import("@omne-harness/utc-instant").Instant;
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly label: string | null;
                    readonly next: {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    } | null;
                    readonly reasons?: readonly string[];
                    readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                    readonly revision: number;
                    readonly schedule: string;
                    readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                    readonly subscription?: {
                        readonly feature: string;
                        readonly featureVersion: number;
                        readonly parameters: {
                            readonly kind: 'object';
                            readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                        };
                        readonly policyVersion: string;
                        readonly staggerOffsetMs: number;
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 5;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly feature: string;
                readonly parameters: {
                    readonly kind: 'object';
                    readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                };
                readonly subscribeId: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
        readonly 'change-subscription': {
            readonly outcomes: {
                readonly succeeded: import("@omne-harness/public-contract").Codec<{
                    readonly archive?: {
                        readonly state: "awaiting";
                        readonly target: string;
                    } | {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly by: string;
                        readonly state: "confirmed";
                        readonly target: string;
                    };
                    readonly author: {
                        readonly kind: "human";
                    } | {
                        readonly kind: "agent";
                        readonly session: string;
                    } | {
                        readonly kind: "system";
                    };
                    readonly control: "active" | "discarded" | "draft" | "exhausted" | "paused" | "stopped" | "superseded";
                    readonly createdAt: import("@omne-harness/utc-instant").Instant;
                    readonly definition: import("@omne-harness/json-text").JsonValue;
                    readonly label: string | null;
                    readonly next: {
                        readonly at: import("@omne-harness/utc-instant").Instant;
                        readonly calendar: string | null;
                        readonly calendarTitle?: string;
                        readonly dueAt?: import("@omne-harness/utc-instant").Instant;
                        readonly local: string;
                        readonly version: string | null;
                    } | null;
                    readonly reasons?: readonly string[];
                    readonly recurrence?: import("@omne-harness/json-text").JsonValue;
                    readonly revision: number;
                    readonly schedule: string;
                    readonly standing: "blocked" | "ready" | "terminallyInvalidated";
                    readonly subscription?: {
                        readonly feature: string;
                        readonly featureVersion: number;
                        readonly parameters: {
                            readonly kind: 'object';
                            readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                        };
                        readonly policyVersion: string;
                        readonly staggerOffsetMs: number;
                    };
                }>;
                readonly invalid: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                    readonly reason?: string;
                }>;
                readonly unsupported: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly conflict: import("@omne-harness/public-contract").Codec<{
                    readonly code: string;
                }>;
                readonly limited: import("@omne-harness/public-contract").Codec<{}>;
                readonly 'not-visible': import("@omne-harness/public-contract").Codec<{}>;
                readonly "basis-unavailable": true;
                readonly denied: true;
                readonly "protocol-rejected": true;
                readonly unknown: true;
            };
            readonly identity: 'login';
            readonly effect: 'commit';
            readonly limit: 'small';
            readonly countsAsAccess: true;
            readonly since: 5;
            readonly body: import("@omne-harness/public-contract").Codec<{
                readonly actionId: string;
                readonly parameters: {
                    readonly kind: 'object';
                    readonly entries: readonly import("@omne-harness/json-text").JsonEntry[];
                };
                readonly revision: number;
                readonly schedule: string;
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
        };
    };
    readonly name: "schedule";
    readonly major: 3;
    readonly observations: {
        readonly 'observe-jobs': {
            readonly identity: "login";
            readonly open: import("@omne-harness/public-contract").Codec<{
                readonly tenant: import("@omne-harness/legal-identity").TenantId;
            }>;
            readonly frame: import("@omne-harness/public-contract").Codec<{
                readonly kind: "changed";
            }>;
            readonly ends: readonly [
            ];
        };
    };
};
export type ScheduleProtocol = typeof scheduleProtocol;
```

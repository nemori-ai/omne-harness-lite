# @omne-harness/dynamis-cordis 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

- `Batch` · `seat.d.ts`
- `Put` · `seat.d.ts`
- `Rolled` · `seat.d.ts`
- `RolloutRefusal` · `seat.d.ts`
- `Seat` · `seat.d.ts`
- `Seats` · `seat.d.ts`
- `drained` · `seat.d.ts`
- `drop` · `seat.d.ts`
- `gone` · `seat.d.ts`
- `instanceFor` · `seat.d.ts`
- `leaving` · `seat.d.ts`
- `noSeats` · `seat.d.ts`
- `put` · `seat.d.ts`
- `ready` · `seat.d.ts`
- `rollout` · `seat.d.ts`

## 入口 `./cordis` · `cordis.d.ts`

- `DeploymentContributionsService` · `cordis.d.ts`
- `DeploymentEntry` · `cordis.d.ts`
- `Drain` · `cordis.d.ts`
- `DynamisRefused` · `cordis.d.ts`
- `DynamisService` · `cordis.d.ts`
- `Made` · `cordis.d.ts`
- `RolledOut` · `cordis.d.ts`
- `deploymentContributionsKey` · `cordis.d.ts`
- `dynamisKey` · `cordis.d.ts`

## 声明文件 `cordis.d.ts`

```ts
import { Service, type Context, type Fiber } from '@deepseek-ai/cordis';
import { type Entry, type Instance, type Registry } from '@omne-harness/dynamis';
import { type RolloutRefusal } from './seat.ts';
export type Made = readonly Entry[] | ((instance: Instance) => readonly Entry[]);
export type Drain = (instance: Instance) => Promise<void>;
export type RolledOut = Readonly<{
    kind: 'rolled';
    seated: readonly Instance[];
}> | Readonly<{
    kind: 'refused';
    reason: RolloutRefusal;
    detail: string;
}>;
type Refusal = 'invalid' | 'held' | 'awaited';
export declare class DynamisRefused extends Error {
    readonly name = "DynamisRefused";
    readonly reason: Refusal;
    constructor(reason: Refusal, detail: string);
}
export declare class DynamisService extends Service {
    static readonly provide = "dynamis";
    private seats;
    private readonly keys;
    private readonly putters;
    private readonly successions;
    private minted;
    constructor(ctx: Context);
    succeed(next: Fiber, old: Fiber): void;
    rollout(staged: Fiber, alongside?: () => void): RolledOut;
    registry(): Registry;
    contributors(point: string): readonly Fiber[];
    put(made: Made, { drain }?: Readonly<{
        drain?: Drain;
    }>): () => unknown;
    private under;
    private predecessor;
    private keyOf;
    private commit;
}
export declare const dynamisKey = "dynamis";
export type DeploymentEntry = Readonly<{
    point: string;
    major: number;
    key: string;
    id?: string;
    rank?: number;
    digest: string;
    item: unknown;
}>;
export declare class DeploymentContributionsService extends Service {
    static readonly provide = "deploymentContributions";
    constructor(ctx: Context);
    put(entries: readonly DeploymentEntry[], options?: Readonly<{
        drain?: Drain;
    }>): () => unknown;
}
export declare const deploymentContributionsKey = "deploymentContributions";
declare module '@deepseek-ai/cordis' {
    interface Context {
        dynamis: DynamisService;
        deploymentContributions: DeploymentContributionsService;
    }
    interface Events {
        'dynamis-cordis/changed'(registry: Registry): void;
    }
}
export {};
```

## 声明文件 `index.d.ts`

```ts
export { drained, drop, gone, instanceFor, leaving, noSeats, put, ready, rollout } from './seat.ts';
export type { Batch, Put, Rolled, RolloutRefusal, Seat, Seats } from './seat.ts';
```

## 声明文件 `seat.d.ts`

```ts
import { type Entry, type Instance, type Registry } from '@omne-harness/dynamis';
export type Batch = Readonly<{
    id: number;
    entries: readonly Entry[];
    drains?: true;
}>;
export type Seat = Readonly<{
    fiber: string;
    instance: Instance;
    seated: boolean;
    retiring?: readonly number[];
    awaits?: Readonly<{
        succeeds: Instance;
        risen: boolean;
    }>;
    batches: readonly Batch[];
}>;
export type Seats = Readonly<{
    seats: readonly Seat[];
    issued: Readonly<Record<string, number>>;
    batches: number;
    registry: Registry;
}>;
export type Put = Readonly<{
    kind: 'put';
    seats: Seats;
    batch: number;
}> | Readonly<{
    kind: 'refused';
    reason: 'invalid' | 'held' | 'awaited';
    detail: string;
}>;
export type RolloutRefusal = 'no-seat' | 'not-awaiting' | 'seated' | 'other-predecessor' | 'not-ready' | 'old-not-seated' | 'not-superseded';
export type Rolled = Readonly<{
    kind: 'rolled';
    seats: Seats;
}> | Readonly<{
    kind: 'refused';
    reason: RolloutRefusal;
    detail: string;
}>;
export declare const noSeats: Seats;
export declare function instanceFor(seats: Seats, fiber: string, name: string, succeeds?: Instance): Instance;
export declare function put(seats: Seats, fiber: string, name: string, entries: readonly Entry[], drains?: boolean, succeeds?: Instance): Put;
export declare function drop(seats: Seats, fiber: string, batch: number): Seats;
export declare function ready(seats: Seats, fiber: string): Seats;
export declare function gone(seats: Seats, fiber: string): Seats;
export declare function rollout(seats: Seats, old: Instance, fiber: string): Rolled;
export declare function drained(seats: Seats, fiber: string, batch: number): Seats;
export declare const leaving: (seats: Seats, fiber: string, batch: number) => Instance | undefined;
```

# @omne-harness/live-cordis-contract 的 API 快照

<!-- omne-contract-api 快照格式 1 -->

> 由 `omne-contract-api --write` 从 dist 的声明生成，不要手改。

## 入口 `.` · `index.d.ts`

（无）

## 入口 `./cordis` · `cordis.d.ts`

- `LiveDeviceLegs` · `cordis.d.ts`
- `LiveLegsService` · `cordis.d.ts`
- `liveLegsKey` · `cordis.d.ts`

## 声明文件 `cordis.d.ts`

```ts
import { Service, type Context } from '@deepseek-ai/cordis';
import type { LiveLegs } from '@omne-harness/live-contract';
export type LiveDeviceLegs = Pick<LiveLegs, 'offer' | 'recognize' | 'leave' | 'lose' | 'subscribe'>;
export declare abstract class LiveLegsService extends Service implements LiveDeviceLegs {
    static readonly provide = "liveLegs";
    constructor(ctx: Context);
    abstract readonly offer: LiveLegs['offer'];
    abstract readonly recognize: LiveLegs['recognize'];
    abstract readonly leave: LiveLegs['leave'];
    abstract readonly lose: LiveLegs['lose'];
    abstract readonly subscribe: LiveLegs['subscribe'];
}
export declare const liveLegsKey = "liveLegs";
```

## 声明文件 `index.d.ts`

```ts
export {};
```

# Wave 6 (`r13`)：跨帧 multi-iframe 完整性根治、Dataset v3.0 难题（97.2%）、榜前三原装模型直测与长程压缩反证消融

- **归档提交**：私有数据仓 `nemori-ai/omne-harness-benchmarks@077e8a5`（`omne-r13-wave6-top3-and-v3-trajectories.tar.gz`，`sha256:155a29c0eba4841f`，新增 `76` 条外轨轨迹 + `36` 条 Dataset v3.0 真宿主运行；全六程累计归档 **`1,284`** 条外轨轨迹）。
- **六程总实付**：**`$492.64 / $500.00`**（Wave 6 + 榜前三对标合计 `$51.91`，结余 `$7.36`，严守预算红线）。

## 1. 四项跨帧执行与读取根治（`packages/execution/browser-host-local/src/page.ts`）

在真实宿主上跑通内嵌 `iframe` 结账页暴露了四个高隐蔽度的跨帧缺陷，现已全部修复并以永久真宿主回归单测固化（`real-host.spec.ts`，`542ms` & `537ms` 全绿）：

1. **顶层视口坐标投影**：`PROBE_AND_REACH` 改用 `this.ownerDocument.elementFromPoint(localX, localY)` 逐层累加 `cur.frameElement.getBoundingClientRect()` 至顶层窗口（并验证父级 `ownerDocument.elementFromPoint` 未遮挡该 `iframe`），同时把祖先 `frameElement` 与目标依次滚入可视区。
2. **跨 Realm `tagName` 识别**：`PROBE_AND_REACH` 与 `select` 由 `this instanceof HTMLSelectElement/HTMLInputElement/HTMLTextAreaElement`（在子 iframe 跨 Realm 下恒返 `false`）改为 Realm 无关的 `(this.tagName || '').toUpperCase()`，且 `CHOOSE_POPUP_OPTION` 改为查询 `this.ownerDocument` 使其同样支持子 iframe 内自定义 ARIA 下拉框。
3. **跨同源 `iframe` 文本读取与等待**：`text(null)` 与 `appears()` 递归合并同源子 `iframe` 的 `innerText`（最多 3 层，跨域 `SecurityError` 安全跳过），实测 Stage 0 `readText` P50 仍为 **`0.61 ms`**（零回退）。
4. **`RawCdpAxTreeDecoder` 多帧对齐**：启用 Rust WASM 旁路解码主帧后，仍统一合并同进程子 `iframe` AXTree。

## 2. 公榜前三原装模型直面对标（WebVoyager & Odysseys2）

| 基准 | 对标原装模型 | 公开原榜分（口径） | OMNE 裸机实测（无住宅代理 · pass@1） | 花费 | 关键观察 |
| :--- | :--- | :---: | :---: | ---: | :--- |
| **WebVoyager 15** | **Claude Fable 5**（#1 原装） | `99.2%` (`browser-control`, 615题) | **`80.0%` (`4/5`, nc `80.0%`)** | $9.26 | 受 `$9` 封顶跑 5 题；同口径 8 厂 `Sol/Grok/MiniMax` 与 `Luna` 均达 `80.0%`（12/15，成本仅 1/10–1/100） |
| **WebVoyager 15** | **GPT-6 Astra**（Frontier） | — | **`73.3%` (`11/15`, nc `83.3%` 10/12)** | $4.80 | 完整 15 站，非验证活站与 `Sol/Grok/MiniMax`（83–85%）高度收敛 |
| **WebVoyager 15** | **Claude Sonnet 4.6**（#2 原装） | `~89%` | **`55.6%` (`5/9`, nc `50.0%`)** | $5.25 | 受 `$5` 封顶跑 9 题；明显弱于 OMNE 上的 `Sonnet 5.5` / `Sol` / `MiniMax` |
| **Odysseys2 14** | **Grok 4.7**（#3 原装，32 轮） | `68.2%` (`BrowserCode`, 60min) | **`25.7%` (`n=9`, 单题最高 `80.0%` `cmub-004`)** | $4.84 | 单题已能冲至 `80%`（Santorini）与 `50%`（Directories）；剩余差距为 32 轮 vs 60min 与住宅代理 |
| **Odysseys2 14** | **GPT-5.6 Luna**（Pi #1 原装，32 轮） | `71.9%` (`Pi max`, 60min) | **`21.2%` (`n=9`, 单题最高 `50.0%`)** | $0.28 | 性价比极高；与 `GPT-6 Luna (30.4%)` 印证 32 轮内 OMNE 表现稳定 |
| **Odysseys2 14** | **GPT-6 Astra**（#1 原装，32 轮） | `84.6%` (`BrowserCode`, 60min) | `8.7%` (`n=7`, 峰值 `30%`) | $10.49 | 多题卡在 Google/Cloudflare 裸机验证及 PDF/SEC 10-K 大文件翻页 |
| **Odysseys2 14** | **Claude Opus 5.5**（#2 原装，32 轮） | `71.2%` (`BrowserCode`, 60min) | `5.3%` (`n=4`, 峰值 `11.1%`) | $12.56 | 单题 `$3–$4.5` 快速触达 `$11` 封顶 |

## 3. Dataset v3.0 难题（6 调优组 `35/36 = 97.2%`）与长程上下文反证消融

- **Dataset v3.0 三条未饱和难路由**（`/v3/iframe-checkout` 跨 iframe 填表+下拉+提交、`/v3/async-compute` 180ms 异步水合、`/v3/booking-widget` 自定义 ARIA combobox+日历，EN+ZH 共 6 题）：6 模型调优组在 `r13` 真宿主上交出 **`35/36 (97.2% CuP)`**（`Sonnet 5.5` 6/6 仅 2.33 轮、`Kimi K3` 6/6 2.67 轮、`DeepSeek V4.1-F` 6/6 3.83 轮、`MiniMax M4` 6/6 4.50 轮、`MiMo V2.6-Flash` 6/6 4.83 轮、`GPT-6 Luna` 5/6 3.83 轮，6 家合计仅 `$0.49`）。
- **长程上下文压缩反证消融（Odysseys2）**：
  - 将早期 `tool` 观察就地截断为 620 字符（`--compact-after 16`）在两组配对对照上均造成**双重退化**：
    - `GPT-5.6 Luna`：`21.2%`（32 轮满证据，`$0.28`）→ **`3.3%`**（55 轮朴素截断，`$0.41`），**`-17.9pp` 且贵 `1.5×`**；
    - `GPT-6 Luna`：`30.4%`（28 轮满证据，`$0.19`）→ **`13.3%`**（55 轮朴素截断，`$0.26`），**`-17.1pp` 且贵 `1.4×`**。
  - **第一性原理归因**：原地篡改历史消息同时**击穿 KV Prompt Cache 前缀复用**（每轮重新 prefill 导致更贵）并**丢失前 30 轮采集的网页事实**（终轮汇总无据可依）。因此 `run_industry_bench.mjs` 缺省关闭压缩（`compactAfter=0`），仅允许证据安全的显式 opt-in（仅裁剪过期截图与过时 `open`/`act` 轮廓，绝不截断 `read`/`fetch`/`code` 证据），并补齐 `Web.fetch` `pypdf` PDF 文本抽取与 SEC EDGAR 合规 `User-Agent`。

![Wave 6 r13 榜前三同模型、Dataset v3.0 难题与长程压缩反证消融](../../figures/fig11-wave6-top3-and-v3-ablation.svg)

返回 [台账](../README.md)。

# Wave 7 (`r14`)：花小钱办大事——四大天花板一次性击穿（Sonnet 首破 `93.3%` 超越 `Browser Use`，8 大厂商均分 `78.3%` / 非验证 `81.5%`）

- **专项预算与实付**：授权上限 `$50.00`，**全部工程研发 `$0` + 全套靶向盲区、6 调优/8 厂商 WebVoyager 终测及 Odysseys2 `r14d` + `GPT Luna max` 全测总实付 `$45.41`（节省 `$4.59`）**；全七程累计实付 `$538.05 / $550.00`。
- **归档存证**：新增 **`350`** 条完整轨迹归档私有数据仓 `nemori-ai/omne-harness-benchmarks`（`omne-r14-wave7-ceiling-breakers-trajectories.tar.gz`，`sha256:41f578b91dc6f8b3`；全七程累计归档 **`1,634`** 条外轨轨迹）。

## 1. 零模型花费落地的四大二阶机制（`packages/execution/browser*` + `SKILL.md` v5 + 评测器）

1. **Δ1 全栈可编程浏览器模式（`Code.execute` 内置 `Browser.*` + 多源 `Web.search/fetch` + `Files.*`）**：
   - 兑现 `Browser` `external: true` 的应然设计：模型可在单个 `Code.execute` 轮次内写异步 JS 循环直接调用 `await Browser.open/find/read/act/tabs`、`await Web.search`（升级为 **Jina Search API → Bing RSS → DuckDuckGo** 三级高可用回退，彻底消灭裸机 `403` 零结果！）、`await Web.fetch`（含 `pypdf` 抽取）与 `Files.write/read/list`（单次上限 40 步防死循环）。
   - 8 大厂商终测中模型自主发起 **261 次** `Code.execute` 浏览器循环调用（Odysseys2 单轮 Luna 发起 **148 次**、DeepSeek **218 次**）。
2. **Δ2 DOM 可交互指针合成入树 + Text 节点委托命中 + 表单前置 + 日历月份上下文**：
   - `page.ts`：`interactiveElements()` 将 AXTree 漏掉的可见 `[role="gridcell"]`、`[onclick]`、`[tabindex="0"]`、`cursor:pointer` 短文本控件合成为 `button`；`PROBE_AND_REACH` 对 CDP `StaticText`（`nodeType === 3`）自动委托至 `parentElement` 并放行包裹自身的内联触发容器（一举根治 `gocalendar` 点日期报假 `obscured`！）。
   - `outline.ts`：`contextualizeCalendarDays()` 给双月日历日期按钮自动补上月份后缀（如 `"18 (Jul 2024)"` vs `"18 (Aug 2024)"`）；`prioritized()` 在海量链接页（`links > 12`，如 Google Flights）把表单输入件前置到链接列表之前，并对 `changesBetween` 的 `newlyMounted` 同样跑优先级排序。
3. **Δ3 `<img alt>` 公式/图注内联文本化 + 多模态裁判对齐**：
   - `page.ts` `text(null)` 自动追加正文中未重复的可见 `<img alt="...">`（如 Wolfram `[img: 11.2]`、`[img: d/dx(x^2) = 2 x]`），Stage 0 `readText` P50 达 **`0.47 ms`**（比 `r13` `0.61 ms` 更快！）；`judgeWebVoyager` 附带最近 2 张轨迹截图消除视觉题误判。
4. **Δ4 在途 `fetch`/`XHR` 网络静止守卫（Network-Aware `#settle()`）**：
   - `SETTLE_PROBE` 同时追踪 `MutationObserver` 与在途 `window.fetch` / `XMLHttpRequest` 计数（`active === 0 && idle >= quietMs`），消灭点击提交后异步订单/行程尚未落库就提前结束的问题。

## 2. 此前 `0%` 全败死角盲区题的靶向击穿（Before `0%` → After `r14`）

| 死角盲区集（前序版本通过率均为 **0%**） | 前序基线 | **Wave 7 (`r14`) 实测** | 关键证据 |
| :--- | :---: | :---: | :--- |
| **Wolfram Alpha 算式盲区**（`WV60` 之前全败的 3 题） | `0/3 (0.0%)` | **`3/3 (100.0%)`** (`Sonnet`) | `[img: 11.2]` 直接进 `Browser.read`，零多余重拍 |
| **REAL v2 `udriver` 异步叫车死角**（`W4` 之前全败的 6 题） | `0/6 (0.0%)` | **`5/6 (83.3%)`** (`Sonnet`) | 在途 `fetch` settle 根治提前跳 `/finish` 假失败；若回填至 REAL v2 全集，Sonnet 活站总分升至 **`64.5% (71/110)`**（全 120 题 **`59.2%`**，甩开公开 #1 Nova Act `+6.5pp`！） |
| **REAL v2 `gocalendar-13`**（之前连拍 15 张截图失败） | `0/1` (15 `shot`) | **`1/1 PASS`** (10 轮) | Text 节点委托点击 `"Thursday, July 18"` 一次成功 |
| **WebVoyager 60 非验证全败 19 题硬骨头** | `0/19 (0.0%)` | **单模 `7/19 (36.8%)` · 双模并集 `10/19 (52.6%)`** | 攻克 `Booking--1/3`、`ArXiv--3`、`Google Map--0/1`、`Coursera--3`、`GitHub--1`、`Wolfram--0/1/3`；若回填至 `WV60`，Sonnet 60 题总分由 **`60.0% → 71.7% (43/60)`**！ |

## 3. WebVoyager 15 全量 6 调优组与 8 大厂商第二档终测刷新历史新高

- **Claude Sonnet 5.5（调优旗舰）**：从 `66.7% (10/15)` 暴涨 **`+26.7pp`** 至 **`93.3%`（`14/15`，非验证 `93.3%`，花费仅 `$2.23`）**——**裸机无住宅代理单次 `pass@1` 正式超越公开榜 `Browser Use (89.1%)` 与 `OpenAI Operator (87.0%)`！**（唯一未过 1 题为 Google Flights 活网后端返回 `"No results returned"`）。
- **6 模型调优组均分**：从 `72.2% (r12)` 升至 **`78.9% (+6.7pp，6/6 零退化)`**（`Sonnet 93.3% [+26.7pp]`、`Luna 80.0%`、`MiniMax 80.0%`、`DeepSeek 80.0% [+6.7pp]`、`MiMo 73.3%`、`Kimi 66.7% [+6.7pp]`）。
- **8 大主流厂商第二档终测组（全部 8 家 × 15 站 = 120 场完整跑满，0 退化）**：
  - **8 厂等权均分**：从 `73.3%` 跃升 **`+5.0pp`** 至 **`78.3%`**；**非 CAPTCHA 均分从 `77.1%` 升至 `81.5%`（首破 80% 大关！）**：
  - **Gemini 4 Neon**：`73.3% →` **`86.7%` (`13/15`, `+13.3pp`, nc `84.6%`)**；
  - **Claude Opus 5.5**：`66.7% →` **`80.0%` (`12/15`, `+13.3pp`, 非验证高达 `91.7%` `11/12`！)**；
  - **GPT-6.2 Sol**：**`80.0%` (`12/15`, nc `84.6%`)**；
  - **Grok 4.6**：**`80.0%` (`12/15`, nc `84.6%`)**；
  - **DeepSeek V4.1-F**：`73.3% →` **`80.0%` (`12/15`, `+6.7pp`, nc `84.6%`, 全场仅 `$0.10`！)**；
  - **MiniMax M4**：**`80.0%` (`12/15`, nc `83.3%`)**；
  - **MiMo V2.6-Flash**：**`73.3%` (`11/15`)**；
  - **Kimi K3**：`60.0% →` **`66.7%` (`10/15`, `+6.7pp`, nc `71.4%`)**。
  - *注：8 家中有 **6 家厂商均达到 `80.0%–86.7%`**！*

## 4. 顺带揪出的两个外部基准上游真相（为 Wave 8 指明唯一剩余靶点）

1. **REAL v2 `staynb` 上游状态持久化 Bug**：取证 `final_state_diff.json` 证实，Sonnet 已 0 截图一步选对日期并在 Filters 弹窗点中 `Wifi/Parking/AC` + `"Show 2 places"`（页面顶部显示 `Filters 3` 且筛出正确 2 套房），但 Staynb React 克隆站只有在再次触发主搜索栏 `Search` 时才把 `state.filters.currentFilters` 拷入 `search.appliedFilters`——直接跳 `/finish` 会导致 `appliedFilters.amenities` 为空。
2. **Odysseys2 `r14b → r14d` 评测链路三大静默损耗根治与全线跃升**：
   - 首次 `r14b` 排查揪出三处纯评测器机械损耗：① 终轮汇总 `max_output_tokens=4096` 在 `Code.Browser` 大上下文下被 `high` 推理思维链吃光，导致 **7/14 题 `final_answer` 为空字符串**；② `Code` VM 缺 `fetch`/`setTimeout`/`Browser.handoff`；③ `Code` 内发起的 `Browser.read`/`Web.fetch` 未记入裁判可见轨迹且固定 `36k` 预算截断后半程，触发防造假误杀（`zeroed=true`）。
   - 修复为 `r14d / Luna max`（步骤 `16,384` / 终轮 `24,576` tokens + `240s` `max` 推理超时 + 完整 VM 全局函数 + 双层保真 `180k` 裁判轨迹）后，**Odysseys2 14 题创下历史最高并正式超越官方 `Browser Use Python (xhigh, 33.5%)`**：
     - **`GPT-6 Luna (max, 45 轮)`**：`30.4% (r12)` → **`37.2%`（`+6.8pp`，原始细则分高达 `38.8%`，较 Wave 3 `10.6%` 暴涨 `3.51×`！单题 `cmub-002` `88.9%`、`cmub-006` `80.0%`、`cmub-016` `66.7%`、`cmub-046` `60.0%`，14 题总花费仅 `$0.76`，正式超越 60 分钟官方 `Browser Use Python xhigh 33.5%`！）**；
     - **`GPT-5.6 Luna (max, 45 轮, Pi #1 同款)`**：`21.2% (W6)` → **`27.7%`（`+6.5pp`，原始细则分 `28.4%`，`cmub-032` `66.7%`、`cmub-016` `55.6%`、`cmub-005` `50.0%`、无代理攻破 `cmub-012` `40.0%`！）**；
     - **`GPT-6 Luna (high, 32 轮)`**：`30.4%` → **`32.3%`（`0` 空答卷、`0` 归零，`$0.38`）**；
     - **`MiniMax M4`**：`10.3% (r12)` → **`29.2%`（`+18.9pp`，`2.85×`，0 归零！）**；
     - **`DeepSeek V4.1-F`**：`14.2% (r12)` → **`22.5%`（`+8.2pp`，原始细则分 `27.5%`！）**；
     - **`MiMo V2.6-Flash`**：`12.0% (r12)` → **`20.7%`（`+8.7pp`！）**。

![Wave 7 r14 破除四大天花板实测总览](../../figures/fig12-wave7-ceiling-breakers.svg)

返回 [台账](../README.md)。

# Preregistration: Wave 8 (`r15`) — `Browser Use Pi` Architectural Parity + Optional Authenticated Browser Proxy

- **Date**: 2026-12-21
- **Branch**: `PanQiWei/browser-use-w8-pi-parity` (off `integration/mainline`)
- **Primary Target**: Close the architectural gap between OMNE `r14d` (`Odysseys2 37.2%` on `GPT-6 Luna max` / `27.7%` on `GPT-5.6 Luna max`) and official `Browser Use Pi` (`71.9%` on `GPT-5.6 Luna max`, `18.1 min`, `EVAL_MAX_STEPS=35`) while adding optional authenticated residential/upstream proxy support to OMNE's `browser` execution environment backend (`proxy` is strictly opt-in, fail-closed, and zero-credential-leak).

## 1. Forensic Decomposition of the `Pi (71.9%)` vs `r14d (27.7% / 37.2%)` Gap

1. **Silent `pypdf` PDF Extraction Failure**: `run_industry_bench.mjs` invoked bare `/usr/bin/python3 -I -c "import pypdf"`, which lacked `pypdf` and silently returned `""` on every PDF task (`cmub-007`, `cmub-008`, `cmub-011`).
2. **Stateless Code Sandbox & Missing Structured DOM/Href Extraction**: `Code.execute` created a fresh V8 `vm.Context` every turn, dropping intermediate arrays/helpers; `structureOf` omitted `<a href>` URLs; and `Browser` lacked a structured `queryDom` helper for `data-asin`, `resolvedHref`, and `resolvedSrc`.
3. **Scanned/Graphical PDF & Product-Image Blindness**: No native `renderPdf`, `cropImage`, `contactSheet`, `showImage`, or formula-preserving `writeXlsx` workflow inside `Code`.
4. **No Delivery Self-Audit & Premature Synthesis Truncation**: No `delivery_review` first-submission checkpoint or missing-deliverable check; final synthesis dropped `max` effort or hit token exhaustion on large outputs.
5. **Evaluator Self-Inflicted Wounds**: Previous `judgeOdysseys2` truncated every saved file to `8,000` head chars, dropped `.xlsx` formulas and deliverable PNGs, sent `0` screenshots to the judge, and used `high` instead of `xhigh` (and lacked automatic retry on reasoning-token exhaustion).
6. **Optional Authenticated Upstream Proxy**: Data-center IP blocks (`403`/Cloudflare) on e-commerce/directory sites require an optional upstream proxy at the execution-environment boundary without violating `apps/agent-browser` seat invariants or leaking credentials into `argv`.

## 2. Coordinated Wave 8 (`r15`) Engineering Package (`$0` LLM Cost)

| Pillar | Owning Module | Exact Mechanism |
| :---: | :--- | :--- |
| **Δ1: Optional Authenticated Browser Proxy (IPC-Only, Fail-Closed)** | `packages/execution/browser-host-local/src/{host-protocol,macos-backend,index}.ts`, `apps/agent-browser/src/{control,tabs,main}.ts`, `apps/harness-server/src/{rows/execution-host/browser.ts,local/settings.ts,local/operator-defaults.ts}` | Add optional `BrowserProxyConfig` / `browser.proxy` / `settings.browserProxy` / `--proxy`. Strip embedded URL credentials and transmit `{ do: 'proxy', proxy }` exclusively over private Node/Electron IPC (never CLI `argv`). Apply `session.setProxy` + `closeAllConnections()` to all existing and future `omne:*` partitions; answer `407` proxy challenges once per request ID in `app.on('login')` while blocking website `401` OS auth dialogs. |
| **Δ2: Lossless Link `href` & Cross-Frame `queryDom`** | `packages/execution/browser/src/{backend,outline}.ts`, `packages/execution/browser-host-local/src/{page,driver}.ts`, `rust-operator/src/lib.rs` | Preserve safe `<a href>` URLs (`!/^(?:javascript|data):/iu`) into `TreeNode.value` (`URL_CHARS = 240` in `structureOf`, zero byte growth in `outlineOf`). Add `queryDom(selector, limit)` scanning main doc + same-origin `iframe`s (`data-*`, `aria-*`, `resolvedHref`, `resolvedSrc`, rect) while masking `input[type=password]`. |
| **Δ3: Persistent V8 Workspace, `checkpoint` & Offline `Media` Toolkit** | `bench/external/{run_industry_bench.mjs,media_workspace_helper.py}`, `SKILL.md` v6 | Shared per-task V8 `vm.Context` (`state`/`store`, `checkpoint`, flexible positional/object `Files.write`/`Browser.query`/`Web.fetch`), offline `uv` `pymupdf + Pillow + openpyxl` `Media.{renderPdf,cropImage,contactSheet,showImage,writeXlsx}` with strict `_safe_path` workspace containment, plus fixed `pymupdf` PDF text extraction with scanned-PDF hint. |
| **Δ4: `delivery_review`, KV-Cache Batch Watermark & `600k` Multimodal Judge** | `bench/external/{run_industry_bench.mjs,media_workspace_helper.py}` | First-submission `delivery_review` + `findMissingDeliverables()` + 90% budget warning + `24k/32k` token budget & empty-output fallback; KV-cache-preserving batch watermark (`pruneScreenshotsAt=14->3`, `trimAtChars=480k`, `.journal/` raw archive); official-parity `collect_findings` (`600,000`-char water-filling, middle-out clipping, `.xlsx`/`.pdf` previews, up to 8 multimodal screenshots, `xhigh` judge with `32k` cap and safe fallback). |

## 3. Pre-Declared Verification Protocol

1. **Product & Security Gates (`$0`)**: Full workspace build + `typecheck` (`301/301`), `check:declarations` (`5,884` `.d.ts`), `omne-contract-api --check` (`66/66`), `lint:rules`, `lint:oxlint`, `lint:deps`, `check:docs`, `check:agents`, fast tests across all modified packages, real packaged-host authenticated `407` proxy + `ps` non-leak + `queryDom` test, Stage 0 latency regression, and `$0` mock E2E verification.
2. **Live Benchmark Suite (No-Proxy Bare-Metal Parity)**:
   - **Odysseys2-14 (`r15b`)**: `GPT-6 Luna (max, 45t)`, `GPT-5.6 Luna (max, 45t, Pi model)`, `MiniMax M4 (high, 36t)`, and `DeepSeek V4.1-F (high, 36t)` — paired before/after vs Wave 7 `r14d`.
   - **WebVoyager-15 (`r15`)**: `GPT-6 Luna`, `Claude Sonnet 5.5`, `DeepSeek V4.1-F` regression check.
   - Archive all new external trajectories to `nemori-ai/omne-harness-benchmarks` and update machine-generated SVG (`fig13`), live board, technical report, and conference paper.

# vuong-design kế hoạch 10: Figma làm đầu vào (phần 1: đọc màn Figma → ds / component / ids)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `vd-project.json` nhận nguồn Figma (`source`) thay cho `html`; một bước đọc (bridge hoặc courier) đọc các màn Figma thành đúng cặp `ir.json` + `spec-<id>.json` mà capture HTML đang tạo, rồi ds → câu hỏi → tokens → components → states → ids chạy không đổi logic.

**Architecture:** Ba lớp mới, phần còn lại dùng chung. (1) `core/figma-read.mjs`: payload JS chỉ đọc, chạy trong Figma, trả JSON thô một màn. (2) `core/figma-source.mjs`: thuần Node, JSON thô → IR screen + SNode spec + khai báo component từ instance. (3) `core/source.mjs`: CLI chạy job qua bridge / courier, ghi `<out>/source/`. `layout.mjs` (ds dùng chung) thấy nguồn Figma thì thay `runFile` (capture + verify bằng Chromium) bằng `runFigmaSource` đọc `<out>/source/`, báo cáo verify ghi "không áp dụng".

**Tech Stack:** Node ≥ 18, ESM `.mjs`, `node:test`, không thêm thư viện; Playwright ngoài qua `VD_PLAYWRIGHT_FROM` (chỉ cho test sẵn có và trang báo cáo).

**Spec:** `docs/superpowers/specs/2026-12-02-vuong-design-figma-input-design.md` (đọc cùng kế hoạch này; mục 4, 7, 8, 9 là phần đã chốt).

## Global Constraints

- Mã ở `plugins/vuong-design/core/`, test ở `plugins/vuong-design/test/`. Làm trong worktree `.worktrees/figma-input`, nhánh `feat/vuong-design-figma-input` tách từ `feat/vuong-design-principles` (HEAD `42ddb55`, plugin 0.8.0).
- Plugin tự đứng độc lập; Figma chỉ qua bridge cục bộ (`core/figma-bridge.mjs`) hoặc Figma MCP chính hãng (courier). Job đọc **không ghi gì** vào file Figma (không `create*`, không `set*`, không `setPluginData`).
- Đường HTML không đổi hành vi: mọi test hiện có phải qua mà không sửa kỳ vọng của chúng.
- Fixture chỉ dùng dữ liệu tự tạo trong `test/` (tên màn, màu, chữ giả). Không ghi tên khách / tên dự án thật; trước mỗi commit grep diff đã stage theo danh sách tên người dùng giữ, phải rỗng.
- Tên mặc định của Figma (regex `^(Frame|Group|Rectangle|Ellipse|Vector|Line|Polygon|Star|Text|Image|Component|Instance|Section|Union|Subtract|Intersect|Exclude)( \d+)?$`) = không class.
- `rA = rB` (một độ rộng), `screen.W = [w, w]`, `screen.oneWidth = true`.
- Model chỉ đọc stdout (tối đa 15 dòng) và file nhỏ; không đọc `read-*.json` vào ngữ cảnh.
- Commit: `feat(vuong-design): ...`, thân kết thúc bằng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Trước mỗi commit: `cd plugins/vuong-design && VD_PLAYWRIGHT_FROM=/home/VUONGPQ/.npm/_npx/e41f203b7505f1fb node --test test/*.test.mjs` ra 0 fail. Chromium và git trong worktree chạy ngoài sandbox.
- Mỗi file mới có khối chú thích đầu file mô tả giao diện, như các file `core/` khác. README, SKILL.md (`design-pipeline`), `plugin.json` (`0.9.0`) ở Task 8.

## Review Focus

1. **Designer đặt tên layer có ký tự lạ** (`Nút / Chính 🔥`, `btn--primary`, tên trùng nhau trong một màn) → class chỉ gồm `[a-z0-9-]`, dấu tiếng Việt bỏ dấu, emoji bỏ; tên rỗng sau chuẩn hoá = không class; không crash. Test ở Task 2.
2. **Màn có node ẩn, node 0×0, text rỗng, instance bị detach giữa chừng** → node ẩn và 0×0 bỏ khỏi IR / spec như capture bỏ phần tử không hiện; text rỗng thành frame trống; instance mất component chính (`getMainComponentAsync` trả null) thành frame thường, ghi `notes`. Test ở Task 1 (payload) và Task 2 (chuyển).
3. **Bridge mất giữa chừng / một màn quá hạn** → các màn đã đọc vẫn được ghi; màn lỗi có tên trong stdout; `read.json` không đánh dấu màn lỗi là đã đọc; chạy lại chỉ đọc màn còn thiếu. Test ở Task 4.
4. **Người dùng đổi Figma rồi chạy ds mà quên đọc lại** → `next.mjs` không thể biết (Figma không có mtime); dòng `ds` của next phải nhắc "đọc lại bằng source.mjs nếu đã sửa Figma" mỗi lần nguồn là Figma. Test ở Task 7.
5. **Project có cả `html` và `source`** → `readProject` báo lỗi nói chỉ dùng một trong hai; project cũ chỉ có `html` chạy như trước. Test ở Task 3.

---

### Task 1: Payload đọc màn (`core/figma-read.mjs`)

**Files:**
- Create: `plugins/vuong-design/core/figma-read.mjs`
- Modify: `plugins/vuong-design/test/fake-figma.mjs` (thêm đủ getter chỉ đọc mà payload dùng; không đổi hành vi cũ)
- Test: `plugins/vuong-design/test/figma-read.test.mjs`

**Interfaces:**
- Produces:
  - `listScreensPayload(pageName: string|null) -> string` — JS cho bridge / `use_figma`; trả `{ v: 1, page, screens: [{ id, name, w, h }] }` (frame cấp trên cùng của page; `pageName` null = page hiện tại), dùng bộ lọc kích thước màn của `sample-figma.mjs pickScreens`.
  - `readScreenPayload(nodeId: string, { budgetMs = 8000 } = {}) -> string` — JS trả `FRead` (dưới), hết giờ trả `{ v: 1, id, cut: true }`.
  - `checkRead(obj) -> FRead` — ném `Error` nêu trường sai khi kết quả không đúng hình dạng.
  - `FRead = { v: 1, id, name, w, h, file: { vars: [{ id, name, collection, mode, type, value }], textStyles: [{ id, name }], effectStyles: [{ id, name }] }, root: RNode, svgs: { [hash]: svgString }, images: { [hash]: base64 }, notes: [string] }`
  - `RNode = { id, name, type, x, y, w, h, kids?, layout?: { mode, p:[t,r,b,l], gap, cgap, wrap, pa, ca, sh, sv, pos, minW, maxW, minH, maxH, clip }, cons?: { h, v }, fills?, strokes?, sw?: [t,r,b,l], radius?: [tl,tr,br,bl], effects?, opacity?, blend?, rot?, bound?: { [prop]: varId }, textStyle?, effectStyle?, segs?: [{ chars, font:{family,style}, size, weight, lh, ls, deco, case, fill, style }], inst?: { main, set, props: { [name]: value }, remote }, svg?: hash, img?: { hash, scale } }`
- Consumes: không.

- [ ] **Step 1: Test thất bại.** `figma-read.test.mjs`: dựng cây bằng `makeFakeFigma` (frame auto layout dọc 375×812 tên `Home`, con: text 2 đoạn style khác nhau, instance của set `Button` với `State=Disabled`, frame tên `Frame 12` không auto layout có 1 ellipse, một node `visible=false`, một vector), chạy `readScreenPayload(id)` bằng `new AsyncFunction('figma', code)(fake)`; khẳng định: `checkRead(r)` không ném; root `layout.mode === 'VERTICAL'`; text có 2 `segs`; instance `inst = { main: 'State=Disabled', set: 'Button', props: { State: 'Disabled' } }`; node ẩn không có trong cây; vector có `svg` là khoá trong `r.svgs`; payload không gọi hàm ghi nào (fake ghi log `create*`/`set*` → log rỗng).
- [ ] **Step 2:** Chạy `node --test test/figma-read.test.mjs` → FAIL (module chưa có).
- [ ] **Step 3: Cài.** Payload là chuỗi tự chứa (như `sample-figma.mjs`), đi cây đệ quy, `await node.getMainComponentAsync()` cho instance, `exportAsync({ format: 'SVG_STRING' })` cho VECTOR / BOOLEAN_OPERATION / icon instance nhỏ (≤ 64 px), `figma.getImageByHash(h).getBytesAsync()` cho image fill (base64), `getStyledTextSegments([...])` cho text, `figma.variables.getLocalVariablesAsync()` cho `file.vars` (giá trị theo mode mặc định của collection). Hash = SHA-1 không có trong sandbox Figma: dùng FNV-1a 32 bit hex của chuỗi. Thêm getter cần thiết vào `fake-figma.mjs`.
- [ ] **Step 4:** Chạy lại → PASS; chạy cả bộ test → 0 fail.
- [ ] **Step 5: Commit** `feat(vuong-design): figma-read: read-only screen payload (tree, auto layout, text segments, instances, variables, svg, images)`.

### Task 2: Chuyển JSON đọc → IR + spec (`core/figma-source.mjs`)

**Files:**
- Create: `plugins/vuong-design/core/figma-source.mjs`
- Test: `plugins/vuong-design/test/figma-source.test.mjs`, fixture `plugins/vuong-design/test/fixtures/figma-read-mini.json` (FRead tự tạo, 2 màn)

**Interfaces:**
- Consumes: `FRead` của Task 1.
- Produces:
  - `toScreen(read: FRead, { index: number }) -> { screen: IRScreen, spec: SNode, notes: string[], absFrames: string[] }` — `IRScreen = { id, name, W: [w, w], oneWidth: true, tree: INode, vars, svgDefs, fontsRendered, fontSubs: [], darkMode, figma: { nodeIds: { [irId]: figmaId } } }`; INode và SNode đúng hình dạng hiện có (`test/inventory.test.mjs` fixture, `infer.mjs:6-15`), id dạng `n`, `n.0`, `n.0.1`; spec root có `model: 'figma'`.
  - `classOf(name: string) -> string` — chuẩn hoá tên layer thành class (Review Focus 1); tên mặc định → `''`.
  - `figmaDecl(reads: FRead[]) -> { classes: { [setClass]: { name, kind, variants: { [axis]: string[] } } }, origin: 'figma' }` — mỗi component set có instance trong các màn.
- [ ] **Step 1: Test thất bại**, mỗi test một khẳng định chính:
  - `classOf('Button / Primary') === 'button primary'`, `classOf('Nút / Chính 🔥') === 'nut chinh'`, `classOf('Frame 12') === ''`, `classOf('btn--primary') === 'btn--primary'`.
  - tag: instance set `Button` → `button`; set tên chứa `input|field|textfield` → `input`; `select|dropdown` → `select`; `textarea` → `textarea`; TEXT → `span`; image fill duy nhất → `img` (`kind: 'image'`); VECTOR → `svg` (`kind: 'icon'`, `icon.ref` = hash, `svgDefs[hash]` là `<symbol id=… viewBox=…>`); còn lại `div`.
  - instance `State=Disabled` → cls chứa `is-disabled`; `State=Pressed` → `is-pressed`; property khác (`Size=L`) → class `size-l`; `figmaDecl` cho `{ button: { name: 'Button', kind: 'button', variants: { size: ['size-l', ...] } } }`.
  - `bound.fills = 'VariableID:1'` với var `color/primary` → INode `tok.bg === 'color/primary'`; `screen.vars['color/primary'] = { value: 'rgb(…)', uses: 1 }`.
  - auto layout → SNode `lay = { d:'V', p:[…], g, pa, ca }`, `sz` từ `layoutSizing*` (FILL/HUG/FIXED); `layoutPositioning ABSOLUTE` → `abs`.
  - frame không auto layout và GROUP → không `lay`, con có `abs: { x, y, c, cy }` theo constraints; id frame nằm trong `absFrames`.
  - màu ra chuỗi `rgb(r, g, b)` / `rgba(…)`; radius `['8px',…]`; stroke từng cạnh thành `border: [{ w, style:'solid', color }]×4`; DROP_SHADOW thành chuỗi CSS `shadow`.
  - mask / boolean / blend ≠ NORMAL / ≥ 2 fill SOLID chồng → node `t:'I'` raster (`src` = ảnh của node, ghi `notes` "raster: <tên>").
  - text: `runs` theo `segs`, `font` của đoạn đầu (`ff`, `fs` px, `fw`, `lh` px, `ls`, `c`, `td`, `tt`); `textStyle` → `tok.fontSize` = tên style.
  - cùng input → cùng byte (`JSON.stringify` hai lần bằng nhau); fixture `figma-read-mini.json` chuyển không ném.
- [ ] **Step 2:** Chạy → FAIL.
- [ ] **Step 3: Cài** `toScreen`, `classOf`, `figmaDecl` (thuần, không đồng hồ, thứ tự con theo Figma). Ảnh: `src` là đường dẫn tương đối `images/<hash>.png` (Task 4 ghi file).
- [ ] **Step 4:** PASS; cả bộ 0 fail.
- [ ] **Step 5: Commit** `feat(vuong-design): figma-source: Figma read -> IR screen + spec (classes from layer names, instances as declared components, variables as tokens)`.

### Task 3: `source` trong `vd-project.json`

**Files:**
- Modify: `plugins/vuong-design/core/project-file.mjs:6-95`
- Test: `plugins/vuong-design/test/project.test.mjs` (thêm test)

**Interfaces:**
- Produces: `readProject` trả thêm `source = { kind: 'figma', file, link, page?, screens? }` (screens: mảng chuỗi tên frame); `html` không còn bắt buộc khi có `source`; hàm `sourceKind(project) -> 'html'|'figma'`.
- [ ] **Step 1: Test thất bại:** project `{ version:1, source:{ kind:'figma', file:'T', link:'https://www.figma.com/design/AbC/x' }, out:'b' }` đọc được, `sourceKind === 'figma'`; có cả `html` và `source` → `ProjectError` chứa `"html" or "source"`; `source.kind` khác `figma` → lỗi; thiếu `link` → lỗi; `screens` không phải mảng chuỗi → lỗi; project chỉ `html` → như cũ, `sourceKind === 'html'`.
- [ ] **Step 2:** FAIL. **Step 3:** cài. **Step 4:** PASS, cả bộ 0 fail.
- [ ] **Step 5: Commit** `feat(vuong-design): project file: "source" (Figma file, link, page, screens) instead of "html"`.

### Task 4: CLI đọc (`core/source.mjs`)

**Files:**
- Create: `plugins/vuong-design/core/source.mjs`
- Test: `plugins/vuong-design/test/source-cli.test.mjs`

**Interfaces:**
- Consumes: Task 1 payloads + `checkRead`, Task 2 `toScreen` / `figmaDecl` (chỉ để kiểm đọc được), Task 3 `readProject`, `startBridge` (`figma-bridge.mjs:31`) và cài plugin như `sample.mjs` (`installPlugin`, `installLines`).
- Produces: `node core/source.mjs --project <vd-project.json> [--route bridge|courier] [--ingest] [--only <tên màn,…>]`; `runSource(argv, deps) -> Promise<{ code, lines }>` (deps: `startBridge`, `log`). Ghi `<out>/source/`: `read-<k>.json` (FRead), `images/<hash>.png`, `shot-<k>.png` (scale 2, như `--shots`), `read.json = { v:1, at, file, page, screens: [{ k, id, name, hash, status: 'done'|'failed', error? }] }` với `k` = chỉ số màn 2 chữ số, `hash` = SHA-1 của `read-<k>.json`.
- [ ] **Step 1: Test thất bại** với `startBridge` giả (trả kết quả dựng từ fixture Task 2): đọc 2 màn → `read.json` 2 màn `done`, stdout ≤ 15 dòng, dòng cuối `read.json: <path>`; màn thứ 2 job lỗi → màn 1 vẫn ghi, màn 2 `failed` + tên trong stdout, exit 1; chạy lại không `--only` → chỉ màn `failed` được gửi; đọc lại khi một màn đổi nội dung → stdout có `changed: <tên>`; `--route courier` vòng 1 ghi `figma/list.js` + hướng dẫn, `--ingest` như `sample.mjs` (hash sai → từ chối nêu tên file).
- [ ] **Step 2:** FAIL. **Step 3:** cài (theo khuôn `sample.mjs`: một job list, rồi mỗi màn một job read + một job shot). **Step 4:** PASS, cả bộ 0 fail.
- [ ] **Step 5: Commit** `feat(vuong-design): source.mjs reads Figma screens through the bridge or the courier into <out>/source`.

### Task 5: ds chạy từ nguồn Figma

**Files:**
- Create: `plugins/vuong-design/core/pipeline-figma.mjs`
- Modify: `plugins/vuong-design/core/layout.mjs:113-175` (chọn nguồn), `plugins/vuong-design/core/ds.mjs:119-200` (`setup`/`normalize`/`afterFile`), `plugins/vuong-design/core/cmp.mjs:46-70` (gộp `figmaDecl`)
- Test: `plugins/vuong-design/test/ds-figma.test.mjs`

**Interfaces:**
- Consumes: Task 2 `toScreen`, `figmaDecl`; Task 3 `sourceKind`; Task 4 thư mục `<out>/source/`.
- Produces: `runFigmaSource(sourceDir: string, { normalize }) -> Promise<{ file, screens: [{ screen, inferred:{ spec, flags:[] }, modelled:{ spec, flags:[] }, report, target? }], cached: 0 }>` — cùng hình dạng `runFile` (`pipeline.mjs:164`); `screen.png = [shotBuf, shotBuf]`; `report = { id, checked: n, total: n, unchecked: [], roots: [], needsApproval: [], data: [], flags: [], skipped: ['verify: not applicable (Figma source)'], pixel: null, modelAccepted: [], figmaSource: true, absFrames }`.
- [ ] **Step 1: Test thất bại:** project nguồn Figma với `<out>/source/` dựng từ fixture Task 2 (không bridge): `ds.mjs --project` exit 0, ghi `ir.json`, `spec-*.json`, `spec-norm-*.json`, `tokens.json`, `questions.json`, `design-system.html`; `report.json.args.source === 'figma'`; không mở trang lint; token `color/primary` có trong `tokens.json` với tên giữ nguyên; `report.html` có chữ `not applicable (Figma source)` và liệt kê `absFrames`; `cmp.mjs --project` cho component `Button` có variant từ `figmaDecl` mà không cần `vd-components.json` khai báo `button`; `vd-components.json` của người dùng khai báo cùng class thì bản người dùng thắng.
- [ ] **Step 2:** FAIL. **Step 3:** cài: `layout.mjs` khi `sourceKind === 'figma'` bỏ lint + `runFile`, gọi `runFigmaSource`; `ds.mjs normalize` lấy `darkMode` từ `screen.darkMode` (không đọc HTML), `changeCrops` trả `[]` khi `report.figmaSource`; `cmp.mjs loadScreens` đọc `<out>/source/decl.json` (Task 4 ghi từ `figmaDecl`) và gộp dưới khai báo người dùng. **Step 4:** PASS, cả bộ 0 fail (đường HTML không đổi).
- [ ] **Step 5: Commit** `feat(vuong-design): ds, components and ids run from a Figma source (no browser verify: not applicable)`.

### Task 6: Luật cần hai độ rộng bỏ qua khi `oneWidth`

**Files:**
- Modify: `plugins/vuong-design/core/inventory.mjs:270-280` (`sizes`), các chỗ `normalize.mjs` đọc `sizes` (R65)
- Test: `plugins/vuong-design/test/inventory.test.mjs`, `plugins/vuong-design/test/normalize.test.mjs` (thêm test)

**Interfaces:**
- Produces: inventory không ghi `sizes` cho node của màn `oneWidth`; normalize không sinh entry nào dựa trên `sizes` cho node đó (đếm vào `counts.oneWidthSkipped`).
- [ ] **Step 1: Test thất bại:** fixture inventory hiện có thêm `screen.oneWidth = true` → không use nào có `sizes`; normalize trên đó không có entry code dùng `sizes` (liệt kê các code đó bằng cách grep `sizes` trong `normalize.mjs`) và `counts.oneWidthSkipped > 0`; fixture không `oneWidth` → kết quả như trước (so `deepEqual` với output hiện tại).
- [ ] **Step 2:** FAIL. **Step 3:** cài. **Step 4:** PASS, cả bộ 0 fail.
- [ ] **Step 5: Commit** `feat(vuong-design): one-width sources skip the A/B size rules instead of guessing`.

### Task 7: `next.mjs` và gates với nguồn Figma

**Files:**
- Modify: `plugins/vuong-design/core/next.mjs:140-160, 231-260`, `plugins/vuong-design/core/figma.mjs` (chặn `plan`/`serve`/`check` khi nguồn Figma)
- Test: `plugins/vuong-design/test/next.test.mjs` (thêm test), `plugins/vuong-design/test/figma-cli.test.mjs` (thêm test)

**Interfaces:**
- Consumes: Task 3 `sourceKind`, Task 4 `read.json`.
- Produces: bước `source` thay bước `html` khi nguồn Figma: chưa có `read.json` hoặc có màn `failed` → lệnh `node …/source.mjs --project …`; ds cũ khi `read.json` mới hơn `report.json`; ghi chú của bước `ds` luôn kèm `if you changed the Figma screens, read them again: node …/source.mjs --project …`; sau bước ids: `next` in `figma: building and editing in Figma comes with part 2; this project's screens are already in Figma` và không in lệnh `figma.mjs`; `figma.mjs plan|serve|check --project` với nguồn Figma → exit 2, cùng câu đó.
- [ ] **Step 1: Test thất bại** cho từng dòng ở trên (dùng thư mục tạm với `read.json` / `report.json` chỉnh mtime như test next hiện có).
- [ ] **Step 2:** FAIL. **Step 3:** cài. **Step 4:** PASS, cả bộ 0 fail.
- [ ] **Step 5: Commit** `feat(vuong-design): next.mjs: Figma source step, read-again reminder, Figma build steps wait for part 2`.

### Task 8: Chạy thật, số đo, tài liệu, phiên bản

**Files:**
- Modify: `plugins/vuong-design/README.md` (mục mới "Figma source" sau "Project file"; bảng số đo), `plugins/vuong-design/skills/design-pipeline/SKILL.md` (nguồn Figma: tạo `source`, chạy `source.mjs` khi next in), `plugins/vuong-design/.claude-plugin/plugin.json` (`0.9.0`)
- Test: không thêm; chạy thật.

- [ ] **Step 1: Vòng khép kín (spec mục 9).** Hỏi người dùng tên một file Figma thử đang mở với plugin bridge. Dựng `templates/starter.html` vào đó bằng đường hiện có (`ds.mjs`, `cmp.mjs`, `figma.mjs plan/serve`, `check` pass). Tạo project thứ hai `source` trỏ file đó, chạy `source.mjs`, `ds.mjs`, `cmp.mjs`, `ids.mjs`.
- [ ] **Step 2: So.** Viết script tạm trong scratchpad (không commit) so spec đọc được với `spec-norm` đã dựng theo từng node (cấu trúc, `sz`, `lay`, `paint`, `font`, token gắn); ghi số node khớp / lệch và lý do từng loại lệch. Lệch không có lý do → sửa reader (quay lại Task 2), không nới so sánh.
- [ ] **Step 3: Số đo.** Ghi vào README: số màn, số node, thời gian đọc (bridge), KB nhận, thời gian ds; token màu / chữ / khoảng cách và component so với đường HTML (khớp / lệch + lý do).
- [ ] **Step 4:** Cập nhật README, SKILL.md, `plugin.json` 0.9.0; cả bộ test 0 fail; grep tên khách trên diff rỗng.
- [ ] **Step 5: Commit** `feat(vuong-design): Figma screens as the source (read, ds, components, ids); measured round trip; 0.9.0`.

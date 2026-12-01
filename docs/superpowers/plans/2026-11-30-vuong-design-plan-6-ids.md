# vuong-design kế hoạch 6: hệ ID, sổ ID và `design-data.json`

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mọi node của mọi màn có một ID ổn định (`<màn>-<phần>-<số>`), lưu trong sổ ID của dự án, ghi lên Figma, phát hiện node sửa tay, và xuất `design-data.json` cùng hình màn đánh số.

**Architecture:** Bước mới `ids.mjs` đọc `ir.json` + `components.json` của `ds`/`cmp`, đề xuất phần, vòng lặp và ID, khớp với sổ cũ (`ids/<màn>.json`). Trang `answer.mjs --ids` duyệt. `figma.mjs` có thêm lô `ids` (ghi `vid`/`vi`/tên layer theo mã node Figma) và lô `scan` (tìm node không có `vid`, bị copy, xoá, di chuyển). `export.mjs` ghi `design-data.json` (kiểm theo `schemas/`) và hình đánh số từ `shot-<màn>.png`.

**Tech Stack:** Node ≥ 18, ESM `.mjs`, `node:test`, Playwright bên ngoài qua `VD_PLAYWRIGHT_FROM` (chỉ cho hình đánh số), không thêm thư viện.

**Spec:** `docs/superpowers/specs/2026-11-30-vuong-design-ids-design.md` (đọc cùng kế hoạch này). Spec gốc: `docs/superpowers/specs/2026-11-21-vuong-design-plugin-design.md` §11, §12.

## Global Constraints

- Mã ở `plugins/vuong-design/core/`, test ở `plugins/vuong-design/test/`, schema ở `schemas/` (gốc repo). Nhánh `feat/vuong-design-ids`. Không có phụ thuộc npm.
- ID: `^[A-Za-z][A-Za-z0-9-]*$`. Dạng `<màn>-<phần>-<số>`; node bố cục `<màn>-<phần>-L<số>`; gốc màn = `<màn>`; gốc phần = `<màn>-<phần>`; component `C-<tên>`, con `C-<tên>-<số>`. Số 2 chữ số, 3 khi > 99. Mã phần 2 chữ in hoa, duy nhất trong màn. Mã màn bắt đầu bằng số → thêm `S`.
- Số tiếp theo của mỗi dãy chỉ tăng. ID đã xoá không bao giờ cấp lại. ID `official` không bao giờ đổi.
- Chỉ ID `official` lên Figma. `figma plan` không chờ duyệt ID.
- Lô dựng màn, mã băm và runtime (`figma-runtime*.js`) **không đổi**. Test cũ về byte của lô và `RUNTIME_VERSION` giữ nguyên.
- Chữ ký `sig` của runtime chỉ đọc plugin data `id`, không đọc tên layer hay `vid` (đã đọc `figma-runtime.js:129-140`). Lô `ids` không ghi `id`, nên không đổi `sig` của màn nào. Test khẳng định điều này.
- Lô `ids` và `scan`: mỗi lần gọi ≤ 50 000 byte cả mã lẫn kết quả ước tính; vượt thì chia.
- Trang duyệt chỉ qua server 127.0.0.1, mở dạng file thì khoá nút (`page-lock.mjs`).
- stdout của mỗi lệnh ≤ 15 dòng; bản đầy đủ ở file JSON.
- Ví dụ, fixture, test dùng mã giả (`ABC1002`, `XYZ01`), không tên khách hay dự án thật. Grep trước mỗi commit.
- Mỗi lệnh mới ghi thời gian vào `runs.jsonl` qua `timed()` của `runs.mjs`.

## Review Focus

1. **HTML sửa rồi chạy `ids` lại**: một node chèn giữa, một node đổi chữ, một class đổi tên → mọi ID khác giữ nguyên; node mơ hồ vào danh sách hỏi, không tự cấp ID mới. Test ở Task 3.
2. **Copy trong Figma** (hai node cùng `vid`/`vi`): đúng một bản được giữ (bản có mã Figma khớp sổ), bản kia thành node thêm tay. Test ở Task 7.
3. **Màn có 1 dòng lặp hoặc 0 dòng** (danh sách rỗng trong mockup): không đoán thành vòng lặp; người dùng đánh dấu được trên trang. Test ở Task 2 và Task 5.
4. **Chạy `ids` hai lần liền không đổi gì** → sổ giống từng byte, không tạo lô `ids` mới. Test ở Task 3 và Task 6.
5. **Mã màn không hợp lệ hoặc trùng sau khi làm sạch** (`01`, `a b`, hai màn cùng ra `S01`): báo lỗi rõ, không ghi sổ. Test ở Task 1.

---

## Cấu trúc file

| File | Trách nhiệm |
|---|---|
| `core/ids-format.mjs` (mới) | Định dạng và kiểm ID, mã màn, mã phần, ID component |
| `core/ids-infer.mjs` (mới) | Từ cây `ir.json` của một màn + `components.json`: phần, loại node, nhóm lặp lồng, dấu vân tay |
| `core/ids-ledger.mjs` (mới) | Đọc/ghi sổ (mỗi màn một file), cấp ID, khớp lại, duyệt |
| `core/ids.mjs` (mới) | Lệnh `ids`: chạy đề xuất + khớp, ghi sổ và `ids-report.json` |
| `core/ids-page.mjs` (mới) | HTML trang duyệt |
| `core/answer.mjs` (sửa) | `--ids`: phục vụ trang, `POST /ids/check`, `POST /ids/save` |
| `core/figma-ids.mjs` (mới) | Payload và kiểm kết quả của lô `ids` và lô `scan`; phân loại thêm tay / copy / xoá / di chuyển |
| `core/figma.mjs` (sửa) | `plan` thêm lô `ids`; lệnh `scan`, `ingest` cho hai loại lô mới; `serve` gửi được chúng |
| `core/schema-check.mjs` (mới) | Bộ kiểm JSON Schema tối thiểu |
| `core/export.mjs` (mới) | `design-data.json` + hình đánh số |
| `core/project-file.mjs`, `core/next.mjs` (sửa) | Khoá `ids`; các bước `ids`, `figma-ids`, `figma-scan`, `export` |
| `schemas/design-data.v1.schema.json`, `schemas/spec-data.v1.schema.json` (mới) | Schema |

## Kiểu dữ liệu dùng chung

```js
// Proposal (ids-infer) cho một màn
{ screen: 'ABC1002',               // mã màn đã làm sạch
  sections: [{ root: 'n.1', hint: 'header' }],
  nodes: [{ node: 'n.1.2', kind: 'text'|'icon'|'frame'|'instance'|<KINDS>, layout: false,
            section: 'n.1', parent: 'n.1', loop: 'n.3.0' | null, optional: false, fp: '<string>', name: '<string>' }],
  loops: [{ tpl: 'n.3.0', parentLoop: null, copies: [{ node: 'n.3.1', i: '2' }] }] } // copies không gồm mẫu; i lồng: '3.2'

// ScreenLedger: ids/<mã màn>.json
{ v: 1, screen: 'ABC1002',
  sections: { IN: { name: 'header', root: 'n.1', next: 4, nextL: 2 } },
  nodes: [{ id: 'ABC1002-IN-01', kind: 'text', status: 'proposed'|'official'|'deleted', parent: 'ABC1002-IN',
            loop: 'ABC1002-LS-02' | null, optional: false, fp: '...', origin: 'html'|'figma', node: 'n.1.2' | null,
            figma: '12:34' | null, cmp: { id: 'C-btn', node: 'C-btn-02' } | null, name: 'title',
            copies: [{ i: '2', node: 'n.3.1', figma: '12:40' | null }] }] }
// File ghi: JSON, một mục `nodes` mỗi dòng, sắp theo id, khoá theo thứ tự trên.
```

---

### Task 1: Định dạng ID

**Files:**
- Create: `plugins/vuong-design/core/ids-format.mjs`
- Test: `plugins/vuong-design/test/ids-format.test.mjs`

**Interfaces:**
- Produces: `ID_RE`, `screenCode(raw: string): string` (ném `IdError` khi rỗng), `sectionCode(hint: string, taken: Set<string>): string`, `formatId({ screen, section, n, layout = false }): string`, `componentId(name: string, taken: Set<string>): string`, `class IdError extends Error`.

- [ ] **Step 1: Viết test**
  - `screenCode('A1') === 'A1'`, `screenCode('01') === 'S01'`, `screenCode('a b') === 'a-b'`, `screenCode('') ` ném `IdError`.
  - `formatId({screen:'ABC1002',section:'IN',n:1}) === 'ABC1002-IN-01'`; `n:100` → `'ABC1002-IN-100'`; `layout:true,n:3` → `'ABC1002-IN-L03'`.
  - `sectionCode('pub-header', new Set()) === 'PU'`; khi `PU` đã có → mã 2 chữ khác, không trùng; `sectionCode('', …)` → `'P1'`, rồi `'P2'`.
  - `componentId('tab/state=on', new Set()) === 'C-tab'`; `componentId('my btn', …) === 'C-my-btn'`; tên đã có → thêm `-2`.
  - Mọi kết quả khớp `ID_RE`.
  - Hai màn `'01'` và `'S01'` → hàm gọi ở Task 4 phải báo trùng; ở đây chỉ kiểm `screenCode` trả cùng `'S01'`.
- [ ] **Step 2: Chạy** `node --test test/ids-format.test.mjs` (trong `plugins/vuong-design`) → FAIL (module chưa có).
- [ ] **Step 3: Viết** `ids-format.mjs`. `sectionCode`: 2 chữ cái đầu của hint (bỏ ký tự không phải chữ, in hoa); trùng thì chữ đầu + chữ tiếp theo của hint, hết thì `P<n>`.
- [ ] **Step 4: Chạy** → PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): ID format helpers`.

### Task 2: Đề xuất phần, loại node, vòng lặp lồng

**Files:**
- Create: `plugins/vuong-design/core/ids-infer.mjs`
- Test: `plugins/vuong-design/test/ids-infer.test.mjs`, fixture `test/fixtures/ids-screen.json` (cây dạng `ir.json`, dựng tay)

**Interfaces:**
- Consumes: `screenCode` (Task 1); `components.json` dạng `{ components: [{ name, kind, variants: [{ nodes: [{ screen, node }] }] }] }`.
- Produces: `proposeScreen(irScreen, components | null): Proposal`; `fingerprint(irNode, parentKey: string): string`.

- [ ] **Step 1: Viết test** trên fixture (gốc `n`, header `n.1` có tiêu đề và nút; danh sách `n.2` gồm 3 bảng `n.2.0..2`, mỗi bảng 2/5/1 dòng; 3 tab cùng class `tab`; một khung bọc một con duy nhất dưới gốc):
  - `sections` = con trực tiếp của gốc; khung bọc một con thì lấy con của nó.
  - Node `kind:'text'`/`'icon'` và frame không con → `layout:false`; frame có con không phải instance → `layout:true`; gốc instance (theo `components.json`) → `kind` của component, `layout:false`.
  - Vòng lặp: bảng là vòng tầng 1 (`tpl:'n.2.0'`, copies `i:'2'`, `'3'`); dòng là vòng tầng 2 (`parentLoop:'n.2.0'`), bản dòng thứ 2 của bảng 3 có `i:'3.2'`.
  - Dòng có badge chỉ ở vài bản → badge trong mẫu với `optional:true`.
  - Danh sách 1 dòng hoặc rỗng → không có vòng lặp.
  - 3 tab cùng class → là một nhóm lặp đề xuất (người dùng bỏ ở trang, Task 5).
  - `fingerprint` gồm tag, class, chữ đầu (cắt 40 ký tự) hoặc icon ref, số con, chỉ số trong anh em cùng class; cùng đầu vào → cùng chuỗi.
  - Gọi hai lần → `deepEqual`.
- [ ] **Step 2: Chạy** → FAIL.
- [ ] **Step 3: Viết** `ids-infer.mjs`. Nhóm lặp: anh em cùng cha, cùng `tag`+`cls`, ≥ 2. Mẫu = hợp cấu trúc các bản theo khoá `tag.cls` + thứ tự; node có ở mọi bản → không tuỳ chọn. Xử lý tầng trong trước khi gán chỉ số tầng ngoài, để `i` là chuỗi nối bằng `.`.
- [ ] **Step 4: Chạy** → PASS.
- [ ] **Step 5: Đo** trên `ir.json` của bộ màn mẫu (`$VD_CORPUS_DIR`, build sẵn): số node, số nhóm lặp theo tầng, số ID cần cấp. Kỳ vọng gần số trong spec §3 (2420 node; khoảng 1935 ID). Ghi vào commit message.
- [ ] **Step 6: Commit** `feat(vuong-design): sections, node kinds and nested loops for IDs`.

### Task 3: Sổ ID, cấp ID và khớp lại

**Files:**
- Create: `plugins/vuong-design/core/ids-ledger.mjs`
- Test: `plugins/vuong-design/test/ids-ledger.test.mjs`

**Interfaces:**
- Consumes: Proposal (Task 2), `formatId`, `sectionCode`, `componentId` (Task 1).
- Produces: `readLedger(dir): { screens: { [code]: ScreenLedger }, components: ComponentsLedger }`; `writeLedger(dir, ledger): string[]` (file đã ghi); `assign(proposal, old: ScreenLedger | null): { ledger: ScreenLedger, uncertain: [{ node, candidates: string[] }], gone: string[] }`; `approve(ledger: ScreenLedger, answers: { sections?: { [code]: newCode }, loopsDropped?: string[], loopsAdded?: string[], matches?: { [node]: id | 'new' }, deleted?: string[] }): ScreenLedger`; `assignComponents(components, old): ComponentsLedger`.

- [ ] **Step 1: Viết test**
  - Lần đầu: mọi node `proposed`, số theo thứ tự hiển thị (trên→dưới, trái→phải theo `rA`), node bố cục dãy `L`; bản lặp nằm trong `copies` của mục mẫu, không có mục riêng.
  - `writeLedger` rồi `readLedger` → bằng nhau; ghi hai lần → giống từng byte; mỗi mục `nodes` một dòng, sắp theo `id`.
  - Khớp lại với cây đã: chèn 1 node ở giữa phần → ID cũ giữ nguyên, node mới lấy `next`; đổi chữ một tiêu đề → giữ ID (khớp theo cha + vị trí + tag/class); đổi class của 1 node có 2 ứng viên → vào `uncertain`, không cấp ID mới; xoá 1 node → vào `gone`, vẫn ở sổ đến khi `approve({ deleted })`, sau đó `status:'deleted'`.
  - ID `deleted` không bao giờ cấp lại: xoá `-03` rồi thêm node mới → `-04` (hoặc `next` hiện tại), không phải `-03`.
  - `approve` đổi mã phần khi phần chỉ có ID `proposed` → mọi ID của phần đổi; phần đã có ID `official` → ném lỗi.
  - `approve` không có câu trả lời mở → mọi `proposed` thành `official`.
  - `assign` với mục `origin:'figma'` trong sổ cũ: không dùng để khớp với cây HTML; nếu không còn trên Figma thì vào `gone` (chỉ khi gọi từ Task 7).
  - `assignComponents`: mỗi component `C-<tên>`, node con `C-<tên>-NN` theo cây mẫu (`variants[0].template`); biến thể dùng chung ID. Đổi tên component cùng cấu trúc → ID giữ, khoá mới.
  - Instance trên màn: mục của gốc instance và mỗi node con có `cmp: { id: 'C-btn', node: 'C-btn-02' }` (node con ứng theo thứ tự cây của mẫu).
  - Chạy `assign(proposal, assign(proposal, null).ledger)` → không đổi, `uncertain` và `gone` rỗng.
- [ ] **Step 2: Chạy** → FAIL.
- [ ] **Step 3: Viết** `ids-ledger.mjs`. Khớp từ gốc xuống: con chỉ khớp trong cha đã khớp. "Chắc chắn" = đúng một ứng viên có `fp` trùng, hoặc đúng một ứng viên cùng tag+class+vị trí khi `fp` khác do chữ. Ngưỡng khác là quyết định của người làm, ghi trong đầu file.
- [ ] **Step 4: Chạy** → PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): ID ledger, assignment and re-matching`.

### Task 4: Lệnh `ids` và khoá `ids` trong project file

**Files:**
- Create: `plugins/vuong-design/core/ids.mjs`
- Modify: `plugins/vuong-design/core/project-file.mjs` (thêm khoá đường dẫn `ids`, mặc định `<dir>/ids`)
- Test: `plugins/vuong-design/test/ids-cli.test.mjs`, thêm ca vào `test/project.test.mjs`

**Interfaces:**
- Consumes: Task 2, Task 3; `<out>/ir.json`, `<out>/components.json` (nếu có); `<figma.out>/figma/hand-<màn>.json` (Task 7, nếu có).
- Produces: `main(argv, { log }): Promise<0|1|2>`; ghi `<ids>/<màn>.json`, `<ids>/_components.json`, `<out>/ids-report.json` (`{ screens: { [code]: { proposed, official, uncertain: [...], gone: [...], hand: {...} } } }`).

- [ ] **Step 1: Viết test**: `ids.mjs --project p.json` trên một `out` giả (ir.json 2 màn) → 2 file sổ, `ids-report.json`, stdout ≤ 15 dòng, exit 0; chạy lại → file sổ không đổi (so mtime nội dung bằng hash); hai màn cùng ra `S01` → exit 1, không ghi gì; thiếu `ir.json` → exit 2 với câu chỉ `ds.mjs`; project có khoá `ids` → dùng đường dẫn đó; `runs.jsonl` có thêm một dòng `tool: 'ids'`.
- [ ] **Step 2: Chạy** → FAIL.
- [ ] **Step 3: Viết** `ids.mjs` (bọc bằng `timed('ids', …)`), sửa `project-file.mjs`.
- [ ] **Step 4: Chạy** cả `node --test test/*.test.mjs` → PASS, test cũ không đổi.
- [ ] **Step 5: Commit** `feat(vuong-design): ids step writes the ID ledger`.

### Task 5: Trang duyệt ID

**Files:**
- Create: `plugins/vuong-design/core/ids-page.mjs`
- Modify: `plugins/vuong-design/core/answer.mjs` (cờ `--ids`, route)
- Test: `plugins/vuong-design/test/ids-page.test.mjs`, thêm ca vào `test/answer.test.mjs`

**Interfaces:**
- Consumes: `readLedger`, `approve` (Task 3), `ids-report.json` (Task 4), `fileLock` (`page-lock.mjs`), `startAnswerServer` (thêm tham số `idsDir`).
- Produces: `idsPage({ ledger, report, irScreens, cmd }): string`; route `GET /ids`, `POST /ids/check` (body = answers của `approve`, trả số ID theo trạng thái sau khi áp, không ghi), `POST /ids/save` (ghi sổ, giữ `.bak`, trả `{ saved: [file] }`).

- [ ] **Step 1: Viết test**: trang có mỗi màn một khối: bảng phần (mã sửa được khi phần chưa có `official`), nhóm lặp (bỏ / thêm mẫu cho node đơn), câu hỏi khớp, node thêm tay; sơ đồ màn vẽ bằng `<svg>` từ `rA` với khung phần và nhóm lặp tô màu; trang mở dạng file có `fileLock`. `POST /ids/check` không ghi file; `POST /ids/save` ghi và `.bak` có nội dung cũ; body sai (mã phần không hợp lệ, đổi phần đã `official`) → 400, không ghi.
- [ ] **Step 2: Chạy** → FAIL.
- [ ] **Step 3: Viết** theo mẫu trang `--components` (`components-choose.mjs`).
- [ ] **Step 4: Chạy** → PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): ID review page (answer.mjs --ids)`.

### Task 6: Lô `ids` trong `figma.mjs`

**Files:**
- Create: `plugins/vuong-design/core/figma-ids.mjs`
- Modify: `plugins/vuong-design/core/figma.mjs` (`plan`, `ingest`, `serve`)
- Modify: `plugins/vuong-design/test/fake-figma.mjs` (nếu cần cho `setSharedPluginData` trên con của instance)
- Test: `plugins/vuong-design/test/figma-ids.test.mjs`

**Interfaces:**
- Consumes: `readLedger` (Task 3); `decode(res, D)` của `figma-check.mjs` (`s.N[node].fid`); `state.json` (`screens[s].result`, `batches`).
- Produces: `idsEntries(ledger: ScreenLedger, N: { [node]: { fid } }): [fid, vid, vi, name][]` (chỉ `official`, gồm bản lặp); `idsPayload(jobs: [{ screen, entries }]): string`; `validateIdsResult(res, jobs): string[]`; lô `kind:'ids'`, key `ids-NN`, trong `st.order` sau lô màn; `st.ids[screen] = { hash }` (hash của entries đã ghi).

- [ ] **Step 1: Viết test** trên fake Figma: dựng 2 màn như test cũ, ghi sổ `official`, `plan` → có `ids-01`; gửi → mỗi node có `vid`, `vi` (bản lặp), tên layer bắt đầu bằng ID (bản lặp thêm ` [i]`); `sig` của mọi màn **không đổi** sau lô; `plan` lần hai không đổi gì → không có lô `ids`; một màn đổi ID `official` → chỉ màn đó vào lô; ID `proposed` không bao giờ có trong payload; một `fid` không còn → kết quả có `missing`, `ingest` báo và màn đó giữ trạng thái chưa ghi; payload > 50 000 byte → chia thành `ids-01`, `ids-02`. File Figma cũ (màn có kết quả nhưng chưa có `st.ids`) → mọi màn vào lô, không màn nào dựng lại. Component trên trang Components (fid từ kết quả lô `cmp-NN`) nhận `vid` = `C-<tên>` / `C-<tên>-NN` trong cùng lô; mọi biến thể của một component mang cùng ID.
- [ ] **Step 2: Chạy** → FAIL.
- [ ] **Step 3: Viết** `figma-ids.mjs`; nối vào `plan`/`ingest`/`serve` theo đúng đường của `kind:'vars'`. Payload tìm node bằng `figma.getNodeByIdAsync(fid)`, ghi `setSharedPluginData('vuongdesign','vid'|'vi', …)` và `name`.
- [ ] **Step 4: Chạy** cả bộ test → PASS; `test/figma-runtime.test.mjs` và test byte của lô màn không đổi.
- [ ] **Step 5: Commit** `feat(vuong-design): ids batches write official IDs to Figma`.

### Task 7: Quét node sửa tay

**Files:**
- Modify: `plugins/vuong-design/core/figma-ids.mjs`, `plugins/vuong-design/core/figma.mjs` (lệnh `scan`, `ingest-scan`, `serve --scan`)
- Test: thêm vào `plugins/vuong-design/test/figma-ids.test.mjs`

**Interfaces:**
- Consumes: Task 6; `readLedger`, `assign` (Task 3).
- Produces: `scanPayload(screens: [{ screen, root, vscan }]): string` → kết quả `{ screens: [{ screen, hash, same: true } | { screen, hash, nodes: [[vid, vi, fid, parentVid, box]], bare: [[type, name, fid, parentVid, box]] }] }`; `classifyScan(scanScreen, ledger): { added: [...], copies: [...], deleted: [...], moved: [...] }`; ghi `<figma>/hand-<màn>.json`; payload đặt `vscan` = hash cấu trúc lên gốc màn khi đã quét.

- [ ] **Step 1: Viết test** trên fake: (a) màn không đổi → `same:true`, không có `nodes`; (b) thêm một frame không có `vid` → `added` với phần theo cha gần nhất và số tiếp theo; thêm một dòng vào nhóm lặp giống mẫu → `added` với ID mẫu và `i` mới, không ID mới; (c) nhân bản một node (chép cả plugin data) → đúng một bản vào `copies`, là bản có `fid` không khớp sổ; (d) xoá một node → `deleted`; (e) kéo một node sang cha khác → `moved`, ID giữ; (f) kết quả > 50 000 byte → chia màn sang lượt gọi sau; (g) `sig` không đổi sau lượt quét; (h) trang Components được quét như một màn (`screen: '_components'`): node thêm tay trong component → `added` với ID `C-<tên>-NN` tiếp theo. Sau đó `ids.mjs` đọc `hand-*.json` → mục `origin:'figma'` `proposed`; duyệt → lô `ids` chỉ chứa các node đó. `--force` trên màn có mục `origin:'figma'` `official` → `plan` in danh sách ID sẽ mất.
- [ ] **Step 2: Chạy** → FAIL.
- [ ] **Step 3: Viết.** Hash cấu trúc = FNV của chuỗi `type:vid:vi` theo thứ tự cây.
- [ ] **Step 4: Chạy** → PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): scan screens for nodes added, copied, deleted or moved by hand`.

### Task 8: Schema và bộ kiểm

**Files:**
- Create: `schemas/design-data.v1.schema.json`, `schemas/spec-data.v1.schema.json`, `plugins/vuong-design/core/schema-check.mjs`
- Test: `plugins/vuong-design/test/schema-check.test.mjs`

**Interfaces:**
- Produces: `checkSchema(schema: object, data: unknown): string[]` (đường dẫn + lỗi; hỗ trợ `type`, `properties`, `required`, `items`, `enum`, `pattern`, `additionalProperties:false`, `$ref` nội bộ `#/$defs/…`, `oneOf`, `if/then`); `loadSchema(name: 'design-data'|'spec-data', version = 1): object`.

- [ ] **Step 1: Viết test**: mỗi từ khoá trên có ca đúng và ca sai; `design-data` mẫu hợp lệ (1 màn `source:'build'`, 1 màn `source:'scan'` thiếu token) → `[]`; thiếu `schemaVersion` → lỗi; `source:'build'` thiếu `tokens` → lỗi; ID sai mẫu → lỗi; `spec-data` mẫu (màn, phần, item: số, tên, loại, ID, message ID) hợp lệ.
- [ ] **Step 2: Chạy** → FAIL. **Step 3: Viết** schema theo spec §11–§12 và bộ kiểm. **Step 4: Chạy** → PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): design-data and spec-data schemas v1`.

### Task 9: `export`: `design-data.json` và hình đánh số

**Files:**
- Create: `plugins/vuong-design/core/export.mjs`
- Test: `plugins/vuong-design/test/export.test.mjs`

**Interfaces:**
- Consumes: `readLedger` (Task 3), `decode` (`figma-check.mjs`), `hand-*.json` (Task 7), `components.json`, token của node (`tok` trong `ir.json`), `checkSchema` (Task 8), `shot-<màn>.png`, `browser.mjs`.
- Produces: `designData({ ledger, decoded, scans, components, ir }): object`; `labelsFor(ledger, decodedScreen): [{ text: 'IN-01', box }]` (chỉ node không phải bố cục, chỉ bản mẫu); `numberedShot(browser, png, labels, { docWidth = 900 }): Promise<{ png, split: boolean }>`; `main(argv)` ghi `<figma>/export/design-data.json`, `<figma>/export/<màn>.png` (và `<màn>-<phần>.png` khi tách).

- [ ] **Step 1: Viết test**: `designData` có `schemaVersion: 1`, màn, phần, node (ID, kind, status, parent, name, figma, box, cmp, tokens), cây vòng lặp với các bản và `i`, danh sách component; màn sửa tay lấy từ scan với `source:'scan'`; kết quả qua `checkSchema` → `[]`. `export` khi còn `proposed` hoặc lô `ids` chưa gửi → exit 1, chỉ bước cần làm. `labelsFor` bỏ node `L` và bản sao lặp. `numberedShot` (bỏ qua khi thiếu Playwright): ở độ rộng 900 px, nhãn cao ≥ 12 px, không hai nhãn chồng nhau; màn 1920×4263 có nhiều nhãn → `split:true`, mỗi phần một hình.
- [ ] **Step 2: Chạy** → FAIL. **Step 3: Viết.** **Step 4: Chạy** → PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): export design-data.json and numbered screen images`.

### Task 10: `next.mjs`, README, skill, đo thật

**Files:**
- Modify: `plugins/vuong-design/core/next.mjs`, `plugins/vuong-design/README.md`, `plugins/vuong-design/skills/design-pipeline/SKILL.md`, `plugins/vuong-design/.claude-plugin/plugin.json` (0.5.0)
- Modify: `docs/superpowers/specs/2026-11-30-vuong-design-ids-design.md` §9 (ghi rằng `sig` không đọc tên layer và `vid` nên lô `ids` không cần ký lại)
- Test: thêm ca vào `plugins/vuong-design/test/project.test.mjs` (các test `nextSteps`)

**Interfaces:**
- Consumes: mọi task trước.
- Produces: bước `ids` (sau `components`), `figma-ids` (sau `figma-send`), `figma-scan` (sau `figma-shots`), `export` (sau `figma-check`) trong `nextSteps()`.

- [ ] **Step 1: Viết test** `nextSteps`: sau components, chưa có sổ → `ids`; còn `proposed`/`uncertain` → lệnh mở `answer.mjs --ids`; sổ cũ hơn `ir.json` → `ids` lại; có lô `ids` chưa gửi → `figma-ids`; chưa quét sau lần chụp → `figma-scan`; có `hand-*.json` chưa duyệt → `answer.mjs --ids`; mọi thứ xong → `export`.
- [ ] **Step 2: Chạy** → FAIL. **Step 3: Viết.** **Step 4: Chạy** cả bộ → PASS.
- [ ] **Step 5: README**: bỏ dòng "Not built yet"; mục mới "IDs" (định dạng, sổ, trang duyệt, lô `ids`, quét, export); số đo của Task 2 và Task 9. SKILL.md thêm các bước mới.
- [ ] **Step 6: Đo trên bộ màn mẫu**: thời gian `ids`, `export`; số ID; kích thước lô `ids` và `scan`. Ghi vào README.
- [ ] **Step 7: Chạy thật trên Figma qua bridge** (người dùng mở Figma): dựng, duyệt ID, gửi lô `ids`, sửa tay (thêm, Ctrl+D, xoá, kéo), quét, duyệt, gửi lô `ids`, `export`. Ghi số lượt gọi và kết quả. Lỗi nào thì dừng, báo người dùng.
- [ ] **Step 8: Grep tên khách** trên diff, rồi commit `feat(vuong-design): next.mjs steps for IDs; README; 0.5.0`.

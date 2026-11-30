# vuong-design kế hoạch 7: làm lại trang duyệt ID

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trang `answer.mjs --ids` dễ đọc cho bất kỳ ai: hộp "Needs your decision" ở đầu, ảnh màn thật có tô danh sách, công tắc danh sách đổi lại được, xem trước ID sẽ thành gì trước khi lưu.

**Architecture:** Giữ server của `answer.mjs` (`/ids`, `/ids/check`, `/ids/save`) và cách dựng HTML phía server + JS thuần. Sổ ID nhận câu trả lời danh sách dạng trạng thái (`loops`). `ids.mjs` có hàm xem trước chạy trong bộ nhớ. `ds.mjs` ghi ảnh màn ra file; server phục vụ ảnh theo màn. `ids-page.mjs` viết lại.

**Tech Stack:** Node ≥ 18, ESM `.mjs`, `node:test`, Playwright ngoài qua `VD_PLAYWRIGHT_FROM` (test trình duyệt), không thêm thư viện.

**Spec:** `docs/superpowers/specs/2026-11-30-vuong-design-ids-review-page-design.md` (đọc cùng kế hoạch này). Spec IDs: `docs/superpowers/specs/2026-11-30-vuong-design-ids-design.md` (§6 sổ ID, §8 trang cũ).

## Global Constraints

- Mã ở `plugins/vuong-design/core/`, test ở `plugins/vuong-design/test/`. Nhánh `feat/vuong-design-ids`. Không có phụ thuộc npm.
- Chữ trên trang bằng tiếng Anh, giống các trang khác của plugin. Màu theo token `:root` có sẵn của trang, có dark mode.
- Trang chỉ qua server 127.0.0.1; mở dạng file thì khoá nút (`page-lock.mjs` `fileLock`). Không tải gì từ mạng (không `<script src>`, không URL ngoài 127.0.0.1).
- ID `official` không bao giờ đổi; ID bị bỏ thành `deleted`, bộ đếm `next` chỉ tăng nên ID không cấp lại.
- Mọi thao tác làm bỏ ID `official` phải được báo trước bằng con số (thẻ, xem trước, hộp xác nhận khi lưu).
- Mọi loại câu trả lời của trang cũ vẫn trả lời được: `sections`, `matches`, `deleted`, `figmaDeleted`, `copiesSkipped`, `figmaPick`, danh sách, `components.matches`, `components.deleted`.
- Khoá cũ `loopsDropped` / `loopsAdded` vẫn được nhận (cộng thêm như cũ).
- Không ghi file nào khi xem trước (`/ids/check`).
- Fixture, ví dụ dùng mã giả (`ABC1002`, `XYZ01`) hoặc dữ liệu `templates/starter.html`; không tên khách hay dự án thật. Grep trước mỗi commit.
- Commit trong worktree cần chạy ngoài sandbox (`.git/worktrees` chỉ đọc); Chromium cũng vậy.

## Review Focus

1. **Bật rồi tắt lại một danh sách trước khi lưu** → xem trước ra 0 ID mới, 0 ID bị bỏ; lưu không đổi byte nào của sổ. Test ở Task 1 và Task 2.
2. **Thư mục ds cũ không có ảnh màn** (chạy ds trước bản này) → bản phác đúng bề rộng màn (không còn 1280 khi `W` là mảng). Test ở Task 3.
3. **Màn sửa tay mà lần quét cũ hơn ảnh Figma** → dùng ảnh HTML, hộp tô khớp ảnh. Test ở Task 3.
4. **Submit một màn khi màn khác còn câu trả lời chưa lưu** → câu trả lời màn kia còn sau khi tải lại, có dòng báo. Test ở Task 5.
5. **Tên màn lạ trong địa chỉ ảnh** (`/ids/shot/../x.png`, màn không có trong sổ) → 404, không đọc file ngoài. Test ở Task 3.

---

## Cấu trúc file

| File | Trách nhiệm |
|---|---|
| `core/ids-ledger.mjs` (sửa) | `approve` nhận `loops` trạng thái; hàm `listCandidates(L)` |
| `core/ids.mjs` (sửa) | bật lại danh sách: ID riêng của các hàng cũ thành `deleted`; `previewIds(...)` chạy trong bộ nhớ |
| `core/ids-shots.mjs` (mới) | chọn nguồn ảnh và hộp tô của một màn: `shotSource(...)` |
| `core/ds.mjs` (sửa) | ghi `screen-<id>.png` (bề rộng A) |
| `core/answer.mjs` (sửa) | `/ids/check` trả thêm `preview`; `GET /ids/shot/<màn>.png`; `GET /ids` truyền dữ liệu ảnh cho trang |
| `core/ids-page.mjs` (viết lại phần trang) | HTML + JS của trang mới; `applyIdsAnswers`, `saveIdsLedger` giữ giao diện |
| `test/ids-ledger.test.mjs`, `test/ids-cli.test.mjs`, `test/ids-shots.test.mjs` (mới), `test/ids-page.test.mjs` (viết lại) | test |
| `README.md`, `skills/design-pipeline/SKILL.md`, spec IDs §8, `.claude-plugin/plugin.json` | tài liệu, phiên bản 0.6.0 |

---

### Task 1: Câu trả lời danh sách dạng trạng thái, ứng viên đánh dấu

**Files:**
- Modify: `plugins/vuong-design/core/ids-ledger.mjs` (`approve`, khối `for (const k of ['dropped', 'added'])`), `plugins/vuong-design/core/ids.mjs` (chỗ áp `loops` / `ctx.pin`)
- Test: `plugins/vuong-design/test/ids-ledger.test.mjs`, `plugins/vuong-design/test/ids-cli.test.mjs`

**Interfaces:**
- Produces: `approve(ledger, answers)` nhận thêm `answers.loops = { dropped: [template ID], added: [node ID] }`: thay hẳn `L.loops` (đã sắp xếp như `writeLedger`). Không có `answers.loops` → hành vi cũ (`loopsDropped` / `loopsAdded` cộng thêm). Có cả hai → `IdError('loops and loopsDropped/loopsAdded together')`.
- Produces: `listCandidates(L) -> [{ id, kind, name }]` (export từ `ids-ledger.mjs`): node có thể đánh dấu làm mẫu danh sách: `origin 'html'`, `node != null`, không `deleted`, không phải gốc màn (`id === L.screen`), không phải gốc phần (`Object.keys(L.sections)` → `<màn>-<mã>`), `kind` không phải `text` / `icon`, không nằm trong danh sách đã có (không có tổ tiên nào, kể cả chính nó, là mẫu `loop === id` của một entry), không có trong `L.loops.added`. Sắp theo `natCmp(id)`.
- Produces (ids step): khi một mẫu bị bỏ khỏi `L.loops.dropped` (bật lại danh sách), các ID riêng mà các hàng cũ đã nhận (entry không còn khớp node nào vì node của chúng giờ là bản `[i]` của mẫu) thành `deleted` ngay trong bước ids, không vào danh sách "gone" chờ hỏi. Ghi nhận bằng cách so `loops.dropped` của sổ cũ với sổ mới trong `runIds`.

- [ ] **Step 1: Test `approve` với `loops`**: trong `ids-ledger.test.mjs`, test `approve: loops is the state (drop, undrop, unmark); loopsDropped/loopsAdded still add; both together throw`:
  - `approve(L0, { loops: { dropped: ['ABC1002-LI-L01'], added: [] } }).loops` deepEqual `{ dropped: ['ABC1002-LI-L01'], added: [] }`;
  - áp tiếp `{ loops: { dropped: [], added: [] } }` → `{ dropped: [], added: [] }`;
  - `approve(L0, { loopsDropped: ['ABC1002-LI-L01'] })` rồi `{ loopsDropped: ['ABC1002-LI-L02'] }` → cả hai có trong `dropped`;
  - `{ loops: {...}, loopsDropped: [...] }` → `assert.throws(..., IdError)`; ID lạ trong `loops` → `IdError /no ID/`.
- [ ] **Step 2: Test `listCandidates`**: trên `L0` của fixture `ids-screen.json`: không chứa `ABC1002`, không chứa gốc phần nào (`ABC1002-HE`, …), không chứa ID có `kind` `text`/`icon`, không chứa `ABC1002-LI-L01` (mẫu) hay node con của nó; chứa `ABC1002-PA-L02` (như trang cũ đang liệt kê). Sau khi `approve` với `loops.added: ['ABC1002-PA-L02']` thì không còn nó.
- [ ] **Step 3: Test bật lại danh sách** trong `ids-cli.test.mjs`, `ids: undropping a list retires the IDs the rows got as separate items; they are never given again`: chạy ids, duyệt hết, bỏ một danh sách (`loops.dropped`), chạy ids, duyệt (các hàng có ID riêng `official`), bật lại (`loops.dropped: []`), chạy ids → các ID riêng đó có `status 'deleted'`, không có trong `report.gone`; các hàng là `copies` của mẫu; chạy ids lần nữa không đổi byte nào; `next` của phần không giảm.
- [ ] **Step 4: Chạy test, thấy fail**: `node --test test/ids-ledger.test.mjs test/ids-cli.test.mjs`.
- [ ] **Step 5: Làm** `approve`, `listCandidates`, phần bật lại trong `ids.mjs`.
- [ ] **Step 6: Chạy lại cả thư mục test** `node --test test/*.test.mjs`: 0 fail.
- [ ] **Step 7: Commit** `feat(vuong-design): list answers are a state; candidates for a list template`.

### Task 2: Xem trước trong bộ nhớ, `/ids/check` trả `preview`

**Files:**
- Modify: `plugins/vuong-design/core/ids.mjs`, `plugins/vuong-design/core/answer.mjs` (nhánh `/ids/check`), `plugins/vuong-design/core/ids-page.mjs` (`applyIdsAnswers` giữ nguyên giao diện)
- Test: `plugins/vuong-design/test/ids-cli.test.mjs`, `plugins/vuong-design/test/ids-page.test.mjs` (test server)

**Interfaces:**
- Consumes: `approve` / `loops` của Task 1; `runIds({ ir, components, dir, hand })`.
- Produces: `previewIds({ ir, components, ledger, hand, body }) -> { [screen code]: { kept, new, retired, pending, retiredInFigma: [ID], ids: { [node path]: 'ID' | 'ID [i]' } } }` (export từ `ids.mjs`). Cách làm: `applyIdsAnswers(ledger, body)`; nếu `loopsChanged`, chạy bước ids trên sổ đó **trong bộ nhớ** (tách phần lõi của `runIds` để nhận sổ thay vì đọc `dir`; không ghi file), rồi duyệt như Submit; so với sổ gốc: `kept` = ID `official` vẫn `official`, `new` = ID chưa có trong sổ gốc, `retired` = ID chuyển sang `deleted`, `pending` = `pending.length`; `retiredInFigma` = ID bị bỏ có `figma` khác null. `ids` lấy từ entry và `copies` (`'ID [i]'`).
- Produces: `POST /ids/check` trả `{ ...counts (như cũ), preview }`. Server đọc `hand` (`readHandFiles(figmaOut)`) một lần khi khởi động và sau mỗi `/ids/save`; `ir.json`, `components.json` đọc mỗi lần (đều nhỏ). `figmaOut` = thư mục `--figma` server đã biết (cùng nguồn với `idsArgs`).

- [ ] **Step 1: Test `previewIds`**: `preview: dropping a list shows its new IDs, undropping shows the retired ones, toggling twice is zero; nothing is written`:
  - bỏ danh sách `ABC1002-LI-L01` (danh sách 3 hàng của fixture): `new` = số node trong 2 hàng còn lại, `retired` 0;
  - trên sổ đã duyệt với danh sách đã bỏ, bật lại: `retired` = số ID riêng của các hàng, `retiredInFigma` liệt kê những ID có `figma`;
  - body không đổi gì → `new` 0, `retired` 0;
  - mtime và nội dung mọi file trong thư mục sổ giống trước khi gọi.
- [ ] **Step 2: Test server**: `server: /ids/check returns counts and preview and writes nothing` (mở rộng test `GET /ids serves the page; check writes nothing`): phản hồi có các khoá cũ và `preview.ABC1002.kept`.
- [ ] **Step 3: Chạy, thấy fail.**
- [ ] **Step 4: Làm** `previewIds` và nhánh `/ids/check`.
- [ ] **Step 5: Đo** thời gian `previewIds` trên bộ 20 màn (`ir.json` + sổ đo ở `scratchpad/fixm/m6`, đường dẫn do controller đưa): một lần bỏ một danh sách; ghi số (ms) vào báo cáo task.
- [ ] **Step 6: Chạy cả thư mục test, 0 fail. Commit** `feat(vuong-design): ids preview in memory; /ids/check returns it`.

### Task 3: Ảnh màn và hộp tô

**Files:**
- Create: `plugins/vuong-design/core/ids-shots.mjs`, `plugins/vuong-design/test/ids-shots.test.mjs`
- Modify: `plugins/vuong-design/core/ds.mjs` (chỗ ghi file sau khi có `res.screens`, gần dòng 156), `plugins/vuong-design/core/answer.mjs` (`GET /ids/shot/<màn>.png`), `plugins/vuong-design/core/ids-page.mjs` (`sketch`: bề rộng)

**Interfaces:**
- Produces (ds): mỗi lần chạy, `ds.mjs` ghi `<out>/screen-<safe(screen id)>.png` = `e.screen.png[0]` (bề rộng A) cho từng màn; xoá file `screen-*.png` của màn không còn.
- Produces: `shotSource({ code, raw, dsDir, figmaOut, ledger, irScreen, hand }) -> { file, w, h, source: 'figma' | 'figma-scan' | 'html' | null, boxes: { [ID | 'ID [i]']: [x, y, w, h] } }` trong `ids-shots.mjs`. Luật (spec §6.4):
  - `figmaOut/figma/shot-<code>.png` có và màn không sửa tay (cách `export.mjs` xác định `edited`) → `figma`, hộp từ IR (`rA`, theo đường dẫn node của entry và `copies`);
  - màn sửa tay, có `hand-<code>.json` với mtime ≥ mtime ảnh → `figma-scan`, hộp từ lần quét (box của node theo `vid` / `vi`);
  - còn lại, `dsDir/screen-<raw>.png` có → `html`, hộp IR;
  - không có ảnh → `source: null`, `file: null`, hộp IR (cho bản phác).
  - `w`, `h`: kích thước màn ở 1x (`W[0]`, `H[0]` khi là mảng). Ảnh Figma là scale 2; trang vẽ ảnh ở 1x.
- Produces: `GET /ids/shot/<code>.png`: `code` phải là mã màn có trong sổ (so khớp chính xác, không ghép đường dẫn từ chuỗi người gửi); trả file của `shotSource`, `content-type: image/png`; không có → 404.
- Produces: `sketch` dùng `w`, `h` như trên (sửa lỗi 1280).

- [ ] **Step 1: Test `shotSource`** (`ids-shots.test.mjs`, dựng thư mục tạm với PNG 1 byte giả và `state.json` / `hand-*.json` tối thiểu): bốn nhánh trên; nhánh `figma-scan` với hand cũ hơn ảnh → `html`; `W: [360, 480]` → `w: 360`; hộp của `'ID [2]'` lấy đúng node của bản 2.
- [ ] **Step 2: Test server ảnh**: `/ids/shot/ABC1002.png` → 200 `image/png`; `/ids/shot/..%2Fx.png`, `/ids/shot/NOPE.png` → 404.
- [ ] **Step 3: Test ds**: trong test ds sẵn có dùng Playwright (bỏ qua khi không có `VD_PLAYWRIGHT_FROM`), sau `ds` có `screen-<id>.png` bắt đầu bằng chữ ký PNG; chạy lại với một màn bị xoá khỏi HTML thì file của màn đó mất.
- [ ] **Step 4: Test bản phác**: `idsPage` với `irScreen.W = [360, 480]`, `H = [800, 800]` → `viewBox="0 0 360 800"`.
- [ ] **Step 5: Chạy, thấy fail; làm; chạy cả thư mục, 0 fail.**
- [ ] **Step 6: Commit** `feat(vuong-design): screen images for the ID page (Figma shot, scan boxes, ds image)`.

### Task 4: Trang mới: dựng HTML

**Files:**
- Modify: `plugins/vuong-design/core/ids-page.mjs` (`idsPage`, giữ `applyIdsAnswers`, `saveIdsLedger`), `plugins/vuong-design/core/answer.mjs` (`GET /ids` truyền `shots` và `candidates`)
- Test: `plugins/vuong-design/test/ids-page.test.mjs` (viết lại các test `page: …`)

**Interfaces:**
- Consumes: `listCandidates` (Task 1), `shotSource` (Task 3).
- Produces: `idsPage({ ledger, report, irScreens, shots: { [code]: shotSource result }, cmd, title })`. Cấu trúc (lớp CSS / thuộc tính dữ liệu mà JS Task 5 và test dựa vào):
  - `<section id="todo">`: hộp **Needs your decision**, mỗi câu hỏi `<div class="q" data-screen data-kind data-key>` với nút `button.ans[data-value]`; `data-kind` ∈ `match`, `gone`, `figmaGone`, `hand`, `handCopy`, `rowAdded`, `pick`, `cmatch`, `cgone`. Không có câu nào: `<p class="none">Nothing to decide.</p>`. Câu của component có nút `button.save-cmp` "Submit components".
  - mỗi màn `<section class="scr" data-screen="<code>">`: tiêu đề có số ID và số việc; `div.shot` chứa `<img src="./ids/shot/<code>.png" width=w height=h>` (khi `source` khác null, ngược lại bản phác SVG), lớp phủ `div.hl[data-id][data-loop]` cho mỗi node có hộp (vị trí tuyệt đối theo hộp, 1x); thẻ danh sách `div.list[data-tpl]` có công tắc `input.is-list[type=checkbox]` (checked = là danh sách; danh sách đã bỏ vẫn có thẻ, unchecked), dòng `p.effect` (câu "share <ID>, numbered [1] … [n]" / "<ID> stays on the first; the others get <k> new IDs"), danh sách đánh dấu tay có `button.unmark`; nút `button.pick-on-image` "Another repeated part? Click it on the image" và `select.addsel` chỉ gồm `candidates`; `button.labels` "Show ID labels"; `details.more` (Details) chứa bảng phần (`input.sec`, chỉ đọc khi có ID official như cũ), đường dẫn node, mã Figma, "Not in Figma yet"; nút `button.preview` và `button.save` "Submit <code>".
  - mỗi `div.q` có `button.show` "Show on image" (`data-screen`, `data-id` hoặc `data-fid`); thanh trên cùng có `button#preview-all` "Preview all" và `button#save` "Submit all";
  - bố cục: dưới 720 px bề rộng, ảnh nằm trên thẻ (media query), không cuộn ngang trang;
  - Câu chữ tiếng Anh theo spec §6.2 / §6.3 (copy cố định ở bảng §6.2).

- [ ] **Step 1: Viết lại test HTML** (`page: …`) theo cấu trúc trên, trên fixture hiện có (`ids-screen.json` + sổ + report có `uncertain`, `gone`, `figmaGone`, `notInFigma`, node thêm tay, copy):
  - mỗi `data-kind` ở trên xuất hiện đúng khi dữ liệu có loại đó; mỗi câu có ít nhất 2 `button.ans` (riêng `gone` / `figmaGone`: 1 nút "Retire its ID");
  - mỗi mẫu danh sách có `div.list[data-tpl]`; danh sách đã bỏ có thẻ với công tắc unchecked; `select.addsel` không có gốc phần, chữ, icon;
  - `img` khi `shots.ABC1002.source = 'html'`, SVG khi `null`; mỗi ID có hộp có một `div.hl[data-id]`;
  - không có chuỗi `n.` dạng đường dẫn node ngoài `details.more` (regex `/\bn\.\d/` chỉ khớp bên trong `<details class="more">`);
  - vẫn có khoá file (`Opened as a file`), không có `<script src` hay URL ngoài.
- [ ] **Step 2: Chạy, thấy fail; làm `idsPage` và `GET /ids`.** Các test cũ về `applyIdsAnswers`, server, CLI giữ nguyên và phải pass.
- [ ] **Step 3: Chạy cả thư mục, 0 fail. Commit** `feat(vuong-design): ID review page: decisions first, screen image, list cards`.

### Task 5: Trang mới: thao tác (JS)

**Files:**
- Modify: `plugins/vuong-design/core/ids-page.mjs` (script của trang)
- Test: `plugins/vuong-design/test/ids-page.test.mjs` (test trình duyệt, `skipBrowser` như cũ)

**Interfaces:**
- Consumes: cấu trúc HTML của Task 4; `/ids/check` có `preview` (Task 2); `/ids/save` như cũ.
- Produces (hành vi):
  - thân câu trả lời: mỗi màn gửi `loops` trạng thái đầy đủ (Task 1) và các khoá cũ từ `div.q` đã trả lời; component chỉ gửi khi bấm `save-cmp` hoặc **Submit all**;
  - đổi công tắc / trả lời một câu → sau ~300 ms gọi `/ids/check` cho màn đó, cập nhật `p.effect` và số trên tiêu đề từ `preview`; tô lại `div.hl` của danh sách;
  - rê chuột lên `div.hl` → tooltip `<ID> · <kind> · <name>`; `button.labels` bật/tắt nhãn `<section>-<NN>` trên mỗi hộp;
  - `button.pick-on-image` → chế độ chọn: chỉ `div.hl` của `candidates` nhận bấm; bấm → thêm vào `loops.added`, có thẻ với `button.unmark`; Esc thoát;
  - `button.ans[data-value="tpl"]` của câu `handCopy` ("It is a row of a list") → đánh dấu node gốc của bản sao vào `loops.added`;
  - lưu: nếu `preview.retired > 0` → `confirm("<n> IDs will be retired (<m> already in Figma). Submit?")`; huỷ thì không gửi;
  - Submit một màn: câu trả lời chưa lưu của màn khác ghi vào `sessionStorage` (khoá `vd-ids-unsaved`, bọc try/catch), khôi phục sau khi tải lại và hiện dòng "Unsaved answers on S2, S3."

- [ ] **Step 1: Viết test trình duyệt** (một test lớn hoặc vài test, như test trình duyệt hiện có, dùng `VD_PLAYWRIGHT_FROM`):
  - không lỗi trang (`pageerror`, `console.error`);
  - tắt công tắc một danh sách → `p.effect` đổi sang câu "stays on the first" có số > 0; bật lại → về "share …"; Submit → sổ không đổi byte nào (Review Focus 1);
  - bấm `pick-on-image`, bấm một `div.hl` không hợp lệ (gốc phần) → không có gì; bấm một hợp lệ → có thẻ `button.unmark`; Unmark → mất;
  - trả lời một câu `match`, Submit màn → sổ có câu trả lời, trang tải lại, câu đó biến mất khỏi `#todo`;
  - có câu trả lời chưa lưu ở màn thứ hai (fixture hai màn), Submit màn thứ nhất → sau tải lại, câu trả lời màn thứ hai còn và có dòng "Unsaved answers on" (Review Focus 4);
  - danh sách đã có ID official trong Figma: tách → hộp xác nhận hiện số; huỷ → không ghi;
  - `button.show` của một câu → màn đó cuộn vào tầm nhìn và `div.hl` của node có lớp `focus`;
  - khung nhìn 400 px: `document.documentElement.scrollWidth <= 400`.
- [ ] **Step 2: Chạy (có `VD_PLAYWRIGHT_FROM`), thấy fail; làm; chạy cả thư mục, 0 fail.**
- [ ] **Step 3: Commit** `feat(vuong-design): ID review page: list toggles with preview, pick on image, labels, unsaved answers kept`.

### Task 6: Tài liệu, đo, chạy thật

**Files:**
- Modify: `plugins/vuong-design/README.md` (mục IDs, "Review page"), `plugins/vuong-design/skills/design-pipeline/SKILL.md` (bước ids), `docs/superpowers/specs/2026-11-30-vuong-design-ids-design.md` §8 (một dòng trỏ sang spec trang mới), `plugins/vuong-design/.claude-plugin/plugin.json` (0.6.0)

- [ ] **Step 1: Đo** trên bộ 20 màn: thời gian `GET /ids` (ms, kích thước HTML), thời gian `/ids/check` khi bỏ một danh sách. Ghi vào README cùng chỗ số đo cũ của trang.
- [ ] **Step 2: Viết README / SKILL.md** theo trang mới (hộp Needs your decision, công tắc đổi lại được, xem trước, ảnh, Submit components). SKILL.md: lời nhắn cho người dùng ở bước ids nêu số việc cần quyết và việc công tắc đổi lại được.
- [ ] **Step 3: Chạy thật** (controller làm cùng người dùng, dự án thử `starter.html`, file Figma thử): mở trang, trả lời từng loại câu hỏi có được, bật/tắt một danh sách và xem số, Submit, gửi lô `ids`, quét lại ra 0 việc, `export`. Ghi số và kết quả.
- [ ] **Step 4: Grep tên khách trên diff; chạy cả thư mục test; commit** `docs(vuong-design): ID review page; 0.6.0`.

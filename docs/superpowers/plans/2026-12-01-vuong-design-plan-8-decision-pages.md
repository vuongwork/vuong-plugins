# vuong-design kế hoạch 8: trang quyết định rõ ràng (trang ID + trang duyệt kết quả Figma)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Người dùng luôn biết mình phải làm gì trên hai trang quyết định: trang ID (`answer.mjs --ids`) và trang duyệt kết quả Figma (`approve.mjs --figma`). Mỗi câu hỏi là một nhóm radio có trạng thái; câu hỏi nằm trong màn của nó; Submit không bao giờ im lặng; trang Figma có lối "Rebuild from the HTML" / "I will fix it in Figma"; `next.mjs` không cho bước ids [x] khi còn node thêm tay bị xoá chưa trả lời.

**Architecture:** Sửa tại chỗ (spec §5): `ids-page.mjs` (HTML + JS trang), `answer.mjs` (`/ids/save` trả số câu còn mở và bước kế), `report-html.mjs` + `approve.mjs` (radio ở chế độ Figma, `rebuild.json`), `next.mjs` + `export.mjs` (điều kiện chờ chung), `figma.mjs plan` (đánh dấu `rebuild.json` đã dùng). Trang chỉ ghi lựa chọn; lệnh `plan --force` do `next.mjs` in ra.

**Tech Stack:** Node ≥ 18, ESM `.mjs`, `node:test`, Playwright ngoài qua `VD_PLAYWRIGHT_FROM` (test trình duyệt; máy này: `VD_PLAYWRIGHT_FROM=/home/VUONGPQ/.npm/_npx/e41f203b7505f1fb`), không thêm thư viện.

**Spec:** `docs/superpowers/specs/2026-12-01-vuong-design-decision-pages-design.md` (đọc cùng kế hoạch này; ràng buộc). Spec cũ liên quan: `docs/superpowers/specs/2026-11-30-vuong-design-ids-review-page-design.md` (bố cục ảnh + thẻ danh sách giữ nguyên).

## Global Constraints

- Mã ở `plugins/vuong-design/core/`, test ở `plugins/vuong-design/test/`. Worktree `scratchpad/vd-ids`, nhánh `feat/vuong-design-ids`. Node ≥ 18, ESM `.mjs`, `node:test`, không có phụ thuộc npm.
- Chữ trên trang bằng tiếng Anh như các trang khác của plugin; câu chữ spec đã ghi thì chép đúng (liệt kê trong từng task). Màu theo token `:root` có sẵn, có dark mode.
- Trang chỉ qua server 127.0.0.1; mở dạng file thì khoá nút (`page-lock.mjs`). Không tải gì từ mạng.
- Trang không bao giờ tự chạy `figma.mjs plan --force` hay gửi Figma; chỉ ghi lựa chọn. Không làm mất sửa tay mà không cảnh báo trước.
- Câu trả lời gửi về server giữ nguyên dạng body hiện có của `/ids/check`, `/ids/save` (header `ids-page.mjs`) và `/approve` (thêm khoá, không đổi khoá cũ). Trang duyệt của ds (`approve.mjs` không `--figma`) giữ ô tick như cũ.
- Fixture, ví dụ chỉ dùng dữ liệu giả (`ABC1002`, `test/fixtures/ids-screen.json`, `templates/starter.html`). Bộ chạy thật `scratchpad/real1` chỉ để đọc, không sửa, không chép tên/nội dung vào repo.
- Không ghi tên khách: trước mỗi commit `git diff --cached | grep -E 'WFS|KAP|SAG|3D-AMR|Dialog|SRL_Demo|planora'` phải rỗng (`Dialog` là chữ nhạy: dùng `dialog`/`gate` chữ thường trong mã mới).
- Commit: `feat(vuong-design): ...` / `fix(vuong-design): ...`, thân kết thúc bằng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Không bao giờ `git add .superpowers/`. Commit trong worktree chạy ngoài sandbox (`.git/worktrees` chỉ đọc); Chromium cũng vậy.
- Trước mỗi commit: `cd plugins/vuong-design && node --test test/*.test.mjs` (có `VD_PLAYWRIGHT_FROM`) ra 0 fail.
- Mỗi task đổi hành vi thì sửa luôn khối chú thích đầu file (giao diện) của file đó. README / SKILL.md ở Task 7; `plugin.json` lên `0.7.0` ở Task 7.

## Review Focus

1. **Node thêm tay vừa nằm trong `rep.gone` vừa trong `rep.figmaGone`** (S5-DI-05 của lần chạy thật) → đúng một thẻ `handGone` "Deleted in Figma", không thêm thẻ "Gone from the HTML"; trả lời Retire → sổ `deleted`, rồi `next.mjs` cho bước ids [x]. Test ở Task 1 và Task 3.
2. **Chọn "Decide later" cho mọi câu rồi Submit** → không hiện hộp báo thiếu (đã chọn rõ), lưu được (ID đề xuất thành official), trang báo "S5 still has 1 open question". Test ở Task 4.
3. **Gửi thẳng `/approve` với một màn vừa Rebuild vừa Keep** (bỏ qua JS trang) → 400, không ghi allowlist lẫn `rebuild.json`. Test ở Task 5.
4. **Trang duyệt của ds (không phải Figma)** → vẫn ô tick, vẫn "Tick at least one item first.", không có radio. Test ở Task 5.
5. **`rebuild.json` cũ**: check chạy lại sau đó (report mới hơn), hoặc đã có `used` → `next.mjs` không in `--force` nữa. Test ở Task 6.

---

## Cấu trúc file

| File | Trách nhiệm |
|---|---|
| `core/ids-page.mjs` (sửa) | thẻ radio, `handGone`, câu hỏi trong `section.scr`, mục lục, dòng trạng thái màn, tiêu đề màn dính (sticky), hộp báo thiếu, `openQuestions(...)` |
| `core/answer.mjs` (sửa) | `/ids/save` trả `open`, `next`; log khi còn câu mở |
| `core/export.mjs` (sửa) | `handWaiting(...)` tách khỏi `blocker` |
| `core/next.mjs` (sửa) | bước ids dùng `handWaiting`; bước figma-approve đọc `rebuild.json` |
| `core/report-html.mjs` (sửa) | chế độ Figma: 3 radio mỗi điểm lệch, cảnh báo dựng lại, hộp báo thiếu / xung đột |
| `core/approve.mjs` (sửa) | body `rebuild`, `mergeRebuild(...)`, ghi `rebuild.json`, `GET /rebuild-info`, reply có `next` |
| `core/figma.mjs` (sửa) | export `forceLost`; `plan` đánh dấu `rebuild.json` `used` |
| test: `ids-page.test.mjs`, `approve.test.mjs`, `report-html.test.mjs`, `project.test.mjs`, `figma-ids.test.mjs` | test |
| `README.md`, `skills/design-pipeline/SKILL.md`, `.claude-plugin/plugin.json` | tài liệu, 0.7.0 |

---

### Task 1: Trang ID: câu hỏi là radio có trạng thái; thẻ "Deleted in Figma" cho node thêm tay

**Files:**
- Modify: `plugins/vuong-design/core/ids-page.mjs` (`ans`, `card`, `screenQuestions` nhánh gone ~dòng 177-185, `componentQuestions`, JS: `setAns`, `screenAnswers`, `cmpAnswers`, `stateOf`, `restore`, wiring `div.q button.ans`)
- Test: `plugins/vuong-design/test/ids-page.test.mjs`

**Interfaces:**
- Produces (HTML): mỗi câu hỏi vẫn là `div.q[data-screen][data-kind][data-key]` (giữ cấu trúc test `qs()`), nhưng các phương án là `<label class="opt"><input type="radio" name="q<n>" value="<giá trị>"> <span>nhãn</span><span class="cons">hậu quả</span></label>` (`n` chạy trên cả trang, duy nhất). Bỏ `button.ans`. Thẻ có `span.qstate`: "Not answered" (lớp thẻ `open`, viền `--warn`) / "Answered: <nhãn>" (lớp `answered`, viền `--ok`). Chọn lại được (đổi radio).
- Produces: phương án chờ `value="wait"`, nhãn **"Decide later: the ID waits"**, có ở các loại mà bỏ trống nghĩa là chờ: `match`, `gone`, `figmaGone`, `handGone`, `pick`, `cmatch`, `cgone`. Không có ở `hand`, `handCopy`, `rowAdded` (bỏ trống ở đó = giữ, ID thành official khi Submit, như hiện nay; ghi rõ trong `p.small` của thẻ). `wait` không gửi gì trong body.
- Produces: loại mới `handGone`: node có `origin === 'figma'`, còn sống, nằm trong `rep.gone` (có hoặc không trong `rep.figmaGone`). Tiêu đề **"Deleted in Figma"**, thân **"<ID> was added by hand in Figma and is now deleted there."**, phương án `retire` **"Retire its ID: the node is gone for good; the ID is never given again"** / `wait` **"Keep it waiting: I will put the node back in Figma"**. JS: `retire` → `a.deleted.push(key)` (approve nhận origin figma). Nhánh `gone` giữ cho origin html; `figmaGone` giữ điều kiện cũ.
- Produces: `figmaGone` và `gone` có thêm câu hậu quả ở phương án Retire (spec: "mỗi phương án ghi hậu quả"); câu chữ cụ thể do người làm chọn (spec §6).
- JS: hàm `chosen(q) -> input | null` thay cho `q.querySelector('button.ans.on')` ở mọi chỗ; `setAns(q, input|null)` cập nhật `qstate` và lớp. Bản nháp trong `sessionStorage` (`vd-ids-unsaved`) lưu `value` của radio đã chọn như trước.

- [ ] **Step 1: Sửa test HTML** `page: every kind of question appears…`: thay kiểm `button.ans` bằng `input[type=radio]`; mỗi thẻ có `span.qstate` "Not answered"; các loại `match, gone, figmaGone, pick, cmatch, cgone` có radio `value="wait"` với nhãn "Decide later: the ID waits"; `hand, handCopy, rowAdded` không có. Thêm `'handGone'` vào `KINDS` của test.
- [ ] **Step 2: Test mới** `page: a node added by hand and deleted in Figma is "Deleted in Figma", never "Gone from the HTML"`: dựng như test "every kind" một entry `{ id: 'ABC1002-TO-09', origin: 'figma', status: 'official', node: null, figma: '1:2' }`, `rep.gone` và `rep.figmaGone` cùng chứa nó → đúng 1 thẻ có `data-key="ABC1002-TO-09"`, `data-kind="handGone"`; chứa "was added by hand in Figma and is now deleted there."; không chứa "Gone from the HTML" trong thẻ đó; hai radio `retire`, `wait`. `applyIdsAnswers(ledger, { screens: { ABC1002: { deleted: ['ABC1002-TO-09'] } } })` → entry `status 'deleted'`.
- [ ] **Step 3: Sửa các test trình duyệt hiện có** (8 chỗ dùng `button.ans`): bấm `label.opt` / `input[value=…]` thay cho nút; thêm vào test trình duyệt đầu tiên: chọn một phương án → thẻ có lớp `answered`, `span.qstate` "Answered: …"; chọn `wait` → body gửi `/ids/check` không có khoá của câu đó (chặn `page.route` hoặc đọc preview); tải lại khi chưa lưu → radio được khôi phục.
- [ ] **Step 4: Chạy, thấy fail**: `node --test test/ids-page.test.mjs`.
- [ ] **Step 5: Làm** theo Interfaces.
- [ ] **Step 6: Chạy cả thư mục, 0 fail. Commit** `fix(vuong-design): ID page: answers are radio choices with a state; a node added by hand and deleted in Figma is "Deleted in Figma"`.

### Task 2: Trang ID: câu hỏi trong màn của nó, mục lục, trạng thái màn, Submit luôn trong tầm nhìn, báo câu chưa trả lời

**Files:**
- Modify: `plugins/vuong-design/core/ids-page.mjs` (`idsPage`, `screenBlock`, CSS, JS `qsOf`, `count`, `doSave`)
- Test: `plugins/vuong-design/test/ids-page.test.mjs`

**Interfaces:**
- Consumes: thẻ radio của Task 1.
- Produces (HTML):
  - câu hỏi của một màn nằm trong `section.scr[data-screen]` của màn đó, trong `div.qs` ngay dưới `h2` (trước `div.cols`); `qsOf(code)` tìm trong `section.scr`, câu component trong `section#todo`.
  - `section#todo` thành mục lục "Needs your decision (n)": mỗi màn có câu một dòng `p.toc[data-screen]` **"S5: 1 question not answered → Go to"** (`a.goto` href `#q-<n>` tới thẻ chưa trả lời đầu tiên; mỗi `div.q` có `id="q-<n>"`). Dòng cập nhật khi trả lời; hết thì "S5: all answered". Nhóm component giữ nguyên trong `#todo` (thẻ + `button.save-cmp`). Không có câu: `p.none` "Nothing to decide." như cũ.
  - `h2 span.count` thành `span.left`: **"N to answer"** (lớp `todo`, màu `--warn`) hoặc **"Nothing left"** (lớp `done`, màu `--ok`); bấm `span.left.todo` → cuộn tới câu chưa trả lời đầu tiên của màn và focus radio đầu.
  - "Không phải cuộn đi để Submit" (yêu cầu thêm của người dùng): `section.scr > h2` (chứa Preview / Submit <S>) `position: sticky` bên trong section, `top` = chiều cao `#bar` (biến CSS `--bar-h` do JS đặt từ `#bar.offsetHeight`, mặc định 48px), nền `--bg`, `z-index` dưới `#bar`; `#bar` (Submit all) vẫn sticky top. Dưới 720 px vẫn không cuộn ngang.
- Produces (JS): `missing(scope) -> [{ screen | null, key, q }]` = thẻ trong phạm vi Submit chưa chọn radio (`wait` tính là đã chọn). `doSave(b, scope)`: có `missing` → không gửi; hiện `div#gate` (trong `#bar`, `role="alertdialog"`) mỗi màn một dòng **"1 question not answered on S5: S5-DI-05 → Go to"** (nhiều key: nối bằng ", "; `→ Go to` là liên kết tới thẻ) và hai nút `button#gate-anyway` **"Submit the answered ones anyway"** / `button#gate-back` **"Go back"** (Go back: đóng hộp, cuộn tới thẻ đầu, không gửi). "Anyway" → luồng lưu như hiện nay (gồm hộp xác nhận bỏ ID official).

- [ ] **Step 1: Test HTML** `page: questions sit in their screen; the top box lists what is left per screen with a link`: fixture hai màn (nhân bản `ABC1002` thành `ABC1003` như test "unsaved answers" đang làm) với câu hỏi ở màn hai → mọi `div.q[data-screen="ABC1003"]` nằm giữa `<section class="scr" data-screen="ABC1003"` và `</section>` của nó; `#todo` có `p.toc[data-screen="ABC1003"]` chứa "question not answered" và `href="#q-`; mọi `id="q-…"` duy nhất; màn không có câu: `span.left.done` "Nothing left"; câu component vẫn trong `#todo`.
- [ ] **Step 2: Test trình duyệt** `browser: an unanswered question stops Submit with Go to; anyway saves the answered ones; the Submit of a screen stays in view while answering its last card`:
  - Submit màn có 2 câu, trả lời 1 → `#gate` hiện, chứa "1 question not answered on ABC1003" và key; sổ không đổi byte nào; "Go back" → hộp đóng, thẻ chưa trả lời trong viewport; Submit lại → "Submit the answered ones anyway" → sổ có câu đã trả lời.
  - Submit all với câu chưa trả lời ở hai màn → `#gate` có hai dòng.
  - Khung 1280×800: cuộn tới thẻ câu hỏi cuối của màn cuối (`scrollIntoView`), chọn một phương án → `getBoundingClientRect()` của `section.scr:last-of-type button.save` có `top >= 0` và `bottom <= innerHeight`, không cuộn thêm; `#save` (Submit all) cũng trong viewport.
  - Bấm `span.left.todo` → thẻ chưa trả lời đầu tiên của màn trong viewport.
  - Khung 400 px: `scrollWidth <= 400`.
- [ ] **Step 3: Chạy, thấy fail; làm; chạy cả thư mục, 0 fail.**
- [ ] **Step 4: Commit** `feat(vuong-design): ID page: questions in their screen, what is left per screen, Submit stays in view and never skips an open question unasked`.

### Task 3: Điều kiện chờ chung cho bước ids (`handWaiting`)

**Files:**
- Modify: `plugins/vuong-design/core/export.mjs` (`blocker`, ~dòng 410-420), `plugins/vuong-design/core/next.mjs` (`idsState` ~dòng 77-98, header bước ids)
- Test: `plugins/vuong-design/test/project.test.mjs`, `plugins/vuong-design/test/export.test.mjs` (test blocker sẵn có phải còn pass)

**Interfaces:**
- Produces: `handWaiting({ ledger, hands, handOk }) -> [string]` (export từ `export.mjs`): đúng vòng lặp `handWait` hiện có trong `blocker` (`handCounts(classifyScan(h, L))`, tổng `added + copies + deleted + moved + unclear`, chuỗi `"<k> (<t>)"`). `blocker` gọi nó, thông điệp giữ nguyên.
- Produces (`idsState`): sau `wait` (idsWaiting) và trước `done`: nếu có `p.figma.out` → `hands` = hand đã đọc; `handOk` = của `exportContext(p.figma.out, idsDir, p.out)` khi `state.json` có, ngược lại `() => true` (lỗi đọc → coi như `() => true`). `handWaiting` khác rỗng → `{ state: 'wait', wait: [...], note: 'hand edits found by the last scan wait for an answer: S5 (1)' }`. Nhánh `wait` trong `nextSteps` (dòng ~200) đã in `answer.mjs --ids`, giữ nguyên.

- [ ] **Step 1: Test** trong `project.test.mjs`, `next (ids): a node added by hand and deleted in Figma keeps the ids step open until it is answered`: dựng theo test "a hand edit goes back through ids" (~dòng 397): sổ có entry `origin 'figma'`, `status 'official'`, `node null`, `figma '1:432'`; `hand-<S>.json` của lần quét không còn node `1:432` (counts deleted 1); `ids.mjs` chạy ra 0 file thay đổi → `nextSteps(p).steps` bước `ids` có `done: false`, `next.id === 'ids'`, `next.cmd` chứa `answer.mjs` và `--ids`, note chứa "wait for an answer". Sau `applyIdsAnswers` với `deleted: [ID]` và `saveIdsLedger` → bước ids `done: true`.
- [ ] **Step 2: Test** `handWaiting` trực tiếp: hai hand file, một `handOk` false → chỉ file kia được đếm.
- [ ] **Step 3: Chạy, thấy fail; làm; chạy cả thư mục, 0 fail** (test `export.test.mjs` về blocker không đổi).
- [ ] **Step 4: Đo** thời gian `nextSteps` trên bộ 20 màn trước/sau (controller đưa đường dẫn); ghi số ms vào báo cáo task.
- [ ] **Step 5: Commit** `fix(vuong-design): next: the ids step waits while the last scan has hand edits with no answer (same check as export)`.

### Task 4: `/ids/save` nói còn bao nhiêu câu mở và bước kế; không bao giờ im lặng

**Files:**
- Modify: `plugins/vuong-design/core/ids-page.mjs` (export `openQuestions`; JS `go()` sau lưu, khôi phục sau tải lại), `plugins/vuong-design/core/answer.mjs` (nhánh `/ids/save` ~dòng 245-262; header `--ids`)
- Test: `plugins/vuong-design/test/ids-page.test.mjs`

**Interfaces:**
- Consumes: `screenQuestions`, `componentQuestions` (Task 1-2); `nextSteps` (`next.mjs`, gồm Task 3).
- Produces: `openQuestions({ ledger, report, hand }) -> { screens: { [code]: [key] }, components: [key] }` (export từ `ids-page.mjs`): key của mọi thẻ trang sẽ hiện với sổ này (dùng đúng hàm dựng thẻ, không tính lại riêng).
- Produces: reply `/ids/save` = `{ saved, rerun, rerunError?, open: { screens: { [code]: n }, components: n }, next: { id, why, cmd } | null }`: `open` tính trên sổ đọc lại sau lưu (và sau lượt ids chạy lại), `report` = `ids-report.json`, `hand` = hand file đọc lại; `next` = `nextSteps(idsProject).next` khi server có `idsProject` (có `--project`), ngược lại `null`.
- Produces (log): `saved N ledger file(s) into <dir>` thêm `; <k> question(s) still open (S5: 1)` khi còn câu mở.
- Produces (trang): sau lưu, thông điệp lưu vào `sessionStorage` khoá `vd-ids-after` (try/catch), hiện lại ở `#msg` sau tải lại:
  - `saved.length === 0` → **"Nothing saved: 1 question still open"** (số = tổng câu mở của phạm vi đã Submit); không tải lại.
  - hết câu mở → **"All answered. Next: <next.why>"** + dòng lệnh `<next.cmd>` (khi `next` null: "All answered.").
  - còn → mỗi màn **"S5 still has 1 open question"** (nối "; ").

- [ ] **Step 1: Test server** `server: /ids/save says how many questions are still open and the next step; nothing saved is said`:
  - lưu một màn có câu `gone` trả lời `wait` (không gửi khoá) → reply `open.screens.ABC1002 >= 1`, `next === null` (server không project);
  - server khởi với `idsProject` (dựng project giả như `project.test.mjs`) → `next.id` là chuỗi, `next.cmd` là chuỗi;
  - lưu lại cùng body lần hai (không đổi gì) → `saved.length === 0`, reply vẫn có `open`; log chứa "question(s) still open".
- [ ] **Step 2: Test `openQuestions`**: trên fixture "every kind" → số key mỗi màn bằng số `div.q[data-screen]` của `idsPage` cùng đầu vào; component bằng số `div.q` không `data-screen`.
- [ ] **Step 3: Test trình duyệt** `browser: after Submit the page says what is next or what is still open`: chọn `wait` cho mọi câu của màn, Submit → không có `#gate` (Review Focus 2), sau tải lại `#msg` chứa "still has 1 open question"; trả lời hết, Submit → "All answered."; Submit lại không đổi gì → "Nothing saved:".
- [ ] **Step 4: Chạy, thấy fail; làm; chạy cả thư mục, 0 fail.**
- [ ] **Step 5: Commit** `feat(vuong-design): ID page: after Submit say what is still open and the next step; nothing saved is never silent`.

### Task 5: Trang duyệt kết quả Figma: Keep / Rebuild from the HTML / I will fix it in Figma

**Files:**
- Modify: `plugins/vuong-design/core/report-html.mjs` (`approveBox` ~261, `APPROVE_JS` ~484, `APPROVE_BAR`, `renderReportHtml`, CSS), `plugins/vuong-design/core/approve.mjs` (`mergeApprovals`, POST `/approve`, `GET /rebuild-info`, `main`), `plugins/vuong-design/core/figma.mjs` (export `forceLost`)
- Test: `plugins/vuong-design/test/approve.test.mjs`, `plugins/vuong-design/test/report-html.test.mjs`

**Interfaces:**
- Produces (chế độ): `renderReportHtml` bật chế độ Figma khi `screens.some((v) => v.figma)`; chỉ khi đó `approveBox` vẽ radio. Trang ds giữ ô tick, nút bulk, "Tick at least one item first." nguyên vẹn.
- Produces (HTML, chế độ Figma): `div.approve[data-anchor][data-screen]…` (giữ thuộc tính cũ) chứa 3 `label.opt > input[type=radio][name=ap-<anchor>]`: `value="keep"` **"Keep the Figma version"**, `value="rebuild"` **"Rebuild from the HTML"** với `p.rebuild-warn` (ẩn tới khi chọn) **"Rebuilds the whole screen <S>: every hand edit on it is lost, also the official IDs of nodes added by hand (<IDs>)"** (phần "also …" chỉ khi danh sách IDs khác rỗng, điền từ `GET /rebuild-info`), `value="fix"` **"I will fix it in Figma"**; ô lý do giữ cho `keep`. `span.qstate` "Not answered" / "Answered: …" như trang ID. Nút bulk đổi nhãn thành chọn `keep` cho các điểm nhỏ; "Clear ticks" xoá lựa chọn.
- Produces (JS, chế độ Figma): Submit hợp lệ khi mọi `div.approve[data-anchor]` chưa lưu có một lựa chọn; thiếu → `div#ap-gate` "N findings not answered on S1: <node> → Go to" (liên kết tới item) và không gửi. Xung đột (cùng màn có `rebuild` và `keep`, tính cả repeat theo màn của repeat) → **"S1: rebuilding the screen drops the kept edit on <node>"**, không gửi. Repeat (`.item.repeat[data-of]`) theo lựa chọn của bản gốc: `keep` → mục allowlist như nay; `rebuild` → thêm màn của repeat vào danh sách dựng lại. Lựa chọn lưu trong `localStorage` khoá `vd-approve:` như cũ (giá trị `{ v: 'keep'|'rebuild'|'fix', r }`).
- Produces (body): `POST /approve` `{ approve: [...], rebuild?: { screens: [raw screen id], components: [] }, fix?: n }`.
- Produces: `mergeRebuild({ report, approve, rebuild }) -> { rebuild: { screens, components } | null, errors }` (export từ `approve.mjs`): màn phải là `summary.screen` của một màn `report.json`; một màn có trong cả `rebuild.screens` lẫn `approve[].screen` → lỗi `"<S>: rebuilding the screen drops the kept edit on <node>"`. `components` nhận mảng tên, kiểm là chuỗi (trang hiện không gửi component nào: điểm lệch component không có ô duyệt trong report).
- Produces: `mergeApprovals({ ..., allowEmpty = false })`: `allowEmpty` true thì `approve: []` hợp lệ (saved 0, không ghi file allowlist, không `.bak`). Server truyền `allowEmpty` khi report là Figma (`figmaReal`) hoặc body có `rebuild` / `fix`.
- Produces (server): lỗi ở bất kỳ phần nào → 400, không ghi gì. Có `rebuild` khác rỗng → ghi `<dir>/rebuild.json` = `{ v: 1, screens, components, at: ISO }` (thay file cũ; tạm `.tmp` rồi rename). Reply `{ saved, total, path, backup, rebuild: <đường dẫn> | null, fix, next }`, `next` = `nextSteps(project).next` khi `main` có `--project`, ngược lại `null`. Trang hiện: **"Saved … Next: <next.why>"** + lệnh; chỉ có fix → "Nothing saved: you will fix N in Figma. Next: …".
- Produces: `GET /rebuild-info` → `{ lost: { [raw screen id]: [ID] } }` từ `forceLost([...screens], idsDir)` (`figma.mjs`, nay export; `idsDir` = `resolve(dir, state.idsDir)` từ `<dir>/state.json`, không có → `{ lost: {} }`).

- [ ] **Step 1: Test HTML** trong `approve.test.mjs`: `report.html of a Figma check: three choices per finding with the rebuild warning; the ds report keeps the checkboxes` — view có `figma` → mỗi `div.approve[data-anchor]` có 3 radio `keep|rebuild|fix`, có "Rebuilds the whole screen", không có `class="ap"`; view không `figma` → như test R90 cũ (`input.ap`, chuỗi "Tick at least one item first." trong script), không có `type="radio"` (Review Focus 4).
- [ ] **Step 2: Test thuần** `mergeRebuild: a screen of the report only; rebuild and keep on one screen is refused with the node named`.
- [ ] **Step 3: Test server** `server (figma report): rebuild-only and fix-only submits are accepted; rebuild.json written; a conflict writes nothing; /rebuild-info names the hand IDs`:
  - `{ approve: [], rebuild: { screens: ['S1'], components: [] } }` → 200, `rebuild.json` có `v 1`, `screens ['S1']`, `at`; allowlist không đổi byte, không có `.bak`;
  - `{ approve: [], fix: 2 }` → 200, `saved 0`, không file nào mới;
  - `{ approve: [item S1], rebuild: { screens: ['S1'] } }` → 400 chứa "drops the kept edit", allowlist và `rebuild.json` không đổi (Review Focus 3);
  - `GET /rebuild-info` với `state.json` `idsDir` trỏ sổ giả có entry origin figma official trên S1 → `lost.S1` chứa ID đó.
- [ ] **Step 4: Test trình duyệt** (`skipBrowser` như `ids-page.test.mjs`) `browser: Figma approve page: Submit needs a choice per finding; rebuild warns; a conflict is named`: 2 điểm lệch cùng màn: Submit không chọn → `#ap-gate` có "not answered"; chọn rebuild → `p.rebuild-warn` hiện; chọn keep cho điểm kia → Submit báo "rebuilding the screen drops the kept edit on"; đổi thành fix → Submit gửi, `rebuild.json` có màn.
- [ ] **Step 5: Chạy, thấy fail; làm; chạy cả thư mục, 0 fail.**
- [ ] **Step 6: Commit** `feat(vuong-design): Figma approve page: keep, rebuild from the HTML or fix in Figma per finding; rebuild.json`.

### Task 6: `next.mjs` in `plan --force` từ `rebuild.json`; `plan` đánh dấu đã dùng

**Files:**
- Modify: `plugins/vuong-design/core/next.mjs` (bước figma-approve ~265-277, header), `plugins/vuong-design/core/figma.mjs` (`plan`, sau khi ghi `force-lost.json` ~dòng 464-470; header dòng 5-67)
- Test: `plugins/vuong-design/test/project.test.mjs`, `plugins/vuong-design/test/figma-ids.test.mjs`

**Interfaces:**
- Consumes: `<F>/rebuild.json` của Task 5 (`F` = `<figma out>/figma`).
- Produces (next): trong nhánh `fg.failing`, trước bước approve thường: `rebuild.json` đọc được, không có `used`, `mtime(rebuild.json) > mtime(report.json)` → `step('figma-approve', false, 'rebuild chosen on the approve page: S1, S2', fig(\`plan --ds … --out …${idsArg} --force S1 --force S2 --force cmp:<c>\`), 'rebuild S1, S2 from the HTML as chosen (their hand edits are lost); then send')`. Còn lại (chỉ fix / keep) → như hiện nay (approve, hoặc chụp lại + quét + check qua các bước figma-shots / figma-scan / figma-check vốn có).
- Produces (figma.mjs `plan`): khi `<F>/rebuild.json` có, chưa `used`, và mọi màn của nó nằm trong `force` và mọi component `c` có `cmp:<c>` trong `force` → ghi lại file với `used: ISO` (giữ các khoá khác). Thiếu một phần → không đánh dấu, cảnh báo `rebuild.json also asks for <S> (not in --force)`.

- [ ] **Step 1: Test next** `next (figma): a rebuild chosen on the approve page prints plan --force for those screens; a later check or a used file does not`: dựng theo test R101 (~dòng 211): report Figma fail S1; ghi `rebuild.json` mới hơn report → `next.cmd` chứa `plan` và `--force S1`, không chứa `approve.mjs`; `used` có → `next.cmd` là approve như cũ; report mới hơn rebuild.json → như cũ (Review Focus 5); `components: ['row']` → `--force cmp:row`.
- [ ] **Step 2: Test figma** trong `figma-ids.test.mjs` (theo test `plan --force … names the IDs that will be lost`): `rebuild.json { screens: ['<màn>'] }` + `plan --force <màn>` → file có `used`; `plan` không `--force` → file không đổi byte, log có "also asks for".
- [ ] **Step 3: Chạy, thấy fail; làm; chạy cả thư mục, 0 fail.**
- [ ] **Step 4: Commit** `feat(vuong-design): next prints plan --force for the screens chosen to rebuild; plan marks rebuild.json used`.

### Task 7: Tài liệu, phiên bản 0.7.0, chạy thật

**Files:**
- Modify: `plugins/vuong-design/README.md` (mục ID review page; mục approve.mjs; mục next.mjs bước ids và figma-approve; `rebuild.json` trong danh sách file), `plugins/vuong-design/skills/design-pipeline/SKILL.md` (bước ids và figma-approve: lời nhắn cho người dùng nêu ba lựa chọn và việc Submit báo câu chưa trả lời), `plugins/vuong-design/.claude-plugin/plugin.json` (`0.7.0`)

- [ ] **Step 1: Viết README / SKILL.md** theo hành vi mới; sửa các hàng bảng có liên quan (không thêm mục ngoài hành vi đã làm).
- [ ] **Step 2: Đo** trên bộ 20 màn: kích thước HTML và thời gian `GET /ids` trước/sau (ms, KB), thời gian `/ids/save` thêm do `openQuestions` + `nextSteps`. Ghi cạnh số đo cũ trong README.
- [ ] **Step 3: Chạy thật** (controller làm cùng người dùng, dự án thử `templates/starter.html`, file Figma thử): xoá trong Figma một node thêm tay đã có ID → quét → `next.mjs` dừng ở ids → trang hiện "Deleted in Figma" trong màn đó, Submit mà chưa trả lời ra hộp báo; Retire → `next.mjs` qua bước ids. Sửa tay một màn → check fail → trang Figma chọn Rebuild → `next.mjs` in `plan --force` → chạy → `rebuild.json` có `used`. Ghi kết quả và số.
- [ ] **Step 4: Bump** `plugin.json` `"version": "0.7.0"`.
- [ ] **Step 5: Grep tên khách trên diff (rỗng); chạy cả thư mục test, 0 fail; commit** `docs(vuong-design): decision pages; 0.7.0`.

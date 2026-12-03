# vuong-test report layout — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Làm lại report HTML của vuong-test thành một trang chia khối rõ (nav, tổng quan, cần xử lý, thẻ theo case có evidence, phụ lục gập), có lý do cho case NOT RUN.

**Architecture:** `render-html.mjs` vẫn đọc `results.json` (schema không đổi) và in một file HTML tự chứa. Logic thuần (lý do NOT RUN, kết luận run) tách sang `core/report-parts.mjs` để test riêng; `render-html.mjs` chỉ ghép HTML; `report-style.mjs` giữ CSS.

**Tech Stack:** Node ≥ 18 ESM, không thư viện ngoài; test bằng `test/selftest.mjs` (hàm `check`, `run`, `section`).

**Spec:** `docs/superpowers/specs/2026-12-03-vuong-test-report-layout-design.md`

## Global Constraints

- `results.json`, `collect.mjs`, cách gắn ảnh không đổi.
- Không thêm thư viện; HTML vẫn là 1 file tự chứa, ảnh nhúng base64 (`img()` hiện có).
- `border-radius` luôn 0; giữ màu theo token `page-tokens.mjs` (sáng/tối).
- Không có tab; phụ lục gập bằng `<details>`, mặc định đóng.
- Không ghi tên khách/dự án thật vào repo (fixture dùng tên chung).
- Kiểm tra vừa đủ: chạy selftest phần `render-html` / `triage` + dựng lại một trang mẫu; không chạy script trình duyệt.
- Commit chỉ khi user cho phép.

## Review Focus

1. `R.cases` rỗng hoặc mọi case NOT RUN → kết luận không được ghi PASS (là INCOMPLETE).
2. Test mang tag trùng nhiều case, hoặc tag không có trong cases.md → test xuất hiện trong thẻ mọi case liên quan / nhóm "không gắn case", không mất, không lặp trong cùng thẻ.
3. File ảnh trong `shots` không tồn tại → thẻ vẫn render (dòng "missing screenshot"), không làm hỏng trang; không tính là có evidence.
4. ID case hoặc tên test chứa `<`, `"`, `&` → được escape trong `id="…"`, `href` và nội dung.
5. Lỗi dài / request-response dài → nằm trong khối cuộn hoặc gập, không làm giãn trang.

---

### Task 1: Helper thuần `notRunReason`, `runVerdict`

**Files:**
- Create: `plugins/vuong-test/core/report-parts.mjs`
- Test: `plugins/vuong-test/test/selftest.mjs` (section mới `report-parts`, đặt ngay trước section `render-html`)

**Interfaces:**
- Produces:
  - `notRunReason(c: {id,layer,status,tests}, cases: Case[]) -> string`
    - Nếu không case nào cùng `layer` có test → `Layer <layer> chưa có kết quả nào được nạp (thêm <flag>)`; flag theo layer: `e2e` → `--e2e-json / --e2e-dir`, `ut` → `--jest-json / --jest-dir / --junit`, `api` → `--api-json / --api-dir`, layer khác → `kết quả của layer này`.
    - Ngược lại → `Layer <layer> đã chạy nhưng không có test mang tag <id>`.
  - `runVerdict(cases: Case[], tests: Test[]) -> "fail" | "incomplete" | "pass"`: `fail` nếu có case failed hoặc test failed; `incomplete` nếu không fail nhưng còn case blocked/notrun hoặc `cases` rỗng; ngược lại `pass`.

- [ ] **Step 1: Viết test lỗi** trong selftest, import `../core/report-parts.mjs` bằng `import()` động như các section khác (xem cách section khác gọi module trực tiếp, nếu không có thì chạy qua `node -e`). Assertion:
  - cases `[ut A (no tests), ut B (1 test passed)]` → `notRunReason(A)` chứa `đã chạy nhưng không có test mang tag A`.
  - cases `[ut A, api B (passed)]` → `notRunReason(A)` chứa `chưa có kết quả nào` và `--jest-json`.
  - `runVerdict([], [])` = `incomplete`; một case failed → `fail`; tất cả passed → `pass`; passed + notrun → `incomplete`.
- [ ] **Step 2: Chạy** `node plugins/vuong-test/test/selftest.mjs` → các check mới FAIL (module chưa có).
- [ ] **Step 3: Implement** hai hàm trên trong `core/report-parts.mjs` (export có tên, không side effect).
- [ ] **Step 4: Chạy lại selftest** → các check mới `ok`.
- [ ] **Step 5: Commit** (khi được phép): `feat(vuong-test): report helpers notRunReason, runVerdict`.

---

### Task 2: Khung trang — nav, Tổng quan, Phụ lục gập, CSS

**Files:**
- Modify: `plugins/vuong-test/core/render-html.mjs` (phần dựng `html`, `metaRows`, `chip`/`row` ở dòng ~199–233)
- Modify: `plugins/vuong-test/core/report-style.mjs`
- Test: `plugins/vuong-test/test/selftest.mjs` (section `render-html`, `triage`, check dòng ~1033 `Manual runs`)

**Interfaces:**
- Consumes: `runVerdict` (Task 1).
- Produces: cấu trúc HTML cố định cho Task 3:
  - `<nav class="topnav">` có 4 link `#overview`, `#attention`, `#cases`, `#appendix`; cố định ở đầu (`position:sticky;top:0`).
  - `<section id="overview">`: dải `<div class="verdict verdict-{fail|incomplete|pass}">` (chữ `FAIL` / `INCOMPLETE` / `PASS`, kèm "N/M case pass · K test · T s"), rồi `.stats`; bảng meta nằm trong `<details class="meta-box"><summary>Thông tin run</summary>…</details>`; `warnings` giữ nguyên.
  - Chip fail gộp một: `<N> fail` và, khi N>0, nhãn con `(<N-reviewed> not reviewed)` trong cùng chip; chip trỏ `#failed`.
  - Chip "tests passed/failed/skipped" trỏ `#cases` (không còn `#tests`).
  - `<section id="appendix">`: một `<details>` cho mỗi mục Not covered (`id="not-covered"`), Spec vs code (`id="diff"`), Data created (`id="data"`), Coverage, Run notes; các mục có dữ liệu cần xử lý (diff reproduced, data left/needs-be) có dấu `●` ở summary.
  - Chỗ chèn: `<!--ATTENTION-->` và `<!--CASES-->` do Task 3 thay bằng nội dung.

- [ ] **Step 1: Sửa test** (cập nhật có chủ đích, vì hành vi đổi theo spec):
  - Check "summary rows labelled…": giữ `stat-row`, đổi chip kỳ vọng thành `1 fail` kèm `not reviewed`; link `#cases` thay `<h2 id="cases">` bằng `id="cases"`.
  - Check triage dòng ~1197: bỏ `/1 fail not reviewed/` và `/reviewed 1 \/ not reviewed 1/`, thay bằng `/1 fail[\s\S]{0,80}1 not reviewed/`.
  - Thêm check: html có `class="topnav"` với 4 link; `class="verdict verdict-fail"` ở fixture có case fail; `verdict-pass` ở `W2` (ok, không fail) hoặc `verdict-incomplete` nếu còn notrun — ghi đúng theo fixture; `<details class="meta-box">` chứa `Scope`; các id `not-covered`, `diff`, `data` nằm trong `id="appendix"`.
  - Check dòng ~1033 `Manual runs</td><td>filled.xlsx (Lan)` vẫn phải khớp (bảng meta giữ nguyên định dạng dòng).
- [ ] **Step 2: Chạy selftest** → các check đã sửa/mới FAIL.
- [ ] **Step 3: Implement** khung trên: trích phần dựng tổng quan/phụ lục thành các hàm cục bộ trong `render-html.mjs`; CSS mới trong `report-style.mjs`: `.topnav`, `.verdict-*` (dùng `--pass/--fail/--warn`), `.meta-box`, khối `section` có nền/viền riêng, nội dung giới hạn `max-width` ~1200px canh giữa, cỡ chữ gốc 14px. Chọn màu/độ rộng theo token sẵn có.
- [ ] **Step 4: Chạy selftest** → section `render-html` và `triage` `ok` (riêng các check về bảng test/Needs attention sẽ sửa ở Task 3, nên chưa chạy hết).
- [ ] **Step 5: Commit**: `feat(vuong-test): report skeleton — nav, verdict, collapsible appendix`.

---

### Task 3: Thẻ case + Cần xử lý + bỏ bảng Test results

**Files:**
- Modify: `plugins/vuong-test/core/render-html.mjs` (thay `caseTable`, `attention`, `testHead/testRows`, bảng "Test results")
- Modify: `plugins/vuong-test/core/report-style.mjs`
- Test: `plugins/vuong-test/test/selftest.mjs`

**Interfaces:**
- Consumes: `notRunReason` (Task 1); chỗ chèn `<!--ATTENTION-->`, `<!--CASES-->` (Task 2); `testCells`/`apiCell`/`shotsCell`/`triageHtml`/`img` hiện có (tái dùng nội dung, bỏ bố cục bảng).
- Produces:
  - `caseCard(c: CaseWithStatus) -> string`: `<article class="case {status}" id="c-<escaped id>">` gồm: đầu thẻ (ID, nhãn trạng thái `LABEL[status]`, layer, flow), Expected, Source, rồi từng test (`<div class="test" id="t-N">`: tên, note, guard/writes, lỗi `.err`, API calls, evidence). Evidence là lưới ảnh `.shots` rộng ~320px/ảnh, ảnh end/fail/error xếp trước (giữ `key()` hiện có). Case layer `e2e`, status khác `notrun`, không test nào có ảnh còn tồn tại → nhãn `<span class="noev">thiếu evidence</span>`. Case NOT RUN: hiện `notRunReason`.
  - `<section id="attention">`: thẻ của case failed (nhóm `id="failed"`, tiêu đề có "reviewed X / not reviewed Y"), blocked (`id="blocked"`), NOT RUN nhóm theo layer (`id="notrun"`, mỗi nhóm một dòng lý do từ `notRunReason`). Mỗi mục là link `#c-<id>` + tóm tắt một dòng (không lặp toàn bộ thẻ): failed hiển thị lỗi đầu tiên.
  - `<section id="cases">`: mọi case theo thứ tự cases.md, mỗi case một `caseCard`; test không gắn case (untagged/unknownTag) trong `<h3>Test không gắn case</h3>` cuối mục, dùng cùng khối `.test`.
  - Không còn `<h2 id="tests">`, `table.tests`, cột `Error (expected / actual)`.

- [ ] **Step 1: Sửa/ thêm test**:
  - Thay các check `row("P-001")` … `row("N-001")` (regex `<tr…><td><b>ID</b>`) bằng helper `card(id)` lấy `<article class="case …" id="c-ID">…</article>`; kỳ vọng nhãn `✓ PASS`, `✗ FAIL`, `■ BLOCKED`, `○ NOT RUN` như cũ.
  - Thay check "test results as table…" bằng: không có `<th>Error (expected / actual)</th>`; thẻ F-001 chứa `class="err"`.
  - Check NOT RUN: thẻ N-001 chứa `Layer` và (`chưa có kết quả nào` hoặc `đã chạy nhưng không có test mang tag`) theo fixture.
  - Check evidence: fixture e2e pass không có ảnh → thẻ có `thiếu evidence`; fixture có ảnh thật (PNG 1×1 ghi vào tmp, `shots: [path]`) → thẻ có `<img` và không có `thiếu evidence`; ảnh không tồn tại → có `missing screenshot` và vẫn `thiếu evidence`.
  - Check escape (Review Focus 4): case ID `A<1>` → `id="c-A&lt;1&gt;"` xuất hiện, không có `id="c-A<1>"`.
  - Check test không gắn case: fixture có test untagged → xuất hiện dưới `Test không gắn case`; "untagged warning" cũ vẫn khớp.
  - Check Review Focus 1: `R.cases = []` → `verdict-incomplete`.
  - Giữ check `data created…`, `write guard aborted 1`, `1 blocked by guard`, `API calls per test` (`1 call(s)`), `reviewed: <b>…</b>`: nội dung này phải còn trong thẻ/phụ lục.
- [ ] **Step 2: Chạy selftest** → các check đã sửa/mới FAIL.
- [ ] **Step 3: Implement** `caseCard`, `attention`, `cases` section và CSS (`.case`, `.case.failed` viền trái màu `--fail`, `.test`, `.noev`, `.shots` dạng lưới `repeat(auto-fill,minmax(320px,1fr))`, lỗi/req-res `max-height` + cuộn). Bỏ `testHead`, `testRows`, `byFile`, `table.tests` và CSS liên quan; xoá hàm không còn dùng.
- [ ] **Step 4: Chạy toàn bộ** `node plugins/vuong-test/test/selftest.mjs` → không FAIL (các check ngoài report phải không đổi).
- [ ] **Step 5: Commit**: `feat(vuong-test): report case cards with evidence, NOT RUN reasons`.

---

### Task 4: Tài liệu và trang mẫu để duyệt bằng mắt

**Files:**
- Modify: `plugins/vuong-test/skills/vuong-test/SKILL.md` (mục 7, chỗ mô tả báo cáo: `Needs attention`, bảng test → bố cục mới); `plugins/vuong-test/README.md` nếu có nhắc bố cục report (grep `Needs attention`, `Test results`).
- Create (ngoài repo, scratchpad): sample dựng lại từ `cases.md` của sample login với `--shots` chứa vài PNG đặt tên `<ID>.png`.

- [ ] **Step 1:** `grep -rn "Needs attention\|Test results" plugins/vuong-test --include=*.md` → sửa đúng các câu mô tả bố cục cũ; không đổi quy tắc luồng.
- [ ] **Step 2:** Dựng sample: `collect.mjs --cases <cases.md> --e2e-json <e2e-results.json> --shots <dir PNG> --out <results.json>`, rồi `render-html.mjs <results.json> --out <report>`; kiểm bằng `grep` các id `overview/attention/cases/appendix`, `verdict-fail`, `<img`, `chưa có kết quả nào`.
- [ ] **Step 3:** Báo user đường dẫn file `index.html` đầy đủ để mở xem; ghi rõ điều chưa kiểm bằng mắt (độ rộng, màu).
- [ ] **Step 4: Commit** (khi được phép): `docs(vuong-test): describe new report layout`.

---

## Self-review

- Spec coverage: nav/khối (Task 2), dải kết luận + meta gập + chip gộp (2), Cần xử lý + lý do NOT RUN (1, 3), thẻ case + evidence + nhãn thiếu evidence + nhóm không gắn case (3), bỏ bảng Test results (3), phụ lục gập (2), kiểm tra vừa đủ + sample có ảnh (4).
- Quyết định của tôi (cần duyệt cùng spec): 3 mức kết luận `fail/incomplete/pass`; lý do NOT RUN suy ra từ chính `results.json` (không dựa tên stack); chip `fail` gộp kèm `not reviewed`.

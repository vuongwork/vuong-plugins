# vuong-arch (việc 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plugin `vuong-arch` (node S1b): từ `requirements.json` sinh `arch/tech-solution.md`, `arch/adr/ADR-*.md`, `arch/coding-convention.md`, `arch/code.config.json`, và `arch/questions.json` (câu `Q-ARCH-<số>`); kèm sửa hợp đồng và gate để đọc `arch/questions.json`.

**Architecture:** Theo `plugins/vuong-spec`: script Node không thư viện làm phần máy (kiểm input, bảng yêu cầu, brief cho agent, ghép, cấp ID, render, gate); một agent `vuong-arch:writer` (Sonnet) viết một file nháp JSON. Gate gọi bản chép `contracts/` (`trace.mjs`, `ready.mjs`).

**Tech Stack:** Node ≥ 18, `node:test`. Không npm.

**Spec:** bản giao việc 3 `giao-viec-vuong-arch.md` (repo tài liệu, ngoài repo này). Hợp đồng: `docs/contracts.md`.

## Global Constraints

- Không tên khách, dự án, thuật ngữ nghiệp vụ, số liệu mẫu trong plugin, fixture, commit message. Riêng dự án vào qua `arch.config.json`.
- Script không gọi model. Model chỉ viết nháp (agent `vuong-arch:writer`, Sonnet).
- Không mở gói intake. Chỉ đọc `requirements.json` và `arch.config.json`.
- Module nghiệp vụ = đúng ID `requirements.json` `modules`. Được thêm module kỹ thuật.
- Không bịa số: mọi con số trong `tech-solution.md` và ADR có trong văn bản của ID nguồn mục đó trỏ tới.
- Không sửa `plugins/vuong-design`, `plugins/vuong-intake`, `shared/docread`; không đụng `code.txt`, `test.txt`, `stitch_health_tracker_ui_design.zip`. Không commit.

## Quyết định thiết kế (tự quyết, báo lại ở bàn giao)

| # | Điểm | Chọn | Lý do |
|---|---|---|---|
| D1 | Chọn chế độ | Bổ sung khi có `arch/arch.state.json` (file trạng thái script ghi sau lần ghép đạt); không có thì khởi tạo | Thư mục `arch/` có thể có sẵn nhưng rỗng hoặc dở dang (lần chạy hỏng); file trạng thái chỉ có khi đã ghép xong |
| D2 | NFR không cần quyết định kiến trúc | Writer liệt kê ở `nfrNoAdr` kèm lý do. Gate: NFR không ADR mà có trong `nfrNoAdr` là **cảnh báo**, không chặn; NFR không ADR và không có trong `nfrNoAdr` là lỗi | Bản giao việc cấm ADR rỗng và bảo báo số này để xét lại luật; nếu tính là lỗi thì gate không bao giờ đạt |
| D3 | Câu `Q-ARCH-` còn mở | Không chặn gate của `vuong-arch` (câu hỏi là đầu ra để gửi khách); `ready.mjs` chặn module như câu `Q-` | Đúng vai: `ready.mjs` là cổng trước khi code |
| D4 | Số không có nguồn | Gate kiểm mọi số trong đề xuất, ADR, rủi ro: số đó phải có trong văn bản (REQ text, AC, NFR title/target/text, designNote, ràng buộc config) của các ID mục đó trỏ tới, hoặc trong mục profile ở `references/profiles.md` khi mục trỏ `profile`. Không tính số nằm trong ID và số thứ tự đầu dòng | Đo "0 con số không có ID nguồn" bằng chính hàm này |
| D5 | Ghi chú thiết kế (`designNotes`) không có ID | Script đặt mã `DN-<n>` theo thứ tự trong file, chỉ dùng trong `vuong-arch` (không phải ID hợp đồng); writer trỏ được `DN-n` để dẫn số, nhưng mỗi đề xuất vẫn phải có ít nhất 1 REQ hoặc NFR | Ba phép kiểm đòi REQ/NFR; DN chỉ để dẫn số |
| D6 | Ràng buộc khách đã chốt | `arch.config.json` `constraints: [{id: "CST-1", text}]`; writer trỏ được `CST-n` như DN | Riêng dự án vào qua config |
| D7 | Khoá của ID | ADR và câu hỏi có `key` (slug writer đặt). Sổ `arch/arch.ids.json`: key → ID. Chạy lại cùng nháp giữ ID; bổ sung: brief liệt kê key đã có, writer dùng lại key khi sửa | Như sổ ID của `vuong-spec` |
| D8 | ADR `Accepted` | Script không ghi lại file ADR có dòng `Trạng thái: Accepted` (giữ từng byte); nháp sửa ADR đó thì gate báo lỗi, chỉ cho viết ADR mới có `supersedes` | Mục 7 điểm 1 |
| D9 | Khoá thêm trong `code.config.json` | `queue` (`pg`/`redis`), `ci` (`{provider}`: `github-actions`/`gitlab-ci`/`none`), `services` (mảng tên service), `auth` (`{provider, protocol}`); giá trị chưa biết = `null` và phải có câu `Q-ARCH-` trỏ tới hạng mục đó (`item`) | Giá trị theo profile đầu tiên của việc 7 |
| D10 | `layers` của module | Writer ghi trong nháp; thiếu thì mặc định `["be"]` | Việc 7 làm BE trước |
| D11 | Bổ sung không có gì đổi | `brief.mjs` so `requirements.json` với trạng thái lần trước; không có REQ, NFR, designNote, module mới hay đổi thì in "không cần writer", bước 3 bỏ qua, ghép lại với nháp rỗng cho ra file như cũ | Đo "chạy lại không đổi input: số ADR giữ nguyên", 0 token |
| D12 | Một writer | Một agent cho cả dự án (brief ước lượng < 40k token với 53 REQ) | Rẻ nhất; chia nhỏ thì phải ghép quyết định chéo |

### Bổ sung sau khi đo (user chốt 2026-12-03, chọn phương án a)

| # | Điểm | Chọn | Lý do |
|---|---|---|---|
| D13 | NFR không cần quyết định kiến trúc, ở cấp hợp đồng | `code.config.json` có khoá tuỳ chọn `nfrWithoutAdr: [{ "id": "NFR-…", "reason": "…" }]` (do `vuong-arch` ghi từ `nfrNoAdr` của nháp; tech lead duyệt cùng `approvedBy`). Luật `nfr-adr` của `trace.mjs` bỏ qua NFR có trong danh sách và có `reason`; mục thiếu `reason` hoặc ID không phải NFR thì báo lỗi. Gate `vuong-arch` vẫn in số NFR này (cảnh báo) | Đo EN-2: 11/19 NFR chờ số của khách; luật cũ sẽ chặn gate việc 5 vì lý do không phải thiếu thiết kế |

## File

| File | Việc |
|---|---|
| `docs/contracts.md` mục 1, 2, 6.2, 9 | `Q-ARCH-`, `arch/questions.json`, danh sách plugin chép gate |
| `shared/contracts/contracts-lib.mjs` | Đọc `arch/questions.json` vào `ctx.questions`, ghi `file` từng câu |
| `shared/contracts/ready.mjs` | Nhóm câu hỏi mở in đúng file; tên nhóm `Câu hỏi mở (vuong-spec, vuong-arch)` |
| `shared/contracts/test/contracts.test.mjs` | Test câu `Q-ARCH-` mở; ID trùng giữa 2 file |
| `tools/sync-shared.json`, `.claude-plugin/marketplace.json` | Thêm `vuong-arch` |
| `plugins/vuong-arch/core/lib.mjs` | Config, đường dẫn, JSON, hạng mục, chế độ, số không nguồn |
| `core/check-input.mjs` | Bước 1 |
| `core/brief.mjs` | Bước 2: bảng yêu cầu + `W/brief.md` cho writer |
| `core/check-draft.mjs` | Writer tự kiểm nháp |
| `core/merge.mjs` | Bước 4: ghép, cấp ID, render 4 loại file + `questions.json` + state |
| `core/gate.mjs` | Bước 5 |
| `core/cost.mjs` | Ghi token, phút |
| `agents/writer.md`, `skills/vuong-arch/SKILL.md`, `references/{config,draft-format,writing-rules,profiles}.md`, `templates/{arch.config.json,convention/nestjs-drizzle-postgres.md}` | |
| `test/selftest.mjs`, `test/fixture/` | Fixture tự viết, không dữ liệu dự án |

## Task 1: Hợp đồng và gate đọc `arch/questions.json` (mục 7.1)

- [x] Test: bộ mẫu + `arch/questions.json` có `Q-ARCH-001` `open`, `module: "order"` → `ready.mjs order` mã 1, nhóm `Câu hỏi mở (vuong-spec, vuong-arch)` có đúng 1 dòng `[Q-ARCH-001, arch/questions.json]`; các nhóm khác đạt.
- [x] Test: `assumed` thiếu `signedBy` trong `arch/questions.json` → không đạt, đúng file.
- [x] Test: `Q-001` có cả ở hai file → dòng `ID trùng` ở `arch/questions.json`.
- [x] Sửa `DEFAULT_PATHS.archQuestions = 'arch/questions.json'`; `loadProject` đọc file, mỗi câu `_file`; `ready.mjs` dùng `q._file`.
- [x] Chạy `node --test shared/contracts/test/contracts.test.mjs`: mọi test cũ vẫn đạt.
- [x] Sửa `docs/contracts.md`.

## Task 2: Khung plugin + `lib.mjs` + `check-input.mjs`

- [x] Test: config thiếu `requirements.json` → mã 1, in đường dẫn; thiếu `approvedBy` → mã 1 "chưa duyệt", có `--draft` → mã 0; schema sai → in lỗi schema.
- [x] `lib.mjs`: `loadConfig(path)`, `ITEMS` (17 hạng mục: `key`, tiêu đề), `items(cfg)` = 17 + `extraItems`, `mode(cfg)` (D1), `unsourcedNumbers(text, sources)` (D4).

## Task 3: `brief.mjs` (bước 2)

- [x] Test: brief có mọi NFR và DN của fixture, mọi REQ dạng gọn, danh sách module, vai, hạng mục, profile; bổ sung không đổi gì → in "không cần writer", mã 0, ghi `W/brief.json` `{writerNeeded:false}`.

## Task 4: `check-draft.mjs` + `merge.mjs` (bước 3 kiểm, bước 4)

- [x] Test: nháp mẫu → `check-draft` ĐẠT; mỗi hạng mục đúng một loại trả lời; ID trỏ tới phải có.
- [x] Test: merge 2 lần cùng nháp → ADR-001.., Q-ARCH-001.. giống nhau, file giống từng byte.
- [x] Test: bổ sung: thêm module vào requirements, nháp bổ sung rỗng → module mới trong `code.config.json`, `profile` và ADR Accepted giữ từng byte.

## Task 5: `gate.mjs` (bước 5)

- [x] Test từng lỗi trên bản sao, gate chỉ đúng chỗ: NFR không ADR; hạng mục trống; `profile` rỗng; module nghiệp vụ đổi tên; số không nguồn. Câu `Q-ARCH-` mở: `ready.mjs` báo (Task 1).
- [x] Đếm vòng: tối đa 3, quá thì "chuyển người"; đạt thì đưa bộ đếm về 0.

## Task 6: Agent, skill, README, sync, marketplace

- [x] `python3 tools/sync-shared.py` (ngoài sandbox), `--check` sạch.
- [x] `node --test plugins/vuong-arch/test/selftest.mjs` và test hợp đồng đạt.

## Task 7: Đo trên mẫu EN-2 (bản sao trong thư mục tạm, `--draft`)

- [x] Chạy trọn luồng; ghi số hạng mục đề xuất / không áp dụng / câu hỏi, số ADR, số câu hỏi, token, phút, vòng gate.
- [x] So với ADR người viết (người giao đọc, writer không đọc).
- [x] Đếm số không nguồn; module; chạy lại; gate bắt lỗi; bổ sung.

## Review Focus

- `requirements.json` có REQ/NFR `dropped`: không đưa vào brief, gate không cho trỏ tới.
- Module mới trong requirements trùng ID một module kỹ thuật đã thêm: gate báo trùng.
- Người sửa tay file ADR `Proposed` rồi chạy lại: script ghi đè ADR `Proposed` (chỉ giữ `Accepted`) — ghi rõ trong README.
- `requirements.json` không có `modules`: check-input báo thiếu, không chạy.
- Nháp thiếu hạng mục thêm của ngành ở `extraItems`: gate báo đúng key.

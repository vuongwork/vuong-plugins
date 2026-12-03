# Hợp đồng dữ liệu giữa các plugin

Các plugin trong vuong-plugins truyền dữ liệu cho nhau qua file. Tài liệu này định:

- bộ ID dùng chung;
- file nào truyền giữa plugin nào, theo schema nào;
- input `vuong-code` cần trước khi sinh code;
- hai gate dùng chung: `ready.mjs` (module đã đủ input để code chưa) và `trace.mjs` (chuỗi từ yêu cầu đến test có đứt chỗ nào không).

Hai gate là script Node, không cần cài thư viện, không gọi model.

Thứ tự các plugin dùng hợp đồng:

| # | Plugin | Ghi |
|---|---|---|
| 1 | `vuong-intake` | Gói intake |
| 2 | `vuong-spec`, phần requirement | REQ, AC, NFR |
| 3 | `vuong-arch` | Nền kỹ thuật |
| 4 | `vuong-design` | Màn hình, field |
| 5 | `vuong-spec`, phần design | Contract OpenAPI, `design.md` |
| 6 | `vuong-test` | Test case, unit test |
| 7 | `vuong-code` | Code |

Tài liệu này chỉ định format và gate. Sửa từng plugin để ghi và đọc theo format này là việc của từng plugin, theo thứ tự trên.

## 1. Bộ ID chung

Schema: `schemas/ids.v1.schema.json`. Một ID có dạng `<TIỀN TỐ>-<phần thân>`. Phần thân gồm chữ và số, có thể nhiều đoạn nối bằng `-`, ví dụ `REQ-001`, `API-ORD-CREATE`.

| Tiền tố | Là gì | Plugin ghi |
|---|---|---|
| `REQ-` | Một yêu cầu | `vuong-spec`, phần requirement |
| `AC-` | Tiêu chí chấp nhận (acceptance criteria) của một REQ | `vuong-spec`, phần requirement |
| `NFR-` | Một non-functional requirement (tải, bảo mật, sẵn sàng) | `vuong-spec`, phần requirement |
| `ADR-` | Một quyết định kiến trúc (architecture decision record) | `vuong-arch` |
| `SCR-` | Một màn hình. Field trong màn là `SCR-xx.<field>`, ví dụ `SCR-01.quantity` | `vuong-design`, ở bước mockup |
| `API-` | Một operation trong OpenAPI, ghi ở `operationId` | `vuong-spec`, phần design |
| `TBL-` | Một bảng DB | `vuong-spec`, phần design |
| `RULE-` | Một rule nghiệp vụ: công thức, điều kiện, trạng thái | `vuong-spec`, phần design |
| `MSG-` | Một thông báo hoặc mã lỗi | `vuong-spec`, phần design |
| `TC-` | Một test case | `vuong-test` |
| `Q-` | Một câu hỏi mở. `vuong-spec` cấp `Q-<số>`, `vuong-arch` cấp `Q-ARCH-<số>`; phần thân nhiều đoạn nên hai bộ số không trùng nhau | `vuong-spec`, `vuong-arch` |

Luật:

- ID không đổi khi sửa nội dung.
- Bỏ một mục thì ghi `"status": "dropped"` (trong OpenAPI là `"x-status": "dropped"`). Giữ ID, không dùng lại số đó. Không mục nào được trỏ tới ID đã bỏ.
- ID là duy nhất trong cả dự án, không chỉ trong module. Gate báo `ID trùng`.

## 2. Bố cục file trong dự án

Gate đọc các file theo đường dẫn mặc định dưới đây, tính từ thư mục gốc dự án (`--root`). `<module>` là ID module trong `code.config.json`.

| Khoá | Đường dẫn mặc định |
|---|---|
| `codeConfig` | `arch/code.config.json` |
| `adrDir` | `arch/adr/` (mỗi ADR một file `ADR-*.md`) |
| `techSolution` | `arch/tech-solution.md` |
| `convention` | `arch/coding-convention.md` |
| `archQuestions` | `arch/questions.json` (tuỳ chọn): câu hỏi `Q-ARCH-<số>` của `vuong-arch`, dạng `{ "schemaVersion": 1, "questions": [...] }`, mỗi câu cùng dạng câu hỏi của `requirements.v1` |
| `requirements` | `spec/requirements.json` |
| `designMd` | `spec/modules/<module>/design.md` |
| `openapi` | `spec/modules/<module>/openapi.json` |
| `designData` | `design/design-data.json` |
| `testCases` | `test/test-cases.json` |
| `codeGate` | `code/gate-result.json` |

Dự án để file ở chỗ khác thì đặt file `contracts.config.json` ở thư mục gốc:

```json
{ "paths": { "designData": "figma-out/figma/export/design-data.json" } }
```

Chỉ khoá nào ghi trong `paths` mới bị đổi. `{module}` trong đường dẫn được thay bằng ID module.

## 3. File truyền giữa các plugin

| File | Plugin ghi | Plugin đọc | Format |
|---|---|---|---|
| Gói intake | `vuong-intake` | `vuong-spec` (requirement) | Do `vuong-intake` định, gate không đọc |
| `requirements.json`: REQ, AC, NFR, câu hỏi mở | `vuong-spec` (requirement) | `vuong-arch`, `vuong-design`, `vuong-spec` (design), `vuong-test`, gate | `schemas/requirements.v1.schema.json` |
| `code.config.json` | `vuong-arch` | `vuong-code`, gate | Mục 5.1 |
| `ADR-*.md` | `vuong-arch` | `vuong-code`, gate | Mục 5.2 |
| `tech-solution.md`, `coding-convention.md` | `vuong-arch` | `vuong-code` | Markdown tự do; gate chỉ kiểm có file |
| `arch/questions.json` (tuỳ chọn) | `vuong-arch` | gate | Mảng `questions`, mỗi câu như `questions[]` của `requirements.v1`, ID `Q-ARCH-<số>` |
| `design-data.json` | `vuong-design` | `vuong-spec` (design), `vuong-test`, `vuong-code` (FE), gate | `schemas/design-data.v1.schema.json` |
| `design.md` của module | `vuong-spec` (design) | `vuong-test`, `vuong-code`, gate | `schemas/design-module.v1.schema.json`, cách viết ở mục 4 |
| `openapi.json` của module | `vuong-spec` (design) | `vuong-test`, `vuong-code`, gate | OpenAPI 3 dạng JSON, quy ước ID ở `schemas/api-contract.v1.md` |
| `test-cases.json` | `vuong-test` | gate | Mục 5.3 |
| `gate-result.json` | gate của `vuong-code` | `trace.mjs` | Mục 5.4 |

### 3.1 Field mới trong `design-data`

`design-data.v1` chỉ thêm field tuỳ chọn, field cũ giữ nguyên:

- screen: `scr` (ID `SCR-…`), `req` (mảng ID `REQ-…` mà màn phục vụ);
- node: `field` = `{ id, io, type, required, maxLength, api: { op, field } }`.
  - `id`: `SCR-xx.<tên>`;
  - `io`: `in` là field nhập, `out` là field chỉ hiển thị. Không ghi thì tính là `in`;
  - `type`: `string`, `integer`, `number`, `boolean`, `date`, `datetime`, `time`;
  - `api`: operation và tên field bên API mà field màn hình gắn vào.

Gate chỉ đọc màn có `scr`. Export của `vuong-design` chưa ghi các field này; thêm vào export là việc của `vuong-design`.

### 3.2 Field mới trong `requirements`

`requirements.v1` chỉ thêm field tuỳ chọn, field cũ giữ nguyên nghĩa. `vuong-spec` (requirement) ghi:

| Field | Kiểu | Nghĩa |
|---|---|---|
| `modules` | mảng `{ id, name, text }` | Module nghiệp vụ `vuong-spec` đề xuất. `id` chữ thường, số, gạch ngang. `vuong-arch` lấy đúng các ID này vào `code.config.json`; được thêm module kỹ thuật, không đổi tên module nghiệp vụ. Muốn gộp hay tách thì sửa ở `vuong-spec` (`moduleMap` trong `spec.config.json`) rồi ghép lại |
| `reqs[].roles` | mảng chuỗi | Vai người dùng của REQ. Phần design dùng để dựng ma trận phân quyền |
| `reqs[].priority` | `Must` hoặc `Should` | `Must` chỉ khi tài liệu hoặc câu trả lời của khách nói bắt buộc. REQ còn câu hỏi `open` thì không là `Must` |
| `reqs[].sources` | mảng chuỗi, ít nhất 1 | Mọi ID đoạn nguồn (`SRC-…` của `units.json`) của REQ, theo thứ tự trong tài liệu. Bên đọc cần danh sách nguồn thì đọc field này |
| `reqs[].source` | chuỗi (field cũ) | `vuong-spec` ghi đúng một ID: phần tử đầu của `sources`. Không bao giờ là chuỗi ghép nhiều ID. Giữ để bên đọc cũ vẫn chạy |
| `reqs[].acs[].kind` | `normal` hoặc `abnormal` | Case bình thường, hoặc case bất thường hay biên. Gate của `vuong-spec` đòi mỗi REQ có cả hai |
| `nfrs[].text` | chuỗi | Mô tả NFR |
| `nfrs[].sources`, `nfrs[].source` | như của REQ | NFR bảo mật mặc định do plugin thêm thì không có hai field này |
| `questions[].sources`, `questions[].source` | như của REQ | Đoạn nguồn của câu hỏi |
| `questions[].status` | thêm giá trị `dropped` | Câu hỏi không còn hỏi: đoạn nguồn đã mất, hoặc writer không còn sinh câu đó. Giữ ID, không cấp lại số. `dropped` không tính là câu hỏi mở: không chặn module, không chặn REQ `Must` |
| `questions[].droppedReason` | chuỗi | Lý do bỏ câu hỏi, script ghi khi chuyển sang `dropped` |
| `designNotes` | mảng `{ text, source, sources }` | Giải pháp tài liệu khách mô tả sẵn (màn hình, bảng, API), không thành REQ. Phần design đọc mục này; các plugin sau không mở gói intake. `source` là phần tử đầu của `sources` |
| `approvedBy` | chuỗi | Người duyệt tự ghi (tên hoặc vai, ngày). Agent không điền. Ghép lại mà nội dung đổi thì field này bị xoá |

### 3.3 Vì sao bỏ `spec-data`

Trước đây có `schemas/spec-data.v1.schema.json` cho màn hình và item đọc từ tài liệu. Schema này bị bỏ. Màn hình và field sinh ra ở bước mockup, nên `design-data` là nguồn duy nhất. Giữ hai nguồn thì hai bên sẽ lệch nhau và không ai biết bên nào đúng.

## 4. Cách viết `design.md`

`design.md` là Markdown cho người đọc. Gate đọc các khối JSON có tên trong file, ghép thành một object theo `design-module.v1`.

1. Đầu file có khối:

   ````
   ```json design-module
   { "schemaVersion": 1, "module": "order", "req": ["REQ-001", "REQ-002"] }
   ```
   ````

2. Tám phần, mỗi phần một tiêu đề cấp 2, viết đúng chữ (được đánh số trước, ví dụ `## 6. Transaction và khoá dòng`):

   | Tiêu đề | Khối JSON | Mỗi mục gồm |
   |---|---|---|
   | `## Bảng DB` | `json tables` | `id` (TBL), `name`, `columns` (tên, kiểu, nullable, ràng buộc), `indexes` |
   | `## RULE` | `json rules` | `id` (RULE), `kind` (formula, condition, state), `text`, `rounding`, `req`, `usedBy` (API áp dụng rule) |
   | `## Máy trạng thái` | `json states` | `entity`, `states`, `transitions` (from, to, by, rule) |
   | `## Phân quyền` | `json permissions` | `role`, `apis`, `dataScope` (phân quyền theo dữ liệu) |
   | `## Mã lỗi và MSG` | `json messages` | `id` (MSG), `text`, `httpStatus`, `code` |
   | `## Transaction và khoá dòng` | `json transactions` | `api`, `scope`, `lock`, `isolation` |
   | `## Tích hợp hệ thống ngoài` | `json integrations` | `system`, `direction`, `text`, `apis` |
   | `## Job và sự kiện` | `json jobs` | `name`, `trigger`, `text`, `rules` |

3. Mỗi phần có đúng một trong hai:
   - khối ```` ```json <khoá> ```` là mảng có ít nhất 1 mục;
   - dòng `Không áp dụng: <lý do>`.

   Phần để trống, thiếu phần, hoặc ghi "Không áp dụng" mà không có lý do thì `ready.mjs` báo không đạt và chỉ đúng phần đó.

Văn bản giải thích thêm cho người đọc viết tự do quanh các khối. Agent viết code đọc khối JSON; văn bản không được mâu thuẫn với khối.

Ví dụ đầy đủ: `shared/contracts/test/sample/spec/modules/order/design.md`.

## 5. File nhỏ chưa có schema riêng

Các file này nhỏ, gate kiểm trực tiếp trong code. Plugin ghi file sẽ bổ sung schema khi được sửa theo hợp đồng.

### 5.1 `code.config.json` (`vuong-arch`)

```json
{ "schemaVersion": 1, "profile": "spring-boot-vue",
  "modules": [ { "id": "order", "name": "Đặt hàng", "layers": ["be", "fe"] } ] }
```

`profile` không rỗng. `modules` có module đang kiểm. `layers` có `fe` thì `ready.mjs` kiểm thêm `design-data`.

Khoá tuỳ chọn `nfrWithoutAdr`: `[{ "id": "NFR-007", "reason": "chờ khách nêu số tải" }]`. NFR không cần quyết định kiến trúc (hoặc chưa quyết được vì thiếu số) được ghi ở đây kèm lý do, thay cho một ADR rỗng. Luật `nfr-adr` bỏ qua NFR có trong danh sách và có lý do; mục thiếu lý do, hoặc ghi ID không phải NFR, bị báo. Danh sách này được tech lead duyệt cùng `approvedBy` của `code.config.json`.

### 5.2 ADR (`vuong-arch`)

Mỗi ADR một file `arch/adr/ADR-*.md`. Tiêu đề đầu là `# ADR-001: <tên>`. Một dòng `Trỏ tới: NFR-001, REQ-002` liệt kê các ID mà ADR này giải quyết. `trace.mjs` dùng dòng này cho luật "NFR không có ADR"; ID nhắc ở chỗ khác trong ADR không được tính.

### 5.3 `test-cases.json` (`vuong-test`)

```json
{ "schemaVersion": 1, "cases": [
  { "id": "TC-001", "module": "order", "title": "…", "refs": ["AC-001", "API-ORD-CREATE"] } ] }
```

`refs` có ít nhất 1 ID. Một AC được tính là có test case khi có TC ghi AC đó trong `refs`.

### 5.4 `gate-result.json` (gate của `vuong-code`)

```json
{ "schemaVersion": 1, "missingInCode": ["API-ORD-GET"], "notInContract": ["API-ORD-EXPORT"] }
```

`missingInCode`: API có trong contract, code chưa có. `notInContract`: code có, contract không có. `trace.mjs` chỉ đọc lại file này; so contract với code là việc của gate `vuong-code`.

## 6. Input của `vuong-code`

### 6.1 Nhóm agent viết code đọc trực tiếp

| Input | Plugin ghi | Đạt khi |
|---|---|---|
| Nền kỹ thuật: `code.config.json`, ADR, `tech-solution.md`, coding convention | `vuong-arch` | Có đủ 4 loại file. `code.config.json` có profile và danh sách module, trong đó có module đang kiểm |
| `design.md` của module, theo `design-module.v1` | `vuong-spec`, phần design | Có đủ 8 phần ở mục 4. Phần không áp dụng ghi `Không áp dụng: <lý do>` |
| Contract OpenAPI đã duyệt | `vuong-spec`, phần design | Có `info.x-approved.by`. Mỗi operation có `operationId` dạng `API-…` và `x-req`. Operation có field màn hình gắn vào thì có `x-scr` chứa SCR đó. Operation nằm trong `usedBy` của RULE thì có `x-rule` chứa RULE đó |
| `design-data` (chỉ khi module có lớp `fe`) | `vuong-design` | Module có ít nhất 1 màn. Mỗi field nhập gắn với một field API; kiểu, bắt buộc và độ dài khớp nhau |

### 6.2 Nhóm chỉ để gate kiểm, agent không đọc

| Input | Plugin ghi | Kiểm gì |
|---|---|---|
| REQ, AC, NFR | `vuong-spec`, phần requirement | Mỗi REQ có ít nhất 1 AC. Mọi API, RULE, SCR trỏ về một REQ có thật. REQ nào cũng có API, SCR hoặc RULE phủ |
| Test case | `vuong-test` | Mỗi AC có ít nhất 1 TC. TC trỏ tới ID có thật |
| Câu hỏi mở | `vuong-spec` (`requirements.json`), `vuong-arch` (`arch/questions.json`) | Không còn câu hỏi `open` trỏ vào module, ở cả hai file. Câu `assumed` phải có `assumption` và `signedBy`. Dòng lỗi ghi đúng file chứa câu hỏi |

"Test chạy đạt" không nằm trong `ready.mjs`: `ready.mjs` chạy trước khi có code, lúc đó unit test viết trước theo TDD (test-driven development) còn đỏ là đúng. Kết quả chạy test do gate của `vuong-code` kiểm sau khi code xong.

### 6.3 Luật cho agent viết code

Thiết kế thiếu hoặc mâu thuẫn chỗ nào thì agent dừng và ghi chỗ đó vào danh sách báo thiếu, kèm ID và file. Agent không tự đọc REQ gốc, không tự đoán. Danh sách này quay về `vuong-spec` để sửa thiết kế.

## 7. `ready.mjs`

```
node <plugin>/contracts/ready.mjs <module> [--root <thư mục dự án>] [--fe] [--json]
```

- Kiểm cả nhóm 6.1 và 6.2 cho một module.
- In từng nhóm: `đạt`, `KHÔNG ĐẠT (n)` kèm bảng ID, file, lý do, hoặc `không áp dụng`.
- `--fe`: kiểm `design-data` dù `code.config.json` không ghi lớp `fe`.
- `--json`: in kết quả dạng JSON cho script khác đọc.
- Mã thoát: `0` đạt, `1` không đạt, `2` gọi sai cách.

## 8. `trace.mjs`

```
node <plugin>/contracts/trace.mjs [--root <thư mục dự án>] [--module <module>] [--only <luật,luật>] [--json]
```

In một bảng lỗi: luật, ID, file, lý do. Mã thoát như `ready.mjs`.

| Khoá luật | Kiểm gì |
|---|---|
| `req-ac` | REQ không có AC |
| `req-design` | REQ không có API, SCR hay RULE nào trỏ tới |
| `nfr-adr` | NFR không có ADR nào trỏ tới, trừ NFR ghi trong `nfrWithoutAdr` của `code.config.json` kèm lý do |
| `ref-req` | API, SCR hoặc RULE trỏ tới REQ không tồn tại hoặc đã bỏ; `x-scr`, `x-rule`, `x-msg`, `usedBy`, `rules` của job trỏ tới ID không tồn tại |
| `scr-field` | Field nhập của SCR không gắn field API nào; kiểu, độ dài hoặc bắt buộc của hai bên lệch nhau (ghi cả hai giá trị) |
| `rule-used` | RULE không được API (`x-rule`) hay job (`rules`) nào dùng |
| `ac-tc` | AC không có TC |
| `tc-ref` | TC trỏ tới ID không tồn tại hoặc đã bỏ |
| `code-gate` | API có trong contract mà code chưa có, hoặc ngược lại; đọc lại từ `gate-result.json` |

Không ghi `--only` thì chạy mọi luật. Plugin chạy sớm trong chuỗi chỉ gọi các luật đã có đủ file:

| Plugin | Gọi lúc | Lệnh |
|---|---|---|
| `vuong-spec`, phần requirement | Trước khi trình duyệt | `--only req-ac` |
| `vuong-arch` | Trước khi trình duyệt | `--only nfr-adr` |
| `vuong-spec`, phần design | Trước khi trình duyệt | `--only req-ac,req-design,nfr-adr,ref-req,scr-field,rule-used` |
| `vuong-test` | Bước duyệt case | `--only req-ac,req-design,ref-req,scr-field,rule-used,ac-tc,tc-ref` |
| `vuong-code` | Trong gate, sau khi ghi `gate-result.json` | Không `--only` |

Lỗi đọc file (JSON sai, ID trùng, ADR không có tiêu đề `# ADR-…`) luôn được in, dù chọn luật nào.

## 9. Chép gate vào từng plugin

Mỗi plugin phải chạy được khi cài riêng, nên không gọi script ở gốc repo. Nguồn nằm ở `shared/contracts/`. `tools/sync-shared.py` chép vào `plugins/<plugin>/contracts/` cho các plugin ghi trong mục `contracts` của `tools/sync-shared.json`, kèm bốn schema JSON mà gate cần. Bản chép có dòng đầu `// GENERATED from …`, không sửa tay.

```
python3 tools/sync-shared.py           # chép
python3 tools/sync-shared.py --check   # kiểm bản chép khớp nguồn (pre-commit hook chạy lệnh này)
```

Hiện có `vuong-test`, `vuong-spec` và `vuong-arch` trong danh sách. `vuong-code` thêm vào khi plugin đó được tạo.

## 10. Phiên bản

- Schema mở (trừ `design-data`, là schema đóng cho bên ghi): bên đọc bỏ qua field lạ.
- Thêm field tuỳ chọn thì vẫn là v1. Đổi nghĩa một field đã có thì lên v2, đổi `schemaVersion`.

## 11. Kiểm thử

```
node --test shared/contracts/test/contracts.test.mjs
```

Bộ mẫu `shared/contracts/test/sample/` là một module đặt hàng đơn giản tự viết: 2 REQ, 1 NFR, 1 ADR, 1 màn hình, 3 API, 2 RULE, 4 TC. Mỗi test chép bộ mẫu, làm hỏng một chỗ, rồi chạy `ready.mjs` và `trace.mjs` để xem gate báo đúng chỗ.

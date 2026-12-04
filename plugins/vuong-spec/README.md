# vuong-spec

Từ gói intake của `vuong-intake` sinh `requirements.json` (schema `requirements.v1` ở `docs/contracts.md` của repo): REQ, AC, NFR, câu hỏi mở cho khách và ghi chú cho thiết kế. Mỗi REQ trỏ về đoạn nguồn `SRC-…` trong tài liệu khách. Kèm `requirements.md` cho người duyệt.

Hiện có phần requirement. Phần design (contract OpenAPI, `design.md` của module) sẽ thêm vào plugin này sau: script mới vào `core/`, agent mới vào `agents/`, cùng skill.

## Cài đặt
```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install vuong-spec@vuong-plugins
```
Cần Node ≥ 18. Không có thư viện npm.

## Cách dùng
Chép `templates/spec.config.json` vào thư mục gốc dự án, điền `intake`. Nói với Claude: "viết requirement từ gói intake", "vuong-spec". Skill chạy theo thứ tự cố định:

| Bước | Ai làm | Script |
|---|---|---|
| 1. Kiểm input: gói intake đủ file, gate intake PASS | script | `core/check-input.mjs` |
| 2. Chia `units.json` thành phần theo file, mục, ngân sách token | script | `core/split.mjs` |
| 3. Viết nháp: phân loại từng đoạn, viết REQ, AC, NFR, câu hỏi với ID tạm | agent `vuong-spec:writer` (Sonnet), mỗi phần một agent, chạy song song | agent tự kiểm bằng `core/check-draft.mjs` |
| 4. Ghép, cấp ID; 5. Đối chiếu mục nguồn | script | `core/merge.mjs` |
| 6. Gate | script | `core/gate.mjs` |
| 7. File đọc `requirements.md` | script | `core/render.mjs` |
| 8. Duyệt: người ghi `approvedBy` | người | |

Chi phí bước 3: `core/cost.mjs` ghi token và phút của từng agent.

## ID
- `merge.mjs` cấp `REQ-001`, `AC-001`, `NFR-001`, `Q-001`, ghi sổ ID `<out>.ids.json` cạnh `requirements.json`. Commit sổ này cùng `requirements.json`.
- Khoá của REQ là đoạn nguồn đầu tiên (theo thứ tự trong tài liệu) cộng thứ tự REQ của đoạn đó. Chạy lại với cùng nháp, hoặc nháp mới cùng đoạn nguồn, thì ID giữ nguyên.
- Mục không còn sinh ra thì giữ ID với `status: "dropped"`. Số đã cấp không cấp lại.
- Câu hỏi bỏ đi cũng chuyển `status: "dropped"`, lý do ghi ở `droppedReason`: "đoạn nguồn của câu hỏi không còn trong units.json" hoặc "writer không còn sinh câu hỏi này". Gate và `requirements.md` coi câu `dropped` là không mở.

## Nguồn của mỗi mục
- `sources`: mảng mọi ID đoạn nguồn `SRC-…`, theo thứ tự trong tài liệu. Merge, khoá ID, gate, `requirements.md` và bảng đối chiếu mục nguồn đều đọc field này.
- `source`: đúng một ID, phần tử đầu của `sources`, cho bên đọc cũ chỉ biết field này. Gate báo lỗi nếu `source` khác phần tử đầu hoặc là chuỗi ghép nhiều ID.
- Trong file nháp, writer vẫn ghi `source` là mảng ID (xem `references/draft-format.md`); merge chuyển thành `sources` và `source`.
- `requirements.json` ghi trước khi có `sources` (khi đó `source` là các ID nối bằng `, `) vẫn đọc được khi ghép lại.

## Gate (`core/gate.mjs`)
Kiểm: schema `requirements.v1`; `trace.mjs --only req-ac`; mọi đoạn của `units.json` có dòng đối chiếu kèm lý do; REQ `Must` không còn câu hỏi mở; REQ có vai; REQ có AC bình thường và AC bất thường; AC dạng Given/When/Then không chứa chữ cấm; NFR có target hoặc câu hỏi; mọi nguồn là ID trong `units.json`; nháp đạt `check-draft.mjs`; không phần nào chứa ảnh riêng tư. Lỗi ghi theo phần vào `W/gate/<phần>.md` để trả đúng writer. Tối đa 3 vòng rồi chuyển người.

Gate dùng bản chép `contracts/` (schema, `trace.mjs`) do `tools/sync-shared.py` của repo sinh. Không sửa tay thư mục đó.

## Cấu hình
`references/config.md`. Plugin không chứa tên khách, tên dự án, thuật ngữ nghiệp vụ hay số liệu mẫu; ngôn ngữ viết, glossary, đường dẫn gói intake, module vào qua `spec.config.json`.

## Riêng tư
Ảnh người duyệt đánh dấu riêng tư trong gói intake (`pii_person.json`, hoặc `pii: true` trong `image_decisions.json`) và các dòng OCR đọc từ ảnh đó không bao giờ được ghi vào file phần gửi cho agent. Plugin không tự nhận diện mặt người. Ảnh chọn `read_by_model` (không riêng tư) được ghi đường dẫn vào phần để agent đọc.

## Kiểm thử
```
node --test plugins/vuong-spec/test/selftest.mjs
```
Bộ mẫu `test/fixture/` tự viết: 1 slide, 1 sheet hỏi đáp, 3 ảnh (icon, bỏ qua, riêng tư có 1 dòng OCR), 2 nháp viết tay.

## Việc còn để ngỏ
- Phần design (việc 5).
- REQ trùng nhau giữa hai phần (ví dụ slide quy trình và sheet hỏi đáp nói cùng một việc) chưa được script gộp; người duyệt thấy trong `requirements.md`.

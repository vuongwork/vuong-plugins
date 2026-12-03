# vuong-arch

Node S1b: từ `requirements.json` của `vuong-spec` sinh giải pháp kỹ thuật và nền kỹ thuật cho dự án, theo `docs/contracts.md` của repo:

| File | Nội dung |
|---|---|
| `arch/tech-solution.md` | Bảng yêu cầu ảnh hưởng tới giải pháp; 17 hạng mục (cộng hạng mục riêng của dự án), mỗi hạng mục đúng một trong ba: đề xuất trỏ về REQ/NFR kèm con số yêu cầu và con số đáp ứng, "Không áp dụng vì …", hoặc câu hỏi; ngoài phạm vi; rủi ro kỹ thuật cho ước lượng; câu hỏi; NFR không cần quyết định kiến trúc |
| `arch/adr/ADR-<số>-<key>.md` | Mỗi quyết định khó đảo ngược một file: bối cảnh, quyết định một câu, phương án đã loại, hệ quả, dòng `Trỏ tới:` (hợp đồng mục 5.2) |
| `arch/coding-convention.md` | Phần riêng của dự án (mỗi điểm trỏ REQ, NFR hoặc ADR) + phần chung theo profile (`templates/convention/<profile>.md`) |
| `arch/code.config.json` | `schemaVersion`, `profile`, `modules` (module nghiệp vụ đúng ID `requirements.json`, rồi module kỹ thuật `"technical": true`), `queue`, `ci`, `services`, `auth`, `nfrWithoutAdr` (NFR không cần quyết định kiến trúc, kèm lý do) |
| `arch/questions.json` | Câu hỏi `Q-ARCH-<số>`, cùng dạng câu hỏi của `requirements.v1`. `ready.mjs` đọc file này |
| `arch/arch.ids.json`, `arch/arch.state.json` | Sổ ID (key → ID) và trạng thái cho lần chạy sau. Commit cùng các file trên |

## Cài đặt
```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install vuong-arch@vuong-plugins
```
Cần Node ≥ 18. Không có thư viện npm.

## Cách dùng
Chép `templates/arch.config.json` vào thư mục gốc dự án, điền `requirements`. Nói với Claude: "viết giải pháp kỹ thuật", "vuong-arch".

| Bước | Ai làm | Script |
|---|---|---|
| 1. Kiểm input: schema, có `modules`, có `approvedBy` (`--draft` cho chạy khi chưa duyệt, mọi file ra ghi "bản nháp") | script | `core/check-input.mjs` |
| 2. Chọn chế độ, bảng yêu cầu (mọi NFR và ghi chú thiết kế), brief cho writer | script | `core/brief.mjs` |
| 3. Viết nháp | agent `vuong-arch:writer` (Sonnet), một agent | agent tự kiểm bằng `core/check-draft.mjs` |
| 4. Ghép, cấp số ADR và `Q-ARCH-`, render | script | `core/merge.mjs` |
| 5. Gate, tối đa 3 vòng rồi chuyển người | script | `core/gate.mjs` |
| 6. Duyệt: tech lead ghi `approvedBy` vào `code.config.json`, đổi ADR `Proposed` → `Accepted` | người | |

Chi phí bước 3: `core/cost.mjs`.

## Hai chế độ
Script tự chọn, không hỏi người.
- **Khởi tạo**: chưa có `arch/arch.state.json` (file trạng thái chỉ có sau một lần ghép xong; thư mục `arch/` có sẵn mà thiếu file này vẫn là khởi tạo). Writer viết đủ mọi hạng mục.
- **Bổ sung**: đã có. `brief.mjs` so `requirements.json` với lần trước và chỉ đưa writer phần mới hoặc đổi (REQ, NFR, ghi chú, module, ID đã bỏ). Không có gì đổi thì in "KHÔNG CẦN WRITER", bước 3 bỏ qua, không tốn token. `profile` không đổi. ADR `Accepted` không bao giờ bị ghi lại; muốn đổi quyết định thì viết ADR mới có `supersedes`.

## ID
- ADR và câu hỏi trong nháp chỉ có `key`. `merge.mjs` cấp `ADR-001`, `Q-ARCH-001`… theo sổ `arch/arch.ids.json`: cùng `key` thì cùng ID, số đã cấp không cấp lại.
- ADR `Proposed` mà writer không còn sinh: giữ ID, chuyển `Trạng thái: Dropped`, bỏ dòng `Trỏ tới:`. Câu hỏi không còn sinh: `status: "dropped"`, có `droppedReason`.
- Người sửa tay ADR `Proposed` thì lần ghép sau ghi đè. Chỉ ADR `Accepted` được giữ nguyên.
- `status`, `answer`, `assumption`, `signedBy` người ghi trong `arch/questions.json` được giữ khi ghép lại.

## Gate (`core/gate.mjs`)
- Đủ 17 hạng mục và hạng mục riêng của dự án, không ô trống; đề xuất trỏ về REQ hoặc NFR đang dùng, có con số yêu cầu và con số đáp ứng; tích hợp mỗi hệ thống một dòng đủ 6 cột.
- **Không bịa số:** mọi số trong đề xuất, ADR, rủi ro, convention phải có trong văn bản của ID mục đó trỏ tới (REQ tiêu đề + mô tả, NFR tiêu đề + target + mô tả, ghi chú `DN-`, ràng buộc `CST-`). ID và số thứ tự script viết không tính.
- ADR: quyết định một câu, có phương án đã loại, trỏ REQ/NFR. Không sửa ADR `Accepted`.
- `trace.mjs --only nfr-adr`. NFR writer ghi ở `nfrNoAdr` kèm lý do được ghi vào `code.config.json` `nfrWithoutAdr` (hợp đồng mục 5.1): `trace.mjs` bỏ qua, gate in **cảnh báo** để tech lead xét khi duyệt. Không viết ADR rỗng chỉ để qua gate; NFR không ADR mà không ghi lý do là lỗi.
- `ready.mjs`, nhóm "Nền kỹ thuật", cho mọi module: đủ 4 loại file, `profile` không rỗng, module có trong `modules`.
- Module nghiệp vụ trong `code.config.json` trùng đúng `requirements.json` (không đổi tên, không thiếu); module kỹ thuật không trùng ID nghiệp vụ.
- Câu `Q-ARCH-` còn mở không chặn gate này (là đầu ra để gửi khách); `ready.mjs` chặn module có câu mở, như câu `Q-` của `vuong-spec`. Câu không ghi `module` thì không chặn module nào.

Gate dùng bản chép `contracts/` do `tools/sync-shared.py` của repo sinh. Không sửa tay thư mục đó.

## Cấu hình
`references/config.md`. Plugin không chứa tên khách, tên dự án, thuật ngữ nghiệp vụ hay số liệu mẫu; hạng mục riêng của ngành (`extraItems`) và ràng buộc khách đã chốt (`constraints`) vào qua `arch.config.json`. Danh sách profile: `references/profiles.md` (hiện có `nestjs-drizzle-postgres`).

## Kiểm thử
```
node --test plugins/vuong-arch/test/selftest.mjs
```
Bộ mẫu `test/fixture/` tự viết: 2 module, 3 REQ đang dùng và 1 REQ đã bỏ, 4 NFR, 1 ghi chú thiết kế, 1 hạng mục riêng, 1 ràng buộc, 1 nháp viết tay.

## Việc còn để ngỏ
- Tiêu đề file ra có tiếng Việt và tiếng Anh; `ja` dùng tiêu đề tiếng Anh.
- Gate không kiểm được phép kiểm thứ 3 ("bỏ đề xuất thì có REQ bị ảnh hưởng"): chỉ kiểm có REQ/NFR trỏ tới; tech lead kiểm phần còn lại.

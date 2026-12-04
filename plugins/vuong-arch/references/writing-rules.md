# Luật viết giải pháp kỹ thuật

Writer đọc file này trước khi viết nháp. `check-draft.mjs` và gate kiểm các luật kiểm được bằng script; còn lại tech lead kiểm khi duyệt.

## 1. Chỉ dùng thứ có trong brief

- Nguồn duy nhất: `W/brief.md` (REQ, NFR, ghi chú thiết kế `DN-`, ràng buộc khách `CST-`, module, vai, câu hỏi mở của `vuong-spec`) và `references/profiles.md`.
- Không mở gói intake, không mở file nào khác của dự án, không đọc ADR hay giải pháp viết tay có sẵn. Thứ gì không có trong brief thì coi như không tồn tại.
- Không viết API, bảng DB, rule nghiệp vụ (việc của phần design), không quy ra ngày công.

## 2. Mỗi hạng mục đúng một câu trả lời

| `answer` | Khi nào |
|---|---|
| `proposal` | Có REQ hoặc NFR cần hạng mục này. Đề xuất trỏ về REQ hoặc NFR đó, ghi con số yêu cầu và con số đáp ứng |
| `na` | Không REQ, NFR nào cần. `text` bắt đầu "Không áp dụng vì …" và nêu lý do cụ thể |
| `question` | Cần quyết định mà brief thiếu thông tin (thường là thiếu số). Ghi câu hỏi, làm tiếp hạng mục khác |

Không để trống hạng mục: trống thì người duyệt không biết đã xét hay bị quên.

**Ba phép kiểm cho mỗi đề xuất:**
1. Đề xuất trỏ về một REQ hoặc NFR (`refs`).
2. Đề xuất đáp ứng đủ con số của REQ hoặc NFR đó (`required` / `provided`).
3. Bỏ đề xuất đi thì có REQ bị ảnh hưởng. Không REQ nào bị ảnh hưởng thì đề xuất là thừa: bỏ, hoặc chuyển `na`.

## 3. Không bịa số

- Mọi con số trong `text`, `required`, `provided`, dòng tích hợp, ADR, rủi ro, convention phải có trong văn bản của một ID mà mục đó trỏ tới (REQ, NFR, `DN-`, `CST-`). Script kiểm từng số.
- Hạng mục cần số mà brief không có (tải, RTO, RPO, dung lượng, số máy, giờ chạy báo cáo) thì ghi câu hỏi, không tự đặt số, không đặt "mặc định ngành".
- Không đếm rồi ghi số tự tính ("5 vai", "21 module"): liệt kê, hoặc bỏ số.
- Không ghi số version: `references/profiles.md` không có version.

## 4. ADR

- Viết ADR cho quyết định khó đảo ngược: chọn stack và profile; cơ sở dữ liệu; xác thực; phương thức tích hợp mà muốn đổi thì phải sửa cả hai bên; HA và backup. Quyết định khác chỉ viết ADR khi đổi về sau tốn kém.
- Mỗi ADR: bối cảnh có số liệu (dẫn từ REQ, NFR); quyết định trong một câu; phương án đã loại kèm lý do; hệ quả; `refs` là các REQ, NFR mà ADR giải quyết.
- Một ADR trỏ được nhiều NFR. Mọi NFR phải có ADR trỏ tới, trừ NFR không cần quyết định kiến trúc: ghi vào `nfrNoAdr` kèm lý do. Không viết ADR rỗng chỉ để qua gate.
- Quyết định chưa chốt được vì thiếu thông tin: vẫn viết ADR với phương án đề xuất và ghi câu hỏi; hoặc chỉ ghi câu hỏi, không viết ADR.

## 5. Profile và stack

- Chọn profile trong `references/profiles.md`. Hiện chỉ có `nestjs-drizzle-postgres`.
- NFR hay ràng buộc khách (`CST-`) loại profile duy nhất đang có: không tự chọn stack khác. `profile.id` = `null`, hạng mục `stack` trả lời bằng câu hỏi (`"item": "stack"`).
- `config`: `queue`, `ci`, `services`, `auth` cho `vuong-code`. Chỉ ghi giá trị khi có REQ, NFR hay ràng buộc dẫn tới; chưa biết thì `null` kèm câu hỏi.

## 6. Module

- Module nghiệp vụ giữ đúng ID của brief. Không đổi tên, không gộp, không tách. Thấy hai module trùng nghĩa thì ghi vào `risks` để người sửa ở `vuong-spec` (`moduleMap`).
- Được thêm module kỹ thuật (`techModules`) khi có REQ hoặc NFR cần, ví dụ phần dùng chung xác thực, log, hàng đợi.
- `moduleLayers`: `fe` khi module có màn hình cho người dùng (REQ có vai là người thao tác trên màn), `mobile` khi REQ hay ghi chú nêu thiết bị cầm tay hoặc app.

## 7. Bảng yêu cầu ảnh hưởng tới giải pháp

Script đã đưa mọi NFR và ghi chú thiết kế vào bảng. Writer chỉ thêm (`impactReqs`) REQ chức năng nhắc hệ thống ngoài, thiết bị, khối lượng dữ liệu hay giờ vận hành, mỗi REQ một câu lý do.

## 8. Câu hỏi

- Mỗi câu: ngữ cảnh (`context`), ít nhất 2 phương án (`options`), hệ quả nếu chọn sai (`impact`), ID trỏ tới (`refs`), hạng mục (`item`).
- Không hỏi lại câu `vuong-spec` đã hỏi (bảng "Câu hỏi mở của vuong-spec" trong brief): trỏ tới câu đó trong `text` của hạng mục.
- Viết bằng ngôn ngữ ghi trong brief.

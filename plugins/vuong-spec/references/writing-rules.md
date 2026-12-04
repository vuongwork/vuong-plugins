# Luật viết requirement

Writer đọc file này trước khi viết nháp. `check-draft.mjs` và gate kiểm các luật có thể kiểm bằng script; các luật còn lại người duyệt kiểm trên `requirements.md`.

## 1. Phân loại từng đoạn trước khi viết

Mỗi đoạn nguồn (`SRC-…`) của phần được xếp đúng một `class` trong mảng `units` của file nháp:

| class | Khi nào | Cần thêm |
|---|---|---|
| `requirement` | Câu nói hệ thống sau này phải làm gì, hoặc chi tiết của một yêu cầu (dữ liệu, điều kiện, câu khách trả lời trong bảng hỏi đáp) | `refs`: REQ tạm (`R1`…) |
| `nfr` | Yêu cầu về tải, thời gian phản hồi, bảo mật, sẵn sàng, vận hành, tương thích | `refs`: NFR tạm (`N1`…) |
| `design-note` | Tài liệu mô tả sẵn giải pháp: màn hình, bảng, API, công nghệ | `refs`: ghi chú tạm (`D1`…) |
| `question` | Không rõ đoạn thuộc loại nào, thiếu số, hoặc mâu thuẫn với đoạn khác | `refs`: câu hỏi tạm (`Q1`…) |
| `current` | Câu hiện trạng: khách đang làm thế nào hôm nay | |
| `example` | Câu ví dụ, số liệu minh hoạ | |
| `heading` | Tiêu đề, nhãn, tên cột, số thứ tự, chữ trang trí | |
| `out-of-scope` | Không liên quan tới hệ thống: thông tin buổi họp, người tham dự, phần việc của bên khác | `note`: lý do |

Chỉ đoạn `requirement` sinh REQ. Không chắc là yêu cầu hay hiện trạng thì không đoán: tạo câu hỏi, xếp `question`.

## 2. REQ

- Mỗi REQ nêu vai người dùng. Viết "<vai> phải …" hoặc "<vai> có thể …", không viết "Hệ thống phải …" trống vai. Ghi vai vào `roles`. Việc chạy tự động không có người làm thì vai là tác nhân khởi động (ví dụ "Job hằng đêm"), và ghi rõ trong `text`.
- `source` là ID đoạn `SRC-…` của phần đang viết. Không dùng nguồn nào khác, không trỏ sang đoạn của phần khác.
- Một REQ là một nhu cầu kiểm được. Hai nhu cầu khác vai hoặc khác kết quả thì tách hai REQ.
- Tài liệu khách mô tả giải pháp (màn hình có ô nào, bảng nào, gọi API nào) thì REQ viết theo nhu cầu đằng sau; phần giải pháp ghi vào `designNotes` kèm ID nguồn. Các plugin sau không mở gói intake: cái gì không nằm trong REQ, NFR hay ghi chú cho thiết kế thì coi như không tồn tại.
- `module`: nhóm chức năng nghiệp vụ. Đặt key chữ thường, gạch ngang (`order-entry`), khai trong `modules` với `name` và một câu phạm vi. Nếu phần đầu file nói có danh sách module cố định thì chỉ dùng các ID đó.

## 3. AC

- Mỗi REQ có ít nhất một AC `kind: "normal"` (case bình thường) và một AC `kind: "abnormal"` (case bất thường hoặc biên).
- Viết dạng `Given … When … Then …`, giữ ba chữ khoá tiếng Anh này, phần còn lại viết bằng ngôn ngữ phần đầu file yêu cầu.
- Dữ liệu cụ thể: số lượng, mã, ngày, trạng thái, thông báo. Ví dụ: "Given đơn ở trạng thái NEW có 3 dòng When người dùng huỷ đơn Then đơn chuyển sang CANCELLED và màn danh sách đơn hiện trạng thái CANCELLED".
- Không dùng chữ "hợp lệ", "đúng", "phù hợp" (danh sách đầy đủ do `check-draft.mjs` kiểm). Thay bằng giá trị cụ thể.
- Tài liệu không cho số thì vẫn viết AC với dữ liệu ví dụ rõ ràng, và tạo câu hỏi cho chỗ thiếu số.

## 4. Ưu tiên

- `Must` chỉ khi tài liệu khách nói bắt buộc (must, required, bắt buộc, 必須…) hoặc khách đã trả lời như vậy trong bảng hỏi đáp. Còn lại `Should`.
- REQ còn câu hỏi mở thì không được là `Must`.

## 5. NFR

- `target` đo được, ví dụ "95% request dưới 500 ms với 100 người dùng đồng thời".
- Tài liệu không có số thì để `target` trống và tạo câu hỏi, ghi ID câu hỏi vào `questions` của NFR. Không tự đặt số.
- Không viết ba NFR bảo mật mặc định (audit log, chính sách mật khẩu, session) khi tài liệu không nói gì: script tự thêm, kèm câu hỏi. Tài liệu có nói thì viết NFR đó với `key` tương ứng `security-audit-log`, `security-password`, `security-session`.

## 6. Câu hỏi cho khách

- Mâu thuẫn giữa hai đoạn nguồn thì không chọn bên nào: tạo câu hỏi nêu rõ hai cách hiểu, `source` gồm cả hai đoạn.
- Mỗi câu trả lời được mà không cần gọi lại: `context` (tài liệu đang nói gì, ở đâu), `options` (hai phương án cụ thể trở lên), `impact` (hệ quả nếu chọn sai).
- Câu hỏi về một REQ hay NFR thì ghi vào `refs` của câu hỏi.

## 7. Từ nghiệp vụ

- Viết đúng glossary của dự án (đường dẫn ở phần đầu file). Từ chưa có trong glossary thì giữ nguyên chữ gốc trong tài liệu và liệt kê vào `glossary` của file nháp (`term`, `meaning` theo tài liệu, `source`). Không tự dịch.

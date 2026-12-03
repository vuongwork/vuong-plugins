---
name: vuong-intake
description: Đọc tài liệu thô khách gửi (.xlsx, .pptx, .pdf; tiếng Nhật hoặc tiếng Anh) thành một gói intake có cấu trúc: chữ trong ô, shape, comment, slide, trang PDF và ảnh, mỗi mục có vị trí (sheet/ô, slide, trang) và ID ổn định để yêu cầu sau này trích dẫn ngược. Phân loại ảnh (icon, cần đọc, ảnh người), rồi kiểm bằng gate. Mọi bước là script, không gọi model. Dùng khi người dùng nói "intake tài liệu khách", "đọc tài liệu yêu cầu thô", "đánh số mục nguồn", "lập gói intake", "vuong-intake".
---

# vuong-intake

Thứ tự cố định: **đọc → phân loại ảnh → đánh số → gate**. Không đảo, không bỏ bước. Không gửi ảnh nào cho model, không gọi API nào.

`$SK` = thư mục `scripts/` cạnh file này.

## 0. Chuẩn bị
1. Venv riêng, chạy một lần: `python3 $SK/setup_env.py` (openpyxl + PyMuPDF, khoảng 50 giây, 330 MB). Dòng cuối nó in ra là `$PY`.
   Muốn phát hiện ảnh chân dung người: `python3 $SK/setup_env.py --face` (thêm OpenCV, khoảng 25 giây, 160 MB). Không cài thì mọi ảnh có `face: unknown` và người phải tự khai `pii` khi duyệt ảnh.
2. Cấu hình lấy từ project, không có giá trị riêng của project nào nằm trong plugin. Tạo `intake.config.json` ở thư mục gốc project (mẫu: `intake.config.example.json` cạnh file này), hoặc truyền tham số CLI cùng tên (CLI thắng file):
   - `out`: thư mục gói intake (bắt buộc, qua file hoặc `--out`);
   - `id_prefix`: tiền tố ID, mặc định `SRC`;
   - `short_chars`, `icon_px`, `few_colors`, `few_colors_max_px`: ngưỡng, mặc định 20, 64, 3, 512.
   Chạy lệnh từ thư mục gốc project để script tìm thấy file cấu hình, hoặc thêm `--config <đường dẫn>`.

## 1. Đọc: một lệnh cho mỗi file nguồn
```bash
$PY $SK/read_xlsx.py <file.xlsx>      # ô, ô gộp, comment, sheet/hàng/cột ẩn, chữ trong shape kèm anchor, ảnh kèm sheet + ô
$PY $SK/read_pptx.py <file.pptx>      # chữ từng shape, ô bảng, ghi chú, ảnh kèm số slide + vị trí EMU
$PY $SK/read_pdf.py  <file.pdf>       # chữ theo block từng trang, cờ short / needs_ocr / empty, ảnh nhúng
```
Mỗi lệnh ghi `<out>/raw/<mã file>.json` và ảnh vào `<out>/images/<mã file>/`. Mã file là 8 ký tự hash nội dung, không dùng tên file vì tên file thường chứa tên khách. File Office tạm `~$*` bỏ qua. File loại khác (docx, ảnh rời…) chưa hỗ trợ: gate sẽ FAIL và ghi tên file.

## 2. Phân loại ảnh
`$PY $SK/triage.py` → `<out>/images.json`. Bỏ trùng theo SHA-256; `icon` khi cạnh dài pixel gốc < 64, hoặc 1 màu, hoặc ≤ 3 màu chủ đạo và cạnh dài ≤ 512 px; còn lại `needs_reading`. Không lọc theo kích thước ảnh trên slide. `face`: `pii_person`, `none` hoặc `unknown`.

## 3. Đánh số
`python3 $SK/number.py` → `<out>/units.json`, ID dạng `<id_prefix>-<mã file>-<S|L|P><nn>-<n>` (S = sheet theo thứ tự workbook, L = slide, P = trang).

## 4. Duyệt ảnh `needs_reading`, rồi gate
Script không đọc nội dung ảnh. Với mỗi ảnh `needs_reading`, người (hoặc bước sau, khi đã chốt cách đọc) ghi vào `<out>/image_decisions.json`:
```json
{"<hash>": {"action": "read_by_human | read_by_model | ocr | skip", "pii": false, "note": "ảnh chứa gì / vì sao bỏ"}}
```
`pii` bắt buộc khi `face` là `unknown`. Ảnh `pii_person` hoặc `pii: true` không được có `action: read_by_model`. Bạn (Claude) **không mở ảnh** để tự điền: đưa danh sách cho người.

`python3 $SK/gate.py <file hoặc thư mục nguồn> ...` → exit 0 là PASS, 1 là FAIL; ghi `<out>/gate.json` và `<out>/pii_person.json`.

## 5. Bàn giao cho người
Báo bằng con số, lấy từ output của script, không ước lượng:
- số file nguồn, số unit, số ảnh (chỗ đặt / duy nhất / icon / needs_reading / pii_person), kết quả gate;
- từng file: số sheet hoặc slide hoặc trang; ô gộp, shape có chữ, sheet/hàng/cột ẩn (xlsx); trang `short` kèm tỉ lệ diện tích ảnh và trang `needs_ocr` (pdf);
- danh sách ảnh `needs_reading` chưa có quyết định (đường dẫn file + vị trí) để người điền `image_decisions.json`;
- danh sách `pii_person.json` và cảnh báo nếu kiểm mặt người đang là `unknown`;
- mọi dòng FAIL / WARN của gate, nguyên văn.
Không chép nội dung tài liệu khách vào báo cáo; trích bằng ID.

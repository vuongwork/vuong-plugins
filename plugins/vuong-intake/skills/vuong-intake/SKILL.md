---
name: vuong-intake
description: Đọc tài liệu thô khách gửi (.xlsx, .pptx, .pdf, .docx; tiếng Nhật hoặc tiếng Anh) thành một gói intake có cấu trúc: chữ trong ô, shape, comment, slide, trang PDF, đoạn và ô bảng Word, và ảnh (kể cả ảnh WMF/EMF dán từ Visio hoặc Excel, đổi ra PNG), mỗi mục có vị trí (sheet/ô, slide, trang, đoạn) và ID ổn định để yêu cầu sau này trích dẫn ngược. Phân loại ảnh (icon, cần đọc), rồi kiểm bằng gate. Mọi bước là script, không gọi model. Dùng khi người dùng nói "intake tài liệu khách", "đọc tài liệu yêu cầu thô", "đánh số mục nguồn", "lập gói intake", "vuong-intake".
---

# vuong-intake

Thứ tự cố định: **chuẩn bị → đọc (kèm phân loại ảnh) → đánh số → gate**. Không đảo, không bỏ bước. Không gửi ảnh nào cho model, không gọi API nào.

`$SK` = thư mục `scripts/` cạnh file này. Code đọc file nằm ở `$SK/_shared/`: bản chép của phần dùng chung `shared/docread` (cùng bộ code `vuong-trans` dùng), sinh bằng `tools/sync-shared.py` của repo plugin. Không sửa file trong `_shared/`.

## 0. Chuẩn bị
1. Chạy một lần mỗi máy: `python3 $SK/setup_env.py` (PyMuPDF, openpyxl, python-pptx). Dòng cuối nó in ra là `$PY`.
   Script này kiểm trước quyền ghi `~/.vuong-docread` (venv và cache dùng chung). Nếu nó in đoạn `"sandbox": { "filesystem": { "allowWrite": [...] } }` thì đưa nguyên đoạn đó cho người dùng để thêm vào `~/.claude/settings.json` (một lần mỗi máy); trong lúc chờ, venv được tạo trong thư mục tạm và các bước sau vẫn chạy.
2. Cấu hình lấy từ project, không có giá trị riêng của project nào nằm trong plugin. Tạo `intake.config.json` ở thư mục gốc project (mẫu: `intake.config.example.json` cạnh file này), hoặc truyền tham số CLI cùng tên (CLI thắng file):
   - `out`: thư mục gói intake (bắt buộc, qua file hoặc `--out`);
   - `id_prefix`: tiền tố ID, mặc định `SRC`;
   - `short_chars`, `icon_px`, `few_colors`, `few_colors_max_px`: ngưỡng, mặc định 20, 64, 3, 512;
   - `ocr_langs`: ngôn ngữ của chữ trong ảnh cho bước OCR, mặc định `ja,en`.
   Chạy lệnh từ thư mục gốc project để script tìm thấy file cấu hình, hoặc thêm `--config <đường dẫn>`.

## 1. Đọc và phân loại ảnh: một lệnh cho mọi file nguồn
```bash
$PY $SK/read.py <file hoặc thư mục> [...]
```
- `.xlsx`: ô (kèm ô gộp, ô thuộc hàng hoặc cột ẩn), comment, chữ trong shape kèm anchor, ảnh kèm sheet và ô; thống kê sheet, hàng, cột ẩn.
- `.pptx`: chữ từng shape, ô bảng, ghi chú, ảnh kèm số slide và vị trí EMU.
- `.pdf`: chữ theo block từng trang, cờ `short` / `needs_ocr` / `empty`, ảnh nhúng.
- `.docx`: đoạn văn, ô bảng, ảnh kèm đoạn chứa nó.

Mỗi file ghi `<out>/raw/<mã file>.json` và ảnh vào `<out>/images/<mã file>/`. Mã file là 8 ký tự hash nội dung, không dùng tên file vì tên file thường chứa tên khách. File Office tạm `~$*` bỏ qua. File loại khác (ảnh rời, email…) bị bỏ qua và gate sẽ FAIL kèm tên file. File không đọc được vẫn có raw với 0 mục, gate FAIL kèm tên file.

Ảnh WMF/EMF (sơ đồ, bảng dán từ Visio hoặc Excel) được đổi thêm ra `<tên>.png`: trong pptx cắt từ bản render của slide, trong xlsx và docx đổi bằng LibreOffice. Việc này cần LibreOffice chạy được: trong sandbox LibreOffice không khởi động được, `read.py` ghi lý do vào `notes` của raw và gate báo WARN. Khi đó xin người dùng cho chạy lại đúng lệnh `read.py` ngoài sandbox.

Cuối lệnh, `read.py` phân loại mọi ảnh của mọi file đã đọc vào `<out>/images.json`: bỏ trùng theo SHA-256; `icon` khi cạnh dài pixel gốc < 64, hoặc đúng 1 màu chủ đạo, hoặc 2 đến 3 màu chủ đạo và cạnh dài ≤ 512 px; còn lại `needs_reading`. Màu chủ đạo chỉ đếm trên pixel không trong suốt: icon một màu trên nền trong suốt là icon. Ảnh WMF/EMF đã đổi được thì xét trên PNG. Không lọc theo kích thước ảnh trên slide.

## 2. Đánh số
`python3 $SK/number.py` → `<out>/units.json`, ID dạng `<id_prefix>-<mã file>-<S|L|P|D><nn>-<n>` (S = sheet theo thứ tự workbook, L = slide, P = trang, D = phần của docx: thân, header, footnote… theo thứ tự đọc).

## 3. Duyệt ảnh `needs_reading`, rồi gate
Script không đọc nội dung ảnh. Người duyệt từng ảnh `needs_reading` trên trang duyệt chạy ở máy:
```bash
python3 $SK/review.py            # in ra http://127.0.0.1:8770/ ; Ctrl+C để dừng
```
Trang hiện từng ảnh kèm vị trí (file, slide/sheet/trang, tên shape), kích thước, chữ nằm cạnh ảnh, và cho chọn cách xử lý, đánh dấu riêng tư, ghi chú; chọn nhiều ảnh để áp một cách xử lý. Mỗi thay đổi lưu ngay vào `<out>/image_decisions.json`. Server chỉ nghe ở 127.0.0.1. Trong sandbox của Claude Code, trình duyệt của người dùng không vào được server chạy trong sandbox: chạy lệnh này ngoài sandbox, hoặc đưa lệnh cho người dùng tự chạy (`! python3 …`).

Khuôn file `image_decisions.json` (trang duyệt ghi ra, không cần sửa tay):
```json
{"<hash>": {"action": "read_by_human | read_by_model | ocr | skip", "note": "ảnh chứa gì / vì sao bỏ"}}
```
Ảnh chọn `ocr` được đọc bằng OCR trên máy (`ocr.py`, xem dưới); nút "Duyệt xong" trên trang tự chạy `ocr.py` rồi gate, gate PASS thì server tự dừng.

Plugin không tự nhận diện mặt người. Ảnh người duyệt coi là riêng tư (ví dụ ảnh chụp người) thì thêm `"pii": true`; ảnh đó không được có `action: read_by_model`. Bạn (Claude) **không mở ảnh** để tự điền: đưa danh sách cho người.

Ảnh chọn `ocr`: `python3 $SK/ocr.py` đọc chữ bằng engine OCR có trên máy (Windows OCR, Apple Vision, Tesseract, EasyOCR; không gửi đi đâu), ghi `<out>/ocr.json` rồi tự chạy lại `number.py`. Mỗi dòng chữ thành một unit `ocr_text`, ID `<ID ảnh>-T<n>`, `pos` gồm ID ảnh và khung chữ (pixel); ID của các unit khác không đổi. Không có engine thì script dừng và in cách cài. Ảnh OCR không ra chữ: gate báo WARN, đổi ảnh đó sang `read_by_human` hoặc `read_by_model`.

`python3 $SK/gate.py <file hoặc thư mục nguồn> ...` → exit 0 là PASS, 1 là FAIL; ghi `<out>/gate.json` và `<out>/pii_person.json`. Gate FAIL khi một file nguồn cho ra 0 mục (không chữ, không ảnh) và ghi đúng tên file đó, và khi ảnh chọn `ocr` chưa được đọc.

## 4. Bàn giao cho người
Báo bằng con số, lấy từ output của script, không ước lượng:
- số file nguồn, số unit, số ảnh (chỗ đặt / duy nhất / icon / needs_reading / pii / WMF-EMF đã đổi ra PNG), số ảnh OCR và số dòng OCR, kết quả gate;
- từng file: số sheet hoặc slide hoặc trang hoặc đoạn; ô gộp, shape có chữ, sheet/hàng/cột ẩn (xlsx); trang `short` kèm tỉ lệ diện tích ảnh và trang `needs_ocr` (pdf);
- danh sách ảnh `needs_reading` chưa có quyết định (đường dẫn file + vị trí) để người điền `image_decisions.json`;
- danh sách `pii_person.json` (ảnh người duyệt đánh dấu `pii`);
- đoạn cấu hình sandbox nếu `setup_env.py` đã in ra;
- mọi dòng FAIL / WARN của gate, nguyên văn.
Không chép nội dung tài liệu khách vào báo cáo; trích bằng ID.

# vuong-intake

Đọc tài liệu thô khách gửi (`.xlsx`, `.pptx`, `.pdf`; tiếng Nhật hoặc tiếng Anh) thành gói intake có cấu trúc: mỗi đoạn chữ và mỗi ảnh có vị trí (sheet và ô, slide, trang) và một ID ổn định, để yêu cầu viết ở bước sau trích dẫn ngược về đúng chỗ trong tài liệu gốc. Mọi bước là script cục bộ, không gọi model.

## Cài đặt
```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install vuong-intake@vuong-plugins
```

## Cách dùng
Nói với Claude: "intake mấy file khách gửi trong thư mục này", "lập gói intake", "vuong-intake". Skill chạy theo thứ tự cố định: đọc → phân loại ảnh → đánh số → gate.

## Cấu hình theo project
Plugin không chứa giá trị riêng của project nào. Đặt `intake.config.json` ở thư mục gốc project (mẫu: `skills/vuong-intake/intake.config.example.json`) hoặc truyền tham số CLI cùng tên:

| Khoá | Ý nghĩa | Mặc định |
|---|---|---|
| `out` | Thư mục gói intake | bắt buộc |
| `id_prefix` | Tiền tố ID | `SRC` |
| `short_chars` | Trang PDF ít hơn số ký tự này bị gắn cờ `short` | 20 |
| `icon_px` | Ảnh có cạnh dài pixel gốc nhỏ hơn số này là icon | 64 |
| `few_colors`, `few_colors_max_px` | Ảnh có ít màu chủ đạo hơn hoặc bằng `few_colors` và cạnh dài ≤ `few_colors_max_px` là icon (logo) | 3, 512 |

Glossary và số liệu mong đợi để kiểm thử thuộc về project dùng plugin, không đặt trong plugin.

## Gói intake

| File | Script ghi | Nội dung |
|---|---|---|
| `raw/<mã file>.json` | `read_xlsx.py`, `read_pptx.py`, `read_pdf.py` | Chữ và ảnh của một file nguồn kèm vị trí, thống kê |
| `images/<mã file>/` | ba script đọc | Ảnh xuất ra từ file nguồn |
| `images.json` | `triage.py` | Ảnh duy nhất theo hash: `icon` / `needs_reading`, `face` |
| `units.json` | `number.py` | Mọi unit kèm ID `<id_prefix>-<mã file>-<S|L|P><nn>-<n>` |
| `image_decisions.json` | người duyệt | Quyết định cho từng ảnh `needs_reading` |
| `gate.json`, `pii_person.json` | `gate.py` | Kết quả gate, danh sách ảnh người |

Mã file là 8 ký tự đầu SHA-1 của nội dung file, không lấy tên file (tên file thường chứa tên khách).

## Yêu cầu
- Python 3. `scripts/setup_env.py` tạo venv riêng với openpyxl và PyMuPDF (đo trên Linux: 48 giây, 330 MB).
- Tuỳ chọn `scripts/setup_env.py --face`: thêm OpenCV 4.x để phát hiện mặt người offline (đo: 26 giây, thêm khoảng 160 MB). Bộ phát hiện Haar có thể bắt nhầm; mọi ảnh bị gắn `pii_person` cần người xem lại.
- Mới kiểm thử trên Linux.

## Việc còn để ngỏ (TODO)
- **Cách đọc nội dung ảnh** (model, OCR hay kết hợp): chưa chốt, chờ số đo so sánh. Phiên bản này chỉ xuất danh sách `needs_reading` và bắt người ghi quyết định vào `image_decisions.json`; gate FAIL khi còn ảnh chưa có quyết định.
- **Che tên riêng (tên công ty, tên người)**: không làm trong plugin này. Việc này thuộc `find_entities.py` của plugin `vuong-trans`, đang được sửa riêng; cách một plugin gọi plugin khác chưa chốt.
- **PDF scan** (trang `needs_ocr`): chỉ gắn cờ, chưa chạy OCR; gate báo WARN.
- **Định dạng khác** (`.docx`, `.xls`, ảnh rời, email): chưa đọc; gate FAIL và ghi tên file.
- Ảnh EMF/WMF trong Office: PyMuPDF không giải mã được, nên luôn vào `needs_reading` với `pixels: null`.

# vuong-intake

Đọc tài liệu thô khách gửi (`.xlsx`, `.pptx`, `.pdf`, `.docx`; tiếng Nhật hoặc tiếng Anh) thành gói intake có cấu trúc: mỗi đoạn chữ và mỗi ảnh có vị trí (sheet và ô, slide, trang, đoạn văn) và một ID ổn định, để yêu cầu viết ở bước sau trích dẫn ngược về đúng chỗ trong tài liệu gốc. Mọi bước là script cục bộ, không gọi model.

## Cài đặt
```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install vuong-intake@vuong-plugins
```

## Cách dùng
Nói với Claude: "intake mấy file khách gửi trong thư mục này", "lập gói intake", "vuong-intake". Skill chạy theo thứ tự cố định: chuẩn bị → đọc (kèm phân loại ảnh) → đánh số → gate.

Code đọc file là phần dùng chung `shared/docread` của repo (cùng bộ code `vuong-trans` dùng), chép vào `skills/vuong-intake/scripts/_shared/` bằng `tools/sync-shared.py`.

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
| `raw/<mã file>.json` | `read.py` | Chữ và ảnh của một file nguồn kèm vị trí, thống kê |
| `images/<mã file>/` | `read.py` | Ảnh xuất ra từ file nguồn; ảnh WMF/EMF có thêm bản `.png` |
| `images.json` | `read.py` | Ảnh duy nhất theo hash: `icon` / `needs_reading` |
| `units.json` | `number.py` | Mọi unit kèm ID `<id_prefix>-<mã file>-<S|L|P><nn>-<n>` |
| `image_decisions.json` | người duyệt, trên trang `review.py` | Quyết định cho từng ảnh `needs_reading` |
| `gate.json`, `pii_person.json` | `gate.py` | Kết quả gate, danh sách ảnh người duyệt đánh dấu `pii` |

Mã file là 8 ký tự đầu SHA-1 của nội dung file, không lấy tên file (tên file thường chứa tên khách).

## Yêu cầu
- Python 3. `scripts/setup_env.py` tạo venv riêng với PyMuPDF, openpyxl, python-pptx, nằm ở `~/.vuong-docread/env/` (dùng chung với `vuong-trans`; đặt nơi khác bằng `VINTAKE_HOME`).
- Plugin không tự nhận diện mặt người. Ảnh riêng tư do người duyệt đánh dấu `pii` trong `image_decisions.json`; gate chặn gửi ảnh đó cho model.
- Đổi ảnh WMF/EMF ra PNG cần LibreOffice (hoặc PowerPoint cho pptx). Trong Claude Code sandbox LibreOffice không khởi động được: chạy `read.py` ngoài sandbox cho file có ảnh dạng này.
- Trong Claude Code sandbox, `setup_env.py` in đoạn cấu hình cần thêm vào `~/.claude/settings.json` một lần mỗi máy:
  `"sandbox": { "filesystem": { "allowWrite": ["~/.vuong-trans", "~/.vuong-docread"] } }`
- Mới kiểm thử trên Linux.

## Việc còn để ngỏ (TODO)
- **Cách đọc nội dung ảnh** (model, OCR hay kết hợp): chưa chốt, chờ số đo so sánh. Phiên bản này chỉ xuất danh sách `needs_reading` và bắt người ghi quyết định vào `image_decisions.json`; gate FAIL khi còn ảnh chưa có quyết định.
- **Che tên riêng (tên công ty, tên người)**: chưa làm trong plugin này. Hàm tìm tên riêng `find_entities.py` đã có trong phần dùng chung `_shared/`, chưa nối vào các bước của intake.
- **PDF scan** (trang `needs_ocr`): chỉ gắn cờ, chưa chạy OCR; gate báo WARN.
- **Định dạng khác** (`.xls`, ảnh rời, email): chưa đọc; gate FAIL và ghi tên file.

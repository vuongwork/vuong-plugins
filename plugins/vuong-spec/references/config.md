# `spec.config.json`

Đặt ở thư mục gốc dự án. Mẫu: `templates/spec.config.json`. Đường dẫn tương đối tính từ thư mục chứa file này. Mọi thứ riêng của dự án vào đây; plugin không chứa tên khách, tên dự án hay thuật ngữ nghiệp vụ.

| Khoá | Ý nghĩa | Mặc định |
|---|---|---|
| `intake` | Thư mục gói intake do `vuong-intake` sinh | bắt buộc |
| `out` | Đường dẫn `requirements.json`. `requirements.md` và sổ ID `<tên>.ids.json` nằm cạnh | `spec/requirements.json` (đường dẫn gate `trace.mjs` đọc mặc định) |
| `workDir` | Thư mục làm việc: phần, nháp, bảng đối chiếu, kết quả gate | `spec-work` |
| `language` | Ngôn ngữ viết REQ, AC, NFR, câu hỏi: `vi`, `en`, `ja` | `vi` |
| `glossary` | File glossary của dự án (csv hoặc md). Writer đọc file này | không có |
| `modulePrefix` | Chuỗi đặt trước ID module writer đề xuất, chữ thường, ví dụ `wms-` | `""` |
| `modules` | Danh sách module cố định `[{id, name, text}]`. Có thì writer chỉ dùng các ID này | `[]` (writer đề xuất) |
| `moduleMap` | Gộp hoặc đổi tên module writer đề xuất: `{"id-đề-xuất": "id-mới"}`. Sửa rồi chạy lại từ bước 4 | `{}` |
| `maxPartTokens` | Token ước lượng tối đa của một file phần. Lớn hơn thì ít agent hơn, mỗi agent đọc nhiều hơn | `6000` |
| `acBannedWords` | Chữ cấm trong AC | danh sách theo `language` ở `templates/ac-banned-words.json` |
| `acKeywords` | Chữ AC bắt buộc có | `["Given", "When", "Then"]` |

`out` khác mặc định thì đặt thêm `contracts.config.json` ở thư mục gốc (`{"paths": {"requirements": "<out>"}}`) để các plugin sau và `trace.mjs` tìm được file. Gate của plugin này tự truyền đường dẫn nên không cần.

# `arch.config.json`

Đặt ở thư mục gốc dự án. Mẫu: `templates/arch.config.json`. Đường dẫn tương đối tính từ thư mục chứa file này. Mọi thứ riêng của dự án vào đây; plugin không chứa tên khách, tên dự án hay thuật ngữ nghiệp vụ.

| Khoá | Ý nghĩa | Mặc định |
|---|---|---|
| `requirements` | Đường dẫn `requirements.json` của `vuong-spec` | `spec/requirements.json` |
| `archDir` | Thư mục đầu ra | `arch` (đường dẫn gate đọc mặc định) |
| `workDir` | Thư mục làm việc: brief, nháp, kết quả gate, chi phí | `arch-work` |
| `language` | Ngôn ngữ viết: `vi`, `en` (`ja` viết nội dung tiếng Nhật, tiêu đề tiếng Anh) | `vi` |
| `extraItems` | Hạng mục thêm của ngành: `[{ "key": "handheld", "title": "Thiết bị cầm tay", "text": "loại máy, hệ điều hành, kết nối" }]`. `key` chữ thường, gạch ngang, không trùng 17 hạng mục có sẵn | `[]` |
| `constraints` | Ràng buộc khách đã chốt: `[{ "id": "CST-1", "text": "…" }]`. Writer trỏ được `CST-1` để dẫn số | `[]` |

`requirements` hay `archDir` khác mặc định thì đặt thêm `contracts.config.json` ở thư mục gốc (`{"paths": {"requirements": "…", "codeConfig": "…/code.config.json", …}}`) để các plugin sau tìm được file. Gate của plugin này tự truyền đường dẫn nên không cần.

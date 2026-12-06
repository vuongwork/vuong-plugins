# Privacy

vuong-docsync chạy trên máy người dùng (hoặc server CI của team). Không gọi model AI hay dịch vụ nào ngoài các kết nối dưới đây.

- **Thành viên team** (đọc mirror): chỉ dùng `git` với remote của mirror mà team đã cấu hình. Không cần, và không dùng, tài khoản Microsoft.
- **Người vận hành sync**: đọc (chỉ đọc) thư mục tài liệu trên SharePoint / OneDrive qua Microsoft Graph (`graph.microsoft.com`, đăng nhập tại `login.microsoftonline.com`), quyền `Files.Read.All` và `User.Read`. Phiên đăng nhập lưu trong `~/.docsync/token_cache.json` (hoặc `$DOCSYNC_HOME`) trên chính máy đó, quyền 600; không gửi đi đâu.
- **Cài lần đầu**: tải msal, requests, openpyxl, lxml từ pypi.org, files.pythonhosted.org vào venv riêng `~/.vuong-docsync/venv`.
- Mirror chứa bản sao tài liệu và tên người sửa từng version (lấy từ lịch sử version của SharePoint). Mirror chỉ được push lên remote khi chạy `sync --push`; ai đọc được remote đó thì đọc được tài liệu, nên đặt quyền repo mirror như quyền thư mục gốc trên SharePoint.

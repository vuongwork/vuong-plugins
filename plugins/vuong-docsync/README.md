<p align="center"><img src=".claude-plugin/icon.png" alt="vuong-docsync logo" width="120"></p>

<p align="center">
  Made by <b>Vuong Pham</b> · <a href="https://github.com/vuongwork">@vuongwork</a><br>
</p>

# vuong-docsync

Tài liệu thiết kế Excel (REQ / BD / DD) vẫn **sửa trên SharePoint** như cũ. docsync tạo từ đó một **mirror git chỉ đọc**: mỗi version trên SharePoint là một commit, đúng người sửa và giờ sửa; diff và `blame` theo từng ô (giá trị, màu, chữ đỏ / gạch ngang một phần, ô gộp, comment, ảnh, shape, data validation); báo cáo `CHANGES.html` vẽ sheet như Excel và đánh dấu ô đổi; `view/<sheet>.md` là text cho người và AI đọc.

Plugin dùng chung cho mọi dự án: không chứa dự án, tenant hay tài khoản nào. Cấu hình của dự án (`docsync.json`) chỉ được tạo trong dự án, khi chạy `/vuong-docsync:setup`.

## Cài đặt
```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install vuong-docsync@vuong-plugins
```
Hoặc cài một lệnh từ shell: `claude plugin install vuong-docsync --marketplace vuongwork/vuong-plugins`.
Cập nhật: `/plugin marketplace update vuong-plugins`.

## Cách dùng

Có hai vai. Phần lớn mọi người chỉ là **thành viên team**.

### Thành viên team (đọc tài liệu): không cấu hình gì
1. Xin quyền **đọc** repo mirror của dự án trên GitLab / GitHub.
2. `git clone <url mirror>`, `cd <mirror>`, `claude`.
3. Hỏi tự nhiên: "DD màn Login vừa đổi gì?", "ai sửa ô AF12 của sheet Screen?", "spec màn Login nói gì về nút Search?". Trước khi đọc, Claude kiểm tra mirror có cũ không và nhắc `git pull`.

Không cần tài khoản Microsoft hay `docsync.json`.

| Lệnh | Việc |
|---|---|
| `/vuong-docsync:status` | Mirror có cũ không, ai vừa sửa gì |
| `/vuong-docsync:changes [-n N] [--since <mốc>]` | Thay đổi theo từng ô |
| `/vuong-docsync:view "<tài liệu>" [version]` | Mở báo cáo trực quan |
| `/vuong-docsync:blame "<tài liệu>" "<sheet>" [chữ]` | Ai sửa từng ô |
| `/vuong-docsync:setup` | (Người vận hành, một lần) cấu hình dự án |
| `/vuong-docsync:sync [--open] [--push]` | (Người vận hành) lấy version mới từ SharePoint |

### Người vận hành (cài cho dự án, một lần)
| # | Việc | Ai làm |
|---|---|---|
| 1 | Xin IT đăng ký một app trong tenant công ty: quyền Microsoft Graph **delegated** `Files.Read.All`, `User.Read`; bật *Allow public client flows*. IT gửi lại **client ID** và **tenant ID** | Người vận hành → IT |
| 2 | Tạo repo mirror trống trên GitLab / GitHub; một **deploy key có quyền ghi** cho máy chạy sync; bảo vệ nhánh `main` (chỉ deploy key được push, tắt force push); team chỉ có quyền đọc | Chủ repo |
| 3 | Ở thư mục sẽ chạy sync: `/vuong-docsync:setup`. Claude hỏi client ID, tenant ID, link thư mục SharePoint, URL repo mirror, rồi tạo `docsync.json` (không ghi đè file có sẵn), tạo mirror, đăng nhập Microsoft (mở link, nhập mã) và đếm file Excel thấy được | Người vận hành |
| 4 | `/vuong-docsync:sync --open`, xem báo cáo; rồi `--push` | Người vận hành |
| 5 | Chạy định kỳ: GitLab runner theo `deploy/gitlab/SETUP.md` trong repo của tool | Người vận hành |

Không dùng Claude Code: `python3 <plugin>/scripts/docs.py setup --client-id <ID> --tenant <tenant ID> --folder "<link>" [--remote <git url>]`.

**Chưa có quyền từ IT:** tải hoặc chép file Excel về một thư mục, giữ cây thư mục như trên SharePoint. Chạy `/vuong-docsync:setup` với thư mục đó (`--local`), rồi `/vuong-docsync:sync`. Mỗi lần chạy, file nào khác bản trong mirror thì thành một version (`L1, L2…`). Người sửa lấy từ thuộc tính "người lưu cuối" của file. Các lần lưu giữa hai lần chạy gộp thành một version. Tải file từ danh sách file (chọn file → Download), không dùng "Download a copy" trong Excel web: cách này làm mất tên người sửa. File tải lần hai (`X (1).xlsx`, `Copy of X.xlsx`) vẫn tính là tài liệu X. File đổi tên mà nội dung giống ≥ 80% thì giữ lịch sử cũ. Tên mới khác hẳn chỉ được thêm khi chạy kèm `--new`.

**Lệnh ngắn** (như `scripts` trong `package.json`): thêm vào `docsync.json` `"scripts": { "up": "sync --open --push" }`, rồi gõ `docs up`.

## Yêu cầu
- **Python 3.10+** và **git**. Lần chạy đầu, plugin tự tạo venv riêng `~/.vuong-docsync/venv` và cài `msal`, `requests`, `openpyxl`, `lxml` từ pypi.org.
- Thành viên team: chỉ cần quyền đọc repo mirror.
- Người vận hành: app do IT cấp (bước 1), hoặc chế độ thư mục trên máy.
- Đã chạy thật trên Linux. Windows và macOS chưa kiểm thử. Gặp lỗi xin báo ở [Issues](https://github.com/vuongwork/vuong-plugins/issues).

## Kiểm thử
Repo của tool có 20 test tự động (`unittest`): chế độ thư mục trên máy, ghép dòng (bộ tình huống chèn / xóa / dời / sắp xếp dòng, có đáp án đúng), converter, báo cáo HTML. So sánh với dữ liệu thật: chế độ thư mục cho kết quả giống hệt chế độ lấy qua Microsoft Graph.

## Giới hạn
- Biểu đồ, SmartArt, OLE chưa vẽ được trong báo cáo: hiện khung "mở file gốc để xem".
- Bảng bị sắp xếp lại cả bảng (Data → Sort): ghép dòng đúng khoảng 80%; dòng không ghép được hiện thành "xóa + thêm", không mất thay đổi nào.
- Lấy từ SharePoint mới chạy thật với OneDrive cá nhân; với SharePoint công ty mới kiểm tra phần đọc link thư mục (offline).

`scripts/docsync/` là bản chép package `docsync` của tool, sinh bằng `tools/build_plugin.py`. Không sửa tay.

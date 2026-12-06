# vuong-docsync

Tài liệu thiết kế Excel (REQ / BD / DD) vẫn **sửa trên SharePoint** như cũ. docsync tạo từ đó một **mirror git chỉ đọc**:

- mỗi version trên SharePoint là một commit, đúng người sửa và giờ sửa;
- diff theo từng ô (giá trị, màu, chữ đỏ / gạch ngang một phần, ô gộp, ảnh, màu tab) và `blame` theo từng ô;
- `CHANGES.html`: báo cáo trực quan, sheet vẽ như Excel, ô đổi được đánh dấu;
- `view/<sheet>.md`: text cho người và AI đọc (kèm tên cột của bảng); `CLAUDE.md` dạy AI đọc đúng.

## Cài đặt
```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install vuong-docsync@vuong-plugins
```
Cần **Python 3.10+** và **git**. Lần chạy đầu plugin tự tạo venv riêng (`~/.vuong-docsync/venv`).

## Thành viên team: không cần cấu hình gì
```
git clone <url mirror của team>
cd <mirror>
claude
```
Rồi hỏi: "DD màn Login vừa đổi gì?", "ai sửa ô AF12 của sheet Screen?", "spec màn Login nói gì về nút Search?". Không cần tài khoản Microsoft.

| Lệnh | Việc |
|---|---|
| `/vuong-docsync:status` | Mirror có cũ không, ai vừa sửa gì |
| `/vuong-docsync:changes [-n N] [--since <mốc>]` | Thay đổi theo từng ô |
| `/vuong-docsync:view "<tài liệu>" [version]` | Mở báo cáo trực quan |
| `/vuong-docsync:blame "<tài liệu>" "<sheet>" [chữ]` | Ai sửa từng ô |
| `/vuong-docsync:setup` | (Người vận hành, một lần) cấu hình dự án |
| `/vuong-docsync:sync [--open] [--push]` | (Người vận hành) lấy version mới từ SharePoint |

## Người vận hành sync: cài một lần cho mỗi dự án
Plugin dùng chung cho mọi dự án, không chứa tài khoản hay app của ai. Mỗi dự án xin IT của mình một app đọc SharePoint, rồi:

1. Xin IT (mẫu: `deploy/XIN-QUYEN-IT.md` trong repo của tool) → nhận **client ID** và **tenant ID**.
2. Mở Claude Code ở thư mục sẽ chạy sync, gõ `/vuong-docsync:setup`. Claude hỏi client ID, tenant ID, link thư mục SharePoint, rồi:
   - tạo `docsync.json` (không ghi đè file có sẵn);
   - tạo mirror, gắn remote GitLab nếu có;
   - đăng nhập Microsoft (mở link, nhập mã) và đếm file Excel trong thư mục.
3. `/vuong-docsync:sync --open`.

Không dùng Claude Code: `python3 <plugin>/scripts/docs.py setup --client-id <ID> --tenant <tenant ID> --folder "<link>" [--remote <git url>]`.

**Chưa có quyền Microsoft Graph:** tải hoặc chép file Excel về một thư mục (giữ cây thư mục như trên SharePoint), `/vuong-docsync:setup` với thư mục đó (hoặc `docs.py setup --local "<thư mục>"`), rồi `/vuong-docsync:sync`. Mỗi lần chạy, file nào khác bản trong mirror thì thành một version (`L1, L2…`). Người sửa và giờ sửa lấy từ thuộc tính "người lưu cuối" trong file. Các lần lưu giữa hai lần chạy bị gộp thành một version. File tải về lần hai (`X (1).xlsx`, `Copy of X.xlsx`) vẫn tính là tài liệu X; file đổi tên mà nội dung giống ≥ 80% một tài liệu đã có thì giữ lịch sử của tài liệu đó; tên mới khác hẳn chỉ được thêm khi chạy kèm `--new`.

**Lệnh ngắn** (như `scripts` trong `package.json`): thêm vào `docsync.json`
```json
"scripts": { "check": "status --local local-src", "up": "sync --local local-src --open --push" }
```
rồi gõ `docs check`, `docs up` (chữ thêm sau được nối vào, ví dụ `docs up --new`). Chạy định kỳ trên server CI GitLab: xem `deploy/gitlab/SETUP.md` trong repo của tool.

## Code
`scripts/docsync/` là bản chép package `docsync` của tool, sinh bằng `tools/build_plugin.py` trong repo của tool. Không sửa tay.

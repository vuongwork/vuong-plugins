# Cài docsync chạy định kỳ trên server CI (GitLab)

Phần của plugin `vuong-docsync` (thư mục `deploy/gitlab/`). Máy của người dùng chỉ cần cài plugin; trang này dành cho **server** chạy sync theo lịch, nơi không có Claude Code: server cài cùng code đó thẳng từ GitHub.

Các file mẫu ở cạnh trang này: `gitlab-ci.yml` (file CI), `runner-setup.sh` (dựng runner), `docsync.json.example`. Lấy về server bằng `curl -fsSLO https://raw.githubusercontent.com/vuongwork/vuong-plugins/main/plugins/vuong-docsync/deploy/gitlab/<tên file>`.

```
SharePoint ──(đọc, Graph API)──▶ server CI: GitLab Runner chạy "docs sync --push" mỗi 10 phút
                                       │
                                       ▼
                         GitLab: project mirror (chỉ đọc) ──▶ team / khách hàng / AI: git clone, git pull
```

- **Project mirror** trên GitLab, ví dụ `design-docs`: repo do tool tạo ra, kèm thư mục `.docsync/` của dự án (file CI `.docsync/ci/gitlab-ci.yml`, chép từ `gitlab-ci.yml` ở đây; ghi chú vận hành nếu có). Runner và lịch chạy đặt ở project này. Chỉ job được push vào; mọi người khác chỉ đọc.
- **Code của tool**: plugin `vuong-docsync` trên GitHub (`vuongwork/vuong-plugins`, thư mục `plugins/vuong-docsync`). Job cài từ đó mỗi lần chạy, nên server phải vào được github.com.
- **Server CI**: giữ phiên đăng nhập Microsoft, bản clone của mirror và các file đã tải về, trong thư mục `/srv/docsync`.

Hướng dẫn viết cho server **Linux**. Server Windows thì xem phần cuối.

---

## Cách nhanh: `runner-setup.sh` (Linux)

Script `runner-setup.sh` (ở đây; tải về server bằng `curl` như trên) làm các mục 2, 3 và 5 dưới đây. Chạy được nhiều lần, không ghi đè thứ đã có.

| Bước | Lệnh | Ai làm thêm |
|---|---|---|
| 1. Thư mục `/srv/docsync` + khóa SSH của runner | `sudo bash runner-setup.sh key` | Gắn khóa in ra vào repo mirror: Deploy keys, **có quyền ghi** |
| 2. Đăng ký runner | `sudo bash runner-setup.sh register https://<gitlab> <runner token>` | Lấy token: project mirror → Settings → CI/CD → Runners → New project runner, tag `docsync` |
| 3. Clone mirror **đang có** bằng khóa đó | `sudo bash runner-setup.sh mirror git@<gitlab>:<nhóm>/<mirror>.git` | — |
| 4. Thử khung, chưa sync | GitLab: Build → Pipelines → Run pipeline, biến `DOCSYNC_CHECK=1` | Job `check` cài tool rồi chạy `docs status` (đọc mirror bằng deploy key) |
| 5. Khi IT gửi app | `sudo -iu gitlab-runner`, rồi `DOCSYNC_CONFIG=/srv/docsync/docsync.json DOCSYNC_HOME=/srv/docsync/home /srv/docsync/venv/bin/docs init --client-id <ID> --tenant <tenant ID> --folder "<link>"` | Đăng nhập bằng mã thiết bị |
| 6. Đặt lịch | Mục 6 | — |

Từ khi runner chạy theo lịch, **chỉ runner push mirror**. Trên máy khác có `docsync.json` (ví dụ máy người vận hành, `.docsync/docsync.json` của mirror), thêm `"push": "ci"`:
- `docs sync` / `docs push` từ chối chạy, để hai nơi không cùng ghi một mirror;
- `docs pull` lấy về các version runner đã sync; lệnh ngắn nên đổi thành `"up": "pull --open"`;
- nút **Sync** trên trang `docs view` thành **Lấy bản mới**, không có nút Push. Máy team (không có `client_id`) cũng vậy.

Trước mỗi lần sync và push, tool tự kéo bản mới của mirror chung về (chỉ fast-forward), nên bản clone của runner bị chậm cũng không tạo lại version đã có.

## 1. Chuẩn bị (làm 1 lần)

| Cần có | Ghi chú |
|---|---|
| Python **3.10+**, `git`, `python3-venv` | `sudo apt install python3 python3-venv git` |
| **GitLab Runner**, loại **shell executor** | Job chạy thẳng trên server nên dùng được file đăng nhập có sẵn ở đó |
| Tài khoản Microsoft **có quyền đọc** thư mục tài liệu trên SharePoint | Nên dùng một tài khoản riêng, chỉ có quyền đọc, nếu công ty cho phép |
| **App đăng nhập (client id)** | Xem mục 3 |

## 2. Cài và đăng ký Runner

```bash
# cài gitlab-runner theo https://docs.gitlab.com/runner/install/linux-repository.html
sudo gitlab-runner register \
  --url https://<gitlab-cua-ban> \
  --token <runner token: project mirror > Settings > CI/CD > Runners > New project runner> \
  --executor shell \
  --description "docsync server"
```
Khi tạo runner trên GitLab, đặt **tag `docsync`**. Job trong `.gitlab-ci.yml` chỉ chạy trên runner có tag này.

## 3. Thư mục và cấu hình trên server

```bash
sudo mkdir -p /srv/docsync/home
sudo chown -R gitlab-runner: /srv/docsync
sudo chmod 700 /srv/docsync/home          # nơi lưu phiên đăng nhập
```

Tạo `/srv/docsync/docsync.json` theo mẫu `docsync.json.example`:

```json
{
  "client_id": "<application (client) id>",
  "authority": "organizations",
  "folder": "https://<congty>.sharepoint.com/sites/<site>/Shared%20Documents/<duong-dan>/DD",
  "mirror": "mirror",
  "cache": "cache"
}
```

- **`folder`**: mở thư mục tài liệu trên SharePoint bằng trình duyệt, copy link trên thanh địa chỉ và dán vào. Link dạng `.../Forms/AllItems.aspx?id=...` cũng dùng được. Muốn theo dõi nhiều thư mục (REQ, BD, DD) thì trỏ vào **thư mục cha** chứa chúng.
- **`authority`**: `organizations` cho SharePoint công ty. Nếu biết tenant thì ghi tenant id hoặc domain, ví dụ `congty.onmicrosoft.com`.
- **`client_id`**, **`authority`**: app do IT đăng ký trong tenant công ty (nội dung cần xin: mục *What to ask IT* trong `README.md` của plugin). Không dùng app trên tài khoản cá nhân. Cách nhanh nhất: chạy `docs init` như hộp *Cách nhanh* ở dưới, lệnh tự ghi file này.
- **`mirror`** và **`cache`** là đường dẫn tương đối tính từ file cấu hình, tức `/srv/docsync/mirror` và `/srv/docsync/cache`.

## 4. Cài tool và đăng nhập Microsoft (1 lần)

```bash
sudo -iu gitlab-runner
export DOCSYNC_CONFIG=/srv/docsync/docsync.json DOCSYNC_HOME=/srv/docsync/home
python3 -m venv /srv/docsync/venv
/srv/docsync/venv/bin/pip install "git+https://github.com/vuongwork/vuong-plugins.git@main#subdirectory=plugins/vuong-docsync"
/srv/docsync/venv/bin/docs whoami
```
`docs whoami` in ra một đoạn kiểu: *"To sign in, use a web browser to open https://microsoft.com/devicelogin and enter the code ABCD-1234"*. Mở link đó trên **máy bất kỳ** (laptop, điện thoại), nhập mã và đăng nhập tài khoản ở mục 1. Thấy `Signed in as: ...` là xong.

- **Phải chạy bằng user `gitlab-runner`**, đúng user mà job dùng, nếu không job sẽ không thấy phiên đăng nhập.
- **Phiên đăng nhập** nằm ở `/srv/docsync/home/token_cache.json`. File này quan trọng như mật khẩu: **không** đưa vào biến CI/CD của GitLab hay vào repo.
- **Phiên tự gia hạn** mỗi lần job chạy. Chỉ phải đăng nhập lại khi: 90 ngày không chạy lần nào, tài khoản đổi mật khẩu, hoặc IT bật chính sách bắt đăng nhập lại định kỳ. Khi đó job **báo lỗi** "Not signed in to Microsoft..." và GitLab gửi email báo pipeline thất bại; chỉ cần làm lại bước `docs whoami` ở trên.

## 5. Tạo mirror lần đầu và nối với GitLab

1. Trên GitLab, tạo project **trống** cho mirror, ví dụ `design-docs`.
2. Tạo khóa SSH cho server và cho phép khóa này push vào mirror:
   ```bash
   sudo -iu gitlab-runner
   ssh-keygen -t ed25519 -N "" -f ~/.ssh/docsync_mirror
   cat ~/.ssh/docsync_mirror.pub
   ```
   Trong project mirror: **Settings > Repository > Deploy keys**, thêm khóa vừa in ra và đánh dấu **Grant write permissions**.
   Cấu hình SSH dùng khóa đó, trong file `~/.ssh/config`:
   ```
   Host gitlab-docsync
     HostName <gitlab-cua-ban>
     User git
     IdentityFile ~/.ssh/docsync_mirror
   ```
3. Tạo mirror từ toàn bộ lịch sử trên SharePoint (mỗi version một commit), rồi push:
   ```bash
   export DOCSYNC_CONFIG=/srv/docsync/docsync.json DOCSYNC_HOME=/srv/docsync/home
   /srv/docsync/venv/bin/docs sync
   git -C /srv/docsync/mirror remote add origin git@gitlab-docsync:<nhom>/design-docs.git
   /srv/docsync/venv/bin/docs sync --push
   ```
4. Trong project mirror: **Settings > Repository > Protected branches**, đặt nhánh `main` thành *Allowed to push: chỉ deploy key ở trên*, *Allowed to merge: No one*. Như vậy không ai sửa tay được mirror.

## 6. Đặt lịch chạy

1. Chép `gitlab-ci.yml` ở đây vào mirror thành `.docsync/ci/gitlab-ci.yml` rồi push (bằng deploy key, vì `main` đã khóa). Ở project mirror: Settings → CI/CD → General pipelines → **CI/CD configuration file** = `.docsync/ci/gitlab-ci.yml`.
2. Trong project mirror: **Build > Pipeline schedules > New schedule**:
   - Interval: **Custom** `*/10 * * * *` (10 phút/lần; muốn nhanh hơn thì `*/5`).
   - Target branch: `main`.
3. Bấm **Run** ở schedule vừa tạo để thử ngay. Log của job sẽ giống:
   ```
   [10:20:01] 3 file(s) in 'DD'
     + DD/Screens/(SCR010) Order Entry v2.0 (Order team, ...): 2 sheet(s) changed: Items, Messages
     report: docs view "DD/Screens/(SCR010) Order Entry"
     1 new version(s) mirrored in 12.3s
     pushed
   ```
   Không có gì mới thì log ghi `up to date`; job vẫn chạy bước push, nên nếu lần trước push lỗi thì lần này sẽ push bù.

Ghi chú:
- **Khoảng thời gian chỉ là độ trễ**, không gom thay đổi: mỗi lần chạy, tool đọc toàn bộ lịch sử version trên SharePoint và lấy mọi version chưa có, mỗi version một commit với đúng người sửa và giờ sửa.
- **Hai lần chạy không bao giờ chồng nhau** (`resource_group`). Nếu một lần chạy lâu hơn 10 phút, lần sau sẽ chờ.
- **Tool tự cập nhật:** mỗi lần chạy, job cài lại tool từ nhánh `main` của `vuongwork/vuong-plugins` (biến `DOCSYNC_TOOL`). Muốn giữ một bản cố định thì đổi `@main` thành một tag hoặc commit.
- **Server GitLab tự cài** có thể giới hạn lịch chạy dày nhất. Nếu lịch `*/5` không chạy đúng giờ, hỏi admin về cấu hình `pipeline_schedule_worker_cron`.

## 7. Team dùng mirror

Mỗi người chỉ cần cài plugin `vuong-docsync` (xem `README.md` của plugin) và clone mirror:
```bash
git clone <url mirror>      # không cần tài khoản Microsoft
docs pull                   # lấy thay đổi mới (hoặc git pull; nút "Lấy bản mới" trên docs view)
```
- Mở Claude Code trong bản clone rồi hỏi, hoặc dùng `/vuong-docsync:status`, `changes`, `view`, `blame`. File `CLAUDE.md` của mirror hướng dẫn AI cách đọc.
- **Báo cáo trực quan**: `/vuong-docsync:view` vẽ báo cáo của version bất kỳ.
- **Thay đổi dạng text**: `CHANGES.md` và `CHANGELOG.md`, hoặc commit trên GitLab.

## Kiểm tra nhanh khi có lỗi

| Hiện tượng | Cách xử lý |
|---|---|
| Job báo `Not signed in to Microsoft...` | Đăng nhập lại: mục 4, lệnh `docs whoami` (bằng user `gitlab-runner`) |
| `AADSTS65001` / "Need admin approval" | Admin công ty duyệt quyền Files.Read.All cho app (mục 3) |
| `Cannot open this SharePoint link` | Kiểm tra `folder`: copy lại link thư mục từ trình duyệt; tài khoản đã đăng nhập phải mở được thư mục đó |
| `--push: the mirror ... has no git remote` | Làm lại mục 5, bước 3 |
| Push bị từ chối | Deploy key chưa có quyền ghi, hoặc nhánh `main` chưa cho deploy key push (mục 5, bước 4) |
| `403 You are not allowed to upload code`, kèm nhiều dòng `older than the newest version` | Job đang dùng bản checkout tạm của GitLab thay vì `/srv/docsync/mirror`. Chép lại `gitlab-ci.yml` mới vào `.docsync/ci/` (có `DOCSYNC_MIRROR`) |
| Job không chạy | Runner chưa có tag `docsync`, hoặc runner đang offline (project mirror > Settings > CI/CD > Runners) |

## Server Windows

Giống hệt các bước trên, chỉ khác:
- **Runner:** dùng executor `shell` với PowerShell.
- **Đường dẫn:** ví dụ `D:\docsync`; trong `gitlab-ci.yml` đổi `/srv/docsync` thành đường dẫn đó, `venv/bin/` thành `venv\Scripts\`, `python3` thành `py -3`.
- **Đăng nhập:** chạy `docs whoami` bằng đúng tài khoản Windows mà dịch vụ `gitlab-runner` đang chạy.

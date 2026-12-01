# vuong-test: trang duyệt case (bước 5) qua server — thiết kế ngắn

Ngày: 2026-12-01. Người dùng chọn hướng B trong hội thoại.

## 1. Vì sao

Bước 5 (Approval gate) hiện chỉ in chữ trong chat: bảng độ phủ của `cases-summary.mjs`, khối "Cần đọc tiếp" của
`lint-cases.mjs`, rồi người duyệt đọc `cases.md`. Người dùng muốn **trực quan hơn** — chưa có vướng mắc cụ thể nào
khi duyệt. Thêm vào đó là nguyên tắc đã đặt: mọi bước người dùng quyết đều qua trang server (`http://127.0.0.1:…`),
không đưa file, không mở `file://`.

## 2. Mục tiêu / không làm / phản mục tiêu

- Mục tiêu: một trang đọc được bộ case trong vài phút — độ phủ theo khu vực, chỗ thiếu, dòng `assumption`, dữ liệu
  user cần đưa — và một nút **Duyệt** ghi người duyệt + ngày vào header `cases.md`.
- Không làm: sửa case, thêm case, ghi chú từng case, xử lý chỗ thiếu trên trang (vẫn làm trong chat, rồi tải lại trang).
- Phản mục tiêu: trang ghi gì khác ngoài dòng `Approved by` / `Date`; duyệt được khi còn chỗ thiếu, dòng `assumption`
  hoặc lỗi lint; ghi đè khi `cases.md` đã đổi sau lúc mở trang; mở trang dạng file.

## 3. Các hướng đã cân nhắc

- A. Trang chỉ xem, duyệt trong chat — nhẹ nhất, nhưng bước quyết định nằm ngoài trang (trái nguyên tắc trên).
- **B. Trang xem + nút Duyệt (đã chọn)** — trực quan, quyết định qua trang, chỉ ghi hai dòng header.
- C. Duyệt + sửa trên trang — nhiều việc, ghi đè nhiều chỗ trong `cases.md`; chưa cần vì chưa có vướng mắc.

## 4. Thiết kế

Lệnh mới: `node $PLUGIN/core/cases-page.mjs W/cases.md [--flows W/flows.md] [--data W/data-plan.md] [--port n] [--no-open]`
— nghe trên 127.0.0.1 (cổng 0 = cổng trống), tự mở trình duyệt trừ khi `--no-open`, in link, chạy tới Ctrl+C.
Từ chối request có Host / Origin lạ (403), như `vuong-design/core/approve.mjs`.

**Trang (GET /)** — đọc lại file mỗi lần tải, nên sửa trong chat xong chỉ cần F5:

```
┌ Cases — <scope> ─────────── 42 case · 3 thiếu · 1 assumption ┐
│ Độ phủ: E1 New ■■■■□ 4/5 │ E2 Edit ■■■ 3/3 │ ...            │
│ Cần xử lý: 3 chỗ thiếu (B4, B9, S2) · 1 assumption (X-002)    │
│ Dữ liệu user đưa: X-010 tài khoản admin …                     │
│ [Lọc: khu vực ▾  layer ▾  priority ▾  type ▾]                 │
│ X-001 e2e high  New → Save rỗng → ERR-001   SRS › Screen!E28  │
│ ...                                                           │
│ Not covered: E5 Help popup — ngoài phạm vi                    │
│ Người duyệt [______]  [Duyệt]  (khoá: còn 3 chỗ thiếu)         │
└───────────────────────────────────────────────────────────────┘
```

- Header của scope (Scope, Environment, Writes data); thanh số: tổng case, chỗ thiếu, assumption, lỗi lint.
- Bảng độ phủ theo khu vực (cùng số liệu `cases-summary.mjs`); chỗ thiếu tô đỏ, dòng `assumption` tô vàng,
  có liên kết nhảy tới.
- Danh sách case dạng thẻ/bảng, lọc theo khu vực, layer, priority, type; mỗi case hiện đủ cột của `cases.md`.
- Dòng `data-plan.md` có `user-provides` / `cannot` kèm case liên quan (chỉ để biết, không khoá nút Duyệt).
- Mục Not covered.
- Đã duyệt rồi: hiện "Đã duyệt bởi <tên> ngày <date>", không có nút.

**Duyệt (POST /approve, body `{ name, sha }`)**:
- Server kiểm lại từ file trên đĩa: lint `cases.md` không lỗi, không còn chỗ thiếu, không còn dòng `assumption`,
  tên không rỗng / không phải giá trị mà `isApproved` từ chối. Sai: 400 kèm danh sách lý do, không ghi gì.
- `sha` khác sha hiện tại của `cases.md` (file đổi sau lúc mở trang): 409 "File đã đổi — tải lại trang", không ghi.
- Ghi: chỉ thay dòng `- Approved by: …   ·   Date: …` (ngày hôm nay YYYY-MM-DD); file cũ chép ra `cases.md.bak`;
  ghi qua file tạm, đọc lại bằng `parseCases` + `isApproved` trước khi thay file thật.
- Trả về bước tiếp theo (như `next.mjs` in), trang hiện nó.

**SKILL.md bước 5**: chạy `cases-page.mjs` thay cho việc in tóm tắt; báo link ở đầu tin riêng. Bản chữ
(`cases-summary.mjs`) giữ làm phương án khi không mở được trình duyệt. Server phải chạy ngoài sandbox để trình duyệt
vào được — ghi rõ trong SKILL.md.

## 5. Các quyết định của Claude (người dùng xem lại)

- Tên lệnh `cases-page.mjs`; giao diện tiếng Anh, theo vuong-test hiện nay (`render-html.mjs`: "Test Report",
  "Needs attention", "Not covered"…; `cases-summary.mjs` in tiếng Anh). Khung chữ trong mục 4 chỉ là phác hoạ.
  CSS theo `STYLE` của `render-html.mjs`, để trang duyệt và báo cáo cùng một kiểu.
- Phần tính độ phủ / chỗ thiếu tách khỏi `cases-summary.mjs` thành hàm dùng chung, để trang và bản chữ cùng số.
- Hàm mở trình duyệt chép từ vuong-design sang vuong-test (mỗi plugin cài độc lập, không import chéo được).
- Dữ liệu `user-provides` / `cannot` không khoá Duyệt — đúng SKILL.md hiện nay (thiếu lúc chạy thì case BLOCKED).

## 6. Để người làm tự quyết

Bố cục chi tiết, màu, cách lọc phía client; cấu trúc test (thêm vào `test/selftest.mjs`: GET trang, POST khi còn
chỗ thiếu → 400, sha cũ → 409, file sạch → 200 + header đúng + có `.bak`).

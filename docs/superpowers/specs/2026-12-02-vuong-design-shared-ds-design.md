# vuong-design: DS chung cho nhiều app (kho DS chung)

Ngày: 2026-12-02. Cập nhật: 2026-12-03 (đối chiếu code 0.11.0, bc82cc6).
Trạng thái: đã duyệt (2026-12-02, gồm phản hồi soát §15). Các điểm "đề xuất" của §15.1, §15.3, §15.4, §15.6 người dùng chốt 2026-12-03; các điểm còn chờ sau lần soát theo 0.11.0 (A-I, §16 dòng 49-57) cũng chốt 2026-12-03. Thay đổi so với bản 2026-12-02: §16.

Đường dẫn code trong doc tính từ `plugins/vuong-design/`, đọc ở commit `bc82cc6` (plugin 0.11.0; lần soát trước ở `905169b`, 0.10.1).

Số plan: plan triển khai doc này là **plan 14** (người dùng chốt 2026-12-03). Plan 11 là UI-check inputs (`docs/superpowers/plans/2026-12-02-vuong-design-plan-11-ui-check-inputs.md`); plan 12 (tầng `ui` của vuong-test) và plan 13 (`raw`, việc C) đã được plan 11 đặt tên (`:181`, `:15`).

## 1. Mục đích và lý do

Một dự án có thể có nhiều app (ví dụ 3 hệ thống, mỗi hệ thống có web và mobile). Các app có thể dùng chung DS ở mức nào cũng được, nên plugin phải xử lý được **mọi trường hợp**, không chỉ cho một dự án:

| # | Trường hợp |
|---|---|
| a | App sau dùng lại nguyên DS, chỉ thêm component mới |
| b | Cùng nền, khác màu thương hiệu |
| c | Phần lớn giống, vài component khác |
| d | DS hoàn toàn khác |
| e | Làm app sau thì phải sửa DS chung, ảnh hưởng ngược app trước |
| f | Các app làm song song, không có app gốc |

Cách dùng Figma cũng phải mở: thường một người dựng Figma và team dev xem. Có tài khoản Pro thì DS chung là một library ở file riêng; không có thì mọi thứ nằm trong một file (trang `Components` + mỗi app một trang).

**Hiện trạng (đã đọc code):**
- Mỗi project (`vd-project.json`) đọc một nguồn: một file HTML (`html`) hoặc các màn của một trang Figma (`source: { kind: 'figma', file, link, page?, screens?, route? }`, plan 10 phần 1). Bắt buộc có đúng một trong hai (`core/project-file.mjs:124-125`; khóa `source`: `:5-10, 30-34`; commit `ca987e4`). ds rút token, vai trò, thang giá trị trong phạm vi nguồn đó (`README.md`, "Design system CLI"). Chưa có khái niệm DS chung.
- Màn trong Figma được nhận diện bằng cặp (mã màn, tên file nguồn) và chỉ tìm trong trang đích, kể cả trong section của trang đó (`core/figma-runtime.js:91, 172, 179, 181`; tên file là `basename` của HTML, `core/layout.mjs:153`). Hai app cùng tên file (ví dụ cùng `screens.html`), cùng mã màn `S1`, cùng một trang thì **app sau dựng đè màn của app trước**. Xem §15.2.
- **Component được nhận diện bằng plugin data `cmp`** trên trang Components (`core/figma-runtime-cmp.js:17`). Giá trị là tên K: `<tên>`, `<tên>/<trục=giá trị, …>` cho từng variant, `icon/<ref>` cho icon (`core/figma-cmp.mjs:8-9`). Bộ variant chia nhiều lô có thêm khóa toàn file `cs:<tên>` trên `figma.root` (`core/figma-runtime-cmp.js:98`). Tên layer không dùng để tìm. Hai project cùng có `Button` thì project sau sửa luôn `Button` của project trước.
- **Biến được tìm theo tên và bị cập nhật khi giá trị khác** (`README.md`, "Figma variables"). Trước 0.11.1, tên màu gốc đánh số theo số lần dùng; từ 0.11.1 số đã cấp được giữ bằng sổ tên (`core/tokens.mjs:377-390`, `core/names-ledger.mjs`). Nhưng mỗi app có sổ riêng, nên `color/c01` của app 2 vẫn có thể là màu khác `color/c01` của app 1. Đẩy app 2 vào cùng file thì app 1 đổi màu. Số này còn đổi khi lên phiên bản: từ 0.11.0 icon svg tô bằng `currentColor` thêm một lần dùng màu, nên số màu gốc có thể dời (`README.md:237`, `core/inventory.mjs:88-92`). Cách chặn: sổ tên màu của từng app (§13). App nguồn Figma thì role giữ đúng tên biến Figma (R4, `core/tokens.mjs:45-50`; commit `c9622b8`); chỉ primitive mới đánh số `cNN`.
- Tên trang màn đặt được theo project (`figma.page`). Trang Components chỉ đổi được bằng cờ `--cmp-page` (`core/figma.mjs:401, 440-441`).

## 2. Mục tiêu, không phải mục tiêu, phản mục tiêu

**Mục tiêu**
- Có một **kho DS chung** chứa token và component đã được người dùng duyệt là "chung". Mỗi app khai báo dùng kho này hoặc không.
- Mỗi lần chạy ds cho một app, plugin so DS của app với kho và chia thành ba nhóm: **trùng**, **mới**, **khác**. Người dùng quyết từng mục trên trang duyệt (cách A: người duyệt quyết, không tự động).
- Tên trong kho cố định: đã vào kho thì không đánh số lại, không đổi tên vì app khác chạy.
- Phần riêng của app không đè lên app khác hay lên kho.
- Sửa phần chung thì mọi app đổi theo. Trước khi Submit, trang duyệt liệt kê **các màn bị ảnh hưởng** ở mọi app.
- Chạy được với cả hai cách dựng Figma: một file, và library (Pro) với mỗi app một file.

**Không phải mục tiêu (bản này)**
- Quản lý phiên bản DS chung (app đứng ở bản cũ). Người dùng đã chốt: **không cần**. Ai cần giữ bản cũ thì dùng cơ chế cập nhật library của Figma.
- Publish library trên Figma. Đây là thao tác của người dùng trong Figma; plugin chỉ ghi ra bước cần làm.
- Nhiều người cùng sửa kho một lúc (mô hình là một người dựng). Chỉ cần chặn việc ghi đè lẫn nhau (§8).

**Phản mục tiêu (chạy được vẫn là thất bại)**
- Chạy một app làm đổi màu, đổi component của app khác mà người dùng không duyệt và không được báo trước.
- Một tên đã vào kho bị đổi hay đánh số lại.
- Plugin tự đưa một mục vào kho hoặc tự sửa kho khi người dùng chưa duyệt.
- Project không khai báo kho chạy khác đi so với hiện nay (một byte kết quả cũng không đổi).
- Tên khách, tên dự án thật trong repo plugin.

## 3. Ràng buộc

- Không phụ thuộc npm; Node ≥ 18, ESM `.mjs`, `node:test`, như phần còn lại của plugin.
- Giới hạn lô Figma như hiện nay: 50 KB với bridge (`core/pipeline.mjs:64`), 400 KB với courier (`core/next.mjs:261, 272`: `next.mjs` truyền `--batch-kb 400` khi route courier; mặc định của `--batch-kb` là 50, khoảng 10-600, `core/figma.mjs:405-410`).
- Runtime khi cài (LF, bỏ dòng chú thích, đo như test):
  - Runtime màn (`core/figma-runtime.js`): ≤ 17 408 B (`test/figma-runtime.test.mjs:82`; người dùng chốt giữ giới hạn này 2026-12-03). Đo 2026-12-03: 16 962 B, còn **446 B**.
  - Runtime component (`core/figma-runtime-cmp.js`): ≤ 16 384 B (`test/figma-cmp.test.mjs:86`). Đo 2026-12-03: 10 758 B, còn 5 626 B.
  - Khóa (app, mã màn, file) và việc tra theo node id (§15.2, §15.7) phải vừa 446 B của runtime màn. Không vừa thì plan nêu số đo và bớt chỗ khác trong runtime; không nâng giới hạn.
- Mọi quyết định đi qua trang có server (`answer.mjs` / `approve.mjs`), không mở file, không ghi tay sổ.
- Plugin phải chạy được với mọi gói Figma và cả hai cách dựng (một file, library). Giới hạn của từng gói là điều kiện plugin phải phát hiện và xử lý, không phải lý do bỏ một cách dựng (§15.1).

## 4. Các hướng đã xét

| Hướng | Nội dung | Được | Mất |
|---|---|---|---|
| **1 (chọn)** | Kho DS chung là một thư mục riêng, có sổ tên. Mỗi app khai báo trỏ tới kho. ds của app so với kho, rồi mở trang duyệt 3 nhóm | Mỗi lần chỉ chạy màn của một app; app nào làm trước cũng được (case f); tên chung cố định; theo khuôn sổ và trang duyệt đã có | Thêm một thư mục và một sổ phải giữ |
| 2 | Một project bao cả 3 app, một lần ds đọc mọi HTML và tự chia | Thấy toàn cảnh | Mỗi lần chạy phải mở lại màn của mọi app trong trình duyệt (cache giữ kết quả proxy và verify của từng màn, `core/cache.mjs:1-2`, nhưng vẫn phải mở trình duyệt để capture, `core/pipeline.mjs:181-196`); vẫn cần sổ tên như hướng 1 |
| 3 | App 1 làm gốc, app sau trỏ vào kết quả của app 1 | Ít code nhất | Lệch về app 1; không hợp case d và f; sửa phần chung thành sửa app 1 |

Người dùng chọn **hướng 1** và **cách A** (người duyệt quyết chung hay riêng).

## 5. Kho DS chung

Một thư mục, mặc định tên `ds-shared/`, do người dùng đặt chỗ. Nội dung:

| File | Nội dung |
|---|---|
| `vd-shared.json` | khai báo kho: `version`, `about`, cấu hình Figma của DS chung (§9) |
| `tokens.json` | token chung, cùng định dạng DTCG với `tokens.json` của ds (primitive, role, component) |
| `tokens.css` | biến CSS của token chung, cùng định dạng `tokens.css` của ds (`core/ds.mjs:19`); đầu vào của `spec-to-html` cho app sau (§7.1) |
| `names.json` | **sổ tên**: cùng định dạng sổ của 0.11.1 (`core/names-ledger.mjs`), thêm `meta` ghi app đưa vào và ngày cho từng số; chỉ thêm, không đổi số |
| `components/<tên>.json` | component chung: khai báo (như `vd-components.json`), chữ ký cấu trúc và bản spec dùng để dựng Figma, lấy từ app đã đưa nó vào |
| `apps.json` | danh sách app đã dùng kho: mã app, đường dẫn project, các mục chung mà app đang dùng (để tính màn bị ảnh hưởng, §7) |
| `hub.lock` | chữ ký nội dung kho hiện tại (§8) |
| `figma-state.json` | trạng thái Figma của phần chung và kết quả thăm dò file đích (§13, §15.1) |

- Kho **không có màn**. Màn luôn thuộc một app.
- Sổ tên theo khuôn sổ ID (`core/ids-ledger.mjs`): mỗi số chỉ đếm lên, tên đã xoá không cấp lại, chạy lại khi không có gì đổi thì không đổi byte nào.
- Lần đầu chưa có kho: app đầu tiên duyệt xong ds, trang duyệt cho chọn "tạo kho từ DS này" (case f: app nào làm trước cũng được).

## 6. Project app

Thêm hai khóa vào `vd-project.json`:

| Khóa | Ý nghĩa |
|---|---|
| `shared` | đường dẫn tới thư mục kho. Không có khóa này thì project chạy y như hiện nay |
| `app` | mã app ngắn (chữ và số, ví dụ `A2`), dùng làm tiền tố tên phần riêng. Bắt buộc khi có `shared` |

Thêm `cmpPage` vào `figma` của project (hiện chỉ có cờ `--cmp-page`), để mỗi cách dựng Figma đặt đúng trang.

- `readProject` hiện từ chối mọi khóa lạ ở gốc (`core/project-file.mjs:121`) và mọi khóa `figma.*` ngoài `out, file, page, route` (`core/project-file.mjs:52, 107`). Phải thêm `shared`, `app`, `figma.cmpPage` vào danh sách nhận.
- `next.mjs` hiện không truyền `--cmp-page` khi in lệnh plan (`core/next.mjs:261`). Phải truyền từ `figma.cmpPage`.
- App nguồn Figma có hai route khác nhau: `source.route` là cách đọc nguồn, `figma.route` là cách gửi bản dựng (`core/project-file.mjs:33-34`). Kho không đổi điều này.

## 7. So với kho và trang duyệt

### 7.1 Ghép cặp

Sau khi ds của app chạy xong (sau bước chuẩn hoá và các câu hỏi hiện có), một bước mới so DS của app với kho:

| Loại | Trùng | Khác | Mới |
|---|---|---|---|
| Token màu, khoảng cách, bo góc, chữ… (primitive) | cùng giá trị với một primitive trong kho | (không có: primitive chỉ là giá trị) | giá trị chưa có trong kho |
| Token vai trò (role) | cùng tên, cùng giá trị | cùng tên, giá trị khác | tên chưa có trong kho |
| Component | cùng tên, cùng chữ ký cấu trúc và trạng thái | cùng tên, chữ ký khác | tên chưa có trong kho |

- Giá trị **gần** một giá trị của kho (ví dụ hai màu lệch 1 đơn vị) đi vào câu hỏi chuẩn hoá hiện có, với giá trị của kho là lựa chọn đề xuất. Đây là đề xuất của mình: chuẩn hoá đã là chỗ hỏi việc gộp giá trị gần nhau.
- Tên role:
  - Nguồn HTML: theo biến CSS trên `:root` (như hiện nay).
  - Nguồn Figma: theo tên biến Figma (R4, `core/tokens.mjs:45-50`); `screen.figma.vars` giữ id và collection của biến (`core/figma-source.mjs:7-9`).
  - Biến từ library (không local) hiện **không thành token**, chỉ có ghi chú tối đa 5 id (`core/figma-source.mjs:18-19`, `core/figma-read.mjs:54, 60-61`). App nguồn Figma dùng library của kho phải đọc thêm khóa biến trước khi ghép cặp (§15.3).
- Từ 0.11.0 (plan 11), một token role đứng cho nhiều biến CSS: `$extensions['vuong-design']` có `var` (biến đặt tên token), `vars` (token chữ: biến cho size, family, lineHeight, weight, letterSpacing) và `aliases` (biến khác thấy trên các lần dùng của role) (`core/tokens.mjs:34-39, 500-504`). Gốc `tokens.json` có `$extensions['vuong-design'].untokenised`: biến CSS thấy trên lần dùng mà không thành token, kèm giá trị và lý do (`core/tokens.mjs:47-55, 565`). `varIndex` tra tên biến CSS ra đường dẫn token qua cả bốn nguồn này (`core/token-vars.mjs:21-35`). Ghép cặp theo tên biến CSS phải dùng cùng cách tra (một biến của app khớp `var`, `vars` hay `aliases` của token kho). **Người dùng chốt 2026-12-03:** kho chỉ giữ tên biến CSS chính (`var`) của role chung; bí danh (`vars`, `aliases`) ở lại `tokens.json` của từng app. Ghép cặp tra biến của app qua `varIndex` của `tokens.json` app, rồi so `var` của token đó với `var` của kho.
- App dùng chung bộ biến CSS với kho thì ghép cặp theo tên chính xác. Kho ghi `tokens.css` của token chung. Khi viết HTML cho app sau, `spec-to-html` nhận `tokens.css` của kho (đầu vào sẵn có, `skills/spec-to-html/SKILL.md:8, 51`), để biến CSS trùng tên với kho.

### 7.2 Lựa chọn cho từng mục

| Nhóm | Lựa chọn (mặc định in đậm) |
|---|---|
| Trùng | **Dùng phần chung** · Tách riêng cho app |
| Mới | **Riêng của app** · Đưa vào kho |
| Khác | Giữ riêng cho app (tên có tiền tố app) · Sửa phần chung (mọi app đổi theo) |

- Nhóm **Khác** không có mặc định: chưa chọn thì bước này chưa xong, `next.mjs` dừng ở đây.
- Mặc định của nhóm Mới là "riêng" vì đưa vào kho ảnh hưởng mọi app sau; người dùng chủ động đưa vào.
- Một component muốn đưa vào kho thì mọi token nó dùng phải ở trong kho; trang tự chọn kèm và nói rõ.
- Case b (khác màu thương hiệu) là nhóm Khác của token role, chọn "giữ riêng": component chung vẫn dùng chung, chỉ màu của app khác (§9.3).
- Case d là gần như mọi thứ ở nhóm Mới, giữ riêng.

### 7.3 Màn bị ảnh hưởng (case e)

Khi có mục "Sửa phần chung" hoặc "Đưa vào kho" làm đổi một mục đang có, trang tính các màn bị ảnh hưởng từ `apps.json` và `token-map.json` / danh sách instance của từng app, rồi hiện trước Submit:

```
Sửa phần chung: role/color-primary  #1A73E8 → #1565C0
Bị ảnh hưởng: A1 — 14 màn (AUTH-01-M, AUTH-02-M, …), A3 — 6 màn (…)
[ Xem danh sách ]   [ Submit ]
```

Sau Submit: kho được ghi, các app khác thấy kho mới hơn báo cáo ds của mình, nên `next.mjs` của app đó in bước chạy lại ds rồi plan. Các app không có màn bị ảnh hưởng thì không phải chạy lại.

### 7.4 Trang

Dùng khuôn trang duyệt hiện có (`answer.mjs`, chọn bằng radio, "Not answered" khi chưa chọn, Submit báo các mục chưa trả lời; khuôn trang của `answer.mjs`: `core/ids-page.mjs:32-33`). Mở bằng `answer.mjs --project <app> --shared`.

## 8. Chặn ghi đè kho

Một người dựng, nhưng có thể có hai trang duyệt mở cho hai app. Trang ghi lại chữ ký kho (`hub.lock`) lúc mở. Submit mà kho đã đổi thì từ chối, báo app nào đã đổi kho, và yêu cầu chạy lại ds của app này.

## 9. Figma

### 9.1 Đặt tên

- Phần chung giữ tên như hiện nay: `color/c01`, `role/color-primary`, component `Button`.
- Phần riêng có tiền tố app:
  - **Component: tiền tố nối bằng `-`, không dùng `/`.** Ví dụ `A2-Card`. Lý do: `/` trong tên component đã có nghĩa (`<tên>/<trục=giá trị>` là variant, `icon/<ref>` là icon, `core/figma-cmp.mjs:8-9`); `componentId` lấy phần trước `/` đầu tiên (`core/ids-format.mjs:9-11, 42-43`), nên `A2/Card` sẽ thành `C-A2` và `A2/Button` thành `C-A2-2`; bước scan gom component theo `n.split('/')[0]` (`core/figma.mjs:958`); đọc lại bằng nguồn Figma thì `A2 / Card` thành hai class `a2 card` (`core/figma-source.mjs:27-31`). Với `A2-Card`: ID là `C-A2-Card` qua `componentId` không đổi, scan và `classOf` giữ một khóa.
  - **Biến, text style, effect style: giữ nhóm bằng `/`.** Ví dụ `A2/color/c01`, `A2/role/color-primary`. An toàn vì tên biến không đi qua `componentId`; tên biến đã là đường dẫn token đổi `.` thành `/` (`core/figma-vars.mjs:102`). Một điểm phải xử lý: đọc lại bằng nguồn Figma, R4 tách tên biến theo `/` thành đường dẫn role và chỉ bỏ đoạn đầu `role` (`core/tokens.mjs:190-193`), nên `A2/role/color-primary` thành `role.A2.role.color-primary`. Bước `shared` bỏ tiền tố `<app>/` trước khi ghép cặp.
  - Tên primitive riêng đánh số riêng trong app, không chạm số của kho.
- **Người dùng chốt 2026-12-03:** bước `shared` từ chối tên phần chung bắt đầu bằng `<mã app>-` hay `<mã app>/` của một app trong kho, để tên riêng và tên chung không bao giờ trùng.
- Plugin data của component và biến ghi thêm nguồn (`shared` hoặc mã app). Runtime tìm component theo (tên, nguồn) thay vì chỉ theo tên, để không còn đè. Cả khóa `cmp` lẫn khóa `cs:<tên>` trên `figma.root` (`core/figma-runtime-cmp.js:98`) phải có nguồn.

### 9.2 Hai cách dựng

| | Một file (Starter hoặc Pro) | Library (Pro) |
|---|---|---|
| DS chung | biến + trang `Components` trong file chung | file library riêng; `vd-shared.json` ghi tên file |
| App | mỗi app một trang màn (`figma.page`) | mỗi app một file riêng |
| Phần riêng của app | cùng trang `Components`, trong một section theo mã app | trang `Components` trong file của app |
| Gửi DS chung | plan của app nguồn HTML nào chạy trước cũng gửi phần chung còn chờ (state ghi theo chữ ký kho) | plan riêng của kho (`figma.mjs plan --shared`) gửi vào file library |
| Màn dùng phần chung | instance của component trong file | import component và biến bằng khóa từ library đã publish |

- Cách library cần người dùng publish library sau mỗi lần phần chung đổi, rồi nhận cập nhật ở file app. `next.mjs` in bước này như một việc của người dùng và chờ người dùng xác nhận.
- Việc import theo khóa (`importComponentByKeyAsync`, `importVariableByKeyAsync`) qua `use_figma` phải được đo trước (§10).
- **App nguồn Figma chưa gửi được gì vào Figma.** `next.mjs` dừng sau bước ids với `FIGMA_PART2` (`core/next.mjs:8-15, 252`); `figma.mjs plan/serve/check` thoát mã 2 (`core/figma.mjs:219, 1530, 1546`). Đến khi có phần 2 của plan 10, chỉ app nguồn HTML gửi được phần chung. Nếu mọi app đều là nguồn Figma thì phần chung chưa có đường gửi: đây là việc của phần 2.
- **Lô phần chung nằm trong cùng plan với màn của app.** Waves tính phụ thuộc trong một plan: màn chờ mọi lô vars, runtime, cmp của plan đó (`core/figma-waves.mjs:1-12`).
- **Cách một file: trang tạm và key carrier là của cả file.**
  - Courier gửi bằng carrier: kết quả dài nằm ở frame `vd-result <key> <giờ>` trên trang `_vd-carriers` (`core/figma-carrier.mjs:16, 69-71`). Runner xoá frame cùng key hoặc cũ hơn 30 phút (`core/figma-carrier.mjs:70`). Key giống nhau giữa các app (`vars-NN`, `runtime`, `cmp-NN`, `batch-NN`, `core/figma.mjs:291-295`). `carriers-clean.js` không prefix xoá cả trang (`core/figma-carrier.mjs:86`, `core/figma.mjs:635`).
  - Trang `_vd-shots` xoá mọi clone đang có khi bắt đầu (`core/figma.mjs:868-877`).
  - Quy tắc: không chạy courier hay shots của hai app (hoặc kho và một app) cùng lúc trên một file. Chạy song song không nhanh hơn: các lệnh `use_figma` song song trên một file chạy lần lượt (`agents/vd-figma-courier.md:32-34`, đo 2026-12-02).
  - Key carrier có mã app (`A2-batch-03`). `carriers-clean.js` của app chỉ xoá frame `vd-result <app>-`, như bước đọc nguồn đã làm với prefix `src-` (`core/figma-carrier.mjs:82-90`, `core/source.mjs:362`). Bước đọc nguồn dùng prefix `src-<app>-`. Nhờ vậy lượt bỏ dở của một app không xoá kết quả của app khác.

### 9.3 Màu riêng trên component chung (case b)

Component chung dùng biến role chung. Một app có giá trị riêng cho role đó thì có hai cách, chọn theo kết quả đo (§10):

1. **Mode theo app** trên nhóm biến `Role`: thêm mode `A2`, trang màn của app đặt mode `A2`. Gọn nhất, nhưng cần gói Figma cho nhiều mode. Kết hợp với `themes` thì mode là `A2 Light`, `A2 Dark`. Số mode cần = (1 + số app có màu riêng) × số theme. Pro cho tối đa 10 mode mỗi collection (đo 2026-12-03, §10).
2. **Ghi đè trên instance**: màn của app gắn biến `A2/role/...` lên node của instance. Chạy được ở mọi gói, nhưng lô dựng màn lớn hơn.

Plugin thử cách 1 trước (số mode tối đa lấy từ bước thăm dò, §15.1), số mode cần vượt giới hạn thì dùng cách 2 và báo cho người dùng.

## 10. Phải đo trước khi chốt chi tiết

**Đã đo:** đo bằng `use_figma` trên file `vd-carrier-bench` (gói Pro), 2026-12-03 (phiên làm việc; script thăm dò chưa có trong repo).

| Việc | Kết quả |
|---|---|
| Cả job thăm dò | 2,0 s trong Figma |
| Liệt kê trang | 8 ms |
| Tạo rồi xoá một trang | 40 ms |
| Thêm mode đến khi bị từ chối | 26 ms |
| Liệt kê collection biến của team library | 1 891 ms |
| Số mode tối đa mỗi collection (Pro) | 10. Lỗi Figma: `in addMode: Limited to 10 modes only` |
| Chi phí ngoài phần dựng của mỗi lần gọi courier | khoảng 8 s (đo 2026-12-02, `core/figma.mjs:406-407`) |

**Còn phải đo:**

| Việc | Đo gì |
|---|---|
| Import từ library | Đo 2026-12-03 qua `use_figma`, gói Pro, library `vd-lib-travel` (147 component, 22 component set, 682 biến) import vào `vd-carrier-bench`, gọi song song (`Promise.all`) trong một lần gọi: 147 component lần đầu 5 260 ms, lần hai 981 ms; 22 set 52 ms, lần hai 12 ms; 682 biến lần đầu 16 735 ms, lần hai 2 730 ms; không lỗi, không tạo node trên trang. Gọi tuần tự từng khóa chậm hơn nhiều: 50 biến đã import 10 542 ms (~210 ms/khóa), 20 component đã import 13 ms. Một khóa đơn lẻ lần đầu: component 326 ms, biến 217–251 ms. Import theo khóa chạy được mà không cần `teamLibrary` liệt kê library (lúc đo, `getAvailableLibraryVariableCollectionsAsync` trả rỗng; nguyên nhân chưa xác minh). Qua bridge (Figma Desktop, file trống mới `vd-lib-import-test`, một job 19,7 s, 38,6 KB gửi): khóa đầu tiên component 1 700 ms, biến 752 ms; 147 component lần đầu 4 755 ms, lần hai 1 664 ms; 22 set 188 / 190 ms; 682 biến lần đầu 8 341 ms, lần hai 184 ms; 50 biến tuần tự đã import 11 ms; không lỗi |
| Giới hạn trang của Starter | Số trang thêm được và câu lỗi Figma trả về. Chưa có thông tin (chưa có file Starter) |
| Mode của Starter | Số mode tối đa mỗi collection. Chưa có thông tin (nguồn mâu thuẫn, chưa có file Starter) |
| Trang tạm và giới hạn trang | Figma có tính trang tạm (`_vd-carriers`, `_vd-shots`, `_vd-probe`) vào giới hạn ngay cả khi xoá ngay sau đó hay không. Chưa có thông tin (đo trên file Starter) |
| Đọc khóa remote | Đo 2026-12-03 qua bridge trên trang tạm `_vd-probe` (đã xoá sau khi đo): `getMainComponentAsync().key` của 50 instance remote 565 ms (song song), đúng khóa 50/50; `getVariableByIdAsync(id).key` của 200 biến remote 16 ms, đúng 200/200. Qua courier: Chưa có thông tin |
| Chi phí bước so với kho | Thời gian ghép cặp trên bộ màn mẫu chia thành 2–3 app giả |
| Màn bị ảnh hưởng | Thời gian tính trên 3 app giả, và số màn phải chạy lại ds khi sửa một token chung |
| Ghi đè instance (cách 2 của §9.3) | Kích thước lô tăng thêm bao nhiêu trên mỗi màn |

- Kết quả theo gói (số trang thêm được, số mode, có library hay không) là của **từng file**. Ghi vào trạng thái Figma của project (cách một file: `ds-shared/figma-state.json`), không ghi vào `core/figma-facts.json`.
- `core/figma-facts.json` là hành vi API đo một lần cho cả plugin (`measured: 2026-11-23`), `loadFacts` dùng cho mọi project (`core/figma-probe.mjs:1-8`). Chỉ hành vi API mới vào đây (ví dụ `importComponentByKeyAsync` chạy được qua carrier).

## 11. Vị trí trong quy trình

Các bước dưới đây làm ở plan 14 (§ đầu doc).

```
App nguồn HTML:
layout → ds → (câu hỏi, duyệt như cũ) → shared (mới) → cmp → ids → figma plan → send → … → export
                                          │
                                          └─ sửa phần chung → các app bị ảnh hưởng: ds lại → plan

App nguồn Figma (đến khi có phần 2 của plan 10):
source → ds → (câu hỏi, duyệt) → shared (mới) → cmp → ids → dừng ở FIGMA_PART2
```

- `next.mjs` thêm bước `shared` khi project có khóa `shared`: chờ duyệt khi còn mục nhóm Khác chưa chọn, hoặc kho mới hơn kết quả so sánh của app.
- `cmp` dùng phần chung từ kho, chỉ dựng component riêng của app.
- Sổ ID: component chung có ID trong kho (`C-<tên>`), component riêng của app có ID trong sổ của app (`C-A2-Card` cho component `A2-Card`, §9.1). `C-` không phải tiền tố hợp đồng, và `C-A2-Card` khớp mẫu `componentId` của `design-data.v1` (`^C-[A-Za-z0-9-]+$`, `schemas/design-data.v1.schema.json:61-64`).
- Từ 0.11.0, bước ids từ chối mã màn bắt đầu bằng tiền tố hợp đồng (`REQ-`, `AC-`, `NFR-`, `ADR-`, `SCR-`, `API-`, `TBL-`, `RULE-`, `MSG-`, `TC-`, `Q-`, không phân biệt hoa thường; lấy từ `$defs` của `schemas/ids.v1.schema.json`) (`core/ids.mjs:105-110`, `core/ids-format.mjs:51-58`). Tên frame có tiền tố app (§15.2) mà không được bỏ tiền tố trước khi tính mã thì app mã `AC`, `TC`, `Q`… làm bước ids dừng (`AC · S1` → `AC-S1`). **Người dùng chốt 2026-12-03:** `apps.json` từ chối mã app trùng một tiền tố hợp đồng (`REQ`, `AC`, `NFR`, `ADR`, `SCR`, `API`, `TBL`, `RULE`, `MSG`, `TC`, `Q`; danh sách lấy như `contractPrefixes`, `core/ids-format.mjs:51-58`), và nêu lý do: mã đó làm mã màn có tiền tố app trùng một ID hợp đồng.
- Bước layout của app (`core/figma-layout.mjs`) phải biết mã app khi đặt section (§15.7).
- `export`:
  - Component: nguồn (`shared` / mã app) là trường tùy chọn mới của `component` trong `design-data.v1`. Schema này đóng (`additionalProperties: false`; `component` chỉ có `id, key, nodes, figma`, `schemas/design-data.v1.schema.json:477-515`). `$comment` cho phép thêm trường tùy chọn trong v1 khi sửa schema và exporter cùng lúc (`:526`); plan 11 đã thêm `tol` theo cách này (`:262, 299, 517-524`). Thêm trường phải sửa schema gốc ở `schemas/`. `tools/sync-shared.py` chỉ chép sang `plugins/vuong-test/contracts/` (`tools/sync-shared.json:6-16`). Bản `plugins/vuong-design/schemas/` phải chép tay cho trùng từng byte; `test/schema-check.test.mjs:116-124` chặn khi lệch (từ 0.11.0 kiểm cả `ids.v1.schema.json`). Đo ở `bc82cc6`: ba bản `design-data.v1` trùng từng byte.
  - Token không nằm trong `design-data`. Nguồn của token ghi trong `$extensions['vuong-design']` của từng token trong `tokens.json` mà export chép ra (gốc `$extensions['vuong-design']` đã dùng cho `untokenised`, `core/tokens.mjs:565`).
  - Plan 11 (UI-check inputs, `docs/superpowers/plans/2026-12-02-vuong-design-plan-11-ui-check-inputs.md`) đã gộp trong 0.11.0. Export nay: chép nguyên byte `tokens.json` của thư mục ds sang `export/tokens.json`, `ds = { file: 'tokens.json', hash }` (`core/export.mjs:559, 581-582`); từ chối khi một node dùng biến CSS mà `tokens.json` không tra ra (blocker `vars`, `core/export.mjs:461-467`; `next.mjs` báo cùng lỗi); ghi `tol` cho node từ allowlist đã duyệt (`core/export-tol.mjs`). `next.mjs` coi export cũ khi `tokens.json` hay allowlist mới hơn (`core/next.mjs:387-389`). Ngoài ra plan 11 thêm `vars` / `aliases` / `untokenised` vào `tokens.json` (§7.1) và luật tiền tố hợp đồng (ở trên).
  - Hệ quả cho kho: `export/tokens.json` là bản của app. Nó phải chứa mọi token chung mà màn của app dùng (kèm nguồn), nếu không export dừng ở blocker `vars`. **Người dùng chốt 2026-12-03:** ds của app ghi `tokens.json` gộp (token chung cộng token riêng, nguồn ghi trong `$extensions['vuong-design']` của từng token); export không đổi (chép nguyên byte). Sửa phần chung đổi `tokens.json` của app, nên `ds.hash` đổi và `next.mjs` đòi export lại.

## 12. Kiểm chứng

- Test đơn vị cho ghép cặp (trùng / khác / mới với primitive, role, component), sổ tên (chỉ đếm lên, chạy lại không đổi byte), chặn ghi đè kho, tính màn bị ảnh hưởng.
- Bộ test kịch bản a–f: HTML giả của 2–3 app (mã giả, không tên thật), mỗi kịch bản kiểm kết quả kho, tên, và các màn phải chạy lại.
- Project không có `shared`: kết quả trùng từng byte với hiện nay trên bộ màn mẫu.
- Fake Figma (`test/fake-figma.mjs`): hai app chung một file không đè biến và component của nhau; sửa phần chung chỉ đổi đúng các instance liên quan.
- Fake Figma hiện có `createSection`, `getNodeByIdAsync`, `createImage` (`test/fake-figma.mjs:646, 673, 678`), nhưng phải thêm:
  - giới hạn số trang: `createPage` hiện không giới hạn (`test/fake-figma.mjs:644`); câu lỗi của Starter: Chưa có thông tin (§10);
  - giới hạn số mode: `addMode` hiện không giới hạn (`test/fake-figma.mjs:699`); lỗi giống Figma thật trên Pro: `in addMode: Limited to 10 modes only` (§10);
  - `importComponentByKeyAsync`, `importVariableByKeyAsync`;
  - biến và component remote (cờ `remote`, `key`).
- Chạy thật trên Figma cho **cả hai** cách dựng (một file và library, tài khoản Pro), ghi số đo vào README.

## 13. Quyết định thêm sau khi đọc soát

**Người dùng đã chốt**
- **Kho thắng, tự áp.** Sau khi "Sửa phần chung", HTML của app khác vẫn giữ giá trị cũ. ds của app đó coi giá trị của kho là một mục chuẩn hoá đã duyệt (như câu hỏi chuẩn hoá đã trả lời): bản đích (`spec-norm`) dùng giá trị kho, Figma dựng theo giá trị kho, phần kiểm tra so với bản đã chuẩn hoá. Không bắt sửa HTML. Thay đổi hiện trong mục "changes" của trang ds, nguồn ghi là kho.
- **App đã dựng Figma vẫn tham gia kho được, đổi tên tại chỗ.** Plugin đổi tên biến và component trong Figma (thêm tiền tố app theo §9.1, gắn dữ liệu nguồn), giữ nguyên node, instance và chỉnh sửa tay. Component đã dựng trước đây không có dữ liệu nguồn thì được coi là của app đã dựng nó (theo `file` trong plugin data, `core/figma-runtime-cmp.js:91`; nếu không có thì theo project đang chạy). Cần một bước di chuyển riêng, có test trên fake Figma và một lần chạy thật.

**Người dùng đã chốt (2026-12-02, khi duyệt doc)**

- **Phạm vi "không đổi một byte" (§2):** áp cho đầu ra của ds, cmp, ids, export và các script `figma.mjs plan` ghi ra khi project không có `shared`. Runtime Figma được phép lên phiên bản (tìm component theo (tên, nguồn), không có dữ liệu nguồn thì tìm theo tên như cũ), nhưng việc lên phiên bản runtime **không được làm gửi lại màn hay component** đã dựng.
- **Chữ ký component (§7.1):** so cấu trúc, trạng thái, và token gắn vào **theo tên role**, không theo giá trị. Bỏ qua nội dung chữ và icon cụ thể. Nhờ vậy case b (cùng Button, khác màu thương hiệu) rơi vào nhóm Trùng.
- **Theme:** kho giữ giá trị mỗi theme cho mỗi role chung. Một role là Trùng khi mọi theme cả hai bên cùng có đều trùng giá trị. App thiếu một theme mà kho có thì app dùng giá trị theme đó của kho.
- **Màu riêng ở cách library (§9.3):** phần riêng không được nằm trong file library, nên cách library luôn dùng ghi đè trên instance (cách 2). Mode theo app (cách 1) chỉ dùng ở cách một file.
- **Tên primitive riêng của app:** cũng có sổ tên riêng của app (cùng module với sổ của kho), để chạy lại không đánh số lại và không đổi tên biến trong Figma. Đưa một primitive vào kho thì nó lấy số tiếp theo của kho; các tên riêng khác giữ nguyên.
- **Sổ tên màu của từng app khi lên phiên bản (người dùng chốt 2026-12-03):** mỗi app có sổ tên màu (cùng module với sổ tên của kho). Một primitive `cNN` đã cấp thì giữ số, nên lên phiên bản plugin không dời được tên. Ví dụ: 0.11.0 đếm thêm lần dùng màu của icon `currentColor` (`README.md:237`, `core/inventory.mjs:88-92`). Sổ được lập từ `tokens.json` đang có, trước lần chạy ds đầu tiên bằng phiên bản mới. Đã đo trên một project thật 76 màn (2026-12-03): 0.11.0 dời 21/25 tên màu và 22 role (c01/c02 đổi chỗ đen/trắng). Đã sửa ở 0.11.1 cho mọi project (sổ `<out>/names.json`, `core/names-ledger.mjs`): chạy lại trên bản copy, 25/25 tên giữ đúng giá trị của 0.10.2, màu mới nhận `c26`, 397/397 role chung trỏ đúng tên cũ. Plan 14 dùng lại module này.
- **Xoá hoặc trả một mục kho về riêng:** ngoài phạm vi bản này. Mục chung không còn app nào dùng chỉ được báo trên trang.
- **Trạng thái gửi Figma của phần chung (cách một file):** nằm trong kho (`ds-shared/figma-state.json`), được bảo vệ bằng cùng `hub.lock`. App nào plan cũng đọc trạng thái này, chỉ gửi phần chung còn chờ, và không bao giờ gửi một bản cũ hơn bản trong kho.
- **Giữ lựa chọn qua các lần chạy:** mỗi app có file lựa chọn (giống file rules, do trang ghi), khóa theo mục và giá trị. Chạy lại thì chỉ hỏi mục mới hoặc mục đã đổi. App không có mục nào bị một thay đổi của kho chạm tới thì được coi là đã cập nhật.

- **Typography và đổ bóng khi kho thắng (người dùng chốt 2026-12-03, chọn làm ngay trong 0.12.0):** giá trị của kho phải đi tới mọi đầu ra, không chỉ `tokens.json` và Figma. Bản màn chuẩn hoá (`spec-norm`), bước verify và `export/design-data.json` mang giá trị của kho cho các node dùng role typography / đổ bóng chung, như màu và số đã làm. Một file design-data không được có tokens theo kho mà node theo HTML. Kiểu chữ nghiêng (font style) và chuyển chữ (text transform) của kho cũng được áp như font, cỡ, độ đậm (người dùng chốt 2026-12-03 "áp luôn"); không có ngoại lệ nào giữ giá trị app trong im lặng.
- **App tự sửa giá trị theme sau khi kho thắng (người dùng chốt 2026-12-03):** file lựa chọn lưu thêm giá trị theme của app lúc chọn. Nếu app tự đổi giá trị một theme (trang theme của app) thì mục đó được hỏi lại như mục đã đổi, ds giữ giá trị của app trong lúc chờ; kho chỉ thắng khi phía app không đổi.

- **ID component riêng khi bật kho (người dùng chốt 2026-12-03, cách a):** component riêng của app nhận tên `<app>-<tên>` và ID `C-<app>-<tên>` ngay từ lần chạy đầu sau khi bật kho, kể cả khi đã có ID chính thức trước đó; không thêm bảng đối chiếu vào design data (hiện không plugin nào đọc ID component; ID node không đổi). Trang `ids` liệt kê mọi cặp ID cũ → ID mới.
- **Mục dùng chung khi app khác sửa kho (người dùng chốt 2026-12-03):** giá trị mới tự áp khi chạy lại ds; trang duyệt vẫn liệt kê mục đó trong "cần xác nhận" (đã chọn sẵn "Dùng phần chung") để người dùng thấy cái gì vừa đổi; không chặn bước nào.

## 14. Để lại cho người làm

- Tên hàm, tên module, cấu trúc chi tiết của `names.json`, `apps.json`, `components/<tên>.json`, `figma-state.json`.
- Ngưỡng "giá trị gần" khi đưa giá trị của kho vào câu hỏi chuẩn hoá (dùng lại ngưỡng chuẩn hoá hiện có nếu hợp).
- Bố cục trang duyệt (theo khuôn các trang hiện có, góc vuông).
- Tên khóa khai báo gói Figma (dùng cho cảnh báo hạn mức MCP, §15.1).

## 15. Phản hồi soát lần 1 (2026-12-02)

Người dùng đã duyệt các điểm dưới đây. Các điểm "đề xuất" của §15.1, §15.3, §15.4, §15.6 được chốt 2026-12-03, có chỉnh theo code 0.10.1 (§16). Các điểm còn chờ sau lần soát theo 0.11.0 được chốt 2026-12-03 (§16 dòng 49-57).

### 15.1 Giới hạn gói Figma: plugin phát hiện và xử lý, không thu hẹp thiết kế

- Plugin hỗ trợ đầy đủ **cả hai** cách dựng (§9.2). Cách library là cách chính thức, chạy thật bằng tài khoản Pro như cách một file.
- Giới hạn đã biết (có nguồn) mà plugin phải xử lý:
  - Gói Starter: tối đa 3 trang mỗi file trong team project (Drafts không giới hạn trang) và 3 file thiết kế ([Figma pricing FAQ](https://www.figma.com/pricing-faq/), [Starter plan overview](https://help.figma.com/hc/en-us/articles/13838684089751-Starter-plan-overview)). Không publish được library.
  - MCP chính hãng (route courier) trên Starter hoặc ghế View/Collab: giới hạn số lần gọi mỗi tháng. [Tài liệu developer](https://developers.figma.com/docs/figma-mcp-server/plans-access-and-permissions) ghi 6, một số trang khác ghi 20.
  - Số mode tối đa của một nhóm biến: Pro là 10 (đo 2026-12-03, §10). Starter: Chưa có thông tin.
- **Chọn cách dựng:** gói publish được library (Pro trở lên) thì người dùng chọn một trong hai cách ở §9.2, ghi trong `vd-shared.json`:
  - **library:** DS chung ở file library riêng, mỗi app một file. Quy tắc số trang bên dưới không áp vì mỗi file chỉ có màn của một app.
  - **một file:** áp quy tắc số trang bên dưới.
  Gói không publish được library (Starter) thì chỉ có cách một file. Chọn library trên gói đó thì bước thăm dò báo lỗi và dừng, không tự đổi sang một file.
- **Bố cục trang của cách một file (người dùng đã chốt):**
  - Không giới hạn trang (Pro trở lên, hoặc Drafts): mỗi app một trang màn, cộng trang `Components`.
  - Có giới hạn: plugin đếm số chỗ trang còn lại, tức giới hạn trừ các trang không phải do plugin tạo (Cover, ghi chú…).
  - **Chừa 1 chỗ cho trang tạm của plugin.** Plugin tạo trang tạm: `_vd-carriers` (courier, `core/figma-carrier.mjs:16`; chỉ xoá khi không phải trang duy nhất, `:86, 90`), `_vd-shots` (chụp màn, `core/figma.mjs:868`), `_vd-probe` (thăm dò, `core/figma-probe.mjs:4`). Không chừa chỗ thì courier, shots và thăm dò đều hỏng.
    - **Việc phải làm:** "mỗi lúc chỉ có một trang tạm" chưa được code bảo đảm. `_vd-probe` không bao giờ bị xoá (`core/figma-probe.mjs:44-47` tạo hoặc dùng lại trang, phần dọn chỉ xoá node và collection, `:200-201, 410-411`). `_vd-carriers` chỉ đi khi gửi `carriers-clean.js` (`core/figma-carrier.mjs:86`). Mỗi job tạo trang tạm phải xoá trang của mình khi xong (trừ khi là trang duy nhất), và bước thăm dò đếm trang tạm còn sót như trang của plugin.
    - **Còn dưới 3 chỗ:** dừng trước khi dựng. Người dùng phải tạo file mới. `next.mjs` nêu số trang đang có và giới hạn. Không có bố cục dồn mọi thứ vào 1 trang.
    - **Số app ≤ 2 và còn ≥ (số app + 2) chỗ:** mỗi app một trang, cộng trang `Components`, cộng 1 chỗ trang tạm.
    - **Còn lại (từ 3 app trở lên, hoặc thiếu chỗ):** trang `Components`, cộng một trang `Screens` có mỗi app một section mang mã app, cộng 1 chỗ trang tạm. Frame màn trong section vẫn có tiền tố app (§15.2).
  - Plugin báo bố cục đã chọn bằng một dòng.
  - Câu lỗi Figma trả về khi chạm giới hạn trang: Chưa có thông tin (đo trên file Starter, §10).
- **Bước thăm dò (người dùng chốt 2026-12-03):**
  - Là **một job riêng, gửi trước plan**: bước `figma-probe` trong `next.mjs`, qua bridge hoặc courier, theo khuôn `figma-probe.mjs`. `figma.mjs` không bao giờ gọi Figma (chỉ chuẩn bị lệnh `use_figma` và nhận kết quả, `core/figma.mjs:2`; gửi là `serve` hoặc courier, `core/next.mjs:261-273`), nên thăm dò không thể nằm trong plan.
  - Đo: số trang đang có, tạo rồi xoá một trang, thêm mode đến khi bị từ chối, liệt kê library.
  - Chi phí đo trên Pro (2026-12-03, §10): 2,0 s trong Figma, phần lớn là liệt kê library (1 891 ms). Qua courier thêm khoảng 8 s cho lần gọi (`core/figma.mjs:406-407`).
  - **Người dùng chốt 2026-12-03:** chỉ liệt kê library khi `vd-shared.json` chọn cách library; cách một file thì bỏ, còn khoảng 0,1 s trong Figma.
  - Kết quả ghi vào trạng thái Figma của project (cách một file: `ds-shared/figma-state.json`), không vào `core/figma-facts.json` (§10). Plan đọc kết quả đã lưu, không thăm dò lại mỗi lượt.
  - `figma.mjs plan` chọn bố cục theo kết quả đã lưu:
    - đủ trang: mỗi app một trang;
    - thiếu trang: mỗi app một **section** trong một trang chung;
    - đủ mode: màu riêng dùng mode theo app;
    - không đủ mode: dùng ghi đè trên instance (§9.3).
  - Mỗi lần đổi cách, plugin báo một dòng cho người dùng.
  - Không có nhánh nào dừng giữa chừng do chạm giới hạn.
- **Hạn mức gọi MCP (route courier trên Starter):**
  - Một lượt courier tốn nhiều lần gọi MCP: `carrier.js` (1 lần mỗi file), `upload_assets` (1 lần cho tối đa 60 key), 1 `use_figma` mỗi key, `download_assets` mỗi wave có carrier (`agents/vd-figma-courier.md:14-28`; `carrier.js` ở dòng 14). Lượt dựng chưa có bước dọn trong file courier; `figma.mjs` có ghi `carriers-clean.js` (`core/figma.mjs:635`), gửi nó thì thêm 1 lần gọi. `figma.mjs` đã ghi số lần gọi của lượt dựng vào `st.run.calls` (`core/figma.mjs:602`). Lượt đọc nguồn gộp tốn khoảng 4-5 lần gọi (cài carrier, upload, `src-batch-1`, download, `src-clean`; `core/source.mjs:362-364`, `agents/vd-figma-courier.md:40`).
  - Quy tắc: trước khi in lệnh courier, `next.mjs` in số lần gọi MCP của lượt này và cảnh báo khi project khai báo gói có hạn mức. Không đoán số lần còn lại, vì Figma không trả về.
  - Route bridge đi qua plugin bridge trong Figma Desktop, không qua MCP (`README.md:82`). Lời cảnh báo nêu route này như cách không tốn hạn mức.

### 15.2 Tên trong Figma không bao giờ trùng giữa các app

Plugin bảo đảm điều này. Người dùng không phải tự đặt tên khác nhau.

- **Màn:**
  - Khoá nhận diện có thêm mã app: (app, mã màn, file nguồn), ghi trong plugin data.
  - Tên frame màn có tiền tố app, ví dụ `A2 · S1 Login`. Hiện runtime đặt tên frame chỉ bằng mã màn (`root.name=sc.screen`, `core/figma-runtime.js:185`).
  - Đổi tên frame là thay đổi runtime, phải theo quy tắc "không gửi lại màn" (§13).
  - Khi đọc lại bằng nguồn Figma, ID màn (R3) = `classOf(tên frame)` (`core/figma-source.mjs:10, 543`). Thêm tiền tố sẽ đổi ID màn (`a2-s1-login`) và lệch sổ ID của app. Bước đọc nguồn Figma bỏ tiền tố `<app> · ` trước khi tính ID R3.
  - Runtime tìm màn theo khoá đủ ba phần. Màn cũ không có `app` thì coi là của project đang chạy.
- **Component, biến, text style, effect style riêng của app:** có tiền tố app như §9.1 (component `A2-Card`; biến `A2/role/color-primary`).
  - Phần chung không có tiền tố.
  - Plugin data ghi nguồn: `shared` hoặc mã app.
- **Mã app** phải duy nhất trong kho.
  - `apps.json` từ chối mã đã có, và mã trùng một tiền tố hợp đồng (§11).
  - Hai app cùng mã thì bước `shared` dừng, báo cả hai đường dẫn project.
- **Kiểm tra sau khi dựng:** đếm tên trùng giữa các app trên file đích. Số này phải bằng 0, khác 0 thì check thất bại.
  - `figma.mjs check` không đọc file Figma: nó capture lại HTML và so với readback đã lưu từ lúc dựng và shots (`core/figma.mjs:42-50`, `core/figma-check.mjs:1-4`). Nó không thấy node của app khác.
  - Vì vậy việc đếm là **một job chỉ đọc mới** trên cả file (theo khuôn `figma-read.mjs`), gửi cùng lượt shots / scan để không tốn thêm lần gọi. `check` đọc kết quả của job đó.

### 15.3 Nguồn Figma (plan 10) và các phần sau

Doc này viết khi chỉ có nguồn HTML. Song song có "Figma là một loại đầu vào" (`docs/superpowers/specs/2026-12-02-vuong-design-figma-input-design.md`, plan 10). Trạng thái:

- Plan 10 phần 1 (đọc màn Figma → ds / cmp / ids) đã xong: bản 0.9.0 (`71a27b9`), gộp ở `6a774ee` (2026-12-02).
- Plan 10b (`docs/superpowers/plans/2026-12-02-vuong-design-plan-10b-figma-courier-read.md`): đọc nguồn qua courier bằng carrier, khóa `source.route`, bản 0.10.0 (`b1f637d`, `95e5bef`); đọc gộp một lần gọi (`ae9e133`, `d5ca1bb`). Số đo (`bba4faa`, `README.md:102`): 6 màn 39,0 s, trước đó 161,3 s.
- Sửa nhỏ courier: bản 0.10.1 (`3c94947`, gộp ở `905169b`).
- R99 ký lại trong section: bản 0.10.2 (`078c06a`, gộp ở `96a2360`), xem §15.4.
- Plan 11 (UI-check inputs: `tokens.json` đủ biến và chép sang `export/`, `tol` theo node, luật tiền tố hợp đồng): bản 0.11.0 (`bc82cc6`), xem §11. Không đụng phần Figma.
- Phần 2-5: chưa có spec hay plan trong `docs/superpowers/`. `FIGMA_PART2` vẫn in "building and editing in Figma comes with part 2" (`core/project-file.mjs:55`).

| Phần | Nội dung | Trạng thái | Quan hệ với doc này |
|---|---|---|---|
| 1 | Đọc màn từ Figma (`figma-read.mjs`, `figma-source.mjs`, `source.mjs`). `vd-project.json` có khóa `source: { kind: 'figma', file, link, page?, screens?, route? }` thay cho `html`. ds, cmp, ids chạy trên bản đọc được (`oneWidth`, không có bước verify trình duyệt) | Xong (0.9.0; courier 0.10.0, 0.10.1) | Một app trong kho có thể là app nguồn HTML hoặc app nguồn Figma |
| 2 | Builder: dựng màn mẫu từ spec và các màn còn lại thẳng trong Figma, kèm export | Chưa có thiết kế | Dựng màn của app phải dùng phần chung trong kho; trước phần 2, app nguồn Figma dừng ở `FIGMA_PART2` (§9.2) |
| 3 | Việc sửa: tạo màn mới hoặc sửa một phần tử, dùng lại component, biến, style có sẵn trong file | Chưa có thiết kế | Tìm theo (tên, nguồn) như §9.1 và §15.2 |
| 4 | Chế độ library | Chưa có thiết kế | **Doc này thay cho thiết kế phần 4**, không viết riêng |
| 5 | Danh mục trạng thái tham khảo (Ant Design…) | Chưa có thiết kế | Không liên quan trực tiếp |

Những gì đổi khi app có nguồn Figma:

- **Ghép cặp (§7.1):**
  - Tên role lấy từ tên biến Figma (R4): `figma-source.mjs` ghi vào `screen.vars`, `screen.figma.vars`, `tok` (`core/figma-source.mjs:7-19`).
  - Component lấy từ component set: `figmaDecl`, ghi ra `<out>/source/decl.json` (`core/source.mjs:34, 197`).
  - Bảng Trùng / Khác / Mới giữ nguyên.
- **Đọc một file đã dùng library (người dùng chốt 2026-12-03):** mục remote từ đúng library của kho thì vào nhóm Trùng luôn, không hỏi.
  - Hiện chưa làm được: instance chỉ có cờ `inst.remote: true` (`core/figma-read.mjs:37, 290`), không có `key` hay tên library. Biến remote chỉ nằm trong ghi chú (id, tối đa 5, `core/figma-read.mjs:60-61`) và không thành token (`core/figma-source.mjs:18-19`).
  - Phải thêm: job đọc ghi `key` của component chính (`getMainComponentAsync().key`) cho instance remote, và `key`, tên của biến remote (`getVariableByIdAsync(id).key`). Chỉ gọi cho mục remote, để không tốn thời gian cho mục local. Thời gian: Chưa có thông tin (§10).
  - Kho lưu `key` của mục đã publish. Khớp `key` thì vào Trùng.
  - Mục remote không khớp khóa nào của kho: giữ cách hiện nay.
- **"Kho thắng, tự áp" (§13):**
  - App nguồn Figma không có HTML để giữ giá trị cũ, vì màn đã nằm trong Figma.
  - Áp giá trị kho là gắn lại biến hoặc component chung trên chính các node đó, bằng việc sửa của phần 3, giữ chỉnh sửa tay.
  - Phải đọc lại (`source.mjs`) trước khi áp, để không áp lên bản cũ.
- **Đọc nguồn trên trang dùng chung:** job đọc hiện lấy mọi frame rộng ≥ 320 px trên `source.page`, kể cả trong mọi section (`core/figma-read.mjs:85-97`). Chỉ lọc được bằng `source.screens` (tên frame, khớp đúng), `skip`, `ids` (`core/figma-read.mjs:336-343`, `core/source.mjs:9-11`). Không lọc theo section hay app. Xem quy tắc ở §15.7.
- **Thứ tự làm:**
  1. Làm doc này (plan 14): kho, ghép cặp, trang duyệt, §15.2.
  2. Phần 3 dùng lại quy tắc tìm theo (tên, nguồn) của doc này.

### 15.4 Sửa phần chung: không gửi lại màn khi không cần (người dùng chốt 2026-12-03)

- **Cách một file:**
  - Biến và component chung là cùng một node Figma, nên sửa một lần thì mọi màn của mọi app đổi ngay.
  - Các app bị ảnh hưởng chạy lại ds chỉ để báo cáo và sổ khớp với kho.
  - `figma.mjs plan` phải ra **0 lô màn** cho các app đó. Một test chặn việc gửi lại.
  - **Điều kiện 1: ký lại khung (R99) phải phủ mọi app.** Đổi giá trị biến làm đổi chữ ký `sig` của mọi màn dùng biến đó. Màn không được ký lại thì lần dựng sau runtime coi là "edited" (`core/figma-runtime.js:183`; `core/figma-vars.mjs:290`: "the screens may then read as edited").
    - **Phần section: xong ở 0.10.2** (`078c06a`). R99 nay đi đệ quy vào mọi SECTION, ở mọi độ sâu, và vào con của COMPONENT_SET (`core/figma-vars.mjs:298`). Lỗi của một app (sau bước layout, màn trong section bị báo "edited by hand") đã sửa; test: `test/figma-cmp.test.mjs:381` (2 màn trong section và 1 component trong section đều được ký lại, `edited` = 0).
    - **Còn phải làm cho nhiều app:** R99 vẫn chỉ ký lại trên các trang `[figma.page, cmpPage]` của project đang chạy (`core/figma.mjs:288` truyền `pages`; `core/figma-vars.mjs:296` lọc theo `D.pg`). Lô biến của phần chung phải ký lại khung có `sig` trên **mọi trang có màn hoặc component của bất kỳ app nào dùng kho** (lấy từ `apps.json` → `figma.page`, `figma.cmpPage` của từng project), và trang `Screens` chung ở bố cục section (§15.1). Phần đệ quy giữ nguyên.
  - **Điều kiện 2: quyết định giữ màn của plan không coi đổi giá trị biến chung là thay đổi.** Plan chỉ giữ màn khi hash dữ liệu không đổi (`core/figma.mjs:462-465`). Hash tính trên dữ liệu đã thay giá trị thật vào (`core/figma.mjs:252`; bảng giá trị `core/figma-encode.mjs:42`). Với "kho thắng, tự áp" (§13), `spec-norm` của app khác đổi giá trị, nên hash đổi và màn bị gửi lại.
  - **Việc phải làm (người dùng chốt 2026-12-03):** khi project có `shared`, hash của thuộc tính gắn biến chung tính theo id / tên biến, không theo giá trị. Đổi giá trị chỉ đến màn qua biến chung đã gắn thì không đổi hash. Project không có `shared` giữ hash như hiện nay (§13, phạm vi "không đổi một byte").
  - Test: sửa một biến chung rồi chạy cả hai app, plan ra 0 lô màn và không màn nào bị coi là edited.
- **Cách library:**
  - Plan của kho gửi thay đổi vào file library.
  - `next.mjs` in bước của người dùng: publish library, rồi nhận cập nhật ở từng file app.
  - Sau đó xác nhận instance đã nhận bản mới bằng job chỉ đọc của §15.2 (không phải `figma.mjs check`, vì `check` không đọc Figma). Job này gửi cùng lượt shots / scan.
- Trang duyệt (§7.3) vẫn liệt kê màn bị ảnh hưởng trước Submit, để người dùng biết phạm vi. Danh sách này không có nghĩa là các màn sẽ bị gửi lại.

### 15.5 `apps.json` dùng đường dẫn tương đối

Đường dẫn project trong `apps.json` là đường dẫn tương đối với thư mục kho. Kho và các project chuyển sang máy khác hoặc clone về vẫn chạy.

### 15.6 Component chung chỉ khác trạng thái (người dùng chốt 2026-12-03)

- Cùng tên, cùng cấu trúc, chỉ khác tập trạng thái thì vào nhóm **Khác**, với ba lựa chọn:
  - **Gộp trạng thái vào phần chung:** component chung nhận thêm trạng thái mới; các app cũ không dùng trạng thái đó nên không màn nào đổi.
  - **Giữ riêng cho app:** có tiền tố app (`A2-<tên>`, §9.1).
  - **Dùng phần chung, bỏ trạng thái thêm.**
- Mặc định: không có, giống nhóm Khác.
- Trang ghi rõ trạng thái nào chỉ có ở bên nào.

### 15.7 Đọc và ghi không lệch khi bố cục trang đổi (người dùng yêu cầu)

Một app có thể chuyển từ "trang riêng" sang "section trong trang `Screens`", hoặc ngược lại, khi số app hay gói Figma thay đổi. Đọc và ghi phải cho cùng một kết quả ở cả hai bố cục.

**Hiện trạng (đã đọc code):**
- Section **trong một trang** đã được xử lý:
  - runtime dựng màn tìm cả trong section (`core/figma-runtime.js:179`, `SW`);
  - bước xếp màn tạo và tìm section theo plugin data `sec` (`core/figma-layout.mjs:50-60`);
  - job đọc liệt kê frame trong section ở mọi độ sâu (`LIST_CODE`, `core/figma-read.mjs:85-97`); bước đọc courier dùng cùng đoạn này trong `readBatchPayload` (`core/figma-read.mjs:336-343`).
- Node id **đã có** trong `state.json`: `screens[].root` (`core/figma.mjs:834`), `components[].root` (`core/figma.mjs:782-783`). Shots, ghi ID và scan **đã tra theo node id** (`core/figma.mjs:882`; `core/figma-ids.mjs:113, 293`). `check` và `export` không gọi Figma.
- Chỗ lệch là **các lần tìm còn lại chỉ trong một trang**:
  - runtime dựng màn tìm trong `D.page` (`core/figma-runtime.js:172-181`);
  - runtime dựng component tìm trong `D.cp` (`core/figma-runtime-cmp.js:17`);
  - layout tìm trong `D.pg` (`core/figma-layout.mjs:48-51`);
  - ký lại R99 chỉ trên trang của project (`core/figma-vars.mjs:296`); từ 0.10.2 đã vào mọi section của các trang đó (`:298`), chỉ còn thiếu trang của app khác;
  - danh sách của job đọc theo `source.page` (`core/figma-read.mjs:85-90`).
  - Hệ quả: chuyển app từ trang `A2` sang section trên trang `Screens` thì plan không thấy màn cũ, dựng thêm một bản mới, còn bản cũ thành bản mồ côi. Ở chiều đọc, `source.page` còn trỏ trang cũ thì đọc trượt hoặc đọc thiếu.
- Bước layout tạo section vùng `a:<vùng>` và nhóm `g:<vùng>/<module>` ngay trên trang (`core/figma-layout.mjs:55-56`). Khóa không có app, nên hai app có cùng module dùng chung một section nhóm, và kích thước section chỉ tính màn của app đang chạy (`core/figma-layout.mjs:58`). Frame được lấy theo `file` thôi (`core/figma-layout.mjs:51`). Section rỗng không thuộc lượt này bị xoá (`core/figma-layout.mjs:60`).

**Quy tắc:**
- **Nhận diện chỉ theo plugin data**, không theo trang, section, tên frame hay vị trí:
  - màn: (app, mã màn, file);
  - component: (tên, nguồn);
  - section: (`sec`, app).
- **Chỉ áp khi project có `shared` (người dùng chốt 2026-12-03).** Gửi node id trong dữ liệu lô và tìm trên mọi trang làm đổi byte script `plan`, trái với phạm vi "không đổi một byte" của §13. Cách rẻ và nhất quán: node id chỉ nằm trong dữ liệu lô khi project có `shared`; không có `shared` thì dữ liệu lô như hiện nay và runtime tìm như cũ (runtime được lên phiên bản theo §13).
- **Tìm trên mọi trang của file**, không chỉ trang đích. Chỉ phải đổi năm chỗ ở trên: runtime màn, runtime component, layout, ký lại R99 (chỉ còn danh sách trang: lấy trang của mọi app từ `apps.json`; phần section xong ở 0.10.2), danh sách của job đọc. Shots, ids, scan đã tra theo id; `check`, `export` không đọc Figma.
  - Có hai bản cùng khoá thì dừng, báo cả hai vị trí. Không tự chọn bản nào.
  - **Chi phí (tối ưu tối đa):** không quét toàn file mỗi lô.
    - Runtime tra thẳng node id đã lưu trong `state.json` bằng `getNodeByIdAsync`, rồi kiểm plugin data khớp khoá.
    - Chỉ khi tra trượt (node bị xoá hoặc dời sang file khác) mới quét. Mỗi lô quét tối đa một lần, dựng chỉ mục khoá → node một lần cho cả lô.
    - Trang chưa nạp thì chỉ nạp (`loadAsync`) khi phải quét.
    - Phần này nằm trong 446 B còn lại của runtime màn (§3).
    - Số đo cần ghi: thời gian tra theo id so với quét toàn file, trên file 3 app.
- **Layout ở bố cục section:** layout của app đặt section vùng / nhóm **bên trong** section app; khóa `sec` có mã app (`<app>:a:<vùng>`); frame được lấy theo (app, mã màn, file). `--no-arrange` (`core/figma.mjs:401`) vẫn tắt bước này khi cần.
- **Trang đích chỉ quyết định chỗ đặt màn mới.** Màn đã có ở chỗ khác:
  - plan in một dòng "đã ở <trang>/<section>";
  - **không tự dời**. Muốn dời thì dùng bước chuyển bố cục bên dưới.
- **Chuyển bố cục là một bước riêng, có xác nhận:**
  - Chỉ dời node (`appendChild` sang section hoặc trang mới) và giữ toạ độ tương đối giữa các màn của app. Không dựng lại, nên node id, instance và chỉnh sửa tay được giữ nguyên.
  - Ghi bố cục mới vào trạng thái Figma của project.
  - Sau khi dời, chạy check: số màn trước và sau bằng nhau, không có bản trùng khoá.
- **Job đọc (nguồn Figma):** chọn màn theo khoá plugin data khi có, nếu không thì theo tên frame cộng app.
  - `source.page` chỉ là gợi ý chỗ tìm đầu tiên, không phải điều kiện.
  - Job đọc nhận thêm bộ lọc section (`sec` có mã app, hoặc tên section) trong `listScreensPayload` / `readBatchPayload`. Trên trang dùng chung, app nguồn Figma phải có bộ lọc này hoặc `source.screens`; không có thì bước `source` dừng, vì nếu không nó đọc màn của mọi app.
  - Toạ độ trong bản đọc không phụ thuộc bố cục: `figma-read.mjs` đặt gốc màn ở (0, 0) (`core/figma-read.mjs:204`); `figma-source.mjs` trừ thêm `root.x`, `root.y` (bằng 0, `core/figma-source.mjs:507`). Nằm trong section hay đứng thẳng trên trang đều cho cùng một kết quả.

**Kiểm chứng:**
- Fake Figma, cùng một project. Dựng ở bố cục "trang riêng", chuyển sang "section", rồi:
  - plan ra 0 lô màn;
  - check đạt;
  - bản đọc của từng màn **trùng từng byte** với trước khi chuyển. So theo node id (cột `node` của `read.json`) và hash nội dung, không theo tên `read-<k>.json`: `k` là vị trí của màn trong danh sách (`core/source.mjs:9-11`), dời bố cục có thể đổi thứ tự;
  - không có bản trùng khoá.
- Làm như trên theo chiều ngược lại.
- Hai bản cùng khoá ở hai trang: plan và job đọc đều dừng và nêu cả hai vị trí.
- Một lần chạy thật trên Figma cho việc chuyển bố cục, ghi số đo vào README.

## 16. Thay đổi so với bản 2026-12-02

Lý do chung: soát lại theo code 0.10.1 (`905169b`) và quyết định của người dùng 2026-12-03 (dòng 1-38); soát lại theo code 0.11.0 (`bc82cc6`, gồm 0.10.2) (dòng 39-48); quyết định của người dùng 2026-12-03 cho các điểm còn chờ (dòng 49-57).

| # | Chỗ | Thay đổi | Lý do |
|---|---|---|---|
| 1 | Đầu doc | Thêm ngày cập nhật, commit đối chiếu | Doc nay dựa trên code 0.10.1 |
| 2 | §1 | Project đọc HTML hoặc nguồn Figma | Plan 10 phần 1 đã gộp (`ca987e4`, `6a774ee`) |
| 3 | §1 | `layout.mjs:140` → `:153`; `tokens.mjs:277-285` → `:287-297`; thêm R4 | Dòng code đã dời; R4 đổi cách đặt tên role cho nguồn Figma |
| 4 | §1, §9.1 | Component nhận diện bằng plugin data `cmp` và khóa `cs:<tên>`, cả hai cần nguồn | Bản cũ ghi "bằng tên", không đúng khóa thật |
| 5 | §3 | Runtime màn ≤ 17 408 B (còn 446 B), runtime component ≤ 16 384 B (còn 5 626 B) | Bản cũ ghi 16 384 B cho cả hai; người dùng chốt giữ 17 408 B |
| 6 | §5 | Thêm `tokens.css`, `figma-state.json` vào kho | Đầu vào của `spec-to-html`; chỗ ghi kết quả thăm dò |
| 7 | §6 | `readProject` phải nhận khóa mới; `next.mjs` truyền `--cmp-page`; `source.route` khác `figma.route` | Code hiện từ chối khóa lạ |
| 8 | §7.1 | Role theo nguồn (HTML / Figma); biến library chưa thành token; `spec-to-html` nhận `tokens.css` của kho | Thiếu logic nguồn Figma và cách app sau lấy bộ biến |
| 9 | §9.1, §11, §15.2, §15.6 | Tiền tố component dùng `-` (`A2-Card`, ID `C-A2-Card`); biến giữ `/` | `/` là dấu tách variant; `componentId` lấy phần trước `/` |
| 10 | §9.1 | Đề xuất (chờ duyệt): từ chối tên chung bắt đầu bằng `<mã app>-` hoặc `<mã app>/` | Giữ bảo đảm không trùng tên khi tiền tố là `-` |
| 11 | §9.2 | App nguồn Figma dừng ở `FIGMA_PART2`; lô chung cùng plan với màn | Phần 2 chưa có; waves chỉ tính trong một plan |
| 12 | §9.2 | Không chạy courier / shots hai app cùng lúc; key carrier có mã app | Trang `_vd-carriers`, `_vd-shots` và key carrier là của cả file |
| 13 | §9.3 | Số mode cần và giới hạn 10 mode của Pro | Đo 2026-12-03 |
| 14 | §10 | Thêm bảng đã đo (Pro, 2026-12-03); kết quả theo gói ghi vào trạng thái project, không vào `figma-facts.json` | Số đo mới; `figma-facts.json` là hành vi API của cả plugin |
| 15 | §11 | Luồng riêng cho app nguồn Figma; layout cần mã app; export: trường nguồn trong `design-data.v1` (schema đóng, sync sang vuong-test), nguồn token trong `$extensions` | Thiếu logic hiện có |
| 16 | §12 | Fake Figma thêm giới hạn trang / mode, import theo khóa, mục remote | Fake hiện không có |
| 17 | §15 (đầu) | Bốn điểm đề xuất thành quyết định | Người dùng chốt 2026-12-03 |
| 18 | §15.1 | Chừa 1 chỗ trang tạm; dừng khi dưới 3 chỗ | Plugin tạo `_vd-carriers`, `_vd-shots`, `_vd-probe` |
| 19 | §15.1 | Thăm dò là job riêng trước plan; số đo Pro; đề xuất bỏ liệt kê library ở cách một file | `figma.mjs plan` không gọi Figma; liệt kê library chiếm 1 891 ms |
| 20 | §15.1 | Quy tắc hạn mức MCP: in số lần gọi, cảnh báo, không đoán | Bản cũ có nêu hạn mức nhưng không có cách xử lý |
| 21 | §15.2 | Tiền tố tên frame đổi ID R3: đọc lại phải bỏ tiền tố | Runtime đặt tên frame bằng mã màn; R3 = `classOf(tên frame)` |
| 22 | §15.2, §15.4 | Đếm tên trùng và kiểm instance sau library bằng job chỉ đọc mới | `figma.mjs check` không đọc Figma |
| 23 | §15.3 | Phần 1 xong (0.9.0), 10b (0.10.0), sửa nhỏ courier (0.10.1); phần 2-5 chưa có thiết kế; bỏ bước 1 của thứ tự làm | Trạng thái đã đổi |
| 24 | §15.3 | Mục library của kho vào Trùng: phải đọc `key` của component và biến remote | Job đọc hiện chỉ có cờ `remote` |
| 25 | §15.4 | 0 lô màn cần R99 ký lại trên trang của mọi app và trong section | R99 hiện chỉ trên trang của project, không vào section |
| 26 | §15.7 | `figma-read.mjs:57` → `:85-97`; thu hẹp: node id đã có, chỉ đổi 5 chỗ | Dòng đã dời; shots / ids / scan đã tra theo id |
| 27 | §15.7 | Section của layout có mã app | Khóa `sec` hiện không có app |
| 28 | §15.7 | Job đọc lọc theo app / section trên trang dùng chung | Job đọc hiện lấy mọi frame của trang |
| 29 | §15.7 | So bản đọc theo node id và hash, không theo `read-<k>.json`; toạ độ theo `figma-read.mjs:204` | `k` là vị trí trong danh sách; gốc màn đặt ở (0, 0) khi đọc |
| 30 | §15.4 | Thêm điều kiện 2: hash giữ màn tính theo biến chung đã gắn (việc phải làm) | Plan giữ màn theo hash trên giá trị thật (`figma.mjs:462-465`); "kho thắng" đổi giá trị nên màn bị gửi lại |
| 31 | §15.4 | R99 đệ quy vào SECTION trên mọi trang có màn hoặc component của mọi app | R99 bỏ qua cả component trong section (`figma-vars.mjs:298`) |
| 32 | §15.4 | R99 không vào section: lỗi đã xác nhận trong 0.10.1, sửa ở `fix/vuong-design-r99-sections` | Tái hiện trên fake Figma |
| 33 | §15.7 | Node id và tìm mọi trang chỉ khi có `shared` | Giữ phạm vi "không đổi một byte" của §13 |
| 34 | §15.1 | "Một trang tạm mỗi lúc" thành việc phải làm | `_vd-probe` không bị xoá; `_vd-carriers` chỉ đi với `carriers-clean.js` |
| 35 | §11 | `sync-shared.py` chỉ chép sang vuong-test; bản vuong-design chép tay, test chặn lệch | `tools/sync-shared.json:6-16`, `test/schema-check.test.mjs:116-118` |
| 36 | §3, §1, §4, §7.4, §15.1 | Sửa dẫn nguồn: 400 KB (`next.mjs:261, 272`), trang `answer.mjs` (`ids-page.mjs:32-33`), `figma.mjs:2`, `project-file.mjs:124-125`, `carrier.js` (`vd-figma-courier.md:14`, không có bước dọn), cache | Dẫn sai chỗ ở bản trước |
| 37 | §13 | Đổi nhãn "Đề xuất của người viết" thành đã chốt | Người dùng duyệt §13 ngày 2026-12-02 |
| 38 | §10 | Ghi nguồn số đo Pro (phiên làm việc, script chưa có trong repo) | Mọi số phải có nguồn |
| 39 | Đầu doc | Đối chiếu code 0.11.0 (`bc82cc6`); ghi rõ doc này chưa có số plan, "plan 11" là UI-check inputs | 0.10.2 và 0.11.0 đã gộp vào `feat/vuong-design-principles` |
| 40 | §1, §7.1, §9.1 | `tokens.mjs:287-297` → `:338-347`; `:33-38` → `:40-45`; `:169-172` → `:190-193`; `ids-format.mjs:9-11` thêm `:42-43` | Plan 11 thêm code vào `tokens.mjs` (`cssVarName`, `vars` / `aliases`, `untokenised`) |
| 41 | §1 | Số màu gốc có thể dời khi lên 0.11.0 (icon `currentColor` thêm lần dùng màu) | `README.md:237`; thêm lý do cho sổ tên |
| 42 | §7.1 | Token role có `var`, `vars`, `aliases`; gốc có `untokenised`; ghép cặp theo biến CSS tra như `varIndex`; chờ quyết kho giữ bí danh nào | `core/tokens.mjs:34-39, 47-55, 500-504, 565`, `core/token-vars.mjs:21-35` |
| 43 | §11 | Mã màn không được bắt đầu bằng tiền tố hợp đồng; đề xuất (chờ duyệt) cấm mã app trùng tiền tố hợp đồng; `C-A2-Card` hợp mẫu `componentId` | `core/ids.mjs:105-110`, `core/ids-format.mjs:51-58`, `schemas/design-data.v1.schema.json:61-64` |
| 44 | §11 | `component` ở `:477-515` (vẫn đóng, vẫn 4 trường); `$comment` cho thêm trường tùy chọn, tiền lệ `tol`; test chép schema `:116-124` kiểm cả `ids.v1` | Plan 11 thêm `tol` vào schema và `ids.v1` vào bản của vuong-design |
| 45 | §11 | "Chép `tokens.json` là plan 11, chưa gộp" → plan 11 đã gộp: chép `tokens.json`, blocker `vars`, `tol`, export cũ theo `tokens.json` / allowlist; `tokens.json` của app phải chứa token chung | `core/export.mjs:461-467, 559, 581-582`, `core/next.mjs:387-389` |
| 46 | §15.3 | Thêm 0.10.2 (R99) và 0.11.0 (plan 11) vào trạng thái | `078c06a`, `96a2360`, `bc82cc6` |
| 47 | §15.4 | Điều kiện 1: phần section xong ở 0.10.2 (lỗi một app đã sửa); còn lại cho nhiều app là danh sách trang lấy từ `apps.json` | `core/figma-vars.mjs:296, 298`, `core/figma.mjs:288`, `test/figma-cmp.test.mjs:381` |
| 48 | §15.7 | Năm chỗ: mục R99 chỉ còn đổi danh sách trang | Như dòng 47 |
| 49 | §15.4 (A) | Điều kiện 2: có `shared` thì hash thuộc tính gắn biến chung tính theo id / tên biến; không `shared` giữ hash như nay. Đã chốt | Người dùng chốt 2026-12-03 |
| 50 | §15.7 (B) | Node id trong dữ liệu lô và tìm trên mọi trang chỉ khi có `shared`. Đã chốt | Người dùng chốt 2026-12-03 |
| 51 | §9.1 (C) | Bỏ "đề xuất (chờ duyệt)": bước `shared` từ chối tên chung bắt đầu bằng `<mã app>-` / `<mã app>/` | Người dùng chốt 2026-12-03 |
| 52 | §15.1 (D) | Bỏ "đề xuất (chờ duyệt)": chỉ liệt kê library khi `vd-shared.json` chọn cách library | Người dùng chốt 2026-12-03 |
| 53 | Đầu doc, §11, §15.3 (E) | Plan triển khai doc này là plan 14 | Plan 11 = UI-check inputs; plan 12, 13 đã được plan 11 đặt tên (`plan-11…md:15, 181`) |
| 54 | §7.1 (F) | Kho chỉ giữ `var` của role chung; `vars` / `aliases` ở `tokens.json` của từng app | Người dùng chốt 2026-12-03 |
| 55 | §11 (G) | ds của app ghi `tokens.json` gộp (chung + riêng, nguồn trong `$extensions['vuong-design']` của từng token); export không đổi | Người dùng chốt 2026-12-03 |
| 56 | §11, §15.2 (H) | `apps.json` từ chối mã app trùng tiền tố hợp đồng, nêu lý do | Người dùng chốt 2026-12-03; `core/ids-format.mjs:51-58` |
| 57 | §1, §13 (I) | Sổ tên màu của từng app, lập từ `tokens.json` đang có trước lần ds đầu ở phiên bản mới; 0.11.0 dời 21/25 tên màu trên project 76 màn; sửa ở 0.11.1 cho mọi project | Người dùng chốt 2026-12-03; `README.md:237`, `core/inventory.mjs:88-92` |
| 58 | §1, §5, §13 | Đối chiếu code mới nhất (`4f89b0a`, 0.11.1; không nhánh nào có code vuong-design mới hơn): dòng `tokens.mjs` dời (`:338-347` → `:377-390`, `:40-45` → `:45-50`); `names.json` của kho dùng định dạng sổ 0.11.1 + `meta` (app, ngày); plan 14 bỏ module sổ thứ hai và `vd-prim-ledger.json`, mốc "không đổi byte" là 0.11.1, fixture `sample-a` | Người dùng duyệt 2026-12-03 |

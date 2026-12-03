# vuong-design: DS chung cho nhiều app (kho DS chung)

Ngày: 2026-12-02. Trạng thái: đã duyệt (2026-12-02, gồm phản hồi soát §15).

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
- Mỗi project (`vd-project.json`) đọc đúng một file HTML. ds rút token, vai trò, thang giá trị trong phạm vi file đó (`README.md`, "Design system CLI"). Chưa có khái niệm DS chung.
- Màn trong Figma được nhận diện bằng cặp (mã màn, tên file HTML) và chỉ tìm trong trang đích (`core/figma-runtime.js:91, 181`; tên file là `basename` của HTML, `core/layout.mjs:140`). Hai app cùng tên file (ví dụ cùng `screens.html`), cùng mã màn `S1`, cùng một trang thì **app sau dựng đè màn của app trước**. Xem §15.2.
- **Component chỉ được nhận diện bằng tên** trên trang Components (`core/figma-runtime-cmp.js:17`). Hai project cùng có `Button` thì project sau sửa luôn `Button` của project trước.
- **Biến được tìm theo tên và bị cập nhật khi giá trị khác** (`README.md`, "Figma variables"). Tên màu gốc lại đánh số theo số lần dùng (`core/tokens.mjs:277-285`), nên `color/c01` của app 2 có thể là màu khác `color/c01` của app 1. Đẩy app 2 vào cùng file thì app 1 đổi màu.
- Tên trang màn đặt được theo project (`figma.page`). Trang Components chỉ đổi được bằng cờ `--cmp-page`.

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
- Giới hạn lô Figma như hiện nay (50 KB với bridge, 400 KB với courier). Runtime khi cài ≤ 16 384 B mỗi file.
- Mọi quyết định đi qua trang có server (`answer.mjs` / `approve.mjs`), không mở file, không ghi tay sổ.
- Plugin phải chạy được với mọi gói Figma và cả hai cách dựng (một file, library). Giới hạn của từng gói là điều kiện plugin phải phát hiện và xử lý, không phải lý do bỏ một cách dựng (§15.1).

## 4. Các hướng đã xét

| Hướng | Nội dung | Được | Mất |
|---|---|---|---|
| **1 (chọn)** | Kho DS chung là một thư mục riêng, có sổ tên. Mỗi app khai báo trỏ tới kho. ds của app so với kho, rồi mở trang duyệt 3 nhóm | Mỗi lần chỉ chạy màn của một app; app nào làm trước cũng được (case f); tên chung cố định; theo khuôn sổ và trang duyệt đã có | Thêm một thư mục và một sổ phải giữ |
| 2 | Một project bao cả 3 app, một lần ds đọc mọi HTML và tự chia | Thấy toàn cảnh | Mỗi lần chạy phải mở lại màn của mọi app trong trình duyệt (cache chỉ bỏ qua phần tính toán, `core/cache.mjs`); vẫn cần sổ tên như hướng 1 |
| 3 | App 1 làm gốc, app sau trỏ vào kết quả của app 1 | Ít code nhất | Lệch về app 1; không hợp case d và f; sửa phần chung thành sửa app 1 |

Người dùng chọn **hướng 1** và **cách A** (người duyệt quyết chung hay riêng).

## 5. Kho DS chung

Một thư mục, mặc định tên `ds-shared/`, do người dùng đặt chỗ. Nội dung:

| File | Nội dung |
|---|---|
| `vd-shared.json` | khai báo kho: `version`, `about`, cấu hình Figma của DS chung (§9) |
| `tokens.json` | token chung, cùng định dạng DTCG với `tokens.json` của ds (primitive, role, component) |
| `names.json` | **sổ tên**: mỗi token chung một dòng (tên, giá trị, app đưa vào, ngày); chỉ thêm, không đổi số |
| `components/<tên>.json` | component chung: khai báo (như `vd-components.json`), chữ ký cấu trúc và bản spec dùng để dựng Figma, lấy từ app đã đưa nó vào |
| `apps.json` | danh sách app đã dùng kho: mã app, đường dẫn project, các mục chung mà app đang dùng (để tính màn bị ảnh hưởng, §7) |
| `hub.lock` | chữ ký nội dung kho hiện tại (§8) |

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

## 7. So với kho và trang duyệt

### 7.1 Ghép cặp

Sau khi ds của app chạy xong (sau bước chuẩn hoá và các câu hỏi hiện có), một bước mới so DS của app với kho:

| Loại | Trùng | Khác | Mới |
|---|---|---|---|
| Token màu, khoảng cách, bo góc, chữ… (primitive) | cùng giá trị với một primitive trong kho | (không có: primitive chỉ là giá trị) | giá trị chưa có trong kho |
| Token vai trò (role) | cùng tên, cùng giá trị | cùng tên, giá trị khác | tên chưa có trong kho |
| Component | cùng tên, cùng chữ ký cấu trúc và trạng thái | cùng tên, chữ ký khác | tên chưa có trong kho |

- Giá trị **gần** một giá trị của kho (ví dụ hai màu lệch 1 đơn vị) đi vào câu hỏi chuẩn hoá hiện có, với giá trị của kho là lựa chọn đề xuất. Đây là đề xuất của mình: chuẩn hoá đã là chỗ hỏi việc gộp giá trị gần nhau.
- Tên role lấy từ biến CSS trên `:root` (như hiện nay). App dùng chung bộ biến CSS với kho thì ghép cặp theo tên chính xác.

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

Dùng khuôn trang duyệt hiện có (`answer.mjs`, chọn bằng radio, "Not answered" khi chưa chọn, Submit báo các mục chưa trả lời). Mở bằng `answer.mjs --project <app> --shared`.

## 8. Chặn ghi đè kho

Một người dựng, nhưng có thể có hai trang duyệt mở cho hai app. Trang ghi lại chữ ký kho (`hub.lock`) lúc mở. Submit mà kho đã đổi thì từ chối, báo app nào đã đổi kho, và yêu cầu chạy lại ds của app này.

## 9. Figma

### 9.1 Đặt tên

- Phần chung giữ tên như hiện nay: `color/c01`, `role/color-primary`, component `Button`.
- Phần riêng có tiền tố app: biến `A2/color/c01`, `A2/role/color-primary`, component `A2/Card`. Tên primitive riêng đánh số riêng trong app, không chạm số của kho.
- Plugin data của component và biến ghi thêm nguồn (`shared` hoặc mã app). Runtime tìm component theo (tên, nguồn) thay vì chỉ theo tên, để không còn đè.

### 9.2 Hai cách dựng

| | Một file (Starter hoặc Pro) | Library (Pro) |
|---|---|---|
| DS chung | biến + trang `Components` trong file chung | file library riêng; `vd-shared.json` ghi tên file |
| App | mỗi app một trang màn (`figma.page`) | mỗi app một file riêng |
| Phần riêng của app | cùng trang `Components`, trong một section theo mã app | trang `Components` trong file của app |
| Gửi DS chung | plan của app nào chạy trước cũng gửi phần chung còn chờ (state ghi theo chữ ký kho) | plan riêng của kho (`figma.mjs plan --shared`) gửi vào file library |
| Màn dùng phần chung | instance của component trong file | import component và biến bằng khóa từ library đã publish |

- Cách library cần người dùng publish library sau mỗi lần phần chung đổi, rồi nhận cập nhật ở file app. `next.mjs` in bước này như một việc của người dùng và chờ người dùng xác nhận.
- Việc import theo khóa (`importComponentByKeyAsync`, `importVariableByKeyAsync`) qua `use_figma` phải được đo trước (§10).

### 9.3 Màu riêng trên component chung (case b)

Component chung dùng biến role chung. Một app có giá trị riêng cho role đó thì có hai cách, chọn theo kết quả đo (§10):

1. **Mode theo app** trên nhóm biến `Role`: thêm mode `A2`, trang màn của app đặt mode `A2`. Gọn nhất, nhưng cần gói Figma cho nhiều mode. Kết hợp với `themes` thì mode là `A2 Light`, `A2 Dark`.
2. **Ghi đè trên instance**: màn của app gắn biến `A2/role/...` lên node của instance. Chạy được ở mọi gói, nhưng lô dựng màn lớn hơn.

Plugin thử cách 1 trước (thăm dò số mode tối đa của file), không được thì dùng cách 2 và báo cho người dùng.

## 10. Phải đo trước khi chốt chi tiết

| Việc | Đo gì |
|---|---|
| Starter và mode | Số mode tối đa trên một nhóm biến ở file của gói Starter (thăm dò kiểu `figma-probe.mjs`, kết quả ghi vào `core/figma-facts.json`) |
| Import từ library | `importComponentByKeyAsync` và `importVariableByKeyAsync` chạy qua `use_figma` (courier) và bridge; thời gian mỗi lần import |
| Chi phí bước so với kho | Thời gian ghép cặp trên bộ màn mẫu chia thành 2–3 app giả |
| Màn bị ảnh hưởng | Thời gian tính trên 3 app giả, và số màn phải chạy lại ds khi sửa một token chung |
| Ghi đè instance (cách 2 của §9.3) | Kích thước lô tăng thêm bao nhiêu trên mỗi màn |

## 11. Vị trí trong quy trình

```
layout → ds → (câu hỏi, duyệt như cũ) → shared (mới) → cmp → ids → figma plan → send → … → export
                                          │
                                          └─ sửa phần chung → các app bị ảnh hưởng: ds lại → plan
```

- `next.mjs` thêm bước `shared` khi project có khóa `shared`: chờ duyệt khi còn mục nhóm Khác chưa chọn, hoặc kho mới hơn kết quả so sánh của app.
- `cmp` dùng phần chung từ kho, chỉ dựng component riêng của app.
- Sổ ID: component chung có ID trong kho (`C-<tên>`), component riêng của app có ID trong sổ của app (`C-A2-<tên>`).
- `export` ghi rõ mỗi token, component là `shared` hay của app.

## 12. Kiểm chứng

- Test đơn vị cho ghép cặp (trùng / khác / mới với primitive, role, component), sổ tên (chỉ đếm lên, chạy lại không đổi byte), chặn ghi đè kho, tính màn bị ảnh hưởng.
- Bộ test kịch bản a–f: HTML giả của 2–3 app (mã giả, không tên thật), mỗi kịch bản kiểm kết quả kho, tên, và các màn phải chạy lại.
- Project không có `shared`: kết quả trùng từng byte với hiện nay trên bộ màn mẫu.
- Fake Figma (`test/fake-figma.mjs`): hai app chung một file không đè biến và component của nhau; sửa phần chung chỉ đổi đúng các instance liên quan.
- Chạy thật trên Figma cho **cả hai** cách dựng (một file và library, tài khoản Pro), ghi số đo vào README.

## 13. Quyết định thêm sau khi đọc soát

**Người dùng đã chốt**
- **Kho thắng, tự áp.** Sau khi "Sửa phần chung", HTML của app khác vẫn giữ giá trị cũ. ds của app đó coi giá trị của kho là một mục chuẩn hoá đã duyệt (như câu hỏi chuẩn hoá đã trả lời): bản đích (`spec-norm`) dùng giá trị kho, Figma dựng theo giá trị kho, phần kiểm tra so với bản đã chuẩn hoá. Không bắt sửa HTML. Thay đổi hiện trong mục "changes" của trang ds, nguồn ghi là kho.
- **App đã dựng Figma vẫn tham gia kho được, đổi tên tại chỗ.** Plugin đổi tên biến và component trong Figma (thêm tiền tố app, gắn dữ liệu nguồn), giữ nguyên node, instance và chỉnh sửa tay. Component đã dựng trước đây không có dữ liệu nguồn thì được coi là của app đã dựng nó (theo `file` trong plugin data, nếu không có thì theo project đang chạy). Cần một bước di chuyển riêng, có test trên fake Figma và một lần chạy thật.

**Đề xuất của người viết (người dùng soát khi duyệt)**

- **Phạm vi "không đổi một byte" (§2):** áp cho đầu ra của ds, cmp, ids, export và các script `figma.mjs plan` ghi ra khi project không có `shared`. Runtime Figma được phép lên phiên bản (tìm component theo (tên, nguồn), không có dữ liệu nguồn thì tìm theo tên như cũ), nhưng việc lên phiên bản runtime **không được làm gửi lại màn hay component** đã dựng.
- **Chữ ký component (§7.1):** so cấu trúc, trạng thái, và token gắn vào **theo tên role**, không theo giá trị. Bỏ qua nội dung chữ và icon cụ thể. Nhờ vậy case b (cùng Button, khác màu thương hiệu) rơi vào nhóm Trùng.
- **Theme:** kho giữ giá trị mỗi theme cho mỗi role chung. Một role là Trùng khi mọi theme cả hai bên cùng có đều trùng giá trị. App thiếu một theme mà kho có thì app dùng giá trị theme đó của kho.
- **Màu riêng ở cách library (§9.3):** phần riêng không được nằm trong file library, nên cách library luôn dùng ghi đè trên instance (cách 2). Mode theo app (cách 1) chỉ dùng ở cách một file.
- **Tên primitive riêng của app:** cũng có sổ tên riêng của app (cùng module với sổ của kho), để chạy lại không đánh số lại và không đổi tên biến trong Figma. Đưa một primitive vào kho thì nó lấy số tiếp theo của kho; các tên riêng khác giữ nguyên.
- **Xoá hoặc trả một mục kho về riêng:** ngoài phạm vi bản này. Mục chung không còn app nào dùng chỉ được báo trên trang.
- **Trạng thái gửi Figma của phần chung (cách một file):** nằm trong kho (`ds-shared/figma-state.json`), được bảo vệ bằng cùng `hub.lock`. App nào plan cũng đọc trạng thái này, chỉ gửi phần chung còn chờ, và không bao giờ gửi một bản cũ hơn bản trong kho.
- **Giữ lựa chọn qua các lần chạy:** mỗi app có file lựa chọn (giống file rules, do trang ghi), khóa theo mục và giá trị. Chạy lại thì chỉ hỏi mục mới hoặc mục đã đổi. App không có mục nào bị một thay đổi của kho chạm tới thì được coi là đã cập nhật.

## 14. Để lại cho người làm

- Tên hàm, tên module, cấu trúc chi tiết của `names.json`, `apps.json`, `components/<tên>.json`.
- Ngưỡng "giá trị gần" khi đưa giá trị của kho vào câu hỏi chuẩn hoá (dùng lại ngưỡng chuẩn hoá hiện có nếu hợp).
- Bố cục trang duyệt (theo khuôn các trang hiện có, góc vuông).
- Cách ghép cặp component khi chữ ký chỉ khác trạng thái (coi là Khác, hay gộp trạng thái); đề xuất trong plan, có số đo.

## 15. Phản hồi soát lần 1 (2026-12-02)

Người dùng đã duyệt các điểm dưới đây. Mục nào ghi "đề xuất" thì chờ người dùng soát khi duyệt bản tiếp.

### 15.1 Giới hạn gói Figma: plugin phát hiện và xử lý, không thu hẹp thiết kế

- Plugin hỗ trợ đầy đủ **cả hai** cách dựng (§9.2). Cách library là cách chính thức, chạy thật bằng tài khoản Pro như cách một file.
- Giới hạn đã biết (có nguồn) mà plugin phải xử lý:
  - Gói Starter: tối đa 3 trang mỗi file trong team project (Drafts không giới hạn trang) và 3 file thiết kế ([Figma pricing FAQ](https://www.figma.com/pricing-faq/), [Starter plan overview](https://help.figma.com/hc/en-us/articles/13838684089751-Starter-plan-overview)). Không publish được library.
  - MCP chính hãng (route courier) trên Starter hoặc ghế View/Collab: giới hạn số lần gọi mỗi tháng. [Tài liệu developer](https://developers.figma.com/docs/figma-mcp-server/plans-access-and-permissions) ghi 6, một số trang khác ghi 20.
  - Số mode tối đa của một nhóm biến theo gói: chưa có thông tin (nguồn mâu thuẫn), phải đo (§10).
- **Chọn cách dựng:** gói publish được library (Pro trở lên) thì người dùng chọn một trong hai cách ở §9.2, ghi trong `vd-shared.json`:
  - **library:** DS chung ở file library riêng, mỗi app một file. Quy tắc số trang bên dưới không áp vì mỗi file chỉ có màn của một app.
  - **một file:** áp quy tắc số trang bên dưới.
  Gói không publish được library (Starter) thì chỉ có cách một file. Chọn library trên gói đó thì bước thăm dò báo lỗi và dừng, không tự đổi sang một file.
- **Bố cục trang của cách một file (người dùng đã chốt):**
  - Không giới hạn trang (Pro trở lên, hoặc Drafts): mỗi app một trang màn, cộng trang `Components`.
  - Có giới hạn: plugin đếm số chỗ trang còn lại, tức giới hạn trừ các trang không phải do plugin tạo (Cover, ghi chú…).
    - **Còn dưới 2 chỗ:** dừng trước khi dựng. Người dùng phải tạo file mới. `next.mjs` nêu số trang đang có và giới hạn. Không có bố cục dồn mọi thứ vào 1 trang.
    - **Số app ≤ 2 và đủ chỗ cho (số app + 1) trang:** mỗi app một trang, cộng trang `Components`.
    - **Còn lại (từ 3 app trở lên, hoặc thiếu chỗ):** trang `Components`, cộng một trang `Screens` có mỗi app một section mang mã app. Frame màn trong section vẫn có tiền tố app (§15.2).
  - Plugin báo bố cục đã chọn bằng một dòng.
  - Cách dò giới hạn (thử tạo trang rồi xoá ở bước plan, không ở job đọc) và câu lỗi Figma trả về phải đo trên một file Starter thật (§10).
- **Đề xuất:** thêm một bước thăm dò file đích theo khuôn `figma-probe.mjs`, chạy qua cả bridge lẫn courier.
  - Đo số trang thêm được, số mode tối đa, và việc có dùng được library hay không.
  - Kết quả ghi vào trạng thái Figma của project.
  - `figma.mjs plan` chọn bố cục theo kết quả đo:
    - đủ trang: mỗi app một trang;
    - thiếu trang: mỗi app một **section** trong một trang chung;
    - đủ mode: màu riêng dùng mode theo app;
    - không đủ mode: dùng ghi đè trên instance (§9.3).
  - Mỗi lần đổi cách, plugin báo một dòng cho người dùng.
  - Không có nhánh nào dừng giữa chừng do chạm giới hạn.

### 15.2 Tên trong Figma không bao giờ trùng giữa các app

Plugin bảo đảm điều này. Người dùng không phải tự đặt tên khác nhau.

- **Màn:**
  - Khoá nhận diện có thêm mã app: (app, mã màn, file nguồn), ghi trong plugin data.
  - Tên frame màn có tiền tố app, ví dụ `A2 · S1 Login`.
  - Runtime tìm màn theo khoá đủ ba phần. Màn cũ không có `app` thì coi là của project đang chạy.
- **Component, biến, text style, effect style riêng của app:** có tiền tố app như §9.1 (`A2/Card`, `A2/role/color-primary`).
  - Phần chung không có tiền tố.
  - Plugin data ghi nguồn: `shared` hoặc mã app.
- **Mã app** phải duy nhất trong kho.
  - `apps.json` từ chối mã đã có.
  - Hai app cùng mã thì bước `shared` dừng, báo cả hai đường dẫn project.
- **Kiểm tra sau khi dựng:** `figma.mjs check` đếm tên trùng giữa các app trên file đích. Số này phải bằng 0, khác 0 thì check thất bại.

### 15.3 Nguồn Figma (plan 10, đang làm) và các phần sau

Doc này viết khi chỉ có nguồn HTML. Song song đang làm "Figma là một loại đầu vào" (`docs/superpowers/specs/2026-12-02-vuong-design-figma-input-design.md`, plan 10, worktree `feat/vuong-design-figma-input`). Plan 10 gồm 5 phần:

| Phần | Nội dung | Quan hệ với doc này |
|---|---|---|
| 1 (đang làm) | Đọc màn từ Figma (`figma-read.mjs`, `figma-source.mjs`, `source.mjs`). `vd-project.json` có khóa `source: { kind: 'figma', file, link, page, screens }` thay cho `html`. ds, cmp, ids chạy trên bản đọc được (`oneWidth`, không có bước verify trình duyệt) | Một app trong kho có thể là app nguồn HTML hoặc app nguồn Figma |
| 2 | Builder: dựng màn mẫu từ spec và các màn còn lại thẳng trong Figma, kèm export | Dựng màn của app phải dùng phần chung trong kho |
| 3 | Việc sửa: tạo màn mới hoặc sửa một phần tử, dùng lại component, biến, style có sẵn trong file | Tìm theo (tên, nguồn) như §9.1 và §15.2 |
| 4 | Chế độ library | **Doc này thay cho thiết kế phần 4**, không viết riêng |
| 5 | Danh mục trạng thái tham khảo (Ant Design…) | Không liên quan trực tiếp |

Những gì đổi khi app có nguồn Figma:

- **Ghép cặp (§7.1):**
  - Tên role lấy từ tên biến Figma: `figma-source.mjs` ghi vào `screen.vars`, `tok`.
  - Component lấy từ component set: `figmaDecl`, ghi ra `<out>/source/decl.json`.
  - Bảng Trùng / Khác / Mới giữ nguyên.
- **Đọc một file đã dùng library:** instance của component remote và biến remote được `figma-read.mjs` đánh dấu. **Đề xuất:** mục nào là remote từ đúng library của kho thì vào nhóm Trùng luôn, không hỏi.
- **"Kho thắng, tự áp" (§13):**
  - App nguồn Figma không có HTML để giữ giá trị cũ, vì màn đã nằm trong Figma.
  - Áp giá trị kho là gắn lại biến hoặc component chung trên chính các node đó, bằng việc sửa của phần 3, giữ chỉnh sửa tay.
  - Phải đọc lại (`source.mjs`) trước khi áp, để không áp lên bản cũ.
- **Thứ tự làm (đề xuất):**
  1. Xong phần 1 của plan 10.
  2. Làm doc này: kho, ghép cặp, trang duyệt, §15.2.
  3. Phần 3 dùng lại quy tắc tìm theo (tên, nguồn) của doc này.

### 15.4 Sửa phần chung: không gửi lại màn khi không cần (đề xuất)

- **Cách một file:**
  - Biến và component chung là cùng một node Figma, nên sửa một lần thì mọi màn của mọi app đổi ngay.
  - Các app bị ảnh hưởng chạy lại ds chỉ để báo cáo và sổ khớp với kho.
  - `figma.mjs plan` phải ra **0 lô màn** cho các app đó. Một test chặn việc gửi lại.
- **Cách library:**
  - Plan của kho gửi thay đổi vào file library.
  - `next.mjs` in bước của người dùng: publish library, rồi nhận cập nhật ở từng file app.
  - Sau đó `figma.mjs check` của từng app xác nhận instance đã nhận bản mới.
- Trang duyệt (§7.3) vẫn liệt kê màn bị ảnh hưởng trước Submit, để người dùng biết phạm vi. Danh sách này không có nghĩa là các màn sẽ bị gửi lại.

### 15.5 `apps.json` dùng đường dẫn tương đối

Đường dẫn project trong `apps.json` là đường dẫn tương đối với thư mục kho. Kho và các project chuyển sang máy khác hoặc clone về vẫn chạy.

### 15.6 Component chung chỉ khác trạng thái (đề xuất, chốt trước khi làm)

- Cùng tên, cùng cấu trúc, chỉ khác tập trạng thái thì vào nhóm **Khác**, với ba lựa chọn:
  - **Gộp trạng thái vào phần chung:** component chung nhận thêm trạng thái mới; các app cũ không dùng trạng thái đó nên không màn nào đổi.
  - **Giữ riêng cho app:** có tiền tố app.
  - **Dùng phần chung, bỏ trạng thái thêm.**
- Mặc định: không có, giống nhóm Khác.
- Trang ghi rõ trạng thái nào chỉ có ở bên nào.

### 15.7 Đọc và ghi không lệch khi bố cục trang đổi (người dùng yêu cầu)

Một app có thể chuyển từ "trang riêng" sang "section trong trang `Screens`", hoặc ngược lại, khi số app hay gói Figma thay đổi. Đọc và ghi phải cho cùng một kết quả ở cả hai bố cục.

**Hiện trạng (đã đọc code):**
- Section **trong một trang** đã được xử lý:
  - runtime dựng màn tìm cả trong section (`core/figma-runtime.js:179`, `SW`);
  - bước xếp màn tạo và tìm section theo plugin data `sec` (`core/figma-layout.mjs:50-60`);
  - job đọc liệt kê frame trong section ở mọi độ sâu (`core/figma-read.mjs:57`).
- Chỗ lệch là **mọi lần tìm đều chỉ trong một trang**:
  - runtime tìm màn trong `D.page`;
  - `source.mjs` đọc theo `source.page`.
  - Hệ quả: chuyển app từ trang `A2` sang section trên trang `Screens` thì plan không thấy màn cũ, dựng thêm một bản mới, còn bản cũ thành bản mồ côi. Ở chiều đọc, `source.page` còn trỏ trang cũ thì đọc trượt hoặc đọc thiếu.

**Quy tắc:**
- **Nhận diện chỉ theo plugin data**, không theo trang, section, tên frame hay vị trí:
  - màn: (app, mã màn, file);
  - component: (tên, nguồn);
  - section: (`sec`, app).
- **Tìm trên mọi trang của file**, không chỉ trang đích. Áp cho runtime dựng màn, dựng component, check, scan ID, chụp shot, export và job đọc.
  - Có hai bản cùng khoá thì dừng, báo cả hai vị trí. Không tự chọn bản nào.
  - **Chi phí (tối ưu tối đa):** không quét toàn file mỗi lô.
    - Trạng thái Figma của project lưu node id của mỗi màn và component đã dựng. Runtime tra thẳng bằng `getNodeByIdAsync`, rồi kiểm plugin data khớp khoá.
    - Chỉ khi tra trượt (node bị xoá hoặc dời sang file khác) mới quét. Mỗi lô quét tối đa một lần, dựng chỉ mục khoá → node một lần cho cả lô.
    - Trang chưa nạp thì chỉ nạp (`loadAsync`) khi phải quét.
    - Số đo cần ghi: thời gian tra theo id so với quét toàn file, trên file 3 app.
- **Trang đích chỉ quyết định chỗ đặt màn mới.** Màn đã có ở chỗ khác:
  - plan in một dòng "đã ở <trang>/<section>";
  - **không tự dời**. Muốn dời thì dùng bước chuyển bố cục bên dưới.
- **Chuyển bố cục là một bước riêng, có xác nhận:**
  - Chỉ dời node (`appendChild` sang section hoặc trang mới) và giữ toạ độ tương đối giữa các màn của app. Không dựng lại, nên node id, instance và chỉnh sửa tay được giữ nguyên.
  - Ghi bố cục mới vào trạng thái Figma của project.
  - Sau khi dời, chạy check: số màn trước và sau bằng nhau, không có bản trùng khoá.
- **Job đọc (nguồn Figma):** chọn màn theo khoá plugin data khi có, nếu không thì theo tên frame cộng app.
  - `source.page` chỉ là gợi ý chỗ tìm đầu tiên, không phải điều kiện.
  - Toạ độ trong bản đọc luôn tính từ góc của frame màn (`figma-source.mjs` đã trừ `root.x`, `root.y`), nên nằm trong section hay đứng thẳng trên trang đều cho cùng một kết quả.

**Kiểm chứng:**
- Fake Figma, cùng một project. Dựng ở bố cục "trang riêng", chuyển sang "section", rồi:
  - plan ra 0 lô màn;
  - check đạt;
  - job đọc cho từng `read-<k>.json` **trùng từng byte** với trước khi chuyển;
  - không có bản trùng khoá.
- Làm như trên theo chiều ngược lại.
- Hai bản cùng khoá ở hai trang: plan và job đọc đều dừng và nêu cả hai vị trí.
- Một lần chạy thật trên Figma cho việc chuyển bố cục, ghi số đo vào README.

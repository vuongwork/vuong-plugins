# vuong-design: hệ ID, sổ ID và `design-data.json`

Ngày: 2026-11-30. Trạng thái: chờ duyệt. Thuộc bản 1 của `docs/superpowers/specs/2026-11-21-vuong-design-plugin-design.md` (§11, §12, §17): phần còn thiếu duy nhất của bản 1.

## 1. Mục đích và lý do

Một ID dùng chung cho ba nơi: **UI trên Figma, tài liệu detail design, code logic**. Nhìn một phần tử ở bất kỳ nơi nào cũng tìm được nó ở hai nơi kia.

- Hiện tại mỗi node Figma có plugin data `id` là đường dẫn trong cây (`n.1.2`), dùng cho kiểm tra. Nó đổi khi thêm hoặc bớt một node: trên bộ màn mẫu, thêm một dòng vào đầu một danh sách lặp làm đổi trung bình 14,6 ID, nhiều nhất 50 (78 nhóm lặp). Không dùng được làm ID chung.
- Plugin áp Figma vào code sẽ là một plugin khác, làm sau. `design-data.json` là đầu vào của nó, nên phải đủ thông tin cho việc đó ngay từ bây giờ.
- Tài liệu detail design hiện tại (đã xem một module thật) chưa được chuẩn hoá cho việc đồng bộ ID. Người dùng sẽ thiết kế lại mẫu tài liệu theo hệ ID này. Vì vậy bản này **đọc design, có phần nào thì cấp mã cho phần đó**; ý nghĩa tên mã xem sau.

## 2. Mục tiêu, không phải mục tiêu, phản mục tiêu

**Mục tiêu**
- Mọi node của mọi màn có ID, cấp một lần, không đổi về sau.
- ID theo màn: instance của cùng một component ở hai màn có hai ID khác nhau; các node con trong instance cũng theo màn.
- Danh sách lặp (kể cả lồng nhiều tầng) không làm tăng số ID: ID theo mẫu, các bản phân biệt bằng chỉ số.
- Node người dùng tự thêm, copy, xoá, di chuyển trong Figma được phát hiện, đề xuất ID và (sau khi duyệt) ghi lại lên Figma.
- Xuất `design-data.json` và hình màn đánh số; định nghĩa schema có số phiên bản cho `design-data.json` và `spec-data.json`.

**Không phải mục tiêu (bản này)**
- Đọc `spec-data.json` (ID từ tài liệu đi vào). Chỉ định nghĩa schema; đọc là việc của bản 2.
- Ghi vào Excel/Word/Markdown, chèn hình vào tài liệu (việc của plugin tài liệu).
- Sinh code hay áp Figma vào code (plugin khác).
- Tên mã có ý nghĩa nghiệp vụ. Mã phần được đề xuất tự động, người dùng đổi được; xem lại sau.

**Phản mục tiêu (chạy được vẫn là thất bại)**
- Một ID đã cấp bị đổi vì một thay đổi không liên quan (thêm dòng, thêm node bên cạnh, đổi chữ, đổi class, kéo node sang chỗ khác).
- Một ID đã xoá được cấp lại cho node khác.
- Plugin tự ghi ID lên node thêm tay khi người dùng chưa duyệt.
- Hai node cùng một ID trên cùng màn mà không bị báo (bẫy copy trong Figma).
- Số lượt gọi Figma tăng theo tổng số màn ở mỗi lần chạy. Chỉ được tăng theo số màn bị sửa tay hoặc có ID mới.
- Plugin sửa file HTML nguồn.
- Tên khách, tên dự án thật trong repo plugin (ví dụ, test, commit). Dùng mã giả như `ABC1002`.

## 3. Ràng buộc

- Không có phụ thuộc npm; Node ≥ 18, ESM `.mjs`, `node:test`, như phần còn lại của plugin.
- Một lần gọi `use_figma` ≤ 50 KB. Lô màn hiện tại khoảng 8 KB/màn, khoảng 5 màn mỗi lô. Runtime khi cài ≤ 16 384 B mỗi file (test hiện có kiểm). Thiết kế này không thêm gì vào runtime dựng màn (§9).
- Sau lần dựng đầu, **Figma là chuẩn** (§20 spec gốc). HTML chỉ dùng thêm màn mới hoặc dựng lại màn bị `--force`.
- Trang quyết định chỉ mở qua server cục bộ (127.0.0.1), như `answer.mjs` và `approve.mjs`; mở dạng file thì khoá nút (R109).
- Số đo trên bộ màn mẫu (20 màn, cây đã chuẩn hoá): 2420 node, 121 node/màn, sâu nhất 11 tầng; mọi container có class. 78 nhóm anh em giống hệt cấu trúc, bản sao chiếm 485 node; 57 nhóm cùng class khác cấu trúc. Lặp lồng: 266 node ở tầng 1, 85 ở tầng 2, 13 ở tầng 3.

## 4. Các hướng đã xét

| Hướng | Nội dung | Được | Mất |
|---|---|---|---|
| **A (chọn)** | Sổ ID trong repo dự án là chuẩn. Bước `ids` riêng giữa `cmp` và `figma plan`. ID ghi lên Figma trong cùng lô dựng màn. Node thêm tay phát hiện ở bước chụp màn đã có. | Không thêm lượt gọi cho màn không đổi; review được trong git; chạy được trước khi có Figma | Node thêm tay chỉ có ID sau một vòng duyệt |
| B | Runtime Figma cấp ID khi dựng, đọc ngược ra sổ | Hợp với "Figma là chuẩn"; node thêm tay có ID ở lần đọc sau | Thêm lượt gọi và token mỗi lần đọc; runtime gần giới hạn 16 KB; duyệt mã phần phải làm sau khi đã gửi, sửa thì gửi lại |
| C | Chèn `data-vd-id` vào HTML nguồn | Khớp lại khi chạy lại dễ nhất | Plugin không được sửa file nguồn; HTML hay được sinh lại nên mất thuộc tính; sau lần dựng đầu HTML không còn là chuẩn |

Người dùng chọn **A, làm luôn phần node thêm tay**.

## 5. Định dạng ID

`<mã màn>-<mã phần>-<số>`, ví dụ `ABC1002-IN-01`.

- **Mã màn**: lấy từ `data-vd-screen` (đã có). Mã bắt đầu bằng số thì thêm `S` phía trước (`01` → `S01`).
- **Mã phần**: 2 chữ in hoa, duy nhất trong màn. Plugin đề xuất, người dùng đổi trên trang duyệt (§8). Đổi mã phần trước khi duyệt lần đầu thì đổi mọi ID của phần đó; sau khi đã chính thức thì không đổi được (ID đã chính thức là cố định).
- **Số**: 2 chữ số, lên 3 khi phần có hơn 99 node. Mỗi phần một dãy số chung cho mọi loại node có nội dung (ô nhập, nút, chữ, icon, hình). Loại ghi ở trường `kind` riêng, nên tài liệu muốn tách hay gộp bảng item/control đều được.
- **Node bố cục** (khung chỉ để xếp, không có nội dung riêng): `<mã màn>-<mã phần>-L<số>` (`ABC1002-IN-L03`), dãy số riêng. Có trong sổ và `design-data.json`, không có trong hình đánh số.
- **Gốc màn**: chính là mã màn (`ABC1002`). **Gốc phần**: `<mã màn>-<mã phần>` (`ABC1002-IN`).
- **Ký tự**: chỉ chữ, số, `-`; bắt đầu bằng chữ. Dùng được làm `id`, `class`, `key`, testid trong mọi framework mà không phải escape. Plugin chỉ cấp chuỗi; đặt vào đâu trong code là việc của dev.
- **Message** có sẵn ID toàn hệ thống trong tài liệu (`MSG-0001`, `ERR-0001`) thì dùng lại khi có `spec-data.json` (bản 2). Bản này cấp ID theo màn như node thường.
- **Component**: định nghĩa component có ID riêng không theo màn: `C-<tên>`, node con `C-<tên>-<số>`. `<tên>` lấy từ tên gốc trong `components.json` (bỏ phần biến thể sau `/`), thay ký tự không hợp lệ bằng `-`, và chỉ tính **một lần** lúc cấp. Sổ `_components.json` giữ khoá hiện tại của component bên cạnh ID. Component đổi tên được khớp lại theo cấu trúc như node (§7): ID giữ nguyên, chỉ cập nhật khoá. Không chắc thì hỏi. Instance trên màn mang ID của màn; `design-data.json` ghi instance thuộc component nào và mỗi node con của instance ứng với node nào của component.
- **Trạng thái, biến thể** (hover, done, size…) giữ ID của node gốc, không sinh ID mới.
- Độ dài: 13–15 ký tự với mã màn 7 ký tự.

### 5.1 Phần (section)

Một node thuộc phần của tổ tiên gần nhất là gốc phần. Gốc phần được đề xuất như sau, người dùng sửa trên trang duyệt:
1. Con trực tiếp của gốc màn là gốc phần.
2. Riêng con trực tiếp chỉ là khung bọc một con duy nhất thì xuống một tầng. (Quyết định lúc làm, sau review cuối:) chỉ coi là khung bọc khi khung trơn (không phải instance, không có nền, viền hay bóng riêng) và con duy nhất của nó cũng là khung. Instance hay khung có nền bọc một node chữ vẫn là gốc phần; nếu không, cây bị đảo (chữ thành gốc phần, instance thành con của nó). Đo lại trên bộ mẫu: 44 phần, 5 khung bọc, 1781 ID, giống trước khi sửa.
3. Mã đề xuất lấy từ class hoặc chữ tiêu đề đầu tiên của phần (2 chữ cái đầu, tránh trùng trong màn), không được thì `P1`, `P2`…

### 5.2 Danh sách lặp, kể cả lồng nhiều tầng

- **Nhận ra nhóm lặp**: anh em cùng cha, cùng tag và class, từ 2 bản trở lên. Cùng class khác cấu trúc (dòng có badge, dòng không) vẫn là một nhóm; phần chỉ một số bản có ghi là tuỳ chọn (`if` trong vòng lặp).
- **Mẫu** = bản đầu tiên (hợp cấu trúc của mọi bản: node có ở bất kỳ bản nào đều có trong mẫu, đánh dấu tuỳ chọn khi không có ở mọi bản). Mỗi node của mẫu một ID như node thường.
- **Bản sao** dùng chung ID của mẫu, thêm **chỉ số**: một số cho mỗi tầng lặp, viết `i=3.2` (bảng thứ 3, dòng thứ 2), lồng 3 tầng `i=3.2.1`. Chỉ số bắt đầu từ 1, theo thứ tự hiển thị. Chỉ số không vào tài liệu hay code, chỉ có trong Figma và `design-data.json`.
- Mỗi tầng lặp nhận ra riêng; số bản khác nhau giữa các bản cha (2, 5, 1 dòng) vẫn là cùng một mẫu.
- `design-data.json` ghi **cây vòng lặp**: vòng nào chứa vòng nào, mẫu của mỗi vòng, số bản trong Figma.
- Người dùng xác nhận từng nhóm trên trang duyệt: bỏ một nhóm (ví dụ 3 tab là 3 item riêng, không phải vòng lặp), hoặc đánh dấu một node duy nhất là mẫu lặp (danh sách mới có 1 dòng trong mockup).
- Số đo: thêm một dòng vào một danh sách thì 0 ID đổi và 0 ID mới; ID cần quản lý trên bộ mẫu giảm từ 2420 xuống khoảng 1935.

## 6. Sổ ID

- Là file JSON trong repo dự án (cùng chỗ với HTML thiết kế và `vd-project.json`), không phải code. Đường dẫn khai báo bằng khoá `ids` trong `vd-project.json`, mặc định `ids/` cạnh file project.
- **Mỗi màn một file** (`ids/ABC1002.json`), cộng một file cho component (`ids/_components.json`), để nhiều người thêm ID không đụng nhau.
- Dễ merge: mỗi node một dòng, sắp theo ID, trường theo thứ tự cố định.
- Mỗi mục: `id`, `kind` (input, button, text, icon, image, layout, list, instance…), `status` (`proposed` | `official` | `deleted`), `parent` (ID cha), `loop` (ID mẫu vòng lặp gần nhất, nếu có), `fp` (dấu vân tay, §7), `figma` (mã node Figma của bản mẫu, có sau lần gửi đầu), `cmp` (component và node tương ứng, cho instance và con của nó), `name` (tên hiển thị, đổi được, không ảnh hưởng ID).
- Mỗi phần: mã, tên, số tiếp theo của dãy thường và dãy `L`. Số tiếp theo chỉ tăng, kể cả khi ID bị xoá, nên **ID đã xoá không bao giờ được cấp lại**.
- `proposed` → `official` khi người dùng Submit trên trang duyệt. Plugin tài liệu chỉ dùng ID `official`.

## 7. Khớp lại khi chạy lại

Khi cây của một màn đổi (màn mới, HTML sửa rồi `--force`), bước `ids` khớp node mới với ID cũ:
1. Dấu vân tay: tag, class, chữ (hoặc icon ref), ID cha đã khớp, số con, vị trí trong anh em cùng class. Dùng lại cách làm của dấu vân tay allowlist (R51).
2. Khớp từ trên xuống: cha khớp trước, con khớp trong cha.
3. Khớp chắc chắn (một ứng viên, dấu vân tay trùng đủ) thì giữ ID cũ. Không chắc (nhiều ứng viên hoặc chỉ trùng một phần) thì **hỏi người dùng** trên trang duyệt, không tự cấp ID mới.
4. ID cũ không còn node nào khớp → `deleted` sau khi người dùng xác nhận.
5. Node mới → ID `proposed` với số tiếp theo của phần.

Chạy lại trên cây không đổi phải ra sổ giống từng byte.

## 8. Trang duyệt ID

Giao diện trang này được thiết kế lại ở `2026-11-30-vuong-design-ids-review-page-design.md` (hộp cần quyết định, ảnh màn, công tắc danh sách đổi lại được, xem trước); phần dưới đây là các loại câu hỏi.

`answer.mjs --ids` mở trang qua server cục bộ (giống `--components`). Theo từng màn:
- Danh sách phần: mã, tên, số node; đổi mã hoặc gộp, tách phần (chỉ khi phần chưa có ID `official`).
- Nhóm lặp đề xuất: xác nhận hoặc bỏ; đánh dấu thêm mẫu lặp.
- Khớp không chắc (§7) và node thêm tay (§10): chọn ID cũ, cấp ID mới, hoặc bỏ qua.
- Hình màn có khung các phần và nhóm lặp tô màu, để nhìn là biết.
- Submit: ghi sổ (bản cũ giữ `.bak`), mọi ID của màn đó thành `official`.

## 9. Ghi ID lên Figma

(Quyết định của người viết sau vòng đọc kiểm tra, người dùng xem lại.) ID **không** đi trong lô dựng màn. Nó được ghi bằng một **lô `ids`** riêng, dùng chung cho mọi trường hợp: màn mới dựng, màn dựng lại, node thêm tay đã duyệt, file Figma đã dựng trước khi có tính năng này (§9.1).
- Lô dựng màn và mã băm (hash) của nó giữ nguyên, nên thêm tính năng không làm gửi lại mọi màn, và duyệt hay đổi ID không làm dựng lại màn.
- Lô `ids` chỉ ghi ID `official`. ID `proposed` không bao giờ lên Figma. Vì vậy `figma plan` không cần chờ duyệt ID: màn vẫn dựng được, ID lên sau khi duyệt.
- Lô `ids` tìm node theo plugin data `id` (đường dẫn, mọi node do plugin dựng đều có) hoặc theo mã node Figma (node thêm tay). Nó ghi plugin data `vid` (ID) và `vi` (chỉ số lặp), và thêm ID vào đầu tên layer (`ABC1002-IN-01 field`, bản lặp `ABC1002-LS-02 [3.2]`) để dev thấy ID trong Dev Mode mà không cần plugin.
- Chỉ màn có ID thay đổi so với lần ghi trước mới vào lô. Dữ liệu khoảng 20 B/node, tức khoảng 2,4 KB/màn, nên một lần gọi chở được khoảng 20 màn. Bộ mẫu 20 màn: 1 lượt gọi thêm cho lần đầu, 0 cho lần sau nếu không đổi.
- **Chữ ký chống đè (sig) không được mất tác dụng.** (Quyết định lúc làm, thay cho cách "ký lại" của bản trước.) Chữ ký `sig` của runtime chỉ đọc plugin data `id` của các layer (`figma-runtime.js` dòng 129-140), không đọc tên layer, `vid` hay `vi`. Lô `ids` không ghi `id`, nên nó không đổi `sig` của màn nào và **không bao giờ ký lại**: màn chưa sửa tay vẫn khớp chữ ký, màn đã sửa tay vẫn giữ chữ ký cũ và vẫn được bảo vệ khỏi việc dựng lại. Test khẳng định `sig` không đổi sau lô `ids`. Trạng thái "đã quét" lưu riêng ở plugin data `vscan` (§10), không dùng chung với `sig`.
- Mã node Figma của từng node (cả bản lặp) do lô `ids` trả về, `ingest` ghi vào trường `figma` của sổ.
- Code của lô `ids` và của lượt quét là payload riêng (như `shots.js`), không nằm trong runtime dựng màn.

### 9.1 File Figma đã dựng trước khi có hệ ID

Mọi node do plugin dựng đã có plugin data `id` (đường dẫn). Bước `ids` cấp ID theo cây hiện tại, sau đó lô `ids` ghi `vid` theo `id` đường dẫn. Không dựng lại màn nào, nên màn sửa tay vẫn giữ nguyên. Node thêm tay trước đó (không có `id` đường dẫn) đi theo luồng §10.

## 10. Node thêm tay, copy, xoá, di chuyển trong Figma

Bước chụp màn (`figma.mjs shots`) đã đi qua gốc của mọi màn trước `check`. Lượt quét **đi cùng lượt gọi chụp màn** (`shots.js`; qua bridge thì `serve --shots` / `--scan` gửi thành job `scan-NN`). (Quyết định lúc làm, đã đo:) lượt gọi không được lập trước theo số node. Lượt chụp mang phần quét của **mọi** màn cần kiểm; trong Figma, màn không đổi trả `same`, màn khác trả đủ kết quả khi còn trong ngân sách byte của lượt, phần còn lại trả `later` (không ghi `vscan`). Chỉ khi `ingest` thấy màn `later` mới lập `scan-02`… cho đúng các màn đó (lặp lại cùng luật). Vì vậy số lượt gọi chỉ tăng theo màn đổi, không theo số màn. Đo trên bộ 20 màn mẫu với Figma giả: lần quét đầu cần 1 lượt thêm (`shots.js` mang 10 màn, kết quả 44 KB; `scan-02` 10 màn, 45 KB); quét lại khi không đổi: 0 lượt thêm, kết quả 1,7 KB; một màn sửa tay: 0 lượt thêm, 6,1 KB. Một màn mà riêng nó đã quá một lượt thì báo `tooBig`, không quét.
- Chỉ quét màn có cấu trúc khác lần quét trước. Plugin data `vscan` của gốc màn giữ mã băm cấu trúc lúc quét gần nhất, tách khỏi `sig` chống đè. Màn không đổi thì không quét. (Quyết định lúc làm, sau review cuối:) mã băm gồm cả hộp của từng node (vị trí, kích thước, làm tròn 1 px, tính từ gốc màn), để kéo hay đổi kích thước node mà không đổi cấu trúc vẫn được quét lại và `design-data.json` không giữ hộp cũ. Đo: mã gửi tăng 6 B; quét lại khi không đổi vẫn ra 20/20 màn `same`.
- Kết quả quét mỗi màn: danh sách `[vid, vi, mã node Figma, vid của cha, hộp]` của mọi node có `vid`, và các node **không có `vid`** (loại, tên layer, hộp, vid của cha). Builder đo kích thước; quá 50 KB thì chia màn ra nhiều lượt. Kết quả quét là nguồn dữ liệu cho `export` của màn sửa tay (§11).
- `ingest` so với sổ và ghi `hand-<screen>.json`:
  - **Thêm tay** (không có `vid`): đề xuất ID theo luật thường: phần theo cha gần nhất có ID, số tiếp theo. Node nằm trong nhóm lặp và giống mẫu thì lấy ID mẫu và chỉ số mới, không cấp ID mới.
  - **Copy** (Ctrl+D, copy-paste chép cả plugin data): hai node cùng `vid` và `vi`; node có mã Figma không khớp sổ là bản copy, xử lý như node thêm tay.
  - **Xoá**: ID có trong sổ nhưng không còn trên màn → đề xuất `deleted`.
  - **Di chuyển**: `vid` cha khác sổ → cập nhật `parent`, ID giữ nguyên.
- Người dùng duyệt trên trang `--ids` (§8). Sau Submit, `figma.mjs plan` đưa các node đó vào **lô `ids`** (§9), ghi theo mã node Figma. Không dựng lại màn, và chữ ký chống đè của màn đã sửa tay giữ nguyên.
- Dấu vân tay của node thêm tay lấy từ phía Figma: loại, tên layer, vid của cha, vị trí trong anh em. Sổ ghi `origin: figma` để phân biệt với node đến từ HTML (`origin: html`).
- **`--force` trên màn đã sửa tay** dựng lại từ HTML, nên node thêm tay sẽ mất (đúng như `--force` hiện nay). Trước khi gửi, `plan` in danh sách ID `official` có `origin: figma` sẽ mất. Sau khi dựng lại, bước `ids` khớp như §7 nhưng bỏ qua các mục `origin: figma`, và đưa chúng ra trang duyệt để xác nhận `deleted`.
- Node trong instance không thêm tay được trong Figma (phải sửa component). Sửa tay ở component trên trang Components được quét giống màn, theo chữ ký của component.

## 11. Xuất: `design-data.json` và hình màn đánh số

Bước `figma.mjs export` (sau `check`):
- `design-data.json`: `schemaVersion`, dự án, thời điểm, và theo từng màn: các phần; các node (ID, loại, trạng thái, cha, tên, mã node Figma, hộp, component và node tương ứng, token dùng: màu, chữ, khoảng cách); cây vòng lặp (mẫu, tầng, số bản, các bản với chỉ số và mã node Figma); đường dẫn hình. Thêm danh sách component với ID node con. Đủ để plugin áp vào code đọc mà không cần đọc Figma.
- Nguồn dữ liệu: màn dựng bình thường lấy từ cây đã mã hoá và readback. Màn đã sửa tay lấy từ kết quả quét (§10): hộp, cha, mã Figma. Với node thêm tay, token và component để trống. Mỗi màn ghi `source: build | scan`; schema cho phép thiếu token và component khi `source: scan`.
- **Hình màn đánh số**: lấy ảnh mà bước `shots` đã chụp (2x), vẽ nhãn bằng Chromium trên máy, không gọi thêm Figma.
  - Chỉ đánh số node có nội dung (không đánh số node `L`), và chỉ ở **bản mẫu** của mỗi nhóm lặp.
  - Nhãn ghi `<mã phần>-<số>` (mã màn đã có ở tên file), đặt ở góc trên trái của node, có đường dẫn khi phải dời để tránh chồng.
  - Tiêu chí: ở độ rộng 900 px (cỡ hình trong tài liệu) nhãn cao ≥ 12 px và không nhãn nào chồng nhau. Màn không đạt thì xuất thêm một hình cho mỗi phần.
- Không chèn hình vào tài liệu.

## 12. Schema

- Thư mục `schemas/` ở gốc marketplace: `design-data.v1.schema.json`, `spec-data.v1.schema.json` (JSON Schema 2020-12).
- `spec-data.v1`: màn, phần, item (số, tên, loại, ID đã có, message ID). Bản này chỉ định nghĩa, chưa đọc.
- `export` kiểm `design-data.json` theo schema trước khi ghi, bằng một bộ kiểm nhỏ viết trong plugin (chỉ phần JSON Schema mà hai schema dùng), không thêm thư viện.
- Đổi nghĩa một trường = tăng phiên bản schema.
- (Quyết định lúc làm) Chính sách tương thích: schema **đóng** với bên ghi (`export` tự kiểm đầu ra của mình, trường lạ là lỗi). Trong v1 được thêm trường tuỳ chọn, nhưng phải sửa schema và bộ xuất cùng lúc. Bên đọc bỏ qua trường không biết và không dùng schema đóng này để kiểm dữ liệu vào. Đổi nghĩa một trường thì tăng `schemaVersion`.

## 13. Vị trí trong quy trình

```
layout → ds → cmp → ids (mới) → figma plan → send → shots (+ quét) → check → export (mới)
                     ▲                                  │
                     └──── node thêm tay, copy, xoá ◄───┘
```

- `next.mjs` thêm các bước `ids` (chờ duyệt khi còn ID `proposed` hoặc khớp không chắc), `figma-ids` (còn lô `ids` chưa gửi), `export`.
- `figma plan` không chờ duyệt ID: màn dựng được trước, lô `ids` chỉ tạo cho màn có ID `official` mới hoặc thay đổi. Đổi mã phần trước khi `official` không đụng tới Figma vì ID `proposed` chưa bao giờ lên Figma.
- `export` từ chối chạy khi còn màn có ID `proposed` hoặc lô `ids` chưa gửi, và chỉ ra bước cần làm.
- Mỗi bước ghi thời gian vào `runs.jsonl` như các bước khác.

## 14. Kiểm chứng

- Test đơn vị trên cây dựng tay cho: định dạng, phần, nhóm lặp 1–3 tầng, cùng class khác cấu trúc, khớp lại (thêm, xoá, đổi chữ, đổi class, chuyển cha), ID đã xoá không cấp lại, chạy lại giống từng byte.
- Fake Figma (`test/fake-figma.mjs`) cho: ghi `vid`, quét, thêm tay, copy, xoá, di chuyển, lô `ids`, chữ ký sau lô `ids`.
- Đo trên bộ màn mẫu: số ID, số node lặp, kích thước lô trước/sau, thời gian bước `ids` và `export`. Ghi vào README.
- Chạy thật trên Figma một lần qua bridge: dựng, sửa tay (thêm, copy, xoá, kéo), quét, duyệt, lô `ids`, export.

## 15. Để lại cho người làm

- Tên file, tên hàm, cấu trúc chi tiết của sổ và của `design-data.json` (theo các trường đã nêu).
- Cách tìm chữ tiêu đề cho mã phần đề xuất; cách đặt nhãn tránh chồng.
- Cách nén dữ liệu `vid` trong lô.
- Ngưỡng "khớp chắc chắn" của dấu vân tay.

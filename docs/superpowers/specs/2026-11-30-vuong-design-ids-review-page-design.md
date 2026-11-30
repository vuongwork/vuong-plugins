# vuong-design: làm lại trang duyệt ID

Ngày: 2026-11-30. Trạng thái: chờ duyệt. Thay §8 của `docs/superpowers/specs/2026-11-30-vuong-design-ids-design.md` (trang duyệt ID); các phần khác của spec đó giữ nguyên.

## 1. Mục đích và lý do

Lượt chạy thật trên Figma (2026-11-30, file thử, 5 màn của `templates/starter.html`) cho thấy trang duyệt ID (`answer.mjs --ids`, `core/ids-page.mjs`) quá khó đọc và khó duyệt. Người dùng không hiểu "not a list" và "Mark as list template" làm gì, và không biết chọn sai thì sao.

Đọc lại code xác nhận hai lỗi thật đằng sau:
- **Không thấy hậu quả trước khi bấm.** Trang hiện ID thô, đường dẫn node (`n.9`), mã Figma (`1:432`) và các bảng xếp dọc. Không có chỗ nào nói "sau khi bấm, ID sẽ thành gì".
- **Không quay lại được.** Câu trả lời về danh sách chỉ được cộng thêm vào sổ (`ids-ledger.mjs` `approve`, `L.loops[k] = [...new Set([...old, ...list])]`). Trang không có cách gỡ; chỉ còn sửa tay file sổ, mà quy trình cấm.
- Ô "Mark as list template" cho chọn cả những node không thể là danh sách (khung phần, cả vùng content), không cảnh báo. Chọn nhầm thì không ID nào đổi, nhưng `design-data.json` ghi sai node đó là phần lặp theo dữ liệu, và bản Ctrl+D sau này của node đó thành `[2]` thay vì ID mới.
- Bản phác màn thừa khung trắng lớn: `irScreen.W` là cặp `[A, B]` (vd `[360, 480]`), `Number([360, 480])` ra `NaN`, trang dùng mặc định 1280.

Qua mockup, người dùng nhận ra trang làm **hai việc**: kiểm tra ID và **xác nhận đâu là danh sách lặp**. Trang mới phải cho thấy rõ cả hai.

## 2. Người dùng

Ai cũng có thể duyệt (dev, designer, BA). Không giả định người duyệt hiểu "ID kèm chỉ số" hay cấu trúc sổ ID. Câu hỏi trên trang phải trả lời được bằng cách nhìn màn.

## 3. Mục tiêu, không phải mục tiêu, phản mục tiêu

**Mục tiêu**
- Mở trang là biết ngay còn việc gì phải quyết, trên mọi màn.
- Mỗi danh sách lặp thấy được trên ảnh màn thật, với một câu hỏi thường ("Is this a list generated from data?") và công tắc đổi được bất cứ lúc nào, kể cả sau Submit.
- Mọi thay đổi trên trang cho xem trước kết quả (ID nào giữ, ID nào mới, ID nào bị bỏ) trước khi lưu.
- Kiểm tra ID bằng mắt: rê chuột lên ảnh thấy ID của node; bật nhãn ID trên ảnh.
- Chỉ cho đánh dấu danh sách ở node hợp lý.

**Không phải mục tiêu**
- Đổi luật suy danh sách (`ids-infer.mjs`) hay định dạng ID.
- Bộ chuyển ngôn ngữ. Trang bằng tiếng Anh như mọi trang khác của plugin.
- Sửa ID tự do (gõ ID tay).

**Phản mục tiêu**
- Một thao tác trên trang làm đổi hay bỏ ID `official` mà người dùng không được báo trước bằng con số cụ thể.
- Trang mới ẩn mất một câu hỏi mà trang cũ có (mọi loại câu trả lời ở §6 vẫn trả lời được).
- Trang mở dưới dạng file (`file://`) mà lưu được (khoá như các trang khác, `page-lock.mjs`).

## 4. Ràng buộc

- Không thêm thư viện npm (README "Setup"). HTML do server dựng + JavaScript thuần, như các trang khác.
- Chỉ phục vụ trên 127.0.0.1, qua `answer.mjs --ids`; chạy cả với `--project` và không project (`--out`, `--ids-dir`, `--figma`).
- Ngôn ngữ: tiếng Anh. Màu theo token, có dark mode như trang hiện tại.
- Không lộ tên khách: mọi ví dụ, fixture dùng dữ liệu `starter.html`.
- Không tải gì khi chạy.

## 5. Các hướng đã xét

| Hướng | Được | Mất | Chọn |
|---|---|---|---|
| 1. Viết lại `ids-page.mjs`, giữ server (`/ids`, `/ids/check`, `/ids/save`), thêm địa chỉ ảnh và bản xem trước, sửa cách sổ lưu câu trả lời danh sách | Giải đúng hai chỗ khó; cùng kiểu các trang khác; dùng lại server và phần kiểm tra câu trả lời | Viết lại test trình duyệt của trang | **Người dùng chọn** |
| 2. Giữ trang cũ, chèn ảnh và công tắc lên trên | Ít việc nhất | Bảng kỹ thuật cũ vẫn còn: chỗ khó đọc vẫn nguyên | Bỏ |
| 3. Trang dựng toàn bộ bằng JS, đọc dữ liệu JSON | Linh hoạt nhất cho xem trước | Viết lại nhiều hơn, khác các trang khác, khó test phía server | Bỏ |

Bố cục: người dùng chọn A trong ba mockup (A: ảnh màn + thẻ từng danh sách; B: hỏi từng câu; C: danh sách việc gom mọi màn), kèm hộp việc cần làm của C ở đầu trang.

## 6. Thiết kế

### 6.1 Bố cục

```
┌ Review the IDs ─────────────────────────── [Preview all] [Submit all] ┐
│ Needs your decision (2)                                                │
│  ┌ S5 · copied by hand in Figma ─────────────────────────────────┐    │
│  │ "The task has not been saved yet." appears twice.              │    │
│  │ [Keep, give it a new ID] [Keep, no ID] [It is a row of a list] │    │
│  └────────────────────────────────────────────────────────────────┘    │
├ S1 · 27 IDs · nothing to decide ───────────── [Preview] [Submit S1] ┤
│ ┌ screen image ┐  ●1 3 chips              [Yes, a list ▣│ No]        │
│ │ lists tinted │     → share S1-CO-01, numbered [1] [2] [3]          │
│ │ hover: ID    │  ●2 3 rows               [Yes, a list ▣│ No]        │
│ └──────────────┘  + Another repeated part? Click it on the image.    │
│                   [Show ID labels]   ▸ Details (sections, node ids)  │
└────────────────────────────────────────────────────────────────────────┘
```

- Đầu trang: hộp **Needs your decision** gom mọi câu hỏi phải trả lời của mọi màn và các component (§6.2). Không còn câu nào: một dòng "Nothing to decide".
- Mỗi màn một khối: tiêu đề (mã màn, số ID, số việc cần quyết), ảnh màn (§6.4) bên trái, thẻ danh sách (§6.3) bên phải, nút **Preview** và **Submit <màn>**.
- **Details** (mặc định đóng): bảng phần (đổi mã phần chỉ khi mọi ID của phần còn `proposed`, như cũ), đường dẫn node, mã Figma, "Not in Figma yet" (chỉ thông tin, như cũ).
- Trên màn hẹp (< 720 px) ảnh nằm trên, thẻ nằm dưới; không cuộn ngang.

### 6.2 Câu hỏi cần quyết (thay các bảng cũ)

Mọi loại câu trả lời trang cũ nhận (`ids-page.mjs`, phần "Answers body") vẫn có, dưới dạng thẻ hỏi bằng lời thường. Thân câu trả lời gửi server giữ nguyên dạng, trừ `loops` (§6.3).

| Câu trả lời hiện có | Thẻ mới |
|---|---|
| `matches` (khớp chưa rõ) | "This node changed in the HTML. Is it still the same as …?" Chọn một ID cũ (kèm tên và vị trí trên ảnh) hoặc "No, it is new" |
| `deleted` (ID không còn trong HTML) | "… is gone from the HTML." [Retire its ID] (mặc định chưa chọn: chưa trả lời thì ID chờ) |
| `figmaDeleted` | "… was deleted in Figma but is still in the HTML." [Retire its ID] |
| node thêm tay, bỏ qua (`deleted` với ID origin figma) | "Added by hand in Figma." [Keep, give it an ID] [Keep, no ID] |
| bản sao thêm tay không thuộc danh sách | "… appears twice (copied by hand)." [Keep, new ID] [Keep, no ID] [It is a row of a list] (nút thứ ba: đánh dấu node gốc là mẫu danh sách, §6.3, bản sao thành hàng của nó) |
| `copiesSkipped` (hàng danh sách thêm tay) | "A row was added to list …" [Keep as row [i]] [Keep, no ID] |
| `figmaPick` | "Two copies carry …; which one keeps it?" chọn bằng bấm lên ảnh hoặc danh sách |
| `components.matches`, `components.deleted` | như `matches` / `deleted`, cho component |

Mỗi thẻ có nút "Show on image": cuộn tới màn, tô node đó. Thẻ đã trả lời (chưa lưu) đổi màu và vẫn sửa được.

### 6.3 Danh sách lặp: công tắc đổi được

- Mỗi danh sách (mẫu + các bản) là một thẻ: số hàng, tên, màu trùng màu tô trên ảnh, công tắc **Yes, a list / No, separate items**, và một dòng nói ID sẽ thành gì ("share S1-CO-01, numbered [1] [2] [3]" / "S1-CO-01 stays on the first; the others get 2 new IDs").
- Danh sách đã bị bỏ trước đó vẫn hiện thẻ (công tắc ở No), bật lại được. Danh sách đã đánh dấu tay hiện thẻ có nút **Unmark**.
- **Sổ lưu trạng thái, không cộng dồn.** `ledger.loops = { dropped, added }` là trạng thái hiện tại do trang gửi lên: thân câu trả lời của màn mang `loops: { dropped: [template ID], added: [node ID] }` đầy đủ; `approve` thay `L.loops` bằng nó. Hai khoá cũ `loopsDropped` / `loopsAdded` vẫn nhận (cộng thêm như cũ) để không vỡ máy khác đang chạy trang cũ.
- **Đổi sau khi ID đã official.** Bật lại một danh sách đã tách: các hàng trở về `[i]` của mẫu, ID riêng của chúng bị bỏ (`deleted`, không cấp lại). Tách một danh sách: các hàng nhận ID mới. Thẻ và bản xem trước nói rõ số ID sẽ bị bỏ, số ID mới, và ID nào đã có trên Figma ("3 IDs already in Figma will be retired; the next ids batch renames those layers").
- **Đánh dấu danh sách bằng cách bấm lên ảnh** ("+ Another repeated part? Click it on the image"): ở chế độ chọn, chỉ những node hợp lệ sáng lên khi rê chuột. Hợp lệ: node `html`, không phải gốc màn, không phải gốc phần, không phải chữ hay icon, không nằm trong một danh sách đã có, không phải mẫu đã đánh dấu. Ngoài ảnh, vẫn có ô chọn (cho bàn phím) chỉ liệt kê node hợp lệ.

### 6.4 Ảnh màn

- Nguồn, theo thứ tự: (1) ảnh Figma `shot-<screen>.png` trong thư mục Figma khi màn đã dựng và có ảnh; hộp tô lấy từ lần quét cuối nếu màn sửa tay (`hand-<screen>.json`), không thì từ IR; (2) ảnh HTML do `ds.mjs` chụp ở bề rộng A; hộp tô từ IR (`rA`); (3) không có ảnh nào: bản phác như cũ, sửa lỗi bề rộng (`W[0]`, `H[0]` khi là mảng).
- Ảnh và hộp tô luôn cùng một nguồn (không đặt hộp của HTML lên ảnh Figma đã sửa tay).
- (Quyết định của người viết.) Chọn nguồn theo màn: màn không bị sửa tay (state.json không ghi là edited) và có `shot-<screen>.png` → ảnh Figma + hộp IR; màn sửa tay có `hand-<screen>.json` quét sau ảnh (mtime hand ≥ mtime shot) → ảnh Figma + hộp của lần quét; còn lại → ảnh HTML của ds. Ảnh Figma chụp scale 2 (vd 720 × 1600 cho màn 360 × 800); hộp IR và hộp quét đều ở toạ độ 1x tính từ góc trái trên của màn (hộp quét làm tròn 1 px), nên trang vẽ ảnh ở 1x và đặt hộp thẳng, không đổi hệ toạ độ. Hộp quét nối với ID qua `vid` của node quét.
- (Quyết định của người viết.) Ảnh ds: `screen.png[0]` (bề rộng A) đã có cho mọi màn ở mỗi lần chạy ds; ds ghi nó ra file mỗi lần chạy. Thư mục ds cũ chưa có file ảnh → bản phác. Trang không mở được khi chưa có `ir.json` (như hiện nay), nên không có trường hợp "chưa chạy ds".
- Server phục vụ ảnh qua `GET /ids/shot/<screen>.png` (chỉ tên màn có trong sổ; không đọc đường dẫn tuỳ ý).
- Rê chuột lên ảnh: khung node dưới chuột + tooltip "S1-CO-03 · text · Buy groceries". **Show ID labels**: nhãn `<section>-<NN>` như ảnh xuất (`export.mjs`), vẽ bằng HTML/SVG phủ lên ảnh, không gọi Chromium.

### 6.5 Xem trước và lưu

- **Preview** (một màn) / **Preview all**: gửi câu trả lời hiện tại lên `/ids/check`. Server chạy bước ids trong bộ nhớ với câu trả lời đó (không ghi file) và trả về, theo màn: số ID giữ / mới / bị bỏ / còn chờ, danh sách ID bị bỏ đã có trên Figma, và bảng node → ID sau khi lưu. Trang cập nhật dòng "ID sẽ thành gì" của thẻ và nhãn trên ảnh theo bảng đó.
- Công tắc danh sách và thẻ quyết định tự gọi xem trước của màn đó (trễ ~300 ms), để người dùng thấy hậu quả ngay khi bấm.
- (Quyết định của người viết.) `/ids/check` giữ `counts` như cũ và thêm khoá `preview` (theo màn: `kept`, `new`, `retired`, `pending`, `retiredInFigma`, `ids: { [node path]: ID | 'ID [i]' }`); không thêm địa chỉ mới. Server đọc các file `hand-<screen>.json` một lần khi khởi động và đọc lại sau mỗi lần lưu, không đọc lại mỗi lần xem trước. "Đã có trên Figma" = entry `official` có `figma` (đã ghi bằng lô ids).
- (Quyết định của người viết.) Khoá của câu trả lời danh sách giữ như sổ hiện nay: `dropped` là ID mẫu, `added` là ID node; bước ids đổi sang đường dẫn bằng `loopPaths` như cũ, nên câu trả lời theo ID và sống qua lần HTML đổi. ID bị bỏ dùng trạng thái `deleted` sẵn có; bộ đếm `next` chỉ tăng nên ID không bao giờ cấp lại (spec IDs §6).
- (Quyết định của người viết.) Câu hỏi của component nằm trong hộp Needs your decision, lưu bằng nút **Submit components** của chính nhóm đó hoặc **Submit all**. Submit một màn chỉ gửi câu trả lời của màn đó; câu trả lời chưa lưu của màn khác được giữ qua lần tải lại (sessionStorage) và báo "unsaved answers on S2, S3". Bước ids chạy lại toàn bộ như hiện nay khi câu trả lời danh sách đổi; chỉ màn có câu trả lời đổi mới sinh ID mới.
- **Submit <màn>** / **Submit all**: như cũ (`/ids/save`, bản cũ `.bak`, mọi ID `proposed` của màn thành `official`, bước ids chạy lại khi câu trả lời danh sách đổi). Trước khi lưu, nếu có ID official sẽ bị bỏ: hộp xác nhận nêu con số.
- Lỗi server, câu trả lời sai: thông báo trên thanh trạng thái như cũ, không lưu gì.

## 7. Thay đổi ngoài trang

- `ids-ledger.mjs` `approve`: nhận `loops` (trạng thái) bên cạnh `loopsDropped` / `loopsAdded` (cộng thêm).
- `ids.mjs` (hoặc module mới): hàm chạy bước ids trong bộ nhớ với câu trả lời chưa lưu, trả về sổ dự kiến; dùng cho `/ids/check`.
- `ds.mjs`: ghi ảnh màn bề rộng A ra file trong thư mục ds (đã có PNG trong bộ nhớ, đang nhúng vào `report.html`).
- `answer.mjs`: địa chỉ ảnh `/ids/shot/<screen>.png`.
- README (mục IDs, Review page) và `skills/design-pipeline/SKILL.md` (bước ids): mô tả trang mới.
- Spec IDs §8: trỏ sang tài liệu này.

## 8. Kiểm chứng

- Test đơn vị: `approve` với `loops` trạng thái (bật lại danh sách đã tách: ID riêng của các hàng thành `deleted`, không cấp lại; gỡ đánh dấu); khoá cũ vẫn cộng thêm; ứng viên đánh dấu loại đúng các loại node ở §6.3; bề rộng bản phác với `W` là mảng.
- `/ids/check` không ghi file nào (so mtime trước/sau) và trả đúng số giữ / mới / bị bỏ.
- Test trình duyệt (Playwright, như `ids-page.test.mjs`): hộp Needs your decision liệt kê đủ các loại câu hỏi ở §6.2 trên fixture; bật/tắt danh sách cập nhật dòng xem trước; bấm lên ảnh chỉ chọn được node hợp lệ; Submit lưu và tải lại; mở bằng file thì khoá.
- Chạy lại trên bộ thử thật (`starter.html`, file Figma thử): mở trang, thao tác các loại câu hỏi, Submit, gửi lô `ids`, quét lại ra 0 việc, xuất `design-data.json`.
- Đo: thời gian mở trang và thời gian xem trước trên bộ 20 màn.

## 9. Để lại cho người làm

- Cách vẽ thẻ, màu, khoảng cách: theo token sẵn có của trang.
- Tên địa chỉ, tên hàm mới, tên file ảnh ds.
- Cách tính nhãn không chồng nhau (có thể dùng lại thuật toán của `export.mjs` nếu tách được; nếu không, đặt nhãn đơn giản kèm tooltip).

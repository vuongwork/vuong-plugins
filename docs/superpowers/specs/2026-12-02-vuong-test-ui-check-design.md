# vuong-test: kiểm UI so với thiết kế (design-data) + phần vuong-design cần sửa

Ngày: 2026-12-02. Trạng thái: chờ duyệt.

## 1. Mục đích và lý do

vuong-test hiện kiểm **hành vi** của màn (tầng `mount`, `e2e`, `manual`, xem `plugins/vuong-test/references/layers.md`). Chưa có gì kiểm **giao diện có đúng thiết kế không**: lệch khoảng cách, sai màu, sai cỡ chữ, line-height, bo góc, vỡ bố cục. Hiện chỉ dựa vào người nhìn.

vuong-design đã có sẵn thứ cần để so: mỗi node có ID ổn định, cùng ID trong HTML, Figma và `design-data.json` (`plugins/vuong-design/README.md`, mục IDs). ID xuyên suốt là yêu cầu của bộ plugin, nên việc nối UI, tài liệu và code không phải vấn đề của spec này.

## 2. Quyết định đã chốt với người dùng

| # | Quyết định |
|---|---|
| Q1 | Chỉ dùng plugin trong vuong-plugins. Không dựa vào plugin ngoài |
| Q2 | **Một nguồn cố định duy nhất**: `design-data.json` + `tokens.json` mà nó trỏ tới (bằng hash). So từ lần đầu màn được tạo; không có ảnh chuẩn chụp từ app, không có nguồn thứ hai |
| Q3 | So **DOM của app với design-data** (số đo, có PASS/FAIL). Không so pixel cả màn với ảnh Figma |
| Q4 | Ngưỡng hộp: **±3 px, vị trí tính so với khung cha**. Token: **khớp tuyệt đối** |
| Q5 | Xem bằng mắt chỉ cho 4 loại không có nguồn để so (§7.5), không tính PASS/FAIL |
| Q6 | Sửa vuong-design 3 việc: A (tokens đủ biến), B (sai lệch đã duyệt theo node), C (quét kiểu sửa tay trong Figma) |
| Q7 | ID theo quy ước chung (`docs/contracts.md`, spec IDs của vuong-design), §7.0. Thêm việc D cho vuong-design |
| Q8 | ID test case mọi tầng theo quy chuẩn ID của vuong-design: `TC-<neo>-<NN>`, cột `UI` ghi ID thiết kế, report tự tìm `file:dòng` trong code (§7.6) |

## 3. Số đo làm nền (2026-12-02)

Dự án `test-vuong-design` (76 màn = 38 mobile + 38 desktop, 5403 ID), trên bản copy. `export.mjs --no-images` chạy 0,89 s, ra `design-data.json` 1789 KB. Lấy chính `app.html` làm "app làm đúng 100 %", so DOM với `design-data.json`. Mỗi ID được nối với phần tử DOM qua đường dẫn node trong sổ ID. Script: `measure-ui.mjs` (scratchpad của phiên; sẽ chuyển thành test, §10).

**Hộp** (5389 node nối được; 14 ID không tìm thấy trong DOM):

| Cách so | Báo lỗi giả |
|---|---|
| Tuyệt đối trong màn ±2 px | 154 (2,86 %) |
| Tuyệt đối trong màn ±3 px | 24 (0,45 %) |
| So với khung cha ±2 px | 83 (1,54 %) |
| **So với khung cha ±3 px** | **11 (0,20 %)** |
| So với khung cha ±4 px | 5 (0,09 %) |

11 node còn lại lệch bề rộng 2–3 px ở desktop, do Figma làm tròn. Hộp chữ tính theo line-height như `capture.mjs` (`rangeBox`), không theo nét chữ.

**Token:**

| Loại | Khớp | Sai | Không tra được biến |
|---|---|---|---|
| Màu | 4275 | 0 | 60 (`--color-star`) |
| Khoảng cách | 2648 | 0 | 0 |
| Effect | 260 | 0 | 0 |
| Kiểu chữ (cỡ, line-height, độ đậm, font) | 2641 | 0 | 3560 (`--font-sans` và 7 biến `--size-*-lh`) |
| Bo góc | 532 | 717 | 0 |

- 717 "sai" bo góc đều là HTML `999px` so với DS `9999px` (`--radius-full` được chuẩn hoá). Nhìn như nhau, nên cần luật "full" (§7.3).
- Line-height AUTO: 0 trên 2607 node chữ của dự án (mọi node đều có line-height px sau chuẩn hoá).

**Chi phí:** 76 màn: tải trang 0,7 s, đo 2,9 s. Không gọi Figma, không tốn token.

## 4. Mục tiêu, không phải mục tiêu, phản mục tiêu

**Mục tiêu**
- Tầng test mới `ui`: mỗi màn (mỗi cỡ) trong design-data là một case, so DOM với design-data, ra PASS/FAIL theo từng ID với giá trị mong đợi và thực tế.
- Trên app làm đúng thiết kế: 0 lỗi giả (đo lại trên `test-vuong-design` sau khi có A và B).
- Bắt được các lỗi gài sẵn ở §10: không bỏ sót cái nào.
- design-data là nguồn đủ: mọi biến node dùng đều tra được giá trị; kiểu sửa tay trong Figma có trong design-data.

**Không phải mục tiêu**
- Không so pixel cả màn. Không có ảnh chuẩn chụp từ app.
- Không kiểm chuyển động, hover, animation.
- Không kiểm accessibility của code (nhãn, bàn phím, focus, trình đọc màn hình). Phần a11y nằm trong thiết kế thì tầng `ui` kiểm gián tiếp. Lý do và ranh giới ở §13.
- Không kiểm app native (iOS/Android). Chỉ web chạy được trong Playwright.

**Phản mục tiêu**
- Không gọi Figma khi test.
- Không dùng model để chấm PASS/FAIL.
- vuong-test không gọi code của vuong-design. Code dùng chung đi qua `shared/` và `tools/sync-shared.py` như `shared/contracts`.

## 5. Ràng buộc

- vuong-test không có dependency npm; Playwright lấy từ project (`plugins/vuong-test/README.md`).
- `design-data.v1`: chỉ thêm field tuỳ chọn thì vẫn là v1 (`docs/contracts.md` §10). Schema là schema đóng cho bên ghi, nên field mới phải vào `schemas/design-data.v1.schema.json` (nguồn ở `schemas/`, chép sang `plugins/vuong-design/schemas/` và `plugins/vuong-test/contracts/`).
- Đường dẫn design-data trong project theo `docs/contracts.md`: mặc định `design/design-data.json`, đổi được bằng `paths.designData`.
- Bước quét Figma: mỗi lần gọi trả tối đa 50 000 B (`core/figma-ids.mjs:198` trở đi).

## 6. vuong-design: 3 việc

### 6.1 Việc A: `tokens.json` đủ biến, thư mục export tự đủ

**Hiện trạng.** `core/tokens.mjs:306` (`varOf`): token vai trò kiểu chữ chỉ giữ một biến CSS (ưu tiên cỡ chữ), nên `--font-sans` và các biến `--size-*-lh` không vào `tokens.json`. `--color-star` cũng thiếu; nguyên nhân chưa rõ, tìm khi làm. Export thì ghi `ds.file` là đường dẫn tương đối tới `build/vd-ds/tokens.json`, nên chép thư mục export đi chỗ khác là đứt.

**Sửa.**
1. Token kiểu chữ ghi đủ các biến tạo nên nó: `$extensions.vuong-design.vars = { size, family, lineHeight, weight, letterSpacing }` (biến nào có thì ghi). `var` giữ như cũ.
2. Biến bị gộp vào token khác khi chọn theo số lần dùng nhiều nhất thì ghi thành `aliases: ["--…"]` của token đó.
3. Export thêm một bước kiểm, chạy cùng chỗ với các kiểm hiện có: node dùng biến không tra được (qua `var`, `vars`, `aliases`) thì export từ chối, nêu tên biến và số node.
4. Export chép `tokens.json` vào `export/` và ghi `ds.file = "tokens.json"`. Hash như cũ. Thư mục `export/` (design-data, tokens, ảnh màn) chép đi đâu cũng dùng được.

### 6.2 Việc B: sai lệch đã duyệt theo node (`tol`)

**Hiện trạng.** Allowlist (`vd-allowlist.json`) giữ độ lệch người dùng đã duyệt ở bước figma check: `stage: "figma"`, `delta [dx, dy, dw, dh]`, gắn với node qua `screen` + `node` (đường dẫn) + `fingerprint` (README, Layout CLI).

**Sửa.** Export đổi đường dẫn node sang ID qua sổ ID rồi ghi field tuỳ chọn `tol: [dx, dy, dw, dh]` (độ lớn tuyệt đối) cho node có entry `approved: true`. Chỉ lấy entry còn hợp lệ theo đúng luật hiện có (fingerprint còn khớp). vuong-test lấy ngưỡng mỗi trục = 3 px + `tol`.

**Đo khi làm:** trong 11 + 5 node lỗi giả ở §3, bao nhiêu node có entry. Node không có entry thì ghi vào spec làm tiếp, không tự nới ngưỡng.

### 6.3 Việc C: quét kiểu sửa tay trong Figma

**Hiện trạng.** Bước quét chỉ băm loại node, ID, lồng nhau và hộp (`core/figma-ids.mjs:206`). Designer đổi màu, line-height hay cỡ chữ mà hộp không đổi thì quét báo "same". Nếu hộp đổi thì design-data có hộp mới nhưng token cũ, và test thấy hai thứ không khớp nhau.

**Sửa.**
1. **Chữ ký kiểu `vst`.** Lô ghi ID (lô `ids-NN`, vốn đã ghi plugin data `vid` lên từng node) ghi thêm plugin data `vst` = FNV-1a của kiểu node lúc dựng:
   - node chữ: font, cỡ, line-height, letter-spacing, fills;
   - khung: fills, strokes, độ dày viền, bo góc, padding 4 phía, gap, effects.

   Không thêm vào runtime, vì runtime đã gần giới hạn 16 KB (spec IDs §4).
2. **Quét.** Mã quét tính lại chữ ký kiểu của từng node có `vid`. Chữ ký kiểu vào hash cấu trúc của màn, nên màn chỉ đổi kiểu cũng được quét lại. Kết quả chỉ kèm giá trị kiểu của **node có chữ ký khác `vst`**, tức node đã sửa tay, không kèm mọi node.
3. **Lần đầu sau khi nâng cấp.** Node chưa có `vst` thì quét ghi luôn `vst` hiện tại (coi Figma lúc đó là gốc), không báo đổi. Hash mọi màn đổi một lần, nên có một lượt quét đủ.
4. **Ingest.** Kiểu đổi vào `hand-<screen>.json` thành danh sách `styled: [{ id, prop, before, after }]`. Bước `ids` đưa lên trang duyệt ID (`answer.mjs --ids`), mỗi node một thẻ "Đổi kiểu trong Figma" theo khuôn trang quyết định (plan 8), liệt kê từng thuộc tính trước → sau:
   - **Nhận**: design-data lấy giá trị mới. Giá trị trùng một token trong DS thì node trỏ token đó. Không trùng thì ghi giá trị thô vào field tuỳ chọn `raw` (ví dụ `{ "lineHeight": 24, "color": ["#e0a020"] }`) và thẻ ghi rõ "ngoài DS".
   - **Bỏ**: dựng lại từ HTML (`figma.mjs plan --force <screen>`, như thẻ dựng lại hiện có).
   - **Để sau**: export chờ.
5. **Export** từ chối khi còn thẻ kiểu chưa trả lời, như với node thêm tay (`handWaiting`).

**Đo khi làm** (§9): số byte thêm vào mỗi lần quét, số lần gọi thêm trên 76 màn.

### 6.4 Việc D: mã khung không trùng tiền tố hợp đồng

Ở bước kiểm định dạng ID (`core/ids-format.mjs`, chỗ đã chặn hai màn trùng mã), từ chối mã khung bắt đầu bằng một tiền tố của bộ ID chung theo sau là `-` (`REQ`, `AC`, `NFR`, `ADR`, `SCR`, `API`, `TBL`, `RULE`, `MSG`, `TC`, `Q`; danh sách đọc từ `schemas/ids.v1.schema.json`, không chép tay). Báo lỗi kèm tên màn, không ghi gì. Lý do ở §7.0. Dự án đo không bị ảnh hưởng: mã khung bắt đầu bằng `AUTH`, `COL`, `DASH`, `MAP`, `PLC`, `SET`, `SHR`, `SYS`.

### 6.5 Mọi field đổi hoặc thêm

**`design-data.json`** (schema `design-data.v1`; mọi field đều tuỳ chọn nên vẫn là v1):

| Field | Ở đâu | Kiểu | Việc | Ghi chú |
|---|---|---|---|---|
| `tol` | node | `[dx, dy, dw, dh]`, số ≥ 0, px | B | Có khi node có entry allowlist `stage: "figma"` đã duyệt |
| `raw` | node | object: `color` (mảng hex), `fontSize`, `lineHeight`, `fontWeight`, `fontFamily`, `letterSpacing`, `radius`, `padding` (`[t, r, b, l]`), `gap`, `stroke`, `strokeWidth`, `effect` | C | Chỉ thuộc tính đã nhận ở thẻ "Đổi kiểu trong Figma" mà không trùng token nào |
| `ds.file` | gốc | chuỗi | A | Field cũ, đổi giá trị thành `"tokens.json"` (cùng thư mục export). Nghĩa không đổi |

**`tokens.json`** (DTCG, `$extensions.vuong-design` của token vai trò):

| Field | Kiểu | Việc |
|---|---|---|
| `vars` | object `{ size, family, lineHeight, weight, letterSpacing }`, mỗi giá trị là tên biến CSS | A, chỉ token kiểu chữ |
| `aliases` | mảng tên biến CSS | A |

**Plugin data trong Figma** (không nằm trong file nào):

| Khoá | Trên node | Ghi khi | Việc |
|---|---|---|---|
| `vst` | mọi node có `vid` | lô ghi ID; lần quét đầu sau nâng cấp với node chưa có | C |

**`hand-<screen>.json`** (file trung gian của bước quét): thêm `styled: [{ id, prop, before, after }]` (C).

**Thư mục `export/`**: thêm `tokens.json` (A).

Field của `design-data` thêm vào `schemas/design-data.v1.schema.json`, rồi chạy `python3 tools/sync-shared.py` để chép sang `plugins/vuong-design/schemas/` và `plugins/vuong-test/contracts/`.

## 7. vuong-test: tầng `ui`

### 7.0 Quy ước ID (đồng nhất với `docs/contracts.md` và spec IDs của vuong-design)

Có hai lớp ID, giữ tách bạch:

| Lớp | Dạng | Ai cấp | Nguồn quy ước |
|---|---|---|---|
| **ID hợp đồng** (giữa các plugin) | `<TIỀN TỐ>-<thân>`: `REQ-`, `AC-`, `SCR-`, `API-`, `TC-`… | Theo bảng ở `docs/contracts.md` §1 | `schemas/ids.v1.schema.json` |
| **ID thiết kế** (trong vuong-design) | khung `<mã khung>`; node `<mã khung>-<mục>-<NN>`; khung bọc `-L<NN>`; component `C-<tên>` | vuong-design, sổ ID | spec `2026-11-30-vuong-design-ids-design.md`, `core/ids-format.mjs` |

Spec này dùng chúng như sau:
- **Màn và khung**: một màn hợp đồng `SCR-…` có thể có nhiều khung, ví dụ `AUTH-01-M` và `AUTH-01-D` (hai cỡ). Khung mang field `scr` trỏ về màn (`docs/contracts.md` §3.1). Tầng `ui` chạy theo **khung**, vì mỗi khung có kích thước riêng. Chữ "màn" ở §7 nghĩa là khung.
- **Case `ui`**: ID `TC-<mã khung>-UI`, ví dụ `TC-AUTH-01-M-UI`, theo quy ước ID case chung ở §7.6. Cột Source ghi `design-data.json › <mã khung>`.
- **Lỗi trong report** gọi node bằng ID thiết kế (`AUTH-01-M-AU-03`), là cùng ID với Figma (tên layer) và với ảnh có nhãn của export.
- **Không trùng giữa hai lớp**: ID hợp đồng là duy nhất trong cả dự án. ID thiết kế bắt đầu bằng mã khung, nên một mã khung như `API-01` sẽ sinh ra ID trông giống ID hợp đồng. Việc D (§6.4) chặn điều đó.
- Thuộc tính trong code dùng chung tiền tố `data-vd-` như HTML của vuong-design (`data-vd-screen`, `data-vd-name`).

### 7.1 Gắn ID trong code app

- Gốc khung: `data-vd-screen="<mã khung>"`, cùng tên thuộc tính như HTML của vuong-design.
- Node: `data-vd-id="<ID thiết kế>"`. Hàng của list gắn **ID của hàng mẫu** cho mọi hàng, giống design-data (bản sao mang ID mẫu và chỉ số `[i]`; trong DOM chỉ số là thứ tự hàng). Spec IDs của vuong-design không cho chèn `data-vd-id` vào **HTML nguồn** (hướng C ở §4 của spec đó). Ở đây thuộc tính nằm trong **code app**, không đụng HTML nguồn.
- Tên thuộc tính đổi được trong `test.config.json` (`ui.idAttr`, mặc định `data-vd-id`), cho dự án đã dùng tên khác.
- Node `layout` (khung bọc trong HTML, 1802 trên 5403 ID của dự án đo) **không bắt buộc gắn**: code app có thể bọc khác HTML. Node không phải `layout` mà thiếu trong DOM thì báo "thiếu".

### 7.2 Chạy

- **Playwright, trình duyệt thật**, vì jsdom không tính bố cục. Chạy với dev server của app như `e2e`.
- **Dữ liệu giả**: kit nhận `fake: createFakeApi({...})` (`kit/fake-api.mjs`) và trả mọi request khớp `api` từ fake qua `page.route`, nên không ghi gì vào backend (Writes = N). Dữ liệu giả lấy theo nội dung mock (chữ trong design-data) để phần lớn chữ trùng.
- **Viewport**: theo `screen.size.w` của từng màn trong design-data. Mỗi cỡ (M/D) là một case riêng.
- **Case**: bước 4 sinh sẵn một dòng `ui` cho mỗi khung trong design-data (ID `TC-<mã khung>-UI`, §7.6), không cần model; người duyệt duyệt như các case khác. Màn trạng thái (ví dụ `AUTH-01E` là màn lỗi) có bước dẫn app tới trạng thái đó, do writer viết ở bước 6.
- **Gọi**: trong `run.tc`, `await ui.check(page, "<mã màn>")` (module mới `kit/ui-check.mjs`). Kết quả đi vào JSON của kit như E2E, nên `collect.mjs` và `render-html.mjs` dùng được ngay.

### 7.3 Luật so (chỉ số, không model)

| Kiểm | Luật |
|---|---|
| Có mặt | Mọi ID không phải `layout`, không `optional`, có trong DOM. ID trong DOM mà không có trong design-data cũng báo |
| Hộp | Khung cha = tổ tiên gần nhất **có mặt cả trong DOM lẫn design-data**. x, y so với khung cha; w, h trực tiếp. Mỗi trục lệch ≤ 3 px + `tol` |
| Chữ khác mock | Nội dung khác chữ trong design-data thì bỏ qua w. h chỉ so khi cùng số dòng (h / line-height) |
| Token | Khớp tuyệt đối: màu theo hex (bỏ qua màu trong suốt), khoảng cách và bo góc theo px (sai số làm tròn 0,05 px), kiểu chữ so đủ cỡ, line-height, độ đậm, font đầu. Node có `raw` thì so với `raw` |
| Bo góc "full" | Cả hai bên ≥ nửa cạnh ngắn của node thì coi là bằng nhau |
| Line-height AUTO | Bỏ qua h của node đó và ghi lý do (0 node ở dự án đo) |
| Tràn chữ | `scrollWidth > clientWidth` hoặc `scrollHeight > clientHeight` mà không có `text-overflow: ellipsis` / `line-clamp` |
| Chồng lấn | Hai node anh em giao nhau trong DOM mà trong design-data không giao |
| Font | Font của token có trạng thái `loaded` trong `document.fonts`; không thì báo, và kết quả hộp chữ của màn ghi "font thay thế" |
| Icon | So phần ảnh cắt theo hộp node: ảnh chụp app với `export/<screen>.png` (scale 2), ngưỡng theo crop của vuong-design. Code so ảnh (`cropDiff`, `plugins/vuong-design/core/imgdiff.mjs`) chuyển sang `shared/` và đồng bộ cho cả hai plugin |

### 7.4 Báo cáo

- Mỗi lỗi: ID, màn, kiểm gì, mong đợi, thực tế, độ lệch (có đơn vị). Lỗi ở khung cha thì các con không bị báo lây, vì vị trí con tính so với cha.
- Ảnh app có khoanh các ID lỗi, đặt cạnh ảnh thiết kế của màn.

### 7.5 Xem bằng mắt (không tính PASS/FAIL)

Report có mục riêng, đặt ảnh app cạnh ảnh thiết kế, **chỉ cho màn có ít nhất một mục dưới đây**, khoanh đúng vùng:

| Loại | Phát hiện |
|---|---|
| Trạng thái chưa có trong design-data | Case `ui`/`e2e` dẫn tới trạng thái mà design-data không có màn tương ứng. Ghi "chưa có thiết kế" để bổ sung ở vuong-design |
| Phần tử không có ID | Chữ, ảnh hay svg đang hiện mà tổ tiên gắn ID gần nhất là gốc màn hoặc một `layout` |
| Nội dung thật | Node `image` hay vùng bản đồ, biểu đồ: chỉ so hộp, không so nội dung |
| Chuyển động | Không phát hiện tự động. Người viết case đánh dấu |

### 7.6 ID test case cho mọi tầng (theo quy chuẩn ID của vuong-design)

Mục đích: từ một case, nhất là case FAIL, đi thẳng được tới khung và node thiết kế (ảnh có nhãn, layer Figma) và tới dòng code, không phải tìm.

**Dạng ID:** `TC-<neo>-<NN>`, đúng mẫu `TC` của `ids.v1`, đúng luật ID của `cases.md` (`core/cases-check.mjs:34`).

| Case kiểm | `<neo>` | Ví dụ |
|---|---|---|
| Một khung (tầng `mount`, `e2e`, `manual` trên màn, `ui`) | mã khung nơi case chạy | `TC-AUTH-01-M-03` |
| Một API (tầng `api`, `it` của BE) | ID API đầy đủ | `TC-API-ORD-CREATE-02` |
| Không có khung hay API (`ut` thuần, logic) | mã scope, viết hoa | `TC-PRICING-05` |
| Kiểm UI của khung (§7.3) | mã khung, đuôi cố định `UI` (mỗi khung một case, không đánh số) | `TC-AUTH-01-M-UI` |

- `NN`: 2 chữ số, 3 chữ số khi vượt 99, như số node của vuong-design. Số đếm riêng theo từng `<neo>`, chỉ tăng. Case bỏ đi giữ ID và không cấp lại số đó (luật hiện có: chuyển xuống Not covered).
- Không nhầm được giữa các loại neo: việc D (§6.4) cấm mã khung bắt đầu bằng tiền tố hợp đồng, nên `TC-API-…` luôn là API, còn `TC-AUTH-…` là khung.
- Case đi qua nhiều khung (một luồng E2E): neo là khung bắt đầu, các khung còn lại ghi ở cột `UI`.

**Cột mới `UI` trong `cases.md`** (tuỳ chọn với `ut` và `api`, bắt buộc với case có neo là khung):
- Ghi các ID thiết kế mà case thao tác hoặc kiểm, cách nhau bằng dấu phẩy. Có thể là khung (`AUTH-01-M`) hoặc node (`AUTH-01-M-AU-06, AUTH-01-M-AU-09`).
- Writer điền ở bước 4 và 6 từ `page-map.mjs`. page-map in thêm `data-vd-id` của mỗi điều khiển khi có.
- `lint-cases` kiểm: mọi ID trong cột `UI` có trong `design-data.json` và chưa bị bỏ (`status`). Neo là khung thì khung đó có trong design-data. Không tìm thấy design-data thì chỉ cảnh báo, không chặn.

**Từ case tới code** (không ghi tay, tính khi tạo report):
- Mỗi ID trong cột `UI` được tìm `data-vd-id="<ID>"` trong thư mục mã nguồn của project (`core/source-paths.mjs`), report in ra `file:dòng`.
- Cột Flow vẫn trỏ `file:dòng` của luồng như hiện nay (`references/flows.md`).
- Neo là API thì gate của `vuong-code` nối với code qua `operationId` (`docs/contracts.md` §5.4). Report chỉ hiện ID.

**Khi case FAIL**, report hiện:
- ID thiết kế của phần tử lỗi. Selector trong test ưu tiên `[data-vd-id="…"]`, nên kit biết ID của phần tử gây lỗi.
- Vùng ảnh của export (`export/<khung>.png`, đã có nhãn `<mục>-<NN>`), khoanh đúng node.
- `file:dòng` trong code của node đó.

**`test-cases.json`** (`docs/contracts.md` §5.3): `refs` của case = `scr` của khung neo (khi khung có `scr`), ID API nếu neo là API, cộng các `AC-`/`REQ-` từ cột Source.

**Case nhập từ file của tester** (`import-cases.mjs`):
- `idFormat` mặc định đổi thành `TC-{scope}-{no}`. `--scope` nhận mã khung khi có design-data.
- Ghi kết quả về file tester vẫn theo `Origin` (`Sheet!row`), không theo ID, nên đổi ID không ảnh hưởng.
- Số thứ tự gốc của tester vẫn là `{no}` trong ID.

**Dự án đang có `cases.md` dạng ID cũ:**
- Giữ nguyên ID (luật "Re-run: keep IDs"). Quy ước mới áp cho case thêm mới và scope mới.
- `lint-cases` chỉ cảnh báo một lần mỗi file: "ID không theo `TC-<neo>-<NN>`".
- Không tự đổi số. Muốn đổi thì chạy lệnh riêng do người dùng gọi (để sau, không thuộc spec này).

**Sửa trong vuong-test:** `templates/cases.md` (ví dụ và dòng giải thích ID, cột `UI`), `core/cases-check.mjs` (kiểm dạng ID và cột `UI`), `core/page-map.mjs` (in `data-vd-id`), `core/import-cases.mjs` (`idFormat` mặc định), `core/render-html.mjs` (khối "Tới thiết kế và code" cho case FAIL), `skills/vuong-test/SKILL.md` (bước 4 và 6).

## 8. Các hướng đã xét

| Hướng | Được | Mất | Chọn |
|---|---|---|---|
| **DOM so với design-data** | Chạy lại cho cùng kết quả, chỉ đúng chỗ, rẻ (đo §3) | Cần gắn ID trong code (đã là yêu cầu chung) | **Có** |
| Ảnh app so với ảnh Figma (pixel hoặc AI) | Thấy lỗi chỉ lộ khi vẽ | Nhiễu do font và dữ liệu; AI không ổn định, tốn token | Chỉ để xem bằng mắt (§7.5) |
| Ảnh app so với ảnh app lần trước | Ổn định | Lần đầu không có gì để so; là nguồn thứ hai (trái Q2) | Không |

## 9. Phải đo trước khi chốt chi tiết

| Việc | Đo gì | Ở đâu |
|---|---|---|
| A | Số biến không tra được (mong: 0) | export trên `test-vuong-design` |
| B | Số node có `tol`; lỗi giả còn lại sau B (mong: 0) | `measure-ui` trên `test-vuong-design` |
| C | Byte thêm vào mỗi lần quét, số lần gọi thêm, thời gian lượt quét đủ đầu tiên | Figma thật, 76 màn |
| `ui` | Thời gian kiểm mỗi màn trên app thật; số lỗi giả trên app thật | App mẫu (§10) |

## 10. Kiểm chứng

1. **Đo lại nền**: `measure-ui` chuyển thành test của vuong-test, chạy trên `test-vuong-design` sau A và B. Đạt khi 0 biến không tra được và 0 lỗi giả.
2. **Gài lỗi**: dùng `core/mutate.mjs` của vuong-design hoặc sửa tay một bản copy `app.html`. Mỗi loại sau phải bị bắt: padding lệch 4 px, màu khác token, cỡ chữ, line-height, độ đậm, bo góc, bỏ một node, chữ tràn, hai node chồng nhau, đổi icon, font không tải.
3. **Không báo lây**: dời một khung 8 px thì chỉ khung đó bị báo, các con không.
4. **App mẫu**: 1–2 màn của `test-vuong-design` viết lại bằng một framework (React hoặc Vue) có `data-vd-id`, chạy tầng `ui` từ đầu đến report.
5. **C trên Figma thật**: sửa tay line-height và màu một node → quét → thẻ trên trang duyệt → Nhận → export → test `ui` PASS. Thêm một lượt Bỏ → dựng lại → test PASS.
6. **ID case**: `cases.md` mẫu có đủ 4 loại neo, cộng một ID cũ (chỉ cảnh báo), một ID trong cột `UI` không có trong design-data (lỗi), một case FAIL trên app mẫu. Report của case FAIL hiện đúng ID node, vùng ảnh khoanh node và `file:dòng`.
7. Selftest của cả hai plugin chạy `0 failed`; `python3 tools/sync-shared.py --check` sạch.

## 11. Thứ tự làm

1. vuong-design A, rồi B (đo §9 sau mỗi việc), và D (nhỏ, làm cùng A).
2. vuong-test: quy ước ID case và cột `UI` (§7.6) trước, vì tầng `ui` dùng nó; rồi tầng `ui` (§7.1–7.5), cần A, B và D.
3. vuong-design C. Độc lập với bước 2; làm sau vì cần Figma thật để đo.

## 12. Để lại cho người làm

- `--color-star` thiếu trong `tokens.json`: đã sửa. Nguyên nhân: path trong sprite có `fill="currentColor"`, còn `color` của svg root không được inventory ghi lại. Inventory nay ghi một `color` cho svg icon có shape tô bằng `currentColor`.
- Sau A và B, trên dự án đo còn 12 fail giả, chưa có entry allowlist (theo §6.2): 6 node của PLC-01F-D lệch dw/dx 3,32 đến 3,65 px (PLC-01F-D-SH-49 dw 3,65; SH-L17 dw 3,65; SH-L18 dx 3,65; SH-L21 dx 3,32; SH-L24 dw 3,32; SH-L25 dx 3,32) và 1 list copy PLC-01F-D-SH-L33 [2.1] dw 3,34. 5 node layout lệch dh −50 px (PLC-03-M-MC-L51, PLC-03-D-SH-L43, PLC-03V-D-SH-L45, COL-03-M-SH-L08, COL-03-D-DI-L07): nguyên nhân khác, cần tìm trước khi làm lớp ui.
- 14 ID không tìm thấy trong DOM ở §3: xem có phải node giả (pseudo `b`/`a`) không. Nếu đúng thì `ui.check` bỏ qua loại đó.
- Nếu `fake` của kit không trả được hết request của một app (websocket, SSE), ghi vào `references/stacks/playwright.md`, không tự gọi backend thật.

## 13. Accessibility: phần nào đã có, phần nào để spec riêng

**vuong-design đã kiểm trên HTML thiết kế** (bước ds, ghi vào `coverage.json`; README mục Design system CLI):
- Tương phản chữ/nền theo WCAG: dự án đo có 491 chỗ dưới mức yêu cầu (ví dụ chữ trắng 12 px trên nền `#d4532f`: 4.14:1, cần 4.5:1).
- Vùng chạm dưới 44 px: dự án đo có 0 chỗ.
- Danh sách mục thiết kế cần có: `focus-order`, `screen-reader`, `text-scaling`, `reduced-motion`, `color-blind` đang `missing`, tức thiết kế chưa mô tả.

**Tầng `ui` kiểm gián tiếp phần này trên app:** màu khớp token tuyệt đối thì tương phản của app bằng tương phản của thiết kế; hộp khớp ±3 px thì vùng chạm không nhỏ đi. Lỗi tương phản có sẵn trong thiết kế phải sửa ở vuong-design, không phải ở test.

**Chưa ai kiểm, vì chỉ có trong code và không có trong design-data:**
- Nhãn của ô nhập và nút (`label`, `aria-label`), alt của ảnh.
- Vai trò và cấu trúc (heading, landmark, `button` thật thay cho `div`).
- Bàn phím: Tab tới được mọi điều khiển, thứ tự hợp lý, có viền focus, không kẹt trong dialog.
- Trình đọc màn hình đọc đúng thông báo lỗi và toast (`aria-live`).
- Phóng chữ 200 % không vỡ, tôn trọng `prefers-reduced-motion`.

**Vì sao để spec riêng:**
- Nguồn để so khác: chuẩn WCAG, không phải design-data. Spec này giữ nguyên tắc một nguồn.
- Phải chọn công cụ: axe-core là thư viện npm, nhưng vuong-test không có dependency npm. Hoặc lấy axe-core từ project, hoặc tự viết luật. Việc này cần quyết riêng.
- Thứ tự focus, nội dung trình đọc màn hình và phóng chữ cần **thiết kế mô tả trước** (đang `missing` ở trên), nên phần đó bắt đầu từ vuong-design, rồi mới tới test.

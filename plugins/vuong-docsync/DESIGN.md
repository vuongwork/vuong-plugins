# Quy tắc thiết kế báo cáo CHANGES.html

Mọi thay đổi giao diện phải theo file này. Muốn đổi quy tắc thì sửa file này trước, rồi mới sửa code.

**Phong cách: theo Excel / Excel for the web** (quyết định ngày 05/12/2026). Người dùng Excel phải nhìn là nhận ra và dùng được ngay. Khi phân vân, làm theo cách Excel làm.

## 1. Hai lớp tách biệt

| Lớp | Là gì | Quy tắc |
|---|---|---|
| **Tài liệu** | Các ô của sheet (nền, chữ, viền, merge) | Vẽ **đúng như Excel**. **Không bao giờ** làm mờ, phủ màu hay đổi màu ô, kể cả khi đang chọn hoặc lọc. Tài liệu không được trông khác bản gốc. |
| **Chú thích** | Dấu thay đổi, khung chọn, tiêu đề hàng/cột, panel | Chỉ vẽ **bên ngoài nội dung ô**: tam giác ở góc ô, khung bao quanh vùng, tiêu đề hàng/cột. Không đè lên chữ hay nền. |

## 2. Bảng màu

Không tự thêm mã màu mới ngoài bảng này. Mỗi màu có **một** nghĩa, dùng giống nhau ở mọi nơi.

| Token | Sáng / Tối | Nghĩa |
|---|---|---|
| `--accent` **xanh Excel** | #107C41 / #3FAE6E | Màu chủ đạo: thanh header, tab đang mở, **vùng đang chọn**, tiêu đề hàng/cột của vùng chọn, mục đang chọn trong danh sách, nút chính |
| `--accent-soft` | #E9F5EE / #17301F | Nền nhạt của tiêu đề hàng/cột và mục đang chọn |
| `--warn` cam | #A15C07 | **Đổi nội dung** (giá trị ô) |
| `--fg` mực | #111 | **Chỉ đổi định dạng** |
| `--fail` đỏ | #B42318 | **Dòng bị xóa**, giá trị cũ |
| `--pass` xanh | = `--accent` | **Dòng mới**, giá trị mới. Cùng màu xanh Excel; phân biệt với vùng chọn bằng hình dạng: vùng chọn là *đường bao*, dòng mới là *chữ số dòng*, giá trị mới là *nền nhạt trong pane* |
| `--muted` / `--line` | xám | Chữ phụ, đường kẻ. Không mang nghĩa thay đổi |

Màu của chính tài liệu (vàng, xám, xanh navy…) chỉ xuất hiện trong lớp tài liệu và ô mẫu màu trong danh sách.

## 3. Ký hiệu trên lưới

| Trạng thái | Cách vẽ |
|---|---|
| Ô đổi nội dung | Tam giác 7px màu `--warn` ở góc trên phải |
| Ô chỉ đổi định dạng | Không vẽ gì trên ô. Thấy được qua số dòng và khi chọn |
| Số dòng | Chữ đậm: `--warn` (có đổi nội dung), mực (chỉ đổi định dạng), `--pass` (dòng mới) |
| Dòng bị xóa | Dòng chèn thêm, nền `--fail-soft`, chữ `--fail`, đúng vị trí cũ: đếm từ dòng giữ nguyên gần nhất phía trên, kể cả dòng trống (07/12/2026: dòng 16 bị xóa giữa các dòng trống từng hiện ở trước dòng 34). Không chèn vào giữa vùng ô gộp. Nằm trên lớp hình (hình không che chữ). Bấm mục của nó trong pane thì lưới cuộn tới, dòng ở giữa màn hình. Chữ nhiều định dạng trong ô (màu, gạch ngang, đậm…) hiện đúng như Excel, ở cả lưới, pane và tooltip, không bao giờ hiện ký hiệu thô `[color:… strike]`. Giá trị ngày/số chỉ hiện đúng như Excel hiển thị (`5/Dec/26`); phần `{value:…}` của mirror không hiện trong báo cáo (vẫn giữ trong mirror cho AI) |
| Dòng ẩn | Số dòng màu nhạt. Ô vẫn vẽ bình thường |
| Hình, shape, text box, đường nối, nhóm | Thuộc **lớp tài liệu**: vẽ nổi trên ô, đúng vị trí neo (ô + độ lệch) như Excel, cùng zoom với lưới. Ảnh dùng đúng file ảnh trong xlsx. Shape: màu nền, viền, chữ, căn lề theo file; hình chữ nhật, bo góc, elip vẽ đúng, hình khác vẽ thành khung chữ nhật và được ghi vào dòng *Chưa hiển thị* |
| Ảnh trong ô (*Place in Cell*) | Thuộc **lớp tài liệu**: vẽ ảnh gốc ngay trong ô (hoặc vùng gộp), co cho vừa ô và giữ tỉ lệ như Excel. Không bao giờ hiện giá trị lưu trữ `#VALUE!`. Trong pane và tooltip ghi chữ nghiêng *Ảnh trong ô*. Thanh `fx` để trống như Excel |
| Biểu đồ | **Tự vẽ từ dữ liệu trong file** (07/12/2026; `docsync/chart_svg.py`): cột / thanh (nhóm, chồng, chồng 100%), đường, vùng, tròn, vành khuyên. Dữ liệu lấy từ bản đệm Excel lưu trong file (`numCache` / `strCache`, đúng như Excel hiện lúc lưu). Vẽ SVG đủ cả vùng neo, không phụ thuộc vùng in, nét ở mọi mức zoom, có cho **mọi version** (không cần PDF). Giống Excel: tiêu đề, chú thích (vị trí theo file), trục giá trị chia vạch tròn số, lưới ngang, nhãn danh mục (không có thì 1, 2, 3…), màu series theo file hoặc màu accent của theme; nền theo file (không màu nền thì trong suốt, lưới bên dưới hiện qua); chữ 9pt `#595959`. Không giống 100% Excel (font, khoảng cách); tooltip trên biểu đồ ghi "Vẽ lại từ dữ liệu trong file". Loại khác (scatter, radar, combo lạ, biểu đồ 3D…) dùng ảnh cắt từ bản in như SmartArt |
| SmartArt, OLE, biểu đồ không tự vẽ được | Có `render.pdf` lúc sync: ảnh cắt từ bản in, đúng kích thước vùng neo. Phần không có trong bản in (ngoài vùng in của sheet) vẽ **sọc chéo xám nhạt**, không để trắng như biểu đồ hỏng; tooltip ghi lý do. Biểu đồ vắt qua chỗ ngắt trang được ghép từ các trang. Ảnh chỉ chứa biểu đồ: những gì in trước nó ở cùng chỗ (chữ, nền, viền của ô bên dưới) được bỏ khỏi ảnh và nền ảnh trong suốt, nên lưới bên dưới hiện qua như trong Excel, không có hai bản chữ lệch nhau (07/12/2026: chữ của một ô tràn dưới biểu đồ trong một tài liệu thật hiện hai lần). Nhận ra biểu đồ trong PDF bằng khung cùng cỡ vùng neo; không tìm thấy khung thì cắt cả vùng như cũ, nền trắng. Không có ảnh: Tại đúng vùng của nó vẽ **khung nét đứt xám** ghi "Biểu đồ — mở file gốc để xem" (lớp chú thích, màu `--muted`) |
| Đường lưới | Theo cài đặt của sheet trong file: sheet tắt *Gridlines* thì không vẽ đường lưới (như Excel). Viền ô thật luôn vẽ |
| **Thay đổi hình, shape, đường nối, biểu đồ** (mục "Hình/shape" trong pane) | Bấm vào mục thì vùng neo của hình (ô neo đầu → ô neo cuối) được chọn như một vùng ô: đường bao như dòng dưới. Hình bị bỏ thì dùng vùng neo cũ, đổi sang số dòng mới. Không đánh dấu gì lên ô, không tô số dòng (hình không làm đổi ô nào) |
| **Dòng bị dời chỗ** (cắt rồi dán chỗ khác) | Một mục "Dòng X (bản cũ) dời đến dòng Y" trong pane. Bấm vào thì cả dòng mới được chọn (đường bao như dòng dưới). Không đánh dấu lên ô, không tô số dòng. Ô đổi nội dung trên dòng đó vẫn đánh dấu như thường |
| **Bảng sắp xếp lại** (Data → Sort; từ 5 dòng dời trở lên và bảng mới theo thứ tự của một cột) | Một mục duy nhất "Bảng sắp xếp lại theo cột X" thay cho từng mục "dời đến". Bấm vào thì chọn mọi dòng đã dời. Ô đổi nội dung vẫn là mục riêng |
| **Cột số thứ tự đánh lại** (1, 2, 3… sau khi chèn / xóa dòng) | Một mục "đánh lại số thứ tự cột A", đánh dấu các ô số, không thành một mục "Sửa" cho mỗi dòng |
| **Cặp dòng ghép chưa chắc** (không có cột mã, nội dung giống < 70%) | Mục "Dòng Y ghép với dòng X (bản cũ): cần kiểm tra", chọn cả dòng |
| **Đang chọn** (một thay đổi, hoặc một ô bấm vào) | Như Excel: **đường bao 2px xanh Excel** quanh cả vùng, cách ô bằng khe trắng 1px. Tiêu đề cột/hàng của vùng đó có nền `--accent-soft`, chữ xanh, và vạch xanh ở cạnh giáp lưới |

## 4. Bố cục

```
┌ header xanh Excel: logo · DD / tên tài liệu v3.0 ── người sửa · thời gian · [Mở file gốc] SharePoint↗ · ◐ ┐
├ thanh công thức:  [ F10 ] fx  Syncs ───────────────────────────────────────────────────────────────────────┤
│ lưới (A B C… / 1 2 3…)                                         │ Thay đổi (giống pane "Show Changes")    │
├ ☰ ‹ › │ Cover │ Overview │ ●APIs( Sample) │ …  ─ zoom ─ docsync  ┤                                         │
└────────────────────────────────────────────────────────────────┴─────────────────────────────────────────┘
```

- **Header** nền xanh Excel, chữ trắng, giống thanh tiêu đề Excel for the web.
- **Tab sheet ở dưới lưới**, đúng thứ tự trong file. Tab đang mở: nền trắng, chữ xanh đậm, gạch chân 2px xanh. Sheet có thay đổi: chấm màu trước tên (cam = có đổi nội dung, mực = chỉ đổi định dạng), số thay đổi màu xám sau tên. Sheet ẩn: chữ nghiêng, nhạt. Mở file thì vào sheet đầu tiên có thay đổi.
  - **Màu tab** (tab color đặt trong Excel) là màu của tài liệu, lấy đúng mã màu trong file, không đổi sắc. Như Excel for the web: tab không mở thì tên sheet nằm trên một khối nền màu tab (bo 2px), chữ đen hoặc trắng tùy độ sáng của nền giống Excel. Tab đang mở thì không có khối nền; gạch chân 2px dùng màu tab thay cho màu xanh. Danh sách ☰ hiện tên sheet trên khối màu giống hệt tab. Khi màu tab đổi giữa hai phiên bản, `CHANGES.md` và `view/` ghi lại (mục rules: `tab colour`).
- **Chuyển sheet nhanh** (như nút "Tất cả sheet" của Excel for the web):
  - Nút **☰** ở đầu thanh tab mở danh sách mọi sheet, đúng thứ tự file, cùng chấm màu và số thay đổi như tab. Sheet đang mở có nền `--accent-soft` và vạch xanh bên trái. Bấm một sheet để mở; bấm ra ngoài hoặc `Esc` để đóng.
  - Thanh tab có **thanh cuộn mảnh** ở dưới; **lăn chuột** trên thanh tab để cuộn ngang. Mũi tên ‹ › vẫn giữ.
  - **Ctrl + PageUp / PageDown**: sang sheet trước / sau, như Excel.
  - Tab của sheet đang mở luôn được cuộn vào tầm nhìn.
- **Thanh công thức**: hộp tên hiện địa chỉ (F10, E5:AB6). Sau `fx`: ô có công thức thì hiện **công thức** (như Excel, liên kết ngoài hiện tên file `[Book.xlsx]`), còn lại hiện nội dung ô. Trong ô vẫn là giá trị.
- **Chưa hiển thị** (trung thực, không im lặng): sheet nào có thành phần báo cáo chưa vẽ được (biểu đồ, comment/note, định dạng có điều kiện, shape vẽ gần đúng) thì đầu pane "Thay đổi" có một dòng chữ `--muted` nền `--bg`: "ⓘ Chưa hiển thị trên lưới: … · Mở file gốc".
- **Ghi chú đồng bộ** (trung thực về nguồn): khi lấy version này tool có điều cần người xem biết (ví dụ thư mục có 2 file cho cùng tài liệu và tool đã chọn file mới hơn, file bị đổi tên được ghép theo nội dung, file không có tên người sửa) thì đầu pane "Thay đổi" của **mọi sheet** có một dòng chữ `--muted` nền `--bg`, cùng kiểu dòng *Chưa hiển thị*, bắt đầu bằng "⚠ Ghi chú đồng bộ:". Cùng nội dung ghi trong `CHANGES.md` (dòng `Warning:`).
- **Zoom** như Excel: thanh trượt ở góc phải dưới, trên thanh tab: `− ──●── +  100%`. Vạch giữa là 100%, nửa trái 25–100%, nửa phải 100–400%. Nút −/+ đổi 10%. Bấm vào số % để về 100%. **Ctrl + lăn chuột** trên lưới để zoom quanh vị trí con trỏ. **Ctrl + `+`/`-`/`0`** để zoom bằng bàn phím. Zoom chỉ áp dụng cho lưới (không làm to panel), dùng chung cho mọi sheet, và được nhớ lại lần mở sau. Zoom chỉ thay đổi kích thước hiển thị, không thay đổi tài liệu.
- **Pane "Thay đổi"** bên phải 360px.
- **Mở file gốc**: mở `source.xlsx` của *đúng version đang xem*, nằm cạnh báo cáo (không cần mạng, không cần tài khoản Microsoft). **SharePoint ↗** mở file trên web (luôn là bản mới nhất).
- **Panel phải của màn `docs view`** (07/12/2026, kiểu VS Code): 2 phần xếp chồng, **Tài liệu** ở trên (cây thư mục của khoảng thời gian đang chọn), **Thay đổi** ở dưới.
  - Tiêu đề mỗi phần (chữ hoa nhỏ, mũi tên, số lượng): bấm để thu gọn / mở; bấm đúp để chỉ mở phần đó. Thanh giữa hai phần kéo để chia chiều cao. Nhớ trạng thái thu gọn và chiều cao.
  - Khoảng thời gian chỉ có 1 tài liệu: phần Tài liệu thu gọn sẵn. Mở một tài liệu từ cây: phần Thay đổi luôn mở.
  - `‹ k/N ›` và nút thu gọn panel (») nằm trên tiêu đề phần Tài liệu. Panel thu gọn: thanh dọc 44px với 2 icon, bấm icon thì mở panel và mở phần đó.
  - 3 ô số (Nội dung / Định dạng / Dòng xóa) gộp thành 1 dòng nút nhỏ, vẫn bấm để bật / tắt; nút ‹ › (thay đổi trước / sau) nằm cuối dòng đó. Không có dòng "N thay đổi · chọn để xem": vị trí đang chọn hiện ở số của tiêu đề phần Thay đổi (`9 / 42`). Panel hẹp (< 330px): thẻ chỉ còn số và chấm màu, tên ở tooltip.
  - Viền giữa hai phần dày 3px (`--line2`) để tách rõ; ở thanh dưới, nút "Vừa nội dung" có viền trái 2px.
  - **Chuyển trang không nháy**: theme đặt trong `<head>` trước khi vẽ; trang chưa vẽ cho đến khi panel dựng xong (trang cũ vẫn giữ trên màn); Chrome chuyển mượt giữa hai trang (view transition).
  - **Danh sách thay đổi gồm mọi sheet**, mỗi sheet một nhóm: tiêu đề nhóm (tên sheet, số thay đổi) dính trên đầu khi cuộn, bấm để thu gọn; nhóm của sheet đang mở có vạch xanh. Sheet không có thay đổi không có nhóm. Bấm một mục của sheet khác thì chuyển sang sheet đó. Bộ đếm `Thay đổi k / tổng` và phím `n` / `p` đi qua mọi sheet. Đổi sheet bằng tab dưới lưới thì danh sách cuộn tới nhóm của sheet đó.
- **Chọn version** (07/12/2026, thay tab Lịch sử để panel gọn): badge version trên header **luôn ghi bản từ → bản đến** (`vL6 → v7.0`: mặc định so với bản liền trước; chỉ bản đầu tiên ghi một số) là nút ▾, bấm mở popover ngay dưới nó, không chiếm chỗ của panel.
  - Popover liệt kê **mọi version** của tài liệu, không theo khoảng thời gian, mới nhất ở trên. Dòng đầu ghi rõ "Đang so **vA** → **vB**".
  - Mỗi dòng: 2 nút chọn **Từ** / **Đến**, số version (đậm, bấm = xem bản đó so với bản liền trước), người sửa · thời gian, nút ⤓ tải file của bản đó; dòng dưới là tóm tắt thay đổi.
  - Chọn Từ hoặc Đến thì mở ngay báo cáo giữa hai bản; bản cũ hơn luôn ở bên trái, dù chọn ở cột nào. Dòng Đến: nền `--accent-soft`, vạch xanh 3px bên trái.
  - Popover cao tối đa `min(70vh, 560px)`; nhiều version hơn thì **chỉ danh sách cuộn**, dòng "Đang so" và tiêu đề cột Từ / Đến đứng yên. Mở ra thì cuộn tới dòng Đến.
  - Phím `[` / `]`: version trước / sau. `Esc` hoặc bấm ra ngoài: đóng.
  - Báo cáo so hai version: pane "Thay đổi" là mọi thay đổi giữa hai bản.
  - Class CSS bắt đầu bằng `hs` (không trùng class của báo cáo, test `TestPanelCss`); nút là chính badge `.ver` của báo cáo.
- **Nút giao diện** (◐): mỗi lần bấm đổi ngay giữa sáng và tối. Lần đầu theo cài đặt hệ thống.
- **Nút Sync trên header của `docs view`** (07/12/2026): nằm trước nút ◐, có icon và chữ; màn < 1100px chỉ còn icon. Bấm thì mở popover log ngay dưới header (đóng bằng × hoặc `Esc`); chạy xong có nút **Xem thay đổi mới** nếu có version mới. Class CSS bắt đầu bằng `dsy`. Nút làm việc khác nhau tùy máy, vì **chỉ một máy được push mirror**:

  | Máy | Nút chính | Nút Push |
  |---|---|---|
  | **Máy sync**: có `client_id`, `docsync.json` **không** có `"push": "ci"` (dự án không có runner) | **Sync**: lấy version mới từ SharePoint vào mirror trên máy (`docs sync`) | **Push (n)** hiện cạnh nút Sync khi mirror còn n commit chưa push; popover liệt kê các commit sẽ push và hỏi lại trước khi push |
  | **Máy chỉ đọc**: `docsync.json` có `"push": "ci"` (runner GitLab là máy sync), hoặc không có `client_id` (máy team) | **Lấy bản mới**: kéo các version runner đã sync từ mirror chung về máy (`docs pull`); không đọc SharePoint, không tạo version | Không bao giờ hiện |

  - Máy chỉ đọc: tooltip của nút ghi "Lấy các version runner đã sync từ GitLab về máy này"; popover có một dòng chữ `--muted` dưới log: "Runner GitLab tự sync theo lịch. Nút này chỉ lấy về những gì runner đã sync." Không hiện giờ runner chạy lần cuối, vì git không ghi lại giờ đó (ngày của commit là ngày của version).
  - Kết quả: "Xong: N version mới" (đếm version, không đếm commit ghi chép của tool), hoặc "Xong: không có version mới". Lỗi (không kết nối được GitLab, mirror lệch với bản chung) hiện màu `--fail`, log ở dưới.

## 5. Chữ và chi tiết

- Font Segoe UI (như Office), dự phòng font hệ thống. 13px. Tiêu đề 15px/600.
- Bo góc 4px (Office dùng góc vuông hoặc bo rất nhẹ). Không đổ bóng, trừ tooltip và menu nổi (danh sách sheet).
- Giao diện tối chỉ đổi phần khung. Lưới tài liệu luôn nền trắng như Excel.
- Logo của tool: `docsync/assets/icon.svg` (ô vuông bo góc xanh `#107C41`, hình chữ V trắng, dấu ✓). Dùng ở header (28px) và favicon. Bản PNG các cỡ (16–1024) nằm ở `docsync/assets/logo/` cho icon plugin/app. Không đổi màu, không vẽ lại logo.
  - Trên header xanh, ô logo trùng màu nền nên có thêm một viền mảnh trắng 35% (cùng họ với vạch ngăn `rgba(255,255,255,.3)` của header) để thấy được hình ô vuông. Logo trên nền sáng thì không cần viền.

# vuong-design: Figma làm đầu vào (phần 1: đọc màn Figma → ds) — thiết kế

Ngày: 2026-12-02. Nguồn: hội thoại với người dùng cùng ngày, sau buổi họp với một designer dùng Figma Console MCP. Người dùng chọn cách A ("AI viết bản mô tả màn, plugin dựng và kiểm") và thứ tự 5 phần (mục 1.2). Tài liệu này là **phần 1**; các phần sau có thiết kế riêng.

## 1. Vì sao

### 1.1 Ý người dùng

HTML hay Figma chỉ là **một loại đầu vào**. Flow không đổi:

```
Hiện tại : vẽ màn mẫu HTML  → OK → ds/component → vẽ các màn còn lại bằng HTML → dựng Figma
Mới      : vẽ màn mẫu Figma → OK → ds/component → vẽ các màn còn lại thẳng trong Figma
```

HTML chỉ là thiết kế ban đầu, không đi suốt dự án. Đây không phải "đọc ngược Figma về HTML": Figma đứng ở đúng vị trí HTML đang đứng. Designer làm dự án lớn thường bắt đầu thẳng trong Figma; khi cần màn mới hay sửa một element, plugin phải dùng luôn cái file đang có (component, variant, variable, text style).

Màn mẫu trong Figma đến từ một trong hai nguồn (người dùng làm rõ 2026-12-02):
- **Designer vẽ tay** trong Figma. Phần 1 đọc chúng.
- **Plugin vẽ từ spec đã thống nhất**, như `spec-to-html` vẽ màn mẫu HTML hôm nay, nhưng ra thẳng Figma. Đây là việc của phần 2 (bộ dựng); màn vẽ ra rồi cũng đi qua reader của phần 1 như màn vẽ tay, nên sau bước mẫu hai nguồn đi chung một đường.

### 1.2 Năm phần, theo thứ tự người dùng duyệt

1. **(Tài liệu này)** Định dạng mô tả màn + bộ đọc màn Figma → ds/component/ids chạy được từ đó.
2. Bộ dựng + lint + check cho đường Figma: AI vẽ màn mẫu (từ spec đã thống nhất) và các màn còn lại thẳng trong Figma.
3. Job sửa: tạo màn mới từ màn có sẵn, sửa một element, dùng cái file đang có.
4. Chế độ thư viện: ds/component ở một file thư viện publish riêng, hoặc để trong file (người dùng: "làm rồi test và review tiếp sau").
5. Checklist trạng thái tham khảo từ ds của thư viện khác (Ant Design…) để **tự làm bộ riêng**, không dùng component của họ; làm khéo để không bó sáng tạo của AI.

## 2. Mục tiêu / không làm / phản mục tiêu

- **Mục tiêu**
  - `vd-project.json` nhận nguồn Figma thay cho `html`: một file, một page, danh sách màn (frame cấp trên cùng).
  - Một job đọc qua bridge (và courier, như `figma.mjs`) cho ra **đúng hai thứ HTML capture đang cho ra**: `ir.json` và `spec-<id>.json`, cộng ảnh màn. Từ đó inventory → normalize → câu hỏi → duyệt → tokens → components → states → ids chạy **không sửa logic**.
  - Định dạng mô tả màn của phần 2–3 (AI viết) chính là cặp IR + spec này ở dạng gọn; phần 1 chốt nó.
- **Không làm (ở phần 1)**
  - Ghi gì vào file Figma (phần 1 chỉ đọc).
  - Dựng màn, sửa màn, chế độ thư viện, checklist trạng thái (phần 2–5).
  - Đọc prototype / interaction, nhiều page cùng lúc, variable mode ngoài cái đang có `themes` lo.
- **Phản mục tiêu** (thất bại dù chạy được)
  - Phụ thuộc Figma Console MCP hay plugin ngoài; dữ liệu rời máy ngoài hai đường đang có (bridge cục bộ, Figma MCP chính hãng).
  - Đổ cả cây node vào ngữ cảnh model: model chỉ đọc stdout và file nhỏ như hiện nay.
  - Rẽ nhánh logic ds/component riêng cho Figma: chỉ thêm một reader, phần còn lại dùng chung.
  - Đường HTML hiện nay chạy khác đi hay chậm đi.

## 3. Hiện trạng (khảo sát mã 2026-12-02)

| Bước | Đọc gì | Chạy được từ spec Figma? |
|---|---|---|
| apply-norm, tokens, states, figma-encode/plan | spec, entries, tokens; encode lấy thêm `W`, `svgDefs` từ ir.json | Có |
| inventory | spec + IR: `tag`, `cls`, `tok`, `rel`, `rA`/`rB`, `ins`, `gp`, `flex`, font gốc; screen `vars`, `fontSubs`, `svgDefs` | Cần IR giả |
| normalize | inventory + rules (vài luật dùng `sizes` A/B) | Qua inventory |
| coverage | IR: `tag`, `role`, `rA`, `cls`, `kind`, `icon.ref`, `alt`; screen `W`, `vars`, `darkMode` | Cần IR giả |
| components, cmp.mjs | IR `tag` + `cls`, `kind`; ir.json cho screens, svgDefs | Cần IR giả |
| ids, ids-infer | cây IR: `kind`, `tag`, `cls`, text, icon ref, paint, số con; ledger khoá theo IR path | Cần IR giả |
| verify, settleHug (ds) | render Chromium của HTML nguồn và proxy | Không áp dụng |
| figma check | chạy lại capture HTML nguồn + so spec | Phần 2 làm lại |
| project-file, next.mjs, gates | `html` bắt buộc; độ cũ theo mtime của HTML | Phải sửa |

`sample.mjs` đọc Figma hiện chỉ lấy thống kê (histogram màu, cỡ chữ…), không giữ cây, sizing hay tên layer: không tái dùng được làm reader, chỉ tái dùng đường bridge/courier và cách chụp ảnh.

## 4. Thiết kế

### 4.1 Nguồn trong `vd-project.json`

```json
{ "source": { "kind": "figma", "file": "<tên file Figma>", "link": "<link file>", "page": "<tên page>",
              "screens": ["<tên frame>", "..."] },
  "out": "build/vd-ds", "components": "vd-components.json", "figma": { ... } }
```

- `html` và `source` loại trừ nhau; project cũ chỉ có `html` chạy như hiện nay (`source` vắng = HTML).
- `screens` vắng = mọi frame cấp trên cùng của page có kích thước màn (bộ lọc ứng viên của `sample-figma.mjs`).
- Link bắt buộc như ở UI sample (file key làm ID, cần cho courier); tên file để bridge nhắm đúng file như `serve --file`.

### 4.2 Job đọc (`core/figma-read.mjs`, chạy trong Figma)

Mỗi màn một job (màn lớn không chặn màn khác; job quá hạn thời gian thì tách như `sample.mjs`). Job đi cây frame và trả JSON gọn:

- Mỗi node: id Figma, tên layer, loại (FRAME/GROUP/TEXT/VECTOR/INSTANCE/RECTANGLE/ELLIPSE…), visible, box tương đối cha, `layoutMode`, padding, `itemSpacing`, `counterAxisSpacing`, wrap, align, `layoutSizingHorizontal/Vertical`, `layoutPositioning`, constraints, min/max, clip, fills, strokes (từng cạnh), radius (từng góc), effects, opacity, blend, rotation.
- Biến gắn vào từng thuộc tính (`boundVariables` → tên variable), text style / effect style gắn vào.
- Text: `getStyledTextSegments` (font, cỡ, weight, line-height, letter-spacing, decoration, case, fill, style gắn).
- Instance: tên component chính, tên component set, giá trị variant / property.
- Vector / icon: SVG (`exportAsync SVG_STRING`), khử trùng theo hash nội dung; ảnh: bytes theo image hash, ghi ra file.
- Theo file: variable cục bộ (collection, mode, giá trị), text style, effect style.
- Ảnh màn: `exportAsync` PNG scale 2 như `--shots` hiện nay.

### 4.3 Chuyển sang IR + spec (`core/figma-source.mjs`, thuần Node, không model)

**Spec** dựng thẳng từ thuộc tính Figma, cùng hình dạng SNode (`infer.mjs:6-15`), gốc có `model: 'figma'`. Không suy luận layout như HTML: Figma đã nói sẵn auto layout và FILL/HUG/FIXED. Màu ghi dạng `rgb(...)`, radius / border / shadow cùng dạng chuỗi CSS mà spec HTML đang dùng, để encode và inventory đọc như cũ.

**IR giả** cho các bước đang đọc IR:

| Trường IR | Lấy từ Figma |
|---|---|
| `tag` | từ loại node + vai trò: instance / tên có dạng điều khiển → `button`, `input`, `select`, `textarea`; text → `span`; ảnh → `img`; vector → `svg`; còn lại `div` |
| `cls` | tên layer chuẩn hoá thành class (`Button / Primary` → `button primary`); tên mặc định của Figma (`Frame 12`, `Rectangle 3`, `Group 5`) → không class (khối trần, như HTML không class); instance → tên component set + tên variant |
| lớp trạng thái | variant property kiểu `State=Disabled` → class `is-disabled`, theo bảng ánh xạ của `states.mjs` |
| `tok`, screen `vars` | tên variable gắn vào thuộc tính (thay cho tên biến CSS); giá trị variable theo mode mặc định |
| `rA` = `rB` | box Figma; chỉ một độ rộng. Đánh dấu `oneWidth` để luật nào cần so A/B thì bỏ qua thay vì đoán |
| `kind`, `icon.ref`, `alt`, `svgDefs` | từ loại node, hash SVG, tên layer |
| `fontSubs`, `fontsRendered` | rỗng / đúng font Figma (Figma không thay font) |
| `darkMode` | collection có mode thứ hai → như `themes` |
| `W` | độ rộng frame màn (A); B = A |

Path node (`n.0.5`) dựng theo thứ tự con như HTML; `ir.json` giữ thêm id Figma của từng node để ids và phần 3 bám vào khi designer sửa làm lệch path.

### 4.4 ds khi nguồn là Figma

- `ds.mjs --project` thấy `source.kind = figma` thì bỏ capture, đọc `ir.json` + spec từ job đọc (lưu ở `<out>/source/`).
- Lớp verify bằng Chromium (proxy, settleHug, crop) **không áp dụng**: nguồn đã là Figma, không có gì để mô phỏng. Báo cáo ghi rõ "nguồn Figma: không verify bằng trình duyệt" thay vì để trống. Kích thước HUG sau normalize để Figma tự tính lúc dựng; phần 2 check đọc lại.
- Ảnh màn và crop "trước / sau" của trang ds lấy từ ảnh Figma.
- Câu hỏi, trang duyệt, tokens, components (chooser), states, ids giữ nguyên giao diện.

### 4.5 `next.mjs` và độ cũ

- Bước `html` thành bước `source`: HTML thì như cũ; Figma thì "đã đọc chưa" (`<out>/source/read.json` có hash nội dung từng màn).
- Figma không có mtime: mỗi lần `next` không tự đọc Figma (tốn bridge). Người dùng / skill gọi `read` lại khi đã sửa Figma; lần đọc mới so hash từng màn với lần trước và báo màn nào đổi, rồi các bước sau thấy `read.json` mới hơn `report.json` thì cũ như hiện nay.

### 4.6 Đường gửi

Hai đường như `figma.mjs`: bridge (mặc định, không tốn token model) và courier qua carrier (script tải lên, kết quả dài về dạng PNG). Số đo của cả hai ghi vào README khi làm xong (quy tắc: so sánh kèm số đo thật).

## 5. Cách làm đã cân nhắc

1. **(Chọn) Reader sinh IR giả + spec, dùng lại toàn bộ ds.** Ít đụng mã đang chạy, đường HTML không đổi. Đổi lại: IR giả phải đủ tốt (đặc biệt `cls` từ tên layer), và luật cần hai độ rộng bị bỏ qua.
2. **Viết lại inventory / components / ids đọc thẳng spec + định danh mới.** Sạch hơn về lâu dài, nhưng sửa phần lõi đã kiểm bằng corpus và mutation; rủi ro làm hỏng đường HTML.
3. **Xuất Figma ra HTML rồi chạy đường cũ.** Dùng lại cả verify, nhưng trái ý người dùng (không đi qua HTML) và mất auto layout gốc của Figma.

Cách A ("AI viết bản mô tả màn, plugin dựng và kiểm") người dùng chọn ở mức cả 5 phần; cách 1 ở trên là lựa chọn bên trong phần 1, người viết đề xuất.

## 6. Ràng buộc

- Node ≥ 18, ESM, `node:test`, không thêm dependency; Figma chỉ qua bridge và Figma MCP chính hãng.
- Job đọc không ghi gì vào file Figma.
- Không ghi tên khách vào repo; test sạch lỗi; số đo thật cho mọi so sánh; fixture Figma trong test là file tự tạo, không lấy từ dự án khách.
- `README.md` cập nhật cùng thay đổi.

## 7. Người viết tự chốt

- Mỗi màn một job đọc (thay vì một job cả page): lỗi hay quá hạn chỉ mất một màn.
- Tên mặc định của Figma coi như không class; tên do người đặt dùng làm class. Màn của designer đặt tên lộn xộn vẫn chạy, chỉ ra nhiều khối trần hơn; trang chọn component hiện có cho người dùng đặt tên những khối đó.
- `rA = rB` cộng cờ `oneWidth` thay vì đoán độ rộng thứ hai.
- `ir.json` giữ id Figma từng node, chưa dùng ở phần 1 ngoài ids.
- **Thuộc tính SNode chưa chở được.** Encode hiện đã chở gradient, radius từng góc, viền từng cạnh, opacity, transform, ảnh nền: đọc vào đúng các trường đó. GROUP thành frame không auto layout (con ở `abs`). Thứ không có chỗ (mask, boolean, blend khác normal, nhiều lớp fill đặc chồng nhau…) thành ảnh raster của node đó, gắn cờ và liệt kê trong báo cáo, như đường HTML làm với filter / canvas. Không mở rộng SNode ở phần 1.
- **Component / instance có sẵn trong file là component chính thức** (đúng ý "dùng luôn cái file đang có"): reader ghi chúng vào phần khai báo như `vd-components.json` (tên = component set, trục variant = property của Figma) và chooser chỉ hỏi những khối không phải instance. Instance là khối kín: chỉ đọc override chữ / ảnh / variant, không dò lại cấu trúc bên trong. Instance mà component chính ở thư viện ngoài file: vẫn đọc tên và variant (`getMainComponentAsync` trả cả component remote), đánh dấu `library`; dựng lại từ thư viện là việc của phần 4.
- **Variable / text style / effect style có sẵn là token chính thức**: giá trị đã gắn variable đi vào normalize như giá trị CSS có tên biến hiện nay (đã có tên thì không bị gộp nếu không có câu trả lời, luật R79), tên giữ nguyên theo collection của Figma. Giá trị thô chưa gắn đi như giá trị thô của HTML, kèm đề xuất variable gần nhất. Không rẽ nhánh normalize: chỉ là reader điền `tok` đúng.
- **Tiêu chí xong (nghiệm thu):** (a) test `node:test` cho `figma-source.mjs` trên JSON đọc sẵn (không cần Figma); (b) một vòng thật: dựng `templates/starter.html` sang một file Figma thử của người dùng bằng `figma.mjs` hiện có, đọc lại bằng reader, chạy ds → components → ids và so với kết quả đường HTML: cùng số màn, token màu / chữ / khoảng cách khớp, component cùng tên và variant; lệch phải giải thích được (vd. `oneWidth`). Ghi số đo (thời gian đọc, KB) vào README.
- **`next.mjs` với nguồn Figma ở phần 1:** dừng sau ids với dòng "phần dựng / sửa thẳng trong Figma chưa có (phần 2)"; `figma.mjs plan/serve/check` bị chặn cho nguồn Figma (dựng lại màn đã có trong Figma là vô nghĩa), `export.mjs` chuyển sang phần 2 (người dùng đồng ý 2026-12-02): export cần ID đã ghi vào node trong Figma, mà phần 1 chỉ đọc. Gate nào đòi verify bằng trình duyệt thì ghi "không áp dụng (nguồn Figma)", không chặn người dùng.

## 8. Người dùng đã chốt

- **Frame không auto layout** (2026-12-02, chọn a): giữ con ở vị trí tuyệt đối, không suy luận hình học; báo cáo liệt kê các frame đó và nói chúng không cho token khoảng cách. Màn do AI vẽ ở phần 2 luôn có auto layout.

## 9. Kiểm chứng

Cùng tinh thần đường HTML: máy kiểm, không tin vào việc "trông có vẻ đúng".

- **Đọc đúng (phần 1), vòng khép kín.** Màn dựng từ HTML bằng `figma.mjs` đã được `check` xác nhận từng node, nên file Figma đó là đáp án biết trước. Reader đọc lại file và so **từng trường** spec đọc được với `spec-norm` đã dùng để dựng (cấu trúc, sizing, auto layout, màu, chữ, token gắn). Lệch nào cũng phải có lý do ghi sẵn (vd. `oneWidth`), không thì test fail.
- **Test không cần Figma.** JSON đọc sẵn lưu làm fixture; `figma-source.mjs` chạy trên đó ra cùng byte mỗi lần.
- **Kiểm cái kiểm (mutation).** Cài lỗi biết trước vào JSON đọc (đổi một màu, bỏ auto layout, đổi tên layer, gỡ variable) và đòi reader / ds báo đúng chỗ, như `--mutate` hiện nay.
- **Phần 2 (thiết kế riêng, hướng đã định):** trước khi dựng, lint bản mô tả theo danh mục của file (token, component, variant có thật; không giá trị cứng); sau khi dựng, đọc lại bằng reader của phần 1 và so với bản mô tả; kiểm thêm chữ tràn hộp, node lọt ra ngoài frame; ảnh màn cho người dùng duyệt phần nhìn. Phần 3: đọc trước và sau khi sửa, chỉ các node được nhắm mới được đổi.
- **Máy không kiểm được:** đẹp hay không, hợp ý hay không. Phần đó vẫn do người dùng duyệt trên ảnh màn.

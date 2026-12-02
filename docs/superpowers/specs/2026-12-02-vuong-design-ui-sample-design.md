# vuong-design: UI mẫu làm nguồn tham khảo cho spec-to-html — thiết kế

Ngày: 2026-12-02. Nguồn: hội thoại với người dùng cùng ngày (chọn cách 3 "script đo, model cảm"; đồng ý 3 đề xuất: mẫu chính / mẫu phụ, mẫu đứng trên `DESIGN.md` trừ nguyên tắc 3–6, hỏi ở đầu `spec-to-html`), và lượt đo thử trên file Figma `vuong-travel` (mục 6).

## 1. Vì sao

`spec-to-html` hiện tự nghĩ hướng thiết kế từ `DESIGN.md` khi không có `tokens.css`. Người dùng muốn đầu vào phong phú hơn: sau khi spec đã rõ, plugin hỏi người dùng có UI mẫu nào không; có thì đọc mẫu, đúc kết **giao diện** (ý tưởng thiết kế, màu, chữ, khoảng cách, bo góc, bóng), rồi điều chỉnh cho khớp spec. Mẫu có thể là file Figma, file HTML, thư mục code, file zip — nhiều loại, plugin tự xoay xở.

## 2. Mục tiêu / không làm / phản mục tiêu

- **Mục tiêu**
  - Một bước hỏi mẫu ở đầu `spec-to-html`; không có mẫu thì chạy như hiện nay.
  - Đọc được: Figma (link hoặc file đang mở), file `.html`, thư mục code, file `.zip` chứa các loại trên. Ảnh chụp màn hình rời (`.png`, `.jpg`) cũng nhận, chỉ để xem (đề xuất của người viết: rẻ và hay gặp).
  - Mỗi mẫu cho ra cùng một dạng kết quả: thống kê style đo được + vài ảnh đại diện. Model đọc hai thứ đó để viết câu hướng thiết kế và bảng tokens ở bước 1.
  - Mọi bước sau giữ nguyên: người dùng vẫn duyệt tokens, vẫn có màn pilot, vẫn lint / layout như cũ.
- **Không làm**
  - Lấy bố cục, component hay cả màn từ mẫu (chỉ lấy giao diện). Việc plugin dùng thêm component nào là quyết định riêng của plugin, không thuộc bước này.
  - Chuẩn hoá HTML bên ngoài thành vd-html (vẫn là bước sau như skill đang ghi).
  - Chuyển được mọi style: thứ PROFILE.md không chở được (filter, backdrop-filter, transform, font không có trong Figma…) chỉ cần ghi đã thay bằng gì.
- **Phản mục tiêu** (thất bại dù chạy được)
  - Phụ thuộc plugin hay công cụ ngoài: mọi reader nằm trong vuong-design; không gọi vuong-intake hay plugin khác (có thể đọc đầu ra của chúng nếu người dùng đưa, không bắt cài).
  - Gửi dữ liệu mẫu ra ngoài máy, hay chạy build của mẫu (npm install, build script). JS trong trang mẫu chỉ chạy trong Chromium với mạng bị chặn trừ danh sách cho phép (mục 3.2).
  - Đọc chậm như bước gửi Figma hiện nay, hay đổ cả cây node / HTML của mẫu vào ngữ cảnh model.
  - Ghi tên khách (tên file, tên dự án trong mẫu) vào repo hay vào ID.

## 3. Thiết kế (người dùng đã duyệt hướng)

### 3.1 Vị trí trong skill

`skills/spec-to-html/SKILL.md` thêm bước 0 trước bước 1 (Tokens):

- Hỏi người dùng: có UI mẫu không; có thì đường dẫn / link, và mẫu nào là **mẫu chính**. Một mẫu thì đó là mẫu chính; nhiều mẫu mà người dùng không chỉ thì hỏi.
- Không có mẫu → bước 1 như hiện nay.
- `tokens.css` đã có → tokens.css thắng như quy tắc hiện tại; mẫu chỉ góp vào câu hướng thiết kế (đề xuất của người viết: giữ đúng quy tắc "không tự đặt token khi đã có tokens.css").

### 3.2 Script đọc mẫu: `core/sample.mjs`

Một CLI, chạy cục bộ, không model:

```
node core/sample.mjs --out <dir> --main <nguồn> [--extra <nguồn>]... [--figma-file <tên>] [--route bridge|courier]
```

`<nguồn>`: đường dẫn file / thư mục, hoặc link Figma. Loại nguồn đoán từ đuôi file / nội dung / dạng link. Mỗi nguồn có ID = 8 ký tự đầu SHA-1 của nội dung (thư mục: của danh sách file + nội dung; Figma: của file key), không lấy tên file.

Reader theo loại:

| Loại | Cách đọc | Thống kê | Ảnh |
|---|---|---|---|
| Figma | Script đọc chạy trong Figma (từ bản thử, mục 6), **một job chỉ đọc cho mọi page, giới hạn 8 s; page đọc dở không được cộng mà đọc lại riêng ở lượt 2** (bản thử cả file mất 8,2 s, sát giới hạn 10 s của Figma; sửa 2026-12-02 theo Task 10, đo: 6,7 s qua use_figma, cùng số với cách chia từng page), đặt `figma.skipInvisibleInstanceChildren = true` để bridge và courier cho cùng số. Đường chính: bridge (Figma Desktop, 0 token). Đường phụ: courier `use_figma` (bản web). Script trả về bản tóm tắt vài KB, không trả cây node. | có | chụp N màn đại diện (bridge: job `shot`; courier: `get_screenshot`). Màn đại diện: frame cấp trên cùng ở page không phải component, rộng ≥ 320 px, ưu tiên frame lớn; bản thử đã chọn nhầm frame ở page Components |
| `.html` | Mở bằng Playwright sẵn có (`core/browser.mjs`), đọc computed style mọi phần tử hiện, đếm như Figma | có | chụp trang ở 1–2 độ rộng |
| Thư mục code | Có file `.html` chạy tĩnh được → như `.html`. Không có → đọc tĩnh CSS / SCSS / file cấu hình theme (biến CSS, giá trị màu, font-family, cỡ chữ, radius, shadow) | có (đánh dấu `static`: là giá trị khai báo, không phải tần suất dùng) | không (trừ khi có HTML) |
| `.zip` | Giải nén bằng code trong plugin (`node:zlib` inflateRaw + đọc central directory), chặn zip-slip, giới hạn dung lượng / số file, vào `<out>/sample/<id>/src/`, rồi đọc phần bên trong theo bảng này | theo nội dung | theo nội dung |
| `.txt` (nội dung dán vào) | Không giả định định dạng: xét nội dung. Có HTML → tách thành từng trang (một hay nhiều trang, có hay không DOCTYPE, đoạn HTML rời được bọc lại; chú thích `<!-- tên -->` trước trang nếu có làm nhãn, như khi copy từ Stitch) rồi đọc như `.html`; giống CSS → đọc tĩnh như file theme; còn lại → tài liệu | có | có (khi có HTML) |
| Tài liệu design system (`.md`, vd. file Stitch xuất kèm) | Không đo; model đọc thẳng (văn bản nhỏ, đã là ý đồ thiết kế viết thành lời + bảng token). Khối YAML / bảng token trong đó được ưu tiên hơn số đo khi khớp nhau | — | — |
| `.png` / `.jpg` | Chép vào | không | có |
| Loại khác | Báo "chưa đọc được loại này", gợi ý xuất ra HTML hoặc ảnh chụp | — | — |

Render HTML của mẫu (đổi sau khi đo mẫu thật, mục 6): **bật JavaScript của trang** (mẫu kiểu Stitch dùng Tailwind CDN: tắt JS thì trang ra Times New Roman đen trắng, số đo vô dụng), **chặn mọi request ra mạng trừ danh sách cho phép**: `cdn.tailwindcss.com`, `fonts.googleapis.com`, `fonts.gstatic.com` (chỉ tải xuống, không gửi dữ liệu mẫu). Request bị chặn được liệt kê trong `notes` để người dùng biết thiếu gì. Không chạy build, không npm install. Font icon (Material Symbols / Icons…) không tính vào thống kê font và thang chữ.

### 3.3 Đầu ra chung

```
<out>/sample/
  sample.json              chỉ mục: [{ id, kind, role: main|extra, stats, shots[], notes[] }]
  <id>/stats.json          cùng một schema cho mọi loại
  <id>/shot-*.png          ảnh đại diện (≤ N mỗi nguồn)
```

`stats.json` (theo bản thử): màu nền / chữ / viền kèm số lần và tên biến nếu có; font; thang chữ (cỡ / line-height / độ đậm, đếm theo số ký tự); bo góc; gap; padding; bóng; độ rộng màn; số node; nguồn `measured` hay `static`. Mỗi bảng giữ top-N.

Stdout tối đa 15 dòng (như các script khác): mỗi nguồn một dòng (loại, role, số node, số ảnh, cảnh báo), cộng đường dẫn `sample.json`.

### 3.4 Bước 1 (Tokens) khi có mẫu

- Model đọc `sample.json`, `stats.json` của từng nguồn và ảnh của mẫu chính (ảnh mẫu phụ chỉ khi cần). Không đọc HTML / code của mẫu vào ngữ cảnh.
- Mẫu đóng vai design system / brand của project: đứng trên `DESIGN.md`. Nguyên tắc 3–6 của `DESIGN.md` (cái quan trọng rõ ràng, màu có nghĩa, nội dung trung thực, dễ đọc) vẫn áp dụng: ví dụ màu chữ mẫu không đủ tương phản thì chỉnh và ghi lý do.
- Bảng tokens (comment trên `:root`, như hiện nay) thêm cột **nguồn** cho từng token: lấy từ mẫu chính / mẫu phụ / tự thêm vì spec cần (vd. màu trạng thái lỗi mẫu không có).
- Ghi chú **lệch khỏi mẫu**: font không có trong Figma → font thay (theo `core/font-map.mjs`); style PROFILE.md cấm → thay bằng gì; chỗ mẫu chính và mẫu phụ mâu thuẫn → chọn bên nào (mẫu chính mặc định thắng).
- Mẫu có cả bộ màu tối (vd. token `dark` trong file design system): ghi lại trong bảng tokens; trang tối là việc của `themes` trong `vd-project.json` như hiện nay, không làm trong bước này.
- Sau đó như cũ: màn pilot, người dùng duyệt hướng, viết các màn còn lại, lint, layout. Ghi chú bàn giao (DESIGN.md mục 7) nói thêm đã tham khảo mẫu nào.

### 3.5 Các điểm người viết đã chốt (sau lượt reviewer đọc)

- **Thư mục ra**: như các đầu ra khác của plugin, trong `build/` của project (mặc định `build/vd-sample`). Bước 0 nhắc người dùng `build/` chứa tài liệu mẫu, không commit.
- **Nhớ lựa chọn**: `sample.json` ghi các nguồn, role và hash nội dung. Lần chạy `spec-to-html` sau (spec đổi) thấy `sample.json` thì hỏi "dùng lại mẫu cũ?" thay vì hỏi lại từ đầu; nguồn nào đổi hash thì đọc lại nguồn đó. Ghi chú bàn giao nêu mẫu đã dùng.
- **Figma luôn xin link** (cả khi đi bridge): link cho file key làm ID và cho đường courier; plugin phát triển không đọc được file key. Tên file chỉ dùng để bridge nhắm đúng cửa sổ, như `figma.mjs serve --file`.
- **Courier có ngay bản đầu** (người dùng muốn đọc Figma qua Figma MCP): tách như `figma.mjs` — `sample.mjs` ghi job `.js` (một job chung, page đọc dở thành job riêng ở lượt 2), chỉ đọc, không dùng carrier, courier gửi và lưu kết quả nguyên văn, `sample.mjs --ingest` đọc lại. Agent `vd-figma-courier` được mở rộng để nhận file job do `sample.mjs` ghi (kèm hash như hiện nay). Ảnh qua `get_screenshot`, model lưu PNG.
- Model đọc ảnh / số liệu, và Figma MCP chính hãng, không tính là "ra ngoài máy".
- Chạy từ một plan không có người để hỏi: dùng mẫu plan nêu; không nêu thì bỏ bước 0.
- File cấu hình theme dạng JS (vd. tailwind config) chỉ đọc như văn bản, không bao giờ chạy.

## 4. Ràng buộc

- Như mọi kế hoạch vuong-design: Node ≥ 18, ESM, `node:test`, không thêm dependency (zip đọc bằng `node:zlib`; Playwright tìm như `lint.mjs` / `layout.mjs`, không cài vào project người dùng).
- Plugin tự đứng độc lập; Figma chỉ qua hai đường đang có (bridge cục bộ, Figma MCP chính hãng).
- Dữ liệu mẫu ở lại máy; không ghi tên khách vào repo; test sạch lỗi; so sánh nào cũng kèm số đo thật.

## 5. Cách làm đã cân nhắc

1. **Model tự xem** (render / chụp, model nhìn ảnh + đọc CSS). Linh hoạt nhất, nhưng tốn token, mỗi lần một khác, "màu chính" là cảm tính.
2. **Script đo hết, model chỉ chép.** Lặp lại được, nhưng chỉ ra con số, mất "ý tưởng thiết kế" mà người dùng coi là quan trọng nhất.
3. **(Chọn) Script đo, model cảm.** Số đo giữ tokens bám mẫu, ảnh giữ ý tưởng; không thêm phụ thuộc. Người dùng chọn 2026-12-02.

## 6. Số đo đã có (bản thử 2026-12-02, file Figma `vuong-travel`, 90 frame cấp trên cùng)

| | Bridge | Courier (agent Sonnet, `use_figma`) |
|---|---|---|
| Job thống kê (gửi + nhận + ghi file) | 15 s (Figma 8,2 s, 14.690 node) | 28,8 s (Figma 4,8 s, 13.567 node) |
| Cả lượt | 21 s, gồm 3 ảnh (0,5–1,4 s mỗi ảnh) | 41,4 s gồm nạp skill + mở session, chưa gồm ảnh |
| Kết quả | 3,8 KB | 3,8 KB |
| Token model | 0 | 72k (agent, phần lớn input) |

Số node lệch vì `use_figma` bỏ qua con ẩn trong instance; giá trị đứng đầu mọi bảng giống nhau. Thống kê bắt đúng hướng file: Be Vietnam Pro; màu chính `#ef6a4c`; chữ `#2a211c` / `#7a6e66`; bo góc 9999 / 12 / 16; khoảng cách 4 / 8 / 12 / 16; thang chữ 12/16, 14/20, 18/24, 24/32; bóng nhẹ. Script thử: `stats.js`, `run-bridge.mjs` (scratchpad của phiên, không vào repo).

**HTML / zip / txt** (2026-12-02, mẫu người dùng đưa: một zip Stitch 15,6 KB gồm 1 file design system `.md` 9,3 KB + 2 `code.html`; một `.txt` 55 KB chứa đúng 2 trang đó nối nhau; Chromium cục bộ):

| Trang | JS | Thời gian (mở + đo) | Kết quả |
|---|---|---|---|
| mobile, 390 px | tắt, chặn mạng | 2,6 s | vô dụng: Times New Roman, chữ đen, link xanh mặc định |
| mobile, 390 px | bật, chỉ cho 3 host trên | 2,5 s | đúng: Be Vietnam Pro / Plus Jakarta Sans / Fira Code; chữ `#444653` / `#1A1B22`; primary `#00288E`; bo 9999 / 20; gap 4 / 8 / 12 / 16; thang 12/16, 14/20, 26/32 |
| web, 1280 px | bật | 2,4 s | như trên, thêm 40/48, 18/24 |
| `.txt` phần 1, 390 px | bật | 2,2 s | trùng số đo với mobile trong zip |

Phát hiện: font icon Material Symbols lọt vào thống kê font (154 ký tự) → phải loại; file `.md` design system trong zip chứa sẵn hướng thiết kế bằng lời và token YAML (light + dark) — nguồn tốt nhất khi có. Chưa đo: thư mục code không có HTML (đọc tĩnh).

## 7. Để lại cho người làm

- Cách tìm file vào (entry) trong thư mục code và trong zip; danh sách file cấu hình theme được đọc tĩnh.
- Ngưỡng: N ảnh mỗi nguồn, top-N mỗi bảng, giới hạn zip, độ rộng chụp HTML, cách chia job Figma khi một page vẫn quá 10 s.
- Gộp số đo Figma / HTML về một schema (vd. màu có alpha, line-height %/auto).
- Test: mỗi reader một bộ mẫu nhỏ tự tạo trong `test/` (không dùng mẫu của khách); zip-slip; nguồn không đọc được.
- Ghi README (mục mới) và bump version plugin.

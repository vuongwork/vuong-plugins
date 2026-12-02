# vuong-design kế hoạch 9: UI mẫu làm nguồn tham khảo cho spec-to-html

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trước bước Tokens của `spec-to-html`, plugin hỏi người dùng có UI mẫu không; có thì `core/sample.mjs` đọc mẫu (Figma, `.html`, `.txt` chứa HTML, thư mục code, `.zip`, tài liệu design system `.md`, ảnh) thành số đo style + ảnh đại diện, để model viết hướng thiết kế và bảng tokens bám mẫu.

**Architecture:** Mỗi loại nguồn một reader nhỏ; mọi reader trả về cùng một schema thống kê (`core/sample-stats.mjs`). `core/sample.mjs` là CLI duy nhất: mở rộng nguồn (zip → file, thư mục → trang / file theme), gọi reader, ghi `<out>/sample/`. Figma đi bridge (một lượt, 0 token) hoặc courier (các vòng job `.js` → `vd-figma-courier` → `--ingest`). Skill `spec-to-html` thêm bước 0 và đổi bước 1.

**Tech Stack:** Node ≥ 18, ESM `.mjs`, `node:test`, `node:zlib`, Playwright ngoài qua `VD_PLAYWRIGHT_FROM` (máy này: `VD_PLAYWRIGHT_FROM=/home/VUONGPQ/.npm/_npx/e41f203b7505f1fb`), không thêm thư viện.

**Spec:** `docs/superpowers/specs/2026-12-02-vuong-design-ui-sample-design.md` (đọc cùng kế hoạch này). Script thử đã đo: `/tmp/claude-1001/-mnt-winold-vuongpq-plugins-vuong-plugins-vuong-plugins/05f75ba5-d84b-4ab7-a45b-08d1cd0fad9c/scratchpad/figma-read-spike/stats.js` (Figma) và `.../scratchpad/html-spike/stats.mjs` (HTML) — tham khảo, không chép nguyên.

## Global Constraints

- Mã ở `plugins/vuong-design/core/`, test ở `plugins/vuong-design/test/`. Làm trong worktree riêng `.worktrees/ui-sample`, nhánh `feat/vuong-design-ui-sample` tách từ `feat/vuong-design-principles` (HEAD đã có 0.7.11). Thư mục làm việc chính đang có thay đổi chưa commit của một phiên khác (README, courier agent, `figma.mjs`, `figma-carrier.mjs`): không đụng tới; khi gộp về phải gộp tay README / courier agent. Node ≥ 18, ESM, `node:test`, không phụ thuộc npm.
- Plugin tự đứng độc lập: không gọi plugin khác (vuong-intake…); Figma chỉ qua bridge cục bộ (`core/figma-bridge.mjs`) hoặc Figma MCP chính hãng.
- Mạng khi render mẫu: JS của trang bật; chỉ cho phép `cdn.tailwindcss.com`, `fonts.googleapis.com`, `fonts.gstatic.com`, `file:`, `data:`; mọi request khác bị chặn và ghi vào `notes`. Không chạy build, không `npm install`, không chạy file cấu hình JS (chỉ đọc như văn bản).
- ID nguồn = 8 ký tự đầu SHA-1 của nội dung (file: byte; thư mục: danh sách đường dẫn tương đối + byte, sắp xếp; Figma: file key). Không bao giờ lấy tên file làm ID.
- Đầu ra mặc định `build/vd-sample`; stdout của `sample.mjs` tối đa 15 dòng; model không đọc HTML / code của mẫu vào ngữ cảnh.
- Fixture chỉ dùng dữ liệu tự tạo trong `test/` (màu, tên giả). Mẫu thật của người dùng (`stitch_health_tracker_ui_design.zip`, `code.txt` ở gốc repo, file Figma `vuong-travel`) chỉ dùng ở Task 8 để chạy thử, không chép vào repo, không commit hai file đó.
- Không ghi tên khách hay tên dự án thật: trước mỗi commit grep diff đã stage theo danh sách tên do người dùng giữ; phải rỗng.
- Commit: `feat(vuong-design): ...`, thân kết thúc bằng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Chromium và lệnh git trong worktree chạy ngoài sandbox.
- Trước mỗi commit: `cd plugins/vuong-design && VD_PLAYWRIGHT_FROM=... node --test test/*.test.mjs` ra 0 fail.
- Mỗi file mới có khối chú thích đầu file mô tả giao diện, như các file `core/` khác. README / SKILL.md / `plugin.json` (`0.8.0`) ở Task 8.

## Review Focus

1. **Zip có đường dẫn `../x` hoặc tuyệt đối, hoặc vượt giới hạn** → không ghi file nào ra ngoài thư mục đích, báo lỗi nêu tên mục; không giải nén dở. Test ở Task 2.
2. **Trang mẫu dùng Tailwind CDN mà máy offline / host bị chặn** → số đo ra font hệ thống; `notes` phải nêu host bị chặn / lỗi tải và stdout có dòng cảnh báo "styles may be missing", không im lặng. Test ở Task 4 (route giả lập lỗi).
3. **Kết quả courier bị gõ sai** (một ký tự đổi trong `page-NN.json`) → `--ingest` từ chối file đó (hash), nói gửi lại nguyên văn; không gộp số sai. Test ở Task 6.
4. **Thư mục code toàn `node_modules`** → bỏ qua `node_modules`, `.git`, `dist` không có HTML; không đọc hàng nghìn file; nguồn không có gì đọc được thì báo "nothing readable" chứ không ra stats rỗng như thật. Test ở Task 3 và Task 5.
5. **Chạy lại khi đã có `sample.json`** → không có `--main` thì in trạng thái từng nguồn (unchanged / changed / figma: không kiểm được) và không ghi đè; có `--main` thì đọc lại chỉ nguồn đổi hash. Test ở Task 7.

---

## Cấu trúc file

| File | Trách nhiệm |
|---|---|
| `core/sample-stats.mjs` (mới) | schema thống kê, chuẩn hoá màu / chữ, loại font icon, top-N, gộp |
| `core/sample-zip.mjs` (mới) | đọc zip bằng `node:zlib`, chặn zip-slip, giới hạn |
| `core/sample-sources.mjs` (mới) | đoán loại nguồn, link Figma, tách `.txt`, chọn file trong thư mục, ID |
| `core/sample-html.mjs` (mới) | render trang trong Chromium (JS bật, mạng theo danh sách), đếm computed style, chụp |
| `core/sample-static.mjs` (mới) | đọc tĩnh CSS / SCSS / LESS / file theme (tailwind config) thành thống kê `static` |
| `core/sample-figma.mjs` (mới) | payload đọc Figma (danh sách page, thống kê một page), chọn màn đại diện, kiểm hash, gộp |
| `core/sample.mjs` (mới) | CLI: điều phối, bridge / courier, `sample.json`, dùng lại, stdout |
| `agents/vd-figma-courier.md` (sửa) | nhận thêm file job của `sample.mjs` |
| `skills/spec-to-html/SKILL.md` (sửa) | bước 0, bước 1 khi có mẫu, ghi chú bàn giao |
| `README.md`, `.claude-plugin/plugin.json` (sửa) | mục "UI sample", version `0.8.0` |

---

### Task 1: Schema thống kê dùng chung

**Files:**
- Create: `core/sample-stats.mjs`
- Modify: `core/font-map.mjs` (thêm `isIconFont`), `core/capture.mjs:610` (dùng `isIconFont` từ font-map)
- Test: `test/sample-stats.test.mjs`

**Interfaces:**
- Consumes (đã có trong plugin, không viết lại — mỗi quy tắc một module): `parseColor`, `toHex` (`core/color.mjs:269`, `:297`; `toHex` đã ra `#rrggbb` hoặc `#rrggbbaa`); `styleWeight` (`core/figma-check.mjs:100`, `'SemiBold'` → `[600, false]`). Regex font icon đang nằm cục bộ ở `core/capture.mjs:610` → chuyển thành `isIconFont` export ở `core/font-map.mjs` và cho `capture.mjs` dùng lại.
- Produces:
  - `TOP_N = 16`
  - `newCounts() -> Counts` (đối tượng `{ textColor, fill, stroke, colorVar, font, type, tracking, radius, gap, pad, shadow, screenW }`, mỗi khoá là `Map<string, number>`; `nodes: 0`, `chars: 0`)
  - `bump(counts, key, value, weight = 1)`: bỏ qua `value` rỗng / null
  - `normColor(c, opacity = 1) -> string|null`: chuỗi CSS / hex qua `parseColor`, hoặc `{r,g,b}` 0..1 (Figma); nhân `opacity` vào alpha; alpha 0 hay không đọc được → `null`; còn lại `toHex(...)` chữ thường
  - `typeKey({ size, lineHeight, weight }) -> string`: `"14/20 600"`; size / lineHeight làm tròn tới 0,01 rồi bỏ số 0 thừa; lineHeight `'normal'` / Figma AUTO → `auto`; weight số hoặc chuỗi số giữ nguyên, tên kiểu Figma qua `styleWeight` (italic → hậu tố ` italic`)
  - `isIconFont(family) -> boolean` (ở `core/font-map.mjs`): đúng cho `Material Symbols *`, `Material Icons*`, `Font Awesome*`, `*Icons`, `bootstrap-icons`, `remixicon`, `Phosphor*`; bỏ ngoặc kép trước khi so
  - `toStats(counts, { source }) -> Stats`: `{ v: 1, source: 'measured'|'static', nodes, chars, <khoá>: [[value, n], ...] }` sắp giảm dần theo n, rồi theo value; mỗi bảng tối đa `TOP_N`; bảng rỗng bị bỏ
  - `mergeStats(list: Stats[]) -> Stats`: cộng dồn theo value (dùng cho nhiều page / nhiều trang), rồi cắt lại `TOP_N`

- [ ] **Step 1: Viết test hỏng** — `test/sample-stats.test.mjs`:
  - `normColor('rgb(0, 40, 142)') === '#00288e'`; `normColor('rgba(255,255,255,0.85)') === '#ffffffd9'`; `normColor({ r: 1, g: 1, b: 1 }, 0.5) === '#ffffff80'`; `normColor('rgba(0,0,0,0)') === null`; `normColor('#ABC') === '#aabbcc'`
  - `typeKey({ size: 14, lineHeight: 20, weight: 'SemiBold' }) === '14/20 600'`; `typeKey({ size: '13.3333px', lineHeight: 'normal', weight: '400' }) === '13.33/auto 400'`; `typeKey({ size: 12, lineHeight: 16, weight: 'Bold Italic' }) === '12/16 700 italic'`
  - `isIconFont('"Material Symbols Outlined"')` true; `isIconFont('Be Vietnam Pro')` false
  - `toStats`: 20 màu khác nhau → `fill.length === 16`, phần tử đầu có n lớn nhất; khoá không có dữ liệu không xuất hiện
  - `mergeStats([a, b])` cộng `['#ffffff', 3]` và `['#ffffff', 2]` thành `['#ffffff', 5]`; `nodes` cộng

- [ ] **Step 2: Chạy** `node --test test/sample-stats.test.mjs` → FAIL (module chưa có)
- [ ] **Step 3: Viết `core/sample-stats.mjs`** theo Interfaces
- [ ] **Step 4: Chạy lại** `node --test test/sample-stats.test.mjs test/capture*.test.mjs` → PASS (capture không đổi hành vi)
- [ ] **Step 5: Commit** `feat(vuong-design): sample stats schema`

### Task 2: Đọc zip an toàn

**Files:**
- Create: `core/sample-zip.mjs`
- Test: `test/sample-zip.test.mjs` (kèm hàm test `makeZip(entries)` tự viết trong file test: store + `deflateRawSync`, local header + central directory + EOCD)

**Interfaces:**
- Produces:
  - `ZIP_LIMITS = { maxFiles: 2000, maxBytes: 200 * 1024 * 1024 }`
  - `listZip(buf) -> [{ name, size, method, offset, isDir }]` (đọc EOCD, central directory; hỗ trợ method 0 và 8; khác → lỗi nêu tên mục)
  - `extractZip(zipPath, destDir, limits = ZIP_LIMITS) -> string[]` (đường dẫn tương đối đã ghi). Kiểm tra **toàn bộ** mục trước khi ghi bất cứ gì: tên tuyệt đối, chứa `..` sau chuẩn hoá, ký tự ổ đĩa, symlink (external attr `0o120000`) → `Error('zip entry not allowed: <name>')`; tổng kích thước / số file vượt → `Error('zip too large: ...')`. Bỏ qua `__MACOSX/` và `.DS_Store`. Tên UTF-8 (cờ bit 11) và CP437 đều đọc được.

- [ ] **Step 1: Viết test hỏng**: zip 2 file (một store, một deflate) → `extractZip` trả đúng 2 đường dẫn, nội dung giống; mục `../evil.txt` → throw `zip entry not allowed`, thư mục đích rỗng; `maxFiles: 1` với 2 file → throw `zip too large`, thư mục đích rỗng; `__MACOSX/a` bị bỏ; tên `t_ng_quan/code.html` tiếng Việt UTF-8 giữ nguyên
- [ ] **Step 2: Chạy** `node --test test/sample-zip.test.mjs` → FAIL
- [ ] **Step 3: Viết `core/sample-zip.mjs`**
- [ ] **Step 4: Chạy lại** → PASS
- [ ] **Step 5: Commit** `feat(vuong-design): read sample zips safely`

### Task 3: Nhận diện nguồn

**Files:**
- Create: `core/sample-sources.mjs`
- Test: `test/sample-sources.test.mjs`

**Interfaces:**
- Consumes: `extractZip` (Task 2)
- Produces:
  - `parseFigmaLink(s) -> { fileKey, nodeId|null } | null`: `figma.com/design/:key/...`, `/file/:key/...`, `/design/:key/branch/:branchKey/...` (dùng branchKey); `node-id=2-2248` → `2:2248`
  - `detectKind(src) -> 'figma'|'zip'|'dir'|'html'|'txt-html'|'txt-css'|'doc'|'image'|'unknown'`: link Figma; `.zip`; thư mục; `.html`/`.htm`; `.txt` (và file không đuôi) xét nội dung, không giả định một định dạng: có tài liệu HTML (`<!DOCTYPE html`, `<html`) → `txt-html`; không có nhưng giống CSS (có khối `selector { prop: value }` hoặc `:root`/`--x:`) → `txt-css` (đọc tĩnh như file theme); còn lại → `doc`; `.md`/`.markdown` → `doc`; `.png`/`.jpg`/`.jpeg`/`.webp` → `image`
  - `splitHtmlTxt(text) -> [{ label, html }]`: chấp nhận mọi cách dán: một trang hay nhiều trang nối nhau; mỗi trang bắt đầu ở `<!DOCTYPE` hoặc ở `<html` không có DOCTYPE đứng trước (không phân biệt hoa thường); chữ trước trang đầu, giữa các trang không thuộc trang nào bị bỏ; một đoạn HTML không có `<html>` (chỉ `<div>…`, `<style>`) → một trang, bọc `<!doctype html><html><body>…</body></html>`; `label` = chú thích `<!-- ... -->` ngay trước trang nếu có (trường hợp copy từ Stitch), không thì `page N`
  - `pickDirEntries(dir) -> { pages: string[], themeFiles: string[], docs: string[], images: string[] }`: duyệt đệ quy, bỏ `node_modules`, `.git`, `.next`, `coverage`, thư mục ẩn; `pages` = `.html` (ưu tiên `index.html`, rồi theo đường dẫn), tối đa 6; `themeFiles` = `.css`, `.scss`, `.less`, `tailwind.config.*`, `theme.*` (`.js`/`.ts`/`.json`), tối đa 40; `docs` = `.md` có chữ `design` hoặc `style` trong tên hoặc ≤ 50 KB ở thư mục gốc; `images` = ảnh ở thư mục gốc, tối đa 6. Duyệt dừng ở 5000 mục (ghi note)
  - `sourceId(kind, src) -> string` (8 ký tự hex, theo Global Constraints)
  - `expandSource(src, workDir) -> { id, kind, pages: [{ label, path }], themeFiles, docs, images, notes }`: zip giải nén vào `workDir/<id>/src/` rồi xử lý như thư mục; `txt-html` ghi từng phần ra `workDir/<id>/src/page-N.html`; `txt-css` vào `themeFiles`; `html` một trang; `doc` / `image` vào mảng tương ứng; `unknown` → `notes: ['cannot read this type yet: <ext>; export it as HTML or a screenshot']`

- [ ] **Step 1: Viết test hỏng**:
  - `parseFigmaLink('https://www.figma.com/design/AbCdEf0123456789xyZ/x?node-id=2-2248&t=a')` → `{ fileKey: 'AbCdEf0123456789xyZ', nodeId: '2:2248' }`; branch link dùng branchKey; `parseFigmaLink('https://example.com')` → `null`
  - `splitHtmlTxt('<!-- A — Mobile -->\n<!DOCTYPE html><html></html>\n\n<!-- B -->\n<!DOCTYPE html><html></html>')` → 2 phần, nhãn `A — Mobile`, `B`
  - một trang `<html><body>x</body></html>` không DOCTYPE, không chú thích → 1 phần, nhãn `page 1`; hai trang `<html>` nối nhau không DOCTYPE → 2 phần
  - chỉ `<div class="card">x</div><style>.card{color:red}</style>` → 1 phần, đã bọc `<html>`
  - `detectKind` một `.txt` chỉ có `:root{--c:#fff}` → `txt-css`; `.txt` văn xuôi → `doc`
  - `pickDirEntries` trên thư mục tạm có `node_modules/x/index.html`, `src/app.css`, `index.html`, `tailwind.config.js`, `design.md` → `pages: ['index.html']`, `themeFiles` gồm `src/app.css` và `tailwind.config.js`, không có gì trong `node_modules`
  - thư mục chỉ có `node_modules/` → mọi mảng rỗng
  - `sourceId` của hai bản copy cùng nội dung khác tên file → bằng nhau
  - `expandSource` trên zip tự tạo (`makeZip` chép từ Task 2 sang một helper `test/zip-helper.mjs` dùng chung) chứa `a/code.html` + `a/design.md` → 1 page, 1 doc
- [ ] **Step 2: Chạy** → FAIL
- [ ] **Step 3: Viết `core/sample-sources.mjs`**; chuyển `makeZip` của Task 2 sang `test/zip-helper.mjs`, sửa import trong `test/sample-zip.test.mjs`
- [ ] **Step 4: Chạy** `node --test test/sample-sources.test.mjs test/sample-zip.test.mjs` → PASS
- [ ] **Step 5: Commit** `feat(vuong-design): detect and expand UI sample sources`

### Task 4: Đo trang HTML trong Chromium

**Files:**
- Create: `core/sample-html.mjs`
- Test: `test/sample-html.test.mjs` (bỏ qua khi không có `VD_PLAYWRIGHT_FROM`, như `test/layout.test.mjs:12`)

**Interfaces:**
- Consumes: `newCounts`, `bump`, `normColor`, `typeKey`, `isIconFont`, `toStats`, `mergeStats` (Task 1); `launchBrowser` (`core/browser.mjs`)
- Produces:
  - `ALLOW_HOSTS = ['cdn.tailwindcss.com', 'fonts.googleapis.com', 'fonts.gstatic.com']`
  - `SAMPLE_WIDTHS = [390, 1280]`, `SHOT_MAX_H = 4000`
  - `measureHtml(browser, file, { widths = SAMPLE_WIDTHS, shotDir = null, shotName = 'page' } = {}) -> { stats: Stats, shots: string[], blocked: string[], failed: string[] }`: mỗi độ rộng một context (`javaScriptEnabled: true`, viewport `w × 900`), `route('**/*')` cho qua `file:`, `data:` và `https://<ALLOW_HOSTS>/`, còn lại `abort` và ghi host vào `blocked` (không trùng); request lỗi (`requestfailed`) ghi host vào `failed`; chờ `networkidle` tối đa 15 s rồi `document.fonts.ready`; đếm trong trang (phần tử có kích thước > 0 và không `visibility:hidden`): nền, viền (`top` color + width), bo góc (`border-top-left-radius`), gap / padding của phần tử flex / grid, `box-shadow`, chữ (chỉ text node con trực tiếp; trọng số = số ký tự; font = family đầu tiên, bỏ font icon); `screenW` = độ rộng; chụp `fullPage` cắt ở `SHOT_MAX_H` thành `<shotDir>/<shotName>-<w>.png`. Gộp các độ rộng bằng `mergeStats`, `source: 'measured'`.

- [ ] **Step 1: Viết test hỏng** (fixture tự tạo trong thư mục tạm):
  - trang có `<style>` dùng font `"Be Vietnam Pro"` cho chữ và `"Material Symbols Outlined"` cho một `<span>` → `stats.font` không có Material Symbols; `stats.fill` có `#00288e` (nền nút); `stats.radius` có `['9999px', n]`
  - trang có `<script>document.body.style.background='rgb(1,2,3)'</script>` → `stats.fill` có `#010203` (JS bật)
  - trang có `<link href="https://evil.example/x.css">` → `blocked` chứa `https://evil.example`
  - `shotDir` cho trước → 2 file `page-390.png`, `page-1280.png` tồn tại
- [ ] **Step 2: Chạy** `VD_PLAYWRIGHT_FROM=... node --test test/sample-html.test.mjs` (ngoài sandbox) → FAIL
- [ ] **Step 3: Viết `core/sample-html.mjs`**
- [ ] **Step 4: Chạy lại** → PASS
- [ ] **Step 5: Commit** `feat(vuong-design): measure UI sample pages in Chromium`

### Task 5: Đọc tĩnh file theme

**Files:**
- Create: `core/sample-static.mjs`
- Test: `test/sample-static.test.mjs`

**Interfaces:**
- Consumes: Task 1
- Produces: `readStaticTheme(files: string[], baseDir) -> Stats|null` (`source: 'static'`; `null` khi không đọc ra giá trị nào). Chỉ đọc văn bản, không `import` / `eval`. Bắt: biến CSS `--*:` có giá trị màu → `textColor`/`fill` không phân biệt được nên ghi vào `fill`, kèm tên biến vào `colorVar`; mọi literal màu `#hex` / `rgb()` / `hsl()` trong file CSS → `fill`; `font-family:` → `font` (bỏ font icon, font chung `sans-serif` …); `font-size:` + `line-height:` cùng một khối → `type`; `border-radius:` → `radius`; `gap:` / `padding:` → `gap` / `pad`; `box-shadow:` → `shadow`. Tailwind / theme JS: cặp `'tên': '#hex'` → `fill` + `colorVar`; `fontFamily` mảng → `font`; `fontSize: { k: ['14px', { lineHeight: '20px', fontWeight: '600' }] }` → `type`; `borderRadius` / `spacing` giá trị px → `radius` / `gap`. Trọng số mỗi lần gặp = 1.

- [ ] **Step 1: Viết test hỏng**: file `.css` có `:root{--color-primary:#00288E}` và `.btn{border-radius:9999px;font-family:"Be Vietnam Pro",sans-serif}` → `fill` có `#00288e`, `colorVar` có `--color-primary`, `radius` có `9999px`, `font` = `[['Be Vietnam Pro', 1]]`; file `tailwind.config.js` có đoạn `fontSize: { 'label-md': ['12px', { lineHeight: '16px', fontWeight: '600' }] }` → `type` có `12/16 600`; file chứa `process.exit(1)` vẫn chỉ được đọc (test vẫn chạy tiếp); danh sách rỗng → `null`
- [ ] **Step 2: Chạy** → FAIL
- [ ] **Step 3: Viết `core/sample-static.mjs`**
- [ ] **Step 4: Chạy lại** → PASS
- [ ] **Step 5: Commit** `feat(vuong-design): read UI sample theme files statically`

### Task 6: Đọc Figma

**Files:**
- Create: `core/sample-figma.mjs`
- Test: `test/sample-figma.test.mjs`

**Interfaces:**
- Consumes: Task 1; `SHOW_HIDDEN` không dùng — ở đây đặt `figma.skipInvisibleInstanceChildren = true` (node ẩn không tính vào style; bridge và courier ra cùng số, spec §6); `fnv` từ `core/figma-encode.mjs:794`
- Produces:
  - `pagesPayload() -> string`: code `use_figma` / bridge trả `{ k: 'pages', pages: [{ id, name, frames: [{ id, name, w, h }] }], h }` (frames = con cấp trên cùng loại FRAME / COMPONENT / COMPONENT_SET / SECTION, không đi sâu)
  - `pageStatsPayload(pageId) -> string`: code trả `{ k: 'page', page: pageId, counts: <các bảng dạng [[value,n]] chưa cắt>, nodes, chars, ms, h }` — màu gửi thô dạng `"r,g,b,a"` (0..255, a 0..1 làm tròn 0,01), chữ gửi thô (`size`, `lh`, tên style Figma); chuẩn hoá chỉ ở phía Node qua `normColor` / `typeKey` (Task 1), không viết lại trong payload; logic đếm theo script thử (`fills`/`strokes` SOLID + biến, `cornerRadius`, `itemSpacing` + padding của auto layout, `effects`, `getStyledTextSegments` theo ký tự), font icon bỏ ngay trong Figma, `await page.loadAsync()` trước khi đi
  - Hash: mỗi payload kết thúc bằng `return {...o, h: H(JSON.stringify(o))}` với `H` là cùng thuật toán `fnv` của `figma-encode.mjs`; `checkResult(obj) -> obj` ném `Error('result changed on the way (hash mismatch): send the file content verbatim')` khi sai
  - `pickScreens(pages, n) -> [{ id, name, w, h }]`: bỏ page có tên khớp `/component|cover|archive|playground|^_|^-/i` và frame có tên bắt đầu `_`; frame `w >= 320`; sắp theo `w*h` giảm dần; lấy `n`; nếu không còn frame nào thì nới bỏ lọc page
  - `statsFromPages(results) -> Stats` (gộp `counts` các page qua `newCounts`/`toStats`, `source: 'measured'`)

- [ ] **Step 1: Viết test hỏng**:
  - `new (Object.getPrototypeOf(async function(){}).constructor)('figma', pageStatsPayload('1:1'))` biên dịch được; chạy với một figma giả tối thiểu viết trong test (`root.children` 1 page, 1 frame chứa 1 TEXT có `getStyledTextSegments` trả 1 đoạn `Be Vietnam Pro / SemiBold / 14 / 20px`, fill `{type:'SOLID', color:{r:1,g:0.4,b:0.3}}`) → `counts.type` có `['14/20 600', <số ký tự>]`, `checkResult(kết quả)` không ném
  - đổi một số trong kết quả → `checkResult` ném `hash mismatch`
  - `pickScreens` với page `Components` (frame 834×875) và page `Screens` (frame 390×844, 1280×900, icon 24×24) và n = 2 → `[1280×900, 390×844]` (bản thử từng chọn nhầm page Components)
  - `skipInvisibleInstanceChildren` được gán `true` trong cả hai payload
- [ ] **Step 2: Chạy** → FAIL
- [ ] **Step 3: Viết `core/sample-figma.mjs`**
- [ ] **Step 4: Chạy lại** → PASS
- [ ] **Step 5: Commit** `feat(vuong-design): read Figma files as a UI sample`

### Task 7: CLI `sample.mjs`

**Files:**
- Create: `core/sample.mjs`
- Test: `test/sample-cli.test.mjs`

**Interfaces:**
- Consumes: Task 1–6; `startBridge` (`core/figma-bridge.mjs`), `defaultFontMap`, `isAvailable` (`core/font-map.mjs`), `wrapLong` (`core/pipeline.mjs`)
- Produces:
  - CLI: `node core/sample.mjs --out <dir> [--main <src>] [--extra <src>]... [--figma-file <tên>] [--route bridge|courier] [--ingest] [--shots N]`
  - `runSample(argv, deps = {}) -> Promise<{ code, lines }>` (deps: `browser`, `startBridge`, `log`; như `figma.mjs`)
  - Đầu ra `<out>/sample/`: `sample.json` `{ v: 1, at, sources: [{ id, kind, role: 'main'|'extra', src, hash, stats: '<id>/stats.json'|null, shots: [...], docs: [...], fonts: [{ family, inFigma }], notes: [...], status: 'done'|'figma-pending' }] }`; `<id>/stats.json`; `<id>/shot-*.png`; `<id>/doc-*.md` (bản chép tài liệu); `<id>/figma/` cho courier
  - Hành vi:
    - Không `--main` + có `sample.json`: in mỗi nguồn một dòng `unchanged|changed|figma (cannot check: rerun with --main <link> if it changed)`, exit 0, không ghi gì. Không `--main` + không có `sample.json`: lỗi dùng sai (exit 2).
    - Có `--main`: mỗi nguồn — `sourceId` trùng nguồn `done` trong `sample.json` cũ và hash không đổi → giữ nguyên, in `reused`; còn lại đọc lại.
    - Local: `expandSource` → mỗi page `measureHtml` (shots cho nguồn main: mọi trang tối đa `--shots` (mặc định 3) ảnh; extra: 1) → `mergeStats`; không có page thì `readStaticTheme(themeFiles)`; docs chép sang; images chép làm shots. Không ra stats, docs hay ảnh nào → note `nothing readable` và dòng cảnh báo.
    - `blocked` / `failed` khác rỗng → note và dòng `styles may be missing: blocked <hosts>` / `could not load <hosts>`.
    - Figma `--route bridge` (mặc định): cần `--figma-file`; một lượt bridge: job `pages` → một job mỗi page (bỏ page rỗng) → `shot` cho `pickScreens(n)` (main n = `--shots`, extra 1, `scale: 1`); mỗi kết quả qua `checkResult`. Dừng khi một job lỗi, nêu job.
    - Figma `--route courier`: vòng 1 ghi `figma/pages.js` (bọc `wrapLong`), `status: 'figma-pending'`, in lệnh cho agent (`vd-figma-courier`: script → `figma/pages.json`); `--ingest` vòng 2: đọc `pages.json` → ghi `figma/page-NN.js` mỗi page, in lệnh; `--ingest` vòng 3: đọc đủ `page-NN.json` → stats, in danh sách `get_screenshot nodeId <id> -> <id>/shot-<n>.png` cho model; `--ingest` lần cuối thấy đủ ảnh → `status: 'done'`. File kết quả thiếu / hash sai → nêu file.
    - Font: mỗi family trong `font` của stats → `inFigma` theo `isAvailable(defaultFontMap(), family)`; family không có → dòng `font not in Figma: <family>`.
    - stdout ≤ 15 dòng: mỗi nguồn một dòng `<role> <kind> <id>: <nodes> nodes, <shots> shots, <docs> docs[, warnings]`, rồi các dòng cảnh báo (cắt bớt kèm `… N more`), dòng cuối `sample.json: <path>`.

- [ ] **Step 1: Viết test hỏng** (dùng browser thật khi có `VD_PLAYWRIGHT_FROM`, còn lại bỏ qua các ca cần browser; Figma qua `deps.startBridge` giả gọi `next`/`onResult` với kết quả dựng sẵn có hash đúng):
  - `--main` một `.zip` tự tạo (page HTML + `design.md`) → `sample.json` có 1 nguồn `done`, `stats.json` có `font`, có 1 doc; stdout ≤ 15 dòng, dòng cuối bắt đầu `sample.json:`
  - `--main a.zip --extra b.html` → 2 nguồn, role đúng
  - chạy lại không `--main` → in `unchanged` cho cả hai, mtime `sample.json` không đổi; sửa `b.html` → `changed`
  - chạy lại với `--main` sau khi sửa `b.html` → nguồn zip `reused`, nguồn html đọc lại
  - thư mục chỉ có `node_modules` → note `nothing readable`
  - Figma bridge giả: 2 page (1 `Components`) → `sample.json` nguồn `figma` `done`, shot lấy từ page không phải Components; một kết quả bị đổi số → exit khác 0, dòng nêu `hash mismatch`
  - Figma courier: vòng 1 tạo `figma/pages.js`; đặt `pages.json` giả → `--ingest` tạo `page-01.js`; đặt `page-01.json` đúng → in dòng `get_screenshot`; đặt PNG → `done`; `page-01.json` bị đổi → lỗi nêu file
  - font không có trong Figma (`"Comic Neue X"`) → dòng `font not in Figma`
- [ ] **Step 2: Chạy** → FAIL
- [ ] **Step 3: Viết `core/sample.mjs`**
- [ ] **Step 4: Chạy lại toàn bộ** `VD_PLAYWRIGHT_FROM=... node --test test/*.test.mjs` → 0 fail
- [ ] **Step 5: Commit** `feat(vuong-design): sample.mjs reads UI samples for spec-to-html`

### Task 8: Skill, courier, tài liệu, chạy thật

**Files:**
- Modify: `skills/spec-to-html/SKILL.md`, `agents/vd-figma-courier.md`, `README.md`, `.claude-plugin/plugin.json`
- Test: `test/sample-cli.test.mjs` (thêm một ca: courier description nêu `pages.js` / `page-NN.js`)

- [ ] **Step 1: Courier** — `agents/vd-figma-courier.md`: description và thân nêu thêm file của `sample.mjs` (`pages.js`, `page-NN.js` trong `<out>/sample/<id>/figma/`); quy tắc giữ nguyên (gửi nguyên văn, lưu nguyên văn). Test: đọc file agent, khẳng định có `pages.js` và `page-NN.js`.
- [ ] **Step 2: Skill** — `skills/spec-to-html/SKILL.md`:
  - Input thêm "UI samples (optional)".
  - Bước 0 mới "UI samples": hỏi người dùng có UI mẫu không (Figma link, HTML, `.txt` chứa HTML, thư mục code, zip, tài liệu design system, ảnh) và mẫu nào là chính; nhắc `build/` chứa tài liệu mẫu, không commit. Chạy từ plan: dùng mẫu plan nêu, không nêu thì bỏ bước. Có `build/vd-sample/sample/sample.json`: chạy `node PLUGIN/core/sample.mjs --out build/vd-sample` để xem trạng thái, hỏi "dùng lại mẫu cũ?". Lệnh đọc: `node PLUGIN/core/sample.mjs --out build/vd-sample --main <src> [--extra <src>]... [--figma-file <tên>]` (Chromium: ngoài sandbox); Figma không có Figma Desktop → `--route courier` và các vòng `--ingest` với agent `vd-figma-courier`, ảnh qua `get_screenshot`. Chỉ đọc stdout, `sample.json`, các `stats.json`, docs, ảnh của mẫu chính (mẫu phụ khi cần); không đọc HTML / code mẫu.
  - Bước 1: khi có mẫu, mẫu là design system của project (đứng trên `DESIGN.md`, trừ nguyên tắc 3–6); `tokens.css` có sẵn vẫn thắng; tài liệu design system của mẫu (token YAML) ưu tiên hơn số đo khi khớp; bảng tokens thêm cột nguồn (main / extra / added for spec); ghi chú lệch khỏi mẫu (font không có trong Figma → font thay theo `core/font-map.mjs`; style PROFILE cấm → thay bằng gì; main vs extra mâu thuẫn → main thắng); bộ màu tối chỉ ghi lại (trang tối là `themes` của `vd-project.json`).
  - Done / hand-over: nêu mẫu đã dùng.
- [ ] **Step 3: README** — mục "UI sample (`core/sample.mjs`)": loại nguồn, CLI, đầu ra, mạng (3 host), an toàn zip, bridge / courier, bảng số đo của spec §6 (chép số, không thêm số chưa đo). `plugin.json` → `0.8.0`.
- [ ] **Step 4: Chạy thật** (ngoài sandbox; không commit mẫu):
  - `node core/sample.mjs --out $TMPDIR/s1 --main <repo>/stitch_health_tracker_ui_design.zip` → 1 nguồn, 2 trang đo, 1 doc, font không có Material Symbols; ghi thời gian
  - `node core/sample.mjs --out $TMPDIR/s2 --main <repo>/code.txt` → 2 trang, số đo trùng zip (đây chỉ là một cách dán từ Stitch, không phải định dạng chuẩn của `.txt`)
  - `node core/sample.mjs --out $TMPDIR/s3 --main <link Figma vuong-travel người dùng đưa trong phiên> --figma-file vuong-travel` (người dùng mở plugin trong Figma Desktop) → không job nào quá 10 s, shot từ page màn hình; ghi thời gian từng job
  - Đưa số đo vào README nếu khác spec §6; lỗi nào thì sửa và thêm test trước khi commit
- [ ] **Step 5: Chạy toàn bộ test** → 0 fail; grep tên khách trên diff đã stage → rỗng
- [ ] **Step 6: Commit** `feat(vuong-design): spec-to-html asks for UI samples; 0.8.0`

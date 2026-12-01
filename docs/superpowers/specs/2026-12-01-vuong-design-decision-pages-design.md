# vuong-design: trang quyết định rõ ràng (trang ID + trang duyệt kết quả Figma) — thiết kế ngắn

Ngày: 2026-12-01. Nguồn: lần chạy thật trên Figma "test_final" (bộ thử real1, templates/starter.html, 5 màn) ngày 2026-12-01. Người dùng duyệt hướng này trong hội thoại ("duyệt", "ok").

## 1. Vì sao

Lần chạy thật lộ ra các chỗ người dùng không biết phải làm gì:

1. Trang duyệt kết quả Figma (`approve.mjs --figma`, `report-html.mjs`): người dùng thấy cả 3 điểm lệch đều sai (Figma khác HTML do sửa tay), không duyệt cái nào; Submit báo "Tick at least one item first." và dừng. Không có lối "không duyệt", không nói bước tiếp (dựng lại từ HTML hay tự sửa Figma).
2. Trang ID (`ids-page.mjs`): một node thêm tay (origin `figma`, S5-DI-05) bị xoá trong Figma hiện thẻ "Gone from the HTML" — sai nguyên nhân.
3. Trang ID: câu trả lời là nút bấm đổi màu xanh — người dùng thấy "không phải hành vi bình thường khi chọn một option".
4. Trang ID: câu hỏi chỉ nằm ở hộp "Needs your decision" trên cùng; phần màn S5 ghi "1 to decide" nhưng không có câu hỏi, không có đường tới. Người dùng tìm không thấy nút.
5. Trang ID: Submit khi câu hỏi chưa trả lời lưu 0 file, không báo gì (server ghi 5 lần "saved 0 ledger file(s)").
6. `next.mjs`: quét thấy node thêm tay bị xoá nhưng bước ids vẫn [x]; chỉ bước export mới báo.

Người dùng muốn: biết rõ mình cần làm gì, còn việc gì chưa làm ở màn đó; và được hỏi có muốn dựng lại những điểm không duyệt không.

## 2. Mục tiêu / không làm / phản mục tiêu

- Mục tiêu: mỗi câu hỏi là một lựa chọn rõ (radio), có trạng thái trả lời; mỗi màn nói còn bao nhiêu việc; Submit không bao giờ im lặng; trang Figma có lối "dựng lại từ HTML" và "tôi tự sửa Figma".
- Không làm: dựng lại từng node (chỉ cả màn / cả component, như `--force` hiện có); đổi bố cục ảnh + thẻ danh sách của trang ID (spec 2026-11-30 giữ nguyên).
- Phản mục tiêu: trang tự chạy `figma.mjs plan --force` hay gửi Figma (trang chỉ ghi lựa chọn; lệnh do `next.mjs` in ra, người / agent chạy). Mất sửa tay mà không cảnh báo trước.

## 3. Thiết kế (người dùng đã duyệt)

### 3.1 Trang ID

- **Lựa chọn radio** thay cho nút đổi màu: mỗi thẻ câu hỏi là một nhóm `input[type=radio]` có nhãn, mỗi phương án ghi hậu quả. Mọi loại câu hỏi đều có thêm phương án chờ ("Decide later: the ID waits") khi hiện nay "không trả lời" nghĩa là chờ — để người dùng chọn rõ cũng được, bỏ trống cũng được.
- Thẻ có nhãn trạng thái: **Not answered** (viền cam) / **Answered: <phương án>** (viền xanh). Chọn lại được.
- Node thêm tay (origin `figma`) bị xoá trong Figma: thẻ **"Deleted in Figma"**, thân "<ID> was added by hand in Figma and is now deleted there.", phương án "Retire its ID: the node is gone for good; the ID is never given again" / "Keep it waiting: I will put the node back in Figma". Câu trả lời vẫn là `deleted` (approve chấp nhận origin figma).
- **Câu hỏi nằm trong phần màn của nó** (section.scr); hộp trên cùng thành mục lục: mỗi dòng "S5: 1 question not answered → Go to" (liên kết tới thẻ). Câu hỏi component giữ nhóm riêng của nó trong hộp trên cùng.
- **Dòng trạng thái mỗi màn** trong tiêu đề: "N to answer" (cam) hoặc "Nothing left" (xanh); bấm vào nhảy tới câu chưa trả lời đầu tiên.
- **Submit khi còn câu chưa trả lời** (màn đó, hoặc Submit all): không lưu ngay; báo "1 question not answered on S5: S5-DI-05 → Go to" kèm hai nút "Submit the answered ones anyway" / "Go back". Không có gì để lưu: "Nothing saved: 1 question still open" (không bao giờ im lặng).
- **Sau Submit**: trang nói bước tiếp: "All answered. Next: <bước next.mjs>" hoặc "S5 still has 1 open question". Server trả về số câu còn mở và bước kế (tính như next.mjs) trong reply của /ids/save.

### 3.2 Trang duyệt kết quả Figma (approve.mjs --figma)

- Mỗi điểm lệch có 3 lựa chọn radio:
  1. **Keep the Figma version** — như ô duyệt hiện nay (allowlist).
  2. **Rebuild from the HTML** — ghi vào danh sách dựng lại; cảnh báo ngay cạnh: "Rebuilds the whole screen <S>: every hand edit on it is lost, also the official IDs of nodes added by hand (<IDs>)".
  3. **I will fix it in Figma** — không ghi gì; next.mjs nhắc chụp lại + quét + check.
- Submit hợp lệ khi mỗi điểm có một lựa chọn (bỏ "Tick at least one"); thiếu lựa chọn thì báo như 3.1 kèm "Go to".
- Xung đột: một màn vừa có điểm "Rebuild" vừa có điểm "Keep" → báo "S1: rebuilding the screen drops the kept edit on <node>" và không lưu đến khi người dùng đổi.
- Xung đột với lựa chọn của lần Submit trước (người dùng chọn A, 2026-12-01): một màn đã có mục Keep lưu trong allowlist mà nay chọn Rebuild → thông báo xung đột có nút **"Rebuild anyway: drop the kept entries for S1"**; bấm nút đó (hành động chủ ý) thì server gỡ các mục Keep stage figma của màn đó khỏi allowlist (file cũ chép sang `.bak` như mọi lần lưu) rồi ghi lựa chọn Rebuild. Không bấm thì không ghi gì. Không bao giờ phải sửa allowlist bằng tay.
- Lưu: allowlist như cũ cho (1); danh sách dựng lại vào `<figma out>/figma/rebuild.json` `{ v:1, screens:[...], components:[...], at }` cho (2); (3) không ghi.
- `next.mjs` bước figma-approve: có rebuild.json mới hơn report → in `figma.mjs plan ... --force <màn>` (component: `--force cmp:<tên>`) rồi serve; có điểm "tự sửa" (không ghi gì, gate còn mở) → in lệnh serve `--shots --scan` rồi check, như hiện nay.
- Sau `plan --force` cho đúng các màn đó, rebuild.json được đánh dấu đã dùng (không in lại).
- Ngôn ngữ trang: tiếng Anh như các trang khác.

### 3.3 next.mjs

- Bước ids không [x] khi bản quét có node thêm tay bị xoá / câu hỏi còn mở trên trang ID (cùng điều kiện mà export từ chối); in lệnh answer.mjs --ids.

## 4. Ràng buộc

Như mọi kế hoạch vuong-design: Node ≥ 18, ESM, node:test, không thêm dependency; trang chỉ mở qua server; không ghi tên khách; test sạch lỗi; số đo thật khi so sánh.

## 5. Cách làm đã cân nhắc

- (Chọn) Sửa tại chỗ hai trang hiện có (ids-page.mjs, report-html.mjs + approve.mjs) và next.mjs. Ít rủi ro, giữ server.
- Một trang "việc cần làm" chung cho mọi bước: lớn hơn nhiều, người dùng không yêu cầu.

## 6. Để lại cho người làm

Tên lớp CSS, cách lưu nháp lựa chọn (sessionStorage / localStorage như trang hiện có), nội dung chữ chi tiết ngoài các câu đã ghi ở trên.

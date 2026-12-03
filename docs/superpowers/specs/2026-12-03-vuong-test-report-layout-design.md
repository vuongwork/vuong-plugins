# vuong-test: làm lại bố cục report HTML

Trạng thái: chờ duyệt · Ngày: 2026-12-03
File đụng tới: `plugins/vuong-test/core/render-html.mjs`, `core/report-style.mjs`, `test/selftest.mjs`

## Mục đích
Report hiện là một chuỗi bảng ngang cùng kiểu từ đầu đến cuối: kết luận, việc cần xử lý, tra cứu và phụ lục không khác nhau về hình thức. Evidence nằm ở bảng khác với case. Case NOT RUN chỉ ghi "no test with this tag". Mục tiêu: người mở file biết ngay kết quả, việc cần làm và lý do, rồi xem từng case cùng evidence ở một chỗ.

## Mục tiêu / không phải mục tiêu
- Có: phân khu rõ, mỗi case một thẻ gồm kết quả + lỗi + evidence, giải thích NOT RUN, hết trùng lặp.
- Không: đổi `results.json`, `collect.mjs`, luồng chạy test, hay cách gắn ảnh. Không thêm thư viện. Không tab (vẫn là 1 file HTML tự chứa, in/gửi được).
- Không được: bo tròn góc (border-radius 0), mất chế độ sáng/tối, ảnh nhúng base64 như hiện nay.

## Các hướng đã cân nhắc
- A. Tab: gọn nhất nhưng mỗi lần chỉ thấy một phần, khó in/gửi. Loại.
- B. Một trang chia khối + nav cố định: đọc liền mạch. Chọn.
- C. Thẻ theo case: evidence cạnh kết quả. Chọn cho phần chi tiết.
Bạn đã chọn "theo bạn" → B + C.

## Thiết kế
Thanh nav cố định ở trên: Tổng quan · Cần xử lý · Case · Phụ lục.

1. **Tổng quan**: một dải kết luận (PASS / FAIL, số case pass/fail/chưa chạy, số test, thời gian), chip như cũ nhưng bỏ chip trùng ("fail" và "fail not reviewed" gộp một). Bảng meta (scope, commit, môi trường, người duyệt…) thu thành khối gập dưới dải.
2. **Cần xử lý**: thẻ case fail (lỗi, evidence, triage), rồi BLOCKED, rồi NOT RUN nhóm theo layer. Mỗi nhóm NOT RUN có lý do thật, suy ra từ `R.inputs` và `stack` của test:
   - layer chưa có kết quả nào nạp vào → "layer ut/api chưa chạy hoặc chưa nạp kết quả (thiếu --jest-dir / --api-json…)";
   - layer đã chạy nhưng case không có test mang tag → "không có test mang tag này".
3. **Case**: mỗi case một thẻ: ID, trạng thái, layer, flow, Expected, Source, các test của case, lỗi, evidence ảnh lớn (lưới, ~320px, bấm để phóng to). Case e2e không có ảnh hiện nhãn "thiếu evidence"; UT/API hiện assert hoặc request/response mở sẵn cho test fail, gập cho test pass. Test không gắn case gom vào nhóm riêng cuối mục.
4. **Phụ lục** (gập, mặc định đóng): Not covered, Spec vs code, Data created, Coverage, Run notes.

Bảng "Test results" theo file bị bỏ vì thẻ case đã chứa mọi test (quyết định của tôi, xem bên dưới).

## Quyết định của tôi cần bạn kiểm
- Bỏ bảng Test results (thay bằng thẻ case + nhóm "test không gắn case").
- Case e2e không ảnh bị gắn nhãn "thiếu evidence" (cảnh báo, không đổi trạng thái pass/fail).
- Ngưỡng độ rộng nội dung và màu từng khối để người làm chọn, theo token sẵn có (`page-tokens.mjs`).

## Kiểm tra
- Selftest của report: phần tử mới (nav, lý do NOT RUN, nhãn thiếu evidence, không còn bảng trùng).
- Dựng lại sample login, nhưng thêm vài ảnh PNG thật để xem thẻ có evidence; không chạy script trình duyệt (theo quy ước kiểm tra vừa đủ).

## Sửa đổi sau khi xem report thật (2026-12-03, user duyệt)
- Bỏ thẻ theo case: giữ bảng Cases gốc (ID, Layer, Flow, Expected, Source, Status, Tests) + cột Evidence (ảnh nhỏ, số API call).
- A: test của case nằm ở dòng chi tiết ngay dưới dòng case (bấm để mở; case fail mở sẵn); bỏ bảng Test results riêng. Test không gắn case ở mục "Test không gắn case".
- B: thanh lọc trên bảng Cases (trạng thái, layer, ô tìm); chip ở Tổng quan áp đúng bộ lọc.
- C: lỗi dài hiện 6 dòng đầu, phần còn lại gập ("xem thêm").
- D: "Cần xử lý" chỉ còn danh sách ngắn các case fail (ID, một dòng lỗi, link tới dòng case); bảng BLOCKED / NOT RUN giữ.
- Độ rộng cột cố định: ID 116px, Layer 64px, Flow 130px, Status 118px, Tests 56px, Evidence 170px, Source 22%; Expected lấy phần còn lại.

---
name: vuong-db
description: Dùng khi thiết kế DB quan hệ cho một hệ thống hoặc module mới, viết quy ước DB (DB convention), rà một thiết kế DB có sẵn, chạy thử thiết kế, hoặc đối chiếu DB với mockup, SRS, biểu mẫu xem còn thiếu chỗ lưu nào. Ví dụ "thiết kế DB cho module X", "làm DB convention", "DB này đã đáp ứng mockup chưa", "review DB design", "map màn hình với DB". Không dùng để tối ưu một câu truy vấn lẻ, viết migration nhỏ hay thiết kế kho dữ liệu phân tích.
---

# Thiết kế DB

Đọc hết `references/phuong-phap.md` trước khi làm. File đó là nguồn đúng: các bước, điều kiện xong, bốn mức chạy thử, cách đối chiếu. Dưới đây chỉ là cách Claude làm theo.

## Bắt đầu

1. Đọc `CLAUDE.md` và tài liệu của dự án. Dự án có quy ước hoặc quy trình DB riêng thì theo dự án; chỗ dự án không nói thì theo phương pháp này.
2. Tìm file "áp dụng" của dự án (mẫu ở mục 7 của phương pháp). Có rồi thì làm tiếp từ bước đang dở. Chưa có thì tạo; dự án không quy định chỗ đặt thì hỏi người dùng.
3. Xác định việc được nhờ:

| Người dùng nhờ | Làm |
|---|---|
| Thiết kế hệ thống, module | Bước 0 đến 8, làm gọn theo quy mô (mục 6) |
| Viết quy ước DB | Bước 2, mục 3 |
| Rà thiết kế có sẵn | Mục 5, rồi bước 7 và 8 |
| Đối chiếu DB với mockup, SRS | Mức D ở mục 4 |

## Khi làm

- Mỗi bước một file kết quả. **Xong một bước thì dừng, báo ngắn và chờ duyệt**, không tự sang bước sau.
- Bảng, cột nào cũng phải dẫn được yêu cầu cần nó. Không có thì không thêm. Giả định phải ghi rõ là giả định.
- **Không kết luận từ một góc nhìn.** Trước khi nói thừa, thiếu, đủ, đúng, sai: xét đủ sáu góc ở mục 1 của phương pháp (điều đã chốt, SRS mọi module, màn hình, dữ liệu thật, nơi khác dùng chung, hiểu biết sẵn có) và tìm bằng chứng ngược. Khi báo, nói đã xem những góc nào, góc nào chưa xem.
- Đề xuất **bỏ** bảng, cột thì phải kèm các nơi đã tìm. "Không có trên mockup" chưa đủ để bỏ.
- Chưa có căn cứ thì ghi "Chưa chốt" kèm người trả lời. Không đoán.
- Chọn cách đơn giản nhất đáp ứng được yêu cầu đã chốt. Không làm trước cho điều chưa chốt.
- Giải thích bằng ví dụ nghiệp vụ, tránh thuật ngữ: người duyệt có thể không chuyên DB.

## Chạy thử và đối chiếu

- Chạy trên DB tạm, không nối vào DB thật. Hỏi trước nếu phải cài thêm hoặc chạy lâu.
- Báo đúng số đạt trên tổng. Phần nào chưa chạy thì ghi "chưa chạy", kể cả khi các phần khác đạt hết.
- Đối chiếu xong thì báo theo sáu kết luận ở mức D. Mockup lệch thì liệt kê để báo người làm mockup, không sửa mockup.
- Sửa thiết kế đã duyệt thì đề xuất trước, chờ đồng ý. Sửa xong chạy lại các mức bị ảnh hưởng.

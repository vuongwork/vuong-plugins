# vuong-db

Phương pháp thiết kế DB dùng chung cho mọi dự án có DB quan hệ (PostgreSQL, MySQL, SQL Server, Oracle…). Claude làm từng bước, mỗi bước ra một file kết quả rồi dừng chờ bạn duyệt.

## Cài đặt

```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install vuong-db@vuong-plugins
```

Cập nhật: `/plugin marketplace update vuong-plugins`.

## Cách dùng

Ở dự án bất kỳ, nói với Claude: "thiết kế DB cho module đơn hàng", "làm DB convention", "review DB design này", "DB đã đáp ứng mockup chưa".

## Các bước

0. Chuẩn bị → 1. Yêu cầu → 2. Quy ước DB → 3. Mô hình nghiệp vụ → 4. Bảng, cột, khóa → 5. Quy tắc, ghi đồng thời → 6. Index, khối lượng → 7. Chạy thử → 8. Rà, chốt

Bước 7 có bốn mức: cấu trúc, nghiệp vụ, tải, và **đối chiếu** từng trường, nút, báo cáo với DB để tìm chỗ còn thiếu.

Chi tiết: [phuong-phap.md](skills/vuong-db/references/phuong-phap.md).

## Giới hạn

Plugin chỉ gồm tài liệu hướng dẫn, không có script. Không dùng cho kho dữ liệu phân tích hay NoSQL.

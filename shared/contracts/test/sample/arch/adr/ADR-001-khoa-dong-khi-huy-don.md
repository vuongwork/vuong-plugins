# ADR-001: Khoá dòng khi huỷ đơn thay vì khoá cả bảng

- Trạng thái: đã chốt
- Trỏ tới: NFR-001

## Bối cảnh

NFR-001 yêu cầu 95% request dưới 500 ms với 50 người dùng cùng lúc. Huỷ đơn phải đọc trạng thái rồi ghi lại, hai người huỷ cùng lúc không được ghi đè nhau.

## Quyết định

API huỷ đơn khoá đúng dòng đơn bằng `SELECT … FOR UPDATE` trong một transaction. Không khoá bảng, để các request khác không phải chờ.

## Hệ quả

Hai request huỷ cùng một đơn chạy nối tiếp nhau. Request đến sau thấy trạng thái CANCELLED và nhận MSG-002.

# Coding convention chung: nestjs-drizzle-postgres

## Cấu trúc và ranh giới module

- Mỗi module nghiệp vụ là một thư mục `libs/<module>`, ID đúng như `code.config.json`.
- Module chỉ gọi module khác qua facade export ở `libs/<module>/index.ts`. Không import file bên trong module khác; luật lint ranh giới chặn việc này.
- Module không đọc hay ghi bảng của module khác. Cần dữ liệu thì gọi facade.
- Code dùng chung không có nghiệp vụ (log, cấu hình, hàng đợi, lỗi chung) đặt ở `libs/platform`.

## Đặt tên

- File: `kebab-case.ts`. Class: `PascalCase`. Hàm, biến: `camelCase`. Hằng: `UPPER_SNAKE_CASE`.
- Bảng và cột DB: `snake_case`. Mỗi module một `pgSchema` trùng ID module (gạch ngang đổi thành gạch dưới).
- `operationId` của API giữ đúng ID `API-…` trong contract OpenAPI. Mã lỗi giữ đúng ID `MSG-…`.

## API và validation

- Contract OpenAPI đã duyệt là nguồn gốc. Controller và DTO viết theo contract; OpenAPI xuất từ code chỉ để gate so.
- Mọi input đi qua schema Zod (`nestjs-zod`). Không đọc `req.body` trực tiếp.
- Lỗi nghiệp vụ trả mã `MSG-…` và HTTP status ghi trong `design.md` của module.

## Cơ sở dữ liệu

- Schema và migration bằng Drizzle và drizzle-kit. Không sửa migration đã chạy; thay đổi thì thêm migration mới.
- Thao tác đọc rồi ghi cùng một dòng chạy trong transaction, khoá dòng bằng `.for('update')` theo phần "Transaction và khoá dòng" của `design.md`.
- Không dùng SQL nối chuỗi với giá trị người dùng nhập.

## Xác thực và phân quyền

- Mọi API cần JWT, trừ API ghi rõ là công khai trong contract. Guard theo role đúng ma trận "Phân quyền" của `design.md`.
- Không lưu mật khẩu hay token trong code, log hoặc repo. Bí mật đọc từ biến môi trường.

## Log và lỗi

- Log dạng JSON, có request id. Không log mật khẩu, token, dữ liệu cá nhân.
- Lỗi không bắt được trả lỗi chung, chi tiết chỉ nằm trong log.

## Test

- Unit test bằng Jest, cạnh file được test (`*.spec.ts`).
- Integration test chạy PostgreSQL thật bằng Testcontainers, không mock cơ sở dữ liệu.
- Test case do `vuong-test` viết; tên test giữ ID `TC-…`.

## Job và hàng đợi

- Job đi qua interface `JobQueue` của `libs/platform`. Không gọi thẳng thư viện hàng đợi trong module.
- Job phải chạy lại được nhiều lần mà kết quả không đổi (idempotent).

# Profile của `vuong-code`

Profile là bộ khung code `vuong-code` sinh ra. `vuong-arch` chỉ chọn trong danh sách dưới đây (mỗi profile một tiêu đề `## <id>`; `lib.mjs` đọc các tiêu đề này). Không có profile hợp thì không tự chọn stack khác: hạng mục `stack` trả lời bằng câu hỏi.

Version thư viện do `vuong-code` ghim và ghi ở `references/profiles/<profile>.md` của `vuong-code`. File này không ghi version, nên đề xuất của `vuong-arch` không ghi số version lấy từ đây.

## nestjs-drizzle-postgres

Backend TypeScript.

- Cấu trúc: `apps/api` và `apps/worker` dùng chung một codebase; `libs/<module>` cho từng module. Module A chỉ gọi module B qua facade, có luật lint ranh giới.
- Cơ sở dữ liệu: PostgreSQL. Drizzle ORM, migration bằng drizzle-kit. Mỗi module một `pgSchema`. Transaction khoá dòng bằng `SELECT … FOR UPDATE`.
- Validation: `nestjs-zod`. Có script xuất OpenAPI từ code để gate so với contract đã duyệt.
- Xác thực: kiểm JWT qua JWKS của provider OIDC ghi trong `code.config.json` (`auth`), không lưu session; guard theo role. Có file realm import để chạy local (provider kiểu Keycloak).
- Hạ tầng local: `docker-compose.yml` theo `services` trong `code.config.json`; `Dockerfile` build nhiều tầng; config đọc từ biến môi trường, kiểm bằng Zod lúc khởi động.
- Vận hành: `/health` kiểm cả kết nối cơ sở dữ liệu; log dạng JSON có request id.
- Test: Jest cho unit test; Testcontainers chạy PostgreSQL thật cho integration test. Profile chỉ dựng chỗ chạy test, không sinh test.
- CI: lint, typecheck, unit test, integration test, build image; pipeline theo khoá `ci`.
- Hàng đợi job: interface `JobQueue`, implementation theo khoá `queue`: `pg` (hàng đợi trong PostgreSQL) hoặc `redis` (BullMQ + Redis).
- Không có: frontend, mobile. Lớp `fe` của module do phần FE của `vuong-code` làm sau.
- Hợp khi: ứng dụng web nghiệp vụ, dữ liệu quan hệ, cần transaction. Không hợp khi khách bắt buộc stack khác (ví dụ Java, .NET) hoặc cơ sở dữ liệu khác PostgreSQL.

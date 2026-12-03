# api-contract v1: quy ước gắn ID vào OpenAPI

Áp cho file contract `openapi.json` của từng module. `vuong-spec` (phần design) ghi file này. `vuong-code`, `vuong-test` và hai gate `ready.mjs`, `trace.mjs` đọc. Bộ ID dùng chung nằm ở `ids.v1.schema.json`.

OpenAPI (đặc tả API theo chuẩn OpenAPI 3) đã có schema riêng. File này chỉ thêm các field mở rộng `x-` để gắn ID, không đổi gì của chuẩn.

## 1. Định dạng file

- OpenAPI 3.0 hoặc 3.1, lưu dạng **JSON** (`openapi.json`). Gate không đọc YAML vì không cài thêm thư viện.
- Mỗi module một file, ở `spec/modules/<module>/openapi.json` (đổi được bằng `contracts.config.json`, xem `docs/contracts.md`).
- `$ref` chỉ trỏ trong cùng file (`#/components/schemas/...`).

## 2. Contract đã duyệt

Người duyệt ghi vào `info`:

```json
"info": { "title": "order", "version": "1.0.0", "x-approved": { "by": "<vai trò người duyệt>", "at": "2026-12-01" } }
```

Thiếu `x-approved.by` thì `ready.mjs` báo contract chưa duyệt. Agent không tự điền field này.

## 3. Field gắn vào từng operation

| Field | Bắt buộc khi | Giá trị |
|---|---|---|
| `operationId` | Luôn luôn | ID `API-…`, ví dụ `API-ORD-CREATE`. Duy nhất trong toàn hệ thống, không chỉ trong module |
| `x-req` | Luôn luôn | Mảng ID `REQ-…` mà operation phục vụ, ít nhất 1 |
| `x-scr` | Operation phục vụ màn hình | Mảng ID `SCR-…`. Một field của SCR gắn vào operation này trong `design-data` thì SCR đó phải có trong `x-scr` |
| `x-rule` | Operation áp dụng rule | Mảng ID `RULE-…`. Rule trong `design.md` có `usedBy` chứa operation này thì rule đó phải có trong `x-rule` |
| `x-msg` | Tuỳ chọn | Mảng ID `MSG-…` operation có thể trả về |
| `x-status` | Tuỳ chọn | `dropped` khi operation đã bỏ. Giữ `operationId`, không dùng lại |

Ví dụ:

```json
"/orders": {
  "post": {
    "operationId": "API-ORD-CREATE",
    "x-req": ["REQ-001"],
    "x-scr": ["SCR-01"],
    "x-rule": ["RULE-001"],
    "requestBody": { "content": { "application/json": { "schema": { "$ref": "#/components/schemas/OrderCreate" } } } }
  }
}
```

## 4. Field của API mà field màn hình gắn vào

Field màn hình trong `design-data` ghi `field.api = { "op": "API-…", "field": "<tên>" }`. Gate tìm `<tên>` theo thứ tự:

1. tham số (`parameters`) có `name` trùng;
2. thuộc tính trong schema của request body `application/json`; tên có dấu chấm (`customer.code`) là thuộc tính lồng;
3. thuộc tính trong schema của response 2xx `application/json` (dùng cho field chỉ hiển thị, `io: out`). Response là mảng thì tìm trong `items`.

So khớp giữa field màn hình và field API:

| Field màn hình (`type`) | Field API |
|---|---|
| `string` | `type: string`, không có `format` ngày giờ |
| `integer` | `type: integer` |
| `number` | `type: number` |
| `boolean` | `type: boolean` |
| `date` | `type: string`, `format: date` |
| `datetime` | `type: string`, `format: date-time` |
| `time` | `type: string`, `format: time` |

- `maxLength` hai bên phải bằng nhau. Một bên có, một bên không cũng là lệch.
- `required` của field nhập (`io: in`) phải trùng với: `required: true` của tham số, hoặc tên field nằm trong mảng `required` của schema cha.

## 5. Phiên bản

Thêm field `x-` mới mà gate bỏ qua được thì vẫn là v1. Đổi nghĩa một field đã có thì lên v2.

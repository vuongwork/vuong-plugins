# Thiết kế module order (bộ mẫu)

Module đặt hàng đơn giản: tạo đơn, xem đơn, huỷ đơn.

```json design-module
{ "schemaVersion": 1, "module": "order", "req": ["REQ-001", "REQ-002"] }
```

## Bảng DB

Một bảng đơn hàng.

```json tables
[
  {
    "id": "TBL-01",
    "name": "orders",
    "req": ["REQ-001", "REQ-002"],
    "columns": [
      { "name": "id", "type": "bigint", "nullable": false, "constraint": "pk" },
      { "name": "customer_code", "type": "varchar(20)", "nullable": false },
      { "name": "quantity", "type": "integer", "nullable": false, "constraint": "check (quantity >= 1)" },
      { "name": "unit_price", "type": "numeric(12,0)", "nullable": false },
      { "name": "total_amount", "type": "numeric(14,0)", "nullable": false },
      { "name": "note", "type": "varchar(200)", "nullable": true },
      { "name": "status", "type": "varchar(10)", "nullable": false, "constraint": "default 'NEW'" },
      { "name": "created_at", "type": "timestamp", "nullable": false }
    ],
    "indexes": [{ "name": "ix_orders_status_created", "columns": ["status", "created_at"] }]
  }
]
```

## RULE

```json rules
[
  { "id": "RULE-001", "kind": "formula", "text": "total_amount = quantity × unit_price", "rounding": "half-up, 0 chữ số thập phân", "req": ["REQ-001"], "usedBy": ["API-ORD-CREATE"] },
  { "id": "RULE-002", "kind": "condition", "text": "Chỉ huỷ được khi status = NEW", "req": ["REQ-002"], "usedBy": ["API-ORD-CANCEL"] }
]
```

## Máy trạng thái

```json states
[
  { "entity": "TBL-01.status", "states": ["NEW", "CANCELLED"], "transitions": [{ "from": "NEW", "to": "CANCELLED", "by": "API-ORD-CANCEL", "rule": "RULE-002" }] }
]
```

## Phân quyền

```json permissions
[
  { "role": "staff", "apis": ["API-ORD-CREATE", "API-ORD-GET", "API-ORD-CANCEL"], "dataScope": "Chỉ đơn do chính mình tạo" }
]
```

## Mã lỗi và MSG

```json messages
[
  { "id": "MSG-001", "text": "Chưa nhập mã khách hàng", "httpStatus": 400, "code": "ORD_CUSTOMER_REQUIRED" },
  { "id": "MSG-002", "text": "Đơn không còn ở trạng thái mới nên không huỷ được", "httpStatus": 409, "code": "ORD_NOT_CANCELLABLE" }
]
```

## Transaction và khoá dòng

```json transactions
[
  { "api": "API-ORD-CREATE", "scope": "Ghi một dòng orders", "lock": "không khoá: chỉ insert" },
  { "api": "API-ORD-CANCEL", "scope": "Đọc trạng thái rồi ghi lại một dòng orders", "lock": "SELECT … FOR UPDATE trên dòng TBL-01 theo id" }
]
```

## Tích hợp hệ thống ngoài

Không áp dụng: module không gọi và không nhận dữ liệu từ hệ thống nào khác.

## Job và sự kiện

Không áp dụng: module không có job chạy theo lịch và không phát sự kiện.

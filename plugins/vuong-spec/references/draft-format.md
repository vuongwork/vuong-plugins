# Format file nháp của writer

Mỗi writer ghi một file `W/drafts/<part>.json`. Writer không đặt số ID: dùng ID tạm `R1`, `N1`, `Q1`, `D1` (đánh số trong phần của mình). `merge.mjs` cấp ID thật (`REQ-001`, `AC-001`, `NFR-001`, `Q-001`).

```json
{
  "part": "part-01",
  "summary": "1 đến 3 câu: phần này nói về việc gì, của ai.",
  "modules": [
    { "key": "order-entry", "name": "Nhập đơn", "text": "Tạo, sửa, huỷ đơn của khách" }
  ],
  "reqs": [
    {
      "tmp": "R1",
      "module": "order-entry",
      "title": "Huỷ đơn chưa xử lý",
      "text": "Nhân viên bán hàng phải huỷ được đơn còn ở trạng thái NEW.",
      "roles": ["Nhân viên bán hàng"],
      "priority": "Should",
      "source": ["SRC-1a2b3c4d-L03-2"],
      "acs": [
        { "kind": "normal", "text": "Given đơn D-100 ở trạng thái NEW When nhân viên bán hàng huỷ đơn D-100 Then đơn D-100 có trạng thái CANCELLED" },
        { "kind": "abnormal", "text": "Given đơn D-101 ở trạng thái SHIPPED When nhân viên bán hàng huỷ đơn D-101 Then đơn giữ trạng thái SHIPPED và màn hình báo không huỷ được đơn đã giao" }
      ],
      "questions": ["Q1"]
    }
  ],
  "nfrs": [
    { "tmp": "N1", "title": "Thời gian mở danh sách đơn", "category": "performance", "target": "", "text": "Tài liệu nói danh sách phải mở nhanh, không có số.", "source": ["SRC-1a2b3c4d-L05-4"], "questions": ["Q2"] }
  ],
  "questions": [
    {
      "tmp": "Q1",
      "context": "Slide 3 nói đơn 'chưa xử lý' được huỷ nhưng không nói đơn đã xuất hoá đơn có tính là đã xử lý không.",
      "options": ["Đơn đã xuất hoá đơn vẫn huỷ được, hoá đơn bị huỷ theo", "Đơn đã xuất hoá đơn không huỷ được, phải huỷ hoá đơn trước"],
      "impact": "Chọn sai thì còn hoá đơn cho một đơn đã huỷ, hoặc người dùng không huỷ được đơn họ cần huỷ.",
      "source": ["SRC-1a2b3c4d-L03-2"],
      "refs": ["R1"]
    }
  ],
  "designNotes": [
    { "tmp": "D1", "text": "Màn danh sách đơn có nút Huỷ ở cuối mỗi dòng.", "source": ["SRC-1a2b3c4d-L03-5"] }
  ],
  "glossary": [
    { "term": "back order", "meaning": "đơn chờ có hàng mới giao", "source": "SRC-1a2b3c4d-L03-6" }
  ],
  "units": [
    { "id": "SRC-1a2b3c4d-L03-1", "class": "heading" },
    { "id": "SRC-1a2b3c4d-L03-2", "class": "requirement", "refs": ["R1"] },
    { "id": "SRC-1a2b3c4d-L03-5", "class": "design-note", "refs": ["D1"] },
    { "id": "SRC-1a2b3c4d-L03-7", "class": "out-of-scope", "note": "ngày và người dự họp" }
  ]
}
```

| Field | Bắt buộc | Ghi chú |
|---|---|---|
| `summary` | có | Vào mục Bối cảnh của `requirements.md` |
| `modules[]` | khi tự đề xuất module | `key` chữ thường và gạch ngang |
| `reqs[].roles` | có, ít nhất 1 | |
| `reqs[].priority` | có | `Must` hoặc `Should` |
| `reqs[].source` | có, ít nhất 1 | Mảng ID, chỉ ID của phần này. Đoạn xếp `requirement` trỏ tới REQ cũng được script thêm vào. Trong `requirements.json`, merge ghi cả danh sách vào `sources` và chỉ ID đầu tiên vào `source` (cũng vậy với NFR, câu hỏi, ghi chú cho thiết kế) |
| `reqs[].acs[]` | ít nhất 1 `normal` và 1 `abnormal` | `Given … When … Then …` |
| `reqs[].questions`, `nfrs[].questions` | không | Câu hỏi tạm treo trên mục này. Cũng có thể ghi ở `questions[].refs`; ghi một bên là đủ |
| `nfrs[].target` | có số, hoặc để `""` kèm `questions` | |
| `nfrs[].key` | không | Chỉ cho NFR bảo mật mặc định: `security-audit-log`, `security-password`, `security-session` |
| `questions[]` | | `context`, `options` (ít nhất 2), `impact`, `source` đều bắt buộc |
| `designNotes[]` | | `text`, `source` |
| `glossary[]` | không | Từ chưa có trong glossary dự án |
| `units[]` | mỗi đoạn của phần đúng một dòng | `class` theo `references/writing-rules.md` mục 1 |

Kiểm: `node $PLUGIN/core/check-draft.mjs <part> --config <spec.config.json>`, sửa đến khi in `ĐẠT`.

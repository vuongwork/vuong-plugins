# File nháp `W/draft.json`

Writer viết một file JSON. Script (`merge.mjs`) cấp ID thật: ADR thành `ADR-<số>`, câu hỏi thành `Q-ARCH-<số>`. Trong nháp, ADR và câu hỏi chỉ có `key` (chữ thường, số, gạch ngang, ví dụ `stack-profile`), không tự đặt số.

**Chế độ bổ sung:** chỉ ghi phần thay đổi. Hạng mục, ADR, câu hỏi có `key` đã có thì ghi lại cả mục với cùng `key` để thay; mục không ghi thì giữ như cũ. `profile` không đổi được. ADR `Accepted` không ghi lại; đổi quyết định thì viết ADR mới, `key` mới, `"supersedes": "ADR-<số cũ>"`.

```json
{
  "schemaVersion": 1,
  "impactReqs": [ { "id": "REQ-012", "why": "nhắc hệ thống ngoài: …" } ],
  "items": [
    { "key": "database", "answer": "proposal",
      "text": "PostgreSQL theo profile …", "refs": ["NFR-004", "profile"],
      "required": "…con số REQ/NFR yêu cầu, hoặc 'REQ/NFR không nêu số'…", "provided": "…con số đề xuất đáp ứng…",
      "adrs": ["database"] },
    { "key": "files", "answer": "na", "text": "Không áp dụng vì không REQ nào cần lưu file đính kèm." },
    { "key": "sizing", "answer": "question", "text": "Chưa có số tải đỉnh.", "questions": ["peak-load"] },
    { "key": "integration", "answer": "proposal", "text": "…", "refs": ["REQ-020"], "required": "…", "provided": "…",
      "rows": [ { "system": "…", "direction": "vào | ra | hai chiều", "method": "…", "frequency": "…",
                  "idempotency": "…", "onError": "…", "refs": ["REQ-020"] } ] }
  ],
  "adrs": [
    { "key": "database", "title": "…", "context": "…có số liệu…", "decision": "Một câu.",
      "rejected": [ { "option": "…", "reason": "…" } ], "consequences": "…",
      "refs": ["NFR-004", "REQ-001"], "supersedes": null }
  ],
  "questions": [
    { "key": "peak-load", "item": "sizing", "config": null, "module": null,
      "context": "…", "options": ["…", "…"], "impact": "…", "refs": ["NFR-001"] }
  ],
  "profile": { "id": "nestjs-drizzle-postgres", "reason": "…", "refs": ["NFR-…", "REQ-…"] },
  "config": { "queue": "pg", "ci": { "provider": "github-actions" }, "services": ["postgres"], "auth": { "provider": "keycloak", "protocol": "oidc" } },
  "moduleLayers": { "<module>": ["be", "fe"] },
  "techModules": [ { "id": "platform", "name": "…", "text": "…", "layers": ["be"], "refs": ["NFR-…"] } ],
  "convention": [ { "text": "…", "refs": ["NFR-…", "database"] } ],
  "outOfScope": [ { "text": "…", "revisit": "…", "refs": ["REQ-…"] } ],
  "risks": [ { "text": "…", "refs": ["NFR-…"] } ],
  "nfrNoAdr": [ { "id": "NFR-…", "reason": "…" } ]
}
```

| Khoá | Bắt buộc | Luật |
|---|---|---|
| `items[]` | mỗi hạng mục của brief đúng một mục (chế độ khởi tạo) | `answer`: `proposal`, `na` hoặc `question`. `text` không rỗng |
| `items[].refs` | khi `proposal` | ít nhất một REQ hoặc NFR. Được thêm `DN-<n>`, `CST-<n>`, `profile`, `key` của ADR để dẫn số |
| `items[].required`, `provided` | khi `proposal` | con số yêu cầu và con số đáp ứng. REQ/NFR không nêu số thì ghi đúng như vậy |
| `items[].rows` | khi `integration` là `proposal` | mỗi hệ thống một dòng, đủ 6 cột và `refs` |
| `items[].questions` | khi `question` | `key` của câu hỏi trong `questions` |
| `adrs[]` | | `decision` một câu; `rejected` ít nhất 1; `refs` ít nhất một REQ hoặc NFR (dòng `Trỏ tới:` chỉ ghi REQ, NFR) |
| `questions[]` | | `options` ít nhất 2; `item` là `key` hạng mục; `config` là `queue`, `ci`, `services` hoặc `auth` khi câu hỏi chờ giá trị đó; `module` khi câu chặn một module |
| `profile` | | `id` trong `references/profiles.md`, hoặc `null` kèm câu hỏi có `"item": "stack"` |
| `config` | 4 khoá | `queue`: `pg` / `redis`; `ci.provider`: `github-actions` / `gitlab-ci` / `none`; `services`: mảng tên; `auth.provider`. Chưa biết thì `null` kèm câu hỏi có `config` là khoá đó |
| `moduleLayers` | | `be`, `fe`, `mobile`. Module không ghi thì mặc định `["be"]` |
| `techModules[]` | | ID khác mọi module nghiệp vụ; `refs` ít nhất một REQ hoặc NFR |
| `convention[]` | | phần riêng của dự án; mỗi điểm `refs` về REQ, NFR hoặc `key` ADR |
| `nfrNoAdr[]` | | NFR không cần quyết định kiến trúc, kèm lý do. Script ghi vào `code.config.json` `nfrWithoutAdr`; tech lead duyệt. Không viết ADR rỗng để qua gate |

Kiểm: `node $PLUGIN/core/check-draft.mjs --config <arch.config.json>`, sửa đến khi in `ĐẠT`.

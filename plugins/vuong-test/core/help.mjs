#!/usr/bin/env node
// List every command of the plugin with a short description.
//   node help.mjs            all
//   node help.mjs <word>     only lines containing <word> (e.g. "api", "spec", "report")
// selftest checks that every core/ and kit/ script is listed here.
const P = "$PLUGIN"; // = ${CLAUDE_PLUGIN_ROOT}

const GROUPS = [
  ["Trong Claude Code", [
    ["/vuong-test:vuong-test <màn/feature/ticket>", "Chạy quy trình test 8 bước: scope → spec → flows + diff → cases → duyệt → viết/chạy test → report (hoặc gõ câu thường: \"vuong-test màn X\")"],
    ["/vuong-test:init [repo]", "Cài cho project lần đầu, hoặc cho máy mình sau khi clone: test.config.json, đường dẫn riêng máy, spec màn hình / API, môi trường, tài khoản"],
    ["/vuong-test:review-tests <thư mục test> [màn/feature]", "Soát test có sẵn (dev viết, TDD/superpowers sinh ra) trước khi tin: test nào chỉ có assert yếu, chỉ check mock, tautology, mock chính thứ đang test; đối chiếu với cases.md"],
    ["/vuong-test:next [màn/feature]", "Giờ cần đọc gì: theo giai đoạn của scope (duyệt case / viết-chạy test / sau khi chạy), file nào, dòng / ID nào, theo thứ tự; không tạo file"],
    ["/vuong-test:help [từ khoá]", "Danh sách lệnh này"],
  ]],
  ["Setup & spec (bước 0–2)", [
    [`node ${P}/core/init.mjs <repo>`, "Tạo test.config.json + test.config.local.json (máy này) + thư mục test-work + .gitignore (không ghi đè)"],
    [`node ${P}/core/config.mjs --check | --set NAME=giá trị | --print`, "Đường dẫn riêng từng máy (${NAME} → test.config.local.json, không commit): báo biến còn thiếu / thư mục không có, ghi giá trị, in config đã ghép"],
    [`node ${P}/core/scan-specs.mjs <folder>...`, "Gợi ý thư mục spec theo loại (screen, api, acceptance, decision…) để điền specPaths"],
    [`node ${P}/core/find-spec.mjs <scope>`, "Liệt kê tài liệu spec của một màn/feature theo specPaths + scopes"],
    [`node ${P}/core/read-spec.mjs <file>...`, "xlsx/xlsm/docx → Markdown có nhãn trích dẫn Sheet!Cell / ¶N (→ test-work/_spec/)"],
  ]],
  ["Cases (bước 4–5)", [
    [`node ${P}/core/next.mjs [scope | W]`, "In ra dev cần đọc file nào, dòng / ID nào ở giai đoạn hiện tại (lệnh /vuong-test:next gọi script này)"],
    [`node ${P}/core/import-cases.mjs <file tester> --scope <màn> --out W/cases.md`, "File test case của tester (xlsx/xlsm) → cases.md nháp, theo caseTemplates của project; giữ số + dòng gốc"],
    [`node ${P}/core/cases-page.mjs W/cases.md`, "Trang duyệt case (bước 5) qua server 127.0.0.1: độ phủ, chỗ thiếu, assumption, dữ liệu cần đưa, lọc case; nút Approve chỉ ghi dòng Approved by (bản cũ → cases.md.bak)"],
    [`node ${P}/core/cases-summary.mjs W/cases.md --flows W/flows.md`, "Tổng quan trước khi duyệt: mỗi vùng (entry point + nhánh) có bao nhiêu case, layer nào, flow nào còn thiếu case"],
    [`node ${P}/core/sync-tables.mjs W`, "Điền các cột chép tay: answers.md → Answer / Resolved by / Decision (spec-sources.md, diff.md), cases.md → cột Cases của diff.md — 0 token"],
    [`node ${P}/core/check-refs.mjs W/flows.md W/diff.md ...`, "Kiểm trích dẫn: mọi file:line có dòng đó, mọi Sheet!Cell có trong spec đã chuyển (test-work/_spec) — 0 token, khỏi soát tay"],
    [`node ${P}/core/split.mjs W/flows.md [--per 150]`, "Bước 4 song song (split-flows.mjs): chia flows.md theo entry point + nhánh, mỗi writer ≤ 150 mục (scope nhỏ hơn → 1 writer, rẻ nhất) → W/_split4/<writer>.md — in sẵn bảng để đề xuất"],
    [`node ${P}/core/merge-cases.mjs W`, "Gộp W/_cases/<writer>.md → cases.md (đánh lại ID theo layer, Pre theo ID mới), data-plan.md (gộp nhu cầu trùng), câu hỏi BA mới → spec-sources.md; rồi sync-tables + lint + cases-summary"],
    [`node ${P}/core/fill-rows.mjs <file.md> <fill.md>`, "Điền nhiều ô của một bảng từ một bảng nhỏ (cột đầu = khoá, vd # / ID): thay cho sửa từng dòng hay sed -i, vd Case / Matches Expected? của existing-tests.md"],
    [`node ${P}/core/lint-cases.mjs W/cases.md [--require-approval]`, "Kiểm tra cases.md: thiếu nguồn, thiếu data, layer, ID trùng, Pre sai thứ tự, chưa duyệt"],
    [`node ${P}/core/test-cases-json.mjs W/cases.md [--out <file>]`, "Ghi test-cases.json (hợp đồng 5.3: id, module, title, refs) từ cases.md ĐÃ DUYỆT; refs = SCR của frame + API-… + AC-/REQ- ở cột Source; gộp theo ID, giữ ca của module khác; ca không có ref được liệt kê"],
  ]],
  ["Viết test (bước 6)", [
    [`import { createRun } from "${P}/kit/e2e-kit.mjs"`, "E2E Playwright: settle (không chờ cứng), chặn ghi, chặn theo môi trường, ảnh, trace API FE→BE"],
    [`import { createApiRun, shape } from "${P}/kit/api-kit.mjs"`, "Test API: login, expectStatus / expectShape, chặn ghi, created() → data-created.md, lưu request/response"],
    [`require("${P}/kit/fake-api.cjs")  /  kit/fake-api.mjs`, "API giả cho tầng mount/ut: route strict, ghi lời gọi, assertCalled, adapter axios / fetch"],
    [`node ${P}/core/account.mjs ~/.<project>-test-account.sh --vars A,B`, "Tạo sẵn file tài khoản test (mode 600, ngoài repo) để user chỉ điền giá trị; chạy lại để kiểm tra (không in giá trị)"],
    [`node ${P}/core/manual-runbook.mjs W/cases.md --out W/manual/ [--lang vi] [--all]`, "Case layer manual → file Excel cho người test tay: Hướng dẫn, dropdown Trạng thái tô màu, Tổng hợp tự đếm; không ghi đè file đã có"],
    [`node ${P}/core/split.mjs W/cases.md`, "Chia case cho các writer song song (bước 6): ưu tiên tốc độ — mỗi nhóm ≤ ~15 case E2E (tối đa 8 writer), E2E chia trước, đều tải — in sẵn bảng để đề xuất"],
    [`node ${P}/core/run.mjs <scope> --page-map [.,x?id=1]`, "Bản đồ trang cho E2E (bước 6): mỗi control một selector duy nhất, trạng thái hidden/disabled, container 0×0 → W/page-map.md (tự bật/tắt server; core/page-map.mjs --base <url> nếu server đã chạy)"],
    [`node ${P}/core/lint-tests.mjs <dir>...`, "Quét test: chờ cố định (sleep/waitForTimeout), chờ có timeout bị .catch nuốt lỗi, mật khẩu/token viết cứng, out của createRun không trùng tên file"],
    [`node ${P}/core/review-tests.mjs <dir>... [--cases W/cases.md] [--out W/existing-tests.md]`, "Soát test có sẵn (JS/TS, Java): không assert, assert yếu, chỉ check mock, tautology, mock chính thứ đang test, catch nuốt lỗi, skip/only; case nào chưa có test gắn tag"],
  ]],
  ["Chạy & report (bước 7–8)", [
    [`node ${P}/core/run.mjs <scope> [--only ut,api] [--env local] [--dry]`, "Bước 7 một lệnh: chạy mọi stack trong test.config.json (tự bật/tắt server nếu environments.<env>.server có), rồi collect + report HTML"],
    [`node ${P}/core/collect.mjs --cases W/cases.md --out W/results.json ...`, "Gom kết quả: --jest-json/--jest-dir, --junit, --e2e-dir, --api-dir, --manual <runbook đã điền>, --coverage, --diff, --data, --notes-dir; ca có Pre bị Fail → BLOCKED"],
    ["W/triage.md (templates/triage.md)", "Ghi kết luận của user cho test fail: app-correct / test-wrong / bug / spec-unclear; report hiện cạnh lỗi"],
    [`node ${P}/core/render-html.mjs W/results.json --out W/report/ [--keep]`, "Report HTML → W/report/index.html (ghi đè mỗi lần; --keep giữ bản có giờ trong history/): PASS/FAIL/BLOCKED/NOT RUN theo case, spec≠code, data đã tạo, API calls, coverage"],
    [`node ${P}/core/export-cases.mjs W/results.json --out W/report/ [--file <file tester>]`, "Xuất Excel: mẫu mặc định + bản copy file tester có kết quả/bằng chứng ghi đúng dòng (file gốc không đổi)"],
    [`node ${P}/core/cleanup-list.mjs W/data-created.md`, "Danh sách dữ liệu test cần dọn: xoá trên UI / cần BE-DB / đã xong (exit 1 = còn sót)"],
  ]],
  ["Biến môi trường", [
    ["E2E_HEADED=1  E2E_SLOWMO=<ms>", "Mở browser để xem (slow-mo chỉ khi muốn xem)"],
    ["run.mjs <scope> --failed  /  --cases ID,ID", "Chỉ chạy lại case chưa pass (kèm Pre) / các case đã chọn, giữ kết quả các case khác"],
    ["E2E_MERGE=1  /  API_MERGE=1", "Giữ kết quả cũ khi chạy lại (vẫn chạy mọi case)"],
    ["VUONG_TEST_GUARD=off  /  VUONG_TEST_GUARD_EXTRA=<regex>", "Tắt hook chặn lệnh nguy hiểm / thêm mẫu chặn riêng của project"],
  ]],
  ["Bảo trì plugin", [
    [`node ${P}/test/selftest.mjs`, "Tự kiểm tra mọi script (VT_PLAYWRIGHT_FROM=<dir> để chạy thêm check E2E)"],
    [`node ${P}/kit/build-cjs.mjs [--check]`, "Sinh fake-api.cjs từ fake-api.mjs"],
    ["hooks/guard-bash.mjs (tự bật)", "Chặn DROP/DELETE FROM, DB client, git reset --hard/clean/push -f, rm -r /, curl ghi"],
  ]],
  ["Thư viện nội bộ (không gọi trực tiếp)", [
    ["core/parsers.mjs, core/case-id.mjs, core/design-data.mjs, core/code-ref.mjs, core/cases-check.mjs, core/cases-page-html.mjs, core/cases-fix.mjs, core/source-paths.mjs, core/report-style.mjs, core/report-parts.mjs, core/report-design.mjs, core/page-tokens.mjs, core/brand.mjs, core/coverage.mjs, core/ooxml.mjs, kit/env.mjs", "Đọc cases/diff/junit/jest/e2e, quy tắc ID case TC-<anchor>-<NN>, đọc design-data.json của vuong-design (frame, ID node), tìm ID thiết kế → file:dòng trong mã nguồn cho ca Fail, lint + độ phủ của cases.md, HTML trang duyệt case, sửa cases.md từ trang (Not covered / Source / BLOCKED), đường dẫn tài liệu từ spec-sources.md, CSS báo cáo, lý do NOT RUN + kết luận run của báo cáo, khối Design & code của ca Fail trong báo cáo (crop thiết kế + file:dòng), màu + logo vuong-test (dùng chung), coverage istanbul/JaCoCo, đọc/ghi xlsx/docx, guard môi trường + che secret, verify() (Expected/Actual)"],
  ]],
];

const q = (process.argv[2] || "").toLowerCase();
const width = 62;
let shown = 0;
console.log(`vuong-test — lệnh (${P} = thư mục plugin; W = test-work/<scope>/)\n`);
for (const [title, rows] of GROUPS) {
  const hit = rows.filter(([c, d]) => !q || `${title} ${c} ${d}`.toLowerCase().includes(q));
  if (!hit.length) continue;
  console.log(`${title}`);
  for (const [c, d] of hit) {
    shown++;
    console.log(c.length > width ? `  ${c}\n  ${" ".repeat(width)}  ${d}` : `  ${c.padEnd(width)}  ${d}`);
  }
  console.log("");
}
if (!shown) console.log(`Không có lệnh nào khớp "${q}".`);
console.log("Chi tiết: references/ (config.md, layers.md, stacks/*.md) và skills/vuong-test/SKILL.md");

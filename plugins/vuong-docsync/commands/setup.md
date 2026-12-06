---
description: (Người vận hành, một lần) cấu hình sync cho dự án: tạo docsync.json, đăng nhập Microsoft, kiểm tra thư mục tài liệu
argument-hint: "[--client-id ID --tenant TENANT --folder LINK | --local <thư mục>] [--remote <git url mirror>]"
---

One-time setup of the machine (or server) that runs the sync for a project. Team members who only read the mirror
do not need this: they clone the mirror and ask.

1. If $ARGUMENTS already gives `--client-id`, `--tenant` and `--folder` (or `--local`), skip to step 3.
2. Ask the user, in one message, for what is missing:
   - **Application (client) ID** and **Directory (tenant) ID**: from the project's IT (the app IT registered for
     docsync in the company tenant). Never suggest an app or account outside the company.
   - **SharePoint folder link**: the folder holding the Excel documents, copied from the browser.
   - No IT answer yet: a **local folder** with the Excel files downloaded instead (`--local`).
   - Optional: the git URL of the team's mirror repo (`--remote`).
3. From the folder where the project's sync should live (ask if unclear; not inside the plugin), run
   `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py" setup <options>` (Windows: `py -3` instead of `python3`).
   - It never overwrites an existing `docsync.json`; it says so and only runs the checks.
   - The first sign-in prints a Microsoft device-login message (a URL and a code): show it exactly, and wait.
4. Show the `✓` / `✗` lines. On `✗`, say what to install or fix. Then suggest `/vuong-docsync:sync --open`.

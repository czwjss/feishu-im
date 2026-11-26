---
name: feishu-openapi-explorer
description: Discover and execute any Feishu OpenAPI endpoint across all 21 aligned domains (Calendar, Bitable/Base, Sheets, Task, Approval, Mail, Minutes, VC, OKR, etc.) using open.feishu.cn/llms.txt and the feishu_api escape hatch.
---

# Feishu OpenAPI Explorer (L3 Escape Hatch)

Because this plugin aligns its app & user scopes with the official `lark-cli` 21-domain catalog, you can work with Calendar, Base (Bitable), Sheets, Tasks, Approvals, Mail, Minutes, VC, OKR, Slides, and Attendance with **zero new plugin code**.

## Step-by-Step Workflow
1. **Locate the exact endpoint**:
   - Read `https://open.feishu.cn/llms.txt` to find the module index (`llms-<module>.txt`).
   - Any Feishu Open Platform doc URL returns clean Markdown when `.md` is appended.
2. **Execute via `feishu_api`**:
   - Pass relative path (e.g. `calendar/v4/calendars`, `bitable/v1/apps/:token/tables`, `task/v2/tasks`), `method`, `params`, `body`, and `identity` (`"bot"` or `"user"`).
   - Set `pageAll: true` for standard `items + page_token + has_more` list endpoints.
   - `DELETE` requests require `confirm: true` after user approval.
3. **Promote repeated workflows**:
   - When a multi-step domain workflow becomes recurring, save it as a reusable custom skill under `~/.dsh/feishu-skills/<skill-name>/SKILL.md` (or via the Management Console Skills tab).

---
name: feishu-shared
description: Feishu identity routing (bot vs user), permission self-healing (99991672 vs 99991679), and high-risk write confirmation rules. Load whenever working across Feishu tools or handling Feishu errors.
---

# Feishu Shared Rules

## 1. Identity Selection (`identity: "auto" | "bot" | "user"`)
- **Use `"bot"`** when replying inside a bot-managed chat, posting notifications/reports as the assistant, or reading chats the bot belongs to.
- **Use `"user"`** when the user asks to act as themselves ("以我本人发", "查我的私聊/群", "看我自己的云盘/文档/知识库/日程").
- **`"auto"`** defaults to `"bot"` in regular chats and switches automatically when a tool or context explicitly prefers `"user"`.

## 2. Permission Self-Healing (Do NOT Blindly Retry)
Every Feishu tool returns a structured error envelope `{ ok: false, error: { type, subtype, code, retryable, missingScopes, consoleUrl, hint } }`:
- **`99991672` (`app_scope_not_applied`)**: The Feishu app lacks Open Platform scopes. Share the returned `consoleUrl` directly with the user/admin so they can scan once to grant the exact missing scopes. Never retry in a loop.
- **`99991679` (`user_scope_missing`)**: The app has the scope, but the user's personal OAuth token has not granted it yet. Ask the user to re-authorize / incrementally grant `missingScopes` in the Feishu Management Console.
- **`retryable: false`**: Stop retrying immediately and explain the concrete reason and next action to the user.

## 3. High-Risk Write Confirmation
- Before deleting cloud files/Wiki nodes (`confirm: true`), recalling messages you did not just send, or executing destructive `DELETE` calls through `feishu_api`, summarize the exact target and ask the user to confirm first.

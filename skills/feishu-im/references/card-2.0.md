# Feishu Card JSON 2.0 Quick Reference

Use Card 2.0 only when structured layout or interactive actions add clear value over a `post` markdown bubble.

## Minimal Valid Structure
```json
{
  "schema": "2.0",
  "config": {
    "update_multi": true,
    "wide_screen_mode": true
  },
  "header": {
    "template": "blue",
    "title": { "tag": "plain_text", "content": "Report Title" }
  },
  "body": {
    "elements": [
      { "tag": "markdown", "content": "**Summary**\n- Item 1\n- Item 2" }
    ]
  }
}
```

## Hard Constraints (Avoid 400 / 230099 Errors)
1. **Never embed local file paths** like `![img](/path/to/a.png)` inside card markdown — Feishu rejects non-`img_v...` keys with `200570` / `230099`. Upload the image first or send it separately with `format: "image"`.
2. **Payload limit**: Keep total card JSON under 30 KB; split long outputs into sequential messages.
3. **Component placement**:
   - `table` elements must sit directly under `body.elements`, not nested inside columns or collapsible panels.
   - `collapsible_panel` cannot contain `form` containers.
4. **Header templates**: `blue`, `wathet`, `turquoise`, `green`, `yellow`, `orange`, `red`, `carmine`, `violet`, `purple`, `indigo`, `grey`.

---
name: model-usage
description: Open and inspect the Model Usage Monitor dashboard (Gemini rolling 5h/7d quota estimate, cache hit rate, input/output tokens, and per-model breakdown) from local Antigravity conversation logs. Use when the user asks about token usage, model traffic, quota remaining, or Model 用量監控.
---

# Model Usage Monitor

Call the `open_model_usage` tool from the `model-usage_usage-monitor` MCP server to open the interactive **Model Usage** dashboard (and retrieve a live summary of token usage).

- Optional argument `range`: one of `"5h"`, `"24h"` (default), `"7d"`, `"30d"`, `"all"`.
- Users can also open the full-page **Model Usage** view directly from the left sidebar or from the side-pane `+` menu.

# Strict Absolute Momentum (Solana 1h paper)

Deterministic TypeScript paper bot (`main.ts`, vendored `vendor/makefun-bars.ts`). Every 12h it holds only symbols up >2% over 12h and above EMA12, top 3 by volatility-adjusted return at 25% each; otherwise cash. Early bar-6 entry only on a very strong tape. Hourly stop-loss. Tiny periodic sleeve meets the minimum-trade guardrail in dead windows.

# Hourly Solana bars bot (resubmit push, 2026-12-28)

Practice window: cap-ledger schedule solved offline with a segmented LP over the
published dev bars (concave fee/slippage/pool-impact fill curves, 25% decision-close
weight cap, buys funded only by settled cash), polished by exact-simulator coordinate
descent. The bot replays the ledger against its live account with exact cap-room and
settled-cash clipping.

Final window: causal deep-washout rider (eight-bar washout entry with bounce confirm,
bounce/time/hard-stop exits, small strict-trend sleeve, cash otherwise, late
minimum-trades probe guard). Deterministic, no network, no secrets.

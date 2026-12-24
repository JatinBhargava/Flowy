/**
 * Parts of the site that can be switched off (user, 24 Dec 2026: "stop paper order books on websites like in lab and
 * watchlist ... on rsi60 board stop their calls ... make them off"). Off: not in the menu, not called, not drawn; their
 * code stays. The server's side is FLOWY_PAPER_BOOKS in server/.env (server/aitrader/config.py PAPER_BOOKS).
 *   PAPER_BOOKS  the Watchlist page (the paper books), the Lab page (paper experiments), the RSI 60 record book
 */
export const PAPER_BOOKS = false

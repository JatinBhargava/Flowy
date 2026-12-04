const NS = "http://www.w3.org/2000/svg";
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const DOW = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const REASONS = { SL: "Stop-loss", TARGET: "Target", EMA_REVERSAL: "EMA reversal", EOD: "Square-off 15:15", STALE_OVERNIGHT: "Overnight gap" };

// ---------------------------------------------------------------- helpers
function s(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
function stext(parent, x, y, text, attrs = {}) { const t = s("text", { x, y, ...attrs }, parent); t.textContent = text; return t; }
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const k in props) {
    if (k === "class") e.className = props[k];
    else if (k === "text") e.textContent = props[k];
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), props[k]);
    else e.setAttribute(k, props[k]);
  }
  for (const c of kids) if (c != null) e.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  return e;
}
const inr = (v, d = 0) => Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (v, d = 0) => (v < 0 ? "−₹" : "₹") + inr(v, d);
const signed = (v, d = 0) => (v > 0 ? "+₹" : v < 0 ? "−₹" : "₹") + inr(v, d);
const num = (v, d = 2) => v == null ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
function compact(v) {
  const a = Math.abs(v), sg = v < 0 ? "−" : "";
  if (a >= 1e7) return sg + "₹" + +(a / 1e7).toFixed(2) + "Cr";
  if (a >= 1e5) return sg + "₹" + +(a / 1e5).toFixed(2) + "L";
  if (a >= 1e3) return sg + "₹" + +(a / 1e3).toFixed(1) + "K";
  return sg + "₹" + a.toFixed(0);
}
const plain = v => v.toLocaleString("en-IN", { maximumFractionDigits: 0 });
const pnlClass = v => v > 0 ? "pos-text" : v < 0 ? "neg-text" : "";
const mins = t => +t.slice(11, 13) * 60 + +t.slice(14, 16);
const hhmm = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
function dayLabel(d, withDow = false) {
  const dt = new Date(d + "T00:00:00");
  return (withDow ? DOW[dt.getDay()] + " " : "") + dt.getDate() + " " + MON[dt.getMonth()];
}
function niceTicks(lo, hi, n = 5) {
  if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
  if (lo === hi) { lo -= 1; hi += 1; }
  const raw = (hi - lo) / Math.max(1, n), mag = 10 ** Math.floor(Math.log10(raw)), norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
function minmax(arrs) { let lo = Infinity, hi = -Infinity; for (const a of arrs) for (const v of a) if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; }

// ---------------------------------------------------------------- tooltip
const tip = document.getElementById("tip");
function showTip(evt, title, rows) {
  tip.replaceChildren(h("div", { class: "tip-title", text: title }));
  for (const r of rows) {
    const row = h("div", { class: "tip-row" });
    const key = h("span", { class: "key" + (r.color ? "" : " blank") });
    if (r.color) key.style.background = r.color;
    const b = h("b", { text: r.value }); if (r.cls) b.className = r.cls;
    row.append(key, b, h("span", { class: "tip-label", text: r.label }));
    tip.appendChild(row);
  }
  tip.hidden = false;
  const pad = 14, rect = tip.getBoundingClientRect();
  let x = evt.clientX + pad, y = evt.clientY + pad;
  if (x + rect.width > innerWidth - 8) x = evt.clientX - rect.width - pad;
  if (y + rect.height > innerHeight - 8) y = evt.clientY - rect.height - pad;
  tip.style.left = Math.max(8, x) + "px"; tip.style.top = Math.max(8, y) + "px";
}
const hideTip = () => { tip.hidden = true; };
function centerEvt(el) { const r = el.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; }

// ---------------------------------------------------------------- plot frame + crosshair
function frame(box, { height, yLo, yHi, yFmt = compact, yTicks, padL = 64, padR = 16, padT = 10, padB = 24 }) {
  const W = Math.max(box.clientWidth, 280);
  const svg = s("svg", { width: W, height, viewBox: `0 0 ${W} ${height}`, class: "plot", role: "img" });
  box.replaceChildren(svg);
  const L = padL, R = W - padR, T = padT, B = height - padB;
  const ticks = yTicks || niceTicks(yLo, yHi, Math.max(2, Math.round((B - T) / 48)));
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const y = v => B - (v - y0) / (y1 - y0) * (B - T);
  const g = s("g", {}, svg);
  for (const t of ticks) {
    const yy = Math.round(y(t)) + 0.5;
    s("line", { x1: L, x2: R, y1: yy, y2: yy, class: "grid" }, g);
    stext(g, L - 8, yy, yFmt(t), { "text-anchor": "end", "dominant-baseline": "middle" });
  }
  return { svg, W, L, R, T, B, y };
}
function xLabels(P, items, minGap = 64) {
  let last = -Infinity;
  for (const it of items) {
    if (it.x - last < minGap || it.x < P.L - 1 || it.x > P.R + 1) continue;
    stext(P.svg, it.x, P.B + 16, it.label, { "text-anchor": it.x > P.R - 20 ? "end" : "middle" });
    last = it.x;
  }
}
function makeGroup(n, tipFn) {
  const g = { n, plots: [], cur: null,
    set(i, evt) { i = Math.max(0, Math.min(n - 1, i)); g.cur = i; g.plots.forEach(p => p.setI(i)); const t = tipFn(i); showTip(evt, t.title, t.rows); },
    clear() { g.plots.forEach(p => p.clear()); hideTip(); } };
  return g;
}
function attachCross(group, P, xi, iOf, dotSpecs = [], label = "chart") {
  const cross = s("line", { y1: P.T, y2: P.B, class: "cross" }, P.svg); cross.style.display = "none";
  const dots = dotSpecs.map(d => ({ ...d, el: s("circle", { r: 4, class: "cdot", style: `fill:${d.color}` }, P.svg) }));
  dots.forEach(d => d.el.style.display = "none");
  group.plots.push({
    setI(i) { const x = xi(i); cross.setAttribute("x1", x); cross.setAttribute("x2", x); cross.style.display = "";
      for (const d of dots) { const v = d.val(i); if (v == null) { d.el.style.display = "none"; continue; }
        d.el.setAttribute("cx", x); d.el.setAttribute("cy", P.y(v)); d.el.style.display = ""; } },
    clear() { cross.style.display = "none"; dots.forEach(d => d.el.style.display = "none"); } });
  const ov = s("rect", { x: P.L, y: P.T, width: Math.max(0, P.R - P.L), height: Math.max(0, P.B - P.T), class: "overlay", tabindex: 0, "aria-label": label + " — use arrow keys to read values" }, P.svg);
  ov.addEventListener("pointermove", e => { const r = P.svg.getBoundingClientRect(); group.set(iOf(e.clientX - r.left), e); });
  ov.addEventListener("pointerleave", () => group.clear());
  const keyEvt = () => { const r = P.svg.getBoundingClientRect(); return { clientX: r.left + xi(group.cur), clientY: r.top + P.T + 20 }; };
  ov.addEventListener("focus", () => { if (group.cur == null) group.cur = group.n - 1; group.set(group.cur, keyEvt()); });
  ov.addEventListener("blur", () => group.clear());
  ov.addEventListener("keydown", e => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9 }[e.key];
    if (step == null) return; e.preventDefault();
    group.cur = Math.max(0, Math.min(group.n - 1, (group.cur ?? 0) + step)); group.set(group.cur, keyEvt());
  });
}
function linePath(vals, xi, y) {
  let d = "", pen = false;
  vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? "L" : "M") + xi(i).toFixed(1) + "," + y(v).toFixed(1); pen = true; });
  return d;
}
function barPathV(x, yb, yv, w, r) {
  const hh = Math.abs(yb - yv); if (hh < 0.5) return `M${x},${yb - 0.5}h${w}v1h${-w}Z`;
  r = Math.min(r, hh, w / 2);
  return yv < yb
    ? `M${x},${yb}V${yv + r}Q${x},${yv} ${x + r},${yv}H${x + w - r}Q${x + w},${yv} ${x + w},${yv + r}V${yb}Z`
    : `M${x},${yb}V${yv - r}Q${x},${yv} ${x + r},${yv}H${x + w - r}Q${x + w},${yv} ${x + w},${yv - r}V${yb}Z`;
}
function barPathH(xb, y, xv, hgt, r) {
  const w = xv - xb; if (w < 0.5) return `M${xb},${y}h1v${hgt}h-1Z`;
  r = Math.min(r, w, hgt / 2);
  return `M${xb},${y}H${xv - r}Q${xv},${y} ${xv},${y + r}V${y + hgt - r}Q${xv},${y + hgt} ${xv - r},${y + hgt}H${xb}Z`;
}


function legendSvg(kind) {
  const v = s("svg", { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true" });
  if (kind === "candle") { s("rect", { x: 1.5, y: 3, width: 4, height: 8, style: "fill:var(--surface);stroke:var(--candle)" }, v); s("rect", { x: 8.5, y: 3, width: 4, height: 8, style: "fill:var(--candle)" }, v); }
  if (kind === "ce") s("path", { d: "M7,2L12,11H2Z", style: "fill:var(--ink)" }, v);
  if (kind === "pe") s("path", { d: "M7,12L12,3H2Z", style: "fill:var(--ink)" }, v);
  if (kind === "win" || kind === "loss") s("circle", { cx: 7, cy: 7, r: 5, style: `fill:var(${kind === "win" ? "--good" : "--bad"})` }, v);
  return v;
}

// ---------------------------------------------------------------- theme
function initTheme() {
  const btn = document.getElementById("themeBtn"), modes = ["auto", "light", "dark"];
  let i = 0;
  try { const saved = localStorage.getItem("aitrader-theme"); if (saved) i = Math.max(0, modes.indexOf(saved)); } catch (e) {}
  const apply = () => { const m = modes[i]; if (m === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = m;
    btn.textContent = "Theme: " + m; try { localStorage.setItem("aitrader-theme", m); } catch (e) {} };
  btn.addEventListener("click", () => { i = (i + 1) % modes.length; apply(); });
  apply();
}

// ---------------------------------------------------------------- intraday chart (shared by dashboard + live board)
const SESSION_OPEN = 9 * 60 + 15;
function intradayLegend() {
  return h("div", { class: "legend" },
    h("span", { class: "item" }, h("span", { class: "lk", style: "background:var(--s-ema5)" }), "EMA 5"),
    h("span", { class: "item" }, h("span", { class: "lk", style: "background:var(--s-ema15)" }), "EMA 15"),
    h("span", { class: "item" }, h("span", { class: "lk", style: "background:var(--s-vwap)" }), "VWAP"),
    h("span", { class: "item" }, legendSvg("candle"), "Candle (hollow = up, filled = down)"),
    h("span", { class: "item" }, legendSvg("ce"), "CE entry"), h("span", { class: "item" }, legendSvg("pe"), "PE entry"),
    h("span", { class: "item" }, legendSvg("win"), "Exit, profit"), h("span", { class: "item" }, legendSvg("loss"), "Exit, loss"));
}

/* boxes: {price, rsi, adx} containers · d: {t, open, high, low, close, ema_fast, ema_slow, vwap, rsi, adx}
   trades: [{id, side, symbol, et, es, ep, xt?, xs?, xp?, net?, reason?}] (no xt = still open)
   o: {interval, strategy, selected, onTrade, dayLabel} */
function drawIntraday(boxes, d, trades, o) {
  const n = d.t.length, iv = o.interval, st = o.strategy;
  if (!n) {
    boxes.price.replaceChildren(h("p", { class: "empty", text: "Waiting for the first candle of the session…" }));
    boxes.rsi.replaceChildren(); boxes.adx.replaceChildren(); return;
  }
  const slots = Math.max(Math.ceil(375 / iv), Math.floor((mins(d.t[n - 1]) - SESSION_OPEN) / iv) + 1);
  const ks = d.t.map(t => Math.floor((mins(t) - SESSION_OPEN) / iv));
  const op = d.open, hi = d.high, lo = d.low, c = d.close, e5 = d.ema_fast, e15 = d.ema_slow, vw = d.vwap, rsi = d.rsi, adx = d.adx;
  const markerPts = trades.flatMap(tr => [tr.es, tr.xs]).filter(v => v != null);
  const [plo, phi] = minmax([lo, hi, e5, e15, vw, markerPts]);
  const pad = (phi - plo) * 0.04 || 5;
  const P = frame(boxes.price, { height: o.height || 340, yLo: plo - pad, yHi: phi + pad, yFmt: plain, padB: 8 });
  const band = (P.R - P.L) / slots, xu = u => P.L + u * band, xc = i => xu(ks[i] + 0.5);
  const xt = time => xu((mins(time) - SESSION_OPEN) / iv);
  const iOf = px => { const u = (px - P.L) / band - 0.5; let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(ks[i] - u) < Math.abs(ks[best] - u)) best = i; return best; };

  const cw = Math.max(1, Math.min(9, band * 0.62));
  const cg = s("g", {}, P.svg);
  for (let i = 0; i < n; i++) {
    const x = xc(i), up = c[i] >= op[i];
    s("line", { x1: x, x2: x, y1: P.y(hi[i]), y2: P.y(lo[i]), style: "stroke:var(--candle);stroke-width:1" }, cg);
    const top = P.y(Math.max(op[i], c[i])), bot = P.y(Math.min(op[i], c[i]));
    s("rect", { x: x - cw / 2, y: top, width: cw, height: Math.max(1, bot - top), rx: 1,
      style: up ? "fill:var(--surface);stroke:var(--candle);stroke-width:1" : "fill:var(--candle)" }, cg);
  }
  for (const [vals, col] of [[vw, "--s-vwap"], [e15, "--s-ema15"], [e5, "--s-ema5"]])
    s("path", { d: linePath(vals, xc, P.y), class: "line", style: `stroke:var(${col})` }, P.svg);

  const mg = s("g", {});
  for (const tr of trades) {
    const x1 = xt(tr.et), y1 = P.y(tr.es), sel = o.selected === tr.id, open = !tr.xt;
    const sz = sel || open ? 9 : 7;
    let x2, y2;
    if (!open) {
      x2 = xt(tr.xt); y2 = P.y(tr.xs);
      s("line", { x1, y1, x2, y2, class: "conn", style: sel ? "opacity:1;stroke:var(--ink)" : "" }, mg);
    }
    const tri = tr.side === "CE" ? `M${x1},${y1 - sz}L${x1 + sz},${y1 + sz * 0.8}L${x1 - sz},${y1 + sz * 0.8}Z`
                                 : `M${x1},${y1 + sz}L${x1 + sz},${y1 - sz * 0.8}L${x1 - sz},${y1 - sz * 0.8}Z`;
    s("path", { d: tri, style: "fill:var(--ink);stroke:var(--surface);stroke-width:2;paint-order:stroke" }, mg);
    if (open) {
      stext(mg, Math.min(Math.max(x1, P.L + 30), P.R - 30), tr.side === "CE" ? y1 + 24 : y1 - 14, "open",
        { "text-anchor": "middle", class: "lbl-strong" });
    } else {
      s("circle", { cx: x2, cy: y2, r: sel ? 6.5 : 5, style: `fill:var(${tr.net > 0 ? "--good" : "--bad"});stroke:var(--surface);stroke-width:2` }, mg);
      stext(mg, Math.min(Math.max(x2, P.L + 30), P.R - 30), tr.side === "CE" ? y2 - 12 : y2 + 20, signed(tr.net),
        { "text-anchor": "middle", class: sel ? "lbl-strong" : "" });
    }
    const spots = open ? [[x1, y1, "entry"]] : [[x1, y1, "entry"], [x2, y2, "exit"]];
    for (const [hx, hy, kind] of spots) {
      const hit = s("circle", { cx: hx, cy: hy, r: 12, class: "hit", tabindex: 0, "aria-label": `Trade ${tr.id} ${kind}` }, mg);
      const rows = [{ value: `${tr.et.slice(11)} @ ₹${num(tr.ep)}`, label: `Buy (spot ${plain(tr.es)})` }];
      if (open) rows.push({ value: tr.ltp != null ? `₹${num(tr.ltp)}` : "—", label: "Now (open position)" });
      else rows.push({ value: `${tr.xt.slice(11)} @ ₹${num(tr.xp)}`, label: `Sell (spot ${plain(tr.xs)})` },
                     { value: signed(tr.net), label: `Net · ${REASONS[tr.reason] || tr.reason}`, cls: pnlClass(tr.net) });
      const show = ev => showTip(ev, `${open ? "Open position" : "Trade #" + tr.id} · ${tr.symbol}`, rows);
      hit.addEventListener("pointermove", show); hit.addEventListener("focus", () => show(centerEvt(hit)));
      hit.addEventListener("pointerleave", hideTip); hit.addEventListener("blur", hideTip);
      if (o.onTrade && !open) hit.addEventListener("click", () => o.onTrade(tr.id));
    }
  }

  const R = frame(boxes.rsi, { height: 110, yTicks: [0, 25, 50, 75, 100], yFmt: v => String(v), padB: 8 });
  s("rect", { x: R.L, y: R.y(st.rsi_ce_max), width: R.R - R.L, height: R.y(st.rsi_ce_min) - R.y(st.rsi_ce_max), style: "fill:var(--pos-wash)" }, R.svg);
  s("rect", { x: R.L, y: R.y(st.rsi_pe_max), width: R.R - R.L, height: R.y(st.rsi_pe_min) - R.y(st.rsi_pe_max), style: "fill:var(--neg-wash)" }, R.svg);
  stext(R.svg, R.R - 4, R.y(st.rsi_ce_max) + 10, "CE zone", { "text-anchor": "end", class: "zone-label" });
  stext(R.svg, R.R - 4, R.y(st.rsi_pe_min) - 4, "PE zone", { "text-anchor": "end", class: "zone-label" });
  s("path", { d: linePath(rsi, xc, R.y), class: "line", style: "stroke:var(--ink2)" }, R.svg);

  const [, amax] = minmax([adx, [st.adx_min]]);
  const A = frame(boxes.adx, { height: 110, yLo: 0, yHi: Math.max(40, amax), yFmt: v => String(v) });
  const ya = Math.round(A.y(st.adx_min)) + 0.5;
  s("line", { x1: A.L, x2: A.R, y1: ya, y2: ya, style: "stroke:var(--ink2);stroke-width:1" }, A.svg);
  stext(A.svg, A.R - 4, ya - 4, `ADX ${st.adx_min}`, { "text-anchor": "end", class: "zone-label" });
  s("path", { d: linePath(adx, xc, A.y), class: "line", style: "stroke:var(--ink2)" }, A.svg);
  const hourTicks = [];
  for (let m = 600; m <= 900; m += 60) hourTicks.push({ x: xu((m - SESSION_OPEN) / iv), label: hhmm(m) });
  xLabels(A, hourTicks, 44);

  const g = makeGroup(n, i => ({ title: `${o.dayLabel || ""} · ${d.t[i].slice(11)}–${hhmm(mins(d.t[i]) + iv)}`, rows: [
    { value: `${num(op[i])} / ${num(hi[i])} / ${num(lo[i])} / ${num(c[i])}`, label: "O / H / L / C" },
    { value: num(e5[i]), label: "EMA 5", color: "var(--s-ema5)" }, { value: num(e15[i]), label: "EMA 15", color: "var(--s-ema15)" },
    { value: num(vw[i]), label: "VWAP", color: "var(--s-vwap)" }, { value: num(rsi[i], 1), label: "RSI 14", color: "var(--ink2)" },
    { value: num(adx[i], 1), label: "ADX 14", color: "var(--ink2)" }] }));
  attachCross(g, P, xc, iOf, [], "Price chart");
  attachCross(g, R, xc, iOf, [{ color: "var(--ink2)", val: i => rsi[i] }], "RSI");
  attachCross(g, A, xc, iOf, [{ color: "var(--ink2)", val: i => adx[i] }], "ADX");
  P.svg.appendChild(mg);   // markers above the crosshair overlay so they stay hoverable
}

// ---------------------------------------------------------------- strategy boards: the "what to do" line on a plan card
// BUY = open a new position at the next open. EXIT = close a position you ALREADY hold; it is never a short sell.
function actionLine(side, sym, o) {
  const r = v => v == null ? "" : Math.round(v).toLocaleString("en-IN");
  if (side === "BUY") {
    if (!o.qty) return h("div", { class: "action buy" }, h("b", { text: "What to do: " }),
      `BUY signal for ${sym}, but with your capital and risk settings the quantity is 0 (see below), so skip it or change the settings.`);
    return h("div", { class: "action buy" }, h("b", { text: "What to do: " }),
      `BUY ${o.qty} ${sym} at tomorrow's open (≈ ₹${r(o.entry)})` + (o.stop ? `, stop-loss ₹${r(o.stop)}` : "") +
      (o.target ? `, target ₹${r(o.target)}` : "") + `. Then follow the exit rule.`);
  }
  const gain = (o.ret ?? 0) >= 0;
  return h("div", { class: "action exit" }, h("b", { text: "What to do: " }),
    `only if you hold ${sym} (bought on this signal, ${o.since} at ≈ ₹${r(o.entry)}): SELL it at tomorrow's open to ` +
    `${gain ? "book the profit" : "cut the loss"} (${o.ret >= 0 ? "+" : "−"}${Math.abs(o.ret).toFixed(1)}% so far). `,
    h("b", { text: "If you don't hold it: do nothing" }), " (this is not a short sell and not a new trade).");
}

// ---------------------------------------------------------------- hover help for icons and badges
// Hover (or keyboard-focus) any icon / badge to see what it means. Elements can carry their own text in data-tip;
// otherwise TIP_RULES below explain the common ones by class or leading symbol. Works on every page.
const PILL_TIPS = {
  "▲": "New signal on the last close: act at the next open (see the plan on the card).",
  "▼": "Short signal: sell short with futures at the next open (F&O stocks only), with the stop-loss above.",
  "◆": "Setup forming / watch: part of the conditions are met; waiting for the trigger.",
  "◇": "In the zone: all conditions are true now, but the fresh signal came on an earlier day.",
  "●": "Trade open: the strategy entered earlier and is holding; follow its exit rule.",
  "■": "Exit: sell (or buy back a short) at the next open, only if you hold this trade. It is not a short signal.",
  "✕": "Stop-loss hit: the trade is closed.",
  "✓": "Target hit: the trade is closed with a profit.",
};
const ACT_TIPS = {
  "BUY": "Open a new long at the next open, with the stop-loss and target shown.",
  "BUY (late)": "The buy signal came a few days ago but the conditions still hold: a late entry is still within the rule.",
  "SHORT": "Sell short with futures at the next open, with the stop-loss above and the target below.",
  "HOLD": "Keep the position; the trend is with you. Keep the stop-loss order in place.",
  "HOLD / ADD": "Healthy pullback inside the trend: hold, and you may add, with the stop-loss shown.",
  "HOLD WITH TIGHT STOP": "No clear trend: keep it only with the stop-loss shown; exit if it closes beyond it.",
  "BOOK PARTIAL PROFIT": "The move looks stretched: sell part and trail the stop on the rest.",
  "EXIT": "The trend is against your position: close it (or at least keep a tight stop).",
  "WATCH": "Trend is right and a pullback is starting: wait for the entry zone.",
  "WAIT": "Trend is right but there is no pullback yet: don't chase.",
  "AVOID": "Strong down-trend: no buy.",
  "NO TRADE": "No setup: the trends are not aligned.",
};
const STATE_TIPS = {
  active: "In progress: price broke the opening range and the trade is running.",
  wait: "Waiting: the opening range is set; no break yet.",
  forming: "Opening range still forming (the first minutes after 9:15).",
  target: "Trade over: the target was hit (+2R by default). The plan is finished for today; don't re-enter.",
  closed: "Trade over: neither target nor stop was hit, so it was squared off at 15:15 (result shown in R).",
  late: "Too late: price is already more than 1R past the entry without a target or stop; don't chase.",
  stopped: "Trade over: price hit the stop-loss (−1R). The plan is finished for today.",
  skip: "Skip: failed breakout (back inside the range) or choppy.",
};
const TIP_RULES = [
  [".pill", el => {
    const txt = el.textContent.trim();
    if (PILL_TIPS[txt[0]]) return PILL_TIPS[txt[0]];
    if (/^F&O · lot/.test(txt)) return "F&O stock: futures and options trade on it; one futures contract = this many shares.";
    if (/not F&O/.test(txt)) return "Not an F&O stock: it can't be shorted overnight; cash (delivery) trades only.";
    if (/time exit/.test(txt)) return "Time exit: the maximum holding time was reached, so the trade is closed.";
    if (/target exit/.test(txt)) return "Target exit: the 2R target was hit.";
    if (/stop exit/.test(txt)) return "Stop exit: the stop-loss was hit.";
    if (/^Closed/.test(txt)) return "The trade ended on the last candle (stop, target or time).";
    if (/Trend up|Up-trend/.test(txt)) return "Trend up but no trade right now.";
    if (/Trend down|Down-trend/.test(txt)) return "Trend down: no long trade.";
    if (/In cash/.test(txt)) return "Flat: the strategy holds no position.";
    if (/: (none|holding|signal|armed|buy|exit|sell|flat|up|down|above|below|trend|zone|watch|golden|death)$/.test(txt))
      return "This strategy's state on this stock: signal = act at the next open, armed / zone / watch = setting up, holding = trade open, none = nothing.";
    return null;
  }],
  [".grade", el => {
    const m = el.textContent.match(/(\w+)\s+(\d+)/);
    return m ? `Divergence strength ${m[2]} / 100 (${m[1]}): RSI gain between the lows (40) + lower second low (30) + oversold first low (30) + ` +
      `volume surge on the trigger (30), scaled to 100. Strong ≥ 60, medium 40–59, weak < 40. In the backtest strong setups did worst.` : null;
  }],
  [".ic.good", () => "✓ Supports a long trade."], [".ic.warn", () => "⚠ Caution: check this before acting."],
  [".ic.bad", () => "✕ Red flag."], [".ic.info", () => "• For information."],
  [".check .ic.ok, .chk-list .ok", () => "✓ This condition is met."], [".check .ic.no, .chk-list .no", () => "○ This condition is not met yet."],
  [".vd.persistent", () => "Persistent: a strong month pattern (|t| ≥ 3.5) that held in both halves of the history. Still not a forecast."],
  [".vd.possible", () => "Possible: the pattern agrees in both halves but is weak enough to be luck."],
  [".vd.none", () => "No pattern: the month's difference is within what luck produces."],
  [".act", el => ACT_TIPS[el.textContent.trim()] || null],
  [".badge", el => {
    const txt = el.textContent.trim();
    if (txt.startsWith("RVOL")) return "Relative volume: today's volume so far ÷ the average volume up to the same time on recent days. 2× or more = stock in play.";
    if (txt.startsWith("Gap")) return "Gap: today's open vs yesterday's close.";
    if (txt.startsWith("ATR")) return "ATR: the average daily range over 14 days, as % of the price (how much it usually moves).";
    if (txt.startsWith("Lot")) return "F&O lot size: shares in one futures contract.";
    return null;
  }],
  [".state .dot", el => STATE_TIPS[[...el.parentElement.classList].find(c => STATE_TIPS[c])] || null],
  [".schip", el => STATE_TIPS[[...el.classList].find(c => STATE_TIPS[c])] || (el.textContent.startsWith("All") ? "Show every status." : null)],
  [".rsi3 span", el => {
    const txt = el.textContent;
    if (txt.startsWith("Monthly")) return "Monthly RSI 14 (grandfather): GFS long needs above 60, GFS short below 40. Green = met.";
    if (txt.startsWith("Weekly")) return "Weekly RSI 14 (father): GFS long needs above 60, GFS short below 40. Green = met.";
    if (txt.startsWith("Daily")) return "Daily RSI 14 (son): GFS buy zone 35–45 (pullback), short zone 55–65 (bounce). Green = in the zone.";
    return null;
  }],
  [".side-long", () => "Long: buy first, sell later (profit if the price rises)."],
  [".side-short", () => "Short: sell first with futures, buy back later (profit if the price falls)."],
];
const TIP_SEL = "[data-tip], " + TIP_RULES.map(r => r[0]).join(", ");
function tipFor(el) {
  if (el.dataset && el.dataset.tip) return el.dataset.tip;
  for (const [sel, fn] of TIP_RULES) if (el.matches(sel)) { const t = fn(el); if (t) return t; }
  return null;
}
function showHelp(evt, el) {
  const text = tipFor(el);
  if (!text || !tip) return false;
  const host = el.closest("dialog[open]") || document.body;            // a modal dialog sits above the page
  if (tip.parentElement !== host) host.appendChild(tip);
  tip.replaceChildren(h("div", { class: "tip-help", text }));
  tip.hidden = false;
  const r = tip.getBoundingClientRect(), pad = 14;
  let x = evt.clientX + pad, y = evt.clientY + pad;
  if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - pad;
  if (y + r.height > innerHeight - 8) y = evt.clientY - r.height - pad;
  tip.style.left = Math.max(8, x) + "px"; tip.style.top = Math.max(8, y) + "px";
  return true;
}
let helpEl = null;
document.addEventListener("mouseover", e => {
  const el = e.target.closest && e.target.closest(TIP_SEL);
  if (el === helpEl) return;
  helpEl = el;
  if (!el || !showHelp(e, el)) { if (tip && tip.querySelector(".tip-help")) tip.hidden = true; }
});
document.addEventListener("mousemove", e => { if (helpEl && tip && !tip.hidden && tip.querySelector(".tip-help")) showHelp(e, helpEl); });
document.addEventListener("focusin", e => {
  const el = e.target.closest && e.target.closest(TIP_SEL);
  if (el) { const r = el.getBoundingClientRect(); showHelp({ clientX: r.left + r.width / 2, clientY: r.bottom }, el); }
});
document.addEventListener("focusout", () => { if (tip && tip.querySelector(".tip-help")) tip.hidden = true; });
// keyboard users: make the icons focusable so the explanation can be read without a mouse
new MutationObserver(() => {
  for (const el of document.querySelectorAll(".ic, .grade, .vd, .rsi3 span, .state .dot, svg [data-tip]"))
    if (!el.hasAttribute("tabindex")) { el.setAttribute("tabindex", "0"); const t = tipFor(el); if (t) el.setAttribute("aria-label", (el.textContent.trim() ? el.textContent.trim() + ": " : "") + t); }
}).observe(document.body, { childList: true, subtree: true });

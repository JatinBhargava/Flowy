const bare = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, ""); // "m&m", "mm" and "M & M" are the same

/** What matches the typed letters: symbols that start with them, then symbols and then company names that hold them. */
export function search<X>(all: X[], typed: string, sym: (x: X) => string, name: (x: X) => string = () => ""): X[] {
  const q = bare(typed);
  if (!q) return [];
  const rank = (x: X) => (bare(sym(x)).startsWith(q) ? 0 : bare(sym(x)).includes(q) ? 1 : bare(name(x)).includes(q) ? 2 : 3);
  return all.map((x) => ({ x, r: rank(x) })).filter(({ r }) => r < 3).sort((a, b) => a.r - b.r || sym(a.x).localeCompare(sym(b.x))).map(({ x }) => x);
}

import { useState } from "react";

import { Stock } from "@/components/stock";
import { Card, Note, Screen, Seg, T } from "@/components/ui";
import { livePx, useBoards } from "@/lib/boards";
import { dm } from "@/lib/format";
import { tt } from "@/lib/i18n";

type View = "all" | "near" | "list";

export default function Stocks() {
  const { stocks, pulse } = useBoards();
  const [view, setView] = useState<View>("all");
  const d = stocks.data;
  const rows = (d?.rows ?? []).map((x) => livePx(x, pulse.data, d?.session));
  const pass = rows.filter((x) => x.all);
  const near = rows.filter((x) => !x.all && x.miss.length === 1);
  const shown = view === "all" ? pass : view === "near" ? near : rows;
  const live = pulse.data && pulse.data.day === d?.session ? ` · ${tt("prices live {0}", { 0: pulse.data.at })}` : "";
  return (
    <Screen title="RSI 60" sub={d?.session ? `${dm(d.session)} · ${tt("checked {0}", { 0: d.computed?.slice(0, 5) ?? "—" })}${live}` : undefined}
      refresh={() => Promise.all([stocks.refresh(), pulse.refresh()])}>
      <Seg<View> label={tt("Show")} value={view} onChange={setView}
        options={[["all", tt("Passing {0}", { 0: pass.length })], ["near", tt("One short {0}", { 0: near.length })], ["list", tt("All {0}", { 0: rows.length })]]} />
      {stocks.failed && d && <T s={12} soft>{tt("Could not update. Showing the last saved board.")}</T>}
      {shown.length ? (
        <Card>{shown.map((x) => <Stock key={x.sym} x={x} level={60} />)}</Card>
      ) : (
        <Note>{d?.rows ? tt("No stock here right now.") : stocks.failed ? tt("Could not load. Pull down to try again.") : tt("Loading…")}</Note>
      )}
    </Screen>
  );
}

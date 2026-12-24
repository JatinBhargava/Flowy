import { useRouter } from "expo-router";
import { memo, useState } from "react";
import { Pressable, View } from "react-native";

import { Stock, StockSheet } from "@/components/stock";
import { Row as TradeRow } from "@/components/trade";
import { Chip, Empty, IconButton, Note, Page, Rows, SIDE, T, Wrap } from "@/components/ui";
import { type Boards, type Row, rowAt, useTabBoards } from "@/lib/boards";
import { type Item, useBucket } from "@/lib/bucket";
import { dm, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

/** A ticked stock that is not on today's board. */
function Away({ i }: { i: Item }) {
  const b = useBucket();
  return (
    <TradeRow name={i.sym} pill={tt("Not on today's list")} mood="off" value={price(i.added_price)} change={dm(i.added_at)}
      fold={() => <>{i.name ? <T s={12} soft>{i.name}</T> : null}<Wrap><Chip tall icon="trash-outline" text={tt("Remove from watchlist")} onPress={() => b.toggle(i.sym, i.name, i.added_price)} /></Wrap></>} />
  );
}

/** Stays until it is used or closed, so that a slip can still be put right later. */
function Undo() {
  const th = useTheme();
  const { removed, undo, forget } = useBucket();
  const last = removed[removed.length - 1];
  if (!last) return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", minHeight: 52, marginHorizontal: SIDE, marginBottom: SIDE, paddingLeft: 16, borderRadius: 16, backgroundColor: th.brandBg }}>
      <T numberOfLines={1} style={{ flex: 1 }}>{tt("{0} removed", { 0: last.sym })}</T>
      <Pressable accessibilityRole="button" accessibilityLabel={`${tt("Undo")}: ${last.sym}`} onPress={undo} style={({ pressed }) => ({ height: 48, justifyContent: "center", paddingHorizontal: 16, opacity: pressed ? 0.6 : 1 })}><T b c={th.brand}>{tt("Undo")}</T></Pressable>
      <IconButton icon="close" label={tt("Close")} onPress={forget} />
    </View>
  );
}

/** On screen: live; hidden: as it was left (useTabBoards). */
export default function Bucket() {
  return <BucketBody boards={useTabBoards()} />;
}
const BucketBody = memo(function BucketBody({ boards }: { boards: Boards }) {
  const { stocks, pulse, r5 } = boards;
  const b = useBucket();
  const router = useRouter();
  const [sel, setSel] = useState<Row>();
  const [about, setAbout] = useState(false);
  const on = new Map<string, Row>((stocks.data?.rows ?? []).map((x) => [x.sym, rowAt(x, r5, pulse.data, stocks.data?.session)]));
  // passing first, then the rest of today's board, then the others
  const rank = (i: Item) => (on.get(i.sym)?.all ? 0 : on.has(i.sym) ? 1 : 2);
  const items = [...b.items].sort((x, y) => rank(x) - rank(y));
  const passing = items.filter((i) => rank(i) === 0).length;
  return (
    <Page title={tt("Watchlist")} sub={items.length ? `${tt("{0} of {1}", { 0: passing, 1: items.length })} · ${tt("signals now")} · RSI > ${r5}` : tt("The same list as on the website")}>
      <Rows data={items} id={(i) => i.sym} refresh={() => Promise.all([b.refresh(), stocks.refresh(), pulse.refresh()])}
        row={(i) => (on.has(i.sym) ? <Stock x={on.get(i.sym)!} far={50} onOpen={(v) => { setSel(v); setAbout(true); }} /> : <Away i={i} />)}
        before={b.failed ? <Note>{tt("Could not reach your account. The last change may not be saved.")}</Note> : undefined}
        empty={<Empty icon="bookmark-outline" text={tt("Open a stock and tap Add to watchlist to keep it here.")} action={tt("See Momentum stocks")} onAction={() => router.navigate("/rsi")} />} />
      <Undo />
      <StockSheet x={(sel && on.get(sel.sym)) ?? sel} far={50} open={about} onClose={() => setAbout(false)} />
    </Page>
  );
});

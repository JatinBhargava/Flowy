import { Pressable, View } from "react-native";

import { Stock } from "@/components/stock";
import { Card, Line, Note, Screen, T } from "@/components/ui";
import { livePx, useBoards } from "@/lib/boards";
import { useBucket } from "@/lib/bucket";
import { dm, price } from "@/lib/format";
import { tt } from "@/lib/i18n";

export default function Bucket() {
  const { stocks, pulse } = useBoards();
  const b = useBucket();
  const rows = new Map((stocks.data?.rows ?? []).map((x) => [x.sym, livePx(x, pulse.data, stocks.data?.session)]));
  return (
    <Screen title={tt("My bucket")} sub={tt("The same list as on the website")} refresh={() => Promise.all([b.refresh(), stocks.refresh(), pulse.refresh()])}>
      {b.failed && <T s={12} soft>{tt("Could not reach your account. The last change may not be saved.")}</T>}
      {b.items.length ? (
        <Card>
          {b.items.map((i) => {
            const x = rows.get(i.sym);
            return x ? <Stock key={i.sym} x={x} level={60} /> : (
              <View key={i.sym}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 14 }}>
                  <View style={{ flex: 1 }}>
                    <T s={14} b>{i.sym}</T>
                    <T s={11} soft>{tt("Not on today's list")} · {dm(i.added_at)} · {price(i.added_price)}</T>
                  </View>
                  <Pressable accessibilityRole="button" hitSlop={12} onPress={() => b.toggle(i.sym, i.name, i.added_price)}><T s={12} b>{tt("Remove")}</T></Pressable>
                </View>
                <Line />
              </View>
            );
          })}
        </Card>
      ) : (
        <Note>{tt("Tick the box beside a stock in the list to keep it here.")}</Note>
      )}
    </Screen>
  );
}

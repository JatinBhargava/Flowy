import Ionicons from "@expo/vector-icons/Ionicons";
import { type ReactNode, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Block, Dot, EDGE, Reveal, Rule, T, Turn } from "@/components/ui";
import { byDay, byVersion, CHANGES, textOf, type Where } from "@/lib/changelog";
import { getLang, tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayName = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const whereName = (w: Where, app?: string) => (w === "site" ? tt("Website") : w === "app" ? `${tt("App")}${app ? ` ${app}` : ""}` : `${tt("Website and app")}${app ? ` · ${app}` : ""}`);

/**
 * "What's new" in Account (user, 24 Dec 2026: "add changelog in app and site dropdown scrollable and collapsible"): a line
 * that opens the list of changes under it, the website's own (lib/changelog.ts, copied); the list scrolls by itself, by
 * day, each day folding.
 */
export function WhatsNew() {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  const days = byDay();
  const lang = getLang();
  return (
    <Block pad={false}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: EDGE, opacity: pressed ? 0.6 : 1 })}>
        <Ionicons name="sparkles-outline" size={20} color={th.brand} />
        <T b style={{ flex: 1 }}>{tt("What's new")}</T>
        <T s={12} soft>{tt("{0} changes", { 0: CHANGES.length })}</T>
        <Turn open={open} c={th.soft} />
      </Pressable>
      {open && (
        <Reveal>
          <Rule />
          <ScrollView nestedScrollEnabled style={{ maxHeight: 440 }} contentContainerStyle={{ paddingHorizontal: EDGE, paddingBottom: 8 }}>
            {days.map(([d, list], i) => (
              <View key={d}>
                {i > 0 && <Rule />}
                <Day open={i === 0} label={dayName(d)} n={list.length}>
                  {/* each version its own fold, with its changes (user: "version will have its own child") */}
                  {byVersion(list).map(([ver, items]) => {
                    const where = items.every((c) => c.where === "both") ? tt("Website and app") : items.every((c) => c.where === "site") ? tt("Website") : tt("App");
                    return (
                      <Version key={ver || "web"} label={ver ? `v${ver}` : tt("Website")} note={ver ? where : undefined} n={items.length}>
                        {items.map((c, k) => (
                          <View key={k} style={{ flexDirection: "row", gap: 10, paddingBottom: 10 }}>
                            <View style={{ marginTop: 8 }}><Dot c={th.soft} size={4} /></View>
                            <T style={{ flex: 1 }}>{textOf(c, lang)}{ver && c.where !== items[0].where ? <T s={12} soft>{`  · ${whereName(c.where)}`}</T> : null}</T>
                          </View>
                        ))}
                      </Version>
                    );
                  })}
                </Day>
              </View>
            ))}
          </ScrollView>
        </Reveal>
      )}
    </Block>
  );
}

/** One day: its changes fold under it; the newest day starts open. */
function Day({ open: first, label, n, children }: { open: boolean; label: string; n: number; children: ReactNode }) {
  const th = useTheme();
  const [open, setOpen] = useState(first);
  return (
    <View>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, opacity: pressed ? 0.6 : 1 })}>
        <T b style={{ flex: 1 }}>{label}</T><T s={12} soft>{n}</T><Turn open={open} c={th.soft} />
      </Pressable>
      {open && <Reveal>{children}</Reveal>}
    </View>
  );
}

/** One version's changes inside a day, folding on its own; open to start. A thin line on the left ties them to the version. */
function Version({ label, note, n, children }: { label: string; note?: string; n: number; children: ReactNode }) {
  const th = useTheme();
  const [open, setOpen] = useState(true);
  return (
    <View style={{ marginBottom: 6, paddingLeft: 12, borderLeftWidth: 2, borderColor: th.brandBg }}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, opacity: pressed ? 0.6 : 1 })}>
        <T s={14} b c={th.brand}>{label}</T>
        {note ? <T s={12} soft style={{ flex: 1 }} numberOfLines={1}>{note}</T> : <View style={{ flex: 1 }} />}
        <T s={12} soft>{n}</T><Turn open={open} c={th.soft} />
      </Pressable>
      {open && <Reveal>{children}</Reveal>}
    </View>
  );
}

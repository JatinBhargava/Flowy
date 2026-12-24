import Ionicons from "@expo/vector-icons/Ionicons";
import { type ReactNode, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Block, EDGE, Reveal, Rule, T, Turn } from "@/components/ui";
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
                  {byVersion(list).map(([ver, items]) => (
                    <Version key={ver || "web"} label={ver ? tt("Version {0}", { 0: ver }) : tt("Website")} n={items.length}>
                      {items.map((c, k) => (
                        <View key={k} style={{ paddingBottom: 10 }}>
                          {!!ver && <T s={12} soft>{whereName(c.where)}</T>}
                          <T>{textOf(c, lang)}</T>
                        </View>
                      ))}
                    </Version>
                  ))}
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

/** One version's changes inside a day, folding on its own; open to start. */
function Version({ label, n, children }: { label: string; n: number; children: ReactNode }) {
  const th = useTheme();
  const [open, setOpen] = useState(true);
  return (
    <View style={{ borderLeftWidth: 0, paddingLeft: 10, marginBottom: 4 }}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, opacity: pressed ? 0.6 : 1 })}>
        <T s={14} b c={th.brand} style={{ flex: 1 }}>{label}</T><T s={12} soft>{n}</T><Turn open={open} c={th.soft} />
      </Pressable>
      {open && <Reveal>{children}</Reveal>}
    </View>
  );
}

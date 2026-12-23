import * as WebBrowser from "expo-web-browser";
import { Pressable, View } from "react-native";

import { Dot, EDGE, T } from "@/components/ui";
import { tt } from "@/lib/i18n";
import { type NewsItem, TOPIC, when } from "@/lib/news";
import { useTheme } from "@/lib/theme";

/** The story, in the phone's browser tab inside the app. */
export const open = (url: string) => void WebBrowser.openBrowserAsync(url).catch(() => {});

/** One headline: a tap opens the story in the browser. */
export function Headline({ it, today, card }: { it: NewsItem; today: string; card?: boolean }) {
  const th = useTheme();
  const extra = it.sources.length - 1;
  const meta = [when(it.at, today), `${it.sources[0]}${extra > 0 ? ` +${extra}` : ""}`, !it.major && tt("small site"), it.topics[0] && TOPIC[it.topics[0]]].filter(Boolean).join(" · ");
  return (
    <Pressable accessibilityRole="link" accessibilityHint={tt("Opens the story")} onPress={() => open(it.url)} android_ripple={{ color: th.muted }}
      style={({ pressed }) => ({ flexDirection: "row", gap: 10, paddingHorizontal: EDGE, paddingVertical: 12, opacity: pressed ? 0.6 : 1, ...(card ? {} : { backgroundColor: th.card }) })}>
      <View style={{ paddingTop: 7, width: 7 }}>{it.tone ? <Dot c={it.tone === "+" ? th.gain : th.loss} /> : null}</View>
      <View style={{ flex: 1, gap: 4 }}>
        <T b={card}>{it.title}</T>
        <T s={12} soft>{meta}</T>
        {it.syms.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{it.syms.map((s) => <View key={s} style={{ paddingHorizontal: 7, paddingVertical: 1, borderRadius: 6, backgroundColor: th.muted }}><T s={12} b>{s}</T></View>)}</View>}
      </View>
    </Pressable>
  );
}


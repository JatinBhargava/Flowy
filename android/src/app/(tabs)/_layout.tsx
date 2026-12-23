import Ionicons from "@expo/vector-icons/Ionicons";
import { type MaterialTopTabBarProps, TopTabs } from "expo-router/js-top-tabs";
import { Animated, Pressable, useWindowDimensions, View } from "react-native";

import { BAR, type Icon, Lit, T } from "@/components/ui";
import { UpdatePop } from "@/components/update";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

const ICONS: Record<string, [off: Icon, on: Icon]> = { index: ["home-outline", "home"], rsi: ["trending-up-outline", "trending-up"], orb: ["flash-outline", "flash"], indexes: ["stats-chart-outline", "stats-chart"], bucket: ["bookmark-outline", "bookmark"] };

const PILL = 56;

/** The bar at the bottom. The pages beside each other slide under the finger, and the coloured pill goes with them. */
function Bar({ state, descriptors, emitter, navigateToTab, insets, position }: MaterialTopTabBarProps) {
  const th = useTheme();
  const w = useWindowDimensions().width / state.routes.length;
  const both = (c: string, name: Icon, title?: string) => (
    <View style={{ alignItems: "center" }}>
      <View style={{ height: 28, justifyContent: "center" }}><Ionicons name={name} size={20} color={c} /></View>
      <T s={12} b c={c} numberOfLines={1} maxFontSizeMultiplier={1.1}>{title}</T>
    </View>
  );
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", height: BAR + insets.bottom, paddingBottom: insets.bottom, backgroundColor: th.card, borderTopWidth: 1, borderTopColor: th.border }}>
      <Animated.View style={{ position: "absolute", top: 8, left: (w - PILL) / 2, width: PILL, height: 28, borderRadius: 14, backgroundColor: th.brandBg, transform: [{ translateX: Animated.multiply(position, w) }] }} />
      {state.routes.map((r, i) => {
        const press = () => {
          const e = emitter.emit({ type: "tabPress", target: r.key, canPreventDefault: true }); // on the open page: back to its top
          if (i !== state.index && !e.defaultPrevented) navigateToTab(r.key);
        };
        const { title } = descriptors[r.key].options;
        return (
          // no ripple: Android draws it as a square here
          <Pressable key={r.key} accessibilityRole="tab" aria-selected={i === state.index} onPress={press} style={({ pressed }) => ({ width: w, paddingTop: 8, alignItems: "center", transform: [{ scale: pressed ? 0.92 : 1 }] })}>
            <Lit at={position} i={i} off={both(th.soft, ICONS[r.name][0], title)} on={both(th.brand, ICONS[r.name][1], title)} />
          </Pressable>
        );
      })}
    </View>
  );
}

export default function TabsLayout() {
  const th = useTheme();
  return (
    // every page is drawn from the start, so that none slides in empty; ORB waits with its large scan until it is opened.
    // No swipe from page to page (user, 23 Dec 2026: "stop slide to next screen"): it took the Index cards' swipe; the bar is tapped
    <View style={{ flex: 1 }}>
    <TopTabs tabBarPosition="bottom" tabBar={(p) => <Bar {...p} />} screenOptions={{ lazy: false, swipeEnabled: false, sceneStyle: { backgroundColor: th.paper } }}>
      <TopTabs.Screen name="index" options={{ title: tt("Home") }} />
      <TopTabs.Screen name="rsi" options={{ title: tt("Momentum") }} />
      <TopTabs.Screen name="orb" options={{ title: tt("Breakouts") }} />
      <TopTabs.Screen name="indexes" options={{ title: tt("Index") }} />
      <TopTabs.Screen name="bucket" options={{ title: tt("Watchlist") }} />
    </TopTabs>
    <UpdatePop />
    </View>
  );
}

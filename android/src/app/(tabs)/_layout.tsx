import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router";
import type { ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

export default function TabsLayout() {
  const th = useTheme();
  const { bottom } = useSafeAreaInsets();
  const tab = (title: string, icon: keyof typeof Ionicons.glyphMap) => ({
    title,
    tabBarIcon: ({ color }: { color: ColorValue | null }) => <Ionicons name={icon} size={21} color={color as string} />,
  });
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: th.ink, tabBarInactiveTintColor: th.soft, tabBarLabelStyle: { fontSize: 11, lineHeight: 17 }, tabBarStyle: { height: 58 + bottom, backgroundColor: th.card, borderTopColor: th.border }, sceneStyle: { backgroundColor: th.paper } }}>
      <Tabs.Screen name="index" options={tab("RSI 60", "list")} />
      <Tabs.Screen name="orb" options={tab("ORB", "flash-outline")} />
      <Tabs.Screen name="indexes" options={tab(tt("Index"), "pulse")} />
      <Tabs.Screen name="bucket" options={tab(tt("My bucket"), "bookmark-outline")} />
      <Tabs.Screen name="account" options={tab(tt("Account"), "person-outline")} />
    </Tabs>
  );
}

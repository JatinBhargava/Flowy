import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Image, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useTheme } from "@/lib/theme";

/* A panda dozing off in the evening. Drawn in assets/logo.svg and logo-dusk.svg; scripts/icons.mjs makes the pictures. */
// p a n d a: one circle, one stem and one arch, used again
const NAME = "M16 47V97M44 61a14 14 0 1 1 -28 0a14 14 0 1 1 28 0M90.5 47V75M90.5 61a14 14 0 1 1 -28 0a14 14 0 1 1 28 0M109 47V75M109 60a13 13 0 0 1 26 0V75M181.5 25V75M181.5 61a14 14 0 1 1 -28 0a14 14 0 1 1 28 0M228 47V75M228 61a14 14 0 1 1 -28 0a14 14 0 1 1 28 0";

/** Up and down, 0 to 1, as slowly as in sleep; still where the phone asks for less movement. */
function useBreath(on?: boolean) {
  const [up] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const to = (toValue: number, duration: number) => Animated.timing(up, { toValue, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const sleep = Animated.loop(Animated.sequence([to(1, 1900), to(0, 2500)]));
    void AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then((still) => {
      if (!gone && !still) sleep.start();
    });
    return () => {
      gone = true;
      sleep.stop();
    };
  }, [on, up]);
  return up;
}

/** The panda alone, looking out over the lower edge of what holds it (which cuts it off). */
export function Peek({ size, breathe }: { size: number; breathe?: boolean }) {
  const up = useBreath(breathe);
  return (
    <Animated.View aria-hidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={{ width: size, height: size, transform: [{ translateY: up.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.035] }) }] }}>
      <Image source={require("../../assets/panda.png")} style={{ width: size, height: size }} accessibilityIgnoresInvertColors />
    </Animated.View>
  );
}

/** The app's icon, as it is on the phone's home screen. `breathe`: slowly, as in sleep. */
export function Mark({ size, breathe }: { size: number; breathe?: boolean }) {
  const up = useBreath(breathe);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="Panda" style={{ width: size, height: size, borderRadius: size * 0.24, overflow: "hidden" }}>
      <Image source={require("../../assets/dusk.png")} style={{ position: "absolute", width: size, height: size }} accessibilityIgnoresInvertColors />
      <Animated.View style={{ transform: [{ translateY: up.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.03] }) }] }}>
        {/* a little larger than the icon, so its lower edge never shows */}
        <Image source={require("../../assets/panda.png")} style={{ width: size * 1.1, height: size * 1.1, margin: -size * 0.05 }} accessibilityIgnoresInvertColors />
      </Animated.View>
    </View>
  );
}

export function Wordmark({ height }: { height: number }) {
  const th = useTheme();
  return (
    <Svg width={(height * 226) / 86} height={height} viewBox="9 18 226 86" accessibilityLabel="Panda">
      <Path d={NAME} fill="none" stroke={th.ink} strokeWidth={12.5} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

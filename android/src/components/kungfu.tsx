import Svg, { Circle, Ellipse, G, Path } from "react-native-svg";

import { useTheme } from "@/lib/theme";

/*
 * Dr. Kungfu Panda's mark (user, 24 Dec 2026: "give better logo to it"): the app's panda awake and focused, a red
 * kung-fu headband tied at the side, its tails flying. Drawn on a 48 grid; the website has the same drawing
 * (production/src/components/kungfu-mark.tsx).
 */
export function KungfuMark({ size = 40, tile = true }: { size?: number; /** on its rounded plum-tinted tile */ tile?: boolean }) {
  const th = useTheme();
  const ink = th.ink, face = th.card, band = th.red;
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" accessibilityLabel="Dr. Kungfu Panda">
      {tile && <Path d="M14 0h20a14 14 0 0 1 14 14v20a14 14 0 0 1-14 14H14A14 14 0 0 1 0 34V14A14 14 0 0 1 14 0z" fill={th.brandBg} />}
      <G transform={tile ? "translate(2.6 3.2) scale(0.89)" : undefined}>
        {/* ears */}
        <Circle cx="12" cy="12" r="6.5" fill={ink} />
        <Circle cx="36" cy="12" r="6.5" fill={ink} />
        {/* face */}
        <Path d="M24 7c10 0 17.5 7.6 17.5 17.4C41.5 34.6 34 42 24 42S6.5 34.6 6.5 24.4C6.5 14.6 14 7 24 7z" fill={face} stroke={ink} strokeWidth="1.6" />
        {/* the headband across the forehead, tied on the right, two tails flying out */}
        <Path d="M7.2 17.6c10.8-3.6 22.8-3.6 33.6 0l-.9 4.6c-10.4-3.2-21.4-3.2-31.8 0z" fill={band} />
        <Path d="M40.2 18.6c2.6-.6 4.9-2.3 6.3-4.6.5 2.7-.5 5.4-2.7 7z" fill={band} />
        <Path d="M40.4 21.2c2.8.3 5.3 1.8 6.8 4.1-2.6.6-5.3-.2-7-2.3z" fill={band} />
        <Circle cx="40.6" cy="20" r="2.1" fill={band} />
        {/* eye patches, tilted in, and eyes looking ahead: focused */}
        <Ellipse cx="17" cy="27.4" rx="4.4" ry="5.6" transform="rotate(28 17 27.4)" fill={ink} />
        <Ellipse cx="31" cy="27.4" rx="4.4" ry="5.6" transform="rotate(-28 31 27.4)" fill={ink} />
        <Circle cx="17.8" cy="27" r="1.6" fill={face} />
        <Circle cx="30.2" cy="27" r="1.6" fill={face} />
        {/* nose and a small set mouth */}
        <Path d="M21.6 32.6h4.8c.5 0-.9 2.4-2.4 2.4s-2.9-2.4-2.4-2.4z" fill={ink} />
        <Path d="M22 36.6c1.3.8 2.7.8 4 0" stroke={ink} strokeWidth="1.3" strokeLinecap="round" fill="none" />
      </G>
    </Svg>
  );
}

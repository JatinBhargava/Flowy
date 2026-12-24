/*
 * Dr. Kungfu Panda's mark (user, 24 Dec 2026: "some cute and to the theme icon /logo to our agent"): the app icon's panda
 * at dusk, awake, in a doctor's round glasses and a red kung-fu headband. Its colours are its own, the same by day and
 * night, as the app icon's are. The app has the same drawing (android/src/components/kungfu.tsx): change both.
 */
const INK = "#33262a", FUR = "#f9eedd", BAND = "#c93a4a", KNOT = "#a32c3c";

export function KungfuMark({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="Dr. Kungfu Panda" className={className} style={{ borderRadius: size * 0.26, overflow: "hidden", flexShrink: 0 }}>
      {/* dusk: sky, sun, two hills */}
      <path d="M0 0H100V100H0Z" fill="#f1b892" />
      <circle cx="50" cy="28" r="22" fill="#fbe6bd" />
      <path d="M0 50Q14 34 32 44T72 40T100 40V100H0Z" fill="#d78f7c" />
      <path d="M0 68Q20 56 46 64T100 60V100H0Z" fill="#9b6470" />
      <g transform="translate(3 6) scale(0.94)">
        {/* ears, the headband's two tails, head */}
        <circle cx="23" cy="33" r="13" fill={INK} />
        <circle cx="77" cy="33" r="13" fill={INK} />
        <path d="M84 45C91 42 95 36 96 28C101 36 99 46 88 51Z" fill={BAND} />
        <path d="M85 48C92 48 98 52 100 59C93 62 86 58 83 52Z" fill={KNOT} />
        <path d="M50 23C78 23 91 42 91 67V112H9V67C9 42 22 23 50 23Z" fill={FUR} />
        {/* cheeks, eye patches, the light in the eyes */}
        <ellipse cx="19" cy="80" rx="6.5" ry="4" fill="#e79a86" opacity={0.7} />
        <ellipse cx="81" cy="80" rx="6.5" ry="4" fill="#e79a86" opacity={0.7} />
        <ellipse cx="31" cy="66" rx="11" ry="13.5" transform="rotate(34 31 66)" fill={INK} />
        <ellipse cx="69" cy="66" rx="11" ry="13.5" transform="rotate(-34 69 66)" fill={INK} />
        <circle cx="33.5" cy="62.5" r="4" fill="#fffaf3" />
        <circle cx="68.5" cy="62.5" r="4" fill="#fffaf3" />
        <circle cx="29.5" cy="69" r="1.8" fill="#fffaf3" />
        <circle cx="64.5" cy="69" r="1.8" fill="#fffaf3" />
        {/* the doctor's glasses; too fine to read on a very small mark */}
        {size >= 28 && <path d="M17 66a15 15 0 1 0 30 0a15 15 0 1 0 -30 0M53 66a15 15 0 1 0 30 0a15 15 0 1 0 -30 0M47 64Q50 61.5 53 64" fill="none" stroke="#e0a63c" strokeWidth="2.6" />}
        {/* nose and smile */}
        <path d="M45.5 76Q50 74.4 54.5 76Q55 78.8 50 81Q45 78.8 45.5 76Z" fill={INK} />
        <path d="M50 81V83M50 83Q47 86.6 43.8 84M50 83Q53 86.6 56.2 84" stroke={INK} strokeWidth="2" strokeLinecap="round" fill="none" />
        {/* headband, its knot, two bamboo leaves tucked in */}
        <path d="M13.4 43Q50 31 86 43L89.4 52.5Q50 40 10.2 52.5Z" fill={BAND} />
        <circle cx="86" cy="47.5" r="4.6" fill={KNOT} />
        <path d="M0 0C5 -9 14 -11 22 -7C17 2 8 5 0 0Z" transform="translate(40 37) rotate(-140) scale(0.75)" fill="#93ab7a" />
        <path d="M0 0C5 -9 14 -11 22 -7C17 2 8 5 0 0Z" transform="translate(40 37) rotate(-62)" fill="#7f9a6a" />
        <path d="M1 -0.3Q10 -3 19 -6.2" transform="translate(40 37) rotate(-62)" stroke="#5f7a50" strokeWidth="1.2" fill="none" />
      </g>
    </svg>
  )
}

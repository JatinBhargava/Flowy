/*
 * Mr. Green's window: closing it for the day (✕) and bringing it back (the account menu), and India's clock for
 * "market open" (components/mr-green.tsx).
 */

export const CLOSED_KEY = "green:closed";
export const SHOW_EVENT = "green:show";

/** Today in India (YYYY-MM-DD) and the time (HH:MM), and whether the market is open now (weekday 09:15–15:30). */
export function ist(): { day: string; hm: string; open: boolean } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value]),
  );
  const hm = `${parts.hour}:${parts.minute}`;
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    hm,
    open: !["Sat", "Sun"].includes(parts.weekday) && hm >= "09:15" && hm <= "15:30",
  };
}

/** Closed with ✕ today (it stays closed until tomorrow, or until shown again). */
export const greenClosed = () => localStorage.getItem(CLOSED_KEY) === ist().day;
/** Bring the window back (the account menu's "Show Mr. Green"). */
export function showGreen() {
  localStorage.removeItem(CLOSED_KEY);
  window.dispatchEvent(new Event(SHOW_EVENT));
}


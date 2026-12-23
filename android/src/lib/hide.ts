import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

/** Today's orders with their amounts hidden (user: "eye lid open and close to hide the amount and transactions"): one switch for every page that shows them, remembered on the phone. */
let hidden = false;
const heard = new Set<() => void>();
const hear = (f: () => void) => {
  heard.add(f);
  return () => void heard.delete(f);
};
function apply(v: boolean) {
  hidden = v;
  heard.forEach((f) => f());
}
/** Before the first page is drawn, so that a hidden amount is never seen for a moment. */
export async function loadHidden() {
  if ((await AsyncStorage.getItem("orders:hidden").catch(() => null)) === "1") apply(true);
}
export function setHidden(v: boolean) {
  apply(v);
  void AsyncStorage.setItem("orders:hidden", v ? "1" : "0").catch(() => {});
}
export const useHidden = () => useSyncExternalStore(hear, () => hidden, () => hidden);

import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useMemo, useState } from "react";

/** A setting the phone remembers. `allowed`: a saved value outside it is ignored. */
/** ``ready``: the saved value has been read (or there was none). A pager must wait for it: one drawn on ``first`` does not
 *  move when the saved value comes in a moment later, while its switch already says it (user, 24 Dec 2026: "when i am
 *  clicking on 15 min at first it don't click"). */
export function useKept<V extends string>(key: string, first: V, allowed?: readonly V[]): [V, (v: V) => void, boolean] {
  const [value, setValue] = useState<V>(first);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void AsyncStorage.getItem(key)
      .then((v) => v != null && (!allowed || allowed.includes(v as V)) && setValue(v as V))
      .catch(() => {})
      .finally(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once
  }, [key]);
  const keep = useCallback((v: V) => {
    setValue(v);
    void AsyncStorage.setItem(key, v).catch(() => {});
  }, [key]);
  return [value, keep, ready];
}

/** The same for a set of settings; ones added later start at their first value. */
export function useKeptObject<O extends object>(key: string, first: O): [O, (part: Partial<O>) => void] {
  const [text, setText] = useKept<string>(key, "{}");
  const value = useMemo(() => {
    try {
      return { ...first, ...(JSON.parse(text) as Partial<O>) };
    } catch {
      return first; // an unreadable save
    }
  }, [text, first]);
  const set = useCallback((part: Partial<O>) => setText(JSON.stringify({ ...value, ...part })), [value, setText]);
  return [value, set];
}

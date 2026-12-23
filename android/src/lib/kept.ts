import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useMemo, useState } from "react";

/** A setting the phone remembers. `allowed`: a saved value outside it is ignored. */
export function useKept<V extends string>(key: string, first: V, allowed?: readonly V[]): [V, (v: V) => void] {
  const [value, setValue] = useState<V>(first);
  useEffect(() => {
    void AsyncStorage.getItem(key)
      .then((v) => v != null && (!allowed || allowed.includes(v as V)) && setValue(v as V))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once
  }, [key]);
  const keep = useCallback((v: V) => {
    setValue(v);
    void AsyncStorage.setItem(key, v).catch(() => {});
  }, [key]);
  return [value, keep];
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

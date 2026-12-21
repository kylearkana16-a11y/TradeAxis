import { useState, useSyncExternalStore } from "react";

/** Reads a few keys and returns the same object until one of them changes, so unrelated updates cause no render. */
function picker<T extends object, K extends keyof T>(keys: readonly K[]) {
  let last: Pick<T, K> | undefined;
  return (state: T): Pick<T, K> => {
    const known = last;
    if (known && keys.every((key) => Object.is(known[key], state[key]))) return known;
    last = Object.fromEntries(keys.map((key) => [key, state[key]])) as Pick<T, K>;
    return last;
  };
}

/** Minimal external store. The server always renders `initial`, so hydration is stable. */
export function createStore<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  const get = () => state;
  return {
    get,
    set(patch: Partial<T> | ((current: T) => Partial<T>)) {
      const changes = typeof patch === "function" ? patch(state) : patch;
      if (Object.entries(changes).every(([key, value]) => Object.is(state[key as keyof T], value))) return;
      state = { ...state, ...changes };
      listeners.forEach((listener) => listener());
    },
    use: () => useSyncExternalStore(subscribe, get, () => initial),
    /** Subscribes to the named keys only. The keys of a component never change. */
    usePick<K extends keyof T>(...keys: K[]): Pick<T, K> {
      const [pick] = useState(() => ({ current: picker<T, K>(keys), initial: picker<T, K>(keys) }));
      return useSyncExternalStore(subscribe, () => pick.current(state), () => pick.initial(initial));
    },
  };
}

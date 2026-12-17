import type { Prettify } from "@/types";
import { untrack } from "svelte";

type WatchSettingChangeParams<T> = Prettify<{
  read: () => T;
  onChange: (change: { current: T; previous: T }) => void;
}>;

export function watchSettingChange<T>({ read, onChange }: WatchSettingChangeParams<T>) {
  let previous = untrack(read);
  $effect(() => {
    const current = read();
    const before = previous;
    previous = current;
    untrack(() =>
      onChange({
        current,
        previous: before,
      }),
    );
  });
}

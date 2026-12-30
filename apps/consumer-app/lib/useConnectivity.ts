import { useEffect, useRef, useState } from 'react';
import { isOnline, subscribeConnectivity } from './connectivity';

/** Whether the app is reaching the backend, re-rendering when it changes. */
export function useOnline(): boolean {
  const [value, setValue] = useState(isOnline());
  useEffect(() => {
    setValue(isOnline());
    return subscribeConnectivity(setValue);
  }, []);
  return value;
}

/**
 * Runs `onReconnect` each time the connection comes back. The latest callback
 * is kept in a ref, so it never reads a stale render's state (the same trap
 * as useFocusEffect's empty dependency list, see CLAUDE.md).
 */
export function useOnReconnect(onReconnect: () => void) {
  const ref = useRef(onReconnect);
  ref.current = onReconnect;
  useEffect(
    () =>
      subscribeConnectivity(isUp => {
        if (isUp) ref.current();
      }),
    [],
  );
}

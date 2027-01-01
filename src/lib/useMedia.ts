import { useSyncExternalStore } from 'react';

/** True while the media query matches (e.g. `(max-width: 640px)`). */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = matchMedia(query);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () => matchMedia(query).matches,
  );
}

/** Phone-sized screens, matching the CSS breakpoint. */
export const useIsPhone = () => useMedia('(max-width: 640px)');

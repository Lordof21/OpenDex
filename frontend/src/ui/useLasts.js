import { useEffect, useState } from 'react';

/** Whether `value` has been true for `ms` without a break. For what is worth a word only when it stays. */
export function useLasts(value, ms) {
  const [isLong, setLong] = useState(false);
  useEffect(() => {
    setLong(false);
    if (!value) return undefined;
    const timer = setTimeout(() => setLong(true), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return Boolean(value) && isLong;
}

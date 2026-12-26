import { useEffect, useState } from 'react';

const MS_PER_MINUTE = 60_000;

/**
 * The time now, updated every minute while the page that asks is open: the Agenda's time left
 * counts down with it, and the application page's Next step moves on once a Round is finished.
 */
export function useNow() {
  const [now, setNow] = useState(() => new Date());

  // Stryker disable ArrayDeclaration: a dependency that never changes runs the effect once, as [] does
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), MS_PER_MINUTE);

    return () => clearInterval(timer);
  }, []);

  // Stryker restore ArrayDeclaration
  return now;
}

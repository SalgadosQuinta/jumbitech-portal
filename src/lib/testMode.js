// Whether staff are currently including test accounts in what they see.
// Stored per browser (not per user record) so it never affects live data.
import { useState, useEffect } from 'react';

const KEY = 'jtp_show_test';

export function showTest() {
  try { return window.sessionStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function useTestMode() {
  const [show, setShow] = useState(showTest());
  useEffect(() => {
    try { window.sessionStorage.setItem(KEY, show ? '1' : '0'); } catch { /* ignore */ }
    window.dispatchEvent(new Event('jtp-testmode'));
  }, [show]);
  useEffect(() => {
    const sync = () => setShow(showTest());
    window.addEventListener('jtp-testmode', sync);
    return () => window.removeEventListener('jtp-testmode', sync);
  }, []);
  return [show, setShow];
}

'use client';
import { useEffect, useState } from 'react';

export default function ConnectionStatus() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update(); window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  return offline ? <div role="alert" className="sticky top-0 z-50 border-b border-amber-300 bg-amber-50 p-3 text-center text-sm text-amber-950">Connection lost. Saving and dispensing require a connection. Use your clinic’s downtime procedure, then refresh and reconcile before resuming.</div> : null;
}

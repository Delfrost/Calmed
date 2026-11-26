'use client';

const eventName = 'calmed-check-in';

export function announceCheckIn() {
  // Only a refresh signal crosses tabs; clinical details remain behind authenticated APIs.
  window.dispatchEvent(new Event(eventName));
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(eventName);
    channel.postMessage('refresh');
    channel.close();
  }
}

export function onCheckIn(listener: () => void) {
  window.addEventListener(eventName, listener);
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(eventName) : null;
  if (channel) channel.onmessage = () => listener();
  return () => { window.removeEventListener(eventName, listener); channel?.close(); };
}

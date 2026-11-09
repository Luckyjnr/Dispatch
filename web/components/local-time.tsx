'use client';
import { useSyncExternalStore } from 'react';
import { formatTime } from '../lib/time';
const subscribe = () => () => {};
export function LocalTime({ value }: { value: string }) {
  const local = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return <time dateTime={value}>{local ? formatTime(value) : '…'}</time>;
}

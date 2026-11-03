import type { CSSProperties } from 'react';

const paths = {
  arrow: 'M5 12h14M13 6l6 6-6 6',
  check: 'M20 6 9 17l-5-5',
  overview: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  inbox: 'M3 12h6l2 3h2l2-3h6M3 12l3-8h12l3 8v8H3z',
  approvals: 'm9 11 3 3L22 4M21 12v8H3V4h11',
  refunds: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
  tests: 'M9 3h6M10 3v6L4 20h16L14 9V3',
  settings:
    'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1',
  message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  person:
    'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M16 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0',
  lock: 'M3 11h18v11H3zM7 11V7a5 5 0 0 1 10 0v4',
} as const;
export type IconName = keyof typeof paths;
export function Icon({
  name,
  size = 18,
  style,
}: {
  name: IconName;
  size?: number;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      <path d={paths[name]} />
    </svg>
  );
}

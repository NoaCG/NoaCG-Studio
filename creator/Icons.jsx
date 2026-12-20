import React from 'react';
const paths = {
  add: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  send: 'M5 12l7-7 7 7M12 5v15',
  back: 'M15 5l-7 7 7 7',
  forward: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M6 18L18 6',
  check: 'M4 13l5 5L20 6',
  undo: 'M8 5L3 10l5 5M3 10h10q7 0 7 9',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  panel: 'M3 4h18v16H3zM9 4v16',
  canvas: 'M3 3h14v5M3 3v15h5M11 10l5 12 1-5 5-2z',
  control:
    'M3 7h3m5 0h10M3 17h10m5 0h3M8.5 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 1 1 0-5M15.5 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 1 1 0-5',
  export: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  play: 'M6 4l13 8-13 8z',
  next: 'M5 4l12 8-12 8zM19 4v16',
  stop: 'M5 5h14v14H5z',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v4',
  attach: 'M8 12l7-7q3-3 5-1t-1 5L9 19q-4 4-7 0t1-8l9-9M6 14l9-9',
  table: 'M3 4h18v16H3zM3 9h18M3 14h18M10 9v11',
  spark: 'M10 4l2.5 6.5L19 13l-6.5 2.5L10 22l-2.5-6.5L1 13l6.5-2.5zM19 2v6m-3-3h6',
  look: 'M13 2q-6 3-5 11-2 0-3-4C0 25 24 26 19 10q-1 4-3 4 2-6-3-12z',
  motion: 'M2 7q2-4 5 0t5 0t5 0t5 0M2 12q2-4 5 0t5 0t5 0t5 0M2 17q2-4 5 0t5 0t5 0t5 0',
  edit: 'M3 21l5-1L21 7l-4-4L4 16zM13 7l4 4',
  chat: 'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',
  brand: 'M12 2l10 10-10 10L2 12zM12 7v10M7 12h10',
  folder: 'M2 6h7l3 3h10v11H2zM2 6V4h8l2 2h7',
  more: 'M4 12h1m6 0h1m6 0h1',
  logo: 'M3 5h18v14H3zM3 16l5-5 5 6 3-3 5 4M15 8h1v1h-1z',
};
export function Icon({ id, size = 17 }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={id === 'more' ? 3.5 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[id]} />
    </svg>
  );
}
export function Tool({ icon, title, ...rest }) {
  return (
    <button className="iBtn" type="button" aria-label={title} title={title} {...rest}>
      <Icon id={icon} />
    </button>
  );
}

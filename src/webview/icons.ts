const svg = (inner: string, size = 14): string =>
  `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const ICONS = {
  sidebar: svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="6" y1="2.5" x2="6" y2="13.5"/>'),
  play: `<svg class="icon" width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 3.1a.6.6 0 0 1 .9-.52l7.9 4.9a.6.6 0 0 1 0 1.04l-7.9 4.9a.6.6 0 0 1-.9-.52V3.1Z"/></svg>`,
  pause: `<svg class="icon" width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="3" width="3.2" height="10" rx="1"/><rect x="9.3" y="3" width="3.2" height="10" rx="1"/></svg>`,
  stop: `<svg class="icon" width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5"/></svg>`,
  loop: svg('<path d="M12.5 5.5H4.8a2.3 2.3 0 0 0-2.3 2.3v.2"/><polyline points="10.5 3.5 12.5 5.5 10.5 7.5"/><path d="M3.5 10.5h7.7a2.3 2.3 0 0 0 2.3-2.3V8"/><polyline points="5.5 12.5 3.5 10.5 5.5 8.5"/>'),
  cursor: svg('<path d="M3.5 2.5 12 8.2l-3.6.7-1.8 3.6-3.1-10Z"/>'),
  pencil: svg('<path d="M10.8 2.8 13.2 5.2 5.6 12.8 2.5 13.5l.7-3.1 7.6-7.6Z"/><line x1="9.2" y1="4.4" x2="11.6" y2="6.8"/>'),
  zoomOut: svg('<circle cx="7" cy="7" r="4.5"/><line x1="5" y1="7" x2="9" y2="7"/><line x1="10.4" y1="10.4" x2="13.5" y2="13.5"/>'),
  zoomIn: svg('<circle cx="7" cy="7" r="4.5"/><line x1="5" y1="7" x2="9" y2="7"/><line x1="7" y1="5" x2="7" y2="9"/><line x1="10.4" y1="10.4" x2="13.5" y2="13.5"/>'),
  fit: svg('<polyline points="2.5 6 2.5 2.5 6 2.5"/><polyline points="10 2.5 13.5 2.5 13.5 6"/><polyline points="13.5 10 13.5 13.5 10 13.5"/><polyline points="6 13.5 2.5 13.5 2.5 10"/>'),
  follow: svg('<line x1="8" y1="2.5" x2="8" y2="13.5"/><polyline points="5 5.5 8 2.5 11 5.5"/><circle cx="8" cy="11" r="1.5" fill="currentColor" stroke="none"/>'),
  undo: svg('<polyline points="5.5 4.5 2.5 7.5 5.5 10.5"/><path d="M2.5 7.5h6.8a3.2 3.2 0 1 1 0 6.4H7"/>'),
  redo: svg('<polyline points="10.5 4.5 13.5 7.5 10.5 10.5"/><path d="M13.5 7.5H6.7a3.2 3.2 0 1 0 0 6.4H9"/>'),
  save: svg('<path d="M3 2.5h8l2 2v9a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5v-11Z"/><rect x="5" y="2.5" width="5" height="3.5"/><rect x="4.5" y="9" width="7" height="4.5"/>'),
  volume: svg('<polygon points="2.5 6 5.5 6 9 3 9 13 5.5 10 2.5 10 2.5 6"/><path d="M11.3 5.7a3.4 3.4 0 0 1 0 4.6"/><path d="M13 4a5.7 5.7 0 0 1 0 8"/>'),
  plus: svg('<line x1="8" y1="3.5" x2="8" y2="12.5"/><line x1="3.5" y1="8" x2="12.5" y2="8"/>', 12),
  trash: svg('<line x1="3.5" y1="4.5" x2="12.5" y2="4.5"/><path d="M5.5 4.5V3h5v1.5"/><path d="M4.5 4.5 5.2 13h5.6l.7-8.5"/>', 12),
  chevronDown: svg('<polyline points="4 6 8 10 12 6"/>', 12),
  metronome: svg('<path d="M5 13.5 7 3h2l2 10.5H5Z"/><line x1="8" y1="10.5" x2="12.5" y2="5"/><circle cx="11.2" cy="6.6" r="1.2" fill="currentColor" stroke="none"/>'),
  quantize: svg('<line x1="3.5" y1="2.5" x2="3.5" y2="13.5"/><line x1="8" y1="2.5" x2="8" y2="13.5"/><line x1="12.5" y1="2.5" x2="12.5" y2="13.5"/><rect x="3.5" y="5" width="4.5" height="2.4" rx="1" fill="currentColor" stroke="none"/><rect x="8" y="9" width="4.5" height="2.4" rx="1" fill="currentColor" stroke="none"/>'),
  download: svg('<path d="M8 2.5v7.5"/><polyline points="5 7.5 8 10.5 11 7.5"/><path d="M3 12.5h10"/>'),
  inspector: svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="10" y1="2.5" x2="10" y2="13.5"/><line x1="4.5" y1="6" x2="7.5" y2="6"/><line x1="4.5" y1="9.5" x2="7.5" y2="9.5"/>'),
  scissors: svg('<circle cx="4.5" cy="4.5" r="2"/><circle cx="4.5" cy="11.5" r="2"/><line x1="6.2" y1="5.8" x2="13.5" y2="11"/><line x1="6.2" y1="10.2" x2="13.5" y2="5"/>'),
  close: svg('<line x1="4" y1="4" x2="12" y2="12"/><line x1="12" y1="4" x2="4" y2="12"/>', 12),
} as const;

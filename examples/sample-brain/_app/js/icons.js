/* Acme Brain - icons.js
 * Inline SVG icons: 24 x 24 grid, 1.5 px stroke, currentColor. No icon font, no downloads.
 * The strings below are fixed text written in this file. No note text is ever used here.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});

  const PATHS = {
    map:
      '<circle cx="6" cy="7" r="2.2"/><circle cx="18" cy="6" r="2.2"/><circle cx="12" cy="17.5" r="2.2"/><circle cx="19" cy="15" r="1.6"/><path d="M7.9 8.3l3 7.4M16.3 7.6l-3.2 8.3M8.2 7.1l7.6-.8M13.9 17l3.8-1.4"/>',
    home: '<path d="M4 11.5 12 4l8 7.5"/><path d="M6 10v10h12V10"/><path d="M10 20v-5.5h4V20"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    health:
      '<path d="M12 20.5S4.5 16 4.5 10A4.2 4.2 0 0 1 12 7.6 4.2 4.2 0 0 1 19.5 10c0 6-7.5 10.5-7.5 10.5z"/><path d="M7.5 12.5h2.8l1.4-2.8 2 4.6 1.2-1.8h1.6"/>',
    archive:
      '<rect x="3.5" y="4.5" width="17" height="4" rx="1"/><path d="M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5"/><path d="M10 12.5h4"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.2-4.2"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1.1.9-1.1 1.7"/><path d="M12 17h.01"/>',
    keyboard:
      '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M10 10h.01M13 10h.01M16 10h.01M7 14h10"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
    focus: '<circle cx="12" cy="12" r="3"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    warn: '<path d="M12 4 3 19.5h18L12 4z"/><path d="M12 10v4.5M12 17.2h.01"/>',
    folder:
      '<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17V7z"/>',
    plug: '<path d="M9 3v5M15 3v5"/><path d="M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0V8z"/><path d="M12 17v4"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    eyeoff:
      '<path d="M3 3l18 18"/><path d="M10 6a9 9 0 0 1 2-.5C18 5.5 21.5 12 21.5 12a17 17 0 0 1-3 3.8M6.3 7.2A17 17 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 3-.5"/><path d="M9.9 9.9a2.8 2.8 0 0 0 4.2 3.7"/>',
    cube: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
    square: '<rect x="4.5" y="4.5" width="15" height="15" rx="2"/>',
    glow: '<path d="M12 3.5l1.9 5.6L19.5 11l-5.6 1.9L12 18.5l-1.9-5.6L4.5 11l5.6-1.9L12 3.5z"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
    back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>',
    collapse: '<path d="M20 10h-6V4M4 14h6v6M14 10l7-7M3 21l7-7"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8h.01"/>',
    doc: '<path d="M6.5 3.5h7l4.5 4.5v12a1 1 0 0 1-1 1h-10.5a1 1 0 0 1-1-1v-15.5a1 1 0 0 1 1-1z"/><path d="M13.5 3.5V8H18M8.5 13h7M8.5 16.5h5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    tag: '<path d="M3.5 12.5V4.5h8l9 9-8 8-9-9z"/><circle cx="8" cy="9" r="1.2"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    chevronRight: '<path d="m9 6 6 6-6 6"/>',
    tasks: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="m3.8 6.2 1.2 1.2 2.2-2.4M3.8 12.2l1.2 1.2 2.2-2.4M3.8 18.2l1.2 1.2 2.2-2.4"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.3-4.2M4 4v4h4M4 13a8 8 0 0 0 14.3 4.2M20 20v-4h-4"/>',
    shield: '<path d="M12 3.5 5 6v5.5c0 4.2 3 7.4 7 9 4-1.6 7-4.8 7-9V6l-7-2.5z"/><path d="M12 8.5v4M12 15.2h.01"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 18.5v-10A1.5 1.5 0 0 1 6.5 7H11"/>',
    file: '<path d="M6.5 3.5h7l4.5 4.5v12a1 1 0 0 1-1 1h-10.5a1 1 0 0 1-1-1v-15.5a1 1 0 0 1 1-1z"/>',
    bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
    heading: '<path d="M6 5v14M18 5v14M6 12h12"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r=".6"/><circle cx="4.5" cy="12" r=".6"/><circle cx="4.5" cy="18" r=".6"/>',
    save: '<path d="M5 4.5h11l3.5 3.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1z"/><path d="M8 4.5V9h7V4.5M8 20v-6h8v6"/>',
    brain:
      '<path d="M9 4.5a3 3 0 0 0-3 3 3 3 0 0 0-2 2.8 3 3 0 0 0 1.2 2.4A3.3 3.3 0 0 0 6.5 17 3 3 0 0 0 9.5 19.5H12V4.5H9z"/><path d="M15 4.5a3 3 0 0 1 3 3 3 3 0 0 1 2 2.8 3 3 0 0 1-1.2 2.4A3.3 3.3 0 0 1 17.5 17a3 3 0 0 1-3 2.5H12"/>',
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.2v2.3"/>',
    forward: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  };

  /** Make an icon element. */
  function icon(name, size) {
    const s = size || 16;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(s));
    svg.setAttribute('height', String(s));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.classList.add('icon');
    svg.innerHTML = PATHS[name] || PATHS.doc;
    return svg;
  }

  /** The Acme Brain mark: a circle of six dots, one in each region colour. */
  function logoMark(size, theme) {
    const R = ACB.schema.REGIONS;
    const order = ACB.schema.REGION_ORDER;
    const s = size || 24;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(s));
    svg.setAttribute('height', String(s));
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('logo-mark');
    let inner = '';
    order.forEach((k, i) => {
      const a = (Math.PI * 2 * i) / order.length - Math.PI / 2;
      const cx = 12 + Math.cos(a) * 6.4;
      const cy = 12 + Math.sin(a) * 6.4;
      inner += '<circle cx="' + cx.toFixed(2) + '" cy="' + cy.toFixed(2) + '" r="2.6" fill="' + R[k][theme === 'light' ? 'light' : 'dark'] + '"/>';
    });
    inner += '<circle cx="12" cy="12" r="1.5" fill="currentColor" opacity=".85"/>';
    svg.innerHTML = inner;
    return svg;
  }

  ACB.icons = { icon, logoMark, names: Object.keys(PATHS) };
})(window);

export type GmailTheme = 'light' | 'dark';

function parseRgb(color: string): [number, number, number, number] | null {
  const match = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!match) return null;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const a = match[4] !== undefined ? Number(match[4]) : 1;
  return [r, g, b, a];
}

function relativeLuminance(r: number, g: number, b: number): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Detects whether Gmail is currently rendering in light or dark theme
 * by inspecting computed background colors of key Gmail containers.
 */
export function detectGmailTheme(doc: Document = document): GmailTheme {
  const explicitTheme = doc.documentElement.getAttribute('data-ggf-theme');
  if (explicitTheme === 'dark' || explicitTheme === 'light') {
    return explicitTheme;
  }

  const candidates: Array<Element | null> = [
    doc.querySelector('header[role="banner"]'),
    doc.querySelector('div[role="main"]'),
    doc.body,
    doc.documentElement,
  ];

  const win = doc.defaultView;
  if (!win) return 'light';

  for (const el of candidates) {
    if (!el) continue;
    const bg = win.getComputedStyle(el).backgroundColor;
    const parsed = parseRgb(bg);
    if (!parsed || parsed[3] === 0) continue;
    const lum = relativeLuminance(parsed[0], parsed[1], parsed[2]);
    return lum < 0.42 ? 'dark' : 'light';
  }

  if (win.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

import { GmailFilterPanel } from './panel';
import { detectGmailTheme } from './theme';

const BUTTON_ID = 'ggf-gmail-toolbar-btn';

function buildToolbarButton(onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.id = BUTTON_ID;
  btn.type = 'button';
  btn.title = 'Gemini Label Rules';
  btn.setAttribute('aria-label', 'Open Gemini Label Rules');

  const isDark = detectGmailTheme() === 'dark';
  Object.assign(btn.style, {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '36px',
    padding: '0 12px',
    margin: '0 6px',
    borderRadius: '18px',
    border: isDark ? '1px solid #3c4043' : '1px solid #dadce0',
    background: isDark ? '#282a2c' : '#edf2fa',
    color: isDark ? '#e3e3e3' : '#041e49',
    fontFamily: '"Google Sans", Roboto, Arial, sans-serif',
    fontSize: '13px',
    fontWeight: '500',
    cursor: 'pointer',
    lineHeight: '1',
    verticalAlign: 'middle',
    transition: 'background 0.14s ease, box-shadow 0.14s ease',
    flexShrink: '0',
  });

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute(
    'd',
    'M12 2C13.2 7.4 16.6 10.8 22 12C16.6 13.2 13.2 16.6 12 22C10.8 16.6 7.4 13.2 2 12C7.4 10.8 10.8 7.4 12 2Z'
  );
  path.setAttribute('fill', isDark ? '#a8c7fa' : '#0b57d0');
  svg.appendChild(path);

  const label = document.createElement('span');
  label.textContent = 'Label Rules';

  btn.append(svg, label);
  btn.addEventListener('mouseenter', () => {
    btn.style.boxShadow = '0 1px 3px rgba(0,0,0,0.16)';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.boxShadow = 'none';
  });
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });

  return btn;
}

function findGmailMountPoint(): HTMLElement | null {
  // Prefer Gmail's top header utility area (next to Support / Settings / Apps)
  const selectors = [
    'header[role="banner"] [data-ggf-mount]',
    'header[role="banner"] div.gb_Ed',
    'header[role="banner"] div.gb_Re',
    'header[role="banner"] div[role="region"]',
    'div[gh="mtb"]',
  ];

  for (const sel of selectors) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) return el;
  }

  return document.querySelector<HTMLElement>('header[role="banner"]');
}

export function bootstrapGmailExtension(): { panel: GmailFilterPanel; cleanup: () => void } {
  const panel = new GmailFilterPanel();

  const applyButtonTheme = (btn: HTMLButtonElement) => {
    const isDark = detectGmailTheme() === 'dark';
    btn.style.border = isDark ? '1px solid #3c4043' : '1px solid #dadce0';
    btn.style.background = isDark ? '#282a2c' : '#edf2fa';
    btn.style.color = isDark ? '#e3e3e3' : '#041e49';
    const path = btn.querySelector('path');
    if (path) {
      path.setAttribute('fill', isDark ? '#a8c7fa' : '#0b57d0');
    }
  };

  const ensureButton = () => {
    const existing = document.getElementById(BUTTON_ID) as HTMLButtonElement | null;
    if (existing) {
      applyButtonTheme(existing);
      return;
    }

    const mount = findGmailMountPoint();
    const btn = buildToolbarButton(() => {
      void panel.toggle();
    });

    if (mount) {
      mount.insertBefore(btn, mount.firstChild);
    } else {
      // Subtle floating fallback if Gmail's banner hasn't mounted yet
      Object.assign(btn.style, {
        position: 'fixed',
        top: '12px',
        right: '16px',
        zIndex: '9998',
      });
      document.body.appendChild(btn);
    }
  };

  ensureButton();

  const observer = new MutationObserver(() => {
    ensureButton();
    panel.syncTheme();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'data-ggf-theme'],
  });

  return {
    panel,
    cleanup: () => {
      observer.disconnect();
      document.getElementById(BUTTON_ID)?.remove();
      panel.destroy();
    },
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const win = window as unknown as { __GGF_BOOTSTRAPPED__?: boolean };
  if (!win.__GGF_BOOTSTRAPPED__) {
    win.__GGF_BOOTSTRAPPED__ = true;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => bootstrapGmailExtension(), { once: true });
    } else {
      bootstrapGmailExtension();
    }
  }
}

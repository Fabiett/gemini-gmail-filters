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

interface MountTarget {
  parent: HTMLElement;
  before: ChildNode | null;
}

function findGmailMountTarget(): MountTarget | null {
  const explicitMount = document.querySelector<HTMLElement>('header[role="banner"] [data-ggf-mount]');
  if (explicitMount) {
    return { parent: explicitMount, before: explicitMount.firstChild };
  }

  const header = document.querySelector<HTMLElement>('header[role="banner"]');
  if (header) {
    // Find the visible 64px Gmail top bar row containing the search form and account controls
    const searchForm = header.querySelector<HTMLElement>('form[role="search"]');
    if (searchForm) {
      let rowChild: HTMLElement | null = searchForm;
      while (rowChild && rowChild.parentElement && rowChild.parentElement.parentElement !== header) {
        rowChild = rowChild.parentElement;
      }
      const headerRow = rowChild?.parentElement;
      if (headerRow && rowChild) {
        // Insert cleanly right after the search/utility section (just before Google Apps / Account)
        return { parent: headerRow, before: rowChild.nextSibling };
      }
    }

    const accountLink = header.querySelector<HTMLElement>('a[href*="SignOutOptions"]');
    if (accountLink) {
      let accountGroup: HTMLElement | null = accountLink;
      while (accountGroup && accountGroup.parentElement && accountGroup.parentElement.parentElement !== header) {
        accountGroup = accountGroup.parentElement;
      }
      if (accountGroup?.parentElement) {
        return { parent: accountGroup.parentElement, before: accountGroup };
      }
    }
  }

  return null;
}

export function bootstrapGmailExtension(): { panel: GmailFilterPanel; cleanup: () => void } {
  const panel = new GmailFilterPanel();

  let lastTheme = detectGmailTheme();

  const applyButtonTheme = (btn: HTMLButtonElement) => {
    const currentTheme = detectGmailTheme();
    if (currentTheme === lastTheme) return;
    lastTheme = currentTheme;
    const isDark = currentTheme === 'dark';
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
    const target = findGmailMountTarget();

    if (existing) {
      applyButtonTheme(existing);
      if (target && existing.parentElement !== target.parent) {
        existing.style.position = '';
        existing.style.top = '';
        existing.style.right = '';
        existing.style.zIndex = '';
        existing.style.alignSelf = 'center';
        target.parent.insertBefore(existing, target.before);
      }
      return;
    }

    if (!target) {
      // Wait for Gmail's top header banner to finish mounting rather than overlaying the profile icon
      return;
    }

    const btn = buildToolbarButton(() => {
      void panel.toggle();
    });
    btn.style.alignSelf = 'center';
    target.parent.insertBefore(btn, target.before);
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

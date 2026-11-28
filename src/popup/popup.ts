import { sendExtensionMessage } from '../shared/messaging';
import { AuthStatus } from '../shared/types';

async function initPopup() {
  const gmailEl = document.getElementById('gmail-status');
  const geminiEl = document.getElementById('gemini-status');
  const openBtn = document.getElementById('open-gmail-btn');

  openBtn?.addEventListener('click', () => {
    const g = globalThis as unknown as {
      browser?: { tabs?: { create: (opts: { url: string }) => Promise<unknown> } };
      chrome?: { tabs?: { create: (opts: { url: string }) => void } };
    };
    const tabs = g.browser?.tabs ?? g.chrome?.tabs;
    tabs?.create({ url: 'https://mail.google.com/' });
  });

  try {
    const status = await sendExtensionMessage<AuthStatus>({ type: 'GET_AUTH_STATUS' });
    if (gmailEl) {
      gmailEl.textContent = status.signedIn ? status.email || 'Connected' : 'Not connected';
      gmailEl.className = `pill ${status.signedIn ? 'pill-ok' : 'pill-warn'}`;
    }
    if (geminiEl) {
      geminiEl.textContent = status.hasGeminiKey ? 'Configured' : 'Missing';
      geminiEl.className = `pill ${status.hasGeminiKey ? 'pill-ok' : 'pill-warn'}`;
    }
  } catch {
    if (gmailEl) gmailEl.textContent = 'Unavailable';
    if (geminiEl) geminiEl.textContent = 'Unavailable';
  }
}

void initPopup();

/**
 * Gemini Label Studio (app-v2)
 * A self-narrating, guided Gmail Label & Inbox Organizer built strictly from:
 *   - DESIGN.md
 *   - SOFTWARE_LOGIC.md
 *   - USER_STORIES.md
 *
 * Works immediately in Interactive Sandbox Mode (zero risk to your real Gmail)
 * and persists Label Descriptions + Sender Behavioral Notes to window.localStorage
 * under the exact canonical keys:
 *   - ggf_gmail_label_descriptions_v1
 *   - ggf_gmail_sender_notes_v1
 */

const LS_DESCRIPTIONS_KEY = 'ggf_gmail_label_descriptions_v1';
const LS_SENDER_NOTES_KEY = 'ggf_gmail_sender_notes_v1';
const LS_SETTINGS_KEY = 'ggf_v2_studio_settings';

const DEFAULT_DESCRIPTIONS = {
  Dev: {
    description:
      'Technical alerts, GitHub PRs, CI/CD notices, and cloud platform updates. Kept in the Inbox so engineering issues are seen promptly. Excludes curated tech newsletters (handled by Newsletters) and billing invoices (handled by Finance/Payments).',
    updatedAt: Date.now() - 10000,
  },
  'Finance/Banking': {
    description:
      'Official bank statements, transfers, card alerts, and PagoPA administrative receipts. Kept in the Inbox for immediate visibility. Excludes retail shopping invoices (Orders) and digital payment gateways (Finance/Payments).',
    updatedAt: Date.now() - 10000,
  },
  Orders: {
    description:
      'Purchase confirmations, shipping updates, and travel tickets from merchants (Amazon, Vinted, Ryanair). Kept in the Inbox so deliveries are easy to track. Excludes promotional sales pitches from the same stores (Promotions).',
    updatedAt: Date.now() - 10000,
  },
  UniCa: {
    description:
      'Academic communications, exam updates, and faculty notices from Università degli Studi di Cagliari (@unica.it). Kept in the Inbox for prompt attention. Excludes tuition PagoPA receipts (Finance/Banking).',
    updatedAt: Date.now() - 10000,
  },
  Newsletters: {
    description:
      'Curated editorial publications and tech digests such as TLDR. Automatically skips the Inbox so you can read them on your own schedule. Excludes commercial store discounts (Promotions) and direct GitHub/CI alerts (Dev).',
    updatedAt: Date.now() - 10000,
  },
  Promotions: {
    description:
      'Marketing campaigns, discount codes, and seasonal sales announcements from retail brands. Automatically skips the Inbox. Excludes verified purchase receipts and tracking updates (Orders).',
    updatedAt: Date.now() - 10000,
  },
};

const DEFAULT_SENDER_NOTES = {
  Dev: {
    'notifications@github.com': {
      note: 'Repository PR reviews, issue mentions, and CI status alerts',
      updatedAt: Date.now() - 8000,
    },
  },
  Newsletters: {
    'dan@tldrnewsletter.com': {
      note: 'Daily curated tech & AI news digest',
      updatedAt: Date.now() - 8000,
    },
  },
  Orders: {
    'auto-confirm@amazon.it': {
      note: 'Order confirmations and delivery tracking updates',
      updatedAt: Date.now() - 8000,
    },
  },
};

function createInitialProposals() {
  return [
    {
      id: 'prop-1',
      sender: 'notifications@vercel.com',
      emailCount: 7,
      coherence: 'high',
      title: 'Vercel Deployment Alerts',
      targetLabel: 'Dev',
      archive: false,
      markRead: false,
      star: false,
      neverSpam: true,
      reasoning:
        'Consistent production deployment and build failure notices. Fits Dev cleanly and stays in Inbox.',
      subjects: [
        'Failed production deployment on gemini-gmail-filters',
        'Deployment ready: main (5b15a3d)',
        'Build warning in preview environment',
      ],
      senderNote: 'Vercel build and production deployment notifications',
      coherenceStatus: 'coherent',
      divergenceWarning: null,
      applied: false,
    },
    {
      id: 'prop-2',
      sender: 'changelog@linear.app',
      emailCount: 4,
      coherence: 'medium',
      title: 'Linear Monthly Product Changelog',
      targetLabel: 'Dev',
      archive: false,
      markRead: false,
      star: false,
      neverSpam: false,
      reasoning:
        'Engineering tool release notes — borderline between Dev (engineering tools) and Newsletters (curated digests).',
      subjects: [
        'Linear Changelog: Cycles & Triage Intelligence',
        'New API webhooks and GitHub sync improvements',
      ],
      senderNote: 'Monthly Linear product & API changelog updates',
      coherenceStatus: 'needs_confirmation',
      coherenceReason:
        'Your "Dev" description excludes newsletters/digests, while Linear Changelog is an official engineering release note. Confirm if you want it in Dev (and optionally update the description).',
      suggestedDescription:
        'Technical alerts, GitHub PRs, CI/CD notices, cloud platform updates, and official engineering tool changelogs. Kept in the Inbox. Excludes curated third-party newsletters (Newsletters) and billing invoices (Finance/Payments).',
      divergenceWarning: null,
      applied: false,
    },
    {
      id: 'prop-3',
      sender: 'auto-confirm@amazon.it',
      emailCount: 5,
      coherence: 'low',
      title: 'Amazon Prime Day Flash Deals',
      targetLabel: 'Orders',
      archive: false,
      markRead: false,
      star: false,
      neverSpam: false,
      reasoning:
        'Matches a known Orders sender, but the latest emails are promotional deals rather than order confirmations.',
      subjects: [
        'Prime Day: Up to 40% off electronics today only!',
        'Flash deals picked for you on Amazon.it',
      ],
      senderNote: 'Amazon promotional offers (diverges from order confirmations)',
      coherenceStatus: 'incoherent',
      coherenceReason:
        'Conflicts with "Orders": your Orders description explicitly excludes promotional sales pitches (which belong in Promotions).',
      divergenceWarning:
        'Sender Divergence Detected: auto-confirm@amazon.it is remembered as "Order confirmations and delivery tracking updates", but these new emails are promotional deals. Consider routing deal subjects to Promotions.',
      applied: false,
    },
    {
      id: 'prop-4',
      sender: 'dan@tldrnewsletter.com',
      emailCount: 9,
      coherence: 'high',
      title: 'TLDR Tech & AI Daily Digest',
      targetLabel: 'Newsletters',
      archive: true,
      markRead: false,
      star: false,
      neverSpam: true,
      reasoning:
        'Matches your saved Newsletters contract (which explicitly skips the Inbox so digests stay out of your main feed).',
      subjects: [
        'TLDR AI: New reasoning benchmarks & Firefox MV3 tips',
        'TLDR Web Dev: CSS anchor positioning in production',
      ],
      senderNote: 'Daily curated tech & AI news digest',
      coherenceStatus: 'coherent',
      divergenceWarning: null,
      applied: false,
    },
  ];
}

function createMockGmailMessages() {
  return [
    {
      id: 'm1',
      sender: 'notifications@vercel.com',
      senderName: 'Vercel',
      subject: 'Failed production deployment on gemini-gmail-filters',
      snippet: 'Build exited with status 1 on branch main — inspect deployment logs.',
      body: 'Hi team,\n\nYour latest production deployment on gemini-gmail-filters encountered a build error.\nCommit: 5b15a3d · Environment: Production.\n\nInspect the logs in the Vercel dashboard.',
      date: '18:14',
      label: null,
    },
    {
      id: 'm2',
      sender: 'auto-confirm@amazon.it',
      senderName: 'Amazon.it',
      subject: 'Prime Day: Up to 40% off electronics today only!',
      snippet: 'Flash deals picked for you on keyboards, monitors, and USB-C hubs.',
      body: 'Don\'t miss our biggest Prime Day discounts!\nUp to 40% off selected tech accessories, valid until midnight tonight.',
      date: '17:42',
      label: null,
    },
    {
      id: 'm3',
      sender: 'notifications@github.com',
      senderName: 'GitHub',
      subject: '[Fabiett/gemini-gmail-filters] Merged PR #12: Coherence Shield',
      snippet: 'Pull request #12 was merged into main by Fabiett.',
      body: 'Merged #12 into main.\nAll 29 unit tests and Playwright E2E checks passed.',
      date: '16:50',
      label: 'Dev',
    },
    {
      id: 'm4',
      sender: 'changelog@linear.app',
      senderName: 'Linear Changelog',
      subject: 'Linear Changelog: Cycles & Triage Intelligence',
      snippet: 'Monthly product release notes, API webhooks, and GitHub sync improvements.',
      body: 'This month in Linear:\n- Faster triage automation\n- New GraphQL webhook filters\n- Improved GitHub PR linking',
      date: '14:15',
      label: null,
    },
    {
      id: 'm5',
      sender: 'segreteria@unica.it',
      senderName: 'Università di Cagliari',
      subject: 'Calendario esami sessione invernale 2026',
      snippet: 'Sono disponibili le date ufficiali degli appelli del dipartimento.',
      body: 'Gentile studente,\nsono state pubblicate le date ufficiali degli esami della sessione invernale sul portale Esse3.',
      date: 'Yesterday',
      label: 'UniCa',
    },
    {
      id: 'm6',
      sender: 'dan@tldrnewsletter.com',
      senderName: 'TLDR AI',
      subject: 'TLDR AI: New reasoning benchmarks & Firefox MV3 tips',
      snippet: 'Daily 5-minute roundup of AI engineering, browser extensions, and open-source tools.',
      body: 'Good morning!\nHere are today\'s top stories in AI engineering and web platform updates.',
      date: 'Yesterday',
      label: 'Newsletters',
    },
  ];
}

function readLS(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return structuredClone(fallback);
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

function writeLS(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function skipsInboxFromDescription(desc) {
  return /\b(?:skips?|skip|archived to skip)\s+the\s+inbox\b/i.test(desc || '');
}

function extractExceptions(desc) {
  const match = (desc || '').match(/Excludes\s+([^.]+)/i);
  return match ? match[1].trim() : null;
}

class LabelStudioApp {
  constructor(root) {
    this.root = root;
    const savedSettings = readLS(LS_SETTINGS_KEY, {
      theme: 'light',
      mode: 'sandbox',
      geminiApiKey: '',
      email: 'sandbox.user@gmail.com',
    });

    this.state = {
      surface: 'gmail', // 'gmail' (Mock Gmail + Companion) | 'studio' (Main Extension Page)
      step: 'setup', // 'setup' | 'labels' | 'organize' | 'memory'
      theme: savedSettings.theme || 'light',
      mode: savedSettings.mode || 'sandbox',
      geminiApiKey: savedSettings.geminiApiKey || '',
      email: savedSettings.email || 'sandbox.user@gmail.com',
      descriptions: readLS(LS_DESCRIPTIONS_KEY, DEFAULT_DESCRIPTIONS),
      senderNotes: readLS(LS_SENDER_NOTES_KEY, DEFAULT_SENDER_NOTES),
      gmailMessages: createMockGmailMessages(),
      selectedMessageId: 'm1',
      companionOpen: true,
      snoozed: false,
      logicPrompt: '',
      labelProposals: [],
      proposals: createInitialProposals(),
      refinePrompt: '',
      coherenceOpenId: null,
      coherenceUpdateDesc: true,
      redirectText: '',
      alignSkipLabels: 'Promotions, Newsletters',
      alignDays: 30,
      alignPreview: null,
      toasts: [],
    };

    // Ensure canonical localStorage keys are populated immediately
    writeLS(LS_DESCRIPTIONS_KEY, this.state.descriptions);
    writeLS(LS_SENDER_NOTES_KEY, this.state.senderNotes);
    document.documentElement.setAttribute('data-theme', this.state.theme);
    this.render();
  }

  saveSettings() {
    writeLS(LS_SETTINGS_KEY, {
      theme: this.state.theme,
      mode: this.state.mode,
      geminiApiKey: this.state.geminiApiKey,
      email: this.state.email,
    });
  }

  notify(text, kind = 'success') {
    const id = Date.now() + Math.random();
    this.state.toasts = [...this.state.toasts.slice(-2), { id, text, kind }];
    this.render();
    setTimeout(() => {
      this.state.toasts = this.state.toasts.filter((t) => t.id !== id);
      this.render();
    }, 4200);
  }

  setStep(step) {
    this.state.surface = 'studio';
    this.state.step = step;
    this.render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  setSurface(surface) {
    this.state.surface = surface;
    this.render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  findKnownSender(senderEmail) {
    const target = (senderEmail || '').trim().toLowerCase();
    for (const [labelName, bucket] of Object.entries(this.state.senderNotes)) {
      if (bucket && bucket[target]) {
        return { labelName, note: bucket[target].note };
      }
    }
    return null;
  }

  toggleTheme() {
    this.state.theme = this.state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', this.state.theme);
    this.saveSettings();
    this.render();
  }

  // --- Chapter 2: Semantic Label Logic & Rename Proposals ---
  proposeLogicChange() {
    const prompt = this.state.logicPrompt.trim();
    if (!prompt) return;

    const lower = prompt.toLowerCase();
    const proposals = [];

    if (lower.includes('uni') || lower.includes('course') || lower.includes('educat')) {
      proposals.push({
        id: 'lp-' + Date.now(),
        labelName: 'UniCa',
        suggestedNewName: 'Education',
        renameReason:
          'Expanded beyond Università di Cagliari to also cover online courses, certifications, and workshops — "Education" now matches its function.',
        applyRename: true,
        description:
          'Covers university communications (@unica.it), online courses, certifications, and learning workshops. Kept in the Inbox for prompt attention. Excludes tuition payments (Finance/Banking) and developer CI alerts (Dev).',
        saved: false,
      });
    } else {
      const firstLabel = Object.keys(this.state.descriptions)[0] || 'Dev';
      proposals.push({
        id: 'lp-' + Date.now(),
        labelName: firstLabel,
        suggestedNewName: lower.includes('rename') ? `${firstLabel}/Core` : '',
        renameReason: lower.includes('rename')
          ? 'Updated label name to stay directly correlated with its refined purpose.'
          : '',
        applyRename: lower.includes('rename'),
        description: `${this.state.descriptions[firstLabel]?.description || ''} Updated per your request: "${prompt}".`,
        saved: false,
      });
    }

    this.state.labelProposals = proposals;
    this.notify(
      `Prepared ${proposals.length} label logic proposal(s). Review before saving.`,
      'info'
    );
  }

  acceptLabelProposal(item) {
    const oldName = item.labelName;
    const newName =
      item.applyRename && item.suggestedNewName?.trim()
        ? item.suggestedNewName.trim()
        : oldName;

    const nextDescs = { ...this.state.descriptions };
    if (newName !== oldName) {
      delete nextDescs[oldName];
      if (this.state.senderNotes[oldName]) {
        const nextNotes = { ...this.state.senderNotes };
        nextNotes[newName] = { ...(nextNotes[newName] || {}), ...nextNotes[oldName] };
        delete nextNotes[oldName];
        this.state.senderNotes = nextNotes;
        writeLS(LS_SENDER_NOTES_KEY, nextNotes);
      }
      // Update any pending mail proposals & mock Gmail messages targeting oldName
      for (const p of this.state.proposals) {
        if (p.targetLabel === oldName) p.targetLabel = newName;
      }
      for (const m of this.state.gmailMessages) {
        if (m.label === oldName) m.label = newName;
      }
    }

    nextDescs[newName] = { description: item.description.trim(), updatedAt: Date.now() };
    this.state.descriptions = nextDescs;
    writeLS(LS_DESCRIPTIONS_KEY, nextDescs);
    item.labelName = newName;
    item.saved = true;

    this.notify(
      newName !== oldName
        ? `Renamed "${oldName}" → "${newName}", migrated sender notes, and saved to localStorage.`
        : `Saved updated description for "${newName}" to localStorage.`
    );
  }

  // --- Chapter 3: Organize Mail, Coherence Gate & Refinement ---
  handleApproveProposal(prop, forceConfirmed = false) {
    if (!forceConfirmed && prop.coherenceStatus !== 'coherent') {
      this.state.coherenceOpenId = prop.id;
      this.state.coherenceUpdateDesc = prop.coherenceStatus === 'needs_confirmation';
      this.state.redirectText = '';
      this.render();
      return;
    }

    if (
      forceConfirmed &&
      this.state.coherenceUpdateDesc &&
      prop.suggestedDescription
    ) {
      this.state.descriptions[prop.targetLabel] = {
        description: prop.suggestedDescription,
        updatedAt: Date.now(),
      };
      writeLS(LS_DESCRIPTIONS_KEY, this.state.descriptions);
    }

    // Save sender behavioral note to AI Memory + localStorage
    const nextNotes = { ...this.state.senderNotes };
    if (!nextNotes[prop.targetLabel]) nextNotes[prop.targetLabel] = {};
    nextNotes[prop.targetLabel][prop.sender.toLowerCase()] = {
      note: prop.senderNote,
      updatedAt: Date.now(),
    };
    this.state.senderNotes = nextNotes;
    writeLS(LS_SENDER_NOTES_KEY, nextNotes);

    prop.applied = true;
    for (const m of this.state.gmailMessages) {
      if (m.sender.toLowerCase() === prop.sender.toLowerCase()) {
        m.label = prop.targetLabel;
      }
    }
    this.state.coherenceOpenId = null;
    this.notify(
      `Applied "${prop.targetLabel}" for ${prop.sender} (${prop.archive ? 'Skips Inbox' : 'Stays in Inbox'}) & saved sender note.`
    );
  }

  handleRedirectProposal(prop) {
    const text = this.state.redirectText.trim();
    if (!text) return;

    const lower = text.toLowerCase();
    if (lower.includes('promo')) {
      prop.targetLabel = 'Promotions';
      prop.archive = true;
      prop.coherenceStatus = 'coherent';
      prop.divergenceWarning = null;
      prop.reasoning = `Redirected to Promotions (with Skip Inbox) per your instruction: "${text}".`;
    } else if (lower.includes('newsletter')) {
      prop.targetLabel = 'Newsletters';
      prop.archive = true;
      prop.coherenceStatus = 'coherent';
      prop.reasoning = `Redirected to Newsletters (with Skip Inbox) per your instruction: "${text}".`;
    } else {
      prop.coherenceStatus = 'coherent';
      prop.reasoning = `Updated per your redirect: "${text}".`;
    }

    this.state.coherenceOpenId = null;
    this.state.redirectText = '';
    this.notify(`Gemini redirected "${prop.title}" → ${prop.targetLabel}. Review and approve.`, 'info');
  }

  handleRefineProposals() {
    const prompt = this.state.refinePrompt.trim();
    if (!prompt) return;
    const lower = prompt.toLowerCase();
    let changed = 0;

    for (const p of this.state.proposals) {
      if (p.applied) continue;
      if (lower.includes('amazon') && p.sender.includes('amazon')) {
        p.targetLabel = 'Promotions';
        p.archive = true;
        p.coherenceStatus = 'coherent';
        p.divergenceWarning = null;
        changed++;
      }
      if (lower.includes('linear') && p.sender.includes('linear')) {
        p.targetLabel = 'Newsletters';
        p.archive = true;
        p.coherenceStatus = 'coherent';
        changed++;
      }
      if (lower.includes('inbox') && lower.includes('all')) {
        p.archive = false;
        changed++;
      }
    }

    this.state.refinePrompt = '';
    this.notify(
      changed > 0
        ? `Refined ${changed} proposal(s) based on your feedback.`
        : 'Proposals reviewed — adjust individual cards or mention a sender/label to redirect.',
      'info'
    );
  }

  // --- Chapter 4: Safe Dry-Run Inbox Alignment ---
  runDryRunAlignment() {
    const skipList = this.state.alignSkipLabels
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const skipSet = new Set(skipList.map((s) => s.toLowerCase()));

    const filters = [
      { label: 'Dev', criteria: 'from:notifications@github.com', currentArchive: true },
      { label: 'Orders', criteria: 'from:auto-confirm@amazon.it', currentArchive: true },
      { label: 'Finance/Banking', criteria: 'from:avvisi@intesasanpaolo.com', currentArchive: true },
      { label: 'Newsletters', criteria: 'from:dan@tldrnewsletter.com', currentArchive: true },
      { label: 'Promotions', criteria: 'from:offers@brand.example', currentArchive: true },
    ];

    const filtersToUpdate = filters
      .map((f) => ({ ...f, desiredArchive: skipSet.has(f.label.toLowerCase()) }))
      .filter((f) => f.currentArchive !== f.desiredArchive);

    const restoreByLabel = Object.keys(this.state.descriptions)
      .filter((lbl) => !skipSet.has(lbl.toLowerCase()))
      .slice(0, 3)
      .map((lbl, idx) => ({ labelName: lbl, count: 4 + idx * 3 }));

    this.state.alignPreview = {
      skipList,
      days: this.state.alignDays,
      filtersToUpdate,
      restoreByLabel,
      totalMessages: restoreByLabel.reduce((s, r) => s + r.count, 0),
    };
    this.notify('Dry run complete — zero changes made yet. Review below.', 'info');
  }

  applyAlignment() {
    if (!this.state.alignPreview) return;
    const { filtersToUpdate, totalMessages } = this.state.alignPreview;
    this.state.alignPreview = null;
    this.notify(
      `Aligned ${filtersToUpdate.length} filter(s) safely (create-before-delete) and restored ${totalMessages} recent email(s) to Inbox.`
    );
  }

  // --- Rendering ---
  render() {
    const labelCount = Object.keys(this.state.descriptions).length;
    const pendingProposals = this.state.proposals.filter((p) => !p.applied).length;
    const senderCount = Object.values(this.state.senderNotes).reduce(
      (sum, bucket) => sum + Object.keys(bucket || {}).length,
      0
    );

    this.root.innerHTML = '';

    // Floating Toasts
    if (this.state.toasts.length > 0) {
      const toastWrap = document.createElement('div');
      toastWrap.className = 'toast-wrap';
      for (const t of this.state.toasts) {
        const el = document.createElement('div');
        el.className = `toast toast-${t.kind}`;
        el.textContent = t.text;
        toastWrap.appendChild(el);
      }
      this.root.appendChild(toastWrap);
    }

    // Prototype Top Switcher Bar (Gmail + Companion <-> Main Extension Studio Page)
    const protoBar = document.createElement('div');
    protoBar.className = 'proto-bar';
    protoBar.innerHTML = `
      <div class="proto-tabs" role="tablist">
        <button type="button" class="proto-tab" id="tab-gmail-surface" role="tab" aria-selected="${this.state.surface === 'gmail'}">
          <span>Gmail + Companion</span>
          ${pendingProposals > 0 && !this.state.snoozed ? `<span class="badge badge-warn">${pendingProposals}</span>` : ''}
        </button>
        <button type="button" class="proto-tab" id="tab-studio-surface" role="tab" aria-selected="${this.state.surface === 'studio'}">
          <span>✦ Gemini Label Studio (Main Extension Page)</span>
        </button>
      </div>
      <div class="row">
        <span class="proto-hint">Live linked prototype · same localStorage</span>
        <button type="button" class="btn btn-outlined btn-sm" id="top-theme-btn">
          ${this.state.theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>
    `;
    protoBar.querySelector('#tab-gmail-surface').addEventListener('click', () =>
      this.setSurface('gmail')
    );
    protoBar.querySelector('#tab-studio-surface').addEventListener('click', () =>
      this.setSurface('studio')
    );
    protoBar.querySelector('#top-theme-btn').addEventListener('click', () => this.toggleTheme());
    this.root.appendChild(protoBar);

    if (this.state.surface === 'gmail') {
      this.root.appendChild(
        this.renderGmailCompanionView({ labelCount, pendingProposals, senderCount })
      );
      return;
    }

    const studioShell = document.createElement('div');
    studioShell.className = 'app-shell';

    // Left Guided Journey Rail
    const rail = document.createElement('aside');
    rail.className = 'rail';
    rail.innerHTML = `
      <div class="brand">
        <div class="brand-mark">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2C13.2 7.4 16.6 10.8 22 12C16.6 13.2 13.2 16.6 12 22C10.8 16.6 7.4 13.2 2 12C7.4 10.8 10.8 7.4 12 2Z"/>
          </svg>
        </div>
        <div>
          <div class="brand-title">Gemini Label Studio</div>
          <div class="brand-sub">Self-narrating Gmail organizer</div>
        </div>
      </div>
    `;

    const nav = document.createElement('nav');
    nav.className = 'story-nav';
    nav.setAttribute('aria-label', 'Guided workflow');

    const steps = [
      {
        id: 'setup',
        num: '1',
        title: 'Start & Safety',
        desc: 'Sandbox or Gmail + Gemini',
        pill: this.state.mode === 'sandbox' ? 'Sandbox' : 'Live',
      },
      {
        id: 'labels',
        num: '2',
        title: 'Your Labels',
        desc: 'Name = function + exceptions',
        pill: `${labelCount}`,
      },
      {
        id: 'organize',
        num: '3',
        title: 'Organize Mail',
        desc: 'Review sender flows & coherence',
        pill: pendingProposals > 0 ? `${pendingProposals} to review` : 'All done',
      },
      {
        id: 'memory',
        num: '4',
        title: 'AI Memory & Sync',
        desc: 'Sender notes & dry-run alignment',
        pill: `${senderCount} senders`,
      },
    ];

    for (const s of steps) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'story-step';
      if (this.state.step === s.id) btn.setAttribute('aria-current', 'step');
      btn.innerHTML = `
        <span class="step-num">${s.num}</span>
        <div class="step-meta">
          <div class="step-title">
            <span>${s.title}</span>
            <span class="step-pill">${s.pill}</span>
          </div>
          <div class="step-desc">${s.desc}</div>
        </div>
      `;
      btn.addEventListener('click', () => this.setStep(s.id));
      nav.appendChild(btn);
    }
    rail.appendChild(nav);

    const railFooter = document.createElement('div');
    railFooter.className = 'rail-footer';
    railFooter.innerHTML = `
      <div class="promise-box">
        <strong>Human-in-the-loop promise:</strong><br/>
        Nothing touches Gmail until you see the visual diff and approve it. Inbox stays your main feed by default.
      </div>
      <div class="rail-controls">
        <span class="muted">${this.state.email}</span>
        <button type="button" class="btn btn-outlined btn-sm" id="back-to-gmail-btn">
          ← Gmail
        </button>
      </div>
    `;
    railFooter.querySelector('#back-to-gmail-btn').addEventListener('click', () =>
      this.setSurface('gmail')
    );
    rail.appendChild(railFooter);
    studioShell.appendChild(rail);

    // Main Content Stage
    const stage = document.createElement('main');
    stage.className = 'stage';

    if (this.state.step === 'setup') stage.appendChild(this.renderSetupChapter());
    else if (this.state.step === 'labels') stage.appendChild(this.renderLabelsChapter());
    else if (this.state.step === 'organize') stage.appendChild(this.renderOrganizeChapter());
    else stage.appendChild(this.renderMemoryChapter());

    studioShell.appendChild(stage);
    this.root.appendChild(studioShell);
  }

  renderGmailCompanionView({ labelCount, pendingProposals, senderCount }) {
    const frame = document.createElement('div');
    frame.className = 'gmail-frame';

    const selectedMsg =
      this.state.gmailMessages.find((m) => m.id === this.state.selectedMessageId) ||
      this.state.gmailMessages[0];

    const pendingAlerts =
      this.state.proposals.filter(
        (p) => !p.applied && (p.coherenceStatus !== 'coherent' || p.divergenceWarning)
      ).length + this.state.labelProposals.filter((lp) => !lp.saved).length;

    const newSendersCount = this.state.proposals.filter(
      (p) => !p.applied && p.coherenceStatus === 'coherent'
    ).length;

    // 1. Gmail Top Header with Integrated Companion Pill + Popover
    const header = document.createElement('header');
    header.className = 'gmail-header';

    const pillCalm = this.state.snoozed || (pendingProposals === 0 && pendingAlerts === 0);
    const pillLabel = this.state.snoozed
      ? 'Quiet'
      : pendingAlerts > 0
        ? `${pendingProposals} to review · ${pendingAlerts} alert${pendingAlerts > 1 ? 's' : ''}`
        : pendingProposals > 0
          ? `${pendingProposals} new sender${pendingProposals > 1 ? 's' : ''}`
          : 'All organized';

    header.innerHTML = `
      <div class="gmail-brand">
        <span style="color:#ea4335;font-size:18px">M</span>
        <span>Gmail</span>
      </div>
      <div class="gmail-search">Search mail (mock inbox synced with Label Studio)</div>
      <div class="gmail-header-right">
        <button type="button" class="companion-pill ${pillCalm ? 'calm' : ''}" id="companion-pill-btn" aria-expanded="${this.state.companionOpen}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2C13.2 7.4 16.6 10.8 22 12C16.6 13.2 13.2 16.6 12 22C10.8 16.6 7.4 13.2 2 12C7.4 10.8 10.8 7.4 12 2Z"/>
          </svg>
          <span>${pillLabel}</span>
          ${!this.state.snoozed ? `<span class="companion-dot ${pendingAlerts === 0 ? 'ok' : ''}"></span>` : ''}
        </button>
      </div>
    `;

    const rightSlot = header.querySelector('.gmail-header-right');
    header.querySelector('#companion-pill-btn').addEventListener('click', () => {
      this.state.companionOpen = !this.state.companionOpen;
      this.render();
    });

    // Companion Mini-Popover (all 5 features!)
    if (this.state.companionOpen) {
      const pop = document.createElement('div');
      pop.className = 'companion-popover';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Gemini Label Companion');

      const known = selectedMsg ? this.findKnownSender(selectedMsg.sender) : null;
      const msgProposal = selectedMsg
        ? this.state.proposals.find(
            (p) => !p.applied && p.sender.toLowerCase() === selectedMsg.sender.toLowerCase()
          )
        : null;

      let contextHtml = '';
      if (selectedMsg) {
        if (msgProposal?.divergenceWarning) {
          contextHtml = `
            <div class="pop-section conflict">
              <div class="row-between">
                <strong style="font-size:12.5px">Open email · Divergence detected</strong>
                <span class="badge badge-danger">Check</span>
              </div>
              <div class="muted" style="font-size:12px">
                <code>${selectedMsg.sender}</code> is saved under <strong>${known?.labelName || 'Orders'}</strong>,
                but this email looks like a promotional deal.
              </div>
              <div class="row">
                <button type="button" class="btn btn-primary btn-sm" id="pop-review-open-btn">Review in Studio →</button>
              </div>
            </div>
          `;
        } else if (known) {
          contextHtml = `
            <div class="pop-section">
              <div class="row-between">
                <strong style="font-size:12.5px">Open email · Known sender</strong>
                <span class="badge badge-inbox">→ ${known.labelName}</span>
              </div>
              <div class="muted" style="font-size:12px">
                <code>${selectedMsg.sender}</code> — ${known.note}
              </div>
              <div class="row">
                <button type="button" class="btn btn-outlined btn-sm" id="pop-edit-label-btn">Change label logic</button>
              </div>
            </div>
          `;
        } else {
          contextHtml = `
            <div class="pop-section accent">
              <div class="row-between">
                <strong style="font-size:12.5px">Open email · New sender</strong>
                <span class="badge badge-accent">Unlabeled</span>
              </div>
              <div class="muted" style="font-size:12px">
                <code>${selectedMsg.sender}</code> isn't classified yet.
              </div>
              <div class="row">
                <button type="button" class="btn btn-primary btn-sm" id="pop-classify-open-btn">Classify with Gemini →</button>
              </div>
            </div>
          `;
        }
      }

      pop.innerHTML = `
        <div class="pop-header">
          <strong style="font-size:13.5px">✦ Gemini Companion</strong>
          <label class="checkbox-row" style="font-size:12px;color:var(--text-muted)">
            <input type="checkbox" id="pop-snooze-cb" ${this.state.snoozed ? 'checked' : ''} />
            Quiet mode
          </label>
        </div>

        ${contextHtml}

        ${
          newSendersCount > 0 || pendingProposals > 0
            ? `
          <div class="pop-section">
            <div class="row-between">
              <strong style="font-size:12.5px">New classifiable senders</strong>
              <span class="badge badge-accent">${pendingProposals} ready</span>
            </div>
            <div class="muted" style="font-size:12px">
              Unlabeled senders grouped &amp; ready for visual review (Inbox stays your main feed).
            </div>
            <div class="row">
              <button type="button" class="btn btn-tonal btn-sm" id="pop-open-organize-btn">Review in Organize Mail →</button>
            </div>
          </div>
        `
            : ''
        }

        ${
          pendingAlerts > 0
            ? `
          <div class="pop-section warn">
            <div class="row-between">
              <strong style="font-size:12.5px">Coherence &amp; label proposals</strong>
              <span class="badge badge-warn">${pendingAlerts} waiting</span>
            </div>
            <div class="muted" style="font-size:12px">
              Borderline matches, sender divergences, or label rename suggestions need your confirmation.
            </div>
            <div class="row">
              <button type="button" class="btn btn-outlined btn-sm" id="pop-open-alerts-btn">Inspect decisions →</button>
            </div>
          </div>
        `
            : ''
        }

        <div class="pop-pulse">
          <span>${labelCount} labels · ${senderCount} senders · Sync OK</span>
          <button type="button" class="btn btn-primary btn-sm" id="pop-open-studio-btn">Open Studio</button>
        </div>
      `;

      pop.querySelector('#pop-snooze-cb')?.addEventListener('change', (e) => {
        this.state.snoozed = e.target.checked;
        this.render();
      });
      pop.querySelector('#pop-review-open-btn')?.addEventListener('click', () => {
        if (msgProposal) this.state.coherenceOpenId = msgProposal.id;
        this.setStep('organize');
      });
      pop.querySelector('#pop-edit-label-btn')?.addEventListener('click', () =>
        this.setStep('labels')
      );
      pop.querySelector('#pop-classify-open-btn')?.addEventListener('click', () =>
        this.setStep('organize')
      );
      pop.querySelector('#pop-open-organize-btn')?.addEventListener('click', () =>
        this.setStep('organize')
      );
      pop.querySelector('#pop-open-alerts-btn')?.addEventListener('click', () => {
        const hasLabelProps = this.state.labelProposals.some((lp) => !lp.saved);
        this.setStep(hasLabelProps ? 'labels' : 'organize');
      });
      pop.querySelector('#pop-open-studio-btn')?.addEventListener('click', () =>
        this.setStep('setup')
      );

      rightSlot.appendChild(pop);
    }

    frame.appendChild(header);

    // 2. Mock Gmail Body (Sidebar + Inbox List + Open Message Reader)
    const body = document.createElement('div');
    body.className = 'gmail-body';

    const sidebar = document.createElement('aside');
    sidebar.className = 'gmail-sidebar';
    sidebar.innerHTML = `
      <div class="gmail-nav-item active"><span>Inbox</span><span>${this.state.gmailMessages.length}</span></div>
      <div class="muted" style="font-size:11px;font-weight:700;padding:10px 12px 4px;text-transform:uppercase">Labels</div>
      ${Object.keys(this.state.descriptions)
        .sort((a, b) => a.localeCompare(b))
        .map((lbl) => `<div class="gmail-nav-item"><span>${lbl}</span></div>`)
        .join('')}
    `;
    body.appendChild(sidebar);

    const list = document.createElement('div');
    list.className = 'gmail-list';
    for (const msg of this.state.gmailMessages) {
      const row = document.createElement('div');
      row.className = `gmail-row ${msg.id === selectedMsg?.id ? 'selected' : ''}`;
      row.innerHTML = `
        <div class="gmail-row-top">
          <strong>${msg.senderName}</strong>
          <span class="muted" style="font-size:11.5px">${msg.date}</span>
        </div>
        <div class="gmail-row-subj">${msg.subject}</div>
        <div class="row-between">
          <span class="gmail-row-snip">${msg.snippet}</span>
          ${
            msg.label
              ? `<span class="badge badge-accent" style="font-size:10.5px">${msg.label}</span>`
              : `<span class="badge badge-warn" style="font-size:10.5px">Unlabeled</span>`
          }
        </div>
      `;
      row.addEventListener('click', () => {
        this.state.selectedMessageId = msg.id;
        this.state.companionOpen = true;
        this.render();
      });
      list.appendChild(row);
    }
    body.appendChild(list);

    const reader = document.createElement('section');
    reader.className = 'gmail-reader';
    if (selectedMsg) {
      reader.innerHTML = `
        <div class="gmail-reader-card">
          <div class="row-between">
            <h2 style="margin:0;font-size:18px">${selectedMsg.subject}</h2>
            ${selectedMsg.label ? `<span class="badge badge-accent">${selectedMsg.label}</span>` : '<span class="badge badge-skip">Unlabeled</span>'}
          </div>
          <div class="muted">
            <strong>${selectedMsg.senderName}</strong> &lt;<code>${selectedMsg.sender}</code>&gt; · ${selectedMsg.date}
          </div>
          <div style="white-space:pre-line;line-height:1.6;margin-top:6px">${selectedMsg.body}</div>
          <div class="muted" style="font-size:12px;padding-top:12px;border-top:1px solid var(--border)">
            Tip: click different emails on the left and watch the <strong>✦ Gemini Companion</strong> pill &amp; popover in the top bar adapt live to each sender.
          </div>
        </div>
      `;
    }
    body.appendChild(reader);
    frame.appendChild(body);
    return frame;
  }

  renderSetupChapter() {
    const wrap = document.createElement('div');
    wrap.className = 'stack';
    wrap.innerHTML = `
      <div class="chapter-header">
        <div class="chapter-eyebrow">Chapter 1 of 4 · Start & Safety</div>
        <h1 class="chapter-title">Think in Labels, never in raw Gmail filters</h1>
        <p class="chapter-narrative">
          In this studio, your <strong>Labels</strong> are the rules — each label has a clear purpose,
          explicit exceptions, and a name that matches what it does. Gmail filters are only the invisible
          machinery underneath. Emails stay in your <strong>Inbox</strong> by default unless a label specifically skips it.
        </p>
      </div>

      <div class="grid-2">
        <div class="card card-accent">
          <div class="card-header">
            <h2 class="card-title">Interactive Sandbox Mode</h2>
            <span class="badge badge-inbox">Active · Zero Risk</span>
          </div>
          <p class="muted">
            Explore the entire workflow — changing label logic, visual rename proposals, coherence checks
            (coherent, borderline, conflict), sender divergence detection, and dry-run alignment — without
            touching your real Gmail account.
          </p>
          <div class="row" style="margin-top:14px">
            <button type="button" class="btn btn-primary" id="start-journey-btn">
              Start Guided Tour → Your Labels
            </button>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Optional Live Gemini Connection</h2>
            <span class="badge badge-skip">Local-only</span>
          </div>
          <p class="muted">
            Your descriptions and per-sender notes are already persisted safely in
            <code>window.localStorage</code> (<code>ggf_gmail_label_descriptions_v1</code> &amp;
            <code>ggf_gmail_sender_notes_v1</code>).
          </p>
          <div class="field" style="margin-top:12px">
            <label for="studio-gemini-key">Gemini API Key (optional, stays in browser)</label>
            <input id="studio-gemini-key" type="password" class="input" placeholder="AIza..." value="${this.state.geminiApiKey}" />
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">How the 3-step loop works</h2>
          <span class="badge badge-accent">Self-Narrating Flow</span>
        </div>
        <div class="grid-2">
          <div>
            <strong>1. Define what each Label means</strong>
            <p class="muted">Set boundaries and exceptions (e.g. TLDR digests go to Newsletters, not Dev). If a label's purpose changes, Gemini proposes renaming it.</p>
          </div>
          <div>
            <strong>2. Review exact-sender proposals</strong>
            <p class="muted">Every unlabeled sender is shown as a clear visual flow (Sender → Label). Borderline or conflicting proposals pause for your confirmation.</p>
          </div>
        </div>
      </div>
    `;

    wrap.querySelector('#start-journey-btn')?.addEventListener('click', () => this.setStep('labels'));
    wrap.querySelector('#studio-gemini-key')?.addEventListener('input', (e) => {
      this.state.geminiApiKey = e.target.value;
      this.saveSettings();
    });
    return wrap;
  }

  renderLabelsChapter() {
    const wrap = document.createElement('div');
    wrap.className = 'stack';

    const header = document.createElement('div');
    header.className = 'chapter-header';
    header.innerHTML = `
      <div class="chapter-eyebrow">Chapter 2 of 4 · Semantic Labels</div>
      <h1 class="chapter-title">Your Labels define how mail is understood</h1>
      <p class="chapter-narrative">
        Want to change what a label covers? Describe it in plain language below. Gemini updates the affected
        descriptions and sibling exceptions — and if a label's name no longer matches its job, it proposes a rename.
      </p>
    `;
    wrap.appendChild(header);

    // Evolve Label Logic Card
    const logicCard = document.createElement('div');
    logicCard.className = 'card card-accent';
    logicCard.innerHTML = `
      <div class="card-header">
        <h2 class="card-title">Want to change the logic of your labels?</h2>
        <span class="badge badge-accent">Name ↔ Function</span>
      </div>
      <div class="field">
        <label for="logic-prompt">Describe the change (try: "Expand UniCa to also include online courses and workshops")</label>
        <textarea id="logic-prompt" class="textarea" placeholder='e.g. "Expand UniCa to also include online courses, certifications, and workshops"'>${this.state.logicPrompt}</textarea>
      </div>
      <div class="row-between" style="margin-top:12px">
        <button type="button" class="btn btn-outlined btn-sm" id="fill-example-btn">Try Rename Example</button>
        <button type="button" class="btn btn-primary" id="propose-logic-btn" ${!this.state.logicPrompt.trim() ? 'disabled' : ''}>
          Propose Logic Changes
        </button>
      </div>
    `;
    const logicInput = logicCard.querySelector('#logic-prompt');
    const proposeBtn = logicCard.querySelector('#propose-logic-btn');
    logicInput.addEventListener('input', () => {
      this.state.logicPrompt = logicInput.value;
      proposeBtn.disabled = !this.state.logicPrompt.trim();
    });
    logicCard.querySelector('#fill-example-btn').addEventListener('click', () => {
      this.state.logicPrompt =
        'Expand UniCa to also include online courses, certifications, and workshops';
      this.proposeLogicChange();
    });
    proposeBtn.addEventListener('click', () => this.proposeLogicChange());
    wrap.appendChild(logicCard);

    // Proposed Label Changes (with visual rename diff)
    for (const item of this.state.labelProposals) {
      const pCard = document.createElement('div');
      pCard.className = `card ${item.saved ? 'card-applied' : ''}`;
      const hasRename = Boolean(item.suggestedNewName);

      pCard.innerHTML = `
        <div class="card-header">
          <h3 class="card-title">${item.labelName}</h3>
          <span class="badge ${item.saved ? 'badge-inbox' : hasRename ? 'badge-warn' : 'badge-accent'}">
            ${item.saved ? 'Saved' : hasRename ? 'Rename Proposed' : 'Proposed Update'}
          </span>
        </div>
        ${
          hasRename
            ? `
          <div class="diff-box">
            <div class="diff-row">
              <span class="muted">Label name drift:</span>
              <span class="diff-old">${item.labelName}</span>
              <span>→</span>
              <span class="diff-new">${item.suggestedNewName}</span>
            </div>
            <div class="muted">${item.renameReason}</div>
            <label class="checkbox-row">
              <input type="checkbox" class="rename-cb" ${item.applyRename ? 'checked' : ''} ${item.saved ? 'disabled' : ''} />
              Rename label in Gmail when saving
            </label>
          </div>
        `
            : ''
        }
        <textarea class="textarea desc-edit" ${item.saved ? 'disabled' : ''}>${item.description}</textarea>
        <div class="row-between" style="margin-top:12px">
          <span class="muted">Review or edit wording before saving to localStorage</span>
          <button type="button" class="btn btn-primary btn-sm accept-lp-btn" ${item.saved ? 'disabled' : ''}>
            ${item.saved ? 'Saved' : hasRename && item.applyRename ? 'Rename & Save' : 'Accept & Save'}
          </button>
        </div>
      `;

      pCard.querySelector('.rename-cb')?.addEventListener('change', (e) => {
        item.applyRename = e.target.checked;
        this.render();
      });
      pCard.querySelector('.desc-edit')?.addEventListener('input', (e) => {
        item.description = e.target.value;
      });
      pCard.querySelector('.accept-lp-btn')?.addEventListener('click', () =>
        this.acceptLabelProposal(item)
      );
      wrap.appendChild(pCard);
    }

    // Current Saved Label Contract Cards
    const grid = document.createElement('div');
    grid.className = 'grid-2';
    for (const [name, meta] of Object.entries(this.state.descriptions).sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      const skips = skipsInboxFromDescription(meta.description);
      const exc = extractExceptions(meta.description);
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `
        <div class="card-header">
          <h3 class="card-title">${name}</h3>
          <span class="badge ${skips ? 'badge-skip' : 'badge-inbox'}">
            ${skips ? 'Skips Inbox' : 'Stays in Inbox'}
          </span>
        </div>
        <p class="muted" style="margin:0 0 10px">${meta.description}</p>
        ${exc ? `<div class="chips"><span class="chip">Excludes: ${exc}</span></div>` : ''}
      `;
      grid.appendChild(card);
    }
    wrap.appendChild(grid);

    // Guided Next Step Bar
    const next = document.createElement('div');
    next.className = 'next-step-bar';
    next.innerHTML = `
      <div>
        <strong>Next step:</strong> Let Gemini organize your unlabeled mail using these label contracts.
      </div>
      <button type="button" class="btn btn-primary" id="next-to-organize">
        Continue → Organize Mail
      </button>
    `;
    next.querySelector('#next-to-organize').addEventListener('click', () => this.setStep('organize'));
    wrap.appendChild(next);

    return wrap;
  }

  renderOrganizeChapter() {
    const wrap = document.createElement('div');
    wrap.className = 'stack';

    const header = document.createElement('div');
    header.className = 'chapter-header';
    header.innerHTML = `
      <div class="chapter-eyebrow">Chapter 3 of 4 · Organize Unlabeled Mail</div>
      <h1 class="chapter-title">Review where each sender should go</h1>
      <p class="chapter-narrative">
        Each card below represents one exact sender. Click <strong>Approve &amp; Apply</strong> to test the
        live 3-state <strong>Coherence Shield</strong>: coherent proposals apply cleanly, borderline ones ask
        confirmation, and conflicting ones invite you to redirect Gemini.
      </p>
    `;
    wrap.appendChild(header);

    // Conversational Refine Bar
    const refineCard = document.createElement('div');
    refineCard.className = 'card';
    refineCard.innerHTML = `
      <div class="row">
        <input id="refine-input" class="input" style="flex:1" placeholder='Refine proposals in plain language (e.g. "Move Amazon deals to Promotions, move Linear to Newsletters")' value="${this.state.refinePrompt}" />
        <button type="button" class="btn btn-tonal" id="refine-btn">Refine with Gemini</button>
      </div>
    `;
    const rInput = refineCard.querySelector('#refine-input');
    rInput.addEventListener('input', () => {
      this.state.refinePrompt = rInput.value;
    });
    refineCard.querySelector('#refine-btn').addEventListener('click', () =>
      this.handleRefineProposals()
    );
    wrap.appendChild(refineCard);

    // Visual Proposal Cards
    for (const prop of this.state.proposals) {
      const card = document.createElement('div');
      card.className = `card ${prop.applied ? 'card-applied' : ''}`;
      const initials = prop.sender.slice(0, 2).toUpperCase();
      const statusBadge = prop.applied
        ? '<span class="badge badge-inbox">✓ Applied</span>'
        : prop.coherenceStatus === 'incoherent'
          ? '<span class="badge badge-danger">✕ Conflicts with Label</span>'
          : prop.coherenceStatus === 'needs_confirmation'
            ? '<span class="badge badge-warn">⚠ Borderline · Confirm</span>'
            : '<span class="badge badge-inbox">✓ Coherent</span>';

      card.innerHTML = `
        <div class="card-header">
          <h3 class="card-title">${prop.title}</h3>
          ${statusBadge}
        </div>

        <div class="flow-bar">
          <div class="sender-pill">
            <span class="avatar">${initials}</span>
            <span class="sender-addr">${prop.sender}</span>
          </div>
          <span class="muted">(${prop.emailCount} emails · ${prop.coherence} coherence)</span>
          <span class="flow-arrow">→</span>
          <span class="badge badge-accent">${prop.targetLabel}</span>
          <span class="badge ${prop.archive ? 'badge-skip' : 'badge-inbox'}">
            ${prop.archive ? 'Skips Inbox' : 'Stays in Inbox'}
          </span>
        </div>

        ${
          prop.divergenceWarning
            ? `<div class="coherence-box conflict" style="margin:0 0 10px">
                 <div class="coherence-title">${prop.divergenceWarning}</div>
               </div>`
            : ''
        }

        <p class="muted" style="margin:0 0 8px">${prop.reasoning}</p>
        <ul class="sample-list">
          ${prop.subjects.map((s) => `<li>${s}</li>`).join('')}
        </ul>

        <div class="row-between" style="margin-top:14px">
          <label class="checkbox-row">
            <input type="checkbox" class="skip-cb" ${prop.archive ? 'checked' : ''} ${prop.applied ? 'disabled' : ''} />
            Skip Inbox (archive)
          </label>
          <button type="button" class="btn ${prop.applied ? 'btn-outlined' : 'btn-primary'} btn-sm approve-btn" ${prop.applied ? 'disabled' : ''}>
            ${prop.applied ? 'Applied to Gmail' : 'Approve & Apply'}
          </button>
        </div>
      `;

      card.querySelector('.skip-cb')?.addEventListener('change', (e) => {
        prop.archive = e.target.checked;
        this.render();
      });
      card.querySelector('.approve-btn')?.addEventListener('click', () =>
        this.handleApproveProposal(prop, false)
      );

      // Inline Coherence Review Gate
      if (this.state.coherenceOpenId === prop.id && !prop.applied) {
        const isConflict = prop.coherenceStatus === 'incoherent';
        const cBox = document.createElement('div');
        cBox.className = `coherence-box ${isConflict ? 'conflict' : ''}`;
        cBox.innerHTML = `
          <div class="coherence-title">
            ${isConflict ? `Blocked: conflicts with "${prop.targetLabel}"` : `Confirm coherence with "${prop.targetLabel}"`}
          </div>
          <div class="muted">${prop.coherenceReason}</div>
          ${
            !isConflict && prop.suggestedDescription
              ? `<label class="checkbox-row">
                   <input type="checkbox" class="upd-desc-cb" ${this.state.coherenceUpdateDesc ? 'checked' : ''} />
                   Also update "${prop.targetLabel}" description to include this
                 </label>`
              : ''
          }
          <div class="row">
            <input class="input redirect-inp" style="flex:1" placeholder='Tell Gemini how to sort this instead (e.g. "Move to Promotions")' value="${this.state.redirectText}" />
            <button type="button" class="btn btn-outlined btn-sm redirect-send-btn">Redirect Gemini</button>
            ${
              !isConflict
                ? `<button type="button" class="btn btn-primary btn-sm confirm-apply-btn">Confirm &amp; Apply</button>`
                : ''
            }
          </div>
        `;
        cBox.querySelector('.upd-desc-cb')?.addEventListener('change', (e) => {
          this.state.coherenceUpdateDesc = e.target.checked;
        });
        cBox.querySelector('.redirect-inp')?.addEventListener('input', (e) => {
          this.state.redirectText = e.target.value;
        });
        cBox.querySelector('.redirect-send-btn')?.addEventListener('click', () =>
          this.handleRedirectProposal(prop)
        );
        cBox.querySelector('.confirm-apply-btn')?.addEventListener('click', () =>
          this.handleApproveProposal(prop, true)
        );
        card.appendChild(cBox);
      }

      wrap.appendChild(card);
    }

    const next = document.createElement('div');
    next.className = 'next-step-bar';
    next.innerHTML = `
      <div>
        <strong>Under the hood:</strong> Inspect saved sender memory or run a safe dry-run inbox alignment.
      </div>
      <button type="button" class="btn btn-outlined" id="next-to-memory">
        Inspect AI Memory &amp; Alignment →
      </button>
    `;
    next.querySelector('#next-to-memory').addEventListener('click', () => this.setStep('memory'));
    wrap.appendChild(next);

    return wrap;
  }

  renderMemoryChapter() {
    const wrap = document.createElement('div');
    wrap.className = 'stack';

    const descCount = Object.keys(this.state.descriptions).length;
    const senderEntries = Object.entries(this.state.senderNotes).filter(
      ([, senders]) => Object.keys(senders || {}).length > 0
    );
    const totalSenders = senderEntries.reduce(
      (sum, [, senders]) => sum + Object.keys(senders).length,
      0
    );

    const header = document.createElement('div');
    header.className = 'chapter-header';
    header.innerHTML = `
      <div class="chapter-eyebrow">Chapter 4 of 4 · Transparent AI Memory &amp; Alignment</div>
      <h1 class="chapter-title">Inspectable when you want it, invisible when you don't</h1>
      <p class="chapter-narrative">
        Per-sender behavioral notes stay strictly separated from your Labels workspace. They are synced
        automatically to <code>window.localStorage</code> so Gemini can compare future emails from known
        senders against what they used to send.
      </p>
    `;
    wrap.appendChild(header);

    // AI Memory Card
    const memCard = document.createElement('div');
    memCard.className = 'card stack';
    memCard.innerHTML = `
      <div class="row-between">
        <div>
          <h2 class="card-title">Synced Storage Snapshot</h2>
          <div class="muted">${descCount} label descriptions · ${totalSenders} sender behavioral profiles in <code>localStorage</code></div>
        </div>
        <span class="badge badge-inbox">Dual-Sync Ready</span>
      </div>
      <details class="accordion" open>
        <summary>
          <span>Inspect Saved Sender Behavioral Notes (${totalSenders})</span>
          <span class="muted">Click to collapse</span>
        </summary>
        <div class="stack" style="margin-top:12px">
          ${senderEntries
            .map(
              ([lbl, senders]) => `
            <div>
              <strong>${lbl}</strong>
              <ul class="sample-list">
                ${Object.entries(senders)
                  .map(([addr, meta]) => `<li><code>${addr}</code> — ${meta.note}</li>`)
                  .join('')}
              </ul>
            </div>
          `
            )
            .join('')}
        </div>
      </details>
    `;
    wrap.appendChild(memCard);

    // Safe Dry-Run Inbox Alignment Card
    const alignCard = document.createElement('div');
    alignCard.className = 'card stack';
    alignCard.innerHTML = `
      <div class="card-header">
        <h2 class="card-title">Safe Dry-Run Inbox &amp; Filter Alignment</h2>
        <span class="badge badge-accent">Preview First</span>
      </div>
      <p class="muted" style="margin:0">
        Need to align older filters or restore recently archived mail back to your Inbox? Preview the exact
        changes first — nothing is modified until you explicitly confirm.
      </p>
      <div class="grid-2">
        <div class="field">
          <label for="align-skip-inp">Labels that should STILL Skip Inbox</label>
          <input id="align-skip-inp" class="input" value="${this.state.alignSkipLabels}" />
        </div>
        <div class="field">
          <label for="align-days-inp">Restore archived mail from last N days</label>
          <input id="align-days-inp" type="number" min="0" max="365" class="input" value="${this.state.alignDays}" />
        </div>
      </div>
      <div class="row">
        <button type="button" class="btn btn-tonal" id="dry-run-btn">Preview Alignment (Dry Run)</button>
      </div>
    `;

    alignCard.querySelector('#align-skip-inp').addEventListener('input', (e) => {
      this.state.alignSkipLabels = e.target.value;
    });
    alignCard.querySelector('#align-days-inp').addEventListener('input', (e) => {
      this.state.alignDays = Math.max(0, Number(e.target.value) || 0);
    });
    alignCard.querySelector('#dry-run-btn').addEventListener('click', () =>
      this.runDryRunAlignment()
    );

    if (this.state.alignPreview) {
      const p = this.state.alignPreview;
      const pBox = document.createElement('div');
      pBox.className = 'diff-box';
      pBox.innerHTML = `
        <strong>Dry-Run Preview: ${p.filtersToUpdate.length} filter(s) · ${p.totalMessages} recent email(s) (last ${p.days}d)</strong>
        <ul class="sample-list">
          ${p.filtersToUpdate
            .map(
              (f) =>
                `<li><strong>${f.label}</strong>: ${f.desiredArchive ? 'Keep Inbox → Skip Inbox' : 'Skip Inbox → Keep in Inbox'} (<code>${f.criteria}</code>)</li>`
            )
            .join('')}
        </ul>
        <div class="muted">Restore to Inbox: ${p.restoreByLabel.map((r) => `${r.labelName} (${r.count})`).join(', ')}</div>
        <div class="row" style="margin-top:6px">
          <button type="button" class="btn btn-primary btn-sm" id="confirm-align-btn">Confirm &amp; Apply Alignment</button>
        </div>
      `;
      pBox.querySelector('#confirm-align-btn').addEventListener('click', () =>
        this.applyAlignment()
      );
      alignCard.appendChild(pBox);
    }

    wrap.appendChild(alignCard);
    return wrap;
  }
}

const root = document.getElementById('app');
if (root) {
  new LabelStudioApp(root);
}

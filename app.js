/* لَقْطَة — Core Application Logic (Voice, Reminders, Tags, PWA, Supabase Sync) */
(() => {
  'use strict';

  const STORAGE_KEYS = {
    items: 'laqta_items_v2',
    prefs: 'laqta_prefs_v2',
    sync: 'laqta_sync_v2',
    theme: 'laqta_theme_v2'
  };

  const DEFAULT_PREFS = {
    voiceLang: 'ar-MA',
    autoSaveVoice: true,
    tags: ['عام', 'عمل', 'شخصي', 'فكرة']
  };

  const DEFAULT_SYNC = {
    enabled: false,
    url: '',
    key: '',
    room: ''
  };

  // State
  let items = loadJSON(STORAGE_KEYS.items, []);
  let prefs = { ...DEFAULT_PREFS, ...loadJSON(STORAGE_KEYS.prefs, {}) };
  let syncCfg = { ...DEFAULT_SYNC, ...loadJSON(STORAGE_KEYS.sync, {}) };
  if (!Array.isArray(prefs.tags) || prefs.tags.length === 0) {
    prefs.tags = DEFAULT_PREFS.tags.slice();
  }

  let activeTab = 'inbox';
  let activeTagFilter = 'all';
  let searchQuery = '';
  let pendingReminder = null;
  let editingId = null;
  let lastDeletedItem = null;
  let toastTimer = null;
  let deferredInstallPrompt = null;

  // Voice state
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let isRecording = false;
  let cancelVoiceFlag = false;
  let liveTranscript = '';

  // Sync state
  let syncTimer = null;
  let isSyncing = false;

  // Elements
  const $ = (id) => document.getElementById(id);
  const captureInput = $('captureInput');
  const addBtn = $('addBtn');
  const voiceBtn = $('voiceBtn');
  const voiceBar = $('voiceBar');
  const voiceBarText = $('voiceBarText');
  const voiceStopSaveBtn = $('voiceStopSaveBtn');
  const voiceCancelBtn = $('voiceCancelBtn');
  const voiceNotice = $('voiceNotice');
  const voiceNoticeText = $('voiceNoticeText');
  const voiceNoticeClose = $('voiceNoticeClose');

  const tagSelect = $('tagSelect');
  const reminderToggleBtn = $('reminderToggleBtn');
  const reminderBtnLabel = $('reminderBtnLabel');
  const reminderPopover = $('reminderPopover');
  const reminderCustomInput = $('reminderCustomInput');
  const reminderClearBtn = $('reminderClearBtn');
  const detectBadge = $('detectBadge');

  const itemsList = $('itemsList');
  const emptyState = $('emptyState');
  const emptyTitle = $('emptyTitle');
  const emptyDesc = $('emptyDesc');
  const tabBtns = document.querySelectorAll('.tab-btn');
  const searchToggle = $('searchToggle');
  const searchBar = $('searchBar');
  const searchInput = $('searchInput');
  const clearSearchBtn = $('clearSearchBtn');
  const tagFilterRow = $('tagFilterRow');

  const themeToggle = $('themeToggle');
  const themeIconMoon = $('themeIconMoon');
  const themeIconSun = $('themeIconSun');
  const metaThemeColor = $('metaThemeColor');
  const installBtn = $('installBtn');
  const syncPill = $('syncPill');
  const syncLabel = $('syncLabel');

  const settingsBtn = $('settingsBtn');
  const settingsModal = $('settingsModal');
  const closeModalBtn = $('closeModalBtn');
  const modalTabs = document.querySelectorAll('.modal-tab');
  const footerSyncBtn = $('footerSyncBtn');
  const footerInstallBtn = $('footerInstallBtn');
  const clearDoneBtn = $('clearDoneBtn');

  // Sync modal fields
  const syncEnabledEl = $('syncEnabled');
  const supabaseUrlEl = $('supabaseUrl');
  const supabaseKeyEl = $('supabaseKey');
  const syncRoomEl = $('syncRoom');
  const saveSyncBtn = $('saveSyncBtn');
  const copySqlBtn = $('copySqlBtn');
  const sqlSnippet = $('sqlSnippet');

  // Prefs modal fields
  const voiceLangSelect = $('voiceLangSelect');
  const autoSaveVoiceToggle = $('autoSaveVoiceToggle');
  const enableNotifBtn = $('enableNotifBtn');
  const tagsManager = $('tagsManager');
  const newTagInput = $('newTagInput');
  const addTagBtn = $('addTagBtn');

  // Backup fields
  const exportBtn = $('exportBtn');
  const importInput = $('importInput');

  // Toast
  const toast = $('toast');
  const toastMsg = $('toastMsg');
  const toastUndo = $('toastUndo');

  // Helpers
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }

  function uid() {
    return 'lq_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function isUrl(text) {
    const t = text.trim();
    return /^https?:\/\/\S+$/i.test(t) || /^www\.\S+\.\S+$/i.test(t);
  }

  function normalizeUrl(text) {
    const t = text.trim();
    return /^https?:\/\//i.test(t) ? t : 'https://' + t;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (m) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[m]));
  }

  function showToast(message, showUndo = false) {
    toastMsg.textContent = message;
    toastUndo.classList.toggle('hidden', !showUndo);
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, showUndo ? 4500 : 2200);
  }

  function playChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.46);
    } catch {}
  }

  function formatRelativeTime(ts) {
    const diff = Math.floor((Date.now() - ts) / 1000);
    if (diff < 60) return 'الآن';
    const m = Math.floor(diff / 60);
    if (m < 60) return `منذ ${m} د`;
    const h = Math.floor(m / 60);
    if (h < 24) return `منذ ${h} س`;
    const d = Math.floor(h / 24);
    return `منذ ${d} ي`;
  }

  function formatReminder(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const isTomorrow = d.toDateString() === tomorrow.toDateString();
    const timeStr = d.toLocaleTimeString('ar-MA', { hour: '2-digit', minute: '2-digit' });
    if (isToday) return `اليوم ${timeStr}`;
    if (isTomorrow) return `غداً ${timeStr}`;
    return d.toLocaleDateString('ar-MA', { month: 'short', day: 'numeric' }) + ' ' + timeStr;
  }

  function toLocalInputValue(ts) {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // Theme
  function applyTheme(mode) {
    document.documentElement.setAttribute('data-theme', mode);
    const isLight = mode === 'light';
    themeIconMoon.classList.toggle('hidden', isLight);
    themeIconSun.classList.toggle('hidden', !isLight);
    metaThemeColor.setAttribute('content', isLight ? '#f4f6fa' : '#0e1116');
    localStorage.setItem(STORAGE_KEYS.theme, mode);
  }

  const savedTheme = localStorage.getItem(STORAGE_KEYS.theme) || 'dark';
  applyTheme(savedTheme);

  themeToggle.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  // Items persistence
  function persistItems(triggerSync = true) {
    saveJSON(STORAGE_KEYS.items, items);
    if (triggerSync) scheduleSync();
  }

  function addItem(rawText, forceType = null) {
    const text = rawText.trim();
    if (!text) return;

    const now = Date.now();
    const type = forceType === 'voice' ? 'voice' : (isUrl(text) ? 'link' : 'task');
    const tag = tagSelect.value || prefs.tags[0] || 'عام';

    const newItem = {
      id: uid(),
      text,
      type,
      tag,
      done: false,
      pinned: false,
      reminderAt: pendingReminder,
      notified: false,
      deleted: false,
      createdAt: now,
      updatedAt: now
    };

    const hadReminder = Boolean(pendingReminder);
    items.unshift(newItem);
    captureInput.value = '';
    captureInput.style.height = 'auto';
    pendingReminder = null;
    updateReminderUI();
    updateDetectBadge();

    if (activeTab === 'done') activeTab = 'inbox';
    persistItems(true);
    render();

    const msg = type === 'link'
      ? 'تم حفظ الرابط ✓'
      : type === 'voice'
        ? 'تم تحويل الصوت وحفظه ✓'
        : hadReminder
          ? 'تم الحفظ مع تذكير ✓'
          : 'تم الحفظ ✓';
    showToast(msg);
  }

  function updateItem(id, patch) {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    Object.assign(item, patch, { updatedAt: Date.now() });
    persistItems(true);
    render();
  }

  function deleteItem(id) {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    lastDeletedItem = { ...item };
    item.deleted = true;
    item.updatedAt = Date.now();
    persistItems(true);
    render();
    showToast('تم الحذف', true);
  }

  toastUndo.addEventListener('click', () => {
    if (!lastDeletedItem) return;
    const existing = items.find((i) => i.id === lastDeletedItem.id);
    if (existing) {
      existing.deleted = false;
      existing.updatedAt = Date.now();
    } else {
      items.unshift({ ...lastDeletedItem, deleted: false, updatedAt: Date.now() });
    }
    lastDeletedItem = null;
    persistItems(true);
    render();
    showToast('تم الاسترجاع ✓');
  });

  // Capture UI interactions
  function updateDetectBadge() {
    detectBadge.classList.toggle('hidden', !isUrl(captureInput.value));
  }

  captureInput.addEventListener('input', () => {
    captureInput.style.height = 'auto';
    captureInput.style.height = Math.min(captureInput.scrollHeight, 180) + 'px';
    updateDetectBadge();
  });

  captureInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      addItem(captureInput.value);
    }
  });

  addBtn.addEventListener('click', () => {
    addItem(captureInput.value);
    captureInput.focus();
  });

  // Global keyboard shortcuts: "/" or Ctrl+K
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      captureInput.focus();
    } else if (e.key === '/' && !isTyping && settingsModal.classList.contains('hidden')) {
      e.preventDefault();
      captureInput.focus();
    } else if (e.key === 'Escape' && !settingsModal.classList.contains('hidden')) {
      closeModal();
    }
  });

  // Reminder popover
  function updateReminderUI() {
    if (pendingReminder) {
      reminderToggleBtn.classList.add('active');
      reminderBtnLabel.textContent = formatReminder(pendingReminder);
      reminderCustomInput.value = toLocalInputValue(pendingReminder);
    } else {
      reminderToggleBtn.classList.remove('active');
      reminderBtnLabel.textContent = 'تذكير';
      reminderCustomInput.value = '';
    }
  }

  reminderToggleBtn.addEventListener('click', () => {
    reminderPopover.classList.toggle('hidden');
  });

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const now = new Date();
      let target = new Date();
      const preset = btn.dataset.preset;
      if (preset === '15m') {
        target = new Date(now.getTime() + 15 * 60 * 1000);
      } else if (preset === '1h') {
        target = new Date(now.getTime() + 60 * 60 * 1000);
      } else if (preset === 'tonight') {
        target.setHours(20, 0, 0, 0);
        if (target <= now) target.setDate(target.getDate() + 1);
      } else if (preset === 'tomorrow') {
        target.setDate(now.getDate() + 1);
        target.setHours(9, 0, 0, 0);
      }
      pendingReminder = target.getTime();
      updateReminderUI();
      reminderPopover.classList.add('hidden');
      requestNotifPermissionQuiet();
    });
  });

  reminderCustomInput.addEventListener('change', () => {
    if (reminderCustomInput.value) {
      pendingReminder = new Date(reminderCustomInput.value).getTime();
      updateReminderUI();
      requestNotifPermissionQuiet();
    }
  });

  reminderClearBtn.addEventListener('click', () => {
    pendingReminder = null;
    updateReminderUI();
    reminderPopover.classList.add('hidden');
  });

  // Notifications & Reminder checker
  function requestNotifPermissionQuiet() {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  }

  function updateNotifBtnLabel() {
    if (!('Notification' in window)) {
      enableNotifBtn.textContent = 'غير مدعومة';
      enableNotifBtn.disabled = true;
      return;
    }
    if (Notification.permission === 'granted') {
      enableNotifBtn.textContent = 'مفعّلة ✓';
    } else if (Notification.permission === 'denied') {
      enableNotifBtn.textContent = 'مرفوضة من المتصفح';
    } else {
      enableNotifBtn.textContent = 'تفعيل الإشعارات';
    }
  }

  enableNotifBtn.addEventListener('click', async () => {
    if (!('Notification' in window)) return;
    const perm = await Notification.requestPermission();
    updateNotifBtnLabel();
    if (perm === 'granted') showToast('تم تفعيل الإشعارات ✓');
  });

  function checkReminders() {
    const now = Date.now();
    let changed = false;
    items.forEach((item) => {
      if (!item.deleted && !item.done && item.reminderAt && !item.notified && item.reminderAt <= now) {
        item.notified = true;
        item.updatedAt = now;
        changed = true;
        playChime();
        showToast('⏰ تذكير: ' + item.text.slice(0, 48));
        if ('Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification('تذكير من لَقْطَة', {
              body: item.text,
              icon: './icons/icon-192.png'
            });
          } catch {}
        }
      }
    });
    if (changed) {
      persistItems(false);
      render();
    }
  }

  setInterval(checkReminders, 15000);

  // Voice-to-Text (Web Speech API)
  function startVoice() {
    if (!SpeechRecognition) {
      voiceNoticeText.textContent = 'تحويل الصوت إلى نص يحتاج متصفح Chrome أو Edge على PC أو أندرويد.';
      voiceNotice.classList.remove('hidden');
      return;
    }

    if (isRecording) {
      stopVoice(true);
      return;
    }

    cancelVoiceFlag = false;
    liveTranscript = '';

    try {
      recognition = new SpeechRecognition();
      recognition.lang = prefs.voiceLang || 'ar-MA';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => {
        isRecording = true;
        voiceBtn.classList.add('recording');
        voiceBar.classList.remove('hidden');
        voiceNotice.classList.add('hidden');
        voiceBarText.textContent = 'جاري الاستماع... تكلّم الآن';
      };

      recognition.onresult = (event) => {
        let finalStr = '';
        let interimStr = '';
        for (let i = 0; i < event.results.length; i++) {
          const t = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalStr += t + ' ';
          else interimStr += t;
        }
        liveTranscript = (finalStr + interimStr).trim();
        captureInput.value = liveTranscript;
        voiceBarText.textContent = liveTranscript ? liveTranscript : 'جاري الاستماع...';
      };

      recognition.onerror = (err) => {
        isRecording = false;
        cleanupVoiceUI();
        if (err.error === 'not-allowed') {
          voiceNoticeText.textContent = 'تم رفض إذن الميكروفون. اسمح به من إعدادات المتصفح.';
          voiceNotice.classList.remove('hidden');
        } else if (err.error !== 'aborted' && err.error !== 'no-speech') {
          voiceNoticeText.textContent = 'تعذّر التقاط الصوت، حاول مرة أخرى.';
          voiceNotice.classList.remove('hidden');
        }
      };

      recognition.onend = () => {
        const text = liveTranscript.trim();
        const shouldSave = !cancelVoiceFlag && prefs.autoSaveVoice && text.length > 0;
        isRecording = false;
        cleanupVoiceUI();
        if (shouldSave) {
          addItem(text, 'voice');
        }
        liveTranscript = '';
        cancelVoiceFlag = false;
      };

      recognition.start();
    } catch {
      isRecording = false;
      cleanupVoiceUI();
      voiceNotice.classList.remove('hidden');
    }
  }

  function stopVoice(save) {
    if (!recognition) return;
    cancelVoiceFlag = !save;
    if (!save) captureInput.value = '';
    try {
      recognition.stop();
    } catch {}
  }

  function cleanupVoiceUI() {
    voiceBtn.classList.remove('recording');
    voiceBar.classList.add('hidden');
  }

  voiceBtn.addEventListener('click', startVoice);
  voiceStopSaveBtn.addEventListener('click', () => stopVoice(true));
  voiceCancelBtn.addEventListener('click', () => stopVoice(false));
  voiceNoticeClose.addEventListener('click', () => voiceNotice.classList.add('hidden'));

  // Tabs & Search
  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      render();
    });
  });

  searchToggle.addEventListener('click', () => {
    const isHidden = searchBar.classList.contains('hidden');
    searchBar.classList.toggle('hidden', !isHidden);
    if (isHidden) searchInput.focus();
  });

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value.trim().toLowerCase();
    render();
  });

  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    searchQuery = '';
    render();
  });

  clearDoneBtn.addEventListener('click', () => {
    const count = items.filter((i) => !i.deleted && i.done).length;
    if (!count) {
      showToast('لا توجد عناصر منجزة');
      return;
    }
    const now = Date.now();
    items.forEach((i) => {
      if (!i.deleted && i.done) {
        i.deleted = true;
        i.updatedAt = now;
      }
    });
    persistItems(true);
    render();
    showToast(`تم مسح ${count} عناصر منجزة`);
  });

  // Tags rendering
  function renderTagControls() {
    const currentVal = tagSelect.value;
    tagSelect.innerHTML = prefs.tags
      .map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`)
      .join('');
    if (prefs.tags.includes(currentVal)) tagSelect.value = currentVal;

    // Filter strip
    const activeItems = items.filter((i) => !i.deleted && !i.done);
    const usedTags = new Set(activeItems.map((i) => i.tag).filter(Boolean));
    if (usedTags.size > 1 || activeTagFilter !== 'all') {
      tagFilterRow.classList.remove('hidden');
      tagFilterRow.innerHTML = '';
      const allPill = document.createElement('button');
      allPill.className = 'tag-pill' + (activeTagFilter === 'all' ? ' active' : '');
      allPill.textContent = 'الكل';
      allPill.addEventListener('click', () => {
        activeTagFilter = 'all';
        render();
      });
      tagFilterRow.appendChild(allPill);

      prefs.tags.forEach((t) => {
        if (!usedTags.has(t) && activeTagFilter !== t) return;
        const pill = document.createElement('button');
        pill.className = 'tag-pill' + (activeTagFilter === t ? ' active' : '');
        pill.textContent = t;
        pill.addEventListener('click', () => {
          activeTagFilter = t;
          render();
        });
        tagFilterRow.appendChild(pill);
      });
    } else {
      tagFilterRow.classList.add('hidden');
    }

    // Tags manager inside settings modal
    tagsManager.innerHTML = '';
    prefs.tags.forEach((t, idx) => {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.innerHTML = `<span>${escapeHtml(t)}</span>` +
        (prefs.tags.length > 1 ? `<button type="button" title="حذف القسم" data-remove-tag="${idx}">×</button>` : '');
      tagsManager.appendChild(chip);
    });

    tagsManager.querySelectorAll('[data-remove-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeTag);
        const removed = prefs.tags[idx];
        prefs.tags.splice(idx, 1);
        if (activeTagFilter === removed) activeTagFilter = 'all';
        saveJSON(STORAGE_KEYS.prefs, prefs);
        renderTagControls();
      });
    });
  }

  addTagBtn.addEventListener('click', () => {
    const val = newTagInput.value.trim();
    if (!val || prefs.tags.includes(val)) return;
    prefs.tags.push(val);
    newTagInput.value = '';
    saveJSON(STORAGE_KEYS.prefs, prefs);
    renderTagControls();
    showToast('تمت إضافة القسم ✓');
  });

  newTagInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTagBtn.click();
    }
  });

  // Render list
  function getFilteredItems() {
    const active = items.filter((i) => !i.deleted);
    let list = active;

    if (activeTab === 'inbox') list = active.filter((i) => !i.done);
    else if (activeTab === 'reminders') list = active.filter((i) => !i.done && i.reminderAt);
    else if (activeTab === 'link') list = active.filter((i) => !i.done && i.type === 'link');
    else if (activeTab === 'voice') list = active.filter((i) => !i.done && i.type === 'voice');
    else if (activeTab === 'done') list = active.filter((i) => i.done);

    if (activeTab !== 'done' && activeTagFilter !== 'all') {
      list = list.filter((i) => i.tag === activeTagFilter);
    }

    if (searchQuery) {
      list = list.filter((i) =>
        i.text.toLowerCase().includes(searchQuery) ||
        (i.tag || '').toLowerCase().includes(searchQuery)
      );
    }

    list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (activeTab === 'reminders' && a.reminderAt && b.reminderAt) {
        return a.reminderAt - b.reminderAt;
      }
      return b.createdAt - a.createdAt;
    });

    return list;
  }

  function render() {
    const live = items.filter((i) => !i.deleted);
    $('count-inbox').textContent = live.filter((i) => !i.done).length;
    $('count-reminders').textContent = live.filter((i) => !i.done && i.reminderAt).length;
    $('count-link').textContent = live.filter((i) => !i.done && i.type === 'link').length;
    $('count-voice').textContent = live.filter((i) => !i.done && i.type === 'voice').length;
    $('count-done').textContent = live.filter((i) => i.done).length;

    tabBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === activeTab);
    });

    renderTagControls();

    const list = getFilteredItems();
    itemsList.innerHTML = '';

    if (list.length === 0) {
      emptyState.classList.remove('hidden');
      const titles = {
        inbox: 'صندوق الوارد فارغ',
        reminders: 'لا توجد تذكيرات قادمة',
        link: 'لا توجد روابط محفوظة',
        voice: 'لا توجد تسجيلات صوتية محفوظة',
        done: 'لا توجد مهام منجزة بعد'
      };
      emptyTitle.textContent = searchQuery ? 'لا توجد نتائج مطابقة' : (titles[activeTab] || 'لا توجد عناصر');
      emptyDesc.textContent = searchQuery
        ? 'جرّب البحث بكلمة أخرى أو امسح البحث.'
        : 'أي مهمة أو فكرة أو رابط يخطر ببالك، اكتبه أو سجّله صوتياً بالأعلى.';
      return;
    }

    emptyState.classList.add('hidden');
    const now = Date.now();

    list.forEach((item) => {
      const isOverdue = !item.done && item.reminderAt && item.reminderAt <= now;
      const card = document.createElement('article');
      card.className = 'item-card' +
        (item.pinned && !item.done ? ' pinned' : '') +
        (isOverdue ? ' overdue' : '');

      const typeBadge = item.type === 'voice'
        ? '<span class="meta-badge voice">صوت</span>'
        : item.type === 'link'
          ? '<span class="meta-badge link">رابط</span>'
          : '';

      const tagBadge = item.tag
        ? `<span class="meta-badge">${escapeHtml(item.tag)}</span>`
        : '';

      const reminderBadge = item.reminderAt
        ? `<span class="meta-badge ${isOverdue ? 'overdue' : 'reminder'}">${isOverdue ? 'حان الوقت:' : '⏰'} ${formatReminder(item.reminderAt)}</span>`
        : '';

      const bodyContent = editingId === item.id
        ? `<input id="edit-${item.id}" class="item-edit-input" type="text" value="${escapeHtml(item.text)}" />`
        : item.type === 'link'
          ? `<a class="item-link ${item.done ? 'done' : ''}" href="${escapeHtml(normalizeUrl(item.text))}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.text)}</a>`
          : `<p class="item-text ${item.done ? 'done' : ''}" data-edit="${item.id}" title="اضغط للتعديل">${escapeHtml(item.text)}</p>`;

      card.innerHTML = `
        <button class="check-btn ${item.done ? 'done' : ''}" data-toggle="${item.id}" title="إنجاز" aria-label="إنجاز المهمة">
          ${item.done ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>' : ''}
        </button>

        <div class="item-body">
          ${bodyContent}
          <div class="item-meta">
            ${typeBadge}
            ${tagBadge}
            ${reminderBadge}
            <span>${formatRelativeTime(item.createdAt)}</span>
          </div>
        </div>

        <div class="item-actions">
          <button class="row-btn ${item.pinned ? 'pinned' : ''}" data-pin="${item.id}" title="${item.pinned ? 'إلغاء التثبيت' : 'تثبيت بالأعلى'}" aria-label="تثبيت">
            <svg viewBox="0 0 24 24" fill="${item.pinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
            </svg>
          </button>
          <button class="row-btn" data-copy="${item.id}" title="نسخ النص" aria-label="نسخ">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
              <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>
            </svg>
          </button>
          <button class="row-btn danger" data-delete="${item.id}" title="حذف" aria-label="حذف">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6m5 0V4a1 1 0 011-1h2a1 1 0 011 1v2"/>
            </svg>
          </button>
        </div>
      `;

      itemsList.appendChild(card);

      if (editingId === item.id) {
        const input = $(`edit-${item.id}`);
        if (input) {
          input.focus();
          input.select();
          const commit = () => {
            const val = input.value.trim();
            editingId = null;
            if (val && val !== item.text) {
              const newType = item.type === 'voice' ? 'voice' : (isUrl(val) ? 'link' : 'task');
              updateItem(item.id, { text: val, type: newType });
            } else {
              render();
            }
          };
          input.addEventListener('blur', commit);
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              editingId = null;
              render();
            }
          });
        }
      }
    });

    itemsList.querySelectorAll('[data-toggle]').forEach((el) => {
      el.addEventListener('click', () => {
        const item = items.find((i) => i.id === el.dataset.toggle);
        if (item) updateItem(item.id, { done: !item.done });
      });
    });

    itemsList.querySelectorAll('[data-pin]').forEach((el) => {
      el.addEventListener('click', () => {
        const item = items.find((i) => i.id === el.dataset.pin);
        if (item) updateItem(item.id, { pinned: !item.pinned });
      });
    });

    itemsList.querySelectorAll('[data-copy]').forEach((el) => {
      el.addEventListener('click', async () => {
        const item = items.find((i) => i.id === el.dataset.copy);
        if (!item) return;
        try {
          await navigator.clipboard.writeText(item.text);
          showToast('تم النسخ ✓');
        } catch {
          showToast('تعذّر النسخ');
        }
      });
    });

    itemsList.querySelectorAll('[data-delete]').forEach((el) => {
      el.addEventListener('click', () => deleteItem(el.dataset.delete));
    });

    itemsList.querySelectorAll('[data-edit]').forEach((el) => {
      el.addEventListener('click', () => {
        editingId = el.dataset.edit;
        render();
      });
    });
  }

  // Modal controls
  function openModal(tab = 'sync') {
    settingsModal.classList.remove('hidden');
    switchModalTab(tab);
    syncEnabledEl.checked = syncCfg.enabled;
    supabaseUrlEl.value = syncCfg.url;
    supabaseKeyEl.value = syncCfg.key;
    syncRoomEl.value = syncCfg.room;
    voiceLangSelect.value = prefs.voiceLang;
    autoSaveVoiceToggle.checked = prefs.autoSaveVoice;
    updateNotifBtnLabel();
    renderTagControls();
  }

  function closeModal() {
    settingsModal.classList.add('hidden');
  }

  function switchModalTab(tab) {
    modalTabs.forEach((b) => b.classList.toggle('active', b.dataset.mtab === tab));
    ['sync', 'prefs', 'install'].forEach((name) => {
      $(`mtab-${name}`).classList.toggle('hidden', name !== tab);
    });
  }

  settingsBtn.addEventListener('click', () => openModal('sync'));
  syncPill.addEventListener('click', () => openModal('sync'));
  footerSyncBtn.addEventListener('click', () => openModal('sync'));
  footerInstallBtn.addEventListener('click', () => openModal('install'));
  closeModalBtn.addEventListener('click', closeModal);
  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) closeModal();
  });
  modalTabs.forEach((b) => {
    b.addEventListener('click', () => switchModalTab(b.dataset.mtab));
  });

  voiceLangSelect.addEventListener('change', () => {
    prefs.voiceLang = voiceLangSelect.value;
    saveJSON(STORAGE_KEYS.prefs, prefs);
  });

  autoSaveVoiceToggle.addEventListener('change', () => {
    prefs.autoSaveVoice = autoSaveVoiceToggle.checked;
    saveJSON(STORAGE_KEYS.prefs, prefs);
  });

  copySqlBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(sqlSnippet.textContent);
      showToast('تم نسخ كود SQL ✓');
    } catch {
      showToast('انسخ الكود يدوياً');
    }
  });

  // Backup Export / Import
  exportBtn.addEventListener('click', () => {
    const data = {
      app: 'laqta',
      exportedAt: new Date().toISOString(),
      prefs,
      items: items.filter((i) => !i.deleted)
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `laqta-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('تم تصدير النسخة الاحتياطية ✓');
  });

  importInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const incomingItems = Array.isArray(parsed) ? parsed : parsed.items;
        if (!Array.isArray(incomingItems)) throw new Error('bad');
        mergeItems(incomingItems);
        if (parsed.prefs && Array.isArray(parsed.prefs.tags)) {
          prefs.tags = Array.from(new Set([...prefs.tags, ...parsed.prefs.tags]));
          saveJSON(STORAGE_KEYS.prefs, prefs);
        }
        persistItems(true);
        render();
        showToast('تم استيراد البيانات بنجاح ✓');
      } catch {
        showToast('الملف غير صالح');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Cloud Sync (Supabase REST API — zero SDK required)
  function isSyncConfigured() {
    return Boolean(syncCfg.enabled && syncCfg.url && syncCfg.key && syncCfg.room);
  }

  function setSyncStatus(state, label) {
    syncPill.classList.remove('synced', 'syncing', 'error');
    if (state) syncPill.classList.add(state);
    syncLabel.textContent = label;
  }

  function mergeItems(remoteItems) {
    const map = new Map();
    items.forEach((item) => map.set(item.id, item));
    remoteItems.forEach((remote) => {
      if (!remote || !remote.id) return;
      const local = map.get(remote.id);
      if (!local || (remote.updatedAt || 0) > (local.updatedAt || 0)) {
        map.set(remote.id, remote);
      }
    });
    items = Array.from(map.values());
  }

  async function syncNow(silent = false) {
    if (!isSyncConfigured()) {
      setSyncStatus('', 'محلي');
      return;
    }
    if (isSyncing) return;
    isSyncing = true;
    setSyncStatus('syncing', 'مزامنة...');

    const baseUrl = syncCfg.url.replace(/\/+$/, '');
    const endpoint = `${baseUrl}/rest/v1/laqta_items`;
    const headers = {
      'apikey': syncCfg.key,
      'Authorization': `Bearer ${syncCfg.key}`,
      'Content-Type': 'application/json'
    };

    try {
      // 1. Pull remote items for this room
      const res = await fetch(
        `${endpoint}?room_id=eq.${encodeURIComponent(syncCfg.room)}&select=item_id,payload,updated_at`,
        { headers }
      );
      if (!res.ok) throw new Error('pull_failed');
      const rows = await res.json();
      const remoteItems = rows.map((r) => r.payload).filter(Boolean);
      mergeItems(remoteItems);

      // 2. Push merged local items back (upsert)
      if (items.length > 0) {
        const upsertBody = items.map((item) => ({
          room_id: syncCfg.room,
          item_id: item.id,
          payload: item,
          updated_at: item.updatedAt || Date.now()
        }));
        const pushRes = await fetch(endpoint, {
          method: 'POST',
          headers: { ...headers, 'Prefer': 'resolution=merge-duplicates' },
          body: JSON.stringify(upsertBody)
        });
        if (!pushRes.ok) throw new Error('push_failed');
      }

      saveJSON(STORAGE_KEYS.items, items);
      render();
      setSyncStatus('synced', 'متزامن');
      if (!silent) showToast('تمت المزامنة السحابية ✓');
    } catch {
      setSyncStatus('error', 'خطأ مزامنة');
      if (!silent) showToast('تعذّرت المزامنة، تحقق من بيانات Supabase');
    } finally {
      isSyncing = false;
    }
  }

  function scheduleSync() {
    if (!isSyncConfigured()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncNow(true), 800);
  }

  saveSyncBtn.addEventListener('click', () => {
    syncCfg = {
      enabled: syncEnabledEl.checked,
      url: supabaseUrlEl.value.trim(),
      key: supabaseKeyEl.value.trim(),
      room: syncRoomEl.value.trim()
    };
    saveJSON(STORAGE_KEYS.sync, syncCfg);
    if (isSyncConfigured()) {
      syncNow(false);
    } else {
      setSyncStatus('', 'محلي');
      showToast('تم الحفظ (الوضع المحلي)');
    }
  });

  window.addEventListener('online', () => {
    if (isSyncConfigured()) syncNow(true);
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && isSyncConfigured()) syncNow(true);
  });

  // PWA Install Prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBtn.classList.remove('hidden');
  });

  installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) {
      openModal('install');
      return;
    }
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installBtn.classList.add('hidden');
  });

  window.addEventListener('appinstalled', () => {
    installBtn.classList.add('hidden');
    showToast('تم تثبيت لَقْطَة على جهازك ✓');
  });

  // Handle Android Web Share Target & PWA Shortcuts
  function handleLaunchParams() {
    const params = new URLSearchParams(window.location.search);
    const sharedUrl = params.get('url') || '';
    const sharedText = params.get('text') || '';
    const sharedTitle = params.get('title') || '';
    const action = params.get('action') || '';

    const combined = (sharedUrl || sharedText || sharedTitle).trim();
    if (combined) {
      addItem(combined);
      history.replaceState({}, '', window.location.pathname);
    } else if (action === 'voice') {
      history.replaceState({}, '', window.location.pathname);
      setTimeout(() => startVoice(), 300);
    }
  }

  // Register Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // Boot
  render();
  handleLaunchParams();
  if (isSyncConfigured()) {
    syncNow(true);
  } else {
    setSyncStatus('', 'محلي');
  }
  captureInput.focus();
})();

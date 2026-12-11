/**
 * AryStudy — Kontroler Utama Aplikasi
 * Konfigurasi API & Model diambil langsung dari js/gemini-config.js.
 */

(function () {
  const STORAGE_KEYS = {
    SETTINGS: 'arystudy_settings_v3',
    SESSIONS: 'arystudy_sessions_v1',
    ACTIVE_SESSION: 'arystudy_active_session_v1',
    TOKEN_USAGE: 'arystudy_token_usage_v1'
  };

  const DEFAULT_SETTINGS = {
    theme: 'light',
    aiName: 'Gemini Tutor',
    avatarDataUrl: '',
    rawAvatarDataUrl: '',
    crop: { zoom: 1, x: 0, y: 0 },
    model: 'gemini-4-hydrogen',
    thinkingLevel: 'low',
    ttsVoice: 'Kore'
  };

  const DEFAULT_RATE_LIMITS = {
    rpm: 15,
    tpm: 250000,
    rpd: 500
  };

  function getUtc8DayKey(nowMs) {
    const utc8Date = new Date((nowMs || Date.now()) - 8 * 60 * 60 * 1000);
    return utc8Date.toISOString().slice(0, 10);
  }

  function createEmptyTokenUsage() {
    const now = Date.now();
    return {
      total: 0,
      input: 0,
      output: 0,
      thought: 0,
      minuteTokens: 0,
      minuteRequests: 0,
      minuteStart: now,
      dailyRequests: 0,
      dayKey: getUtc8DayKey(now)
    };
  }

  const DEFAULT_TOKEN_USAGE = createEmptyTokenUsage();

  function getCustomApiConfig() {
    return window.ARYSTUDY_CUSTOM_API || window.ARYSTUDY_GEMINI_CONFIG || {};
  }

  let settings = loadSettings();
  let sessions = loadSessions();
  let tokenUsage = loadTokenUsage();
  let activeSessionId = localStorage.getItem(STORAGE_KEYS.ACTIVE_SESSION) || null;
  let pendingAttachment = null;
  let isGenerating = false;
  let useSearch = false;
  let activeAudio = { player: null, btn: null };

  let cropDraft = {
    rawSrc: '',
    zoom: 1,
    x: 0,
    y: 0,
    naturalW: 0,
    naturalH: 0,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    initialX: 0,
    initialY: 0
  };

  function loadSettings() {
    const apiCfg = getCustomApiConfig();
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) || '{}');
      const merged = Object.assign({}, DEFAULT_SETTINGS, saved, {
        crop: Object.assign({}, DEFAULT_SETTINGS.crop, saved.crop || {})
      });
      merged.model = String(apiCfg.model || '').trim() || DEFAULT_SETTINGS.model;
      merged.thinkingLevel = ['low', 'medium', 'high'].indexOf(apiCfg.thinkingLevel) !== -1
        ? apiCfg.thinkingLevel
        : DEFAULT_SETTINGS.thinkingLevel;
      merged.ttsVoice = ['Kore', 'Puck'].indexOf(apiCfg.ttsVoice) !== -1
        ? apiCfg.ttsVoice
        : DEFAULT_SETTINGS.ttsVoice;
      return merged;
    } catch (_) {
      return Object.assign({}, DEFAULT_SETTINGS, {
        model: String(apiCfg.model || '').trim() || DEFAULT_SETTINGS.model
      });
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch (_) {}
  }

  function loadSessions() {
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_KEYS.SESSIONS) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  }

  function saveSessions() {
    try {
      localStorage.setItem(STORAGE_KEYS.SESSIONS, JSON.stringify(sessions));
      if (activeSessionId) {
        localStorage.setItem(STORAGE_KEYS.ACTIVE_SESSION, activeSessionId);
      } else {
        localStorage.removeItem(STORAGE_KEYS.ACTIVE_SESSION);
      }
    } catch (_) {}
  }

  function getActiveModelLimits() {
    const apiCfg = getCustomApiConfig();
    const limitsMap = apiCfg.rateLimits || {};
    const current = limitsMap[settings.model] || limitsMap['gemini-3.5-flash-lite'] || DEFAULT_RATE_LIMITS;
    return {
      rpm: Number(current.rpm) || DEFAULT_RATE_LIMITS.rpm,
      tpm: Number(current.tpm) || DEFAULT_RATE_LIMITS.tpm,
      rpd: Number(current.rpd) || DEFAULT_RATE_LIMITS.rpd
    };
  }

  function syncTokenWindows() {
    const now = Date.now();
    let changed = false;

    if (!tokenUsage.minuteStart || now - tokenUsage.minuteStart >= 60000) {
      if (tokenUsage.minuteTokens !== 0 || tokenUsage.minuteRequests !== 0) {
        tokenUsage.minuteTokens = 0;
        tokenUsage.minuteRequests = 0;
        changed = true;
      }
      tokenUsage.minuteStart = now;
    }

    const todayUtc8 = getUtc8DayKey(now);
    if (tokenUsage.dayKey !== todayUtc8) {
      tokenUsage.dayKey = todayUtc8;
      tokenUsage.dailyRequests = 0;
      changed = true;
    }

    if (changed) saveTokenUsage();
  }

  function loadTokenUsage() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.TOKEN_USAGE) || '{}');
      const now = Date.now();
      return {
        total: Number(saved.total) || 0,
        input: Number(saved.input) || 0,
        output: Number(saved.output) || 0,
        thought: Number(saved.thought) || 0,
        minuteTokens: Number(saved.minuteTokens) || 0,
        minuteRequests: Number(saved.minuteRequests) || 0,
        minuteStart: Number(saved.minuteStart) || now,
        dailyRequests: Number(saved.dailyRequests) || 0,
        dayKey: saved.dayKey || getUtc8DayKey(now)
      };
    } catch (_) {
      return createEmptyTokenUsage();
    }
  }

  function saveTokenUsage() {
    try {
      localStorage.setItem(STORAGE_KEYS.TOKEN_USAGE, JSON.stringify(tokenUsage));
    } catch (_) {}
  }

  function formatNumber(n) {
    return (Number(n) || 0).toLocaleString('id-ID');
  }

  function formatPercentText(used, limit) {
    if (!limit || used <= 0) return '0%';
    const pct = (used / limit) * 100;
    if (pct < 0.1) return pct.toFixed(2).replace('.', ',') + '%';
    if (pct < 100) return pct.toFixed(1).replace('.', ',') + '%';
    return Math.round(pct) + '%';
  }

  function renderTokenUsageUI() {
    syncTokenWindows();
    const limits = getActiveModelLimits();

    const tpmValEl = document.getElementById('tokenTpmVal');
    const tpmLimitEl = document.getElementById('tokenTpmLimit');
    const tpmPctEl = document.getElementById('tokenTpmPercent');
    const tpmBarEl = document.getElementById('tokenTpmBar');

    const rpdValEl = document.getElementById('tokenRpdVal');
    const rpdPctEl = document.getElementById('tokenRpdPercent');
    const rpdBarEl = document.getElementById('tokenRpdBar');

    const rpmValEl = document.getElementById('tokenRpmVal');
    const rpmPctEl = document.getElementById('tokenRpmPercent');

    const totalEl = document.getElementById('tokenTotalVal');
    const inEl = document.getElementById('tokenInputVal');
    const outEl = document.getElementById('tokenOutputVal');
    const thoughtEl = document.getElementById('tokenThoughtVal');
    const sessionEl = document.getElementById('tokenSessionSub');

    const tpmPct = (tokenUsage.minuteTokens / limits.tpm) * 100;
    const rpdPct = (tokenUsage.dailyRequests / limits.rpd) * 100;

    if (tpmValEl) tpmValEl.textContent = formatNumber(tokenUsage.minuteTokens);
    if (tpmLimitEl) tpmLimitEl.textContent = formatNumber(limits.tpm);
    if (tpmPctEl) {
      tpmPctEl.textContent = formatPercentText(tokenUsage.minuteTokens, limits.tpm);
      tpmPctEl.classList.toggle('is-limit', tpmPct >= 85);
    }
    if (tpmBarEl) tpmBarEl.style.width = Math.min(100, Math.max(0, tpmPct)).toFixed(2) + '%';

    if (rpdValEl) rpdValEl.textContent = formatNumber(tokenUsage.dailyRequests) + ' / ' + formatNumber(limits.rpd);
    if (rpdPctEl) {
      rpdPctEl.textContent = formatPercentText(tokenUsage.dailyRequests, limits.rpd);
      rpdPctEl.classList.toggle('is-limit', rpdPct >= 85);
    }
    if (rpdBarEl) rpdBarEl.style.width = Math.min(100, Math.max(0, rpdPct)).toFixed(2) + '%';

    if (rpmValEl) rpmValEl.textContent = formatNumber(tokenUsage.minuteRequests) + ' / ' + formatNumber(limits.rpm);
    if (rpmPctEl) rpmPctEl.textContent = formatPercentText(tokenUsage.minuteRequests, limits.rpm);

    if (totalEl) totalEl.textContent = formatNumber(tokenUsage.total);
    if (inEl) inEl.textContent = formatNumber(tokenUsage.input);
    if (outEl) outEl.textContent = formatNumber(tokenUsage.output);
    if (thoughtEl) thoughtEl.textContent = formatNumber(tokenUsage.thought);

    if (sessionEl) {
      const active = getActiveSession();
      const sessionTokens = active ? Number(active.tokenCount) || 0 : 0;
      sessionEl.textContent = 'Sesi: ' + formatNumber(sessionTokens);
    }
  }

  function recordTokenUsage(usage, source) {
    if (!usage) return;
    syncTokenWindows();

    const input = Number(usage.total_input_tokens) || 0;
    const output = Number(usage.total_output_tokens) || 0;
    const thought = Number(usage.total_thought_tokens) || 0;
    const total = Number(usage.total_tokens) || (input + output + thought);

    tokenUsage.input += input;
    tokenUsage.output += output;
    tokenUsage.thought += thought;
    tokenUsage.total += total;
    tokenUsage.minuteTokens += total;
    tokenUsage.minuteRequests += 1;
    tokenUsage.dailyRequests += 1;
    saveTokenUsage();

    if (source === 'chat' || source === 'diagram') {
      const active = getActiveSession();
      if (active) {
        active.tokenCount = (Number(active.tokenCount) || 0) + total;
        saveSessions();
      }
    }
    renderTokenUsageUI();
  }

  function showToast(msg) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () {
      toast.classList.remove('show');
    }, 2600);
  }

  function getDefaultSparkleSvg(size) {
    const s = size || 18;
    return (
      '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="currentColor">' +
        '<path d="M12 2L14.4 9.6L22 12L14.4 14.4L12 22L9.6 14.4L2 12L9.6 9.6L12 2Z"></path>' +
      '</svg>'
    );
  }

  function renderAvatarHtml(size) {
    if (settings.avatarDataUrl) {
      return '<img src="' + settings.avatarDataUrl + '" alt="' + escapeHtml(settings.aiName) + '" />';
    }
    return getDefaultSparkleSvg(size || 18);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&')
      .replace(/</g, '<')
      .replace(/>/g, '>')
      .replace(/"/g, '"');
  }

  function isSafeHttpUrl(url) {
    return /^https?:\/\//i.test(String(url || '').trim());
  }

  function formatMarkdownLite(text) {
    let html = escapeHtml(text);
    html = html.replace(/```([\s\S]*?)```/g, function (_, code) {
      return '<pre><code>' + code.trim() + '</code></pre>';
    });
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    html = html.replace(/\n{2,}/g, '</p><p>');
    html = html.replace(/\n/g, '<br/>');
    return '<p>' + html + '</p>';
  }

  /* ========================================================================
     TEMA HITAM & PUTIH
     ======================================================================== */
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', settings.theme);
    const metaTheme = document.getElementById('metaThemeColor');
    const themeLabel = document.getElementById('themeLabel');
    if (metaTheme) {
      metaTheme.setAttribute('content', settings.theme === 'dark' ? '#0B0B0D' : '#FFFFFF');
    }
    if (themeLabel) {
      themeLabel.textContent = settings.theme === 'dark' ? 'Mode Terang' : 'Mode Gelap';
    }
  }

  /* ========================================================================
     SINKRONISASI UI PROFIL & STATUS MODEL DARI CODINGAN
     ======================================================================== */
  async function syncProfileAndModelUI() {
    const welcomeAvatar = document.getElementById('welcomeAvatarWrap');
    if (welcomeAvatar) welcomeAvatar.innerHTML = renderAvatarHtml(26);

    const settingsPreview = document.getElementById('settingsAvatarPreview');
    if (settingsPreview) settingsPreview.innerHTML = renderAvatarHtml(28);

    const editLayoutBtn = document.getElementById('editAvatarLayoutBtn');
    const deleteAvatarBtn = document.getElementById('deleteAvatarBtn');
    const hasPhoto = Boolean(settings.avatarDataUrl);
    if (editLayoutBtn) editLayoutBtn.hidden = !hasPhoto;
    if (deleteAvatarBtn) deleteAvatarBtn.hidden = !hasPhoto;

    const aiNameInput = document.getElementById('aiNameInput');
    if (aiNameInput) aiNameInput.value = settings.aiName;

    const modelLabel = window.AryAI ? window.AryAI.getModelLabel(settings.model) : settings.model;
    const topModelText = document.getElementById('topModelText');
    if (topModelText) topModelText.textContent = modelLabel;

    const status = window.AryAI
      ? await window.AryAI.checkConnectionStatus()
      : { configured: false, label: 'Memeriksa...' };

    const topStatusDot = document.getElementById('topStatusDot');
    if (topStatusDot) topStatusDot.classList.toggle('online', Boolean(status.configured));

    const topModelBadge = document.getElementById('topModelBadge');
    if (topModelBadge) topModelBadge.title = status.label;
  }

  function openSettingsModal() {
    const settingsModal = document.getElementById('settingsModal');
    syncProfileAndModelUI();
    settingsModal.hidden = false;
    closeMobileSidebar();
  }

  /* ========================================================================
     AUDIO TUTOR (GEMINI 3.8 FLASH TTS)
     ======================================================================== */
  function stopActiveAudio() {
    if (activeAudio.player) {
      activeAudio.player.pause();
      activeAudio.player = null;
    }
    if (activeAudio.btn) {
      activeAudio.btn.classList.remove('playing');
      activeAudio.btn.disabled = false;
      activeAudio.btn.textContent = 'Dengarkan';
      activeAudio.btn = null;
    }
  }

  async function speakTextWithGemini(text, btn) {
    const cleanText = String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[*_`#]/g, '')
      .trim();

    if (!cleanText) return;

    if (activeAudio.btn === btn && activeAudio.player) {
      stopActiveAudio();
      return;
    }

    stopActiveAudio();
    const originalLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Menyiapkan suara...';

    try {
      const result = await window.AryAI.generateTutorAudio(cleanText, settings.ttsVoice);
      const audioSrc = 'data:' + result.mimeType + ';base64,' + result.audioBase64;
      const player = new Audio(audioSrc);

      activeAudio.player = player;
      activeAudio.btn = btn;
      btn.disabled = false;
      btn.classList.add('playing');
      btn.textContent = 'Berhenti';

      player.onended = function () {
        if (activeAudio.btn === btn) stopActiveAudio();
      };
      player.onerror = function () {
        if (activeAudio.btn === btn) stopActiveAudio();
        showToast('Gagal memutar audio tutor');
      };
      await player.play();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = originalLabel || 'Dengarkan';
      showToast(err.message || 'Audio Tutor gagal dibuat');
    }
  }

  /* ========================================================================
     EDITOR TATA LETAK & UKURAN FOTO PROFIL AI
     ======================================================================== */
  function openAvatarCropper(rawDataUrl, existingCrop) {
    const cropperBox = document.getElementById('avatarCropperBox');
    const cropperImg = document.getElementById('cropperImg');
    const zoomSlider = document.getElementById('cropZoomSlider');
    const xSlider = document.getElementById('cropXSlider');
    const ySlider = document.getElementById('cropYSlider');

    const img = new Image();
    img.onload = function () {
      cropDraft.rawSrc = rawDataUrl;
      cropDraft.naturalW = img.naturalWidth || 200;
      cropDraft.naturalH = img.naturalHeight || 200;
      cropDraft.zoom = existingCrop ? existingCrop.zoom : 1;
      cropDraft.x = existingCrop ? existingCrop.x : 0;
      cropDraft.y = existingCrop ? existingCrop.y : 0;

      cropperImg.src = rawDataUrl;
      zoomSlider.value = String(cropDraft.zoom);
      xSlider.value = String(cropDraft.x);
      ySlider.value = String(cropDraft.y);

      updateCropperVisual();
      cropperBox.hidden = false;
    };
    img.src = rawDataUrl;
  }

  function updateCropperVisual() {
    const cropperImg = document.getElementById('cropperImg');
    const zoomVal = document.getElementById('cropZoomVal');
    const xVal = document.getElementById('cropXVal');
    const yVal = document.getElementById('cropYVal');

    const circleSize = 156;
    const aspect = cropDraft.naturalW / (cropDraft.naturalH || 1);
    let baseW = circleSize;
    let baseH = circleSize;
    if (aspect >= 1) {
      baseH = circleSize;
      baseW = circleSize * aspect;
    } else {
      baseW = circleSize;
      baseH = circleSize / aspect;
    }

    cropperImg.style.width = baseW + 'px';
    cropperImg.style.height = baseH + 'px';
    cropperImg.style.transform =
      'translate(calc(-50% + ' + cropDraft.x + 'px), calc(-50% + ' + cropDraft.y + 'px)) scale(' + cropDraft.zoom + ')';

    if (zoomVal) zoomVal.textContent = Math.round(cropDraft.zoom * 100) + '%';
    if (xVal) xVal.textContent = String(Math.round(cropDraft.x));
    if (yVal) yVal.textContent = String(Math.round(cropDraft.y));
  }

  function commitCroppedAvatar() {
    if (!cropDraft.rawSrc) return;
    const img = new Image();
    img.onload = function () {
      const outputSize = 256;
      const previewSize = 156;
      const ratio = outputSize / previewSize;

      const canvas = document.createElement('canvas');
      canvas.width = outputSize;
      canvas.height = outputSize;
      const ctx = canvas.getContext('2d');

      const aspect = img.naturalWidth / (img.naturalHeight || 1);
      let baseW = previewSize;
      let baseH = previewSize;
      if (aspect >= 1) {
        baseH = previewSize;
        baseW = previewSize * aspect;
      } else {
        baseW = previewSize;
        baseH = previewSize / aspect;
      }

      ctx.fillStyle = '#0D0D0F';
      ctx.fillRect(0, 0, outputSize, outputSize);

      ctx.save();
      ctx.translate(outputSize / 2 + cropDraft.x * ratio, outputSize / 2 + cropDraft.y * ratio);
      ctx.scale(cropDraft.zoom, cropDraft.zoom);
      ctx.drawImage(
        img,
        (-baseW * ratio) / 2,
        (-baseH * ratio) / 2,
        baseW * ratio,
        baseH * ratio
      );
      ctx.restore();

      settings.avatarDataUrl = canvas.toDataURL('image/jpeg', 0.9);
      settings.rawAvatarDataUrl = cropDraft.rawSrc;
      settings.crop = { zoom: cropDraft.zoom, x: cropDraft.x, y: cropDraft.y };
      saveSettings();

      document.getElementById('avatarCropperBox').hidden = true;
      syncProfileAndModelUI();
      renderActiveChat();
      showToast('Foto profil AI berhasil disimpan');
    };
    img.src = cropDraft.rawSrc;
  }

  function deleteCustomAvatar() {
    settings.avatarDataUrl = '';
    settings.rawAvatarDataUrl = '';
    settings.crop = { zoom: 1, x: 0, y: 0 };
    saveSettings();
    document.getElementById('avatarCropperBox').hidden = true;
    syncProfileAndModelUI();
    renderActiveChat();
    showToast('Foto profil AI dihapus');
  }

  /* ========================================================================
     MANAJEMEN SESI CHAT & HISTORI
     ======================================================================== */
  function getActiveSession() {
    return sessions.find(function (s) { return s.id === activeSessionId; }) || null;
  }

  function createNewSession(firstTitle) {
    const id = 'ses_' + Date.now();
    const session = {
      id: id,
      title: firstTitle || 'Sesi Belajar Baru',
      updatedAt: Date.now(),
      lastInteractionId: null,
      tokenCount: 0,
      messages: []
    };
    sessions.unshift(session);
    activeSessionId = id;
    saveSessions();
    renderHistoryList();
    renderTokenUsageUI();
    return session;
  }

  function renderHistoryList() {
    const listEl = document.getElementById('historyList');
    if (!listEl) return;

    if (!sessions.length) {
      listEl.innerHTML = '<div class="history-empty">Belum ada histori belajar.</div>';
      return;
    }

    listEl.innerHTML = sessions
      .map(function (s) {
        return (
          '<div class="history-item ' + (s.id === activeSessionId ? 'active' : '') + '" data-session-id="' + s.id + '">' +
            '<span class="history-item-title">' + escapeHtml(s.title) + '</span>' +
            '<button type="button" class="history-del-btn" data-del-id="' + s.id + '" title="Hapus Sesi" aria-label="Hapus Sesi">' +
              '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' +
                '<line x1="18" y1="6" x2="6" y2="18"></line>' +
                '<line x1="6" y1="6" x2="18" y2="18"></line>' +
              '</svg>' +
            '</button>' +
          '</div>'
        );
      })
      .join('');

    listEl.querySelectorAll('.history-item').forEach(function (item) {
      item.addEventListener('click', function (e) {
        if (e.target.closest('.history-del-btn')) return;
        activeSessionId = item.getAttribute('data-session-id');
        saveSessions();
        switchView('chat');
        renderHistoryList();
        renderActiveChat();
        renderTokenUsageUI();
        closeMobileSidebar();
      });
    });

    listEl.querySelectorAll('.history-del-btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        const delId = btn.getAttribute('data-del-id');
        sessions = sessions.filter(function (s) { return s.id !== delId; });
        if (activeSessionId === delId) {
          activeSessionId = sessions[0] ? sessions[0].id : null;
        }
        saveSessions();
        renderHistoryList();
        renderActiveChat();
        renderTokenUsageUI();
        showToast('Histori sesi dihapus');
      });
    });
  }

  function renderCitationsHtml(citations) {
    if (!Array.isArray(citations) || !citations.length) return '';
    const chips = citations
      .filter(function (c) { return isSafeHttpUrl(c.url); })
      .map(function (c) {
        return (
          '<a class="citation-chip" href="' + escapeHtml(c.url) + '" target="_blank" rel="noopener noreferrer" title="' + escapeHtml(c.url) + '">' +
            '<span>' + escapeHtml(c.title || c.url) + '</span>' +
          '</a>'
        );
      })
      .join('');
    return chips ? '<div class="citations-row">' + chips + '</div>' : '';
  }

  function formatElapsedSummary(m) {
    if (m.thinkingSec && m.elapsedSec && m.thinkingSec !== m.elapsedSec) {
      return 'Berpikir ' + m.thinkingSec + ' dtk • Total ' + m.elapsedSec + ' dtk';
    }
    return 'Selesai ' + m.elapsedSec + ' dtk';
  }

  function renderAiMessageBodyHtml(m, index) {
    const timerHtml = m.isStreaming
      ? '<span class="thinking-timer-pill active">' +
          '<span class="timer-dot"></span>' +
          '<span id="aiTimerText_' + index + '">' + escapeHtml(m.timerLabel || 'Sedang berpikir • 0.0 dtk') + '</span>' +
        '</span>'
      : (m.elapsedSec
          ? '<span class="thinking-timer-pill" id="aiTimerText_' + index + '">' + escapeHtml(formatElapsedSummary(m)) + '</span>'
          : '');

    const thoughtSummaryTitle = m.thinkingSec
      ? 'Proses Berpikir AI (' + m.thinkingSec + ' dtk)'
      : 'Proses Berpikir AI';

    const thoughtHtml = m.thoughtSummary
      ? '<details class="thought-box"><summary>' + escapeHtml(thoughtSummaryTitle) + '</summary><div class="thought-body">' +
        escapeHtml(m.thoughtSummary) +
        '</div></details>'
      : '';

    const statusHtml = m.statusLabel
      ? '<div class="stream-status-pill" id="aiStatus_' + index + '">' + escapeHtml(m.statusLabel) + '</div>'
      : '<div class="stream-status-pill" id="aiStatus_' + index + '" hidden></div>';

    const diagramHtml = m.diagramDataUrl
      ? '<div class="diagram-card">' +
          '<img class="diagram-img" src="' + m.diagramDataUrl + '" alt="Diagram Konsep AI" />' +
          '<div class="msg-actions-row">' +
            '<a class="msg-action-btn" href="' + m.diagramDataUrl + '" download="arystudy-diagram.png">Unduh Diagram</a>' +
          '</div>' +
        '</div>'
      : '';

    const textHtml = m.text ? formatMarkdownLite(m.text) : '';
    const citationsHtml = renderCitationsHtml(m.citations);

    const actionsHtml = !m.isStreaming && m.text && !m.diagramDataUrl
      ? '<div class="msg-actions-row">' +
          '<button type="button" class="msg-action-btn js-speak-msg-btn" data-msg-idx="' + index + '">Dengarkan</button>' +
        '</div>'
      : '';

    const loadingDots = m.isStreaming && !m.text
      ? '<div class="typing-dots"><span></span><span></span><span></span></div>'
      : '';

    return (
      '<div class="stream-meta-row">' +
        '<span class="step-badge">' + (m.diagramDataUrl ? 'Diagram Visual • Nano Banana 2.1' : 'Panduan Bertahap') + '</span>' +
        timerHtml +
      '</div>' +
      statusHtml +
      '<div id="aiThoughtWrap_' + index + '">' + thoughtHtml + '</div>' +
      '<div id="aiText_' + index + '">' + textHtml + '</div>' +
      '<div id="aiFooter_' + index + '">' + loadingDots + diagramHtml + citationsHtml + actionsHtml + '</div>'
    );
  }

  function renderActiveChat() {
    const session = getActiveSession();
    const welcomeScreen = document.getElementById('welcomeScreen');
    const messagesList = document.getElementById('messagesList');
    const chatScroll = document.getElementById('chatScroll');

    if (!session || !session.messages.length) {
      welcomeScreen.hidden = false;
      messagesList.innerHTML = '';
      return;
    }

    const modelLabel = window.AryAI ? window.AryAI.getModelLabel(settings.model) : settings.model;
    welcomeScreen.hidden = true;
    messagesList.innerHTML = session.messages
      .map(function (m, idx) {
        if (m.role === 'user') {
          let attachHtml = '';
          if (m.imageDataUrl) {
            attachHtml = '<img class="msg-attachment-img" src="' + m.imageDataUrl + '" alt="Lampiran soal" />';
          } else if (m.fileName) {
            attachHtml = '<div class="msg-attachment-card">📄 <span>' + escapeHtml(m.fileName) + '</span></div>';
          }
          return (
            '<div class="message-row user">' +
              '<div class="message-content-wrap">' +
                attachHtml +
                (m.text ? '<div class="user-bubble">' + escapeHtml(m.text) + '</div>' : '') +
              '</div>' +
            '</div>'
          );
        }

        return (
          '<div class="message-row ai">' +
            '<div class="ai-avatar">' + renderAvatarHtml(18) + '</div>' +
            '<div class="message-content-wrap">' +
              '<div class="message-sender">' + escapeHtml(settings.aiName) + ' • ' + escapeHtml(modelLabel) + '</div>' +
              '<div class="ai-bubble" id="aiBubble_' + idx + '">' +
                renderAiMessageBodyHtml(m, idx) +
              '</div>' +
            '</div>' +
          '</div>'
        );
      })
      .join('');

    messagesList.querySelectorAll('.js-speak-msg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const idx = Number(btn.getAttribute('data-msg-idx'));
        const msg = session.messages[idx];
        if (msg && msg.text) {
          speakTextWithGemini(msg.text, btn);
        }
      });
    });

    chatScroll.scrollTop = chatScroll.scrollHeight;
  }

  /* ========================================================================
     LAMPIRAN GAMBAR & FILE MATERI
     ======================================================================== */
  function handleStudyFileSelected(file) {
    if (!file) return;
    const isImage = file.type && file.type.indexOf('image/') === 0;
    const reader = new FileReader();

    if (isImage) {
      reader.onload = function () {
        const dataUrl = reader.result;
        const base64Data = dataUrl.split(',')[1] || '';
        pendingAttachment = {
          name: file.name,
          mimeType: file.type,
          sizeLabel: Math.max(1, Math.round(file.size / 1024)) + ' KB • Gambar Soal',
          dataUrl: dataUrl,
          base64Data: base64Data,
          fileText: ''
        };
        renderAttachmentPreview();
        updateSendButtonState();
      };
      reader.readAsDataURL(file);
    } else {
      reader.onload = function () {
        pendingAttachment = {
          name: file.name,
          mimeType: file.type || 'text/plain',
          sizeLabel: Math.max(1, Math.round(file.size / 1024)) + ' KB • Dokumen Materi',
          dataUrl: '',
          base64Data: '',
          fileText: String(reader.result || '').slice(0, 12000)
        };
        renderAttachmentPreview();
        updateSendButtonState();
      };
      reader.readAsText(file);
    }
  }

  function renderAttachmentPreview() {
    const bar = document.getElementById('attachmentPreviewBar');
    if (!pendingAttachment) {
      bar.hidden = true;
      bar.innerHTML = '';
      return;
    }

    const thumbHtml = pendingAttachment.dataUrl
      ? '<img class="attachment-thumb" src="' + pendingAttachment.dataUrl + '" alt="Preview" />'
      : '<div class="attachment-thumb">📄</div>';

    bar.hidden = false;
    bar.innerHTML =
      thumbHtml +
      '<div class="attachment-meta">' +
        '<div class="attachment-name">' + escapeHtml(pendingAttachment.name) + '</div>' +
        '<div class="attachment-sub">' + escapeHtml(pendingAttachment.sizeLabel) + '</div>' +
      '</div>' +
      '<button type="button" class="icon-btn" id="removeAttachmentBtn" title="Hapus Lampiran" aria-label="Hapus Lampiran">' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' +
          '<line x1="18" y1="6" x2="6" y2="18"></line>' +
          '<line x1="6" y1="6" x2="18" y2="18"></line>' +
        '</svg>' +
      '</button>';

    document.getElementById('removeAttachmentBtn').addEventListener('click', function () {
      pendingAttachment = null;
      document.getElementById('studyFileInput').value = '';
      renderAttachmentPreview();
      updateSendButtonState();
    });
  }

  function updateSendButtonState() {
    const input = document.getElementById('chatInput');
    const sendBtn = document.getElementById('sendBtn');
    const hasContent = Boolean(input.value.trim()) || Boolean(pendingAttachment);
    sendBtn.disabled = !hasContent || isGenerating;
  }

  async function handleSendMessage() {
    if (isGenerating) return;
    const input = document.getElementById('chatInput');
    const text = input.value.trim();
    if (!text && !pendingAttachment) return;

    let session = getActiveSession();
    const initialTitle = text
      ? text.slice(0, 42) + (text.length > 42 ? '...' : '')
      : 'Analisis: ' + pendingAttachment.name;

    if (!session) {
      session = createNewSession(initialTitle);
    } else if (!session.messages.length) {
      session.title = initialTitle;
    }

    const currentAttachment = pendingAttachment;
    session.messages.push({
      role: 'user',
      text: text,
      fileName: currentAttachment ? currentAttachment.name : '',
      fileText: currentAttachment ? currentAttachment.fileText : '',
      imageDataUrl: currentAttachment ? currentAttachment.dataUrl : ''
    });

    const aiMsg = {
      role: 'ai',
      text: '',
      thoughtSummary: '',
      statusLabel: useSearch ? 'Menghubungkan Google Search...' : '',
      timerLabel: 'Sedang berpikir • 0.0 dtk',
      citations: [],
      isStreaming: true
    };
    session.messages.push(aiMsg);
    const aiMsgIndex = session.messages.length - 1;
    session.updatedAt = Date.now();

    input.value = '';
    input.style.height = 'auto';
    pendingAttachment = null;
    document.getElementById('studyFileInput').value = '';
    renderAttachmentPreview();

    isGenerating = true;
    updateSendButtonState();
    saveSessions();
    renderHistoryList();
    renderActiveChat();

    const chatScroll = document.getElementById('chatScroll');
    const startedAt = performance.now();
    let thinkingDoneSec = null;
    let rafId = null;
    let dirtyText = false;
    let dirtyThought = false;
    let dirtyStatus = false;

    const timerId = setInterval(function () {
      const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);
      const label = thinkingDoneSec
        ? 'Berpikir ' + thinkingDoneSec + ' dtk • Menjawab ' + elapsedSec + ' dtk'
        : 'Sedang berpikir • ' + elapsedSec + ' dtk';
      aiMsg.timerLabel = label;
      const timerEl = document.getElementById('aiTimerText_' + aiMsgIndex);
      if (timerEl) timerEl.textContent = label;
    }, 100);

    const flushStreamingDom = function () {
      rafId = null;
      if (dirtyStatus) {
        dirtyStatus = false;
        const statusEl = document.getElementById('aiStatus_' + aiMsgIndex);
        if (statusEl) {
          statusEl.textContent = aiMsg.statusLabel || '';
          statusEl.hidden = !aiMsg.statusLabel;
        }
      }
      if (dirtyThought) {
        dirtyThought = false;
        const wrap = document.getElementById('aiThoughtWrap_' + aiMsgIndex);
        if (wrap) {
          let bodyEl = wrap.querySelector('.thought-body');
          if (!bodyEl) {
            wrap.innerHTML =
              '<details class="thought-box"><summary>Proses Berpikir AI</summary><div class="thought-body"></div></details>';
            bodyEl = wrap.querySelector('.thought-body');
          }
          if (bodyEl) bodyEl.textContent = aiMsg.thoughtSummary;
        }
      }
      if (dirtyText) {
        dirtyText = false;
        const textEl = document.getElementById('aiText_' + aiMsgIndex);
        if (textEl) textEl.innerHTML = formatMarkdownLite(aiMsg.text);
        const footerEl = document.getElementById('aiFooter_' + aiMsgIndex);
        if (footerEl && aiMsg.text) footerEl.innerHTML = '';
        chatScroll.scrollTop = chatScroll.scrollHeight;
      }
    };

    const scheduleFlush = function () {
      if (!rafId) rafId = requestAnimationFrame(flushStreamingDom);
    };

    try {
      const result = await window.AryAI.streamStudyResponse({
        messages: session.messages.slice(0, aiMsgIndex),
        attachment: currentAttachment,
        settings: settings,
        previousInteractionId: session.lastInteractionId || null,
        useSearch: useSearch,
        onMeta: function (id) {
          session.lastInteractionId = id;
        },
        onStatus: function (label) {
          aiMsg.statusLabel = label;
          dirtyStatus = true;
          scheduleFlush();
        },
        onThoughtDelta: function (summary) {
          aiMsg.thoughtSummary = summary;
          dirtyThought = true;
          scheduleFlush();
        },
        onTextDelta: function (accumulatedText) {
          if (!thinkingDoneSec) {
            thinkingDoneSec = ((performance.now() - startedAt) / 1000).toFixed(1);
          }
          aiMsg.statusLabel = '';
          aiMsg.text = accumulatedText;
          dirtyStatus = true;
          dirtyText = true;
          scheduleFlush();
        }
      });

      const totalSec = ((performance.now() - startedAt) / 1000).toFixed(1);
      aiMsg.isStreaming = false;
      aiMsg.statusLabel = '';
      aiMsg.text = result.text;
      aiMsg.thoughtSummary = result.thoughtSummary || aiMsg.thoughtSummary;
      aiMsg.citations = result.citations || [];
      aiMsg.elapsedSec = totalSec;
      aiMsg.thinkingSec = thinkingDoneSec || totalSec;
      if (result.interactionId) {
        session.lastInteractionId = result.interactionId;
      }
    } finally {
      clearInterval(timerId);
      if (rafId) cancelAnimationFrame(rafId);
      session.updatedAt = Date.now();
      isGenerating = false;
      saveSessions();
      renderActiveChat();
      updateSendButtonState();
    }
  }

  async function handleGenerateDiagram() {
    if (isGenerating) return;
    const input = document.getElementById('chatInput');
    const topic = input.value.trim();
    if (!topic) {
      showToast('Ketik topik konsep di kolom input terlebih dahulu');
      input.focus();
      return;
    }

    let session = getActiveSession();
    const title = 'Diagram: ' + topic.slice(0, 34) + (topic.length > 34 ? '...' : '');
    if (!session) {
      session = createNewSession(title);
    } else if (!session.messages.length) {
      session.title = title;
    }

    session.messages.push({
      role: 'user',
      text: 'Buat diagram konsep visual: ' + topic
    });

    const aiMsg = {
      role: 'ai',
      text: '',
      statusLabel: 'Membuat diagram dengan Gemini Nano Banana 2.1...',
      timerLabel: 'Membuat diagram • 0.0 dtk',
      diagramDataUrl: '',
      isStreaming: true
    };
    session.messages.push(aiMsg);
    const aiMsgIndex = session.messages.length - 1;
    session.updatedAt = Date.now();

    input.value = '';
    input.style.height = 'auto';
    isGenerating = true;
    updateSendButtonState();
    saveSessions();
    renderHistoryList();
    renderActiveChat();

    const startedAt = performance.now();
    const timerId = setInterval(function () {
      const sec = ((performance.now() - startedAt) / 1000).toFixed(1);
      const label = 'Membuat diagram • ' + sec + ' dtk';
      aiMsg.timerLabel = label;
      const timerEl = document.getElementById('aiTimerText_' + aiMsgIndex);
      if (timerEl) timerEl.textContent = label;
    }, 100);

    try {
      const diagram = await window.AryAI.generateConceptDiagram(topic);
      aiMsg.isStreaming = false;
      aiMsg.statusLabel = '';
      aiMsg.elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);
      aiMsg.diagramDataUrl = 'data:' + diagram.mimeType + ';base64,' + diagram.imageBase64;
      aiMsg.text = diagram.caption || 'Berikut diagram konsep untuk **' + topic + '**.';
    } catch (err) {
      aiMsg.isStreaming = false;
      aiMsg.statusLabel = '';
      aiMsg.elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);
      aiMsg.text = '**Gagal membuat diagram konsep:**\n`' + err.message + '`';
    } finally {
      clearInterval(timerId);
      session.updatedAt = Date.now();
      isGenerating = false;
      saveSessions();
      renderActiveChat();
      updateSendButtonState();
    }
  }

  /* ========================================================================
     NAVIGASI VIEW & SIDEBAR RESPONSIF
     ======================================================================== */
  function switchView(viewName) {
    const views = {
      chat: document.getElementById('chatView'),
      quiz: document.getElementById('quizView'),
      flashcard: document.getElementById('flashcardView')
    };
    const navs = {
      chat: document.getElementById('navChatBtn'),
      quiz: document.getElementById('navQuizBtn'),
      flashcard: document.getElementById('navFlashcardBtn')
    };

    Object.keys(views).forEach(function (k) {
      if (views[k]) views[k].classList.toggle('active', k === viewName);
      if (navs[k]) navs[k].classList.toggle('active', k === viewName);
    });
  }

  function closeMobileSidebar() {
    document.getElementById('appShell').classList.remove('mobile-sidebar-open');
  }

  function toggleSidebar() {
    const shell = document.getElementById('appShell');
    if (window.innerWidth <= 860) {
      shell.classList.toggle('mobile-sidebar-open');
    } else {
      shell.classList.toggle('sidebar-collapsed');
    }
  }

  /* ========================================================================
     BIND EVENT LISTENERS
     ======================================================================== */
  function bindEvents() {
    document.getElementById('sidebarOpenBtn').addEventListener('click', toggleSidebar);
    document.getElementById('sidebarCloseBtn').addEventListener('click', toggleSidebar);
    document.getElementById('sidebarBackdrop').addEventListener('click', closeMobileSidebar);

    document.getElementById('newChatBtn').addEventListener('click', function () {
      createNewSession('Sesi Belajar Baru');
      switchView('chat');
      renderActiveChat();
      closeMobileSidebar();
    });

    document.getElementById('brandResetBtn').addEventListener('click', function (e) {
      e.preventDefault();
      switchView('chat');
    });

    document.getElementById('navChatBtn').addEventListener('click', function () {
      switchView('chat');
      closeMobileSidebar();
    });

    document.getElementById('navQuizBtn').addEventListener('click', function () {
      switchView('quiz');
      closeMobileSidebar();
    });

    document.getElementById('navFlashcardBtn').addEventListener('click', function () {
      switchView('flashcard');
      closeMobileSidebar();
    });

    document.getElementById('clearHistoryBtn').addEventListener('click', function () {
      sessions = [];
      activeSessionId = null;
      saveSessions();
      renderHistoryList();
      renderActiveChat();
      renderTokenUsageUI();
      showToast('Semua histori dibersihkan');
    });

    document.getElementById('themeToggleBtn').addEventListener('click', function () {
      settings.theme = settings.theme === 'light' ? 'dark' : 'light';
      saveSettings();
      applyTheme();
    });

    document.querySelectorAll('.suggestion-card').forEach(function (card) {
      card.addEventListener('click', function () {
        const action = card.getAttribute('data-action');
        if (action === 'upload') {
          document.getElementById('studyFileInput').click();
          return;
        }
        const prompt = card.getAttribute('data-prompt');
        const input = document.getElementById('chatInput');
        input.value = prompt;
        updateSendButtonState();
        handleSendMessage();
      });
    });

    const chatInput = document.getElementById('chatInput');
    chatInput.addEventListener('input', function () {
      chatInput.style.height = 'auto';
      chatInput.style.height = Math.min(chatInput.scrollHeight, 150) + 'px';
      updateSendButtonState();
    });

    chatInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSendMessage();
      }
    });

    document.getElementById('sendBtn').addEventListener('click', handleSendMessage);

    document.getElementById('searchToggleBtn').addEventListener('click', function () {
      useSearch = !useSearch;
      const btn = document.getElementById('searchToggleBtn');
      btn.classList.toggle('active', useSearch);
      btn.setAttribute('aria-pressed', String(useSearch));
      showToast(useSearch ? 'Riset Web (Google Search) aktif' : 'Riset Web dinonaktifkan');
    });

    document.getElementById('diagramBtn').addEventListener('click', handleGenerateDiagram);

    document.getElementById('attachBtn').addEventListener('click', function () {
      document.getElementById('studyFileInput').click();
    });

    document.getElementById('studyFileInput').addEventListener('change', function (e) {
      handleStudyFileSelected(e.target.files[0]);
    });

    const settingsModal = document.getElementById('settingsModal');
    const closeSettings = function () {
      settingsModal.hidden = true;
      document.getElementById('avatarCropperBox').hidden = true;
    };

    document.getElementById('openSettingsBtn').addEventListener('click', openSettingsModal);
    document.getElementById('closeSettingsBtn').addEventListener('click', closeSettings);
    settingsModal.addEventListener('click', function (e) {
      if (e.target === settingsModal) closeSettings();
    });

    document.getElementById('uploadAvatarBtn').addEventListener('click', function () {
      document.getElementById('avatarFileInput').click();
    });

    document.getElementById('avatarFileInput').addEventListener('change', function (e) {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        openAvatarCropper(reader.result, null);
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    document.getElementById('editAvatarLayoutBtn').addEventListener('click', function () {
      const src = settings.rawAvatarDataUrl || settings.avatarDataUrl;
      if (src) openAvatarCropper(src, settings.crop);
    });

    document.getElementById('deleteAvatarBtn').addEventListener('click', deleteCustomAvatar);

    document.getElementById('cropZoomSlider').addEventListener('input', function (e) {
      cropDraft.zoom = Number(e.target.value);
      updateCropperVisual();
    });
    document.getElementById('cropXSlider').addEventListener('input', function (e) {
      cropDraft.x = Number(e.target.value);
      updateCropperVisual();
    });
    document.getElementById('cropYSlider').addEventListener('input', function (e) {
      cropDraft.y = Number(e.target.value);
      updateCropperVisual();
    });

    const cropCircle = document.getElementById('cropperCircle');
    cropCircle.addEventListener('pointerdown', function (e) {
      cropDraft.isDragging = true;
      cropDraft.dragStartX = e.clientX;
      cropDraft.dragStartY = e.clientY;
      cropDraft.initialX = cropDraft.x;
      cropDraft.initialY = cropDraft.y;
      if (cropCircle.setPointerCapture) {
        cropCircle.setPointerCapture(e.pointerId);
      }
    });

    cropCircle.addEventListener('pointermove', function (e) {
      if (!cropDraft.isDragging) return;
      const dx = e.clientX - cropDraft.dragStartX;
      const dy = e.clientY - cropDraft.dragStartY;
      cropDraft.x = Math.max(-100, Math.min(100, cropDraft.initialX + dx));
      cropDraft.y = Math.max(-100, Math.min(100, cropDraft.initialY + dy));
      document.getElementById('cropXSlider').value = String(Math.round(cropDraft.x));
      document.getElementById('cropYSlider').value = String(Math.round(cropDraft.y));
      updateCropperVisual();
    });

    cropCircle.addEventListener('pointerup', function () {
      cropDraft.isDragging = false;
    });

    document.getElementById('cancelCropBtn').addEventListener('click', function () {
      document.getElementById('avatarCropperBox').hidden = true;
    });

    document.getElementById('confirmCropBtn').addEventListener('click', commitCroppedAvatar);

    document.getElementById('saveAiNameBtn').addEventListener('click', function () {
      const val = document.getElementById('aiNameInput').value.trim();
      settings.aiName = val || 'Gemini Tutor';
      saveSettings();
      renderActiveChat();
      showToast('Nama AI Tutor disimpan');
    });
  }

  /* ========================================================================
     INIT APP
     ======================================================================== */
  function init() {
    applyTheme();
    syncProfileAndModelUI();
    renderHistoryList();
    renderTokenUsageUI();
    setInterval(renderTokenUsageUI, 5000);
    renderActiveChat();
    bindEvents();

    if (window.AryAI && window.AryAI.setUsageListener) {
      window.AryAI.setUsageListener(recordTokenUsage);
    }

    if (window.AryStudyTools && window.AryStudyTools.init) {
      window.AryStudyTools.init({
        getSettings: function () { return settings; },
        onSpeakText: speakTextWithGemini,
        onNotConfigured: function () {
          showToast('Tempel API Key AI di file js/gemini-config.js');
        }
      });
    }

    if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
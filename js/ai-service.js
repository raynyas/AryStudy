/**
 * AryStudy — Modul Layanan Google Gemini API (Fast SSE Streaming) & Custom API
 * Konfigurasi API & Model diambil langsung dari js/gemini-config.js.
 */

window.AryAI = (function () {
  const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
  const REST_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const DEFAULT_CUSTOM_URL = 'https://api.openai.com/v1/chat/completions';

  const MODEL_LABELS = {
    'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
    'gemini-4-neon': 'Gemini 4 Neon',
    'gemini-4-carbon': 'Gemini 4 Carbon',
    'gemini-3.8-flash': 'Gemini 3.8 Flash',
    'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite'
  };

  const SOCRATIC_SYSTEM_PROMPT = [
    'Kamu adalah Gemini Tutor di aplikasi AryStudy, mentor belajar yang ramah, sabar, dan terstruktur.',
    'ATURAN UTAMA:',
    '1. JANGAN PERNAH langsung memberikan jawaban akhir atau kode solusi lengkap di awal.',
    '2. Pecah materi atau soal menjadi langkah-langkah berpikir kecil (Langkah 1, Langkah 2, dst.).',
    '3. Jelaskan MENGAPA langkah itu dilakukan dan konsep dasar di baliknya.',
    '4. Di akhir setiap penjelasan, ajukan 1 pertanyaan pemandu singkat agar pengguna aktif mencoba langkah berikutnya.',
    '5. Jika pengguna melampirkan gambar soal atau file materi, analisis isi gambar/file tersebut terlebih dahulu, rangkum konsep kuncinya, lalu mulai pandu dari langkah pertama.',
    '6. Gunakan bahasa Indonesia yang jelas, rapi, dan mudah dipahami.'
  ].join('\n');

  let cachedHealth = null;
  let usageListener = null;

  function setUsageListener(fn) {
    usageListener = typeof fn === 'function' ? fn : null;
  }

  function notifyUsage(usage, source) {
    if (usage && usageListener) {
      usageListener(usage, source);
    }
  }

  function getModelLabel(modelId) {
    return MODEL_LABELS[modelId] || modelId || MODEL_LABELS[DEFAULT_MODEL];
  }

  function getCustomConfig() {
    const cfg = window.ARYSTUDY_CUSTOM_API || window.ARYSTUDY_GEMINI_CONFIG || {};
    const rawKey = String(cfg.apiKey || '').trim();
    const apiKey = rawKey && rawKey !== 'TEMPEL_API_KEY_KAMU_DI_SINI' ? rawKey : '';
    const provider = String(cfg.provider || 'gemini').trim().toLowerCase();
    const model = String(cfg.model || '').trim() || DEFAULT_MODEL;
    const thinkingLevel = String(cfg.thinkingLevel || 'low').trim();
    const ttsVoice = String(cfg.ttsVoice || 'Kore').trim();
    const endpoint = String(cfg.endpoint || DEFAULT_CUSTOM_URL).trim();

    return {
      apiKey: apiKey,
      provider: provider === 'custom' ? 'custom' : 'gemini',
      model: model,
      thinkingLevel: thinkingLevel,
      ttsVoice: ttsVoice,
      endpoint: endpoint
    };
  }

  async function checkConnectionStatus(forceRefresh) {
    if (cachedHealth && !forceRefresh) return cachedHealth;

    const cfg = getCustomConfig();

    if (cfg.provider === 'custom') {
      cachedHealth = cfg.apiKey
        ? { mode: 'custom', configured: true, label: 'Terhubung (Custom AI API)' }
        : { mode: 'unconfigured', configured: false, label: 'Tempel API Key di js/gemini-config.js' };
      return cachedHealth;
    }

    // Jika API Key sudah ada di js/gemini-config.js, langsung pakai mode direct tanpa delay /health
    if (cfg.apiKey) {
      cachedHealth = {
        mode: 'direct',
        configured: true,
        label: 'Terhubung (Google Gemini Direct)'
      };
      return cachedHealth;
    }

    if (location.protocol.indexOf('http') === 0) {
      try {
        const res = await fetch('/api/gemini/health', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok && data.configured) {
            cachedHealth = {
              mode: 'server',
              configured: true,
              label: 'Terhubung (Google Gemini Server)'
            };
            return cachedHealth;
          }
        }
      } catch (_) {}
    }

    cachedHealth = {
      mode: 'unconfigured',
      configured: false,
      label: 'Tempel API Key di js/gemini-config.js'
    };
    return cachedHealth;
  }

  function buildCurrentTurnInput(lastMsg, attachment) {
    const parts = [];
    let text = (lastMsg && lastMsg.text) || '';
    if (lastMsg && lastMsg.fileText) {
      text += (text ? '\n\n' : '') + '[Isi File Materi: ' + lastMsg.fileName + ']\n' + lastMsg.fileText.slice(0, 8000);
    }

    const hasImage =
      attachment &&
      attachment.base64Data &&
      attachment.mimeType &&
      attachment.mimeType.indexOf('image/') === 0;

    if (text) {
      parts.push({ type: 'text', text: text });
    } else if (hasImage) {
      parts.push({ type: 'text', text: 'Tolong analisis gambar soal atau materi ini langkah demi langkah.' });
    }

    if (hasImage) {
      parts.push({
        type: 'image',
        data: attachment.base64Data,
        mime_type: attachment.mimeType
      });
    }

    if (parts.length === 1 && parts[0].type === 'text') {
      return parts[0].text;
    }
    return parts.length ? parts : 'Tolong pandu aku memahami materi ini langkah demi langkah.';
  }

  function buildFallbackConversationInput(messages, attachment) {
    const recent = (messages || []).slice(-10);
    if (recent.length <= 1) {
      return buildCurrentTurnInput(recent[0], attachment);
    }

    const transcript = recent
      .slice(0, -1)
      .map(function (m) {
        const who = m.role === 'user' ? 'Pelajar' : 'Gemini Tutor';
        const fileNote = m.fileName ? ' [Lampiran: ' + m.fileName + ']' : '';
        return who + fileNote + ': ' + (m.text || '');
      })
      .join('\n\n');

    const lastMsg = recent[recent.length - 1];
    const current = buildCurrentTurnInput(lastMsg, attachment);
    const prefix = '[Ringkasan percakapan sebelumnya]\n' + transcript + '\n\n[Pesan terbaru Pelajar]\n';

    if (typeof current === 'string') {
      return prefix + current;
    }
    const cloned = current.slice();
    if (cloned[0] && cloned[0].type === 'text') {
      cloned[0] = { type: 'text', text: prefix + cloned[0].text };
    } else {
      cloned.unshift({ type: 'text', text: prefix });
    }
    return cloned;
  }

  function buildOpenAIMessages(messages, attachment) {
    const result = [{ role: 'system', content: SOCRATIC_SYSTEM_PROMPT }];
    const recent = (messages || []).slice(-10);

    for (let i = 0; i < recent.length; i += 1) {
      const m = recent[i];
      const isLast = i === recent.length - 1;
      const role = m.role === 'user' ? 'user' : 'assistant';
      let text = m.text || '';
      if (m.fileText) {
        text += (text ? '\n\n' : '') + '[Isi File Materi: ' + m.fileName + ']\n' + m.fileText.slice(0, 8000);
      }

      if (isLast && role === 'user' && attachment && attachment.dataUrl && attachment.mimeType.indexOf('image/') === 0) {
        result.push({
          role: 'user',
          content: [
            { type: 'text', text: text || 'Tolong analisis gambar soal atau materi ini langkah demi langkah.' },
            { type: 'image_url', image_url: { url: attachment.dataUrl } }
          ]
        });
      } else {
        result.push({ role: role, content: text });
      }
    }
    return result;
  }

  async function consumeSseStream(response, onEvent, onFirstChunk) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let currentEvent = 'message';
    let gotFirst = false;

    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;

      if (!gotFirst) {
        gotFirst = true;
        if (onFirstChunk) onFirstChunk();
      }

      buffer += decoder.decode(chunk.value, { stream: true });

      let newlineIdx;
      while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
        buffer = buffer.slice(newlineIdx + 1);

        if (line === '') {
          currentEvent = 'message';
          continue;
        }
        if (line.indexOf('event:') === 0) {
          currentEvent = line.slice(6).trim();
        } else if (line.indexOf('data:') === 0) {
          const raw = line.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;
          try {
            onEvent(currentEvent, JSON.parse(raw));
          } catch (_) {}
        }
      }
    }
  }

  function extractTextFromRestSteps(interaction) {
    const chunks = [];
    const steps = (interaction && interaction.steps) || [];
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      if (step.type !== 'model_output') continue;
      const content = step.content || [];
      for (let j = 0; j < content.length; j += 1) {
        if (content[j].type === 'text' && content[j].text) {
          chunks.push(content[j].text);
        }
      }
    }
    return chunks.join('');
  }

  function extractCitationsFromRestSteps(interaction) {
    const seen = {};
    const list = [];
    const steps = (interaction && interaction.steps) || [];
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      if (step.type !== 'model_output') continue;
      const content = step.content || [];
      for (let j = 0; j < content.length; j += 1) {
        const anns = content[j].annotations || [];
        for (let k = 0; k < anns.length; k += 1) {
          const ann = anns[k];
          if (ann.type === 'url_citation' && ann.url && !seen[ann.url]) {
            seen[ann.url] = true;
            list.push({ url: ann.url, title: ann.title || ann.url });
          }
        }
      }
    }
    return list;
  }

  function extractLastMediaFromRestSteps(interaction, mediaType) {
    let found = null;
    const steps = (interaction && interaction.steps) || [];
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      if (step.type !== 'model_output') continue;
      const content = step.content || [];
      for (let j = 0; j < content.length; j += 1) {
        if (content[j].type === mediaType && content[j].data) {
          found = content[j];
        }
      }
    }
    return found;
  }

  async function streamStudyResponse(params) {
    const messages = params.messages || [];
    const attachment = params.attachment || null;
    const cfg = getCustomConfig();
    const previousInteractionId = params.previousInteractionId || null;
    const useSearch = Boolean(params.useSearch);

    const model = cfg.model;
    const thinkingLevel = cfg.thinkingLevel;
    const lastMsg = messages[messages.length - 1];
    const currentInput = buildCurrentTurnInput(lastMsg, attachment);
    const fallbackInput = buildFallbackConversationInput(messages, attachment);

    if (params.onStatus) {
      params.onStatus('Menghubungkan ke ' + getModelLabel(model) + '...');
    }

    const status = await checkConnectionStatus();
    if (!status.configured) {
      return {
        text:
          '**API Key belum diisi di codingan.**\n\n' +
          'Silakan buka file `js/gemini-config.js`, lalu tempel API key kamu pada bagian `apiKey` di `window.ARYSTUDY_CUSTOM_API`.',
        thoughtSummary: '',
        interactionId: previousInteractionId,
        citations: [],
        usage: null
      };
    }

    let fullText = '';
    let thoughtSummary = '';
    let nextInteractionId = previousInteractionId;
    let citations = [];
    let finalUsage = null;

    const markStreamConnected = function () {
      if (params.onConnected) params.onConnected();
      if (params.onStatus) params.onStatus('Menerima stream...');
    };

    try {
      if (status.mode === 'custom') {
        const res = await fetch(cfg.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream',
            'Authorization': 'Bearer ' + cfg.apiKey
          },
          body: JSON.stringify({
            model: model,
            messages: buildOpenAIMessages(messages, attachment),
            stream: true
          })
        });

        if (!res.ok) {
          const errData = await res.json().catch(function () { return {}; });
          throw new Error((errData.error && errData.error.message) || 'Gagal terhubung ke Custom AI API.');
        }

        await consumeSseStream(res, function (_, payload) {
          const choice = payload.choices && payload.choices[0];
          const delta = choice && choice.delta;
          if (delta) {
            if (delta.reasoning_content) {
              thoughtSummary += delta.reasoning_content;
              if (params.onThoughtDelta) params.onThoughtDelta(thoughtSummary);
            }
            if (delta.content) {
              fullText += delta.content;
              if (params.onTextDelta) params.onTextDelta(fullText);
            }
          }
          if (payload.usage) {
            finalUsage = {
              total_input_tokens: payload.usage.prompt_tokens || 0,
              total_output_tokens: payload.usage.completion_tokens || 0,
              total_thought_tokens: 0,
              total_tokens: payload.usage.total_tokens || 0
            };
          }
        }, markStreamConnected);
      } else if (status.mode === 'server') {
        const res = await fetch('/api/gemini/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream'
          },
          body: JSON.stringify({
            model: model,
            thinkingLevel: thinkingLevel,
            useSearch: useSearch,
            systemInstruction: SOCRATIC_SYSTEM_PROMPT,
            previousInteractionId: previousInteractionId,
            input: previousInteractionId ? currentInput : fallbackInput,
            fallbackInput: fallbackInput
          })
        });

        if (!res.ok) {
          const errJson = await res.json().catch(function () { return {}; });
          throw new Error(errJson.error || 'Gagal terhubung ke server Gemini.');
        }

        await consumeSseStream(res, function (eventName, payload) {
          if (eventName === 'meta' && payload.interactionId) {
            nextInteractionId = payload.interactionId;
            if (params.onMeta) params.onMeta(payload.interactionId);
          } else if (eventName === 'status' && payload.label && params.onStatus) {
            params.onStatus(payload.label);
          } else if (eventName === 'thought' && payload.text) {
            thoughtSummary += payload.text;
            if (params.onThoughtDelta) params.onThoughtDelta(thoughtSummary);
          } else if (eventName === 'text' && payload.text) {
            fullText += payload.text;
            if (params.onTextDelta) params.onTextDelta(fullText);
          } else if (eventName === 'citations' && Array.isArray(payload.citations)) {
            citations = payload.citations;
          } else if (eventName === 'done') {
            if (payload.interactionId) nextInteractionId = payload.interactionId;
            if (payload.usage) finalUsage = payload.usage;
          } else if (eventName === 'err' && payload.message) {
            throw new Error(payload.message);
          }
        }, markStreamConnected);
      } else {
        const bodyPayload = {
          model: model,
          system_instruction: SOCRATIC_SYSTEM_PROMPT,
          input: previousInteractionId ? currentInput : fallbackInput,
          generation_config: {
            thinking_level: thinkingLevel,
            thinking_summaries: 'auto'
          },
          stream: true
        };
        if (previousInteractionId) bodyPayload.previous_interaction_id = previousInteractionId;
        if (useSearch) bodyPayload.tools = [{ type: 'google_search' }];

        const res = await fetch(REST_INTERACTIONS_URL + '?alt=sse', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream',
            'x-goog-api-key': cfg.apiKey
          },
          body: JSON.stringify(bodyPayload)
        });

        if (!res.ok) {
          const errData = await res.json().catch(function () { return {}; });
          throw new Error((errData.error && errData.error.message) || 'Gagal memanggil Gemini Interactions API');
        }

        let usedGoogleSearch = false;
        await consumeSseStream(res, function (_, payload) {
          if (payload.event_type === 'interaction.created' && payload.interaction && payload.interaction.id) {
            nextInteractionId = payload.interaction.id;
            if (params.onMeta) params.onMeta(nextInteractionId);
          } else if (payload.event_type === 'step.start' && payload.step && payload.step.type === 'google_search_call') {
            usedGoogleSearch = true;
            if (params.onStatus) params.onStatus('Mencari referensi di Google Search...');
          } else if (payload.event_type === 'step.delta' && payload.delta) {
            if (payload.delta.type === 'text' && payload.delta.text) {
              fullText += payload.delta.text;
              if (params.onTextDelta) params.onTextDelta(fullText);
            } else if (
              payload.delta.type === 'thought_summary' &&
              payload.delta.content &&
              payload.delta.content.text
            ) {
              thoughtSummary += payload.delta.content.text;
              if (params.onThoughtDelta) params.onThoughtDelta(thoughtSummary);
            }
          } else if (payload.event_type === 'interaction.completed' && payload.interaction && payload.interaction.usage) {
            finalUsage = payload.interaction.usage;
          } else if (payload.event_type === 'error' && payload.error) {
            throw new Error(payload.error.message || 'Stream error');
          }
        }, markStreamConnected);

        if (useSearch && usedGoogleSearch && nextInteractionId) {
          try {
            const getRes = await fetch(REST_INTERACTIONS_URL + '/' + encodeURIComponent(nextInteractionId), {
              headers: { 'x-goog-api-key': cfg.apiKey }
            });
            if (getRes.ok) {
              const completed = await getRes.json();
              if (!finalUsage && completed.usage) finalUsage = completed.usage;
              citations = extractCitationsFromRestSteps(completed);
            }
          } catch (_) {}
        }
      }

      if (finalUsage) notifyUsage(finalUsage, 'chat');

      return {
        text: fullText || 'Tidak ada respons dari model Google Gemini.',
        thoughtSummary: thoughtSummary,
        interactionId: nextInteractionId,
        citations: citations,
        usage: finalUsage
      };
    } catch (err) {
      return {
        text: '**Gagal terhubung ke Google Gemini (' + getModelLabel(model) + '):**\n`' + err.message + '`',
        thoughtSummary: thoughtSummary,
        interactionId: previousInteractionId,
        citations: [],
        usage: finalUsage
      };
    }
  }

  async function generateStructuredStudySet(promptText, schema, options) {
    const status = await checkConnectionStatus();
    if (!status.configured) return null;

    const opts = options || {};
    const attachment = opts.attachment || null;
    const cfg = getCustomConfig();
    const model = cfg.model;
    const fastThinking = model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low';

    let fullPrompt = String(promptText || '');
    if (attachment && attachment.fileText) {
      fullPrompt +=
        (fullPrompt ? '\n\n' : '') +
        '[Isi File Materi: ' + attachment.name + ']\n' +
        attachment.fileText.slice(0, 12000);
    }

    const hasImage =
      attachment &&
      attachment.base64Data &&
      attachment.mimeType &&
      attachment.mimeType.indexOf('image/') === 0;

    try {
      if (status.mode === 'custom') {
        const userContent =
          hasImage && attachment.dataUrl
            ? [
                { type: 'text', text: fullPrompt },
                { type: 'image_url', image_url: { url: attachment.dataUrl } }
              ]
            : fullPrompt;

        const res = await fetch(cfg.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + cfg.apiKey
          },
          body: JSON.stringify({
            model: model,
            messages: [
              {
                role: 'system',
                content: 'Balas HANYA dalam format JSON valid sesuai skema berikut:\n' + JSON.stringify(schema)
              },
              { role: 'user', content: userContent }
            ],
            response_format: { type: 'json_object' }
          })
        });
        if (!res.ok) return null;
        const json = await res.json();
        const rawText = json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
        if (json.usage) {
          notifyUsage({
            total_input_tokens: json.usage.prompt_tokens || 0,
            total_output_tokens: json.usage.completion_tokens || 0,
            total_thought_tokens: 0,
            total_tokens: json.usage.total_tokens || 0
          }, 'structured');
        }
        return rawText ? JSON.parse(rawText) : null;
      }

      if (status.mode === 'server') {
        const res = await fetch('/api/gemini/structured', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: model,
            prompt: fullPrompt,
            schema: schema,
            attachment: hasImage ? { data: attachment.base64Data, mimeType: attachment.mimeType } : null
          })
        });
        if (!res.ok) return null;
        const json = await res.json();
        if (json.usage) notifyUsage(json.usage, 'structured');
        return json.data || null;
      }

      const inputPayload = hasImage
        ? [
            { type: 'text', text: fullPrompt },
            { type: 'image', data: attachment.base64Data, mime_type: attachment.mimeType }
          ]
        : fullPrompt;

      const res = await fetch(REST_INTERACTIONS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cfg.apiKey
        },
        body: JSON.stringify({
          model: model,
          input: inputPayload,
          generation_config: {
            thinking_level: fastThinking
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: schema
          }
        })
      });
      if (!res.ok) return null;
      const interaction = await res.json();
      if (interaction.usage) notifyUsage(interaction.usage, 'structured');
      const raw = extractTextFromRestSteps(interaction);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  async function generateTutorAudio(text, voice) {
    const status = await checkConnectionStatus();
    if (!status.configured) {
      throw new Error('API Key belum dikonfigurasi.');
    }
    if (status.mode === 'custom') {
      throw new Error('Audio Tutor (TTS) hanya tersedia untuk Google Gemini.');
    }

    const cfg = getCustomConfig();
    const selectedVoice = voice || cfg.ttsVoice;
    const chosenVoice = selectedVoice === 'Puck' ? 'Puck' : 'Kore';

    if (status.mode === 'server') {
      const res = await fetch('/api/gemini/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text, voice: chosenVoice })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal membuat audio tutor.');
      if (json.usage) notifyUsage(json.usage, 'tts');
      return json;
    }

    const res = await fetch(REST_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.apiKey
      },
      body: JSON.stringify({
        model: 'gemini-3.8-flash-tts',
        input: [
          {
            type: 'user_input',
            content: [
              {
                type: 'text',
                text: String(text || '').slice(0, 3500),
                annotations: [{ type: 'speech_metadata', style: 'calm, encouraging, and clear tutor voice' }]
              }
            ]
          }
        ],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: chosenVoice }] }
      })
    });
    const interaction = await res.json();
    if (!res.ok) {
      throw new Error((interaction.error && interaction.error.message) || 'Gagal membuat audio tutor.');
    }
    if (interaction.usage) notifyUsage(interaction.usage, 'tts');
    const audio = extractLastMediaFromRestSteps(interaction, 'audio');
    if (!audio) throw new Error('Data audio tidak ditemukan.');
    return { audioBase64: audio.data, mimeType: audio.mime_type || 'audio/wav' };
  }

  async function generateConceptDiagram(topic) {
    const status = await checkConnectionStatus();
    if (!status.configured) {
      throw new Error('API Key belum dikonfigurasi.');
    }
    if (status.mode === 'custom') {
      throw new Error('Diagram Konsep hanya tersedia untuk Google Gemini.');
    }

    const cfg = getCustomConfig();
    if (status.mode === 'server') {
      const res = await fetch('/api/gemini/diagram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: topic })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal membuat diagram konsep.');
      if (json.usage) notifyUsage(json.usage, 'diagram');
      return json;
    }

    const res = await fetch(REST_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.apiKey
      },
      body: JSON.stringify({
        model: 'gemini-nano-banana-2.1',
        input:
          'Create a clean, clear, high-contrast educational diagram or concept illustration with legible labels explaining: ' +
          topic +
          '. Use a clean minimal academic diagram style with crisp typography and clear visual hierarchy.'
      })
    });
    const interaction = await res.json();
    if (!res.ok) {
      throw new Error((interaction.error && interaction.error.message) || 'Gagal membuat diagram konsep.');
    }
    if (interaction.usage) notifyUsage(interaction.usage, 'diagram');
    const img = extractLastMediaFromRestSteps(interaction, 'image');
    if (!img) throw new Error('Data gambar diagram tidak ditemukan.');
    return {
      imageBase64: img.data,
      mimeType: img.mime_type || 'image/png',
      caption: extractTextFromRestSteps(interaction)
    };
  }

  return {
    DEFAULT_MODEL: DEFAULT_MODEL,
    getModelLabel: getModelLabel,
    getCustomConfig: getCustomConfig,
    setUsageListener: setUsageListener,
    checkConnectionStatus: checkConnectionStatus,
    streamStudyResponse: streamStudyResponse,
    generateStructuredStudySet: generateStructuredStudySet,
    generateTutorAudio: generateTutorAudio,
    generateConceptDiagram: generateConceptDiagram
  };
})();
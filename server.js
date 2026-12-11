import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_MODEL = 'gemini-4-hydrogen';
const ALLOWED_CHAT_MODELS = new Set([
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite'
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function loadDotEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const clientCache = { v1: null, v1beta: null, key: '' };

function getApiKey() {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
}

function createClient(apiVersion) {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  if (clientCache.key !== apiKey) {
    clientCache.key = apiKey;
    clientCache.v1 = new GoogleGenAI({ apiKey });
    clientCache.v1beta = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
  }
  return apiVersion === 'v1beta' ? clientCache.v1beta : clientCache.v1;
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 15 * 1024 * 1024) {
      throw new Error('Payload terlalu besar (maksimum 15 MB).');
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function writeSse(res, eventName, data) {
  res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
}

function extractCitationsFromInteraction(interaction) {
  const seen = new Set();
  const citations = [];
  for (const step of interaction?.steps || []) {
    if (step.type !== 'model_output') continue;
    for (const block of step.content || []) {
      if (block.type !== 'text' || !Array.isArray(block.annotations)) continue;
      for (const ann of block.annotations) {
        if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
          seen.add(ann.url);
          citations.push({ url: ann.url, title: ann.title || ann.url });
        }
      }
    }
  }
  return citations;
}

async function handleChatStream(req, res) {
  const ai = createClient();
  if (!ai) {
    return sendJson(res, 503, { error: 'GEMINI_API_KEY belum dikonfigurasi di server (.env).' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }

  const model = ALLOWED_CHAT_MODELS.has(body.model) ? body.model : DEFAULT_MODEL;
  let thinkingLevel = ['minimal', 'low', 'medium', 'high'].includes(body.thinkingLevel)
    ? body.thinkingLevel
    : 'low';
  if (thinkingLevel === 'minimal' && model.startsWith('gemini-4-')) {
    thinkingLevel = 'low';
  }
  const useSearch = Boolean(body.useSearch);
  const systemInstruction = typeof body.systemInstruction === 'string' ? body.systemInstruction : '';

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  let clientDisconnected = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientDisconnected = true;
    }
  });

  writeSse(res, 'status', { phase: 'connecting', label: 'Menghubungkan ke Gemini...' });

  const buildPayload = (inputValue, prevId) => ({
    model,
    input: inputValue,
    ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
    ...(prevId ? { previous_interaction_id: prevId } : {}),
    ...(useSearch ? { tools: [{ type: 'google_search' }] } : {}),
    generation_config: {
      thinking_level: thinkingLevel,
      thinking_summaries: 'auto'
    },
    stream: true
  });

  try {
    let stream;
    try {
      stream = await ai.interactions.create(buildPayload(body.input, body.previousInteractionId));
    } catch (firstErr) {
      if (body.previousInteractionId && body.fallbackInput) {
        stream = await ai.interactions.create(buildPayload(body.fallbackInput, null));
      } else {
        throw firstErr;
      }
    }

    let interactionId = null;
    let usedGoogleSearch = false;
    let finalUsage = null;

    for await (const event of stream) {
      if (clientDisconnected) {
        if (typeof stream.return === 'function') {
          try { await stream.return(); } catch (_) {}
        }
        break;
      }

      if (event.event_type === 'interaction.created' && event.interaction?.id) {
        interactionId = event.interaction.id;
        writeSse(res, 'meta', { interactionId });
        writeSse(res, 'status', { phase: 'thinking', label: 'Gemini mulai menganalisis...' });
      } else if (event.event_type === 'step.start') {
        const stepType = event.step?.type;
        if (stepType === 'thought') {
          writeSse(res, 'status', { phase: 'thinking', label: 'Sedang berpikir & menyusun langkah...' });
        } else if (stepType === 'google_search_call') {
          usedGoogleSearch = true;
          writeSse(res, 'status', { phase: 'searching', label: 'Mencari referensi di Google Search...' });
        } else if (stepType === 'model_output') {
          writeSse(res, 'status', { phase: 'answering', label: 'Menulis panduan jawaban...' });
        }
      } else if (event.event_type === 'step.delta' && event.delta) {
        if (event.delta.type === 'text' && event.delta.text) {
          writeSse(res, 'text', { text: event.delta.text });
        } else if (event.delta.type === 'thought_summary' && event.delta.content?.text) {
          writeSse(res, 'thought', { text: event.delta.content.text });
        }
      } else if (event.event_type === 'interaction.completed' && event.interaction?.usage) {
        finalUsage = event.interaction.usage;
      } else if (event.event_type === 'error') {
        writeSse(res, 'err', { message: event.error?.message || 'Terjadi kesalahan saat streaming Gemini.' });
      }
    }

    if (!clientDisconnected && useSearch && usedGoogleSearch && interactionId) {
      try {
        const completed = await ai.interactions.get(interactionId);
        if (!finalUsage && completed?.usage) finalUsage = completed.usage;
        const citations = extractCitationsFromInteraction(completed);
        if (citations.length) {
          writeSse(res, 'citations', { citations });
        }
      } catch (_) {}
    }

    if (!clientDisconnected) {
      writeSse(res, 'done', { interactionId, usage: finalUsage });
    }
  } catch (err) {
    if (!clientDisconnected) {
      writeSse(res, 'err', { message: err?.message || 'Gagal menghubungi Google Gemini API.' });
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
}

async function handleStructured(req, res) {
  const ai = createClient();
  if (!ai) {
    return sendJson(res, 503, { error: 'GEMINI_API_KEY belum dikonfigurasi di server (.env).' });
  }

  try {
    const body = await readJsonBody(req);
    const model = ALLOWED_CHAT_MODELS.has(body.model) ? body.model : DEFAULT_MODEL;
    const fastThinking = model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low';
    const interaction = await ai.interactions.create({
      model,
      input: body.prompt || '',
      generation_config: {
        thinking_level: fastThinking
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: body.schema
      }
    });
    const parsed = interaction.output_text ? JSON.parse(interaction.output_text) : null;
    sendJson(res, 200, { data: parsed, usage: interaction.usage || null });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || 'Gagal menghasilkan output terstruktur.' });
  }
}

async function handleTts(req, res) {
  const ai = createClient('v1beta');
  if (!ai) {
    return sendJson(res, 503, { error: 'GEMINI_API_KEY belum dikonfigurasi di server (.env).' });
  }

  try {
    const body = await readJsonBody(req);
    const text = String(body.text || '').trim().slice(0, 3500);
    if (!text) return sendJson(res, 400, { error: 'Teks audio tidak boleh kosong.' });

    const voice = ['Kore', 'Puck'].includes(body.voice) ? body.voice : 'Kore';
    const interaction = await ai.interactions.create({
      model: 'gemini-3.8-flash-tts',
      input: [
        {
          type: 'user_input',
          content: [
            {
              type: 'text',
              text,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: 'calm, encouraging, and clear tutor voice'
                }
              ]
            }
          ]
        }
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ voice }]
      }
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      return sendJson(res, 502, { error: 'Model TTS tidak mengembalikan data audio.' });
    }
    sendJson(res, 200, {
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      usage: interaction.usage || null
    });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || 'Gagal menghasilkan Audio Tutor.' });
  }
}

async function handleDiagram(req, res) {
  const ai = createClient();
  if (!ai) {
    return sendJson(res, 503, { error: 'GEMINI_API_KEY belum dikonfigurasi di server (.env).' });
  }

  try {
    const body = await readJsonBody(req);
    const topic = String(body.prompt || '').trim();
    if (!topic) return sendJson(res, 400, { error: 'Topik diagram tidak boleh kosong.' });

    const prompt =
      'Create a clean, clear, high-contrast educational diagram or concept illustration with legible labels explaining: ' +
      topic +
      '. Use a clean minimal academic diagram style with crisp typography and clear visual hierarchy.';

    const interaction = await ai.interactions.create({
      model: 'gemini-nano-banana-2.1',
      input: prompt
    });

    const img = interaction.output_image;
    if (!img?.data) {
      return sendJson(res, 502, { error: 'Model gambar tidak mengembalikan diagram.' });
    }
    sendJson(res, 200, {
      imageBase64: img.data,
      mimeType: img.mime_type || 'image/png',
      caption: interaction.output_text || '',
      usage: interaction.usage || null
    });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || 'Gagal membuat diagram konsep.' });
  }
}

function serveStaticFile(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath.split('?')[0];
  const resolved = path.normalize(path.join(__dirname, cleanPath));
  if (!resolved.startsWith(__dirname) || resolved.endsWith('.env') || resolved.includes('node_modules')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/api/gemini/health') {
    return sendJson(res, 200, {
      ok: true,
      configured: Boolean(getApiKey()),
      defaultModel: DEFAULT_MODEL
    });
  }
  if (req.method === 'POST' && urlPath === '/api/gemini/chat') return handleChatStream(req, res);
  if (req.method === 'POST' && urlPath === '/api/gemini/structured') return handleStructured(req, res);
  if (req.method === 'POST' && urlPath === '/api/gemini/tts') return handleTts(req, res);
  if (req.method === 'POST' && urlPath === '/api/gemini/diagram') return handleDiagram(req, res);

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStaticFile(urlPath, res);
  }

  res.writeHead(405);
  res.end('Method Not Allowed');
});

server.listen(PORT, () => {
  console.log(`AryStudy server berjalan di http://localhost:${PORT}`);
  if (!getApiKey()) {
    console.warn('Peringatan: GEMINI_API_KEY belum diset di environment atau file .env');
  }
});

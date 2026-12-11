/**
 * Konfigurasi API AI Custom AryStudy
 * Langsung tempel API Key & pilih Model AI di file ini.
 */
window.ARYSTUDY_CUSTOM_API = {
  // 1. Tempel API Key AI kamu di sini (dari Google AI Studio, awalan AIza...):
  apiKey: 'AQ.Ab8RN6Is0HKcnX9ewUXM66jlgDZeOCsikVGoW_g-PYsn1J6A9w',

  // 2. Jenis provider API ('gemini' atau 'custom'):
  provider: 'gemini',

  // 3. URL Endpoint API:
  endpoint: 'https://api.openai.com/v1/chat/completions',

  // 4. PILIH MODEL AI DI SINI (copy salah satu ID di bawah ke baris 'model'):
  // - 'gemini-4-hydrogen'      -> Cerdas, cepat, support Free Tier (Rekomendasi Utama)
  // - 'gemini-4-neon'          -> Sangat pintar & cepat (Butuh Billing/Paid Tier)
  // - 'gemini-4-carbon'        -> Paling pintar / Flagship reasoning (Butuh Billing/Paid Tier)
  // - 'gemini-3.8-flash'       -> Cerdas & stabil, support Free Tier
  // - 'gemini-3.1-pro-preview' -> Penalaran Pro mendalam (Butuh Billing/Paid Tier)
  // - 'gemini-3.5-flash-lite'  -> Super kilat & ringan, support Free Tier
  model: 'gemini-3.5-flash-lite',

  // 5. Tingkat berpikir AI ('minimal' | 'low' | 'medium' | 'high'):
  // Gunakan 'low' agar tetap pintar menganalisis tapi tidak kelamaan mikir
  thinkingLevel: 'low',
  ttsVoice: 'Kore',

  // 6. Batas Rate Limit Free Tier sesuai Google AI Studio:
  rateLimits: {
    'gemini-3.5-flash-lite': { rpm: 15, tpm: 250000, rpd: 500 },
    'gemini-3.8-flash': { rpm: 5, tpm: 250000, rpd: 20 },
    'gemini-4-hydrogen': { rpm: 5, tpm: 250000, rpd: 20 }
  }
};

window.ARYSTUDY_GEMINI_CONFIG = window.ARYSTUDY_CUSTOM_API;
/**
 * AryStudy — Modul Kuis Interaktif & Flashcard 3D
 * Menggunakan Google Gemini Interactions API Structured Output & Audio Tutor.
 */

window.AryStudyTools = (function () {
  const DEFAULT_QUESTION_COUNT = 5;
  const DEFAULT_FLASHCARD_COUNT = 4;

  const DEFAULT_QUIZ_BANK = [
    {
      question: 'Diberikan persamaan 3x + 5 = 20. Langkah pertama paling tepat untuk mengisolasi variabel x adalah...',
      options: [
        'Membagi 20 langsung dengan 3',
        'Mengurangi kedua ruas dengan 5 agar konstanta berpindah',
        'Mengalikan kedua ruas dengan 3',
        'Menjumlahkan 3x dan 5 menjadi 8x'
      ],
      correctIndex: 1,
      explanation:
        'Langkah 1: Hilangkan konstanta +5 di ruas kiri dengan mengurangkan 5 pada kedua ruas → 3x = 15.\nLangkah 2: Bagi kedua ruas dengan koefisien 3 → x = 5.'
    },
    {
      question: 'Pada jaringan IPv4 dengan subnet mask /24, mengapa jumlah host yang dapat digunakan adalah 254 (bukan 256)?',
      options: [
        'Karena 2 IP rusak secara otomatis oleh router',
        'Karena 1 IP dipakai untuk Network ID dan 1 IP untuk Broadcast Address',
        'Karena batas maksimal kabel UTP hanya 254 perangkat',
        'Karena IP pertama dan terakhir khusus untuk DNS Google'
      ],
      correctIndex: 1,
      explanation:
        'Langkah 1: Sisa bit host pada /24 adalah 32 - 24 = 8 bit (2⁸ = 256 total IP).\nLangkah 2: IP paling awal (contoh .0) adalah alamat jaringan (Network ID) dan IP paling akhir (.255) adalah Broadcast, sehingga host valid = 256 - 2 = 254.'
    },
    {
      question: 'Dalam algoritma pencarian nilai maksimum pada sebuah array, nilai awal variabel "max" sebaiknya diinisialisasi dengan...',
      options: [
        'Angka 0 selalu',
        'Elemen pertama dari array tersebut (array[0])',
        'Panjang total array (array.length)',
        'Angka negatif tak terhingga tanpa memeriksa isi array'
      ],
      correctIndex: 1,
      explanation:
        'Langkah 1: Jika array berisi bilangan negatif semua (misal [-10, -4, -7]), inisialisasi max = 0 akan menghasilkan jawaban salah.\nLangkah 2: Dengan memulai dari array[0], perbandingan setiap elemen berikutnya selalu akurat.'
    }
  ];

  const DEFAULT_FLASHCARDS = [
    {
      topic: 'Matematika — Aljabar',
      front: 'Bagaimana alur berpikir memfaktorkan persamaan kuadrat ax² + bx + c = 0 (saat a = 1)?',
      back: 'Langkah 1: Lihat konstanta c (hasil kali) dan koefisien b (hasil jumlah).\nLangkah 2: Cari dua angka p dan q di mana p × q = c dan p + q = b.\nLangkah 3: Ubah bentuk menjadi (x + p)(x + q) = 0.'
    },
    {
      topic: 'Jaringan Komputer — OSI Layer',
      front: 'Apa perbedaan cara kerja MAC Address (Layer 2) dan IP Address (Layer 3)?',
      back: 'Langkah 1: MAC Address bersifat fisik & permanen pada NIC untuk komunikasi lokal dalam satu jaringan (Switch).\nLangkah 2: IP Address bersifat logis & hierarkis untuk menentukan rute pengiriman paket antar jaringan berbeda (Router).'
    },
    {
      topic: 'Pemrograman — Kompleksitas Waktu',
      front: 'Mengapa pencarian Binary Search jauh lebih cepat daripada Linear Search pada data terurut?',
      back: 'Langkah 1: Linear Search mengecek satu per satu dari awal hingga akhir (O(n)).\nLangkah 2: Binary Search langsung melompat ke titik tengah dan membuang separuh ruang pencarian di setiap langkah (O(log n)).'
    },
    {
      topic: 'Fisika — Gerak Lurus Berubah Beraturan',
      front: 'Bagaimana menentukan rumus GLBB mana yang dipakai jika soal TIDAK menyebutkan waktu (t)?',
      back: 'Langkah 1: Identifikasi besaran yang diketahui (v₀, vₜ, a, s).\nLangkah 2: Karena variabel waktu (t) absen, gunakan persamaan bebas waktu: vₜ² = v₀² + 2·a·s.'
    }
  ];

  const QUIZ_SCHEMA = {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        options: { type: 'array', items: { type: 'string' } },
        correctIndex: { type: 'integer' },
        explanation: { type: 'string' }
      },
      required: ['question', 'options', 'correctIndex', 'explanation']
    }
  };

  const FLASHCARD_SCHEMA = {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        topic: { type: 'string' },
        front: { type: 'string' },
        back: { type: 'string' }
      },
      required: ['topic', 'front', 'back']
    }
  };

  let quizState = {
    questions: DEFAULT_QUIZ_BANK.slice(),
    currentIndex: 0,
    userAnswers: new Array(DEFAULT_QUIZ_BANK.length).fill(null),
    finished: false
  };

  let quizAttachment = null;
  let flashcardAttachment = null;

  let flashcardState = {
    cards: DEFAULT_FLASHCARDS.slice(),
    currentIndex: 0,
    flipped: false
  };

  let speakCardHandler = null;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&')
      .replace(/</g, '<')
      .replace(/>/g, '>')
      .replace(/"/g, '"');
  }

  function extractRequestedItemCount(text) {
    const str = String(text || '').trim();
    if (!str) return null;

    const directMatch = str.match(/\b(\d{1,2})\s*(?:buah\s+|butir\s+|lembar\s+)?(?:soal|pertanyaan|nomor|kuis|kartu|flashcard)\b/i);
    if (directMatch) {
      const n = parseInt(directMatch[1], 10);
      if (n >= 1) return Math.min(20, n);
    }

    const verbMatch = str.match(/\b(?:buatkan|buat|bikinin|bikin|minta|kasih|generate)\s+(?:aku\s+|saya\s+)?(?:sebanyak\s+)?(\d{1,2})\b/i);
    if (verbMatch) {
      const n = parseInt(verbMatch[1], 10);
      if (n >= 1) return Math.min(20, n);
    }

    return null;
  }

  function renderAttachmentBar(barId, removeBtnId, attachment, onRemove) {
    const bar = document.getElementById(barId);
    if (!bar) return;

    if (!attachment) {
      bar.hidden = true;
      bar.innerHTML = '';
      return;
    }

    const thumbHtml = attachment.dataUrl
      ? '<img class="attachment-thumb" src="' + attachment.dataUrl + '" alt="Preview" />'
      : '<div class="attachment-thumb">📄</div>';

    bar.hidden = false;
    bar.innerHTML =
      thumbHtml +
      '<div class="attachment-meta">' +
        '<div class="attachment-name">' + escapeHtml(attachment.name) + '</div>' +
        '<div class="attachment-sub">' + escapeHtml(attachment.sizeLabel) + '</div>' +
      '</div>' +
      '<button type="button" class="icon-btn" id="' + removeBtnId + '" title="Hapus Lampiran" aria-label="Hapus Lampiran">' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' +
          '<line x1="18" y1="6" x2="6" y2="18"></line>' +
          '<line x1="6" y1="6" x2="18" y2="18"></line>' +
        '</svg>' +
      '</button>';

    const removeBtn = document.getElementById(removeBtnId);
    if (removeBtn && onRemove) {
      removeBtn.addEventListener('click', onRemove);
    }
  }

  function readAttachmentFile(file, onLoaded) {
    if (!file) return;
    const isImage = file.type && file.type.indexOf('image/') === 0;
    const reader = new FileReader();

    if (isImage) {
      reader.onload = function () {
        const dataUrl = reader.result;
        const base64Data = dataUrl.split(',')[1] || '';
        onLoaded({
          name: file.name,
          mimeType: file.type,
          sizeLabel: Math.max(1, Math.round(file.size / 1024)) + ' KB • Gambar Materi',
          dataUrl: dataUrl,
          base64Data: base64Data,
          fileText: ''
        });
      };
      reader.readAsDataURL(file);
    } else {
      reader.onload = function () {
        onLoaded({
          name: file.name,
          mimeType: file.type || 'text/plain',
          sizeLabel: Math.max(1, Math.round(file.size / 1024)) + ' KB • Dokumen Materi',
          dataUrl: '',
          base64Data: '',
          fileText: String(reader.result || '').slice(0, 12000)
        });
      };
      reader.readAsText(file);
    }
  }

  function renderQuizAttachmentPreview() {
    renderAttachmentBar('quizAttachmentPreviewBar', 'removeQuizAttachmentBtn', quizAttachment, function () {
      quizAttachment = null;
      const fileInput = document.getElementById('quizFileInput');
      if (fileInput) fileInput.value = '';
      renderQuizAttachmentPreview();
    });
  }

  function renderFlashcardAttachmentPreview() {
    renderAttachmentBar('flashcardAttachmentPreviewBar', 'removeFlashcardAttachmentBtn', flashcardAttachment, function () {
      flashcardAttachment = null;
      const fileInput = document.getElementById('flashcardFileInput');
      if (fileInput) fileInput.value = '';
      renderFlashcardAttachmentPreview();
    });
  }

  function handleQuizFileSelected(file) {
    readAttachmentFile(file, function (att) {
      quizAttachment = att;
      renderQuizAttachmentPreview();
    });
  }

  function handleFlashcardFileSelected(file) {
    readAttachmentFile(file, function (att) {
      flashcardAttachment = att;
      renderFlashcardAttachmentPreview();
    });
  }

  async function generateTopicQuiz(topic, getSettingsFn, onNotConfiguredFn) {
    const clean = (topic || '').trim();
    const status = window.AryAI ? await window.AryAI.checkConnectionStatus() : { configured: false };

    if (!status.configured) {
      if (onNotConfiguredFn) onNotConfiguredFn();
      return;
    }

    const requestedCount = extractRequestedItemCount(clean);
    const questionCount = requestedCount || DEFAULT_QUESTION_COUNT;
    const currentAttachment = quizAttachment;

    const container = document.getElementById('quizCard');
    const targetLabel = clean
      ? clean
      : (currentAttachment ? 'Lampiran: ' + currentAttachment.name : 'Logika Pemrograman & Matematika Dasar');
    const startedAt = performance.now();
    let timerId = null;

    if (container) {
      container.innerHTML =
        '<div class="stream-meta-row">' +
          '<span class="step-badge">' + questionCount + ' Soal Kuis</span>' +
          '<span class="thinking-timer-pill active"><span class="timer-dot"></span><span id="quizGenTimer">0.0 dtk</span></span>' +
        '</div>' +
        '<div class="quiz-question">Google Gemini sedang menyusun ' + questionCount + ' soal kuis untuk "' +
        escapeHtml(targetLabel) +
        '"...</div>';
      timerId = setInterval(function () {
        const el = document.getElementById('quizGenTimer');
        if (el) el.textContent = ((performance.now() - startedAt) / 1000).toFixed(1) + ' dtk';
      }, 100);
    }

    const instructionLine = currentAttachment
      ? (clean
          ? 'Buatkan tepat ' + questionCount + ' soal kuis pilihan ganda dalam bahasa Indonesia berdasarkan gambar/file materi yang dilampirkan dengan instruksi: "' + clean + '".'
          : 'Analisis gambar/file materi yang dilampirkan, lalu buatkan tepat ' + questionCount + ' soal kuis pilihan ganda dalam bahasa Indonesia yang menguji pemahaman isi materi tersebut.')
      : 'Buatkan tepat ' + questionCount + ' soal kuis pilihan ganda dalam bahasa Indonesia tentang topik: "' + targetLabel + '".';

    const prompt = [
      instructionLine,
      'Fokuskan pada langkah berpikir dan pemahaman konsep, setiap soal memiliki tepat 4 pilihan jawaban.',
      'Pastikan correctIndex adalah indeks 0..3 dan explanation berisi langkah-langkah penyelesaian (Langkah 1, Langkah 2, dst.).'
    ].join('\n');

    try {
      const generated = await window.AryAI.generateStructuredStudySet(prompt, QUIZ_SCHEMA, {
        attachment: currentAttachment
      });
      if (Array.isArray(generated) && generated.length > 0 && generated[0].question) {
        quizState.questions = generated.slice(0, questionCount);
        quizAttachment = null;
        const fileInput = document.getElementById('quizFileInput');
        if (fileInput) fileInput.value = '';
        renderQuizAttachmentPreview();
      } else {
        quizState.questions = DEFAULT_QUIZ_BANK.slice();
      }
    } finally {
      if (timerId) clearInterval(timerId);
    }

    quizState.currentIndex = 0;
    quizState.userAnswers = new Array(quizState.questions.length).fill(null);
    quizState.finished = false;
    renderQuiz();
  }

  function renderQuiz() {
    const container = document.getElementById('quizCard');
    if (!container) return;

    const total = quizState.questions.length;
    const letters = ['A', 'B', 'C', 'D'];

    if (quizState.finished) {
      let score = 0;
      for (let i = 0; i < total; i += 1) {
        if (quizState.userAnswers[i] === quizState.questions[i].correctIndex) {
          score += 1;
        }
      }
      const percent = total > 0 ? Math.round((score / total) * 100) : 0;

      const reviewHtml = quizState.questions
        .map(function (q, idx) {
          const userPick = quizState.userAnswers[idx];
          const isCorrect = userPick === q.correctIndex;
          const userPickText =
            userPick !== null && q.options[userPick] !== undefined
              ? (letters[userPick] || userPick + 1) + '. ' + q.options[userPick]
              : 'Tidak dijawab';
          const correctText =
            q.options[q.correctIndex] !== undefined
              ? (letters[q.correctIndex] || q.correctIndex + 1) + '. ' + q.options[q.correctIndex]
              : '-';

          return (
            '<div class="quiz-review-item">' +
              '<div class="quiz-review-head">' +
                '<span>Soal ' + (idx + 1) + '</span>' +
                '<span class="quiz-review-badge ' + (isCorrect ? 'is-correct' : '') + '">' +
                  (isCorrect ? 'Benar' : 'Kurang Tepat') +
                '</span>' +
              '</div>' +
              '<div class="quiz-review-q">' + escapeHtml(q.question) + '</div>' +
              '<div class="quiz-review-meta">Jawabanmu: <strong>' + escapeHtml(userPickText) + '</strong></div>' +
              (!isCorrect
                ? '<div class="quiz-review-meta">Kunci jawaban: <strong>' + escapeHtml(correctText) + '</strong></div>'
                : '') +
              '<div class="quiz-review-exp">' +
                '<strong>Pembahasan:</strong><br/>' +
                escapeHtml(q.explanation || '').replace(/\n/g, '<br/>') +
              '</div>' +
            '</div>'
          );
        })
        .join('');

      container.innerHTML =
        '<div class="quiz-progress-row">' +
          '<span>Hasil Akhir Kuis</span>' +
          '<span>Skor: ' + score + ' / ' + total + ' (' + percent + '%)</span>' +
        '</div>' +
        '<div class="quiz-question">Kuis selesai! Kamu dapat skor ' + percent + ' (' + score + ' benar dari ' + total + ' soal).</div>' +
        '<p class="tool-desc">Cek pembahasan setiap nomor di bawah ini atau buat set soal baru di kolom atas.</p>' +
        '<div><button type="button" class="primary-pill-btn" id="restartQuizBtn">Ulangi Kuis</button></div>' +
        '<div class="quiz-review-list">' + reviewHtml + '</div>';

      const restartBtn = document.getElementById('restartQuizBtn');
      if (restartBtn) {
        restartBtn.onclick = function () {
          quizState.currentIndex = 0;
          quizState.userAnswers = new Array(total).fill(null);
          quizState.finished = false;
          renderQuiz();
        };
      }
      return;
    }

    const q = quizState.questions[quizState.currentIndex];
    const selectedOption = quizState.userAnswers[quizState.currentIndex];
    const answeredCount = quizState.userAnswers.filter(function (ans) { return ans !== null; }).length;

    const optionsHtml = (q.options || [])
      .map(function (opt, idx) {
        const cls = 'quiz-option-btn' + (selectedOption === idx ? ' selected' : '');
        return (
          '<button type="button" class="' + cls + '" data-opt-idx="' + idx + '">' +
            '<span class="option-letter">' + (letters[idx] || idx + 1) + '</span>' +
            '<span>' + escapeHtml(opt) + '</span>' +
          '</button>'
        );
      })
      .join('');

    const prevBtnHtml = quizState.currentIndex > 0
      ? '<button type="button" class="outline-pill-btn" id="prevQuizBtn">Sebelumnya</button>'
      : '<span></span>';

    const nextBtnHtml = selectedOption !== null
      ? '<button type="button" class="primary-pill-btn" id="nextQuizBtn">' +
          (quizState.currentIndex + 1 < total ? 'Pertanyaan Berikutnya' : 'Selesai & Lihat Skor') +
        '</button>'
      : '';

    container.innerHTML =
      '<div class="quiz-progress-row">' +
        '<span>Pertanyaan ' + (quizState.currentIndex + 1) + ' dari ' + total + '</span>' +
        '<span>Terjawab: ' + answeredCount + ' / ' + total + '</span>' +
      '</div>' +
      '<div class="quiz-question">' + escapeHtml(q.question) + '</div>' +
      '<div class="quiz-options">' + optionsHtml + '</div>' +
      '<div class="quiz-nav-actions">' + prevBtnHtml + nextBtnHtml + '</div>';

    container.querySelectorAll('.quiz-option-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const idx = Number(btn.getAttribute('data-opt-idx'));
        quizState.userAnswers[quizState.currentIndex] = idx;
        renderQuiz();
      });
    });

    const prevBtn = document.getElementById('prevQuizBtn');
    if (prevBtn) {
      prevBtn.addEventListener('click', function () {
        quizState.currentIndex -= 1;
        renderQuiz();
      });
    }

    const nextBtn = document.getElementById('nextQuizBtn');
    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        if (quizState.currentIndex + 1 < total) {
          quizState.currentIndex += 1;
        } else {
          quizState.finished = true;
        }
        renderQuiz();
      });
    }
  }

  async function generateTopicFlashcards(topic, getSettingsFn, onNotConfiguredFn) {
    const clean = (topic || '').trim();
    const status = window.AryAI ? await window.AryAI.checkConnectionStatus() : { configured: false };

    if (!status.configured) {
      if (onNotConfiguredFn) onNotConfiguredFn();
      return;
    }

    const requestedCount = extractRequestedItemCount(clean);
    const cardCount = requestedCount || DEFAULT_FLASHCARD_COUNT;
    const currentAttachment = flashcardAttachment;

    const stage = document.getElementById('flashcardStage');
    const targetLabel = clean
      ? clean
      : (currentAttachment ? 'Lampiran: ' + currentAttachment.name : 'Konsep Dasar Algoritma & Jaringan');
    const startedAt = performance.now();
    let timerId = null;

    if (stage) {
      stage.innerHTML =
        '<div class="quiz-card" style="width: 100%;">' +
          '<div class="stream-meta-row">' +
            '<span class="step-badge">' + cardCount + ' Kartu Flashcard</span>' +
            '<span class="thinking-timer-pill active"><span class="timer-dot"></span><span id="flashGenTimer">0.0 dtk</span></span>' +
          '</div>' +
          '<div class="quiz-question">Google Gemini sedang menyusun ' + cardCount + ' flashcard untuk "' +
          escapeHtml(targetLabel) +
          '"...</div>' +
        '</div>';
      timerId = setInterval(function () {
        const el = document.getElementById('flashGenTimer');
        if (el) el.textContent = ((performance.now() - startedAt) / 1000).toFixed(1) + ' dtk';
      }, 100);
    }

    const instructionLine = currentAttachment
      ? (clean
          ? 'Buatkan tepat ' + cardCount + ' flashcard belajar dalam bahasa Indonesia berdasarkan gambar/file materi yang dilampirkan dengan instruksi: "' + clean + '".'
          : 'Analisis gambar/file materi yang dilampirkan, lalu buatkan tepat ' + cardCount + ' flashcard belajar dalam bahasa Indonesia dari konsep penting di dalamnya.')
      : 'Buatkan tepat ' + cardCount + ' flashcard belajar dalam bahasa Indonesia tentang topik: "' + targetLabel + '".';

    const prompt = [
      instructionLine,
      'Sisi depan (front) berisi pertanyaan pemicu konsep, sisi belakang (back) berisi langkah berpikir bertahap (Langkah 1, Langkah 2, dst.).'
    ].join('\n');

    try {
      const generated = await window.AryAI.generateStructuredStudySet(prompt, FLASHCARD_SCHEMA, {
        attachment: currentAttachment
      });
      if (Array.isArray(generated) && generated.length > 0 && generated[0].front) {
        flashcardState.cards = generated.slice(0, cardCount);
        flashcardAttachment = null;
        const fileInput = document.getElementById('flashcardFileInput');
        if (fileInput) fileInput.value = '';
        renderFlashcardAttachmentPreview();
      } else {
        flashcardState.cards = DEFAULT_FLASHCARDS.slice();
      }
    } finally {
      if (timerId) clearInterval(timerId);
    }

    flashcardState.currentIndex = 0;
    flashcardState.flipped = false;
    renderFlashcard();
  }

  function renderFlashcard() {
    const stage = document.getElementById('flashcardStage');
    if (!stage) return;

    const total = flashcardState.cards.length;
    const card = flashcardState.cards[flashcardState.currentIndex];

    stage.innerHTML =
      '<div class="quiz-progress-row" style="width: 100%;">' +
        '<span>Kartu ' + (flashcardState.currentIndex + 1) + ' dari ' + total + '</span>' +
        '<span>' + escapeHtml(card.topic) + '</span>' +
      '</div>' +
      '<div class="flashcard-wrapper ' + (flashcardState.flipped ? 'flipped' : '') + '" id="activeFlashcard">' +
        '<div class="flashcard-inner">' +
          '<div class="flashcard-face flashcard-front">' +
            '<span class="flashcard-tag">Pertanyaan Pemicu</span>' +
            '<div class="flashcard-body">' + escapeHtml(card.front) + '</div>' +
            '<span class="flashcard-footer-hint">Ketuk kartu untuk melihat alur cara berpikir</span>' +
          '</div>' +
          '<div class="flashcard-face flashcard-back">' +
            '<span class="flashcard-tag">Langkah Berpikir & Konsep</span>' +
            '<div class="flashcard-body">' + escapeHtml(card.back) + '</div>' +
            '<span class="flashcard-footer-hint">Ketuk lagi untuk kembali ke pertanyaan</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="flashcard-nav-row">' +
        '<button type="button" class="outline-pill-btn" id="prevCardBtn">Sebelumnya</button>' +
        '<button type="button" class="primary-pill-btn" id="flipCardBtn">Balik Kartu</button>' +
        '<button type="button" class="outline-pill-btn" id="speakCardBtn">Dengarkan</button>' +
        '<button type="button" class="outline-pill-btn" id="nextCardBtn">Berikutnya</button>' +
      '</div>';

    const toggleFlip = function () {
      flashcardState.flipped = !flashcardState.flipped;
      renderFlashcard();
    };

    document.getElementById('activeFlashcard').addEventListener('click', toggleFlip);
    document.getElementById('flipCardBtn').addEventListener('click', toggleFlip);

    const speakBtn = document.getElementById('speakCardBtn');
    if (speakBtn) {
      speakBtn.addEventListener('click', function () {
        if (speakCardHandler) {
          const content = flashcardState.flipped ? card.back : card.front;
          speakCardHandler(content, speakBtn);
        }
      });
    }

    document.getElementById('prevCardBtn').addEventListener('click', function () {
      flashcardState.currentIndex = (flashcardState.currentIndex - 1 + total) % total;
      flashcardState.flipped = false;
      renderFlashcard();
    });

    document.getElementById('nextCardBtn').addEventListener('click', function () {
      flashcardState.currentIndex = (flashcardState.currentIndex + 1) % total;
      flashcardState.flipped = false;
      renderFlashcard();
    });
  }

  function init(options) {
    const opts = options || {};
    speakCardHandler = opts.onSpeakText || null;
    renderQuiz();
    renderFlashcard();

    const genQuizBtn = document.getElementById('generateQuizBtn');
    const quizInput = document.getElementById('quizTopicInput');
    if (genQuizBtn && quizInput) {
      genQuizBtn.addEventListener('click', function () {
        generateTopicQuiz(quizInput.value, opts.getSettings, opts.onNotConfigured);
      });
      quizInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          generateTopicQuiz(quizInput.value, opts.getSettings, opts.onNotConfigured);
        }
      });
    }

    const quizAttachBtn = document.getElementById('quizAttachBtn');
    const quizFileInput = document.getElementById('quizFileInput');
    if (quizAttachBtn && quizFileInput) {
      quizAttachBtn.addEventListener('click', function () {
        quizFileInput.click();
      });
      quizFileInput.addEventListener('change', function (e) {
        handleQuizFileSelected(e.target.files[0]);
      });
    }

    const genFlashBtn = document.getElementById('generateFlashcardBtn');
    const flashInput = document.getElementById('flashcardTopicInput');
    if (genFlashBtn && flashInput) {
      genFlashBtn.addEventListener('click', function () {
        generateTopicFlashcards(flashInput.value, opts.getSettings, opts.onNotConfigured);
      });
      flashInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          generateTopicFlashcards(flashInput.value, opts.getSettings, opts.onNotConfigured);
        }
      });
    }

    const flashAttachBtn = document.getElementById('flashcardAttachBtn');
    const flashFileInput = document.getElementById('flashcardFileInput');
    if (flashAttachBtn && flashFileInput) {
      flashAttachBtn.addEventListener('click', function () {
        flashFileInput.click();
      });
      flashFileInput.addEventListener('change', function (e) {
        handleFlashcardFileSelected(e.target.files[0]);
      });
    }
  }

  return { init: init };
})();
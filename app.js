/* Искатель — локальный поиск вещей по фото.
   Клиентское приложение без серверной логики: все данные хранятся в браузере. */

const STORAGE_KEY = 'itemfinder.state.v1';
const TRANSLATIONS_KEY = 'itemfinder.translations.v1';
const MAX_ITEMS = 20;
const NAME_MAX = 160;
const NOTE_MAX = 160;
const QUERY_MAX = 200;
const ADD_HINT_DEFAULT = `Несколько названий — через запятую, с новой строки или готовым списком. Название — до ${NAME_MAX} символов.`;
const DETECTOR_MODEL = 'onnx-community/grounding-dino-tiny-ONNX';
const TRANSLATOR_MODEL = 'Xenova/opus-mt-ru-en';
const DEFAULT_SETTINGS = { threshold: 0.35, autoAnalyze: true, engine: 'auto' };
const PRIORITY = {
  high: { label: 'Очень нужно', rank: 0 },
  normal: { label: 'Нужно', rank: 1 },
  low: { label: 'Если попадётся', rank: 2 },
};
const PALETTE = ['#B8F36B', '#8AB4FF', '#FFC56B', '#FF8E72', '#7CE0E8', '#D8A5FF', '#F58FC7', '#F2E86D'];
const CAMERA_FRIENDLY_LIMIT_MS = 5;
const IMAGE_MAX_SIDE = 1400;
const IMAGE_MAX_BYTES = 40 * 1024 * 1024;

/* ── Вспомогательные функции ─────────────────────────────────── */

const $ = (id) => document.getElementById(id);

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }

function plural(n, forms) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.max(1, Math.round(ms / 100) * 100)} мс`;
  const seconds = ms / 1000;
  const digits = seconds < 10 ? 1 : 0;
  return `${seconds.toFixed(digits).replace('.', ',')} с`;
}

function normalizeSpace(value) { return String(value ?? '').replace(/\s+/g, ' ').trim(); }
function normalizePrompt(value) { return normalizeSpace(value).toLowerCase(); }
function normalizeKey(value) { return String(value ?? '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); }
function hasCyrillic(value) { return /[а-яё]/i.test(String(value ?? '')); }

// Grounding DINO в Transformers.js разбирает запрос на фразы по точке:
// без завершающей точки модель получает некорректные токены и падает с ошибкой Gather.
function toDetectorPrompt(prompt) {
  const base = normalizeSpace(prompt);
  return base.endsWith('.') ? base : `${base}.`;
}

// Встроенный словарь частых предметов: точные английские запросы для детектора
// без загрузки переводчика. Ключи — в нижнем регистре, ё заменена на е.
const BUILTIN_QUERIES = {
  'рюкзак': 'backpack', 'ключи': 'keys', 'кошелек': 'wallet', 'кошелек для монет': 'coin purse',
  'телефон': 'cell phone', 'смартфон': 'smartphone', 'зарядное устройство': 'charger', 'зарядка': 'charger',
  'зарядный кабель': 'charging cable', 'кабель': 'cable', 'переходник': 'adapter', 'наушники': 'headphones',
  'бутылка воды': 'water bottle', 'бутылка': 'bottle', 'вода': 'bottle of water', 'зонт': 'umbrella',
  'паспорт': 'passport', 'билеты': 'tickets', 'очки': 'glasses', 'очки для зрения': 'eyeglasses',
  'солнечные очки': 'sunglasses', 'фотоаппарат': 'camera', 'камера': 'camera', 'объектив': 'camera lens',
  'штатив': 'tripod', 'книга': 'book', 'ноутбук': 'laptop', 'планшет': 'tablet', 'клавиатура': 'keyboard',
  'мышь': 'computer mouse', 'флешка': 'usb flash drive', 'жесткий диск': 'hard drive', 'пауэрбанк': 'power bank',
  'колонка': 'speaker', 'кофта': 'sweater', 'свитер': 'sweater', 'толстовка': 'hoodie', 'футболка': 't-shirt',
  'джинсы': 'jeans', 'шорты': 'shorts', 'платье': 'dress', 'юбка': 'skirt', 'куртка': 'jacket', 'пиджак': 'jacket',
  'кроссовки': 'sneakers', 'ботинки': 'boots', 'обувь': 'shoes', 'сандалии': 'sandals', 'тапки': 'slippers',
  'носки': 'socks', 'шапка': 'hat', 'перчатки': 'gloves', 'шарф': 'scarf', 'ремень': 'belt', 'галстук': 'tie',
  'полотенце': 'towel', 'плед': 'blanket', 'подушка': 'pillow', 'простыня': 'bed sheet', 'спальник': 'sleeping bag',
  'палатка': 'tent', 'коврик': 'mat', 'коврик для йоги': 'yoga mat', 'крем': 'cream', 'шампунь': 'shampoo',
  'мыло': 'soap', 'гель': 'shower gel', 'бритва': 'razor', 'расческа': 'comb', 'щетка для волос': 'hairbrush',
  'зубная щетка': 'toothbrush', 'зубная паста': 'toothpaste', 'резинка для волос': 'hair tie', 'заколка': 'hair clip',
  'фен': 'hair dryer', 'косметичка': 'cosmetic bag', 'зеркало': 'mirror', 'маска': 'mask', 'маска для сна': 'sleep mask',
  'беруши': 'earplugs', 'таблетки': 'pills', 'лекарства': 'medicine', 'аптечка': 'first aid kit', 'пластырь': 'bandage',
  'антисептик': 'antiseptic', 'санитайзер': 'hand sanitizer', 'ручка': 'pen', 'карандаш': 'pencil',
  'карандаши': 'pencils', 'блокнот': 'notebook', 'тетрадь': 'notebook', 'папка': 'folder', 'документы': 'documents',
  'деньги': 'money', 'монеты': 'coins', 'банковская карта': 'bank card', 'сумка': 'bag', 'чемодан': 'suitcase',
  'пакет': 'plastic bag', 'велосипед': 'bicycle', 'мяч': 'ball', 'собака': 'dog', 'кот': 'cat', 'кошка': 'cat',
  'тарелка': 'plate', 'вилка': 'fork', 'ложка': 'spoon', 'нож': 'knife', 'стакан': 'glass', 'кружка': 'mug',
  'чашка': 'cup', 'термос': 'thermos', 'еда': 'food', 'яблоко': 'apple', 'банан': 'banana', 'апельсин': 'orange',
  'лимон': 'lemon', 'бутерброд': 'sandwich', 'сыр': 'cheese', 'хлеб': 'bread', 'колбаса': 'sausage', 'йогурт': 'yogurt',
  'конфеты': 'candy', 'шоколад': 'chocolate', 'печенье': 'cookies', 'орехи': 'nuts', 'сухофрукты': 'dried fruit',
  'жевательная резинка': 'chewing gum', 'чай': 'tea', 'кофе': 'coffee', 'сок': 'juice', 'молоко': 'milk',
  'часы': 'watch', 'кольцо': 'ring', 'браслет': 'bracelet', 'серьги': 'earrings', 'очки для плавания': 'swimming goggles',
  'конструктор': 'building blocks', 'детская игрушка': 'toy', 'игрушка': 'toy', 'краски': 'paints', 'скотч': 'tape',
  'ножницы': 'scissors', 'клей': 'glue', 'лампа': 'lamp', 'фонарик': 'flashlight', 'батарейки': 'batteries',
  'свечи': 'candles', 'спички': 'matches', 'зажигалка': 'lighter', 'сигареты': 'cigarettes', 'открывашка': 'bottle opener',
  'штопор': 'corkscrew', 'консервы': 'canned food', 'салфетки': 'napkins', 'туалетная бумага': 'toilet paper',
  'дождевик': 'raincoat', 'утюг': 'iron', 'рюкзак для ноутбука': 'laptop backpack', 'подушка для шеи': 'neck pillow',
};

// Исправления типичных огрехов машинного перевода.
const TRANSLATION_FIXES = {
  'photo equipment': 'camera', 'photographic equipment': 'camera', 'camera equipment': 'camera',
  'photo camera': 'camera', 'coffe': 'sweater', 'ice': 'blanket', 'plaid': 'blanket',
  'pusher': 'pillow', 'copper': 'candy', 'sweets': 'candy', 'courga': 'sausage', 'flap': 'hair clip',
  'column': 'speaker', 'sub-carry': 'adapter', 'lantern': 'flashlight', 'cosmetics': 'cosmetic bag',
  'package': 'plastic bag', 'designer': 'building blocks', 'hair rubber': 'hair tie', 'chew gum': 'chewing gum',
  'dry fruit': 'dried fruit', 'drive': 'usb flash drive', 'glasses for vision': 'eyeglasses',
  'wallet for coins': 'coin purse', 'first aid kit': 'first aid kit', 'tooth brush': 'toothbrush',
  'hair brush': 'hairbrush', 'ear phones': 'headphones', 'head phones': 'headphones', 'cellphone': 'cell phone',
  'power bank': 'power bank', 'powerbank': 'power bank', 't-shirt': 't-shirt', 'tshirt': 't-shirt',
};

function builtinTranslation(name) {
  const key = normalizeKey(name);
  return Object.prototype.hasOwnProperty.call(BUILTIN_QUERIES, key) ? BUILTIN_QUERIES[key] : '';
}

function manualQuery(item) { return normalizePrompt(item.queryEn || ''); }
function queryFingerprint(item) {
  const manual = manualQuery(item);
  return manual ? `q:${manual}` : `n:${normalizeKey(item.name)}`;
}

function cachedTranslation(name) {
  const builtin = builtinTranslation(name);
  if (builtin) return builtin;
  const key = normalizeKey(name);
  const saved = Object.prototype.hasOwnProperty.call(translations, key) ? translations[key] : '';
  return saved ? (TRANSLATION_FIXES[saved] || saved) : '';
}

function resolvePromptNow(item) {
  const manual = manualQuery(item);
  if (manual) return manual;
  const name = normalizeSpace(item.name);
  if (!hasCyrillic(name)) return normalizePrompt(name);
  return cachedTranslation(name);
}

function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function sortByPriority(items) {
  return [...items].sort((a, b) => (PRIORITY[a.priority]?.rank ?? 1) - (PRIORITY[b.priority]?.rank ?? 1) || a.createdAt - b.createdAt);
}

/* ── Состояние и хранилище ───────────────────────────────────── */

let state = { items: [], settings: { ...DEFAULT_SETTINGS } };
let translations = {};

function sanitizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = normalizeSpace(raw.name).slice(0, NAME_MAX);
  if (!name) return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    name,
    priority: PRIORITY[raw.priority] ? raw.priority : 'normal',
    note: normalizeSpace(raw.note).slice(0, NOTE_MAX),
    queryEn: normalizeSpace(raw.queryEn).slice(0, QUERY_MAX),
    found: Boolean(raw.found),
    foundAt: raw.found ? (Number(raw.foundAt) || Date.now()) : null,
    createdAt: Number(raw.createdAt) || Date.now(),
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.items)) {
      const seen = new Set();
      state.items = parsed.items.map(sanitizeItem).filter((item) => {
        if (!item || seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      }).slice(0, MAX_ITEMS);
    }
    const s = parsed?.settings || {};
    state.settings = {
      threshold: clamp(Number(s.threshold) || DEFAULT_SETTINGS.threshold, 0.2, 0.55),
      autoAnalyze: s.autoAnalyze !== false,
      engine: s.engine === 'cpu' ? 'cpu' : 'auto',
    };
  } catch (err) {
    console.warn('Не удалось прочитать сохранённые данные', err);
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, items: state.items, settings: state.settings }));
  } catch (err) {
    console.warn('Не удалось сохранить данные', err);
    showToast('Не удалось сохранить данные в браузере. Проверьте настройки конфиденциальности.');
  }
}

function loadTranslations() {
  try {
    const raw = localStorage.getItem(TRANSLATIONS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed).filter(([k, v]) => typeof k === 'string' && typeof v === 'string' && v.trim()).slice(-500);
      translations = Object.fromEntries(entries);
    }
  } catch (err) {
    translations = {};
  }
}

function saveTranslations() {
  try {
    const keys = Object.keys(translations);
    if (keys.length > 500) {
      for (const key of keys.slice(0, keys.length - 500)) delete translations[key];
    }
    localStorage.setItem(TRANSLATIONS_KEY, JSON.stringify(translations));
  } catch (err) {
    console.warn('Не удалось сохранить кэш переводов', err);
  }
}

/* ── Ссылки на элементы ──────────────────────────────────────── */

const els = {
  aiStatus: $('aiStatus'), aiStatusText: $('aiStatusText'),
  listCount: $('listCount'), searchProgress: $('searchProgress'), progressText: $('progressText'),
  progressPercent: $('progressPercent'), progressBar: $('progressBar'), progressFill: $('progressFill'),
  addForm: $('addForm'), addInput: $('addInput'), addHint: $('addHint'), addMore: $('addMore'), addNote: $('addNote'),
  listWrap: $('listWrap'), itemList: $('itemList'), listEmpty: $('listEmpty'),
  engineNote: $('engineNote'), engineNoteText: $('engineNoteText'),
  stage: $('stage'), dropHint: $('dropHint'), stagePlaceholder: $('stagePlaceholder'), stageCamera: $('stageCamera'), stagePhoto: $('stagePhoto'), stageError: $('stageError'),
  placeholderCameraBtn: $('placeholderCameraBtn'), placeholderUploadBtn: $('placeholderUploadBtn'), placeholderTargets: $('placeholderTargets'), placeholderHint: $('placeholderHint'),
  video: $('video'), videoFrame: document.querySelector('.media-frame--camera'), photoImg: $('photoImg'), photoFrame: $('photoFrame'), bboxLayer: $('bboxLayer'),
  errorTitle: $('errorTitle'), errorText: $('errorText'),
  scanOverlay: $('scanOverlay'), scanRing: $('scanRing'), scanPercent: $('scanPercent'), scanKicker: $('scanKicker'),
  scanTitle: $('scanTitle'), scanSub: $('scanSub'), scanBar: $('scanBar'), scanBarFill: $('scanBarFill'), scanTargets: $('scanTargets'), scanCancel: $('scanCancel'),
  scannerControls: $('scannerControls'), switchCameraBtn: $('switchCameraBtn'), recheckBtn: $('recheckBtn'), recheckLabel: $('recheckLabel'),
  resultsPanel: $('resultsPanel'), resultMeta: $('resultMeta'), resultsBody: $('resultsBody'),
  fileInput: $('fileInput'),
  editDialog: $('editDialog'), editForm: $('editForm'), editName: $('editName'), editNameError: $('editNameError'),
  editNote: $('editNote'), editQuery: $('editQuery'), editFound: $('editFound'),
  settingsDialog: $('settingsDialog'), thresholdRange: $('thresholdRange'), thresholdValue: $('thresholdValue'), autoAnalyzeToggle: $('autoAnalyzeToggle'),
  confirmDialog: $('confirmDialog'),
  toast: $('toast'), toastMsg: $('toastMsg'), toastAction: $('toastAction'),
};

/* ── Среда выполнения ────────────────────────────────────────── */

const runtime = {
  mode: 'idle', // idle | camera | photo | error
  cameraError: null,
  cameraStarting: false,
  stream: null,
  facing: 'environment',
  videoInputs: 0,
  photo: null,
  photoSeq: 0,
  scanSeq: 0,
  scan: null,
  scanError: null,
  busy: false,
  run: null,
  phase: 'idle',
  editingId: null,
  thresholdTimer: null,
  lastToastUndo: null,
};

const engine = {
  generation: 0,
  detector: null,
  detectorDevice: null,
  detectorLoad: null,
  detectorPercent: null,
  detectorPosition: null,
  webgpuUnavailable: false,
  error: false,
  translator: null,
  translatorLoad: null,
  translatorPercent: null,
};

/* ── Тост ────────────────────────────────────────────────────── */

let toastTimer = null;
let toastHandler = null;

function showToast(message, options = {}) {
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = null;
  toastHandler = options.onAction || null;
  els.toastMsg.textContent = message;
  if (options.actionLabel && toastHandler) {
    els.toastAction.textContent = options.actionLabel;
    els.toastAction.hidden = false;
  } else {
    els.toastAction.hidden = true;
    els.toastAction.textContent = '';
  }
  els.toast.hidden = false;
  // Перезапуск анимации появления
  els.toast.style.animation = 'none';
  void els.toast.offsetWidth;
  els.toast.style.animation = '';
  const duration = options.duration ?? (options.actionLabel ? 6000 : 3600);
  toastTimer = setTimeout(hideToast, duration);
}

function hideToast() {
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = null;
  toastHandler = null;
  els.toast.hidden = true;
}

/* ── Отрисовка списка ────────────────────────────────────────── */

function setAddHint(text, tone = '') {
  els.addHint.textContent = text;
  els.addHint.classList.toggle('is-warn', tone === 'warn');
  els.addHint.classList.toggle('is-error', tone === 'error');
  els.addForm.querySelector('.field')?.classList.toggle('is-invalid', tone === 'error');
}

function resetAddHint() {
  setAddHint(ADD_HINT_DEFAULT);
}

// Поле добавления — многострочное: подгоняем высоту под введённый список.
function resizeAddInput() {
  const el = els.addInput;
  if (!el) return;
  // У пустого textarea scrollHeight в Chrome бывает завышен, поэтому возвращаем высоту из CSS.
  if (!el.value) {
    el.style.height = '';
    el.style.overflowY = 'hidden';
    return;
  }
  el.style.height = 'auto';
  const maxHeight = 176;
  const next = Math.min(el.scrollHeight, maxHeight);
  el.style.height = `${next}px`;
  el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
}

function itemHTML(item, index) {
  const color = PALETTE[index % PALETTE.length];
  const manual = manualQuery(item);
  const autoTranslation = !manual && hasCyrillic(item.name) ? cachedTranslation(item.name) : '';
  const shownQuery = manual || autoTranslation || (!hasCyrillic(item.name) ? normalizePrompt(item.name) : '');
  const priority = PRIORITY[item.priority] || PRIORITY.normal;
  const found = item.found;
  return `
    <li class="item${found ? ' is-found' : ''}" data-id="${esc(item.id)}" data-priority="${esc(item.priority)}" style="--c:${color}">
      <button class="item__check" type="button" data-action="toggle-found" aria-pressed="${found}" title="${found ? 'Снять отметку «найдено»' : 'Отметить найденным'}" aria-label="${found ? `Снять отметку «найдено» с предмета ${esc(item.name)}` : `Отметить предмет ${esc(item.name)} найденным`}">
        <svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg>
      </button>
      <div class="item__main">
        <div class="item__name-row">
          <span class="item__name">${esc(item.name)}</span>
          <span class="prio prio--${esc(item.priority)}">${esc(priority.label)}</span>
        </div>
        ${item.note ? `<p class="item__note">${esc(item.note)}</p>` : ''}
        ${shownQuery ? `<p class="item__query"><svg class="icon" aria-hidden="true"><use href="#i-sparkles"></use></svg><span>Запрос к ИИ: ${esc(shownQuery)}</span></p>` : ''}
        ${found ? `<span class="item__found-note"><svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg>Уже найден — не предлагать</span>` : ''}
      </div>
      <div class="item__actions">
        <button class="icon-btn" type="button" data-action="edit-item" title="Редактировать" aria-label="Редактировать предмет ${esc(item.name)}">
          <svg class="icon" aria-hidden="true"><use href="#i-edit"></use></svg>
        </button>
        <button class="icon-btn icon-btn--danger" type="button" data-action="delete-item" title="Удалить" aria-label="Удалить предмет ${esc(item.name)} из списка">
          <svg class="icon" aria-hidden="true"><use href="#i-trash"></use></svg>
        </button>
      </div>
    </li>`;
}

function renderList() {
  const items = state.items;
  els.listCount.textContent = String(items.length);
  els.listCount.setAttribute('aria-label', `Предметов в списке: ${items.length}`);

  const total = items.length;
  const found = items.filter((item) => item.found).length;
  els.searchProgress.hidden = total === 0;
  if (total > 0) {
    const percent = Math.round((found / total) * 100);
    els.progressText.textContent = found === total ? `Все найдены · ${found} из ${total}` : `Найдено ${found} из ${total}`;
    els.progressPercent.textContent = `${percent}%`;
    els.progressFill.style.width = `${percent}%`;
    els.progressBar.setAttribute('aria-valuemax', String(total));
    els.progressBar.setAttribute('aria-valuenow', String(found));
  }

  els.listEmpty.hidden = total > 0;
  els.itemList.innerHTML = items.map(itemHTML).join('');
  els.listWrap.scrollTop = 0;
}

/* ── Отрисовка сканера ───────────────────────────────────────── */

function renderPlaceholderTargets() {
  const items = state.items;
  if (!items.length) {
    els.placeholderTargets.hidden = true;
    els.placeholderTargets.innerHTML = '';
    return;
  }
  const active = items.filter((item) => !item.found);
  const source = active.length ? active : items;
  const shown = source.slice(0, 5);
  const rest = source.length - shown.length;
  els.placeholderTargets.hidden = false;
  els.placeholderTargets.innerHTML = `<span class="placeholder__targets-label">${active.length ? 'Ищем' : 'В списке'}</span>` +
    shown.map((item) => {
      const idx = items.indexOf(item);
      return `<span class="target-pill" style="--c:${PALETTE[idx % PALETTE.length]}"><i></i>${esc(item.name)}</span>`;
    }).join('') +
    (rest > 0 ? `<span class="target-pill target-pill--more">+${rest}</span>` : '');
}

function recheckLabel() {
  if (!runtime.photo) return 'Проверить снова';
  if (!runtime.scan) return 'Проверить фото';
  if (Math.abs(runtime.scan.threshold - state.settings.threshold) > 0.004) {
    return `Проверить с порогом ${Math.round(state.settings.threshold * 100)}%`;
  }
  return 'Проверить снова';
}

function renderEngineNote() {
  let text = 'Локальный ИИ';
  let kind = 'idle';
  if (engine.detector) {
    if (engine.detectorDevice === 'webgpu') { text = 'WebGPU · быстро'; kind = 'webgpu'; }
    else { text = 'CPU · надёжно'; kind = 'cpu'; }
  } else if (engine.detectorLoad || (runtime.busy && runtime.phase === 'load')) {
    text = 'Загрузка ИИ…';
    kind = 'loading';
  }
  if (els.engineNoteText.textContent !== text) els.engineNoteText.textContent = text;
  els.engineNote.dataset.engine = kind;
}

function renderScanner() {
  const hasItems = state.items.length > 0;
  const mode = runtime.mode;

  els.stage.dataset.mode = mode;
  els.stagePlaceholder.hidden = mode !== 'idle';
  els.stageCamera.hidden = mode !== 'camera';
  els.stagePhoto.hidden = mode !== 'photo';
  els.stageError.hidden = mode !== 'error';

  els.placeholderCameraBtn.disabled = !hasItems || runtime.cameraStarting;
  els.placeholderUploadBtn.disabled = !hasItems;
  els.placeholderCameraBtn.setAttribute('aria-busy', runtime.cameraStarting ? 'true' : 'false');
  els.placeholderHint.classList.toggle('is-empty', !hasItems);
  const hintText = els.placeholderHint.querySelector('span');
  if (hintText) {
    hintText.textContent = hasItems
      ? 'Совет: снимайте предмет целиком при хорошем свете. Фото из буфера можно вставить через Ctrl+V или перетащить в окно.'
      : 'Сначала добавьте хотя бы один предмет в список — тогда сканер станет активен.';
  }
  renderPlaceholderTargets();

  els.videoFrame.classList.toggle('is-mirrored', runtime.facing === 'user');
  els.switchCameraBtn.hidden = !(runtime.videoInputs > 1);

  if (mode === 'error' && runtime.cameraError) {
    els.errorTitle.textContent = runtime.cameraError.title;
    els.errorText.textContent = runtime.cameraError.text;
  }

  if (runtime.photo) {
    if (els.photoImg.dataset.photoId !== String(runtime.photo.id)) {
      els.photoImg.src = runtime.photo.dataUrl;
      els.photoImg.dataset.photoId = String(runtime.photo.id);
    }
  } else if (els.photoImg.hasAttribute('src')) {
    els.photoImg.removeAttribute('src');
    delete els.photoImg.dataset.photoId;
  }

  els.scannerControls.hidden = mode === 'idle' || mode === 'error';
  els.scannerControls.querySelectorAll('[data-controls]').forEach((group) => {
    const name = group.dataset.controls;
    group.hidden = runtime.busy ? name !== 'busy' : name !== mode;
  });

  els.recheckLabel.textContent = recheckLabel();
  renderEngineNote();
  renderBoxes();
}

/* ── Результаты: расчёт и отрисовка ──────────────────────────── */

function buildCard(item, entry, scan, colorIndex) {
  const color = PALETTE[colorIndex % PALETTE.length];
  const fp = queryFingerprint(item);
  const thresholdPct = Math.round(scan.threshold * 100);
  let status;
  let boxes = [];
  let score = null;

  if (item.found) {
    status = 'already';
    if (entry?.checked) {
      boxes = entry.boxes || [];
      score = boxes.length ? boxes[0].score : (entry.topScore ?? null);
    }
  } else if (!entry || !entry.checked) {
    status = 'unchecked';
  } else if (entry.queryFp !== fp) {
    status = 'stale';
  } else if (entry.error) {
    status = 'error';
  } else if (entry.rejected) {
    status = 'rejected';
    score = entry.boxes?.[0]?.score ?? entry.topScore ?? null;
  } else {
    boxes = entry.boxes || [];
    score = boxes.length ? boxes[0].score : (entry.topScore ?? 0);
    status = boxes.length ? 'take' : 'absent';
  }

  const scorePct = score != null ? Math.round(score * 100) : null;
  let rec;
  let scoreView;

  switch (status) {
    case 'take': {
      if (item.priority === 'high') rec = { title: 'Берите обязательно', detail: 'Очень нужная вещь из вашего списка — она есть в кадре.', icon: 'i-check', tone: 'take' };
      else if (item.priority === 'low') rec = { title: 'Можно брать', detail: 'Предмет из списка есть в кадре. Возьмите, если он вам пригодится.', icon: 'i-check', tone: 'take' };
      else rec = { title: 'Берите', detail: 'Предмет из вашего списка есть в кадре — стоит взять.', icon: 'i-check', tone: 'take' };
      scoreView = { has: true, pct: scorePct, cls: scorePct >= 60 ? 'high' : 'mid', label: boxes.length > 1 ? `уверенность · ${boxes.length} шт.` : 'уверенность ИИ' };
      break;
    }
    case 'already': {
      const seen = entry?.checked && boxes.length > 0 && scorePct != null;
      rec = {
        title: 'Не берите — уже есть',
        detail: seen
          ? `Вы отметили предмет найденным уже после проверки. ИИ тоже видит его в кадре (${scorePct}%).`
          : 'Уже отмечено найденным — брать не нужно. Приложение ищет только то, что вы ещё не нашли.',
        icon: 'i-shield', tone: 'already',
      };
      scoreView = seen ? { has: true, pct: scorePct, cls: 'mid', label: 'ИИ видел на фото' } : { has: false, label: 'не искали' };
      break;
    }
    case 'absent': {
      rec = { title: 'В кадре не найдено', detail: 'ИИ не увидел этот предмет на фото. Попробуйте снять ближе, с другого ракурса или при лучшем свете.', icon: 'i-search', tone: 'absent' };
      scoreView = scorePct > 0
        ? { has: true, pct: scorePct, cls: 'low', label: `ниже порога ${thresholdPct}%` }
        : { has: false, label: 'совпадений нет' };
      break;
    }
    case 'rejected': {
      rec = { title: 'Не найдено', detail: 'Вы отметили, что ИИ ошибся. На этом фото предмет не учитывается в вердикте.', icon: 'i-x', tone: 'absent' };
      scoreView = scorePct > 0
        ? { has: true, pct: scorePct, cls: 'low', label: 'вы отклонили' }
        : { has: false, label: 'отклонено' };
      break;
    }
    case 'stale': {
      rec = { title: 'Нужно проверить заново', detail: 'Название или поисковый запрос изменились после проверки. Нажмите «Проверить снова».', icon: 'i-refresh', tone: 'neutral' };
      scoreView = { has: false, label: 'нужна проверка' };
      break;
    }
    case 'error': {
      rec = { title: 'Не удалось проверить', detail: 'ИИ не смог обработать этот предмет. Попробуйте проверить фото ещё раз.', icon: 'i-alert', tone: 'error' };
      scoreView = { has: false, label: 'ошибка' };
      break;
    }
    default: {
      rec = entry?.skippedFound
        ? { title: 'Ещё не проверялось', detail: 'Во время проверки предмет был отмечен найденным, поэтому ИИ его не искал. Снимите отметку и проверьте фото снова.', icon: 'i-clock', tone: 'neutral' }
        : { title: 'Ещё не проверялось', detail: 'Предмет добавлен после этой проверки. Нажмите «Проверить снова», чтобы ИИ поискал его на фото.', icon: 'i-clock', tone: 'neutral' };
      scoreView = { has: false, label: 'не проверялось' };
    }
  }

  let actions = '';
  const id = esc(item.id);
  if (status === 'take') {
    actions = `
      <button class="btn btn--primary btn--sm" type="button" data-action="mark-found" data-id="${id}"><svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg>Отметить найденным</button>
      <button class="btn btn--ghost btn--sm" type="button" data-action="reject-match" data-id="${id}"><svg class="icon" aria-hidden="true"><use href="#i-x"></use></svg>Это не тот предмет</button>`;
  } else if (status === 'already') {
    actions = `<button class="btn btn--secondary btn--sm" type="button" data-action="unmark-found" data-id="${id}"><svg class="icon" aria-hidden="true"><use href="#i-undo"></use></svg>Снять отметку</button>`;
  } else if (status === 'absent') {
    actions = `<button class="btn btn--ghost btn--sm" type="button" data-action="mark-found" data-id="${id}"><svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg>Отметить найденным</button>`;
  } else if (status === 'rejected') {
    actions = `<button class="btn btn--ghost btn--sm" type="button" data-action="accept-match" data-id="${id}"><svg class="icon" aria-hidden="true"><use href="#i-undo"></use></svg>Это всё-таки он</button>`;
  } else if (status === 'stale' || status === 'unchecked') {
    actions = `<button class="btn btn--secondary btn--sm" type="button" data-action="analyze-again"><svg class="icon" aria-hidden="true"><use href="#i-refresh"></use></svg>Проверить снова</button>`;
  } else if (status === 'error') {
    actions = `<button class="btn btn--secondary btn--sm" type="button" data-action="analyze-again"><svg class="icon" aria-hidden="true"><use href="#i-refresh"></use></svg>Повторить</button>`;
  }

  const priority = PRIORITY[item.priority] || PRIORITY.normal;
  const showQuery = Boolean(entry?.checked && entry.promptUsed);
  const fallbackPrompt = showQuery && !manualQuery(item) && hasCyrillic(item.name) && entry.promptUsed === normalizePrompt(item.name);
  const queryHTML = showQuery
    ? `<span class="match-card__query">Запрос к ИИ: <b>«${esc(entry.promptUsed)}»</b>${boxes.length > 1 && (status === 'take' || status === 'already') ? ` · на фото: ${boxes.length} шт.` : ''}${fallbackPrompt ? ' · без перевода' : ''}</span>`
    : '';
  const scoreHTML = scoreView.has
    ? `<div class="match-score match-score--${scoreView.cls}" aria-label="Уверенность ${scoreView.pct}%">
         <span class="match-score__num">${scoreView.pct}%</span>
         <span class="match-score__bar"><i style="width:${clamp(scoreView.pct, 0, 100)}%"></i></span>
         <span class="match-score__label">${esc(scoreView.label)}</span>
       </div>`
    : `<div class="match-score match-score--none" aria-label="Нет оценки">
         <span class="match-score__num">—</span>
         <span class="match-score__label">${esc(scoreView.label)}</span>
       </div>`;

  return {
    item, entry, color, status, boxes, score, scorePct, rec, actions, queryHTML, scoreHTML, priority,
    order: colorIndex,
  };
}

function alreadyPhrase(n) {
  if (n === 1) return '1 предмет уже отмечен найденным — его брать не нужно';
  return `${n} ${plural(n, ['предмет', 'предмета', 'предметов'])} уже отмечены найденными — их брать не нужно`;
}

function buildVerdict(groups) {
  const { takes, already, absent, waiting, scan } = groups;
  let tone = 'none';
  let icon = 'i-search';
  let kicker = 'Рекомендация ИИ';
  let title = '';
  let detail = '';

  if (takes.length > 0) {
    tone = 'take';
    icon = 'i-check';
    const single = takes.length === 1 ? takes[0] : null;
    if (single) {
      const p = single.item.priority;
      kicker = p === 'high' ? 'Обязательно к покупке' : p === 'low' ? 'Можно взять' : 'Стоит взять';
      title = p === 'high' ? `Берите обязательно: ${single.item.name}` : p === 'low' ? `Можно брать: ${single.item.name}` : `Берите: ${single.item.name}`;
      detail = p === 'high'
        ? 'Очень нужная вещь из вашего списка — она есть в кадре.'
        : p === 'low'
          ? 'Предмет из списка есть в кадре. Возьмите, если он вам пригодится.'
          : 'Предмет из вашего списка есть в кадре — стоит взять.';
    } else {
      const anyHigh = takes.some((c) => c.item.priority === 'high');
      const allLow = takes.every((c) => c.item.priority === 'low');
      kicker = anyHigh ? 'Обязательно к покупке' : allLow ? 'Можно взять' : 'Стоит взять';
      title = anyHigh ? 'Берите обязательно' : allLow ? 'Можно брать' : 'Берите — нужное есть в кадре';
      const names = takes.map((c) => `«${c.item.name}»`).join(', ');
      detail = `На фото ${takes.length} ${plural(takes.length, ['подходящий предмет', 'подходящих предмета', 'подходящих предметов'])} из вашего списка: ${names}.`;
    }
    if (already.length > 0) detail += ` ${alreadyPhrase(already.length)[0].toUpperCase()}${alreadyPhrase(already.length).slice(1)}.`;
  } else if (already.length > 0 && absent.length === 0 && waiting.length === 0) {
    tone = 'already';
    icon = 'i-shield';
    kicker = 'Брать не нужно';
    title = 'Не берите — всё уже есть';
    detail = 'Все предметы из списка уже отмечены найденными. Если хотите искать что-то ещё, добавьте новый предмет или снимите отметку «найдено».';
  } else if (absent.length > 0 || already.length > 0) {
    tone = 'none';
    icon = 'i-search';
    kicker = 'Брать нечего';
    title = 'Ничего из списка не найдено';
    if (already.length > 0) {
      detail = `В кадре нет предметов, которые вы ещё ищете. ${alreadyPhrase(already.length)[0].toUpperCase()}${alreadyPhrase(already.length).slice(1)}.`;
    } else if (waiting.length > 0) {
      detail = 'ИИ не увидел на фото предметов из вашего списка. Часть списка ещё не проверялась — нажмите «Проверить снова».';
    } else {
      detail = 'ИИ не увидел на фото ни одного предмета из вашего списка. Попробуйте снять ближе, с другого ракурса или при лучшем свете.';
    }
  } else if (waiting.some((c) => c.status === 'error')) {
    tone = 'error';
    icon = 'i-alert';
    kicker = 'Ошибка проверки';
    title = 'Не удалось проверить предметы';
    detail = 'Попробуйте проверить фото ещё раз. Если ошибка повторяется, загрузите другое фото.';
  } else {
    tone = 'none';
    icon = 'i-clock';
    kicker = 'Нужна проверка';
    title = 'Новые предметы ещё не проверялись';
    detail = 'Нажмите «Проверить снова», чтобы ИИ поискал их на этом фото.';
  }

  const status = tableStatus(takes, already, absent, waiting, scan);
  return { tone, icon, kicker, title, detail, chips: status };
}

function tableStatus(takes, already, absent, waiting, scan) {
  const chips = [];
  if (takes.length) chips.push(`<span class="chip chip--take"><i></i>Берите: ${takes.length}</span>`);
  if (already.length) chips.push(`<span class="chip chip--already"><i></i>Уже есть: ${already.length}</span>`);
  if (absent.length) chips.push(`<span class="chip chip--absent"><i></i>Не найдено: ${absent.length}</span>`);
  if (waiting.length) chips.push(`<span class="chip chip--waiting"><i></i>Не проверено: ${waiting.length}</span>`);
  return chips.join('');
}

function getScanView() {
  const scan = runtime.scan;
  if (!scan) return null;
  const entryMap = new Map((scan.entries || []).map((entry) => [entry.itemId, entry]));
  const cards = state.items.map((item, index) => buildCard(item, entryMap.get(item.id), scan, index));
  const statusRank = { take: 0, already: 1, absent: 2, rejected: 2, stale: 3, unchecked: 4, error: 5 };
  cards.sort((a, b) => {
    const r = (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9);
    if (r !== 0) return r;
    if (a.status === 'take') {
      const p = a.priority.rank - b.priority.rank;
      if (p !== 0) return p;
      return (b.score ?? 0) - (a.score ?? 0);
    }
    return a.order - b.order;
  });
  const takes = cards.filter((c) => c.status === 'take');
  const already = cards.filter((c) => c.status === 'already');
  const absent = cards.filter((c) => c.status === 'absent' || c.status === 'rejected');
  const waiting = cards.filter((c) => c.status === 'unchecked' || c.status === 'stale' || c.status === 'error');
  return { scan, cards, takes, already, absent, waiting, verdict: buildVerdict({ takes, already, absent, waiting, scan }) };
}

function renderBoxes() {
  const view = getScanView();
  if (!view || !runtime.photo) {
    if (els.bboxLayer.innerHTML) els.bboxLayer.innerHTML = '';
    return;
  }
  const width = view.scan.width || runtime.photo.width;
  const height = view.scan.height || runtime.photo.height;
  const html = [];
  for (const card of view.cards) {
    if (card.status !== 'take') continue;
    for (const det of card.boxes) {
      const [x0, y0, x1, y1] = det.box;
      const x = clamp((x0 / width) * 100, 0, 100);
      const y = clamp((y0 / height) * 100, 0, 100);
      const w = clamp(((x1 - x0) / width) * 100, 0, 100 - x);
      const h = clamp(((y1 - y0) / height) * 100, 0, 100 - y);
      if (w <= 0 || h <= 0) continue;
      const inside = y0 < 28;
      const right = x + w / 2 > 55;
      html.push(`<div class="bbox" data-box-item="${esc(card.item.id)}" style="--c:${card.color};left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;width:${w.toFixed(2)}%;height:${h.toFixed(2)}%">
        <span class="bbox__label${right ? ' bbox__label--right' : ''}${inside ? ' bbox__label--inside' : ''}">${esc(card.item.name)} <b>${Math.round(det.score * 100)}%</b></span>
      </div>`);
    }
  }
  els.bboxLayer.innerHTML = html.join('');
}

function emptyResultsHTML(kind = 'default') {
  if (kind === 'busy') {
    return `<div class="results-empty results-empty--busy">
      <span class="spinner" aria-hidden="true"></span>
      <h3>Проверяю фото…</h3>
      <p>Обычно это занимает несколько секунд. Результат появится здесь.</p>
    </div>`;
  }
  if (kind === 'ready') {
    return `<div class="results-empty results-empty--ready">
      <span class="results-empty__icon"><svg class="icon" aria-hidden="true"><use href="#i-target"></use></svg></span>
      <h3>Фото готово к проверке</h3>
      <p>Нажмите «Проверить фото» — ИИ сравнит снимок с вашим списком и подскажет, что стоит взять.</p>
      <button class="btn btn--primary" type="button" data-action="analyze-again"><svg class="icon" aria-hidden="true"><use href="#i-sparkles"></use></svg>Проверить фото</button>
    </div>`;
  }
  if (kind === 'error') {
    return `<div class="results-empty results-empty--error">
      <span class="results-empty__icon" style="color:var(--red);background:var(--red-soft);border-color:rgba(255,123,114,.28)"><svg class="icon" aria-hidden="true"><use href="#i-alert"></use></svg></span>
      <h3>Проверка не удалась</h3>
      <p>${esc(runtime.scanError || 'Попробуйте проверить фото ещё раз.')}</p>
      <button class="btn btn--primary" type="button" data-action="analyze-again"><svg class="icon" aria-hidden="true"><use href="#i-refresh"></use></svg>Попробовать снова</button>
    </div>`;
  }
  return `<div class="results-empty">
    <span class="results-empty__icon"><svg class="icon" aria-hidden="true"><use href="#i-target"></use></svg></span>
    <h3>Здесь появится вердикт</h3>
    <p>Добавьте нужные вещи в список, затем наведите камеру или загрузите фото. ИИ покажет, что из списка есть в кадре, и что стоит взять.</p>
    <ol class="how-steps">
      <li><span>1</span><div><b>Составьте список</b><small>Что ищете — например, «рюкзак» или «ключи».</small></div></li>
      <li><span>2</span><div><b>Снимите или загрузите фото</b><small>Предметы лучше снимать целиком и при хорошем свете.</small></div></li>
      <li><span>3</span><div><b>Получите рекомендацию</b><small>«Берите» — есть в кадре. «Не берите» — уже отмечено найденным.</small></div></li>
    </ol>
  </div>`;
}

function renderResults() {
  const view = runtime.scan ? getScanView() : null;
  let html = '';

  if (runtime.scanError) {
    const message = runtime.scanError;
    if (view && view.cards.length) {
      html += `<div class="notice notice--error" role="alert">
        <svg class="icon" aria-hidden="true"><use href="#i-alert"></use></svg>
        <div class="notice__body"><b>Последняя проверка не удалась</b><p>${esc(message)}</p>
          <button class="btn btn--secondary btn--sm" type="button" data-action="analyze-again"><svg class="icon" aria-hidden="true"><use href="#i-refresh"></use></svg>Попробовать снова</button>
        </div>
      </div>`;
    } else {
      els.resultMeta.textContent = '';
      els.resultsBody.innerHTML = emptyResultsHTML('error');
      return;
    }
  }

  if (!runtime.scan) {
    if (runtime.busy) {
      html = emptyResultsHTML('busy');
    } else if (runtime.photo && state.items.length > 0) {
      html = emptyResultsHTML('ready');
    } else {
      html = emptyResultsHTML('default');
    }
    els.resultMeta.textContent = '';
    els.resultsBody.innerHTML = html;
    return;
  }

  if (!view || view.cards.length === 0) {
    els.resultMeta.textContent = '';
    els.resultsBody.innerHTML = runtime.busy ? emptyResultsHTML('busy') : emptyResultsHTML('default');
    return;
  }

  const { scan, verdict } = view;
  if (scan.engine) {
    const matched = view.takes.length + view.already.length;
    els.resultMeta.textContent = `Совпало ${matched} из ${view.cards.length} · ${formatDuration(scan.durationMs)}\u00a0·\u00a0${scan.engine}`;
  } else {
    els.resultMeta.textContent = `${view.already.length} из ${view.cards.length} уже есть`;
  }

  const thresholdChanged = Math.abs(scan.threshold - state.settings.threshold) > 0.004;
  if (thresholdChanged) {
    html += `<div class="notice notice--warn notice--inline">
      <svg class="icon" aria-hidden="true"><use href="#i-sliders"></use></svg>
      <div class="notice__body"><b>Порог уверенности изменён на ${Math.round(state.settings.threshold * 100)}%</b><p>Результат ниже рассчитан со старым порогом ${Math.round(scan.threshold * 100)}%.</p></div>
      ${runtime.photo && state.items.some((item) => !item.found) ? '<button class="btn btn--secondary btn--sm" type="button" data-action="analyze-again"><svg class="icon" aria-hidden="true"><use href="#i-refresh"></use></svg>Пересчитать</button>' : ''}
    </div>`;
  }
  for (const warning of scan.warnings || []) {
    html += `<div class="notice">
      <svg class="icon" aria-hidden="true"><use href="#i-info"></use></svg>
      <div class="notice__body"><p>${esc(warning)}</p></div>
    </div>`;
  }

  html += `<div class="verdict verdict--${verdict.tone}">
    <span class="verdict__icon" aria-hidden="true"><svg class="icon"><use href="#${verdict.icon}"></use></svg></span>
    <div class="verdict__body">
      <p class="overline">${esc(verdict.kicker)}</p>
      <h3>${esc(verdict.title)}</h3>
      <p>${esc(verdict.detail)}</p>
      ${verdict.chips ? `<div class="chips">${verdict.chips}</div>` : ''}
    </div>
  </div>`;

  html += '<div class="match-list">';
  for (const card of view.cards) {
    const item = card.item;
    const priority = card.priority;
    html += `<article class="match-card match-card--${card.status}" data-card-id="${esc(item.id)}" style="--c:${card.color}">
      <div class="match-card__top">
        <div class="match-card__info">
          <div class="match-card__name-row">
            <h3 class="match-card__name">${esc(item.name)}</h3>
            <span class="prio prio--${esc(item.priority)}">${esc(priority.label)}</span>
          </div>
          ${item.note ? `<p class="match-card__note">${esc(item.note)}</p>` : ''}
        </div>
        ${card.scoreHTML}
      </div>
      <div class="match-card__rec">
        <span class="rec-icon" aria-hidden="true"><svg class="icon"><use href="#${card.rec.icon}"></use></svg></span>
        <div>
          <strong>${esc(card.rec.title)}</strong>
          <p>${esc(card.rec.detail)}</p>
        </div>
      </div>
      <div class="match-card__foot">
        ${card.queryHTML || '<span></span>'}
        <div class="match-card__actions">${card.actions}</div>
      </div>
    </article>`;
  }
  html += '</div>';

  html += `<p class="results-note"><svg class="icon" aria-hidden="true"><use href="#i-info"></use></svg><span>Искатель оценивает только предметы из вашего списка. Остальные вещи в кадре он не анализирует, а уверенность ИИ может быть неточной — проверяйте глазами.</span></p>`;

  els.resultsBody.innerHTML = html;
  renderBoxes();
}

/* ── Нейросети: загрузка и события ───────────────────────────── */

class CancelledError extends Error {}
class StaleLoadError extends Error {}
class WebGPUFallbackError extends Error {
  constructor(cause) {
    super('WebGPU inference failed');
    this.cause = cause;
  }
}

let tfPromise = null;

function loadTransformers() {
  if (!tfPromise) {
    // ?v=… сбрасывает кэш браузера при обновлении вендорного бандла (сервер отдаёт /vendor/ с max-age).
    // В бандле применён патч: цепочки создания/запуска ONNX-сессий восстанавливаются после ошибки,
    // иначе неудачный запуск WebGPU «отравлял» их и запасной вариант на CPU (WASM) уже не срабатывал.
    tfPromise = import('./vendor/transformers.bundle.js?v=4.3.2-if1').then((mod) => {
      try {
        mod.env.backends.onnx.wasm.wasmPaths = new URL('./vendor/ort/', document.baseURI).href;
        mod.env.backends.onnx.wasm.proxy = false;
      } catch (err) {
        console.warn('Не удалось настроить ONNX Runtime', err);
      }
      return mod;
    }).catch((err) => {
      tfPromise = null;
      throw err;
    });
  }
  return tfPromise;
}

const detectorEvents = new Set();
const translatorEvents = new Set();

function onDetectorEvent(fn) { detectorEvents.add(fn); return () => detectorEvents.delete(fn); }
function onTranslatorEvent(fn) { translatorEvents.add(fn); return () => translatorEvents.delete(fn); }
function emitDetector(ev) { for (const fn of [...detectorEvents]) { try { fn(ev); } catch (err) { console.error(err); } } }
function emitTranslator(ev) { for (const fn of [...translatorEvents]) { try { fn(ev); } catch (err) { console.error(err); } } }

function makeProgressSink(emit) {
  const files = new Map();
  return (progress) => {
    if (!progress || progress.status !== 'progress' || !progress.file) return;
    const loaded = Number(progress.loaded) || 0;
    const total = Number(progress.total) || 0;
    files.set(progress.file, { loaded, total });
    let sumLoaded = 0;
    let sumTotal = 0;
    for (const file of files.values()) {
      if (file.total > 0) {
        sumLoaded += Math.min(file.loaded, file.total);
        sumTotal += file.total;
      }
    }
    emit({ percent: sumTotal > 0 ? clamp((sumLoaded / sumTotal) * 100, 0, 100) : null, loaded: sumLoaded, total: sumTotal });
  };
}

async function getDetector(device, generation) {
  if (engine.detector && engine.detectorDevice === device) {
    return { detector: engine.detector, device, fallback: false };
  }
  if (engine.detector) {
    const old = engine.detector;
    engine.detector = null;
    engine.detectorDevice = null;
    try { await old.dispose?.(); } catch (err) { console.warn(err); }
  }
  if (engine.detectorLoad && engine.detectorLoad.device === device && engine.detectorLoad.generation === generation) {
    return engine.detectorLoad.promise;
  }

  const loadInfo = { device, generation, promise: null };
  loadInfo.promise = (async () => {
    const mod = await loadTransformers();
    if (generation !== engine.generation) throw new StaleLoadError();

    const attempt = async (dev) => {
      const sink = makeProgressSink((payload) => emitDetector({ type: 'progress', generation, percent: payload.percent }));
      return mod.pipeline('zero-shot-object-detection', DETECTOR_MODEL, {
        dtype: dev === 'webgpu' ? 'q4f16' : 'q8',
        device: dev,
        progress_callback: (progress) => { if (progress?.status === 'progress') sink(progress); },
      });
    };

    let pipe = null;
    let used = device;
    let fallback = false;
    try {
      pipe = await attempt(device);
    } catch (err) {
      if (device !== 'webgpu') throw err;
      if (generation !== engine.generation) throw new StaleLoadError();
      console.warn('WebGPU не завёлся, переключаюсь на CPU:', err);
      engine.webgpuUnavailable = true;
      fallback = true;
      used = 'wasm';
      emitDetector({ type: 'fallback', generation });
      pipe = await attempt('wasm');
    }

    if (generation !== engine.generation) {
      try { await pipe.dispose?.(); } catch (err) { /* уже не нужен */ }
      throw new StaleLoadError();
    }
    engine.detector = pipe;
    engine.detectorDevice = used;
    emitDetector({ type: 'ready', generation, device: used, fallback });
    return { detector: pipe, device: used, fallback };
  })().catch((err) => {
    if (generation === engine.generation) emitDetector({ type: 'error', generation, error: err });
    throw err;
  }).finally(() => {
    if (engine.detectorLoad === loadInfo) engine.detectorLoad = null;
  });
  loadInfo.promise.catch(() => {});
  engine.detectorLoad = loadInfo;
  return loadInfo.promise;
}

function invalidateDetector({ resetWebgpu = false } = {}) {
  engine.generation++;
  if (resetWebgpu) engine.webgpuUnavailable = false;
  const old = engine.detector;
  engine.detector = null;
  engine.detectorDevice = null;
  engine.detectorLoad = null;
  engine.detectorPercent = null;
  engine.error = false;
  if (old) {
    try { Promise.resolve(old.dispose?.()).catch(() => {}); } catch (err) { console.warn(err); }
  }
  if (!runtime.busy) {
    syncAIStatus();
    renderEngineNote();
  }
}

async function getTranslator() {
  if (engine.translator) return engine.translator;
  if (engine.translatorLoad) return engine.translatorLoad;
  engine.translatorLoad = (async () => {
    const mod = await loadTransformers();
    const sink = makeProgressSink((payload) => emitTranslator({ type: 'progress', percent: payload.percent }));
    const pipe = await mod.pipeline('translation', TRANSLATOR_MODEL, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (progress) => { if (progress?.status === 'progress') sink(progress); },
    });
    engine.translator = pipe;
    emitTranslator({ type: 'ready' });
    return pipe;
  })().catch((err) => {
    emitTranslator({ type: 'error', error: err });
    throw err;
  }).finally(() => {
    engine.translatorLoad = null;
  });
  engine.translatorLoad.catch(() => {});
  return engine.translatorLoad;
}

function cleanTranslation(raw) {
  let text = normalizeSpace(raw).replace(/^["'«»]+|["'«»]+$/g, '').replace(/[.!?;:]+$/g, '').trim();
  text = text.toLowerCase().replace(/^(the|a|an)\s+/, '').replace(/\s+/g, ' ').trim();
  if (!text || hasCyrillic(text)) return '';
  return TRANSLATION_FIXES[text] || text;
}

function chooseDevice() {
  if (state.settings.engine === 'cpu') return 'wasm';
  if (!engine.webgpuUnavailable && typeof navigator !== 'undefined' && navigator.gpu) return 'webgpu';
  return 'wasm';
}

function friendlyError(err) {
  const raw = String(err?.message || err || '');
  if (/image/i.test(raw) && /(decode|read|load|формат)/i.test(raw)) {
    return 'Не удалось прочитать фото. Попробуйте другое изображение (JPG, PNG или WebP).';
  }
  if (/memory|allocat|out of bounds|RangeError/i.test(raw)) {
    return 'Не хватило памяти для проверки. Попробуйте фото меньшего размера или закройте лишние вкладки.';
  }
  if (/fetch|network|Failed to load|Could not locate|ENOTFOUND|ERR_|dynamically imported|importing/i.test(raw)) {
    return 'Не удалось загрузить ИИ-модель. Проверьте подключение к интернету: при первом запуске модели скачиваются из сети (около 150–260 МБ). После загрузки интернет не понадобится.';
  }
  return 'Не удалось выполнить проверку. Попробуйте ещё раз, загрузите другое фото или выберите «Только CPU» в настройках.';
}

/* ── Статус ИИ ───────────────────────────────────────────────── */

function syncAIStatus() {
  let stateName = 'idle';
  let text = 'ИИ готов к запуску';
  let title = 'ИИ-модель загрузится при первом сканировании и сохранится в браузере';

  if (runtime.busy) {
    if (runtime.phase === 'load') {
      stateName = 'loading';
      text = engine.detectorPercent != null ? `Загружаю ИИ · ${Math.round(engine.detectorPercent)}%` : 'Загружаю ИИ…';
    } else if (runtime.phase === 'translate-load') {
      stateName = 'loading';
      text = engine.translatorPercent != null ? `Загружаю переводчик · ${Math.round(engine.translatorPercent)}%` : 'Загружаю переводчик…';
    } else if (runtime.phase === 'translate') {
      stateName = 'loading';
      text = 'Перевожу названия…';
    } else {
      stateName = 'working';
      text = 'Ищу предметы…';
    }
  } else if (engine.detector) {
    stateName = 'ready';
    const label = engine.detectorDevice === 'webgpu' ? 'WebGPU' : 'CPU';
    text = `ИИ готов · ${label}`;
    title = 'Модель загружена и хранится в браузере. Фото не покидают устройство.';
  } else if (engine.detectorLoad) {
    stateName = 'loading';
    text = engine.detectorPercent != null ? `Загружаю ИИ · ${Math.round(engine.detectorPercent)}%` : 'Загружаю ИИ…';
  } else if (engine.error) {
    stateName = 'error';
    text = 'ИИ не загружен';
    title = 'Не удалось загрузить модель. Проверьте интернет и попробуйте ещё раз.';
  }

  els.aiStatus.dataset.state = stateName;
  els.aiStatus.title = title;
  if (els.aiStatusText.textContent !== text) els.aiStatusText.textContent = text;
  renderEngineNote();
}

/* ── Оверлей анализа ─────────────────────────────────────────── */

function setScanRing(percent) {
  const indeterminate = percent == null || !Number.isFinite(percent);
  els.scanRing.classList.toggle('is-indeterminate', indeterminate);
  if (indeterminate) {
    els.scanRing.style.setProperty('--p', 18);
    els.scanPercent.textContent = '…';
    return;
  }
  const p = clamp(percent, 0, 100);
  els.scanRing.style.setProperty('--p', String(p));
  els.scanPercent.textContent = `${Math.round(p)}%`;
}

function setScanPhase({ kicker, title, sub, percent = 0, showBar = false, barPercent = 0 }) {
  if (kicker != null) els.scanKicker.textContent = kicker;
  if (title != null) els.scanTitle.textContent = title;
  if (sub != null) els.scanSub.textContent = sub;
  els.scanBar.hidden = !showBar;
  els.scanBarFill.style.width = `${clamp(barPercent, 0, 100)}%`;
  setScanRing(percent);
}

function setOverlayProgress(percent, title, sub, barPercent = percent) {
  if (title != null) els.scanTitle.textContent = title;
  if (sub != null) els.scanSub.textContent = sub;
  setScanRing(percent);
  els.scanBarFill.style.width = `${clamp(barPercent, 0, 100)}%`;
}

function renderOverlayTargets() {
  const targets = runtime.overlayTargets || [];
  els.scanTargets.innerHTML = targets.map((target) => {
    let statusHTML = '';
    if (target.status === 'found') {
      statusHTML = `<span class="scan-target__state"><svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg>${target.count > 1 ? `${target.count} шт.` : 'есть'}</span>`;
    } else if (target.status === 'absent') {
      statusHTML = `<span class="scan-target__state"><svg class="icon" aria-hidden="true"><use href="#i-x"></use></svg>нет</span>`;
    } else if (target.status === 'error') {
      statusHTML = '<span class="scan-target__state">ошибка</span>';
    }
    return `<span class="scan-target is-${target.status}" style="--c:${target.color}"><i class="scan-target__dot"></i><span class="scan-target__name">${esc(target.name)}</span>${statusHTML}</span>`;
  }).join('');
}

function updateOverlayTarget(id, status, count = 0) {
  const target = (runtime.overlayTargets || []).find((t) => t.id === id);
  if (!target) return;
  target.status = status;
  target.count = count;
  renderOverlayTargets();
}

function showScanOverlay() {
  els.scanOverlay.hidden = false;
  els.scanCancel.disabled = false;
  els.scanKicker.textContent = 'Подготовка ИИ';
  els.scanTitle.textContent = 'Готовлю ИИ к работе';
  els.scanSub.textContent = 'Модель загрузится один раз и останется в браузере.';
  els.scanBar.hidden = true;
  els.scanBarFill.style.width = '0%';
  renderOverlayTargets();
}

function hideScanOverlay() {
  els.scanOverlay.hidden = true;
  els.scanCancel.disabled = false;
  runtime.overlayTargets = [];
  els.scanTargets.innerHTML = '';
}

function attachRunProgress(run) {
  const detachDetector = onDetectorEvent((ev) => {
    if (runtime.run !== run || run.cancelled) return;
    if (ev.generation !== run.generation) return;
    if (ev.type === 'progress') {
      engine.detectorPercent = ev.percent;
      if (runtime.phase === 'load' && run.loadKind === 'detector') {
        setScanRing(ev.percent);
        els.scanSub.textContent = ev.percent != null
          ? `Скачиваю модель… ${Math.round(ev.percent)}%. Это нужно только при первом запуске.`
          : 'Загружаю модель… Это нужно только при первом запуске.';
      }
      syncAIStatus();
    } else if (ev.type === 'fallback' && runtime.phase === 'load') {
      engine.detectorPercent = null;
      setScanPhase({
        kicker: 'Подготовка ИИ',
        title: 'WebGPU не завёлся',
        sub: 'Переключаюсь на процессор — это надёжнее, хотя и чуть медленнее.',
        percent: null,
      });
      syncAIStatus();
    }
  });
  const detachTranslator = onTranslatorEvent((ev) => {
    if (runtime.run !== run || run.cancelled) return;
    if (ev.type === 'progress') {
      engine.translatorPercent = ev.percent;
      if (runtime.phase === 'translate-load') {
        setScanRing(ev.percent);
        els.scanSub.textContent = ev.percent != null
          ? `Скачиваю переводчик… ${Math.round(ev.percent)}%. Он нужен только для русских названий.`
          : 'Загружаю переводчик… Он нужен только для русских названий.';
      }
      syncAIStatus();
    }
  });
  return () => { detachDetector(); detachTranslator(); };
}

/* ── Анализ фото ─────────────────────────────────────────────── */

function checkCancelled(run) {
  if (run.cancelled) throw new CancelledError();
}

function parseDetections(output, width, height) {
  if (!Array.isArray(output)) return [];
  const list = [];
  for (const det of output) {
    const score = Number(det?.score);
    const rawBox = det?.box;
    let x0, y0, x1, y1;
    if (Array.isArray(rawBox)) {
      [x0, y0, x1, y1] = rawBox.map(Number);
    } else {
      x0 = Number(rawBox?.xmin ?? rawBox?.x0 ?? rawBox?.left);
      y0 = Number(rawBox?.ymin ?? rawBox?.y0 ?? rawBox?.top);
      x1 = Number(rawBox?.xmax ?? rawBox?.x1 ?? rawBox?.right);
      y1 = Number(rawBox?.ymax ?? rawBox?.y1 ?? rawBox?.bottom);
    }
    if (![score, x0, y0, x1, y1].every(Number.isFinite)) continue;
    x0 = clamp(Math.min(x0, x1), 0, width);
    x1 = clamp(Math.max(x0, x1), 0, width);
    y0 = clamp(Math.min(y0, y1), 0, height);
    y1 = clamp(Math.max(y0, y1), 0, height);
    if (x1 - x0 < 2 || y1 - y0 < 2) continue;
    list.push({ score, box: [x0, y0, x1, y1] });
  }
  list.sort((a, b) => b.score - a.score);
  return list;
}

function iou(a, b) {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[2], b[2]);
  const y1 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  if (inter <= 0) return 0;
  const areaA = (a[2] - a[0]) * (a[3] - a[1]);
  const areaB = (b[2] - b[0]) * (b[3] - b[1]);
  return inter / (areaA + areaB - inter || 1);
}

function nms(boxes, threshold) {
  const kept = [];
  for (const candidate of boxes) {
    if (kept.every((other) => iou(other.box, candidate.box) < threshold)) kept.push(candidate);
  }
  return kept;
}

function round4(value) { return Math.round(value * 10000) / 10000; }

async function runAnalysisAttempt({ run, activeItems, forceWasm }) {
  const gen = engine.generation;
  run.generation = gen;
  run.loadKind = null;
  const threshold = state.settings.threshold;
  const startedAt = performance.now();
  const device = forceWasm ? 'wasm' : chooseDevice();

  for (const target of runtime.overlayTargets) { target.status = 'pending'; target.count = 0; }
  renderOverlayTargets();

  // 1. Детектор
  runtime.phase = 'load';
  run.loadKind = 'detector';
  engine.detectorPercent = null;
  engine.error = false;
  setScanPhase({
    kicker: 'Подготовка ИИ',
    title: 'Загружаю ИИ-модель',
    sub: 'Первый запуск: модель скачается один раз и останется в браузере.',
    percent: null,
    showBar: false,
  });
  syncAIStatus();
  let det;
  try {
    det = await getDetector(device, gen);
  } catch (err) {
    if (err instanceof StaleLoadError) throw err;
    throw err;
  }
  checkCancelled(run);
  if (gen !== engine.generation) throw new StaleLoadError();
  run.loadKind = null;
  let usedDevice = det.device;

  // 2. Запросы и перевод
  const promptById = new Map();
  const untranslated = new Map();
  for (const item of activeItems) {
    const manual = manualQuery(item);
    if (manual) { promptById.set(item.id, manual); continue; }
    const name = normalizeSpace(item.name);
    if (!hasCyrillic(name)) { promptById.set(item.id, normalizePrompt(name)); continue; }
    const cached = cachedTranslation(name);
    if (cached) { promptById.set(item.id, cached); continue; }
    const key = normalizeKey(name);
    if (!untranslated.has(key)) untranslated.set(key, name);
  }

  let translationFailed = false;
  if (untranslated.size > 0) {
    runtime.phase = 'translate-load';
    run.loadKind = 'translator';
    engine.translatorPercent = null;
    setScanPhase({
      kicker: 'Перевод запросов',
      title: 'Готовлю переводчик',
      sub: 'Русские названия переводятся на английский локально, прямо в браузере.',
      percent: null,
      showBar: false,
    });
    for (const target of runtime.overlayTargets) { target.status = 'pending'; target.count = 0; }
    renderOverlayTargets();
    syncAIStatus();
    try {
      engine.translatorPercent = null;
      const translator = await getTranslator();
      checkCancelled(run);
      runtime.phase = 'translate';
      run.loadKind = null;
      const tasks = [...untranslated.entries()];
      for (let i = 0; i < tasks.length; i++) {
        const [key, original] = tasks[i];
        checkCancelled(run);
        setScanPhase({
          kicker: 'Перевод запросов',
          title: 'Перевожу названия',
          sub: `«${original}» → подбираю английский запрос…`,
          percent: Math.round((i / tasks.length) * 100),
          showBar: false,
        });
        syncAIStatus();
        let translated = '';
        try {
          const result = await translator(original, { max_new_tokens: 48 });
          const raw = Array.isArray(result) ? result[0]?.translation_text : result?.translation_text;
          translated = cleanTranslation(raw);
        } catch (err) {
          if (run.cancelled) throw new CancelledError();
          console.warn('Ошибка перевода:', err);
        }
        checkCancelled(run);
        if (translated) {
          translations[key] = translated;
          saveTranslations();
        } else {
          translationFailed = true;
        }
      }
      setScanRing(100);
    } catch (err) {
      run.loadKind = null;
      if (err instanceof CancelledError || err instanceof StaleLoadError || run.cancelled) throw err;
      console.warn('Переводчик недоступен:', err);
      translationFailed = true;
    }
    for (const item of activeItems) {
      if (promptById.has(item.id)) continue;
      promptById.set(item.id, cachedTranslation(item.name) || normalizePrompt(item.name));
    }
  }
  checkCancelled(run);

  // 3. Поиск по списку
  runtime.phase = 'detect';
  run.loadKind = null;
  const mod = await loadTransformers();
  let raw;
  try {
    raw = await mod.RawImage.read(runtime.photo.dataUrl);
  } catch (err) {
    throw new Error('image decode failed');
  }
  checkCancelled(run);
  if (gen !== engine.generation) throw new StaleLoadError();

  const width = raw.width || runtime.photo.width;
  const height = raw.height || runtime.photo.height;
  setScanPhase({
    kicker: 'Поиск по фото',
    title: 'Ищу предметы в кадре',
    sub: `Проверяю по списку: ${activeItems.length} ${plural(activeItems.length, ['предмет', 'предмета', 'предметов'])}.`,
    percent: 0,
    showBar: true,
    barPercent: 0,
  });
  syncAIStatus();

  const entries = new Map();
  for (let idx = 0; idx < activeItems.length; idx++) {
    checkCancelled(run);
    const item = activeItems[idx];
    const prompt = promptById.get(item.id) || normalizePrompt(item.name);
    updateOverlayTarget(item.id, 'active');
    const before = Math.round((idx / activeItems.length) * 100);
    setOverlayProgress(
      before,
      `Проверяю: «${item.name}»`,
      `Предмет ${idx + 1} из ${activeItems.length} · порог уверенности ${Math.round(threshold * 100)}%`,
      before,
    );
    syncAIStatus();

    let output;
    try {
      output = await det.detector(raw, toDetectorPrompt(prompt), { threshold: 0.05, percentage: false });
    } catch (err) {
      if (run.cancelled) throw new CancelledError();
      if (usedDevice === 'webgpu') throw new WebGPUFallbackError(err);
      throw err;
    }
    checkCancelled(run);

    const parsed = parseDetections(output, width, height);
    const topScore = parsed.length ? parsed[0].score : 0;
    const above = parsed.filter((d) => d.score >= threshold - 1e-9);
    const kept = nms(above, 0.55).slice(0, 6);
    entries.set(item.id, {
      itemId: item.id,
      checked: true,
      skippedFound: false,
      queryFp: queryFingerprint(item),
      promptUsed: prompt,
      boxes: kept.map((d) => ({ score: round4(d.score), box: d.box.map(round4) })),
      topScore: round4(topScore),
      rejected: false,
      error: null,
    });
    updateOverlayTarget(item.id, kept.length ? 'found' : 'absent', kept.length);
    const after = Math.round(((idx + 1) / activeItems.length) * 100);
    setOverlayProgress(
      after,
      kept.length ? `Нашёл: «${item.name}»` : `Проверяю: «${item.name}»`,
      kept.length
        ? `Совпадение ${Math.round(kept[0].score * 100)}% · готово ${idx + 1} из ${activeItems.length}`
        : `В кадре не видно · готово ${idx + 1} из ${activeItems.length}`,
      after,
    );
  }
  checkCancelled(run);

  const warnings = [];
  if (translationFailed) {
    warnings.push('Не удалось перевести часть русских названий. Поиск по ним мог быть менее точным — попробуйте проверить ещё раз или укажите английский запрос в настройках предмета.');
  }
  if (usedDevice === 'wasm' && state.settings.engine === 'auto' && !forceWasm && engine.webgpuUnavailable) {
    // WebGPU оказался недоступен — об этом уже сообщили тостом, отдельное предупреждение не нужно.
  }

  return {
    id: ++runtime.scanSeq,
    at: Date.now(),
    width,
    height,
    durationMs: performance.now() - startedAt,
    engine: usedDevice === 'webgpu' ? 'WebGPU' : 'CPU',
    device: usedDevice,
    threshold,
    entries: [...entries.values()],
    warnings,
  };
}

async function analyzePhoto() {
  if (runtime.busy) return;
  if (!runtime.photo) { showToast('Сначала сделайте или загрузите фото.'); return; }
  if (state.items.length === 0) {
    showToast('Сначала добавьте хотя бы один предмет в список.');
    els.addInput.focus();
    return;
  }

  const activeItems = sortByPriority(state.items.filter((item) => !item.found));
  runtime.scanError = null;

  if (activeItems.length === 0) {
    runtime.scan = {
      id: ++runtime.scanSeq,
      at: Date.now(),
      width: runtime.photo.width,
      height: runtime.photo.height,
      durationMs: 0,
      engine: null,
      device: null,
      threshold: state.settings.threshold,
      entries: state.items.map((item) => ({
        itemId: item.id, checked: false, skippedFound: true, queryFp: queryFingerprint(item),
        promptUsed: '', boxes: [], topScore: 0, rejected: false, error: null,
      })),
      warnings: [],
    };
    renderAll();
    return;
  }

  closeStreamOnly();
  if (runtime.mode !== 'photo' || !runtime.photo) runtime.mode = 'photo';
  const run = { id: (runtime.runSeq = (runtime.runSeq || 0) + 1), cancelled: false, generation: engine.generation, loadKind: null };
  runtime.busy = true;
  runtime.run = run;
  runtime.phase = 'load';
  runtime.overlayTargets = activeItems.map((item) => ({
    id: item.id,
    name: item.name,
    color: PALETTE[state.items.indexOf(item) % PALETTE.length],
    status: 'pending',
    count: 0,
  }));
  engine.error = false;
  renderAll();
  showScanOverlay();
  const detach = attachRunProgress(run);

  try {
    let forceWasm = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await runAnalysisAttempt({ run, activeItems, forceWasm });
        if (run.cancelled) throw new CancelledError();
        runtime.scan = result;
        runtime.scanError = null;
        break;
      } catch (err) {
        if (err instanceof WebGPUFallbackError && !forceWasm) {
          console.warn('Ошибка вывода на WebGPU, переключаюсь на CPU:', err.cause || err);
          forceWasm = true;
          engine.webgpuUnavailable = true;
          invalidateDetector();
          run.generation = engine.generation;
          showToast('WebGPU не сработал — проверяю фото на процессоре.');
          for (const target of runtime.overlayTargets) { target.status = 'pending'; target.count = 0; }
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    if (err instanceof CancelledError || err instanceof StaleLoadError || run.cancelled) {
      // Отмена пользователем или устаревшая загрузка — просто выходим.
    } else {
      console.error('Ошибка проверки:', err);
      runtime.scanError = friendlyError(err);
    }
  } finally {
    detach();
    if (runtime.run === run) {
      runtime.busy = false;
      runtime.run = null;
      runtime.phase = 'idle';
      hideScanOverlay();
      renderAll();
    }
  }
}

function cancelAnalysis() {
  const run = runtime.run;
  if (!run || run.cancelled) return;
  run.cancelled = true;

  if (runtime.phase === 'detect' || runtime.phase === 'translate') {
    // Текущий шаг инференса нельзя прервать мгновенно — дожидаемся его завершения.
    els.scanTitle.textContent = 'Останавливаю проверку…';
    els.scanSub.textContent = 'Завершаю текущий шаг — это займёт пару секунд.';
    els.scanCancel.disabled = true;
    return;
  }

  // Загрузка модели или переводчика: интерфейс возвращаем сразу, загрузка дойдёт в фоне.
  runtime.run = null;
  runtime.busy = false;
  runtime.phase = 'idle';
  hideScanOverlay();
  renderAll();
  showToast('Проверка отменена.');
}

/* ── Действия со списком ─────────────────────────────────────── */

function renderAll() {
  renderList();
  renderScanner();
  renderResults();
  syncAIStatus();
}

// Разбирает ввод на отдельные названия. Если вставили список по строкам, каждая строка —
// отдельный предмет (запятые внутри строки остаются частью названия). Однострочный ввод
// делится по запятым и точкам с запятой. Маркеры списка («1. », «2) », «- », «• ») убираются.
function parseAddInput(text) {
  const raw = String(text ?? '');
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const chunks = lines.length > 1
    ? lines.flatMap((line) => line.split(';'))
    : raw.split(/[,;\n]+/);
  return chunks
    .map((part) => normalizeSpace(part)
      .replace(/^(?:\d{1,3}[.)]\s+|[-–—•*·]\s+)/, '')
      .replace(/^[,;]+|[,;]+$/g, '')
      .trim())
    .filter(Boolean);
}

function addItemsFromInput() {
  const parts = parseAddInput(els.addInput.value);
  if (parts.length === 0) {
    setAddHint('Введите название предмета — например, «рюкзак».', 'error');
    els.addInput.focus();
    return;
  }
  const priorityInput = els.addForm.querySelector('input[name="addPriority"]:checked');
  const priority = PRIORITY[priorityInput?.value] ? priorityInput.value : 'normal';
  const note = normalizeSpace(els.addNote.value).slice(0, NOTE_MAX);
  const existing = new Set(state.items.map((item) => normalizeKey(item.name)));
  const added = [];
  const duplicates = [];
  let tooLong = 0;
  let limitReached = false;

  for (const part of parts) {
    if (part.length > NAME_MAX) { tooLong += 1; continue; }
    const key = normalizeKey(part);
    if (existing.has(key)) { duplicates.push(part); continue; }
    if (state.items.length >= MAX_ITEMS) { limitReached = true; break; }
    existing.add(key);
    const item = {
      id: uid(),
      name: part,
      priority,
      note: parts.length === 1 ? note : '',
      queryEn: '',
      found: false,
      foundAt: null,
      createdAt: Date.now() + added.length,
    };
    state.items.push(item);
    added.push(item);
  }

  if (added.length > 0) {
    saveState();
    els.addInput.value = '';
    resizeAddInput();
    els.addNote.value = '';
    const normal = els.addForm.querySelector('input[name="addPriority"][value="normal"]');
    if (normal) normal.checked = true;
    els.addMore.open = false;
    resetAddHint();
    renderAll();
    let message = added.length === 1
      ? `В список добавлено: «${added[0].name}».`
      : `Добавлено предметов: ${added.length}.`;
    if (duplicates.length) message += ` Уже были в списке: ${duplicates.map((n) => `«${n}»`).join(', ')}.`;
    if (tooLong) message += ` Слишком длинное название пропущено (максимум ${NAME_MAX} символов).`;
    if (limitReached) message += ` Достигнут лимит — ${MAX_ITEMS} предметов.`;
    showToast(message, { duration: 4400 });
    els.addInput.focus({ preventScroll: true });
    return;
  }

  if (limitReached) {
    setAddHint(`В списке уже максимум — ${MAX_ITEMS} предметов.`, 'warn');
    showToast(`В списке уже ${MAX_ITEMS} предметов — это максимум.`);
  } else if (tooLong > 0 && duplicates.length === 0) {
    setAddHint(`Слишком длинное название — до ${NAME_MAX} символов.`, 'error');
    showToast(`Название слишком длинное — сократите его до ${NAME_MAX} символов.`);
    els.addInput.focus();
  } else if (duplicates.length > 0) {
    setAddHint(`«${duplicates[0]}» уже есть в списке.`, 'warn');
    showToast(`«${duplicates[0]}» уже есть в списке.`);
    els.addInput.focus();
    els.addInput.select();
  }
}

function addExample(name) {
  if (state.items.some((item) => normalizeKey(item.name) === normalizeKey(name))) {
    showToast(`«${name}» уже есть в списке.`);
    return;
  }
  if (state.items.length >= MAX_ITEMS) {
    showToast(`В списке уже ${MAX_ITEMS} предметов — это максимум.`);
    return;
  }
  state.items.push({
    id: uid(), name, priority: 'normal', note: '', queryEn: '', found: false, foundAt: null, createdAt: Date.now(),
  });
  saveState();
  resetAddHint();
  renderAll();
  showToast(`В список добавлено: «${name}».`);
}

function setFound(id, value, { toast = true } = {}) {
  const item = state.items.find((entry) => entry.id === id);
  if (!item || item.found === value) return;
  item.found = value;
  item.foundAt = value ? Date.now() : null;
  saveState();
  renderAll();
  if (!toast) return;
  if (value) {
    showToast(`«${item.name}» — в списке найденных. Больше не будем предлагать его взять.`, {
      actionLabel: 'Отменить',
      onAction: () => setFound(id, false, { toast: false }),
    });
  } else {
    showToast(`«${item.name}» снова в списке поиска.`, {
      actionLabel: 'Отменить',
      onAction: () => setFound(id, true, { toast: false }),
    });
  }
}

function deleteItem(id) {
  const index = state.items.findIndex((item) => item.id === id);
  if (index < 0) return;
  const [removed] = state.items.splice(index, 1);
  saveState();
  renderAll();
  showToast(`«${removed.name}» больше нет в списке.`, {
    actionLabel: 'Вернуть',
    onAction: () => {
      if (state.items.length >= MAX_ITEMS) { showToast(`В списке уже ${MAX_ITEMS} предметов — вернуть не получится.`); return; }
      if (state.items.some((item) => normalizeKey(item.name) === normalizeKey(removed.name))) {
        showToast(`«${removed.name}» уже есть в списке.`);
        return;
      }
      state.items.splice(Math.min(index, state.items.length), 0, removed);
      saveState();
      renderAll();
      showToast(`«${removed.name}» снова в списке.`);
    },
  });
}

function rejectMatch(id) {
  const scan = runtime.scan;
  const item = state.items.find((entry) => entry.id === id);
  const entry = scan?.entries.find((e) => e.itemId === id);
  if (!item || !entry || !entry.checked || entry.rejected || item.found) return;
  entry.rejected = true;
  renderAll();
  showToast(`Понял, «${item.name}» на этом фото не учитываем.`, {
    actionLabel: 'Вернуть',
    onAction: () => {
      const current = runtime.scan?.entries.find((e) => e.itemId === id);
      if (current) { current.rejected = false; renderAll(); }
    },
  });
}

function acceptMatch(id) {
  const entry = runtime.scan?.entries.find((e) => e.itemId === id);
  if (!entry || !entry.rejected) return;
  entry.rejected = false;
  renderAll();
  showToast('Совпадение снова учитывается в вердикте.');
}

/* ── Редактирование предмета ─────────────────────────────────── */

function openEdit(id) {
  const item = state.items.find((entry) => entry.id === id);
  if (!item) return;
  runtime.editingId = id;
  els.editName.value = item.name;
  els.editNote.value = item.note;
  els.editQuery.value = item.queryEn;
  els.editFound.checked = item.found;
  const radio = els.editForm.querySelector(`input[name="editPriority"][value="${item.priority}"]`);
  if (radio) radio.checked = true;
  els.editNameError.hidden = true;
  els.editName.classList.remove('is-invalid');
  if (typeof els.editDialog.showModal === 'function') els.editDialog.showModal();
  else els.editDialog.setAttribute('open', '');
  setTimeout(() => { els.editName.focus(); els.editName.select(); }, 30);
}

function closeEdit() {
  if (els.editDialog.open) els.editDialog.close();
  runtime.editingId = null;
}

function submitEdit(event) {
  event.preventDefault();
  const item = state.items.find((entry) => entry.id === runtime.editingId);
  if (!item) { closeEdit(); return; }
  const name = normalizeSpace(els.editName.value);
  const duplicate = state.items.some((entry) => entry.id !== item.id && normalizeKey(entry.name) === normalizeKey(name));
  let error = '';
  if (!name) error = 'Введите название предмета.';
  else if (name.length > NAME_MAX) error = `Название — не длиннее ${NAME_MAX} символов.`;
  else if (duplicate) error = 'Такой предмет уже есть в списке.';
  if (error) {
    els.editNameError.textContent = error;
    els.editNameError.hidden = false;
    els.editName.classList.add('is-invalid');
    els.editName.focus();
    return;
  }
  const priorityInput = els.editForm.querySelector('input[name="editPriority"]:checked');
  const wasFound = item.found;
  item.name = name;
  item.priority = PRIORITY[priorityInput?.value] ? priorityInput.value : 'normal';
  item.note = normalizeSpace(els.editNote.value).slice(0, NOTE_MAX);
  item.queryEn = normalizeSpace(els.editQuery.value).slice(0, QUERY_MAX);
  item.found = els.editFound.checked;
  if (item.found && !wasFound) item.foundAt = Date.now();
  if (!item.found) item.foundAt = null;
  saveState();
  closeEdit();
  renderAll();
  showToast('Изменения сохранены.');
}

/* ── Настройки ───────────────────────────────────────────────── */

function thresholdWord(pct) {
  if (pct <= 27) return 'ловит больше';
  if (pct <= 37) return 'сбалансированно';
  if (pct <= 45) return 'строже';
  return 'только очевидное';
}

function syncSettingsUI() {
  const pct = Math.round(state.settings.threshold * 100);
  els.thresholdRange.value = String(pct);
  els.thresholdValue.textContent = `${pct}% · ${thresholdWord(pct)}`;
  const fill = ((pct - 20) / (55 - 20)) * 100;
  els.thresholdRange.style.setProperty('--fill', `${clamp(fill, 0, 100)}%`);
  els.autoAnalyzeToggle.checked = state.settings.autoAnalyze;
  const radio = document.querySelector(`input[name="engine"][value="${state.settings.engine}"]`);
  if (radio) radio.checked = true;
}

function openSettings() {
  syncSettingsUI();
  if (typeof els.settingsDialog.showModal === 'function') els.settingsDialog.showModal();
  else els.settingsDialog.setAttribute('open', '');
}

function closeSettings() {
  if (els.settingsDialog.open) els.settingsDialog.close();
}

function onThresholdInput() {
  const pct = Number(els.thresholdRange.value);
  if (!Number.isFinite(pct)) return;
  state.settings.threshold = clamp(pct / 100, 0.2, 0.55);
  els.thresholdValue.textContent = `${pct}% · ${thresholdWord(pct)}`;
  els.thresholdRange.style.setProperty('--fill', `${clamp(((pct - 20) / 35) * 100, 0, 100)}%`);
  saveState();
  if (!runtime.busy) {
    renderScanner();
    renderResults();
  }
}

function onEngineChange(value) {
  if (runtime.busy) {
    syncSettingsUI();
    showToast('Дождитесь окончания проверки или отмените её, чтобы сменить режим вычислений.');
    return;
  }
  const next = value === 'cpu' ? 'cpu' : 'auto';
  if (next === state.settings.engine) return;
  state.settings.engine = next;
  saveState();
  engine.translatorPercent = null;
  invalidateDetector({ resetWebgpu: true });
  syncAIStatus();
  renderEngineNote();
  showToast(next === 'cpu'
    ? 'Вычисления: только процессор (CPU). Проверка будет идти медленнее, но стабильнее.'
    : 'Вычисления: автоматически. Используется WebGPU, если он доступен.');
}

function clearTranslationCache() {
  translations = {};
  try { localStorage.removeItem(TRANSLATIONS_KEY); } catch (err) { /* не критично */ }
  renderAll();
  showToast('Кэш переводов очищен. При следующей проверке названия переведутся заново.');
}

function performResetAll() {
  if (runtime.run) runtime.run.cancelled = true;
  runtime.run = null;
  runtime.busy = false;
  runtime.phase = 'idle';
  hideScanOverlay();
  closeStreamOnly();
  runtime.photo = null;
  runtime.scan = null;
  runtime.scanError = null;
  runtime.mode = 'idle';
  runtime.cameraError = null;
  runtime.cameraStarting = false;
  runtime.videoInputs = 0;
  runtime.overlayTargets = [];
  state.items = [];
  state.settings = { ...DEFAULT_SETTINGS };
  translations = {};
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(TRANSLATIONS_KEY);
  } catch (err) { /* игнорируем */ }
  invalidateDetector({ resetWebgpu: true });
  els.photoImg.removeAttribute('src');
  delete els.photoImg.dataset.photoId;
  els.bboxLayer.innerHTML = '';
  els.addInput.value = '';
  resizeAddInput();
  els.addNote.value = '';
  els.addMore.open = false;
  resetAddHint();
  syncSettingsUI();
  renderAll();
  showToast('Все данные сброшены. Список пуст.');
}

/* ── Камера и загрузка фото ──────────────────────────────────── */

function cameraErrorInfo(name) {
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return {
        title: 'Доступ к камере запрещён',
        text: 'Разрешите доступ к камере в настройках браузера (значок камеры или замка в адресной строке) и попробуйте снова. Или загрузите готовое фото.',
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        title: 'Камера не найдена',
        text: 'К устройству не подключена камера. Загрузите фото из галереи — проверка работает так же.',
      };
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return {
        title: 'Камера занята',
        text: 'Другое приложение уже использует камеру. Закройте его и попробуйте снова. Или загрузите готовое фото.',
      };
    case 'SecurityError':
      return {
        title: 'Камера недоступна',
        text: 'Откройте приложение через start.bat по адресу localhost в Chrome или Edge. Или загрузите готовое фото.',
      };
    default:
      return {
        title: 'Не удалось включить камеру',
        text: 'Попробуйте ещё раз или загрузите готовое фото — проверка работает и без камеры.',
      };
  }
}

function closeStreamOnly() {
  if (runtime.stream) {
    try { runtime.stream.getTracks().forEach((track) => track.stop()); } catch (err) { /* уже остановлен */ }
    runtime.stream = null;
  }
  if (els.video.srcObject) els.video.srcObject = null;
}

async function startCamera() {
  if (runtime.busy || runtime.cameraStarting) return;
  if (state.items.length === 0) {
    showToast('Сначала добавьте хотя бы один предмет в список.');
    els.addInput.focus();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    runtime.cameraError = {
      title: 'Камера недоступна',
      text: 'Откройте приложение через start.bat по адресу localhost в Chrome или Edge. Или загрузите готовое фото.',
    };
    runtime.mode = 'error';
    renderAll();
    return;
  }

  runtime.cameraStarting = true;
  runtime.cameraError = null;
  renderScanner();
  closeStreamOnly();

  let stream = null;
  try {
    const primary = {
      audio: false,
      video: { facingMode: { ideal: runtime.facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia(primary);
    } catch (err) {
      if (err?.name === 'OverconstrainedError' || err?.name === 'TypeError') {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      } else {
        throw err;
      }
    }
    runtime.stream = stream;
    els.video.srcObject = stream;
    try { await els.video.play(); } catch (err) { /* muted + playsinline обычно запускается сам */ }
    if (!els.video.videoWidth) {
      await Promise.race([
        new Promise((resolve) => els.video.addEventListener('loadedmetadata', resolve, { once: true })),
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);
    }
    if (runtime.stream !== stream) {
      try { stream.getTracks().forEach((track) => track.stop()); } catch (err) { /* уже */ }
      runtime.cameraStarting = false;
      return;
    }
    runtime.mode = 'camera';
    runtime.cameraError = null;
    runtime.cameraStarting = false;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      runtime.videoInputs = devices.filter((device) => device.kind === 'videoinput').length;
    } catch (err) {
      runtime.videoInputs = 0;
    }
    renderAll();
  } catch (err) {
    console.warn('Камера недоступна:', err);
    if (stream) { try { stream.getTracks().forEach((track) => track.stop()); } catch (e) { /* уже */ } }
    closeStreamOnly();
    runtime.cameraStarting = false;
    runtime.cameraError = cameraErrorInfo(err?.name);
    runtime.mode = 'error';
    renderAll();
  }
}

function closeCamera() {
  closeStreamOnly();
  runtime.cameraStarting = false;
  runtime.cameraError = null;
  runtime.mode = runtime.photo ? 'photo' : 'idle';
  renderAll();
}

async function switchCamera() {
  if (runtime.busy || runtime.cameraStarting) return;
  runtime.facing = runtime.facing === 'user' ? 'environment' : 'user';
  closeStreamOnly();
  await startCamera();
}

function captureFrame() {
  if (runtime.busy) return;
  if (state.items.length === 0) {
    showToast('Сначала добавьте хотя бы один предмет в список.');
    return;
  }
  const video = els.video;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    showToast('Камера ещё не готова. Подождите секунду и попробуйте снова.');
    return;
  }
  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(vw, vh));
  const width = Math.max(1, Math.round(vw * scale));
  const height = Math.max(1, Math.round(vh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, width, height);
  let dataUrl;
  try {
    dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  } catch (err) {
    showToast('Не удалось сохранить кадр. Попробуйте ещё раз или загрузите фото.');
    return;
  }
  closeStreamOnly();
  setPhoto({ id: ++runtime.photoSeq, dataUrl, width, height, name: 'Кадр с камеры' });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = src;
  });
}

async function fileToPhoto(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('not an image');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(url);
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) throw new Error('image decode failed');
    const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(iw, ih));
    const width = Math.max(1, Math.round(iw * scale));
    const height = Math.max(1, Math.round(ih * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b100e';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    return { id: ++runtime.photoSeq, dataUrl, width, height, name: file.name || 'Фото' };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function setPhoto(photo) {
  runtime.photo = photo;
  runtime.scan = null;
  runtime.scanError = null;
  runtime.mode = 'photo';
  runtime.cameraError = null;
  renderAll();
  if (state.settings.autoAnalyze) {
    void analyzePhoto();
  }
}

function openFilePicker() {
  if (runtime.busy) return;
  if (state.items.length === 0) {
    showToast('Сначала добавьте хотя бы один предмет в список.');
    els.addInput.focus();
    return;
  }
  els.fileInput.value = '';
  els.fileInput.click();
}

async function handleFile(file) {
  if (!file) return;
  if (runtime.busy) { showToast('Дождитесь окончания проверки.'); return; }
  if (state.items.length === 0) {
    showToast('Сначала добавьте хотя бы один предмет в список.');
    els.addInput.focus();
    return;
  }
  if (!file.type.startsWith('image/')) {
    showToast('Это не изображение. Выберите фото в формате JPG, PNG или WebP.');
    return;
  }
  if (file.size > IMAGE_MAX_BYTES) {
    showToast('Файл слишком большой — выберите фото до 40 МБ.');
    return;
  }
  let photo;
  try {
    photo = await fileToPhoto(file);
  } catch (err) {
    console.warn('Не удалось открыть файл:', err);
    showToast('Не удалось открыть это фото. Поддерживаются JPG, PNG и WebP — попробуйте другой файл.');
    return;
  }
  if (runtime.busy) { showToast('Дождитесь окончания проверки.'); return; }
  closeStreamOnly();
  setPhoto(photo);
}

/* ── Вставка фото из буфера (Ctrl+V) и перетаскиванием ───────── */

function extractImageFile(source) {
  if (!source) return null;
  for (const item of Array.from(source.items || [])) {
    if (item.kind === 'file' && String(item.type || '').startsWith('image/')) {
      const file = item.getAsFile?.();
      if (file) return file;
    }
  }
  for (const file of Array.from(source.files || [])) {
    if (file && String(file.type || '').startsWith('image/')) return file;
  }
  return null;
}

function isEditableTarget(target) {
  return target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

function handlePastedImage(file) {
  if (!file) return;
  let named = file;
  if (!file.name) {
    const ext = ((String(file.type || '').split('/')[1] || 'png').split('+')[0]).replace('jpeg', 'jpg');
    try {
      named = new File([file], `Вставленное фото.${ext}`, { type: file.type || 'image/png' });
    } catch (err) {
      named = file;
    }
  }
  void handleFile(named);
}

function onPaste(event) {
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const file = extractImageFile(clipboard);
  if (!file) return;
  // В текстовом поле с текстом в буфере не мешаем обычной вставке текста.
  // Если в буфере только картинка (скриншот, «копировать изображение») — вставляем её как фото,
  // даже когда курсор остался в поле списка.
  let text = '';
  try { text = clipboard.getData('text/plain') || ''; } catch (err) { text = ''; }
  if (text.trim() && isEditableTarget(event.target)) return;
  event.preventDefault();
  handlePastedImage(file);
}

function hasFileDrag(event) {
  const dt = event.dataTransfer;
  return Boolean(dt) && Array.from(dt.types || []).includes('Files');
}

let dragDepth = 0;

function setDropActive(active) {
  if (els.dropHint) els.dropHint.hidden = !active;
  els.stage.classList.toggle('is-dropping', active);
}

function bindPhotoPasteAndDrop() {
  document.addEventListener('paste', onPaste);

  window.addEventListener('dragenter', (event) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault();
    dragDepth += 1;
    setDropActive(true);
  });
  window.addEventListener('dragover', (event) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    if (dragDepth === 0) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setDropActive(false);
  });
  window.addEventListener('drop', (event) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault();
    dragDepth = 0;
    setDropActive(false);
    const files = Array.from(event.dataTransfer?.files || []);
    const file = files.find((entry) => String(entry.type || '').startsWith('image/'));
    if (file) { handlePastedImage(file); return; }
    if (files.length > 0) showToast('Это не изображение. Перетащите фото в формате JPG, PNG или WebP.');
  });
  window.addEventListener('dragend', () => {
    dragDepth = 0;
    setDropActive(false);
  });
}

/* ── Связь карточек и рамок на фото ──────────────────────────── */

function setLinked(id, linked) {
  document.querySelectorAll('.bbox.is-linked, .match-card.is-linked').forEach((el) => el.classList.remove('is-linked'));
  if (!linked || !id) return;
  document.querySelectorAll('.bbox, .match-card').forEach((el) => {
    if ((el.dataset.boxItem || el.dataset.cardId) === id) el.classList.add('is-linked');
  });
}

/* ── События и запуск ────────────────────────────────────────── */

function bindEvents() {
  onDetectorEvent((ev) => {
    if (ev.generation !== engine.generation) return;
    if (ev.type === 'progress') {
      engine.detectorPercent = ev.percent;
      if (!runtime.busy) syncAIStatus();
    } else if (ev.type === 'fallback') {
      engine.detectorPercent = null;
    } else if (ev.type === 'ready') {
      engine.detectorPercent = null;
      engine.error = false;
      syncAIStatus();
    } else if (ev.type === 'error') {
      engine.error = true;
      engine.detectorPercent = null;
      syncAIStatus();
    }
  });
  onTranslatorEvent((ev) => {
    if (ev.type === 'progress') {
      engine.translatorPercent = ev.percent;
      if (runtime.busy && runtime.phase === 'translate-load') syncAIStatus();
    } else if (ev.type === 'ready' || ev.type === 'error') {
      engine.translatorPercent = null;
    }
  });

  document.addEventListener('click', (event) => {
    const actionEl = event.target.closest?.('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    const id = actionEl.dataset.id || actionEl.closest('li[data-id]')?.dataset.id || null;

    switch (action) {
      case 'brand-home':
        event.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        break;
      case 'open-settings': openSettings(); break;
      case 'close-settings': closeSettings(); break;
      case 'close-edit': closeEdit(); break;
      case 'close-confirm': if (els.confirmDialog.open) els.confirmDialog.close(); break;
      case 'ask-reset-all': if (!els.confirmDialog.open) els.confirmDialog.showModal(); break;
      case 'confirm-reset-all':
        if (els.confirmDialog.open) els.confirmDialog.close();
        if (els.settingsDialog.open) els.settingsDialog.close();
        if (els.editDialog.open) els.editDialog.close();
        performResetAll();
        break;
      case 'clear-translations': clearTranslationCache(); break;
      case 'add-example': addExample(actionEl.dataset.name || ''); break;
      case 'toggle-found': {
        const item = state.items.find((entry) => entry.id === id);
        if (item) setFound(id, !item.found);
        break;
      }
      case 'edit-item': if (id) openEdit(id); break;
      case 'delete-item': if (id) deleteItem(id); break;
      case 'open-file': openFilePicker(); break;
      case 'start-camera': void startCamera(); break;
      case 'stop-camera': closeCamera(); break;
      case 'switch-camera': void switchCamera(); break;
      case 'capture': captureFrame(); break;
      case 'analyze-again': void analyzePhoto(); break;
      case 'cancel-analysis': cancelAnalysis(); break;
      case 'mark-found': if (id) setFound(id, true); break;
      case 'unmark-found': if (id) setFound(id, false); break;
      case 'reject-match': if (id) rejectMatch(id); break;
      case 'accept-match': if (id) acceptMatch(id); break;
      default: break;
    }
  });

  els.addForm.addEventListener('submit', (event) => {
    event.preventDefault();
    addItemsFromInput();
  });
  els.addInput.addEventListener('input', () => {
    resetAddHint();
    resizeAddInput();
  });
  // Enter добавляет список, Shift+Enter — перенос строки (для длинных списков).
  els.addInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      addItemsFromInput();
    }
  });
  bindPhotoPasteAndDrop();

  els.editForm.addEventListener('submit', submitEdit);
  els.editName.addEventListener('input', () => {
    els.editNameError.hidden = true;
    els.editName.classList.remove('is-invalid');
  });

  els.thresholdRange.addEventListener('input', onThresholdInput);
  els.autoAnalyzeToggle.addEventListener('change', () => {
    state.settings.autoAnalyze = els.autoAnalyzeToggle.checked;
    saveState();
    showToast(els.autoAnalyzeToggle.checked
      ? 'Фото снова проверяются сразу после съёмки.'
      : 'Автопроверка выключена: после съёмки нажимайте «Проверить фото».', { duration: 3000 });
  });
  els.settingsDialog.addEventListener('change', (event) => {
    if (event.target?.name === 'engine') onEngineChange(event.target.value);
  });

  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files?.[0];
    els.fileInput.value = '';
    if (file) void handleFile(file);
  });

  els.toastAction.addEventListener('click', () => {
    const handler = toastHandler;
    hideToast();
    if (handler) handler();
  });

  // Закрытие модальных окон по клику на фон
  els.editDialog.addEventListener('click', (event) => { if (event.target === els.editDialog) closeEdit(); });
  els.settingsDialog.addEventListener('click', (event) => { if (event.target === els.settingsDialog) closeSettings(); });
  els.confirmDialog.addEventListener('click', (event) => { if (event.target === els.confirmDialog) els.confirmDialog.close(); });
  els.editDialog.addEventListener('close', () => { runtime.editingId = null; });

  // Подсветка связанных рамок и карточек
  document.addEventListener('pointerover', (event) => {
    const el = event.target.closest?.('[data-box-item], [data-card-id]');
    if (el) setLinked(el.dataset.boxItem || el.dataset.cardId, true);
  });
  document.addEventListener('pointerout', (event) => {
    const el = event.target.closest?.('[data-box-item], [data-card-id]');
    if (el) setLinked(el.dataset.boxItem || el.dataset.cardId, false);
  });

  // Останавливаем камеру при уходе со страницы
  window.addEventListener('pagehide', closeStreamOnly);

  // Горячая клавиша Esc для диалогов обрабатывается браузером; синхронизируем настройки при открытии
  els.settingsDialog.addEventListener('close', () => { syncSettingsUI(); });
}

function init() {
  loadState();
  loadTranslations();
  resetAddHint();
  resizeAddInput();
  syncSettingsUI();
  bindEvents();
  renderAll();
}

init();

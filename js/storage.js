// Armazenamento local: roteiros e configurações no navegador (localStorage)
// e vídeos gravados (takes) no banco do navegador (IndexedDB).

const K_SCRIPTS = 'tp.scripts';
const K_CURRENT = 'tp.current';
const K_SETTINGS = 'tp.settings';

export const DEFAULT_SETTINGS = {
  // Leitura
  fontSize: 56, // tamanho da letra no modo teleprompter
  fontSizeRecord: 30, // tamanho da letra na faixa de gravação
  bandLines: 3, // linhas visíveis na faixa de gravação
  columnWidth: 86, // largura da coluna de texto (%)
  readingLine: 32, // altura da linha de leitura (% da tela)
  theme: 'dark', // dark | yellow | light
  mirrorH: false,
  mirrorV: false,
  dimRead: true,
  // Rolagem
  scrollMode: 'voice', // voice | fixed
  wpm: 140, // velocidade no modo fixo (palavras por minuto)
  countdown: 3,
  // Voz
  lang: 'pt-BR',
  engine: 'auto', // auto | local | browser
  sensitivity: 'normal', // strict | normal | loose
  useVocabulary: true,
  // Gravação
  mode: 'record', // record | prompt
  format: '9:16', // 9:16 | 16:9
  facing: 'user', // user | environment
  quality: '1080', // 720 | 1080 | 4k
  micId: '',
  rawAudio: true, // grava a voz sem filtros do navegador
  clientMode: false,
  stopAtEnd: false,
};

function readJSON(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn('Não foi possível salvar', key, e);
  }
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ---------- Configurações ----------
export function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...readJSON(K_SETTINGS, {}) };
}

export function saveSettings(s) {
  writeJSON(K_SETTINGS, s);
}

// ---------- Roteiros ----------
const EXEMPLO = `Fala, pessoal! Hoje eu vou mostrar como este teleprompter funciona.
[sorria e olhe para a câmera]
O texto só anda quando você fala. Se você parar, ele espera por você.
Se você improvisar, ele fica parado até você voltar para o roteiro.
Tudo que estiver entre colchetes é só um lembrete e não precisa ser lido.
Experimente agora: leia este texto em voz alta e veja as palavras sendo marcadas.`;

export function loadScripts() {
  let list = readJSON(K_SCRIPTS, null);
  if (!Array.isArray(list) || !list.length) {
    list = [{ id: uid(), title: 'Exemplo: como funciona', text: EXEMPLO, updatedAt: Date.now(), startWord: 0 }];
    writeJSON(K_SCRIPTS, list);
  }
  return list;
}

export function saveScripts(list) {
  writeJSON(K_SCRIPTS, list);
}

export function getCurrentId() {
  return localStorage.getItem(K_CURRENT) || '';
}

export function setCurrentId(id) {
  localStorage.setItem(K_CURRENT, id);
}

// ---------- Takes (IndexedDB) ----------
const DB_NAME = 'teleprompter';
const DB_VERSION = 1;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('takes')) {
        const s = db.createObjectStore('takes', { keyPath: 'id' });
        s.createIndex('scriptId', 'scriptId');
      }
      if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        let result;
        Promise.resolve(fn(s)).then((r) => (result = r));
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

function reqP(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

const chunkKey = (takeId, seq) => `${takeId}|${String(seq).padStart(7, '0')}`;

export const takesDB = {
  put(take) {
    return tx('takes', 'readwrite', (s) => s.put(take));
  },
  get(id) {
    return tx('takes', 'readonly', (s) => reqP(s.get(id)));
  },
  async list(scriptId) {
    const all = await tx('takes', 'readonly', (s) => reqP(scriptId ? s.index('scriptId').getAll(scriptId) : s.getAll()));
    return (all || []).sort((a, b) => b.createdAt - a.createdAt);
  },
  putChunk(takeId, seq, blob) {
    return tx('chunks', 'readwrite', (s) => s.put({ key: chunkKey(takeId, seq), takeId, seq, blob }));
  },
  async blob(take) {
    const range = IDBKeyRange.bound(`${take.id}|`, `${take.id}|￿`);
    const chunks = await tx('chunks', 'readonly', (s) => reqP(s.getAll(range)));
    return new Blob(chunks.map((c) => c.blob), { type: take.mime || 'video/mp4' });
  },
  async remove(id) {
    const range = IDBKeyRange.bound(`${id}|`, `${id}|￿`);
    await tx('chunks', 'readwrite', (s) => s.delete(range));
    await tx('takes', 'readwrite', (s) => s.delete(id));
  },
  /** Takes que estavam gravando quando o navegador fechou: recupera o que foi salvo. */
  async recoverUnfinished() {
    const all = await this.list();
    const broken = all.filter((t) => t.status === 'recording');
    for (const t of broken) {
      const b = await this.blob(t);
      if (!b.size) {
        await this.remove(t.id);
        continue;
      }
      t.status = 'recovered';
      t.size = b.size;
      t.duration = t.duration || Math.round((t.lastChunkAt - t.createdAt) / 1000) || 0;
      await this.put(t);
    }
    return broken.length;
  },
};

export async function storageInfo() {
  const info = { usage: 0, quota: 0, persisted: false };
  try {
    if (navigator.storage?.estimate) Object.assign(info, await navigator.storage.estimate());
    if (navigator.storage?.persisted) info.persisted = await navigator.storage.persisted();
  } catch {}
  return info;
}

export async function askPersistentStorage() {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {}
  return false;
}

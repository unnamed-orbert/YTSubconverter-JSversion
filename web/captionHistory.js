// Histórico das legendas baixadas, enviadas e das cópias de segurança feitas antes de substituir ou apagar uma faixa.
// Fica no IndexedDB deste navegador (o localStorage tem só ~5 MB; o IndexedDB pode usar boa parte do disco livre).
// A API do YouTube não guarda versões antigas: quando uma faixa é substituída, a anterior só existe aqui.

const DB_NAME = 'ytsubconverter-history';
const STORE = 'captions';

/** @typedef {{id?: number, kind: 'download' | 'backup' | 'sent', videoId: string, videoTitle: string, captionId: string | null, language: string, name: string, fileName: string, size: number, date: string, blob: Blob}} HistoryRecord */

let dbPromise = null;

function openDb() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('IndexedDB indisponível'));
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      store.createIndex('videoId', 'videoId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

function done(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Guarda um arquivo no histórico. Na primeira vez pede ao navegador para não apagar os dados sozinho.
 * @param {Omit<HistoryRecord, 'id' | 'date' | 'size'>} record
 */
export async function addRecord(record) {
  const db = await openDb();
  const full = { ...record, size: record.blob.size, date: new Date().toISOString() };
  const id = await done(db.transaction(STORE, 'readwrite').objectStore(STORE).add(full));
  navigator.storage?.persist?.().catch(() => {});
  return id;
}

/** Todos os registros, do mais novo para o mais velho (só de um vídeo, se `videoId` vier). */
export async function listRecords(videoId = null) {
  const db = await openDb();
  const store = db.transaction(STORE).objectStore(STORE);
  const all = await done(videoId ? store.index('videoId').getAll(videoId) : store.getAll());
  return all.sort((a, b) => b.id - a.id);
}

export async function deleteRecord(id) {
  const db = await openDb();
  await done(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id));
}

/** Espaço usado e disponível para a página (estimativa do navegador), em bytes. */
export async function storageEstimate() {
  try {
    const { usage = 0, quota = 0 } = (await navigator.storage?.estimate?.()) ?? {};
    return { usage, quota };
  } catch {
    return { usage: 0, quota: 0 };
  }
}

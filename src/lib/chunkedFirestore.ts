import { db, doc, getDoc, getDocFromServer, setDoc, deleteDoc } from './firebase';
import { compressImageDataUrl } from '../utils/fileUpload';

const LEGACY_CHUNK_SIZE = 1000;
const BUCKET_SIZES = {
  items: 60,
  requests: 90,
  receives: 90,
  issued: 90,
  pos: 90,
} as const;

type BucketCollectionKey = keyof typeof BUCKET_SIZES;
type FirestoreCollectionName = 'erp' | 'erp_buckets' | 'erp_chunks' | 'erp_media';
const BUCKET_COLLECTIONS: BucketCollectionKey[] = [
  'items',
  'requests',
  'receives',
  'issued',
  'pos',
];

const MEDIA_REF_PREFIX = '__media__:';
const MEDIA_FIELDS = ['Photo', 'Attachment'] as const;
const MEDIA_EXTRACT_MIN_CHARS = 2048;
const MAX_MEDIA_DOC_CHARS = 800_000;

const FIRESTORE_WRITE_TIMEOUT_MS = 4500;
const QUOTA_RETRY_COOLDOWN_MS = 60 * 1000; // 1 minute cooldown between automatic probe attempts
const QUOTA_STORAGE_KEY = 'sc_firestore_quota_blocked_until';

export const FIRESTORE_DATABASE_UPGRADE_URL =
  'https://console.firebase.google.com/project/fit-figure-r9v0l/firestore/databases/ai-studio-silvercityerp-57d30aeb-3d0d-4926-a14c-c6ef54533a4a/data?openUpgradeDialog=true';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | null;
    email: string | null;
    emailVerified: boolean | null;
    isAnonymous: boolean | null;
    tenantId: string | null;
    providerInfo: Array<{ providerId?: string | null; email?: string | null }>;
  };
}

export class FirestoreQuotaError extends Error {
  code = 'resource-exhausted';
  constructor(message = 'Firestore daily write quota exceeded') {
    super(message);
    this.name = 'FirestoreQuotaError';
  }
}

let firestoreQuotaExceeded = false;
let quotaExceededAt = 0;

function readPersistedQuotaUntil(): number {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(QUOTA_STORAGE_KEY);
      const val = raw ? Number(raw) : 0;
      return Number.isFinite(val) ? val : 0;
    }
  } catch {
    // Ignore storage errors
  }
  return 0;
}

function persistQuotaCooldown(cooldownMs = QUOTA_RETRY_COOLDOWN_MS): void {
  const until = Date.now() + cooldownMs;
  firestoreQuotaExceeded = true;
  quotaExceededAt = Date.now();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(QUOTA_STORAGE_KEY, String(until));
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Computes the timestamp (ms) of the next 00:00 America/Los_Angeles (Pacific Time),
 * which is when Google Cloud Firestore daily free-tier quotas reset.
 */
export function getNextFirestoreQuotaResetMs(nowMs = Date.now()): number {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = fmt.formatToParts(new Date(nowMs));
    const hh = Number(parts.find((p) => p.type === 'hour')?.value || '0') % 24;
    const mm = Number(parts.find((p) => p.type === 'minute')?.value || '0');
    const ss = Number(parts.find((p) => p.type === 'second')?.value || '0');
    const elapsedSecToday = hh * 3600 + mm * 60 + ss;
    const remainingSec = Math.max(60, 86_400 - elapsedSecToday);
    return nowMs + remainingSec * 1000;
  } catch {
    return nowMs + 60 * 60 * 1000;
  }
}

// Client-side bucket & media caches so writes only touch changed docs AND reads skip unchanged docs
const lastKnownBucketHashes = new Map<string, string>();
const lastLoadedManifestHashes = new Map<string, string>();
const lastKnownBucketData = new Map<string, any[]>();
let lastKnownBucketCounts: Partial<Record<BucketCollectionKey, number>> = {};
const knownMediaCache = new Map<string, string>();
const uploadedMediaIds = new Set<string>();

export function isFirestoreQuotaExceeded(): boolean {
  const persistedUntil = readPersistedQuotaUntil();
  if (persistedUntil > Date.now()) {
    firestoreQuotaExceeded = true;
    return true;
  }
  if (firestoreQuotaExceeded && Date.now() - quotaExceededAt > QUOTA_RETRY_COOLDOWN_MS) {
    firestoreQuotaExceeded = false;
  }
  return firestoreQuotaExceeded;
}

let lastWritableVerifiedAt = 0;

export function resetFirestoreQuotaFlag(): void {
  firestoreQuotaExceeded = false;
  quotaExceededAt = 0;
  lastWritableVerifiedAt = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(QUOTA_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function probeFirestoreRecovery(
  force = false
): Promise<{ writable: boolean; reason?: string; checkedAt?: number }> {
  if (typeof fetch !== 'undefined') {
    try {
      const res = await fetch(
        force ? '/api/firestore/write-status?force=1' : '/api/firestore/write-status',
        { cache: 'no-store' }
      );
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await res.json();
          if (data && data.writable === false) {
            lastWritableVerifiedAt = 0;
            if (data.reason === 'resource-exhausted') {
              persistQuotaCooldown();
            }
            return {
              writable: false,
              reason: data.reason || 'resource-exhausted',
              checkedAt: Number(data.checkedAt) || Date.now(),
            };
          }
          resetFirestoreQuotaFlag();
          lastWritableVerifiedAt = Date.now();
          return { writable: true, checkedAt: Number(data?.checkedAt) || Date.now() };
        }
      }
    } catch {
      // Fall through to direct SDK probe below
    }
  }

  // Fallback direct SDK probe when backend route is unavailable
  try {
    await withWriteTimeout(
      setDoc(doc(db, 'erp', '_quota_probe'), { ts: Date.now() }),
      'erp/_quota_probe'
    );
    resetFirestoreQuotaFlag();
    lastWritableVerifiedAt = Date.now();
    return { writable: true, checkedAt: Date.now() };
  } catch (err) {
    lastWritableVerifiedAt = 0;
    if (isQuotaExceededError(err)) {
      persistQuotaCooldown();
      return { writable: false, reason: 'resource-exhausted', checkedAt: Date.now() };
    }
    return { writable: false, reason: 'network-error', checkedAt: Date.now() };
  }
}

export async function checkFirestoreWritable(force = false): Promise<boolean> {
  if (!force && isFirestoreQuotaExceeded()) {
    return false;
  }
  if (!force && lastWritableVerifiedAt > 0 && Date.now() - lastWritableVerifiedAt < 60_000) {
    return true;
  }
  const result = await probeFirestoreRecovery(force);
  return result.writable;
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof FirestoreQuotaError) return true;
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('resource-exhausted') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded') ||
    msg.includes('daily write units') ||
    msg.includes('daily read units') ||
    msg.includes('firestore write timed out')
  );
}

function withWriteTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new FirestoreQuotaError(
          `Firestore write timed out (${label}) — likely quota backoff`
        )
      );
    }, FIRESTORE_WRITE_TIMEOUT_MS);

    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function writeFirestoreDoc(
  collection: FirestoreCollectionName,
  docId: string,
  data: Record<string, any>
): Promise<void> {
  if (typeof fetch !== 'undefined') {
    try {
      const res = await fetch('/api/firestore/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collection, docId, data }),
      });
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const json = await res.json();
          if (json?.ok) return;
          if (json?.quotaExceeded) {
            lastWritableVerifiedAt = 0;
            persistQuotaCooldown();
            throw new FirestoreQuotaError();
          }
          if (!json?.fallbackToSdk) {
            throw new Error(json?.error || `Firestore write failed for ${collection}/${docId}`);
          }
        }
      }
    } catch (err) {
      if (err instanceof FirestoreQuotaError || isQuotaExceededError(err)) {
        throw err;
      }
      // Fall back to SDK if /api/firestore/write is unavailable
    }
  }

  await withWriteTimeout(
    setDoc(doc(db, collection, docId), data),
    `${collection}/${docId}`
  );
}

async function deleteFirestoreDoc(
  collection: FirestoreCollectionName,
  docId: string
): Promise<void> {
  if (typeof fetch !== 'undefined') {
    try {
      const res = await fetch('/api/firestore/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collection, docId }),
      });
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const json = await res.json();
          if (json?.ok) return;
          if (json?.quotaExceeded) {
            lastWritableVerifiedAt = 0;
            persistQuotaCooldown();
            throw new FirestoreQuotaError();
          }
          if (!json?.fallbackToSdk) {
            throw new Error(json?.error || `Firestore delete failed for ${collection}/${docId}`);
          }
        }
      }
    } catch (err) {
      if (err instanceof FirestoreQuotaError || isQuotaExceededError(err)) {
        throw err;
      }
    }
  }

  await withWriteTimeout(
    deleteDoc(doc(db, collection, docId)),
    `delete ${collection}/${docId}`
  );
}

async function commitFirestoreBatch(
  writes: Array<{ collection: FirestoreCollectionName; docId: string; data: Record<string, any> }>,
  deletes: Array<{ collection: FirestoreCollectionName; docId: string }>,
  keepalive = false
): Promise<boolean> {
  if (typeof fetch === 'undefined') return false;
  const payloadStr = JSON.stringify({ writes, deletes });
  // Browsers reject fetch with keepalive: true when body > 64KB
  const useKeepalive = keepalive && payloadStr.length <= 60_000;
  try {
    const res = await fetch('/api/firestore/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payloadStr,
      ...(useKeepalive ? { keepalive: true } : {}),
    });
    if (!res.ok) {
      if (res.status === 429) {
        lastWritableVerifiedAt = 0;
        persistQuotaCooldown();
        throw new FirestoreQuotaError();
      }
      return false;
    }
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return false;
    const json = await res.json();
    if (json?.ok) {
      lastWritableVerifiedAt = Date.now();
      return true;
    }
    if (json?.quotaExceeded) {
      lastWritableVerifiedAt = 0;
      persistQuotaCooldown();
      throw new FirestoreQuotaError();
    }
    if (json?.fallbackToSdk) {
      return false;
    }
    throw new Error(json?.error || 'Firestore atomic commit failed');
  } catch (err) {
    if (err instanceof FirestoreQuotaError || isQuotaExceededError(err)) {
      throw err;
    }
    return false;
  }
}

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  if (isQuotaExceededError(error)) {
    persistQuotaCooldown();
    throw new FirestoreQuotaError(
      error instanceof Error ? error.message : String(error)
    );
  }

  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: null,
      email: null,
      emailVerified: null,
      isAnonymous: null,
      tenantId: null,
      providerInfo: [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function sanitize(obj: any): any {
  if (obj === undefined) return null;
  if (obj === null) return null;
  return JSON.parse(
    JSON.stringify(obj, (_key, val) => (val === undefined ? null : val))
  );
}

function hashString(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(36)}_${(h1 >>> 0).toString(36)}_${input.length}`;
}

/**
 * Purges all stale legacy dataset keys from localStorage and IndexedDB
 * ensuring the application relies strictly on server/Firestore sync.
 */
export function purgeLocalStorageDataset(): void {
  try {
    const keysToRemove = [
      'sc_items',
      'sc_requests',
      'sc_pos',
      'sc_receives',
      'sc_issued',
      'sc_users',
      'sc_last_updated',
      'sc_company_header',
      'sc_doc_headers',
      'sc_custom_col_headers',
      'sc_data_version',
    ];
    keysToRemove.forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {
        // Ignore
      }
    });

    if (typeof window !== 'undefined' && window.indexedDB) {
      try {
        window.indexedDB.deleteDatabase('SilverCityERP_DB');
      } catch {
        // Ignore
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

async function extractMediaValue(
  val: unknown,
  pendingMediaWrites: Map<string, string>
): Promise<any> {
  if (typeof val !== 'string') return val;
  if (val.startsWith(MEDIA_REF_PREFIX)) return val;
  if (!val.startsWith('data:') || val.length <= MEDIA_EXTRACT_MIN_CHARS) {
    return val;
  }

  let finalData = val;
  if (finalData.startsWith('data:image/') && finalData.length > MAX_MEDIA_DOC_CHARS) {
    finalData = await compressImageDataUrl(finalData, 380_000);
  }

  if (finalData.length > MAX_MEDIA_DOC_CHARS) {
    console.warn(
      `Skipping oversized non-image media (${finalData.length} chars) from Firestore sync to keep database within 1MB document limit.`
    );
    return '';
  }

  const mediaId = `m_${hashString(finalData)}`;
  knownMediaCache.set(mediaId, finalData);
  if (!uploadedMediaIds.has(mediaId)) {
    pendingMediaWrites.set(mediaId, finalData);
  }
  return `${MEDIA_REF_PREFIX}${mediaId}`;
}

async function extractMediaFromRows(
  rows: any[],
  pendingMediaWrites: Map<string, string>
): Promise<any[]> {
  const out: any[] = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || typeof row !== 'object') {
      out[i] = row;
      continue;
    }
    let cloned: any = null;
    for (const field of MEDIA_FIELDS) {
      const rawVal = row[field];
      if (
        typeof rawVal === 'string' &&
        rawVal.startsWith('data:') &&
        rawVal.length > MEDIA_EXTRACT_MIN_CHARS
      ) {
        const refVal = await extractMediaValue(rawVal, pendingMediaWrites);
        if (!cloned) cloned = { ...row };
        cloned[field] = refVal;
      }
    }
    if (Array.isArray(row.Attachments) && row.Attachments.length > 0) {
      let arrChanged = false;
      const nextAttachments = new Array(row.Attachments.length);
      for (let j = 0; j < row.Attachments.length; j++) {
        const att = row.Attachments[j];
        if (
          att &&
          typeof att === 'object' &&
          typeof att.data === 'string' &&
          att.data.startsWith('data:') &&
          att.data.length > MEDIA_EXTRACT_MIN_CHARS
        ) {
          const refVal = await extractMediaValue(att.data, pendingMediaWrites);
          nextAttachments[j] = { ...att, data: refVal };
          arrChanged = true;
        } else {
          nextAttachments[j] = att;
        }
      }
      if (arrChanged) {
        if (!cloned) cloned = { ...row };
        cloned.Attachments = nextAttachments;
      }
    }
    out[i] = cloned || row;
  }
  return out;
}

async function uploadPendingMedia(
  pendingMediaWrites: Map<string, string>,
  ts: number
): Promise<void> {
  if (pendingMediaWrites.size === 0) return;

  const entries = Array.from(pendingMediaWrites.entries());
  // Write in small pairs so each request stays well below HTTP & Firestore batch size limits
  for (let i = 0; i < entries.length; i += 2) {
    const batch = entries.slice(i, i + 2);
    const writes = batch.map(([mediaId, data]) => ({
      collection: 'erp_media' as FirestoreCollectionName,
      docId: mediaId,
      data: { data, updatedAt: ts },
    }));

    const committed = await commitFirestoreBatch(writes, [], false);
    if (!committed) {
      await Promise.all(
        batch.map(([mediaId, data]) =>
          writeFirestoreDoc('erp_media', mediaId, { data, updatedAt: ts })
        )
      );
    }
    batch.forEach(([mediaId]) => uploadedMediaIds.add(mediaId));
  }
}

async function fetchMediaDoc(mediaId: string): Promise<string | null> {
  const cached = knownMediaCache.get(mediaId);
  if (cached !== undefined) return cached;

  const mediaRef = doc(db, 'erp_media', mediaId);
  try {
    let snap = await getDoc(mediaRef);
    if (!snap.exists()) {
      snap = await getDocFromServer(mediaRef);
    }
    if (snap.exists()) {
      const data = snap.data()?.data;
      if (typeof data === 'string') {
        knownMediaCache.set(mediaId, data);
        uploadedMediaIds.add(mediaId);
        return data;
      }
    }
  } catch (err) {
    try {
      const snap = await getDocFromServer(mediaRef);
      if (snap.exists()) {
        const data = snap.data()?.data;
        if (typeof data === 'string') {
          knownMediaCache.set(mediaId, data);
          uploadedMediaIds.add(mediaId);
          return data;
        }
      }
    } catch {
      console.warn(`Failed to fetch erp_media/${mediaId}:`, err);
    }
  }
  return null;
}

async function hydrateMediaRefs(storeObj: any): Promise<any> {
  if (!storeObj || typeof storeObj !== 'object') return storeObj;

  const missingIds = new Set<string>();
  const collectRef = (val: unknown) => {
    if (typeof val === 'string' && val.startsWith(MEDIA_REF_PREFIX)) {
      const mediaId = val.slice(MEDIA_REF_PREFIX.length);
      if (mediaId && !knownMediaCache.has(mediaId)) {
        missingIds.add(mediaId);
      }
    }
  };

  for (const col of BUCKET_COLLECTIONS) {
    const arr = storeObj[col];
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i++) {
      const row = arr[i];
      if (!row || typeof row !== 'object') continue;
      for (const field of MEDIA_FIELDS) {
        collectRef(row[field]);
      }
      if (Array.isArray(row.Attachments)) {
        for (let j = 0; j < row.Attachments.length; j++) {
          collectRef(row.Attachments[j]?.data);
        }
      }
    }
  }
  if (storeObj.companyHeader && typeof storeObj.companyHeader === 'object') {
    collectRef(storeObj.companyHeader.logoUrl);
  }

  if (missingIds.size > 0) {
    const ids = Array.from(missingIds);
    const CONCURRENCY = 8;
    for (let i = 0; i < ids.length; i += CONCURRENCY) {
      await Promise.all(ids.slice(i, i + CONCURRENCY).map(fetchMediaDoc));
    }
  }

  const resolveRef = (val: unknown): any => {
    if (typeof val === 'string' && val.startsWith(MEDIA_REF_PREFIX)) {
      const mediaId = val.slice(MEDIA_REF_PREFIX.length);
      return knownMediaCache.get(mediaId) ?? '';
    }
    return val;
  };

  const hydratedStore = { ...storeObj };
  for (const col of BUCKET_COLLECTIONS) {
    const arr = hydratedStore[col];
    if (!Array.isArray(arr)) continue;
    let changed = false;
    const mapped = arr.map((row: any) => {
      if (!row || typeof row !== 'object') return row;
      let cloned: any = null;
      for (const field of MEDIA_FIELDS) {
        const val = row[field];
        if (typeof val === 'string' && val.startsWith(MEDIA_REF_PREFIX)) {
          if (!cloned) cloned = { ...row };
          cloned[field] = resolveRef(val);
          changed = true;
        }
      }
      if (Array.isArray(row.Attachments) && row.Attachments.length > 0) {
        let attChanged = false;
        const nextAttachments = row.Attachments.map((att: any) => {
          if (
            att &&
            typeof att === 'object' &&
            typeof att.data === 'string' &&
            att.data.startsWith(MEDIA_REF_PREFIX)
          ) {
            attChanged = true;
            return { ...att, data: resolveRef(att.data) };
          }
          return att;
        });
        if (attChanged) {
          if (!cloned) cloned = { ...row };
          cloned.Attachments = nextAttachments;
          changed = true;
        }
      }
      return cloned || row;
    });
    if (changed) {
      hydratedStore[col] = mapped;
    }
  }

  if (
    hydratedStore.companyHeader &&
    typeof hydratedStore.companyHeader === 'object' &&
    typeof hydratedStore.companyHeader.logoUrl === 'string' &&
    hydratedStore.companyHeader.logoUrl.startsWith(MEDIA_REF_PREFIX)
  ) {
    hydratedStore.companyHeader = {
      ...hydratedStore.companyHeader,
      logoUrl: resolveRef(hydratedStore.companyHeader.logoUrl),
    };
  }

  return hydratedStore;
}

/**
 * Direct write to Firebase Firestore using small diffed buckets (bucketed_v1) + erp_media docs.
 * Offloads inline photos/attachments into erp_media so buckets stay ~10-25 KB and sync reliably to all devices.
 */
export async function saveChunkedFirestore(
  storeObj: any,
  options?: { keepalive?: boolean }
): Promise<void> {
  if (isFirestoreQuotaExceeded()) {
    throw new FirestoreQuotaError();
  }

  const nextBucketCounts: Record<BucketCollectionKey, number> = {
    items: 0,
    requests: 0,
    receives: 0,
    issued: 0,
    pos: 0,
  };
  const nextBucketHashes: Record<string, string> = {};
  const pendingWrites: Array<{ key: string; col: BucketCollectionKey; idx: number; rows: any[]; hash: string }> = [];
  const pendingDeletes: string[] = [];
  const pendingMediaWrites = new Map<string, string>();

  for (const col of BUCKET_COLLECTIONS) {
    const rawArr = Array.isArray(storeObj[col]) ? storeObj[col] : [];
    const sanitizedRows = sanitize(rawArr) || [];
    const rows = await extractMediaFromRows(sanitizedRows, pendingMediaWrites);
    const size = BUCKET_SIZES[col];
    const count = Math.ceil(rows.length / size);
    nextBucketCounts[col] = count;

    for (let idx = 0; idx < count; idx++) {
      const slice = rows.slice(idx * size, (idx + 1) * size);
      const key = `${col}_${idx}`;
      const hash = hashString(JSON.stringify(slice));
      nextBucketHashes[key] = hash;

      if (lastKnownBucketHashes.get(key) !== hash) {
        pendingWrites.push({ key, col, idx, rows: slice, hash });
      }
    }

    const prevCount = lastKnownBucketCounts[col] || 0;
    for (let idx = count; idx < prevCount; idx++) {
      pendingDeletes.push(`${col}_${idx}`);
    }
  }

  const sanitizedCompanyHeader = sanitize(storeObj.companyHeader || {});
  if (
    sanitizedCompanyHeader &&
    typeof sanitizedCompanyHeader === 'object' &&
    typeof sanitizedCompanyHeader.logoUrl === 'string' &&
    sanitizedCompanyHeader.logoUrl.startsWith('data:') &&
    sanitizedCompanyHeader.logoUrl.length > MEDIA_EXTRACT_MIN_CHARS
  ) {
    sanitizedCompanyHeader.logoUrl = await extractMediaValue(
      sanitizedCompanyHeader.logoUrl,
      pendingMediaWrites
    );
  }

  const itemCount = Array.isArray(storeObj.items) ? storeObj.items.length : 0;
  const ts = storeObj.lastUpdated || Date.now();

  // Upload any new/changed media docs FIRST so other devices always find erp_media/{id} as soon as main_store updates
  if (pendingMediaWrites.size > 0) {
    try {
      await uploadPendingMedia(pendingMediaWrites, ts);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'erp_media');
    }
  }

  // Compact manifest in erp/main_store
  const mainManifest = sanitize({
    storageMode: 'bucketed_v1',
    bucketCounts: nextBucketCounts,
    bucketHashes: nextBucketHashes,
    itemCount,
    users: sanitize(storeObj.users || []),
    suppliers: sanitize(storeObj.suppliers || []),
    shipDestinations: sanitize(storeObj.shipDestinations || []),
    requestComments: sanitize(Array.isArray(storeObj.requestComments) ? storeObj.requestComments.slice(-500) : []),
    notifications: sanitize(Array.isArray(storeObj.notifications) ? storeObj.notifications.slice(-300) : []),
    companyHeader: sanitizedCompanyHeader,
    savedDocHeaders: sanitize(storeObj.savedDocHeaders || {}),
    customColHeaders: sanitize(storeObj.customColHeaders || {}),
    dataVersion: storeObj.dataVersion,
    clientWriteId: storeObj.clientWriteId || null,
    lastUpdated: ts,
  });

  const commitWrites: Array<{ collection: FirestoreCollectionName; docId: string; data: Record<string, any> }> =
    pendingWrites.map((b) => ({
      collection: 'erp_buckets',
      docId: b.key,
      data: {
        collection: b.col,
        bucketIndex: b.idx,
        hash: b.hash,
        rowsJson: JSON.stringify(b.rows),
        updatedAt: ts,
      },
    }));
  commitWrites.push({
    collection: 'erp',
    docId: 'main_store',
    data: mainManifest,
  });

  const commitDeletes: Array<{ collection: FirestoreCollectionName; docId: string }> =
    pendingDeletes.map((key) => ({
      collection: 'erp_buckets',
      docId: key,
    }));

  // 1. Preferred path: atomic single-request Firestore REST :commit (all buckets + manifest succeed or fail together)
  try {
    const committed = await commitFirestoreBatch(
      commitWrites,
      commitDeletes,
      Boolean(options?.keepalive)
    );
    if (committed) {
      pendingWrites.forEach((b) => {
        lastKnownBucketHashes.set(b.key, b.hash);
        lastLoadedManifestHashes.set(b.key, b.hash);
        lastKnownBucketData.set(b.key, b.rows);
      });
      pendingDeletes.forEach((key) => {
        lastKnownBucketHashes.delete(key);
        lastLoadedManifestHashes.delete(key);
        lastKnownBucketData.delete(key);
      });
      lastKnownBucketCounts = { ...nextBucketCounts };
      resetFirestoreQuotaFlag();
      return;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'erp/main_store');
  }

  // 2. Fallback path if /api/firestore/commit is unavailable (e.g. client-only host without backend)
  const canWrite = await checkFirestoreWritable();
  if (!canWrite) {
    throw new FirestoreQuotaError();
  }

  if (pendingWrites.length > 0) {
    try {
      const writeOneBucket = (b: typeof pendingWrites[number]) =>
        writeFirestoreDoc('erp_buckets', b.key, {
          collection: b.col,
          bucketIndex: b.idx,
          hash: b.hash,
          rowsJson: JSON.stringify(b.rows),
          updatedAt: ts,
        });

      for (let i = 0; i < pendingWrites.length; i += 2) {
        const pair = pendingWrites.slice(i, i + 2);
        await Promise.all(pair.map(writeOneBucket));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'erp_buckets');
    }
  }

  if (pendingDeletes.length > 0) {
    try {
      await Promise.all(
        pendingDeletes.map((key) => deleteFirestoreDoc('erp_buckets', key))
      );
    } catch (cleanErr) {
      if (isQuotaExceededError(cleanErr)) {
        handleFirestoreError(cleanErr, OperationType.DELETE, 'erp_buckets');
      }
      console.warn('Firestore bucket cleanup info:', cleanErr);
    }
  }

  try {
    await writeFirestoreDoc('erp', 'main_store', mainManifest);
    pendingWrites.forEach((b) => {
      lastKnownBucketHashes.set(b.key, b.hash);
      lastLoadedManifestHashes.set(b.key, b.hash);
      lastKnownBucketData.set(b.key, b.rows);
    });
    pendingDeletes.forEach((key) => {
      lastKnownBucketHashes.delete(key);
      lastLoadedManifestHashes.delete(key);
      lastKnownBucketData.delete(key);
    });
    lastKnownBucketCounts = { ...nextBucketCounts };
    resetFirestoreQuotaFlag();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'erp/main_store');
  }
}

/**
 * Loads the full store from Firebase Firestore (supports both bucketed_v1 and legacy chunked format).
 * Always reads changed docs via getDocFromServer so other devices never read stale local cache,
 * and transparently hydrates __media__ references from erp_media.
 */
export async function loadChunkedFirestore(mainData: any): Promise<any> {
  if (!mainData) return null;

  try {
    const resultStore = { ...mainData };

    if (mainData.storageMode === 'bucketed_v1' && mainData.bucketCounts) {
      const bucketCounts = mainData.bucketCounts as Record<BucketCollectionKey, number>;
      const bucketHashes = (mainData.bucketHashes || {}) as Record<string, string>;

      await Promise.all(
        BUCKET_COLLECTIONS.map(async (col) => {
          const count = Number(bucketCounts[col]) || 0;
          const bucketPromises: Array<Promise<any[]>> = [];

          for (let idx = 0; idx < count; idx++) {
            const key = `${col}_${idx}`;
            const expectedHash = bucketHashes[key];

            if (
              expectedHash &&
              lastLoadedManifestHashes.get(key) === expectedHash &&
              lastKnownBucketData.has(key)
            ) {
              bucketPromises.push(Promise.resolve(lastKnownBucketData.get(key)!));
            } else {
              const bucketRef = doc(db, 'erp_buckets', key);
              bucketPromises.push(
                getDocFromServer(bucketRef)
                  .catch(() => getDoc(bucketRef))
                  .then((snap) => {
                    if (!snap.exists()) return [];
                    const data = snap.data();
                    let rows: any[] = [];
                    if (typeof data?.rowsJson === 'string') {
                      try {
                        const parsed = JSON.parse(data.rowsJson);
                        if (Array.isArray(parsed)) rows = parsed;
                      } catch {
                        rows = [];
                      }
                    } else if (Array.isArray(data?.rows)) {
                      rows = data.rows;
                    }
                    const actualHash = hashString(JSON.stringify(sanitize(rows)));
                    lastKnownBucketHashes.set(key, actualHash);
                    lastLoadedManifestHashes.set(key, expectedHash || actualHash);
                    lastKnownBucketData.set(key, rows);
                    return rows;
                  })
              );
            }
          }

          const bucketSlices = await Promise.all(bucketPromises);
          resultStore[col] = bucketSlices.flat();
          lastKnownBucketCounts[col] = count;
        })
      );

      return await hydrateMediaRefs(resultStore);
    }

    // Legacy format compatibility (erp_chunks/chunk_* + inline arrays in erp/main_store)
    if (typeof mainData.chunkCount === 'number' && mainData.chunkCount >= 0) {
      const chunkPromises = [];
      for (let i = 0; i < mainData.chunkCount; i++) {
        const chunkRef = doc(db, 'erp_chunks', `chunk_${i}`);
        chunkPromises.push(
          getDocFromServer(chunkRef).catch(() => getDoc(chunkRef))
        );
      }
      const snaps = await Promise.all(chunkPromises);
      const combinedItems: any[] = [];
      snaps.forEach((snap) => {
        if (snap.exists()) {
          const data = snap.data();
          if (Array.isArray(data.items)) {
            combinedItems.push(...data.items);
          }
        }
      });
      resultStore.items = combinedItems;
    } else if (!Array.isArray(mainData.items)) {
      resultStore.items = [];
    }

    return await hydrateMediaRefs(resultStore);
  } catch (err: any) {
    console.error('Error loading Firestore data:', err);
    return mainData;
  }
}

/**
 * Direct fetch of the entire store from Firebase Firestore.
 * Uses getDocFromServer on initial boot to validate live connectivity.
 */
export async function fetchFullStoreFromFirestore(): Promise<any | null> {
  try {
    let mainSnap;
    try {
      mainSnap = await getDocFromServer(doc(db, 'erp', 'main_store'));
    } catch (serverErr: any) {
      if (isQuotaExceededError(serverErr)) {
        persistQuotaCooldown();
        throw new FirestoreQuotaError(
          serverErr instanceof Error ? serverErr.message : String(serverErr)
        );
      }
      if (
        serverErr instanceof Error &&
        serverErr.message.includes('the client is offline')
      ) {
        console.error('Please check your Firebase configuration.');
      }
      mainSnap = await getDoc(doc(db, 'erp', 'main_store'));
    }
    if (!mainSnap.exists()) return null;
    const rawData = mainSnap.data();
    return await loadChunkedFirestore(rawData);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      persistQuotaCooldown();
      throw new FirestoreQuotaError(err instanceof Error ? err.message : String(err));
    }
    console.warn('Failed to fetch full store from Firestore:', err);
    return null;
  }
}

export { LEGACY_CHUNK_SIZE };

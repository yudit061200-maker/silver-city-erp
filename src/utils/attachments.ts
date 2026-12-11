import { AttachmentItem, RecordRow } from '../types';
import { processFileUpload } from './fileUpload';

export const createAttachmentItem = (data: string, name: string): AttachmentItem => {
  const now = new Date();
  const uploadedAt = now.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: name || 'Lampiran Dokumen',
    data,
    uploadedAt,
  };
};

/**
 * Extracts normalized multi-attachment array from any RecordRow,
 * maintaining full backward compatibility with legacy single Attachment / AttachmentName fields.
 */
export const getRowAttachments = (row?: RecordRow | null): AttachmentItem[] => {
  if (!row || typeof row !== 'object') return [];

  if (Array.isArray(row.Attachments)) {
    const normalized: AttachmentItem[] = [];
    for (let i = 0; i < row.Attachments.length; i++) {
      const item = row.Attachments[i];
      if (!item || typeof item !== 'object') continue;
      const data = typeof item.data === 'string' ? item.data.trim() : '';
      if (!data) continue;
      normalized.push({
        id: typeof item.id === 'string' && item.id ? item.id : `att_${i}_${data.length}`,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `Lampiran ${i + 1}`,
        data,
        uploadedAt: typeof item.uploadedAt === 'string' ? item.uploadedAt : undefined,
      });
    }
    if (normalized.length > 0) return normalized;
  }

  const legacyData = typeof row.Attachment === 'string' ? row.Attachment.trim() : '';
  if (legacyData) {
    const legacyName =
      typeof row.AttachmentName === 'string' && row.AttachmentName.trim()
        ? row.AttachmentName.trim()
        : 'Dokumen Lampiran';
    return [
      {
        id: `legacy_${legacyName}_${legacyData.length}`,
        name: legacyName,
        data: legacyData,
      },
    ];
  }

  return [];
};

/**
 * Collects all unique attachments uploaded across rows belonging to the same document (e.g., a Material Request).
 */
export const getRequestAttachments = (rows: RecordRow[]): AttachmentItem[] => {
  const seenKeys = new Set<string>();
  const result: AttachmentItem[] = [];

  (rows || []).forEach((row) => {
    const rowAtts = getRowAttachments(row);
    rowAtts.forEach((att) => {
      const dedupeKey = `${att.id}::${att.name.toLowerCase()}::${att.data.length}`;
      const contentKey = `${att.name.toLowerCase()}::${att.data.slice(0, 64)}::${att.data.length}`;
      if (seenKeys.has(dedupeKey) || seenKeys.has(contentKey)) return;
      seenKeys.add(dedupeKey);
      seenKeys.add(contentKey);
      result.push(att);
    });
  });

  return result;
};

/**
 * Builds canonical attachment fields for a RecordRow so both multi-attachment (`Attachments`)
 * and legacy single-attachment (`Attachment`, `AttachmentName`) fields stay in sync.
 */
export const buildAttachmentFields = (
  list: AttachmentItem[]
): { Attachments: AttachmentItem[]; Attachment: string; AttachmentName: string } => {
  const clean: AttachmentItem[] = (Array.isArray(list) ? list : [])
    .filter((item) => item && typeof item.data === 'string' && item.data.trim().length > 0)
    .map((item, idx) => ({
      id: item.id || `att_${Date.now()}_${idx}`,
      name: item.name?.trim() || `Lampiran ${idx + 1}`,
      data: item.data,
      ...(item.uploadedAt ? { uploadedAt: item.uploadedAt } : {}),
    }));

  return {
    Attachments: clean,
    Attachment: clean[0]?.data || '',
    AttachmentName: clean[0]?.name || '',
  };
};

export const areAttachmentListsEqual = (a: AttachmentItem[], b: AttachmentItem[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].name !== b[i].name || a[i].data !== b[i].data) {
      return false;
    }
  }
  return true;
};

export const isImageAttachment = (item?: { data?: string; name?: string } | null): boolean => {
  if (!item) return false;
  const data = String(item.data || '');
  const name = String(item.name || '');
  return (
    data.startsWith('data:image/') ||
    /\.(jpe?g|png|gif|webp|bmp|svg)$/i.test(data) ||
    /\.(jpe?g|png|gif|webp|bmp|svg)$/i.test(name)
  );
};

export const isPdfAttachment = (item?: { data?: string; name?: string } | null): boolean => {
  if (!item) return false;
  const data = String(item.data || '');
  const name = String(item.name || '');
  return data.startsWith('data:application/pdf') || /\.pdf$/i.test(name);
};

export const getAttachmentFileMeta = (item?: { data?: string; name?: string } | null): {
  icon: string;
  colorClass: string;
  badgeClass: string;
  label: string;
} => {
  if (isImageAttachment(item)) {
    return {
      icon: 'fa-image',
      colorClass: 'text-emerald-600 dark:text-emerald-400',
      badgeClass: 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300',
      label: 'Gambar',
    };
  }
  if (isPdfAttachment(item)) {
    return {
      icon: 'fa-file-pdf',
      colorClass: 'text-rose-600 dark:text-rose-400',
      badgeClass: 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300',
      label: 'PDF',
    };
  }
  const name = String(item?.name || '').toLowerCase();
  if (/\.(xlsx?|csv)$/i.test(name)) {
    return {
      icon: 'fa-file-excel',
      colorClass: 'text-emerald-600 dark:text-emerald-400',
      badgeClass: 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300',
      label: 'Excel',
    };
  }
  if (/\.(docx?|rtf)$/i.test(name)) {
    return {
      icon: 'fa-file-word',
      colorClass: 'text-blue-600 dark:text-blue-400',
      badgeClass: 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300',
      label: 'Word',
    };
  }
  if (/\.(zip|rar|7z)$/i.test(name)) {
    return {
      icon: 'fa-file-zipper',
      colorClass: 'text-amber-600 dark:text-amber-400',
      badgeClass: 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300',
      label: 'Arsip',
    };
  }
  return {
    icon: 'fa-file-lines',
    colorClass: 'text-indigo-600 dark:text-indigo-400',
    badgeClass: 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300',
    label: 'Dokumen',
  };
};

/**
 * Processes one or multiple files through compression/validation and returns newly created AttachmentItems.
 */
export const processMultipleFileUploads = (
  files: FileList | File[],
  onComplete: (added: AttachmentItem[], errors: string[]) => void
) => {
  const fileArr = Array.from(files || []);
  if (fileArr.length === 0) {
    onComplete([], []);
    return;
  }

  const results: Array<{ idx: number; item: AttachmentItem }> = [];
  const errors: string[] = [];
  let finished = 0;

  const checkDone = () => {
    finished += 1;
    if (finished === fileArr.length) {
      results.sort((a, b) => a.idx - b.idx);
      onComplete(
        results.map((r) => r.item),
        errors
      );
    }
  };

  fileArr.forEach((file, idx) => {
    processFileUpload(
      file,
      (data, fileName) => {
        results.push({ idx, item: createAttachmentItem(data, fileName) });
        checkDone();
      },
      (err) => {
        errors.push(`${file.name}: ${err}`);
        checkDone();
      }
    );
  });
};

/**
 * Converts a data: URI to a Blob URL for reliable inline PDF previews and downloads inside sandboxed iframes.
 */
export const dataUriToBlobUrl = (dataUri: string): string | null => {
  try {
    if (!dataUri.startsWith('data:')) return null;
    const commaIdx = dataUri.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUri.slice(5, commaIdx);
    const body = dataUri.slice(commaIdx + 1);
    const isBase64 = header.includes(';base64');
    const mime = header.split(';')[0] || 'application/octet-stream';

    if (isBase64) {
      const binaryStr = atob(body);
      const len = binaryStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      return URL.createObjectURL(new Blob([bytes], { type: mime }));
    }

    return URL.createObjectURL(new Blob([decodeURIComponent(body)], { type: mime }));
  } catch {
    return null;
  }
};

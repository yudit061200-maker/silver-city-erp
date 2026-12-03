const MAX_IMAGE_INPUT_BYTES = 20 * 1024 * 1024; // 20MB raw camera image accepted, auto-compressed
const MAX_IMAGE_DATA_URI_CHARS = 380_000; // ~285KB binary: fast sync & safely under Firestore 1MB limit
const MAX_ATTACHMENT_RAW_BYTES = 680 * 1024; // ~910KB base64: safely under Firestore 1MB limit

/**
 * Compresses any data:image/* string using Canvas so it stays crisp while fitting safely
 * inside a Firestore media document (<= MAX_IMAGE_DATA_URI_CHARS).
 */
export const compressImageDataUrl = (
  src: string,
  maxChars: number = MAX_IMAGE_DATA_URI_CHARS
): Promise<string> => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof document === 'undefined' || !src.startsWith('data:image/')) {
      resolve(src);
      return;
    }

    const img = new Image();
    img.onload = () => {
      try {
        const attempts: Array<{ maxDim: number; quality: number }> = [
          { maxDim: 900, quality: 0.78 },
          { maxDim: 800, quality: 0.65 },
          { maxDim: 680, quality: 0.55 },
          { maxDim: 540, quality: 0.45 },
          { maxDim: 420, quality: 0.38 },
        ];

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }

        let bestResult = src;
        for (const { maxDim, quality } of attempts) {
          let width = img.width || maxDim;
          let height = img.height || maxDim;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.max(1, Math.round((height * maxDim) / width));
              width = maxDim;
            } else {
              width = Math.max(1, Math.round((width * maxDim) / height));
              height = maxDim;
            }
          }

          canvas.width = width;
          canvas.height = height;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          const compressed = canvas.toDataURL('image/jpeg', quality);
          bestResult = compressed;
          if (compressed.length <= maxChars) {
            resolve(compressed);
            return;
          }
        }

        resolve(bestResult);
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
};

export const processFileUpload = (
  file: File,
  onSuccess: (result: string, name: string) => void,
  onError?: (err: string) => void
) => {
  const isImage =
    file.type.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name);

  if (isImage) {
    if (file.size > MAX_IMAGE_INPUT_BYTES) {
      const msg = 'Ukuran file gambar terlalu besar (maksimal 20MB). Silakan pilih gambar yang lebih kecil.';
      if (onError) onError(msg);
      return;
    }

    const reader = new FileReader();
    reader.onload = async (ev) => {
      const src = ev.target?.result as string;
      if (!src) return;
      const compressed = await compressImageDataUrl(src, MAX_IMAGE_DATA_URI_CHARS);
      onSuccess(compressed, file.name);
    };
    reader.onerror = () => {
      const msg = 'Gagal membaca file gambar. Silakan coba lagi.';
      if (onError) onError(msg);
    };
    reader.readAsDataURL(file);
    return;
  }

  // Non-image documents (PDF, Word, Excel, ZIP, etc.)
  if (file.size > MAX_ATTACHMENT_RAW_BYTES) {
    const msg =
      'Ukuran file lampiran terlalu besar untuk sinkronisasi antar perangkat (maksimal 680KB untuk PDF/dokumen). Kompres file atau upload sebagai foto.';
    if (onError) onError(msg);
    return;
  }

  const reader = new FileReader();
  reader.onload = (ev) => {
    const result = ev.target?.result as string;
    if (result) {
      onSuccess(result, file.name);
    }
  };
  reader.onerror = () => {
    const msg = 'Gagal membaca file. Silakan coba lagi.';
    if (onError) onError(msg);
  };
  reader.readAsDataURL(file);
};

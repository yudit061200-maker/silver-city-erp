import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AttachmentItem } from '../types';
import {
  dataUriToBlobUrl,
  getAttachmentFileMeta,
  isImageAttachment,
  isPdfAttachment,
  processMultipleFileUploads,
} from '../utils/attachments';

interface AttachmentsModalProps {
  title: string;
  subtitle?: string;
  attachments: AttachmentItem[];
  canEdit?: boolean;
  initialSelectedId?: string | null;
  initialSinglePreview?: boolean;
  onClose: () => void;
  onUpdateAttachments?: (next: AttachmentItem[], actionMessage?: string) => void;
  onError?: (message: string) => void;
}

export const AttachmentsModal: React.FC<AttachmentsModalProps> = ({
  title,
  subtitle,
  attachments,
  canEdit = false,
  initialSelectedId = null,
  initialSinglePreview = false,
  onClose,
  onUpdateAttachments,
  onError,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (initialSelectedId && attachments.some((a) => a.id === initialSelectedId)) {
      return initialSelectedId;
    }
    return attachments[0]?.id ?? null;
  });
  const [singlePreviewMode, setSinglePreviewMode] = useState<boolean>(initialSinglePreview);
  const [pendingDelete, setPendingDelete] = useState<AttachmentItem | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isZoomedImage, setIsZoomedImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync selection if initialSelectedId prop changes
  useEffect(() => {
    if (initialSelectedId && attachments.some((a) => a.id === initialSelectedId)) {
      setSelectedId(initialSelectedId);
    }
  }, [initialSelectedId, attachments]);

  // Keep selectedId valid whenever attachments array changes
  useEffect(() => {
    if (attachments.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !attachments.some((a) => a.id === selectedId)) {
      setSelectedId(attachments[0].id);
    }
  }, [attachments, selectedId]);

  const selectedIndex = useMemo(() => {
    if (!selectedId) return -1;
    return attachments.findIndex((a) => a.id === selectedId);
  }, [attachments, selectedId]);

  const activeAttachment = selectedIndex >= 0 ? attachments[selectedIndex] : attachments[0] || null;

  // Create a Blob URL for active attachment (used for inline PDF iframe preview & safe download)
  const activeBlobUrl = useMemo(() => {
    if (!activeAttachment?.data) return null;
    if (activeAttachment.data.startsWith('data:')) {
      return dataUriToBlobUrl(activeAttachment.data);
    }
    return activeAttachment.data;
  }, [activeAttachment?.data]);

  useEffect(() => {
    return () => {
      if (activeBlobUrl && activeBlobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(activeBlobUrl);
      }
    };
  }, [activeBlobUrl]);

  // Keyboard shortcuts (Escape / ArrowLeft / ArrowRight)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingDelete) {
          setPendingDelete(null);
        } else if (isZoomedImage) {
          setIsZoomedImage(false);
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowRight' && attachments.length > 1 && !pendingDelete) {
        const nextIdx = (Math.max(0, selectedIndex) + 1) % attachments.length;
        setSelectedId(attachments[nextIdx].id);
      } else if (e.key === 'ArrowLeft' && attachments.length > 1 && !pendingDelete) {
        const prevIdx = (Math.max(0, selectedIndex) - 1 + attachments.length) % attachments.length;
        setSelectedId(attachments[prevIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attachments, selectedIndex, pendingDelete, isZoomedImage, onClose]);

  const handleFilesSelected = (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0 || !canEdit || !onUpdateAttachments) return;
    setIsUploading(true);
    processMultipleFileUploads(fileList, (added, errors) => {
      setIsUploading(false);
      if (errors.length > 0 && onError) {
        onError(errors[0]);
      }
      if (added.length > 0) {
        const next = [...attachments, ...added];
        onUpdateAttachments(
          next,
          added.length === 1
            ? `Lampiran "${added[0].name}" berhasil ditambahkan`
            : `${added.length} lampiran berhasil ditambahkan`
        );
        setSelectedId(added[added.length - 1].id);
      }
    });
  };

  const handleDownloadAttachment = (att: AttachmentItem) => {
    try {
      const isData = att.data.startsWith('data:');
      const href = isData ? dataUriToBlobUrl(att.data) || att.data : att.data;
      const a = document.createElement('a');
      a.href = href;
      a.download = att.name || 'Attachment';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (href.startsWith('blob:')) {
        setTimeout(() => URL.revokeObjectURL(href), 2000);
      }
    } catch {
      if (onError) onError('Gagal mengunduh file lampiran.');
    }
  };

  const handleConfirmDelete = () => {
    if (!pendingDelete || !onUpdateAttachments) return;
    const target = pendingDelete;
    const next = attachments.filter((a) => a.id !== target.id);
    setPendingDelete(null);
    onUpdateAttachments(next, `Lampiran "${target.name}" berhasil dihapus`);
  };

  const activeIsImage = isImageAttachment(activeAttachment);
  const activeIsPdf = isPdfAttachment(activeAttachment);
  const activeMeta = getAttachmentFileMeta(activeAttachment);

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-55"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (!canEdit) return;
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          if (!canEdit) return;
          e.preventDefault();
          setIsDragOver(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleFilesSelected(e.dataTransfer.files);
          }
        }}
        className={`bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-5xl w-full overflow-hidden border transition flex flex-col max-h-[92vh] ${
          isDragOver
            ? 'border-amber-400 ring-4 ring-amber-400/30'
            : 'border-slate-200 dark:border-slate-800'
        }`}
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black text-base shrink-0 shadow-xs">
              <i className="fa-solid fa-paperclip"></i>
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-white truncate">
                  {title}
                </h3>
                <span className="px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-extrabold text-amber-400 shrink-0">
                  {attachments.length} Lampiran
                </span>
              </div>
              {subtitle && (
                <p className="text-[11px] text-slate-300 font-medium truncate mt-0.5">{subtitle}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {attachments.length > 1 && (
              <button
                type="button"
                onClick={() => setSinglePreviewMode((prev) => !prev)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-slate-700"
                title={singlePreviewMode ? 'Tampilkan daftar semua lampiran' : 'Fokus tampilan penuh lampiran ini'}
              >
                <i className={`fa-solid ${singlePreviewMode ? 'fa-list' : 'fa-expand'} text-amber-400`}></i>
                <span className="hidden sm:inline">
                  {singlePreviewMode ? `Semua Lampiran (${attachments.length})` : 'Fokus Preview'}
                </span>
              </button>
            )}
            {canEdit && onUpdateAttachments && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z"
                  className="hidden"
                  onChange={(e) => {
                    handleFilesSelected(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-500 disabled:opacity-60 text-slate-950 text-xs font-extrabold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <i className={`fa-solid ${isUploading ? 'fa-spinner fa-spin' : 'fa-cloud-arrow-up'}`}></i>
                  <span className="hidden sm:inline">
                    {isUploading ? 'Mengupload...' : 'Tambah Lampiran'}
                  </span>
                  <span className="sm:hidden">{isUploading ? '...' : 'Tambah'}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white text-2xl font-light cursor-pointer px-2 leading-none"
              aria-label="Tutup popup lampiran"
            >
              &times;
            </button>
          </div>
        </div>

        {/* Body */}
        {attachments.length === 0 ? (
          <div className="p-8 sm:p-12 flex flex-col items-center justify-center text-center bg-slate-50/50 dark:bg-slate-950/30 flex-grow">
            <div className="w-16 h-16 rounded-3xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center text-2xl mb-4 border border-slate-200 dark:border-slate-700">
              <i className="fa-regular fa-folder-open"></i>
            </div>
            <p className="text-sm font-extrabold text-slate-800 dark:text-slate-100">
              Belum ada lampiran yang diupload
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
              {canEdit
                ? 'Klik tombol di bawah atau tarik & lepas beberapa file (Foto, PDF, Excel, Word) sekaligus ke area ini.'
                : 'Dokumen ini belum memiliki file lampiran.'}
            </p>
            {canEdit && onUpdateAttachments && (
              <button
                type="button"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 px-5 py-2.5 rounded-2xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-extrabold transition flex items-center gap-2 cursor-pointer shadow-sm"
              >
                <i className={`fa-solid ${isUploading ? 'fa-spinner fa-spin' : 'fa-upload'}`}></i>
                <span>Pilih Beberapa File Lampiran</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 flex-grow min-h-0 overflow-hidden">
            {/* Left Sidebar: All Uploaded Attachments List */}
            {!singlePreviewMode && (
            <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col max-h-56 lg:max-h-none overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0">
                <span>Daftar Lampiran ({attachments.length})</span>
                {canEdit && (
                  <span className="text-[10px] font-semibold normal-case text-slate-400">
                    Bisa upload banyak
                  </span>
                )}
              </div>

              <div className="p-2.5 space-y-2 overflow-y-auto flex-grow">
                {attachments.map((att, idx) => {
                  const isActive = activeAttachment?.id === att.id;
                  const img = isImageAttachment(att);
                  const meta = getAttachmentFileMeta(att);

                  return (
                    <div
                      key={att.id}
                      onClick={() => setSelectedId(att.id)}
                      className={`group rounded-2xl p-2.5 border transition cursor-pointer flex items-center gap-2.5 ${
                        isActive
                          ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-400 dark:border-amber-600 shadow-xs'
                          : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="relative shrink-0">
                        {img ? (
                          <img
                            src={att.data}
                            alt={att.name}
                            className="w-11 h-11 object-cover rounded-xl border border-slate-200 dark:border-slate-700"
                          />
                        ) : (
                          <div
                            className={`w-11 h-11 rounded-xl border flex items-center justify-center text-base ${meta.badgeClass}`}
                          >
                            <i className={`fa-solid ${meta.icon}`}></i>
                          </div>
                        )}
                        <span className="absolute -top-1.5 -left-1.5 w-5 h-5 rounded-full bg-slate-900 dark:bg-slate-700 text-white text-[9px] font-black flex items-center justify-center border border-white dark:border-slate-900">
                          {idx + 1}
                        </span>
                      </div>

                      <div className="min-w-0 flex-grow">
                        <p
                          className="text-xs font-extrabold text-slate-800 dark:text-slate-100 truncate"
                          title={att.name}
                        >
                          {att.name}
                        </p>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 font-semibold">
                          <span className={`font-extrabold ${meta.colorClass}`}>{meta.label}</span>
                          {att.uploadedAt && (
                            <>
                              <span>•</span>
                              <span className="truncate">{att.uploadedAt}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownloadAttachment(att);
                          }}
                          title="Unduh file"
                          className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-100 dark:hover:bg-blue-950 text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 flex items-center justify-center transition cursor-pointer text-xs"
                        >
                          <i className="fa-solid fa-download"></i>
                        </button>
                        {canEdit && onUpdateAttachments && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPendingDelete(att);
                            }}
                            title="Hapus lampiran"
                            className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-100 dark:hover:bg-rose-950 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center transition cursor-pointer text-xs"
                          >
                            <i className="fa-solid fa-trash-can"></i>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {canEdit && onUpdateAttachments && (
                <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-2 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-amber-400 hover:bg-amber-50/50 dark:hover:bg-amber-950/30 text-slate-700 dark:text-slate-200 text-xs font-extrabold transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <i className="fa-solid fa-plus text-amber-500"></i>
                    <span>Tambah File Lagi (Multi-Upload)</span>
                  </button>
                </div>
              )}
            </div>
            )}

            {/* Right Pane: Interactive Preview */}
            <div className={`${singlePreviewMode ? 'lg:col-span-12' : 'lg:col-span-8'} flex flex-col bg-slate-100/70 dark:bg-slate-950/60 min-h-[300px] lg:min-h-[460px] overflow-hidden`}>
              {activeAttachment && (
                <>
                  {/* Preview Toolbar */}
                  <div className="px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold shrink-0 ${activeMeta.badgeClass}`}
                      >
                        <i className={`fa-solid ${activeMeta.icon} mr-1`}></i>
                        {activeMeta.label}
                      </span>
                      <span
                        className="text-xs font-extrabold text-slate-800 dark:text-slate-100 truncate max-w-[220px] sm:max-w-[340px]"
                        title={activeAttachment.name}
                      >
                        {activeAttachment.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {attachments.length > 1 && (
                        <div className="flex items-center gap-1 mr-1 bg-slate-100 dark:bg-slate-800 px-1.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700">
                          <button
                            type="button"
                            onClick={() => {
                              const prevIdx =
                                (Math.max(0, selectedIndex) - 1 + attachments.length) %
                                attachments.length;
                              setSelectedId(attachments[prevIdx].id);
                            }}
                            title="Lampiran sebelumnya"
                            className="w-6 h-6 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer text-xs"
                          >
                            <i className="fa-solid fa-chevron-left"></i>
                          </button>
                          <span className="text-[11px] font-black text-slate-700 dark:text-slate-200 px-1">
                            {selectedIndex + 1} / {attachments.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const nextIdx = (Math.max(0, selectedIndex) + 1) % attachments.length;
                              setSelectedId(attachments[nextIdx].id);
                            }}
                            title="Lampiran berikutnya"
                            className="w-6 h-6 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer text-xs"
                          >
                            <i className="fa-solid fa-chevron-right"></i>
                          </button>
                        </div>
                      )}

                      {activeIsImage && (
                        <button
                          type="button"
                          onClick={() => setIsZoomedImage(true)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                          title="Perbesar gambar"
                        >
                          <i className="fa-solid fa-magnifying-glass-plus"></i>
                          <span className="hidden sm:inline">Perbesar</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDownloadAttachment(activeAttachment)}
                        className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <i className="fa-solid fa-download"></i>
                        <span>Unduh</span>
                      </button>

                      {canEdit && onUpdateAttachments && (
                        <button
                          type="button"
                          onClick={() => setPendingDelete(activeAttachment)}
                          className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 text-xs font-extrabold transition flex items-center gap-1 cursor-pointer"
                          title="Hapus lampiran ini"
                        >
                          <i className="fa-solid fa-trash-can"></i>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Preview Canvas */}
                  <div className="flex-grow flex items-center justify-center p-4 overflow-auto">
                    {activeIsImage ? (
                      <img
                        src={activeAttachment.data}
                        alt={activeAttachment.name}
                        onClick={() => setIsZoomedImage(true)}
                        title="Klik untuk perbesar"
                        className="max-h-[58vh] max-w-full object-contain rounded-2xl shadow-lg border border-slate-200 dark:border-slate-700 bg-white cursor-zoom-in"
                      />
                    ) : activeIsPdf && activeBlobUrl ? (
                      <iframe
                        src={activeBlobUrl}
                        title={activeAttachment.name}
                        className="w-full h-[58vh] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white shadow-sm"
                      />
                    ) : (
                      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 text-center max-w-md w-full shadow-xs">
                        <div
                          className={`w-16 h-16 rounded-2xl border flex items-center justify-center text-3xl mx-auto mb-4 ${activeMeta.badgeClass}`}
                        >
                          <i className={`fa-solid ${activeMeta.icon}`}></i>
                        </div>
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white break-words">
                          {activeAttachment.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Pratinjau langsung tidak tersedia untuk format {activeMeta.label}. Klik tombol di bawah untuk mengunduh file.
                        </p>
                        <button
                          type="button"
                          onClick={() => handleDownloadAttachment(activeAttachment)}
                          className="mt-4 px-5 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold transition inline-flex items-center gap-2 cursor-pointer shadow-sm"
                        >
                          <i className="fa-solid fa-download"></i>
                          <span>Unduh {activeAttachment.name}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
            {canEdit
              ? 'Tips: Anda dapat memilih beberapa foto/PDF sekaligus atau menarik file langsung ke jendela ini.'
              : 'Klik daftar lampiran di kiri untuk melihat atau mengunduh masing-masing file.'}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-bold transition cursor-pointer shrink-0"
          >
            Tutup
          </button>
        </div>

        {/* Fullscreen Image Zoom Overlay */}
        {isZoomedImage && activeAttachment && activeIsImage && (
          <div
            onClick={() => setIsZoomedImage(false)}
            className="fixed inset-0 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4 z-60 cursor-zoom-out"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-5xl max-h-[92vh] flex flex-col items-center"
            >
              <button
                type="button"
                onClick={() => setIsZoomedImage(false)}
                className="absolute -top-3 -right-3 bg-rose-600 hover:bg-rose-700 text-white w-9 h-9 rounded-full font-bold text-base shadow-lg flex items-center justify-center cursor-pointer"
              >
                &times;
              </button>
              <img
                src={activeAttachment.data}
                alt={activeAttachment.name}
                className="max-h-[82vh] max-w-full object-contain rounded-2xl shadow-2xl bg-white"
              />
              <p className="mt-3 text-xs font-bold text-slate-200">{activeAttachment.name}</p>
            </div>
          </div>
        )}

        {/* Delete Attachment Confirmation Overlay */}
        {pendingDelete && (
          <div
            onClick={() => setPendingDelete(null)}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-60"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-md w-full overflow-hidden border border-slate-200 dark:border-slate-800"
            >
              <div className="p-5 sm:p-6 space-y-4">
                <div className="flex items-start gap-3.5">
                  <div className="w-11 h-11 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center text-lg shrink-0">
                    <i className="fa-solid fa-triangle-exclamation"></i>
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      Hapus Lampiran?
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      File lampiran ini akan dihapus dari dokumen. Lampiran lainnya tidak akan terpengaruh.
                    </p>
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 flex items-center gap-3">
                  {isImageAttachment(pendingDelete) ? (
                    <img
                      src={pendingDelete.data}
                      alt={pendingDelete.name}
                      className="w-11 h-11 object-cover rounded-xl border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <div
                      className={`w-11 h-11 rounded-xl border flex items-center justify-center text-base shrink-0 ${
                        getAttachmentFileMeta(pendingDelete).badgeClass
                      }`}
                    >
                      <i className={`fa-solid ${getAttachmentFileMeta(pendingDelete).icon}`}></i>
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-slate-800 dark:text-slate-100 truncate">
                      {pendingDelete.name}
                    </p>
                    {pendingDelete.uploadedAt && (
                      <p className="text-[10px] font-semibold text-slate-400 mt-0.5">
                        {pendingDelete.uploadedAt}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPendingDelete(null)}
                    className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmDelete}
                    className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-trash-can text-[11px]"></i>
                    <span>Ya, Hapus Lampiran</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

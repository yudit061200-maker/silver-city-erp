import React, { useMemo, useState } from 'react';
import { RecordRow } from '../types';
import { processFileUpload } from '../utils/fileUpload';
import { getExistingCategories } from '../utils/categories';
import { CategoryCombobox } from './CategoryCombobox';
import {
  DEFAULT_EXCHANGE_RATE,
  convertIdrToAud,
  convertUsdToAud,
  formatAud,
  parseNumberValue,
} from '../utils/currency';

interface ItemDetailsModalProps {
  viewingItem: RecordRow | null;
  setViewingItem: React.Dispatch<React.SetStateAction<RecordRow | null>>;
  isEditingInDetails: boolean;
  setIsEditingInDetails: React.Dispatch<React.SetStateAction<boolean>>;
  items?: RecordRow[];
  onClose: () => void;
  onSaveInline: (e: React.FormEvent) => void;
  onOpenQr: (item: RecordRow) => void;
  canEdit?: boolean;
}

export const ItemDetailsModal: React.FC<ItemDetailsModalProps> = ({
  viewingItem,
  setViewingItem,
  isEditingInDetails,
  setIsEditingInDetails,
  items = [],
  onClose,
  onSaveInline,
  onOpenQr,
  canEdit = true
}) => {
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const existingCategories = useMemo(() => getExistingCategories(items), [items]);
  if (!viewingItem) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-50"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden border border-slate-100 dark:border-slate-800 text-slate-800 dark:text-slate-100 flex flex-col max-h-[92vh]"
      >
        <div className="bg-slate-900 text-white px-5 sm:px-6 py-4 flex justify-between items-center shrink-0">
          <h3 className="font-bold text-sm uppercase tracking-wider">Record Details</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white text-xl cursor-pointer px-2">&times;</button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-grow">
          {!isEditingInDetails ? (
            <div className="space-y-5">
              <div className="flex items-center space-x-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                {viewingItem.Photo ? (
                  <img src={viewingItem.Photo} alt="Item" className="w-18 h-18 object-cover rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs" />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 font-bold">
                    <i className="fa-solid fa-box text-2xl"></i>
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="text-lg font-black text-slate-900 dark:text-slate-100 whitespace-pre-wrap break-words leading-snug">{viewingItem.ItemName || '-'}</h2>
                  <p className="text-sm font-bold text-blue-600 dark:text-blue-400 mt-0.5">{viewingItem.ItemID || '-'}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3.5 text-sm">
                <div className="bg-blue-50 dark:bg-blue-950/50 p-3.5 rounded-2xl border border-blue-200 dark:border-blue-800/70">
                  <p className="text-xs text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wider mb-1">Current Stock</p>
                  <p className="text-base font-black text-blue-700 dark:text-blue-300 flex items-center gap-1.5">
                    <i className="fa-solid fa-boxes-stacked text-xs"></i>
                    {Number(viewingItem.CurrentStock ?? viewingItem.LastStock ?? 0).toLocaleString('id-ID')} {viewingItem.UoM || ''}
                  </p>
                </div>
                <div className="bg-slate-50 dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-700/60">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Min Stock</p>
                  <p className="text-base font-bold text-slate-800 dark:text-slate-200">{viewingItem.MinStock || 0} {viewingItem.UoM || ''}</p>
                </div>
                <div className="bg-slate-50 dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-700/60">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Category</p>
                  <p className="font-bold text-slate-800 dark:text-slate-200">{viewingItem.Category || '-'}</p>
                </div>
                <div className="bg-slate-50 dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-700/60">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Unit of Measure</p>
                  <p className="font-bold text-slate-800 dark:text-slate-200">{viewingItem.UoM || '-'}</p>
                </div>
                {(() => {
                  const stockQty = parseNumberValue(viewingItem.CurrentStock ?? viewingItem.LastStock ?? 0);
                  const rawUsd = parseNumberValue(viewingItem.UnitPriceUSD);
                  const rawIdr = parseNumberValue(viewingItem.UnitPriceIDR);
                  const unitIdr = rawIdr > 0 ? rawIdr : Math.round(rawUsd * DEFAULT_EXCHANGE_RATE);
                  const unitUsd = rawUsd > 0 ? rawUsd : parseFloat((unitIdr / DEFAULT_EXCHANGE_RATE).toFixed(2));
                  const unitAud = unitIdr > 0 ? convertIdrToAud(unitIdr) : convertUsdToAud(unitUsd);
                  const valUsd = parseFloat((stockQty * unitUsd).toFixed(2));
                  const valIdr = Math.round(stockQty * unitIdr);
                  const valAud = valIdr > 0 ? convertIdrToAud(valIdr) : convertUsdToAud(valUsd);

                  return (
                    <>
                      <div className="col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="bg-slate-50 dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-700/60">
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Price (USD)</p>
                          <p className="font-bold text-slate-800 dark:text-slate-200">${unitUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                        </div>
                        <div className="bg-sky-50/70 dark:bg-sky-950/40 p-3.5 rounded-2xl border border-sky-200/70 dark:border-sky-800/60">
                          <p className="text-xs text-sky-700 dark:text-sky-400 font-bold uppercase tracking-wider mb-1">Price (AUD)</p>
                          <p className="font-bold text-sky-900 dark:text-sky-200">{formatAud(unitAud)}</p>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-700/60">
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Price (IDR)</p>
                          <p className="font-bold text-slate-800 dark:text-slate-200">Rp {unitIdr.toLocaleString('id-ID')}</p>
                        </div>
                      </div>

                      <div className="col-span-2 bg-gradient-to-r from-slate-50 via-sky-50/50 to-indigo-50/50 dark:from-slate-800/80 dark:via-sky-950/30 dark:to-indigo-950/30 p-3.5 rounded-2xl border border-sky-200/70 dark:border-slate-700">
                        <p className="text-xs text-slate-600 dark:text-slate-300 font-extrabold uppercase tracking-wider mb-2">
                          Stock Valuation ({stockQty.toLocaleString('id-ID')} {viewingItem.UoM || 'Unit'})
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div className="bg-white/80 dark:bg-slate-900/70 px-3 py-2 rounded-xl border border-amber-200/70 dark:border-amber-900/50">
                            <p className="text-[10px] font-extrabold text-amber-600 dark:text-amber-400 uppercase">Valuation (USD)</p>
                            <p className="text-sm font-black text-slate-900 dark:text-white mt-0.5">
                              ${valUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </p>
                          </div>
                          <div className="bg-white/80 dark:bg-slate-900/70 px-3 py-2 rounded-xl border border-sky-200/80 dark:border-sky-800/60">
                            <p className="text-[10px] font-extrabold text-sky-600 dark:text-sky-400 uppercase">Valuation (AUD)</p>
                            <p className="text-sm font-black text-sky-900 dark:text-sky-200 mt-0.5">
                              {formatAud(valAud)}
                            </p>
                          </div>
                          <div className="bg-white/80 dark:bg-slate-900/70 px-3 py-2 rounded-xl border border-indigo-200/70 dark:border-indigo-900/50">
                            <p className="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400 uppercase">Valuation (IDR)</p>
                            <p className="text-sm font-black text-slate-900 dark:text-white mt-0.5">
                              Rp {valIdr.toLocaleString('id-ID')}
                            </p>
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()}
                <div className="col-span-2 bg-slate-50 dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-100 dark:border-slate-700/60">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Warehouse Location</p>
                  <p className="font-bold text-slate-800 dark:text-slate-200">{viewingItem.Location || '-'}</p>
                </div>
              </div>
            </div>
          ) : (
            <form id="inlineEditForm" onSubmit={onSaveInline} noValidate className="space-y-3.5">
              <div>
                <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide mb-1.5">Item Photo</label>
                <div className="flex items-center gap-3">
                  {viewingItem.Photo ? (
                    <img
                      src={viewingItem.Photo}
                      alt="Preview"
                      className="w-14 h-14 object-cover rounded-xl border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400 shrink-0">
                      <i className="fa-solid fa-image text-lg"></i>
                    </div>
                  )}
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setPhotoUploadError(null);
                          processFileUpload(
                            file,
                            (result) => {
                              setViewingItem(prev => prev ? { ...prev, Photo: result } : null);
                            },
                            (err) => {
                              setPhotoUploadError(err);
                            }
                          );
                          e.target.value = '';
                        }
                      }}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-xl text-xs bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-slate-400">Otomatis dikompres agar sinkron ke semua perangkat</span>
                      {viewingItem.Photo && (
                        <button
                          type="button"
                          onClick={() => {
                            setPhotoUploadError(null);
                            setViewingItem(prev => prev ? { ...prev, Photo: '' } : null);
                          }}
                          className="text-[10px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer shrink-0"
                        >
                          Hapus Foto
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {photoUploadError && (
                  <p className="mt-1.5 text-[11px] font-bold text-rose-600 dark:text-rose-400">
                    {photoUploadError}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide mb-1.5">Item ID / Code</label>
                  <input
                    type="text"
                    value={viewingItem.ItemID || ''}
                    onChange={(e) => setViewingItem(prev => prev ? { ...prev, ItemID: e.target.value } : null)}
                    required
                    className="w-full px-4 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm bg-slate-50 dark:bg-slate-800 font-bold text-blue-600 dark:text-blue-400 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide mb-1.5">Location</label>
                  <input
                    type="text"
                    value={viewingItem.Location || ''}
                    onChange={(e) => setViewingItem(prev => prev ? { ...prev, Location: e.target.value } : null)}
                    className="w-full px-4 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm bg-slate-50 dark:bg-slate-800 font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
                <div className="col-span-2">
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide">Item Name</label>
                    <span className="text-[9px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950 px-1.5 py-0.5 rounded">
                      Wrap Text
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    value={viewingItem.ItemName || ''}
                    onChange={(e) => setViewingItem(prev => prev ? { ...prev, ItemName: e.target.value } : null)}
                    required
                    className="w-full px-4 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm bg-slate-50 dark:bg-slate-800 font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400 whitespace-pre-wrap break-words resize-y min-h-[52px]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide">Category</label>
                    {existingCategories.length > 0 && (
                      <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                        {existingCategories.length} tersedia
                      </span>
                    )}
                  </div>
                  <CategoryCombobox
                    value={String(viewingItem.Category || '')}
                    categories={existingCategories}
                    compact={true}
                    onChange={(nextVal) => setViewingItem(prev => prev ? { ...prev, Category: nextVal } : null)}
                    placeholder="Pilih atau ketik category..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide mb-1.5">UoM</label>
                  <input
                    type="text"
                    value={viewingItem.UoM || ''}
                    onChange={(e) => setViewingItem(prev => prev ? { ...prev, UoM: e.target.value } : null)}
                    required
                    className="w-full px-4 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm bg-slate-50 dark:bg-slate-800 font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide">Price (USD)</label>
                    <span className="text-[9px] font-extrabold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950 px-1.5 py-0.5 rounded">
                      Auto-convert to Rp
                    </span>
                  </div>
                  <input
                    type="number"
                    step="any"
                    value={viewingItem.UnitPriceUSD ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || raw === '-' || raw.endsWith('.')) {
                        setViewingItem(prev => prev ? { ...prev, UnitPriceUSD: raw } : null);
                        return;
                      }
                      const usd = parseFloat(raw);
                      setViewingItem(prev => prev ? {
                        ...prev,
                        UnitPriceUSD: Number.isFinite(usd) ? usd : 0,
                        UnitPriceIDR: Number.isFinite(usd) ? Math.round(usd * 16000) : prev.UnitPriceIDR
                      } : null);
                    }}
                    className="w-full px-4 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm bg-slate-50 dark:bg-slate-800 font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide">Price (IDR)</label>
                    <span className="text-[9px] font-bold text-slate-400">Rupiah</span>
                  </div>
                  <input
                    type="number"
                    step="any"
                    value={viewingItem.UnitPriceIDR ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || raw === '-' || raw.endsWith('.')) {
                        setViewingItem(prev => prev ? { ...prev, UnitPriceIDR: raw } : null);
                        return;
                      }
                      const idr = parseFloat(raw);
                      setViewingItem(prev => prev ? {
                        ...prev,
                        UnitPriceIDR: Number.isFinite(idr) ? idr : 0,
                        UnitPriceUSD: Number.isFinite(idr) ? parseFloat((idr / 16000).toFixed(2)) : prev.UnitPriceUSD
                      } : null);
                    }}
                    className="w-full px-4 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm bg-slate-50 dark:bg-slate-800 font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide mb-1.5">Min Stock</label>
                  <input
                    type="number"
                    step="any"
                    value={viewingItem.MinStock ?? ''}
                    onChange={(e) => setViewingItem(prev => prev ? { ...prev, MinStock: e.target.value } : null)}
                    className="w-full px-4 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm bg-slate-50 dark:bg-slate-800 font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wide mb-1.5">Last Stock</label>
                  <input
                    type="number"
                    step="any"
                    value={viewingItem.LastStock ?? ''}
                    onChange={(e) => setViewingItem(prev => prev ? { ...prev, LastStock: e.target.value } : null)}
                    className="w-full px-4 py-2.5 border border-slate-200 dark:border-slate-700 rounded-xl text-sm bg-slate-50 dark:bg-slate-800 font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
              </div>
            </form>
          )}
        </div>

        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2.5 shrink-0">
          {!isEditingInDetails ? (
            <>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenQr(viewingItem);
                }}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-bold transition shadow-xs flex items-center gap-2 cursor-pointer"
              >
                <i className="fa-solid fa-qrcode text-sm"></i> QR Code
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-sm font-bold hover:bg-slate-300 dark:hover:bg-slate-700 transition shadow-xs cursor-pointer"
              >
                Close
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setIsEditingInDetails(true)}
                  className="px-5 py-2.5 bg-yellow-400 text-slate-900 rounded-xl text-sm font-bold hover:bg-yellow-500 transition shadow-xs flex items-center gap-2 cursor-pointer"
                >
                  <i className="fa-solid fa-pen text-xs"></i> Edit Item
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setIsEditingInDetails(false)}
                className="px-5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-sm font-bold hover:bg-slate-200 dark:hover:bg-slate-700 transition shadow-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="inlineEditForm"
                className="px-5 py-2.5 bg-yellow-400 text-slate-900 rounded-xl text-sm font-bold hover:bg-yellow-500 transition shadow-xs flex items-center gap-2 cursor-pointer"
              >
                <i className="fa-solid fa-floppy-disk text-xs"></i> Save
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

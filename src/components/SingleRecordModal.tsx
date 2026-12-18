import React, { useMemo, useState } from 'react';
import {
  AccessMode,
  DEFAULT_COLUMN_LABELS,
  EDITABLE_MODULES,
  EditableModule,
  RecordRow,
  TabName,
  TAB_SCHEMAS,
} from '../types';
import {
  ALL_EDITABLE_MODULES,
  OPERATIONAL_MODULES,
  isPrimarySuperAdmin,
  resolveUserPermissions,
} from '../utils/permissions';
import { processFileUpload } from '../utils/fileUpload';
import {
  buildAttachmentFields,
  getAttachmentFileMeta,
  getRowAttachments,
  isImageAttachment,
  processMultipleFileUploads,
} from '../utils/attachments';
import { AttachmentsModal } from './AttachmentsModal';
import { CategoryCombobox } from './CategoryCombobox';
import { getExistingCategories } from '../utils/categories';
import { findMatchingItems } from '../utils/search';
import { normalizeDateStr } from '../utils/stock';
import {
  ISSUED_DEPARTMENTS,
  PO_PAYMENT_STATUSES,
  findShipDestinationByName,
  findSupplierByName,
  formatIdrPayment,
  normalizeIssuedDepartment,
  normalizePoStatus,
} from '../utils/purchaseOrder';

interface SingleRecordModalProps {
  activeTab: TabName;
  editingRecord: RecordRow | null;
  editingRowIndex: number | null;
  items?: RecordRow[];
  requests?: RecordRow[];
  suppliers?: RecordRow[];
  shipDestinations?: RecordRow[];
  canManageSuperAdmin?: boolean;
  onClose: () => void;
  onSave: (e: React.FormEvent) => void;
  handleSingleFieldChange: (field: string | Record<string, any>, val?: any) => void;
  onOpenQrScanner?: () => void;
}

export const SingleRecordModal: React.FC<SingleRecordModalProps> = ({
  activeTab,
  editingRecord,
  editingRowIndex,
  items = [],
  requests = [],
  suppliers = [],
  shipDestinations = [],
  canManageSuperAdmin = false,
  onClose,
  onSave,
  handleSingleFieldChange,
  onOpenQrScanner
}) => {
  const [focusedField, setFocusedField] = useState<'ItemID' | 'ItemName' | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [attachmentUploadError, setAttachmentUploadError] = useState<string | null>(null);
  const [isAttachmentsPopupOpen, setIsAttachmentsPopupOpen] = useState(false);
  const existingCategories = useMemo(() => getExistingCategories(items), [items]);
  if (!editingRecord) return null;

  const isEdit = editingRowIndex !== null;
  const primaryKeyCol = (TAB_SCHEMAS[activeTab] || [])[0] || 'ID';
  const isTransactionTab = ['MaterialRequest', 'PurchaseOrder', 'MaterialReceive', 'MaterialIssued'].includes(activeTab);

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-50 flex justify-end animate-fadeIn">
      {/* Backdrop overlay click to close */}
      <div className="absolute inset-0" onClick={onClose} />

      {/* Slide-over Container */}
      <div className="relative w-full sm:max-w-2xl bg-white dark:bg-slate-900 h-full shadow-2xl flex flex-col z-10 overflow-hidden border-l border-slate-200 dark:border-slate-800 transition-all">
        {/* Header */}
        <div className="bg-slate-900 text-white p-5 sm:p-6 flex items-center justify-between shrink-0 shadow-md">
          <div className="flex items-center gap-3.5">
            <div className={`w-11 h-11 rounded-2xl flex items-center justify-center text-lg font-bold shadow-xs ${isEdit ? 'bg-amber-500 text-slate-950' : 'bg-indigo-600 text-white'}`}>
              <i className={`fa-solid ${isEdit ? 'fa-pen-to-square' : 'fa-plus'}`}></i>
            </div>
            <div>
              <h3 className="font-black text-base uppercase tracking-wider text-white">
                {isEdit ? `Edit Record` : `Create Record`}
              </h3>
              <p className="text-xs font-semibold text-slate-400 mt-0.5">
                Module: <span className="text-yellow-400 font-extrabold">{activeTab}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-10 h-10 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition cursor-pointer text-xl"
          >
            &times;
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={onSave} noValidate className="flex flex-col flex-grow overflow-hidden">
          <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-grow custom-scrollbar">
            {(TAB_SCHEMAS[activeTab] || []).map(col => {
              if (col === 'Comments') return null;
              const val = editingRecord[col] !== undefined ? editingRecord[col] : '';

              if (activeTab === 'MaterialRequest' && col === 'Status') {
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">{col}</label>
                    <select
                      value={val}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition cursor-pointer"
                    >
                      <option value="Pending">Pending</option>
                      <option value="Approve">Approve</option>
                      <option value="Receive">Receive</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                  </div>
                );
              }

              if (activeTab === 'PurchaseOrder' && col === 'Status') {
                const poStatus = normalizePoStatus(val);
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      {col} Payment
                    </label>
                    <select
                      value={poStatus}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition cursor-pointer"
                    >
                      {PO_PAYMENT_STATUSES.map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </div>
                );
              }

              if (activeTab === 'PurchaseOrder' && col === 'Payment') {
                const poStatus = normalizePoStatus(editingRecord.Status);
                return (
                  <div key={col} className="space-y-1.5">
                    <div className="flex justify-between items-center gap-2">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        Payment (Rp)
                      </label>
                      {poStatus === 'No Payment Yet' ? (
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700">
                          Kosong (No Payment Yet)
                        </span>
                      ) : poStatus === 'Down Payment' ? (
                        <span className="text-[10px] font-extrabold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800">
                          <i className="fa-solid fa-pen mr-1"></i> Input Manual DP
                        </span>
                      ) : (
                        <span className="text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                          <i className="fa-solid fa-check-double mr-1"></i> Auto Grand Total Form
                        </span>
                      )}
                    </div>

                    {poStatus === 'No Payment Yet' ? (
                      <input
                        type="text"
                        value=""
                        disabled
                        placeholder="Kosong (ubah status ke Down Payment / Full Payment)"
                        className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold bg-slate-100 dark:bg-slate-800/40 text-slate-400 dark:text-slate-500 cursor-not-allowed"
                      />
                    ) : poStatus === 'Full Payment' ? (
                      <div className="w-full px-4 py-3 border border-emerald-200 dark:border-emerald-800 rounded-2xl text-sm font-black bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
                        <span>{formatIdrPayment(val) || 'Rp 0'}</span>
                        <span className="text-[11px] font-semibold opacity-80">Grand Total PO</span>
                      </div>
                    ) : (
                      <div className="relative flex items-center">
                        <span className="absolute left-4 text-sm font-extrabold text-slate-400">Rp</span>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={val}
                          onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                          placeholder="Masukkan jumlah Down Payment..."
                          className="w-full pl-11 pr-4 py-3 border border-amber-300 dark:border-amber-700 rounded-2xl text-sm font-bold focus:ring-2 focus:ring-yellow-400 outline-none bg-amber-50/40 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 transition"
                        />
                      </div>
                    )}
                  </div>
                );
              }

              if (activeTab === 'MaterialIssued' && col === 'Department') {
                const normDept = normalizeIssuedDepartment(val);
                const hasCustomLegacy =
                  normDept !== '' &&
                  !(ISSUED_DEPARTMENTS as readonly string[]).includes(normDept);
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      {col}
                    </label>
                    <select
                      value={normDept || 'Drilling'}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition cursor-pointer"
                    >
                      {ISSUED_DEPARTMENTS.map((dept) => (
                        <option key={dept} value={dept}>{dept}</option>
                      ))}
                      {hasCustomLegacy && (
                        <option value={normDept}>{normDept}</option>
                      )}
                    </select>
                  </div>
                );
              }

              if (activeTab === 'MaterialRequest' && col === 'Priority') {
                const priorityVal = val || 'Normal';
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      <i className="fa-solid fa-flag mr-1 text-amber-500"></i> Priority Status
                    </label>
                    <select
                      value={priorityVal}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition cursor-pointer"
                    >
                      <option value="Normal">Normal</option>
                      <option value="High">High</option>
                      <option value="Urgent">Urgent</option>
                    </select>
                  </div>
                );
              }

              if (col === 'Photo') {
                return (
                  <div key={col} className="space-y-2">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      <i className="fa-solid fa-camera mr-1 text-slate-400"></i> {col} Image
                    </label>
                    <div className="border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl p-4 bg-slate-50 dark:bg-slate-800/50 hover:border-yellow-400 transition text-center">
                      <input
                        type="file"
                        accept="image/*"
                        id="single-photo-input"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            setPhotoUploadError(null);
                            processFileUpload(
                              file,
                              (result) => {
                                handleSingleFieldChange(col, result);
                              },
                              (err) => {
                                setPhotoUploadError(err);
                              }
                            );
                            e.target.value = '';
                          }
                        }}
                      />
                      {val ? (
                        <div className="flex flex-col items-center gap-2">
                          <img src={val} alt="Preview" className="h-28 w-28 object-cover rounded-2xl border-2 border-white dark:border-slate-700 shadow-md" />
                          <div className="flex items-center gap-2">
                            <label
                              htmlFor="single-photo-input"
                              className="px-3 py-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-[10px] font-bold hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
                            >
                              Replace Image
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setPhotoUploadError(null);
                                handleSingleFieldChange(col, '');
                              }}
                              className="px-3 py-1 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 rounded-xl text-[10px] font-bold hover:bg-rose-100 transition cursor-pointer"
                            >
                              Remove Image
                            </button>
                          </div>
                        </div>
                      ) : (
                        <label htmlFor="single-photo-input" className="cursor-pointer space-y-1 block py-2">
                          <i className="fa-solid fa-cloud-arrow-up text-2xl text-slate-400 mb-1 block"></i>
                          <span className="text-xs font-bold text-slate-700 dark:text-slate-200 block">Upload Item Image</span>
                          <span className="text-[10px] text-slate-400 block">PNG, JPG, WEBP (auto-compressed for multi-device sync)</span>
                        </label>
                      )}
                      {photoUploadError && (
                        <p className="mt-2 text-[11px] font-bold text-rose-600 dark:text-rose-400">
                          {photoUploadError}
                        </p>
                      )}
                    </div>
                  </div>
                );
              }

              if (col.includes('Date')) {
                const dateVal = val ? normalizeDateStr(val) : '';
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">{col}</label>
                    <input
                      type="date"
                      value={dateVal}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition"
                    />
                  </div>
                );
              }

              if (activeTab === 'PurchaseOrder' && col === 'RequestID') {
                const distinctReqIds = Array.from(
                  new Set(
                    requests
                      .map((r) => String(r.RequestID || '').trim())
                      .filter(Boolean)
                  )
                );
                const currentReq = String(val || '').trim();
                const hasLegacyReq = currentReq !== '' && !distinctReqIds.includes(currentReq);
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      No. MREQ (Material Request)
                    </label>
                    <select
                      value={currentReq}
                      onChange={(e) => {
                        const nextReqId = e.target.value;
                        const matchedReqRows = requests.filter(
                          (r) => String(r.RequestID || '').trim().toLowerCase() === nextReqId.trim().toLowerCase()
                        );
                        if (matchedReqRows.length > 0) {
                          const firstRow = matchedReqRows[0];
                          const matchedItem = items.find(
                            (i) => String(i.ItemID || '').trim().toLowerCase() === String(firstRow.ItemID || '').trim().toLowerCase()
                          );
                          handleSingleFieldChange({
                            RequestID: nextReqId,
                            ItemID: firstRow.ItemID || '',
                            ItemName: firstRow.ItemName || matchedItem?.ItemName || '',
                            Qty: firstRow.Qty ?? editingRecord.Qty ?? 1,
                            UoM: firstRow.UoM || matchedItem?.UoM || 'Pcs',
                            UnitPriceIDR: matchedItem?.UnitPriceIDR ?? editingRecord.UnitPriceIDR ?? 0,
                            UnitPriceUSD: matchedItem?.UnitPriceUSD ?? editingRecord.UnitPriceUSD ?? 0,
                          });
                        } else {
                          handleSingleFieldChange('RequestID', nextReqId);
                        }
                      }}
                      className="w-full px-4 py-3 border border-indigo-200 dark:border-indigo-800 rounded-2xl text-sm font-black focus:ring-2 focus:ring-yellow-400 outline-none bg-indigo-50/50 dark:bg-slate-800/80 text-indigo-700 dark:text-indigo-300 transition cursor-pointer"
                    >
                      <option value="">-- Pilih No. MREQ --</option>
                      {distinctReqIds.map((reqId) => (
                        <option key={reqId} value={reqId}>{reqId}</option>
                      ))}
                      {hasLegacyReq && <option value={currentReq}>{currentReq}</option>}
                    </select>
                  </div>
                );
              }

              if (col === 'ItemID') {
                if (activeTab === 'PurchaseOrder') {
                  const activeReqId = String(editingRecord.RequestID || '').trim().toLowerCase();
                  const reqItems = activeReqId
                    ? requests.filter((r) => String(r.RequestID || '').trim().toLowerCase() === activeReqId)
                    : [];
                  const currentItemId = String(val || '').trim();
                  const hasLegacyItem =
                    currentItemId !== '' &&
                    !reqItems.some((r) => String(r.ItemID || '').trim().toLowerCase() === currentItemId.toLowerCase());

                  return (
                    <div key={col} className="space-y-1.5">
                      <div className="flex justify-between items-center">
                        <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                          Item (dari No. MREQ)
                        </label>
                        <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-800">
                          Diambil dari Request
                        </span>
                      </div>
                      {reqItems.length > 0 ? (
                        <select
                          value={currentItemId}
                          onChange={(e) => {
                            const chosenId = e.target.value;
                            const reqRow = reqItems.find((r) => String(r.ItemID || '').trim() === chosenId);
                            if (reqRow) {
                              const matchedItem = items.find(
                                (i) => String(i.ItemID || '').trim().toLowerCase() === chosenId.toLowerCase()
                              );
                              handleSingleFieldChange({
                                ItemID: reqRow.ItemID || '',
                                ItemName: reqRow.ItemName || matchedItem?.ItemName || '',
                                Qty: reqRow.Qty ?? editingRecord.Qty ?? 1,
                                UoM: reqRow.UoM || matchedItem?.UoM || 'Pcs',
                                UnitPriceIDR: matchedItem?.UnitPriceIDR ?? editingRecord.UnitPriceIDR ?? 0,
                                UnitPriceUSD: matchedItem?.UnitPriceUSD ?? editingRecord.UnitPriceUSD ?? 0,
                              });
                            }
                          }}
                          className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-bold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-blue-600 dark:text-blue-400 transition cursor-pointer"
                        >
                          {reqItems.map((ri, rIdx) => (
                            <option key={`po-req-opt-${rIdx}-${ri.ItemID}`} value={String(ri.ItemID || '').trim()}>
                              {ri.ItemID} — {ri.ItemName} ({ri.Qty} {ri.UoM || 'Pcs'})
                            </option>
                          ))}
                          {hasLegacyItem && (
                            <option value={currentItemId}>
                              {currentItemId} — {editingRecord.ItemName || ''}
                            </option>
                          )}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={val}
                          readOnly
                          className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-bold bg-slate-100 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 cursor-not-allowed"
                        />
                      )}
                    </div>
                  );
                }

                const suggestions = isTransactionTab && focusedField === 'ItemID' && String(val).trim().length >= 2
                  ? findMatchingItems(items, String(val), 8)
                  : [];
                return (
                  <div key={col} className="space-y-1.5 relative">
                    <div className="flex justify-between items-center">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">{col}</label>
                      {onOpenQrScanner && (
                        <button
                          type="button"
                          onClick={onOpenQrScanner}
                          className="px-2.5 py-1 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-xl text-[10px] font-black transition flex items-center gap-1 cursor-pointer border border-indigo-200 dark:border-indigo-800"
                        >
                          <i className="fa-solid fa-qrcode"></i> Scan QR
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      list="items-id-datalist"
                      value={val}
                      onFocus={() => setFocusedField('ItemID')}
                      onBlur={() => setFocusedField(null)}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      required={col === primaryKeyCol}
                      placeholder="Ketik min. 2 karakter Item ID / Nama..."
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-blue-600 dark:text-blue-400 transition"
                    />
                    {suggestions.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                        {suggestions.map((item, sIdx) => (
                          <button
                            key={`sugg-id-${item.ItemID}-${sIdx}`}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSingleFieldChange('ItemID', item.ItemID);
                              setFocusedField(null);
                            }}
                            className="w-full text-left px-3.5 py-2 text-xs hover:bg-yellow-50 dark:hover:bg-slate-700 transition flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <span className="font-black text-blue-600 dark:text-blue-400 mr-2">{item.ItemID}</span>
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">{item.ItemName}</span>
                            </div>
                            <span className="text-[10px] font-bold text-slate-400 shrink-0">{item.UoM || 'Pcs'}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              if (col === 'Attachment') {
                const attachments = getRowAttachments(editingRecord);
                return (
                  <div key={col} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        <i className="fa-solid fa-paperclip mr-1 text-slate-400"></i> Attachment Files
                        {attachments.length > 0 && (
                          <span className="ml-2 px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-black">
                            {attachments.length} File
                          </span>
                        )}
                      </label>
                      {attachments.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setIsAttachmentsPopupOpen(true)}
                          className="text-[11px] font-extrabold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer flex items-center gap-1"
                        >
                          <i className="fa-solid fa-up-right-from-square text-[10px]"></i>
                          <span>Lihat Semua ({attachments.length})</span>
                        </button>
                      )}
                    </div>
                    <div className="border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-yellow-400 rounded-2xl p-3 bg-slate-50 dark:bg-slate-800/50 transition space-y-2.5">
                      <input
                        type="file"
                        multiple
                        accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z"
                        id="single-modal-attachment"
                        className="hidden"
                        onChange={(e) => {
                          const files = e.target.files;
                          if (files && files.length > 0) {
                            setAttachmentUploadError(null);
                            processMultipleFileUploads(files, (added, errors) => {
                              if (errors.length > 0) setAttachmentUploadError(errors[0]);
                              if (added.length > 0) {
                                const merged = [...attachments, ...added];
                                handleSingleFieldChange(buildAttachmentFields(merged));
                              }
                            });
                            e.target.value = '';
                          }
                        }}
                      />
                      {attachments.length > 0 ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {attachments.map((att, attIdx) => {
                              const attIsImage = isImageAttachment(att);
                              const meta = getAttachmentFileMeta(att);
                              return (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => setIsAttachmentsPopupOpen(true)}
                                  className="flex items-center gap-2.5 bg-white dark:bg-slate-900 hover:bg-amber-50/60 dark:hover:bg-slate-800 p-2 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs text-left transition cursor-pointer group"
                                  title={`Klik untuk membuka popup lampiran (${att.name})`}
                                >
                                  {attIsImage ? (
                                    <img
                                      src={att.data}
                                      alt={att.name}
                                      className="h-9 w-9 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
                                    />
                                  ) : (
                                    <div
                                      className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 text-sm ${meta.badgeClass}`}
                                    >
                                      <i className={`fa-solid ${meta.icon}`}></i>
                                    </div>
                                  )}
                                  <div className="min-w-0 flex-grow">
                                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
                                      {att.name}
                                    </p>
                                    <span className="text-[10px] font-semibold text-slate-400">
                                      #{attIdx + 1} • {meta.label} • Klik untuk buka
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <label
                              htmlFor="single-modal-attachment"
                              className="px-3 py-1.5 rounded-xl bg-amber-100 dark:bg-amber-950/60 hover:bg-amber-200 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-extrabold cursor-pointer transition inline-flex items-center gap-1.5"
                            >
                              <i className="fa-solid fa-plus"></i>
                              <span>Tambah File Lagi</span>
                            </label>
                            <button
                              type="button"
                              onClick={() => setIsAttachmentsPopupOpen(true)}
                              className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs font-extrabold cursor-pointer transition inline-flex items-center gap-1.5"
                            >
                              <i className="fa-solid fa-folder-open"></i>
                              <span>Kelola / Hapus ({attachments.length})</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <label htmlFor="single-modal-attachment" className="flex flex-col items-center justify-center py-3 cursor-pointer group">
                          <i className="fa-solid fa-cloud-arrow-up text-xl text-slate-400 group-hover:text-yellow-500 mb-1 transition"></i>
                          <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Pilih satu atau beberapa file lampiran</span>
                          <span className="text-[10px] text-slate-400">Foto (Auto-kompres), PDF, Word, Excel (Bisa pilih banyak)</span>
                        </label>
                      )}
                      {attachmentUploadError && (
                        <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 px-1">
                          <i className="fa-solid fa-circle-exclamation"></i>
                          <span>{attachmentUploadError}</span>
                        </p>
                      )}
                    </div>
                  </div>
                );
              }

              if (col === 'ItemName') {
                if (activeTab === 'PurchaseOrder') {
                  return (
                    <div key={col} className="space-y-1.5">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        {col} (dari Request)
                      </label>
                      <div className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold bg-slate-100 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">
                        {val || '-'}
                      </div>
                    </div>
                  );
                }
                const nameSuggestions = isTransactionTab && focusedField === 'ItemName' && String(val).trim().length >= 2
                  ? findMatchingItems(items, String(val), 8)
                  : [];
                return (
                  <div key={col} className="space-y-1.5 relative">
                    <div className="flex justify-between items-center">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">{col}</label>
                      <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800 flex items-center gap-1">
                        <i className="fa-solid fa-text-height"></i> Wrap Text
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      value={val}
                      onFocus={() => setFocusedField('ItemName')}
                      onBlur={() => setFocusedField(null)}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      required={activeTab === 'ItemList'}
                      placeholder={isTransactionTab ? 'Ketik min. 2 karakter untuk mencari nama item...' : 'Enter or select Item Name...'}
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition whitespace-pre-wrap break-words resize-y min-h-[60px]"
                    />
                    {nameSuggestions.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                        {nameSuggestions.map((item, sIdx) => (
                          <button
                            key={`sugg-name-${item.ItemID}-${sIdx}`}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSingleFieldChange('ItemID', item.ItemID);
                              setFocusedField(null);
                            }}
                            className="w-full text-left px-3.5 py-2 text-xs hover:bg-yellow-50 dark:hover:bg-slate-700 transition flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <span className="font-black text-blue-600 dark:text-blue-400 mr-2">{item.ItemID}</span>
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">{item.ItemName}</span>
                            </div>
                            <span className="text-[10px] font-bold text-slate-400 shrink-0">{item.UoM || 'Pcs'}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              if (col === 'Remark' || col === 'Address') {
                return (
                  <div key={col} className="space-y-1.5">
                    <div className="flex justify-between items-center">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        {DEFAULT_COLUMN_LABELS[col] || col}
                      </label>
                      <span className="text-[10px] font-medium text-slate-400">
                        Wrap Text
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      value={val}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      placeholder={col === 'Address' ? 'Masukkan alamat lengkap...' : 'Enter remark or details...'}
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition whitespace-pre-wrap break-words resize-y min-h-[50px]"
                    />
                  </div>
                );
              }

              if (col === 'Supplier') {
                const matchedSup = findSupplierByName(suppliers, val);
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      <i className="fa-solid fa-building mr-1 text-amber-500"></i> Vendor Name (Supplier)
                    </label>
                    <input
                      type="text"
                      list="suppliers-datalist"
                      value={val}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      placeholder="Pilih atau ketik Vendor Name..."
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition"
                    />
                    {activeTab === 'PurchaseOrder' && matchedSup && (
                      <div className="p-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200 space-y-0.5">
                        <p className="font-bold text-emerald-700 dark:text-emerald-300">
                          <i className="fa-solid fa-circle-check mr-1"></i> Auto-isi ke Form PO:
                        </p>
                        <p>{[matchedSup.Address, matchedSup.City].filter(Boolean).join(', ') || '-'}</p>
                        <p>Contact: {matchedSup.ContactPerson || '-'} • Phone: {matchedSup.Phone || '-'} • Email: {matchedSup.Email || '-'}</p>
                      </div>
                    )}
                  </div>
                );
              }

              if (col === 'PlaceOfDelivery') {
                const matchedDest = findShipDestinationByName(shipDestinations, val);
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      <i className="fa-solid fa-map-location-dot mr-1 text-sky-500"></i> Ship Destination
                    </label>
                    <input
                      type="text"
                      list="ship-destinations-datalist"
                      value={val}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      placeholder="Pilih atau ketik Ship Destination..."
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition"
                    />
                    {activeTab === 'PurchaseOrder' && matchedDest && (
                      <div className="p-2.5 rounded-xl bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-[11px] text-sky-900 dark:text-sky-200 space-y-0.5">
                        <p className="font-bold text-sky-700 dark:text-sky-300">
                          <i className="fa-solid fa-circle-check mr-1"></i> Auto-isi ke Form PO:
                        </p>
                        <p>{matchedDest.Address || '-'}</p>
                        <p>Contact: {matchedDest.ContactPerson || '-'} • Phone: {matchedDest.Phone || '-'} • Email: {matchedDest.Email || '-'}</p>
                      </div>
                    )}
                  </div>
                );
              }

              if (col === 'Phone') {
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      <i className="fa-solid fa-phone mr-1 text-slate-400"></i> Phone / Telp
                    </label>
                    <input
                      type="tel"
                      value={val}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      placeholder="Contoh: 021-1234567 / 0812..."
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition"
                    />
                  </div>
                );
              }

              if (col === 'UnitPriceUSD') {
                return (
                  <div key={col} className="space-y-1.5">
                    <div className="flex justify-between items-center">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        {col} ($)
                      </label>
                      <span className="text-[10px] font-extrabold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800">
                        <i className="fa-solid fa-calculator mr-1"></i> Auto-convert to Rp
                      </span>
                    </div>
                    <input
                      type="number"
                      step="any"
                      value={val}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      placeholder="Enter price in USD ($)..."
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-emerald-600 dark:text-emerald-400 transition"
                    />
                  </div>
                );
              }

              if (col === 'UnitPriceIDR') {
                return (
                  <div key={col} className="space-y-1.5">
                    <div className="flex justify-between items-center">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        {col} (Rp)
                      </label>
                      <span className="text-[10px] font-medium text-slate-400">
                        Target Rupiah
                      </span>
                    </div>
                    <input
                      type="number"
                      value={val}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      placeholder="Enter price in IDR (Rp)..."
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-blue-600 dark:text-blue-400 transition"
                    />
                  </div>
                );
              }

              if (col === 'Email') {
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      <i className="fa-solid fa-envelope mr-1 text-slate-400"></i> Alamat Email
                    </label>
                    <input
                      type="email"
                      value={val}
                      onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                      placeholder="user@silvercitydrilling.co.id"
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition"
                    />
                  </div>
                );
              }

              if (col === 'Role') {
                const currentRole = val || 'Operator';
                const targetIsPrimary = isPrimarySuperAdmin(editingRecord.Username);
                const showSuperAdminOpt = canManageSuperAdmin || String(currentRole).toLowerCase() === 'super admin';
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      <i className="fa-solid fa-briefcase mr-1 text-slate-400"></i> Role / Peran
                    </label>
                    <select
                      value={currentRole}
                      disabled={targetIsPrimary}
                      onChange={(e) => {
                        const nextRole = e.target.value;
                        if (nextRole === 'Super Admin') {
                          handleSingleFieldChange({
                            Role: 'Super Admin',
                            AccessMode: 'super_admin',
                            EditableTabs: [...ALL_EDITABLE_MODULES],
                            IsSuperAdmin: true,
                          });
                        } else if (String(currentRole).toLowerCase() === 'super admin') {
                          handleSingleFieldChange({
                            Role: nextRole,
                            AccessMode: 'full_edit',
                            EditableTabs: [...ALL_EDITABLE_MODULES],
                            IsSuperAdmin: false,
                          });
                        } else {
                          handleSingleFieldChange(col, nextRole);
                        }
                      }}
                      className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition cursor-pointer disabled:opacity-60"
                    >
                      <option value="Operator">Operator</option>
                      <option value="Materialman">Materialman</option>
                      <option value="Staff">Staff</option>
                      <option value="Rig Manager">Rig Manager</option>
                      <option value="Country Manager">Country Manager</option>
                      <option value="Director">Director</option>
                      <option value="Viewer">Viewer</option>
                      <option value="Admin">Admin</option>
                      {showSuperAdminOpt && <option value="Super Admin">Super Admin</option>}
                    </select>
                  </div>
                );
              }

              if (col === 'Password') {
                return (
                  <div key={col} className="space-y-1.5">
                    <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      <i className="fa-solid fa-lock mr-1 text-slate-400"></i> Password
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={val}
                        onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                        required
                        placeholder="Enter password..."
                        className="w-full pl-4 pr-12 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(prev => !prev)}
                        title={showPassword ? 'Sembunyikan password' : 'Intip password'}
                        aria-label={showPassword ? 'Sembunyikan password' : 'Intip password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70 rounded-xl p-1.5 transition cursor-pointer"
                      >
                        <i className={`fa-solid ${showPassword ? 'fa-eye-slash' : 'fa-eye'} text-sm`}></i>
                      </button>
                    </div>
                  </div>
                );
              }

              if (col === 'Permissions') {
                const resolved = resolveUserPermissions(editingRecord);
                const targetIsPrimary = isPrimarySuperAdmin(editingRecord.Username);
                const targetIsSuper = resolved.mode === 'super_admin';
                const isPermLocked = targetIsPrimary || (targetIsSuper && !canManageSuperAdmin);
                const setMode = (nextMode: AccessMode) => {
                  if (isPermLocked) return;
                  if (nextMode === 'super_admin') {
                    handleSingleFieldChange({
                      AccessMode: 'super_admin',
                      EditableTabs: [...ALL_EDITABLE_MODULES],
                      IsSuperAdmin: true,
                    });
                  } else if (nextMode === 'view_only') {
                    handleSingleFieldChange({
                      AccessMode: 'view_only',
                      EditableTabs: [],
                      IsSuperAdmin: false,
                      ...(String(editingRecord.Role || '').toLowerCase() === 'super admin' ? { Role: 'Viewer' } : {}),
                    });
                  } else if (nextMode === 'full_edit') {
                    handleSingleFieldChange({
                      AccessMode: 'full_edit',
                      EditableTabs: [...ALL_EDITABLE_MODULES],
                      IsSuperAdmin: false,
                      ...(String(editingRecord.Role || '').toLowerCase() === 'super admin' ? { Role: 'Admin' } : {}),
                    });
                  } else {
                    const nextTabs = resolved.editableTabs.length > 0 ? resolved.editableTabs : ['MaterialReceive', 'MaterialIssued'];
                    handleSingleFieldChange({
                      AccessMode: 'custom',
                      EditableTabs: nextTabs,
                      IsSuperAdmin: false,
                      ...(String(editingRecord.Role || '').toLowerCase() === 'super admin' ? { Role: 'Admin' } : {}),
                    });
                  }
                };
                const toggleMod = (modKey: EditableModule) => {
                  if (isPermLocked) return;
                  const nextTabs = resolved.editableTabs.includes(modKey)
                    ? resolved.editableTabs.filter((m) => m !== modKey)
                    : [...resolved.editableTabs, modKey];
                  handleSingleFieldChange({
                    AccessMode: nextTabs.length === 0 ? 'view_only' : 'custom',
                    EditableTabs: nextTabs,
                    IsSuperAdmin: false,
                  });
                };

                const permOptions: { id: AccessMode; label: string; icon: string }[] = [
                  { id: 'view_only', label: 'Hanya Lihat', icon: 'fa-eye' },
                  { id: 'custom', label: 'Edit Pilihan', icon: 'fa-sliders' },
                  { id: 'full_edit', label: 'Edit Semua', icon: 'fa-shield-halved' },
                  ...((canManageSuperAdmin || targetIsSuper)
                    ? [{ id: 'super_admin' as AccessMode, label: 'Super Admin', icon: 'fa-crown' }]
                    : []),
                ];

                return (
                  <div key={col} className="space-y-2.5 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                        <i className="fa-solid fa-user-shield mr-1.5 text-amber-500"></i> Izin Akun (Hak Edit)
                      </label>
                      {targetIsSuper && (
                        <span className="text-[11px] font-extrabold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5 rounded-lg inline-flex items-center gap-1">
                          <i className="fa-solid fa-crown text-[10px]"></i>
                          {targetIsPrimary ? 'Super Admin Utama' : 'Super Admin'}
                        </span>
                      )}
                    </div>

                    <div className={`grid ${permOptions.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'} gap-2`}>
                      {permOptions.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isPermLocked}
                          onClick={() => setMode(opt.id)}
                          className={`py-2.5 px-2.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${
                            resolved.mode === opt.id
                              ? opt.id === 'super_admin'
                                ? 'bg-amber-400 text-slate-950 border-amber-500 shadow-xs'
                                : 'bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950 border-slate-900 dark:border-amber-400 shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                          }`}
                        >
                          <i className={`fa-solid ${opt.icon}`}></i>
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>

                    {resolved.mode === 'custom' && !isPermLocked && (
                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                            Centang modul yang boleh diedit (lainnya hanya lihat):
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleSingleFieldChange({ AccessMode: 'custom', EditableTabs: [...OPERATIONAL_MODULES], IsSuperAdmin: false })
                            }
                            className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            Semua Operasional
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {EDITABLE_MODULES.map((mod) => {
                            const checked = resolved.editableTabs.includes(mod.key);
                            return (
                              <label
                                key={mod.key}
                                className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition ${
                                  checked
                                    ? 'bg-indigo-50/70 dark:bg-indigo-950/50 border-indigo-400 dark:border-indigo-500 text-indigo-900 dark:text-indigo-200'
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleMod(mod.key)}
                                  className="w-4 h-4 accent-indigo-600 rounded cursor-pointer"
                                />
                                <i className={`fa-solid ${mod.icon} text-xs`}></i>
                                <span>{mod.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              }

              if (col === 'Category') {
                return (
                  <div key={col} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        {DEFAULT_COLUMN_LABELS[col] || col}
                      </label>
                      {existingCategories.length > 0 && (
                        <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                          {existingCategories.length} category tersedia
                        </span>
                      )}
                    </div>
                    <CategoryCombobox
                      value={String(val || '')}
                      categories={existingCategories}
                      onChange={(nextVal) => handleSingleFieldChange('Category', nextVal)}
                      placeholder="Pilih dari daftar category atau ketik baru..."
                    />
                  </div>
                );
              }

              if (col === 'UpdatedBy') {
                return null;
              }

              const fieldLabel = DEFAULT_COLUMN_LABELS[col] || col;
              return (
                <div key={col} className="space-y-1.5">
                  <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">{fieldLabel}</label>
                  <input
                    type={col.includes('Price') || col.includes('Stock') || col === 'Qty' ? 'number' : 'text'}
                    step={col.includes('Price') || col.includes('Stock') || col === 'Qty' ? 'any' : undefined}
                    value={val}
                    onChange={(e) => handleSingleFieldChange(col, e.target.value)}
                    required={col === primaryKeyCol}
                    className="w-full px-4 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition"
                  />
                </div>
              );
            })}
          </div>

          {/* Footer Actions */}
          <div className="p-4 sm:p-5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-sm font-bold hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-6 py-3 rounded-2xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black text-sm shadow-md shadow-amber-400/20 transition cursor-pointer flex items-center gap-2"
            >
              <i className="fa-solid fa-floppy-disk"></i>
              Save Changes
            </button>
          </div>
        </form>
      </div>

      {isAttachmentsPopupOpen && (
        <AttachmentsModal
          title={`Lampiran ${editingRecord[primaryKeyCol] || activeTab}`}
          subtitle={`${activeTab}${editingRecord.ItemName ? ` • ${editingRecord.ItemName}` : ''}`}
          attachments={getRowAttachments(editingRecord)}
          canEdit={true}
          onClose={() => setIsAttachmentsPopupOpen(false)}
          onUpdateAttachments={(next) => {
            handleSingleFieldChange(buildAttachmentFields(next));
          }}
          onError={(msg) => setAttachmentUploadError(msg)}
        />
      )}
    </div>
  );
};

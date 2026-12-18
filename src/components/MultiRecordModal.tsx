import React, { useMemo, useState } from 'react';
import { DEFAULT_COLUMN_LABELS, RecordRow, TabName, TAB_SCHEMAS } from '../types';
import { ALL_EDITABLE_MODULES, OPERATIONAL_MODULES, resolveUserPermissions } from '../utils/permissions';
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
import {
  ISSUED_DEPARTMENTS,
  PO_PAYMENT_STATUSES,
  formatIdrPayment,
  normalizeIssuedDepartment,
  normalizePoStatus,
} from '../utils/purchaseOrder';

interface MultiRecordModalProps {
  activeTab: TabName;
  multiRows: RecordRow[];
  setMultiRows: React.Dispatch<React.SetStateAction<RecordRow[]>>;
  items?: RecordRow[];
  canManageSuperAdmin?: boolean;
  onClose: () => void;
  onSave: () => void;
  handleMultiRowChange: (index: number, field: string | Record<string, any>, val?: any) => void;
  addMultiRow: () => void;
  onOpenQrScanner?: (rowIndex?: number) => void;
}

export const MultiRecordModal: React.FC<MultiRecordModalProps> = ({
  activeTab,
  multiRows,
  setMultiRows,
  items = [],
  canManageSuperAdmin = false,
  onClose,
  onSave,
  handleMultiRowChange,
  addMultiRow,
  onOpenQrScanner
}) => {
  const [focusedCell, setFocusedCell] = useState<{ idx: number; field: 'ItemID' | 'ItemName' } | null>(null);
  const [revealedPasswordRows, setRevealedPasswordRows] = useState<Record<number, boolean>>({});
  const [attachmentModalRowIdx, setAttachmentModalRowIdx] = useState<number | null>(null);
  const [attachmentUploadError, setAttachmentUploadError] = useState<string | null>(null);
  const existingCategories = useMemo(
    () => getExistingCategories(items, multiRows),
    [items, multiRows]
  );
  const isTransactionTab = ['MaterialRequest', 'PurchaseOrder', 'MaterialReceive', 'MaterialIssued'].includes(activeTab);
  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 z-50 animate-fadeIn">
      <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-[96vw] xl:max-w-7xl w-full overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[92vh] text-slate-800 dark:text-slate-100">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 sm:px-6 py-4 flex justify-between items-center shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center text-lg font-bold shadow-xs">
              <i className="fa-solid fa-layer-group"></i>
            </div>
            <div>
              <h3 className="font-extrabold text-sm sm:text-base uppercase tracking-wider text-white">
                Batch Record Entry - {activeTab}
              </h3>
              <p className="text-xs text-slate-400 font-medium">Add multiple line items in a single operation</p>
            </div>
            {onOpenQrScanner && (activeTab === 'MaterialReceive' || activeTab === 'MaterialIssued') && (
              <button
                type="button"
                onClick={() => onOpenQrScanner()}
                className="ml-2 px-3.5 py-2 bg-yellow-400 hover:bg-yellow-500 text-slate-950 rounded-xl text-xs font-black transition flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <i className="fa-solid fa-qrcode"></i> Scan QR & Append
              </button>
            )}
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white text-xl cursor-pointer px-2">&times;</button>
        </div>

        {/* Form Body */}
        <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-grow">
          <div className="max-h-[60vh] overflow-auto border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs">
            <table className="w-full min-w-[780px] text-left text-sm border-collapse">
              <thead className="bg-slate-100 dark:bg-slate-800 uppercase text-xs text-slate-700 dark:text-slate-200 font-extrabold sticky top-0 z-10 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="p-3.5 w-12 text-center">#</th>
                  {(TAB_SCHEMAS[activeTab] || []).filter((col) => col !== 'UpdatedBy' && col !== 'Comments').map((col, cIdx) => (
                    <th key={`multi-hdr-${col}-${cIdx}`} className="p-3.5 whitespace-nowrap min-w-[140px]">
                      {DEFAULT_COLUMN_LABELS[col] || col}
                    </th>
                  ))}
                  <th className="p-3.5 text-center w-14">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {multiRows.map((r, idx) => (
                  <tr key={`multi-row-${idx}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition">
                    <td className="p-3 text-center font-bold text-sm text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-900/50">
                      {idx + 1}
                    </td>
                    {(TAB_SCHEMAS[activeTab] || []).filter((col) => col !== 'UpdatedBy' && col !== 'Comments').map((col, cIdx) => {
                      const val = r[col] !== undefined ? r[col] : '';

                      if (col === 'ItemID') {
                        const isCellFocused = focusedCell?.idx === idx && focusedCell?.field === 'ItemID';
                        const idSuggestions = isTransactionTab && isCellFocused && String(val).trim().length >= 2
                          ? findMatchingItems(items, String(val), 6)
                          : [];
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2 relative">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                list="items-id-datalist"
                                value={val}
                                onFocus={() => setFocusedCell({ idx, field: 'ItemID' })}
                                onBlur={() => setFocusedCell(null)}
                                onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                                placeholder="Min. 2 karakter..."
                                className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 font-bold text-blue-600 dark:text-blue-400 outline-none focus:ring-1 focus:ring-yellow-400"
                              />
                              {onOpenQrScanner && (
                                <button
                                  type="button"
                                  onClick={() => onOpenQrScanner(idx)}
                                  title="Scan QR to populate this row"
                                  className="p-2 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 text-blue-600 dark:text-blue-400 rounded-xl text-xs shrink-0 cursor-pointer border border-blue-200 dark:border-blue-800"
                                >
                                  <i className="fa-solid fa-qrcode"></i>
                                </button>
                              )}
                            </div>
                            {idSuggestions.length > 0 && (
                              <div className="absolute left-2 top-full mt-0.5 z-30 min-w-[270px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                                {idSuggestions.map((item, sIdx) => (
                                  <button
                                    key={`multi-sugg-id-${idx}-${item.ItemID}-${sIdx}`}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      handleMultiRowChange(idx, 'ItemID', item.ItemID);
                                      setFocusedCell(null);
                                    }}
                                    className="w-full text-left px-3.5 py-2 text-xs hover:bg-yellow-50 dark:hover:bg-slate-700 transition flex items-center justify-between gap-2 cursor-pointer"
                                  >
                                    <div className="min-w-0 truncate">
                                      <span className="font-black text-blue-600 dark:text-blue-400 mr-1.5">{item.ItemID}</span>
                                      <span className="font-medium text-slate-800 dark:text-slate-100">{item.ItemName}</span>
                                    </div>
                                    <span className="text-[10px] font-bold text-slate-400 shrink-0">{item.UoM || 'Pcs'}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </td>
                        );
                      }

                      if (col === 'ItemName') {
                        const isCellFocused = focusedCell?.idx === idx && focusedCell?.field === 'ItemName';
                        const nameSuggestions = isTransactionTab && isCellFocused && String(val).trim().length >= 2
                          ? findMatchingItems(items, String(val), 6)
                          : [];
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2.5 min-w-[260px] relative">
                            <textarea
                              rows={2}
                              value={val}
                              onFocus={() => setFocusedCell({ idx, field: 'ItemName' })}
                              onBlur={() => setFocusedCell(null)}
                              onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                              placeholder={isTransactionTab ? 'Ketik min. 2 karakter...' : 'Item Name'}
                              className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-yellow-400 whitespace-pre-wrap break-words resize-y min-h-[44px]"
                            />
                            {nameSuggestions.length > 0 && (
                              <div className="absolute left-2 right-2 top-full mt-0.5 z-30 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                                {nameSuggestions.map((item, sIdx) => (
                                  <button
                                    key={`multi-sugg-name-${idx}-${item.ItemID}-${sIdx}`}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      handleMultiRowChange(idx, 'ItemID', item.ItemID);
                                      setFocusedCell(null);
                                    }}
                                    className="w-full text-left px-3.5 py-2 text-xs hover:bg-yellow-50 dark:hover:bg-slate-700 transition flex items-center justify-between gap-2 cursor-pointer"
                                  >
                                    <div className="min-w-0 truncate">
                                      <span className="font-black text-blue-600 dark:text-blue-400 mr-1.5">{item.ItemID}</span>
                                      <span className="font-medium text-slate-800 dark:text-slate-100">{item.ItemName}</span>
                                    </div>
                                    <span className="text-[10px] font-bold text-slate-400 shrink-0">{item.UoM || 'Pcs'}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </td>
                        );
                      }

                      if (col === 'Remark' || col === 'Address') {
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2.5 min-w-[220px]">
                            <textarea
                              rows={2}
                              value={val}
                              onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                              placeholder={col === 'Address' ? 'Alamat lengkap...' : 'Remark'}
                              className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-yellow-400 whitespace-pre-wrap break-words resize-y min-h-[44px]"
                            />
                          </td>
                        );
                      }

                      if (col === 'Photo') {
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2 min-w-[150px]">
                            <div className="flex items-center gap-1.5">
                              {val ? (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <img
                                    src={val}
                                    alt="Preview"
                                    className="w-8 h-8 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shadow-xs"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleMultiRowChange(idx, col, '')}
                                    className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/60 p-1 rounded-lg cursor-pointer transition"
                                    title="Hapus Foto"
                                  >
                                    <i className="fa-solid fa-trash-can text-xs"></i>
                                  </button>
                                </div>
                              ) : null}
                              <label className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-[10px] font-bold cursor-pointer transition border border-slate-200 dark:border-slate-700 flex items-center gap-1 shrink-0">
                                <i className="fa-solid fa-camera text-amber-500"></i> {val ? 'Ganti' : 'Upload'}
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) {
                                      processFileUpload(file, (result) => {
                                        handleMultiRowChange(idx, col, result);
                                      });
                                      e.target.value = '';
                                    }
                                  }}
                                />
                              </label>
                            </div>
                          </td>
                        );
                      }

                      if (col === 'Attachment') {
                        const rowAttachments = getRowAttachments(r);
                        const firstAtt = rowAttachments[0];
                        const firstIsImg = isImageAttachment(firstAtt);
                        const firstMeta = getAttachmentFileMeta(firstAtt);
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2 min-w-[185px]">
                            <div className="flex items-center gap-1.5">
                              {rowAttachments.length > 0 && firstAtt && (
                                <button
                                  type="button"
                                  onClick={() => setAttachmentModalRowIdx(idx)}
                                  title={`Lihat semua ${rowAttachments.length} lampiran`}
                                  className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-900 hover:bg-amber-50/70 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 p-1 pr-2 rounded-xl text-[10px] font-bold shrink-0 shadow-2xs transition cursor-pointer"
                                >
                                  <div className="relative shrink-0">
                                    {firstIsImg ? (
                                      <img
                                        src={firstAtt.data}
                                        alt={firstAtt.name}
                                        className="w-8 h-8 object-cover rounded-lg border border-slate-200 dark:border-slate-700"
                                      />
                                    ) : (
                                      <div
                                        className={`w-8 h-8 rounded-lg border flex items-center justify-center ${firstMeta.badgeClass}`}
                                      >
                                        <i className={`fa-solid ${firstMeta.icon} text-xs`}></i>
                                      </div>
                                    )}
                                    {rowAttachments.length > 1 && (
                                      <span className="absolute -top-1.5 -right-1.5 px-1 min-w-[16px] h-4 rounded-full bg-indigo-600 text-white text-[9px] font-black flex items-center justify-center border border-white dark:border-slate-900">
                                        {rowAttachments.length}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-col text-left min-w-0 max-w-[85px]">
                                    <span className="truncate text-slate-800 dark:text-slate-100 font-extrabold">
                                      {rowAttachments.length > 1
                                        ? `${rowAttachments.length} Lampiran`
                                        : firstAtt.name}
                                    </span>
                                    <span className="text-[9px] text-indigo-600 dark:text-indigo-400 font-bold">
                                      Buka Popup
                                    </span>
                                  </div>
                                </button>
                              )}

                              <label className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-[10px] font-bold cursor-pointer transition border border-slate-200 dark:border-slate-700 flex items-center gap-1 shrink-0">
                                <i className="fa-solid fa-upload text-amber-500"></i>
                                {rowAttachments.length > 0 ? '+ Tambah' : 'Upload'}
                                <input
                                  type="file"
                                  multiple
                                  accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z"
                                  className="hidden"
                                  onChange={(e) => {
                                    const files = e.target.files;
                                    if (files && files.length > 0) {
                                      setAttachmentUploadError(null);
                                      processMultipleFileUploads(files, (added, errors) => {
                                        if (errors.length > 0) setAttachmentUploadError(errors[0]);
                                        if (added.length > 0) {
                                          const merged = [...rowAttachments, ...added];
                                          handleMultiRowChange(idx, buildAttachmentFields(merged));
                                        }
                                      });
                                      e.target.value = '';
                                    }
                                  }}
                                />
                              </label>
                            </div>
                          </td>
                        );
                      }

                      if (col === 'Status') {
                        if (activeTab === 'PurchaseOrder') {
                          const poStatus = normalizePoStatus(val);
                          return (
                            <td key={`multi-cell-${col}-${cIdx}`} className="p-2 min-w-[165px]">
                              <select
                                value={poStatus}
                                onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                                className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold outline-none cursor-pointer"
                              >
                                {PO_PAYMENT_STATUSES.map((st) => (
                                  <option key={st} value={st}>{st}</option>
                                ))}
                              </select>
                            </td>
                          );
                        }
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2">
                            <select
                              value={val || 'Pending'}
                              onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                              className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold outline-none"
                            >
                              <option value="Pending">Pending</option>
                              <option value="Approve">Approve</option>
                              <option value="Approved">Approved</option>
                              <option value="Receive">Receive</option>
                              <option value="Cancelled">Cancelled</option>
                            </select>
                          </td>
                        );
                      }

                      if (activeTab === 'PurchaseOrder' && col === 'Payment') {
                        const poStatus = normalizePoStatus(r.Status);
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2 min-w-[175px]">
                            {poStatus === 'No Payment Yet' ? (
                              <input
                                type="text"
                                value=""
                                disabled
                                placeholder="-"
                                className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-100 dark:bg-slate-800/40 text-slate-400 text-center cursor-not-allowed"
                              />
                            ) : poStatus === 'Full Payment' ? (
                              <div
                                title="Otomatis terisi sesuai Grand Total pada Form PO"
                                className="w-full border border-emerald-200 dark:border-emerald-800 rounded-xl px-3 py-2.5 text-sm font-black bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 whitespace-nowrap"
                              >
                                {formatIdrPayment(val) || 'Rp 0'}
                              </div>
                            ) : (
                              <div className="relative flex items-center">
                                <span className="absolute left-3 text-xs font-extrabold text-slate-400">Rp</span>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={val}
                                  onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                                  placeholder="Jumlah DP..."
                                  className="w-full border border-amber-300 dark:border-amber-700 rounded-xl pl-9 pr-3 py-2.5 text-sm font-bold bg-amber-50/40 dark:bg-slate-800 text-slate-900 dark:text-slate-100 outline-none focus:ring-1 focus:ring-yellow-400"
                                />
                              </div>
                            )}
                          </td>
                        );
                      }

                      if (activeTab === 'MaterialIssued' && col === 'Department') {
                        const normDept = normalizeIssuedDepartment(val);
                        const hasCustomLegacy =
                          normDept !== '' &&
                          !(ISSUED_DEPARTMENTS as readonly string[]).includes(normDept);
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2 min-w-[145px]">
                            <select
                              value={normDept || 'Drilling'}
                              onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                              className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold outline-none cursor-pointer"
                            >
                              {ISSUED_DEPARTMENTS.map((dept) => (
                                <option key={dept} value={dept}>{dept}</option>
                              ))}
                              {hasCustomLegacy && (
                                <option value={normDept}>{normDept}</option>
                              )}
                            </select>
                          </td>
                        );
                      }

                      if (col === 'Priority') {
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2">
                            <select
                              value={val || 'Normal'}
                              onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                              className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold outline-none"
                            >
                              <option value="Normal">Normal</option>
                              <option value="High">High</option>
                              <option value="Urgent">Urgent</option>
                            </select>
                          </td>
                        );
                      }

                      if (col === 'Role') {
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2">
                            <select
                              value={val || 'Operator'}
                              onChange={(e) => {
                                const nextRole = e.target.value;
                                if (nextRole === 'Super Admin') {
                                  handleMultiRowChange(idx, {
                                    Role: 'Super Admin',
                                    AccessMode: 'super_admin',
                                    EditableTabs: [...ALL_EDITABLE_MODULES],
                                    IsSuperAdmin: true,
                                  });
                                } else {
                                  handleMultiRowChange(idx, col, nextRole);
                                }
                              }}
                              className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold outline-none"
                            >
                              <option value="Operator">Operator</option>
                              <option value="Materialman">Materialman</option>
                              <option value="Staff">Staff</option>
                              <option value="Rig Manager">Rig Manager</option>
                              <option value="Country Manager">Country Manager</option>
                              <option value="Director">Director</option>
                              <option value="Viewer">Viewer</option>
                              <option value="Admin">Admin</option>
                              {canManageSuperAdmin && <option value="Super Admin">Super Admin</option>}
                            </select>
                          </td>
                        );
                      }

                      if (col === 'Email') {
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2 min-w-[170px]">
                            <input
                              type="email"
                              value={val}
                              onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                              placeholder="user@example.com"
                              className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-yellow-400"
                            />
                          </td>
                        );
                      }

                      if (col === 'Password') {
                        const isRevealed = !!revealedPasswordRows[idx];
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2 min-w-[160px]">
                            <div className="relative flex items-center">
                              <input
                                type={isRevealed ? 'text' : 'password'}
                                value={val}
                                onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                                placeholder="••••••••"
                                className="w-full border border-slate-200 dark:border-slate-700 rounded-xl pl-3 pr-10 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-mono outline-none focus:ring-1 focus:ring-yellow-400"
                              />
                              <button
                                type="button"
                                onClick={() => setRevealedPasswordRows(prev => ({ ...prev, [idx]: !prev[idx] }))}
                                title={isRevealed ? 'Sembunyikan password' : 'Intip password'}
                                aria-label={isRevealed ? 'Sembunyikan password' : 'Intip password'}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70 rounded-lg p-1.5 transition cursor-pointer"
                              >
                                <i className={`fa-solid ${isRevealed ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                              </button>
                            </div>
                          </td>
                        );
                      }

                      if (col === 'Permissions') {
                        const resolved = resolveUserPermissions(r);
                        const selectVal =
                          resolved.mode === 'super_admin'
                            ? 'super_admin'
                            : resolved.mode === 'view_only'
                            ? 'view_only'
                            : resolved.mode === 'full_edit'
                            ? 'full_edit'
                            : 'operational';
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2 min-w-[175px]">
                            <select
                              value={selectVal}
                              onChange={(e) => {
                                const choice = e.target.value;
                                if (choice === 'super_admin') {
                                  handleMultiRowChange(idx, {
                                    AccessMode: 'super_admin',
                                    EditableTabs: [...ALL_EDITABLE_MODULES],
                                    IsSuperAdmin: true,
                                  });
                                } else if (choice === 'view_only') {
                                  handleMultiRowChange(idx, { AccessMode: 'view_only', EditableTabs: [], IsSuperAdmin: false });
                                } else if (choice === 'full_edit') {
                                  handleMultiRowChange(idx, { AccessMode: 'full_edit', EditableTabs: [...ALL_EDITABLE_MODULES], IsSuperAdmin: false });
                                } else {
                                  handleMultiRowChange(idx, { AccessMode: 'custom', EditableTabs: [...OPERATIONAL_MODULES], IsSuperAdmin: false });
                                }
                              }}
                              className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold outline-none cursor-pointer"
                            >
                              <option value="view_only" className="dark:bg-slate-800">Hanya Lihat (View Only)</option>
                              <option value="operational" className="dark:bg-slate-800">Edit Operasional</option>
                              <option value="full_edit" className="dark:bg-slate-800">Edit Semua (Full)</option>
                              {canManageSuperAdmin && (
                                <option value="super_admin" className="dark:bg-slate-800">Super Admin</option>
                              )}
                            </select>
                          </td>
                        );
                      }

                      if (col === 'Category') {
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2 min-w-[220px]">
                            <CategoryCombobox
                              value={String(val || '')}
                              categories={existingCategories}
                              compact={true}
                              onChange={(nextVal) => handleMultiRowChange(idx, 'Category', nextVal)}
                              placeholder="Pilih / ketik category..."
                            />
                          </td>
                        );
                      }

                      if (col.includes('Date')) {
                        return (
                          <td key={`multi-cell-${col}-${cIdx}`} className="p-2">
                            <input
                              type="date"
                              value={val}
                              onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                              className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-medium outline-none"
                            />
                          </td>
                        );
                      }

                      return (
                        <td key={`multi-cell-${col}-${cIdx}`} className="p-2">
                          <input
                            type={col.includes('Price') || col.includes('Stock') || col === 'Qty' ? 'number' : col === 'Phone' ? 'tel' : 'text'}
                            list={
                              col === 'Supplier'
                                ? 'suppliers-datalist'
                                : col === 'PlaceOfDelivery'
                                ? 'ship-destinations-datalist'
                                : undefined
                            }
                            value={val}
                            onChange={(e) => handleMultiRowChange(idx, col, e.target.value)}
                            className="w-full border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-yellow-400"
                          />
                        </td>
                      );
                    })}
                    <td className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => setMultiRows(prev => prev.filter((_, i) => i !== idx))}
                        className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-900 transition flex items-center justify-center cursor-pointer text-xs"
                        title="Delete row"
                      >
                        <i className="fa-solid fa-trash"></i>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col sm:flex-row justify-between items-center gap-3 pt-2">
            <button
              type="button"
              onClick={addMultiRow}
              className="w-full sm:w-auto px-5 py-2.5 bg-slate-900 dark:bg-slate-800 text-white rounded-2xl text-sm font-bold hover:bg-slate-800 dark:hover:bg-slate-700 transition flex items-center justify-center gap-2 cursor-pointer border border-slate-700"
            >
              <i className="fa-solid fa-plus text-xs"></i> Add More Row
            </button>
            <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-2xl text-sm font-bold hover:bg-slate-200 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onSave}
                className="px-6 py-2.5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-2xl text-sm font-black shadow-md shadow-amber-400/20 transition cursor-pointer flex items-center gap-2"
              >
                <i className="fa-solid fa-check"></i> Save All {multiRows.length} Items
              </button>
            </div>
          </div>
          {attachmentUploadError && (
            <div className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <i className="fa-solid fa-circle-exclamation"></i>
                {attachmentUploadError}
              </span>
              <button
                type="button"
                onClick={() => setAttachmentUploadError(null)}
                className="text-rose-500 hover:text-rose-700 cursor-pointer px-1"
              >
                &times;
              </button>
            </div>
          )}
        </div>
      </div>

      {attachmentModalRowIdx !== null && multiRows[attachmentModalRowIdx] && (
        <AttachmentsModal
          title={`Lampiran Baris #${attachmentModalRowIdx + 1}`}
          subtitle={`${activeTab}${
            multiRows[attachmentModalRowIdx][(TAB_SCHEMAS[activeTab] || [])[0]]
              ? ` • ${multiRows[attachmentModalRowIdx][(TAB_SCHEMAS[activeTab] || [])[0]]}`
              : ''
          }`}
          attachments={getRowAttachments(multiRows[attachmentModalRowIdx])}
          canEdit={true}
          onClose={() => setAttachmentModalRowIdx(null)}
          onUpdateAttachments={(next) => {
            handleMultiRowChange(attachmentModalRowIdx, buildAttachmentFields(next));
          }}
          onError={(msg) => setAttachmentUploadError(msg)}
        />
      )}
    </div>
  );
};

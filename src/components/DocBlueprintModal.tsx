import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CompanyHeader, DocHeader, RecordRow, TabName } from '../types';
import { calculateIssuedStockOnHand } from '../utils/stock';
import { findShipDestinationByName, findSupplierByName } from '../utils/purchaseOrder';
import { DEFAULT_EXCHANGE_RATE, parseFlexiblePriceInput } from '../utils/currency';

export interface SaveDocFormOptions {
  silent?: boolean;
  closeAfter?: boolean;
  header?: DocHeader;
  items?: RecordRow[];
  company?: CompanyHeader;
  toastMessage?: string;
}

const stripAuditKeys = (obj: Record<string, any> | undefined | null) => {
  if (!obj || typeof obj !== 'object') return {};
  const { UpdatedBy: _uBy, UpdatedAt: _uAt, UpdatedAtISO: _uIso, ...rest } = obj;
  return rest;
};

const buildDocFingerprint = (
  company: CompanyHeader,
  header: DocHeader,
  docItems: RecordRow[]
): string => {
  try {
    return JSON.stringify({
      company,
      header: stripAuditKeys(header),
      items: docItems.map((row) => stripAuditKeys(row)),
    });
  } catch {
    return '';
  }
};

interface DocBlueprintModalProps {
  activeTab?: TabName;
  printDocId: string;
  companyHeader: CompanyHeader;
  setCompanyHeader: React.Dispatch<React.SetStateAction<CompanyHeader>>;
  printDocHeader: DocHeader;
  setPrintDocHeader: React.Dispatch<React.SetStateAction<DocHeader>>;
  printDocItems: RecordRow[];
  setPrintDocItems: React.Dispatch<React.SetStateAction<RecordRow[]>>;
  isHeaderEditMode: boolean;
  setIsHeaderEditMode: React.Dispatch<React.SetStateAction<boolean>>;
  items?: RecordRow[];
  receives?: RecordRow[];
  issued?: RecordRow[];
  suppliers?: RecordRow[];
  shipDestinations?: RecordRow[];
  onClose: () => void;
  onSaveDocForm: (options?: SaveDocFormOptions) => void;
  canEdit?: boolean;
  requestCommentCount?: number;
  onOpenRequestComments?: (requestId: string) => void;
}

export const DocBlueprintModal: React.FC<DocBlueprintModalProps> = ({
  activeTab,
  printDocId,
  companyHeader,
  setCompanyHeader,
  printDocHeader,
  setPrintDocHeader,
  printDocItems,
  setPrintDocItems,
  isHeaderEditMode,
  setIsHeaderEditMode,
  items = [],
  receives = [],
  issued = [],
  suppliers = [],
  shipDestinations = [],
  onClose,
  onSaveDocForm,
  canEdit = true,
  requestCommentCount = 0,
  onOpenRequestComments
}) => {
  const effectiveEditMode = canEdit && isHeaderEditMode;

  const currentFingerprint = useMemo(
    () => buildDocFingerprint(companyHeader, printDocHeader, printDocItems),
    [companyHeader, printDocHeader, printDocItems]
  );
  const lastSavedFingerprintRef = useRef<string>(currentFingerprint);
  const latestPayloadRef = useRef({
    company: companyHeader,
    header: printDocHeader,
    items: printDocItems,
    fingerprint: currentFingerprint,
  });
  latestPayloadRef.current = {
    company: companyHeader,
    header: printDocHeader,
    items: printDocItems,
    fingerprint: currentFingerprint,
  };
  const autoSaveTimerRef = useRef<number | null>(null);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  const clearAutoSaveTimer = () => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  };

  const flushAutoSave = (opts: { silent: boolean; closeAfter: boolean; toastMessage?: string }) => {
    clearAutoSaveTimer();
    if (!canEdit) return false;
    const latest = latestPayloadRef.current;
    if (latest.fingerprint === lastSavedFingerprintRef.current) {
      return false;
    }
    lastSavedFingerprintRef.current = latest.fingerprint;
    onSaveDocForm({
      silent: opts.silent,
      closeAfter: opts.closeAfter,
      toastMessage: opts.toastMessage,
      header: latest.header,
      items: latest.items,
      company: latest.company,
    });
    if (!opts.closeAfter) {
      setAutoSaveStatus('saved');
    }
    return true;
  };

  useEffect(() => {
    if (!canEdit) return;
    if (currentFingerprint === lastSavedFingerprintRef.current) return;

    setAutoSaveStatus('saving');
    clearAutoSaveTimer();
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      flushAutoSave({ silent: true, closeAfter: false });
    }, 700);

    return () => {
      clearAutoSaveTimer();
    };
  }, [currentFingerprint, canEdit]);

  const handleToggleEditMode = () => {
    if (isHeaderEditMode) {
      flushAutoSave({ silent: true, closeAfter: false });
    }
    setIsHeaderEditMode(!isHeaderEditMode);
  };

  const handleCloseModal = () => {
    clearAutoSaveTimer();
    if (canEdit && latestPayloadRef.current.fingerprint !== lastSavedFingerprintRef.current) {
      flushAutoSave({
        silent: false,
        closeAfter: true,
        toastMessage: 'Perubahan form otomatis tersimpan!',
      });
      return;
    }
    onClose();
  };

  const handleManualSaveAndClose = () => {
    clearAutoSaveTimer();
    if (!canEdit) {
      onClose();
      return;
    }
    const latest = latestPayloadRef.current;
    lastSavedFingerprintRef.current = latest.fingerprint;
    onSaveDocForm({
      silent: false,
      closeAfter: true,
      toastMessage: 'Form berhasil disimpan!',
      header: latest.header,
      items: latest.items,
      company: latest.company,
    });
  };

  const handleVendorNameChange = (nextName: string) => {
    const matched = findSupplierByName(suppliers, nextName);
    setPrintDocHeader(prev => {
      if (matched) {
        return {
          ...prev,
          VendorName: String(matched.SupplierName || nextName),
          VendorAddress: String(matched.Address || ''),
          VendorCity: String(matched.City || ''),
          VendorContact: String(matched.ContactPerson || ''),
          VendorPhone: String(matched.Phone || ''),
          VendorEmail: String(matched.Email || ''),
        };
      }
      return { ...prev, VendorName: nextName };
    });
  };

  const handleShipToNameChange = (nextName: string) => {
    const matched = findShipDestinationByName(shipDestinations, nextName);
    setPrintDocHeader(prev => {
      if (matched) {
        return {
          ...prev,
          ShipToName: String(matched.DestinationName || nextName),
          ShipToAddress: String(matched.Address || ''),
          ShipToContact: String(matched.ContactPerson || ''),
          ShipToPhone: String(matched.Phone || ''),
          ShipToEmail: String(matched.Email || ''),
        };
      }
      return { ...prev, ShipToName: nextName };
    });
  };
  const activeTabUpper = (activeTab || '').toUpperCase();
  const docTitleUpper = (printDocHeader.DocTitle || '').toUpperCase();
  const docNoUpper = (printDocHeader.DocNoLabel || '').toUpperCase();
  const printDocIdUpper = (printDocId || '').toUpperCase();
  const reqIdUpper = (printDocHeader.RequestID || '').toUpperCase();

  const isMaterialReceive =
    activeTabUpper === 'MATERIALRECEIVE' ||
    activeTabUpper.includes('RECEIV') ||
    docTitleUpper.includes('RECEIV') ||
    docTitleUpper.includes('MRR') ||
    docTitleUpper.includes('RCV') ||
    docNoUpper.includes('MRR') ||
    docNoUpper.includes('RCV') ||
    printDocIdUpper.includes('RCV') ||
    printDocIdUpper.includes('MRR') ||
    printDocIdUpper.includes('REC') ||
    reqIdUpper.includes('RCV') ||
    reqIdUpper.includes('MRR');

  const isMaterialIssued =
    !isMaterialReceive && (
      activeTabUpper === 'MATERIALISSUED' ||
      activeTabUpper.includes('ISSUED') ||
      docTitleUpper.includes('ISSUED') ||
      docTitleUpper.includes('MIS') ||
      docNoUpper.includes('MIS') ||
      docNoUpper.includes('ISS') ||
      printDocIdUpper.includes('ISS') ||
      printDocIdUpper.includes('MIS') ||
      reqIdUpper.includes('ISS') ||
      reqIdUpper.includes('MIS')
    );

  const isPurchaseOrder =
    !isMaterialReceive && !isMaterialIssued && (
      activeTabUpper === 'PURCHASEORDER' ||
      activeTabUpper.includes('PURCHASE') ||
      docTitleUpper.includes('PURCHASE ORDER') ||
      docTitleUpper.includes('PO') ||
      docNoUpper.includes('PO') ||
      printDocIdUpper.includes('PO') ||
      reqIdUpper.includes('PO')
    );

  const formatLongDate = (dateStr?: string) => {
    if (!dateStr) return 'Tuesday, 11 August 2026';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('en-US', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      });
    } catch (e) {
      return dateStr;
    }
  };

  const formatShortDate = (dateStr?: string) => {
    if (!dateStr) return '4/08/2026';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = d.getFullYear();
      return `${day}/${month}/${year}`;
    } catch (e) {
      return dateStr;
    }
  };

  const formatCurrency = (val: any) => {
    if (val === undefined || val === null || val === '' || val === '-') return '-';
    const num = Number(String(val).replace(/[^0-9.-]+/g, ''));
    if (isNaN(num)) return val;
    if (num === 0) return '-';
    return num.toLocaleString('en-US');
  };

  const formatUsdCurrency = (val: any) => {
    if (val === undefined || val === null || val === '' || val === '-') return '-';
    const num = Number(String(val).replace(/[^0-9.-]+/g, ''));
    if (isNaN(num)) return val;
    if (num === 0) return '-';
    return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const poCurrency: 'IDR' | 'USD' = printDocHeader.PriceCurrency === 'USD' ? 'USD' : 'IDR';
  const isPoUsd = poCurrency === 'USD';
  const poCurrencyPrefix = isPoUsd ? '$' : 'Rp';
  const formatPoValue = (val: any) => (isPoUsd ? formatUsdCurrency(val) : formatCurrency(val));

  const handlePrintDocument = () => {
    flushAutoSave({ silent: true, closeAfter: false });
    if (isHeaderEditMode) {
      setIsHeaderEditMode(false);
      const restoreEditMode = () => {
        setIsHeaderEditMode(true);
      };
      window.addEventListener('afterprint', restoreEditMode, { once: true });
      window.setTimeout(() => {
        window.print();
      }, 80);
      return;
    }
    window.print();
  };

  const [extraRowsByDept, setExtraRowsByDept] = useState<Record<string, number>>({});

  // Normalize department names for strict grouping
  const normalizeDept = (deptStr: string) => {
    const s = String(deptStr || '').trim().toLowerCase().replace(/^dept\.\s*/i, '');
    if (s.includes('mech') || s.includes('mkn')) return 'mechanic';
    if (s.includes('drill') || s.includes('rig')) return 'drilling';
    if (s.includes('electr') || s.includes('listrik')) return 'electric';
    if (s.includes('weld') || s.includes('las')) return 'welder';
    return s;
  };

  const hasCellValue = (val: unknown) =>
    val !== undefined && val !== null && String(val).trim() !== '';

  const isNonEmptyIssuedRow = (item: RecordRow) =>
    hasCellValue(item.ItemID) ||
    hasCellValue(item.ItemName) ||
    hasCellValue(item.Qty) ||
    hasCellValue(item.UoM) ||
    hasCellValue(item.Stock) ||
    hasCellValue(item.Remark) ||
    hasCellValue(item.Out);

  const getEffectiveItemDept = (item: RecordRow) => {
    if (hasCellValue(item.Department)) return String(item.Department).trim();
    if (hasCellValue(printDocHeader.Department)) return String(printDocHeader.Department).trim();
    return '';
  };

  // Standard department lists
  const defaultDepartments = ['Dept. Drilling', 'Dept. Mechanic', 'Dept. Electric', 'Dept. Welder'];
  const defaultDeptNorms = new Set(['drilling', 'mechanic', 'electric', 'welder']);

  // Dynamically collect custom departments (deduplicated by normalized name) so no inputted row is ever hidden
  const extraDepartmentsMap = new Map<string, string>();
  let hasGeneralDeptItem = false;
  printDocItems.forEach(item => {
    if (!isNonEmptyIssuedRow(item)) return;
    const rawDept = getEffectiveItemDept(item);
    const norm = normalizeDept(rawDept);
    if (!norm) {
      hasGeneralDeptItem = true;
      return;
    }
    if (!defaultDeptNorms.has(norm) && !extraDepartmentsMap.has(norm)) {
      const label = rawDept.toLowerCase().startsWith('dept') ? rawDept : `Dept. ${rawDept}`;
      extraDepartmentsMap.set(norm, label);
    }
  });

  const extraDepartments = Array.from(extraDepartmentsMap.values());
  const departments: string[] = [
    ...defaultDepartments,
    ...extraDepartments,
    ...(hasGeneralDeptItem && !extraDepartmentsMap.has('general') ? ['Dept. General'] : []),
  ];

  // Map items strictly to their respective department
  const getDepartmentItems = (deptName: string) => {
    const targetNorm = normalizeDept(deptName);

    return printDocItems.filter(item => {
      if (!isNonEmptyIssuedRow(item)) {
        return false;
      }

      const rawDept = getEffectiveItemDept(item);
      const itemNorm = normalizeDept(rawDept) || 'general';

      return itemNorm === targetNorm;
    });
  };

  const recalcIssuedStockOnRows = (
    rows: RecordRow[],
    targetDate?: string,
    docId?: string
  ): RecordRow[] => {
    if (!isMaterialIssued) return rows;
    return rows.map((row, idx) => {
      const normCode = String(row.ItemID || '').trim().toLowerCase();
      if (!normCode) return row;
      const matched = items.find(
        (i) => String(i.ItemID || '').trim().toLowerCase() === normCode
      );
      if (!matched) return row;
      const computedStock = calculateIssuedStockOnHand({
        itemCode: row.ItemID,
        targetDate: targetDate || row.Date,
        targetDocId: docId,
        currentRowQty: row.Qty,
        rowIndexInDoc: idx,
        docItems: rows,
        items,
        receives,
        issued,
      });
      return {
        ...row,
        Stock: computedStock,
      };
    });
  };

  const updateDepartmentItemCell = (item: RecordRow | undefined, deptName: string, field: string, val: string) => {
    const deptClean = deptName.replace(/^Dept\.\s*/i, '').trim();
    const activeDocId = printDocId || printDocHeader.RequestID;
    setPrintDocItems(prev => {
      const copy = [...prev];
      let targetIdx = -1;
      if (item) {
        targetIdx = copy.findIndex(i => i === item);
        if (targetIdx >= 0) {
          copy[targetIdx] = { ...copy[targetIdx], [field]: val, Department: deptClean };
        }
      } else {
        copy.push({
          ItemID: field === 'ItemID' ? val : '',
          ItemName: field === 'ItemName' ? val : '',
          Qty: field === 'Qty' ? val : '',
          Out: field === 'Out' ? val : '',
          UoM: field === 'UoM' ? val : '',
          Stock: field === 'Stock' ? val : '',
          Remark: field === 'Remark' ? val : '',
          Department: deptClean
        });
        targetIdx = copy.length - 1;
        setExtraRowsByDept(prevExtra => {
          const current = prevExtra[deptName] || 0;
          if (current <= 0) return prevExtra;
          return { ...prevExtra, [deptName]: current - 1 };
        });
      }

      if (field === 'ItemID' && targetIdx >= 0) {
        const normCode = String(val || '').trim().toLowerCase();
        if (!normCode) {
          if (isMaterialIssued) {
            copy[targetIdx] = { ...copy[targetIdx], Stock: '' };
          }
        } else {
          const matchedItem = items.find(
            (i) => String(i.ItemID || '').trim().toLowerCase() === normCode
          );
          if (matchedItem) {
            copy[targetIdx] = {
              ...copy[targetIdx],
              ItemName: copy[targetIdx].ItemName || matchedItem.ItemName || '',
              UoM: copy[targetIdx].UoM || matchedItem.UoM || 'ea',
            };
          }
        }
      }

      if (isMaterialIssued && (field === 'ItemID' || field === 'Qty')) {
        return recalcIssuedStockOnRows(copy, printDocHeader.Date, activeDocId);
      }
      return copy;
    });
  };

  const parseAmountOrPercent = (val: any, baseAmount: number) => {
    if (val === undefined || val === null || val === '') return 0;
    const strVal = String(val).trim();
    if (strVal.endsWith('%')) {
      const pct = Number(strVal.replace('%', '').trim());
      return isNaN(pct) ? 0 : (pct / 100) * baseAmount;
    }
    const num = Number(strVal.replace(/[^0-9.-]+/g, ''));
    return isNaN(num) ? 0 : num;
  };

  // Compute PO Totals in selected display currency (IDR or USD)
  const calculatePoSubtotal = () => {
    let sum = 0;
    printDocItems.forEach(item => {
      const qty = parseFlexiblePriceInput(item.Qty) ?? 0;
      if (isPoUsd) {
        const parsedUnitUsd = parseFlexiblePriceInput(item.UnitPriceUSD);
        const parsedUnitIdr = parseFlexiblePriceInput(item.UnitPriceIDR);
        const hasExplicitUnitUsd = item.UnitPriceUSD !== undefined;
        const unitPrice =
          parsedUnitUsd !== null
            ? parsedUnitUsd
            : !hasExplicitUnitUsd && parsedUnitIdr !== null && parsedUnitIdr > 0
            ? parsedUnitIdr / DEFAULT_EXCHANGE_RATE
            : 0;
        const parsedTotalUsd = parseFlexiblePriceInput(item.TotalPriceUSD);
        const parsedTotalIdr = parseFlexiblePriceInput(item.TotalPriceIDR);
        const hasExplicitTotalUsd = item.TotalPriceUSD !== undefined;
        const total =
          parsedTotalUsd !== null
            ? parsedTotalUsd
            : unitPrice > 0
            ? qty * unitPrice
            : !hasExplicitTotalUsd && parsedTotalIdr !== null && parsedTotalIdr > 0
            ? parsedTotalIdr / DEFAULT_EXCHANGE_RATE
            : 0;
        if (Number.isFinite(total)) sum += total;
      } else {
        const unitPrice = parseFlexiblePriceInput(item.UnitPriceIDR) ?? 0;
        const parsedTotalIdr = parseFlexiblePriceInput(item.TotalPriceIDR);
        const total = parsedTotalIdr !== null ? parsedTotalIdr : qty * unitPrice;
        if (Number.isFinite(total)) sum += total;
      }
    });
    return isPoUsd ? parseFloat(sum.toFixed(2)) : Math.round(sum);
  };

  const calculateReceiveTotals = () => {
    let totalUSD = 0;
    let totalIDR = 0;
    printDocItems.forEach(item => {
      const qty = Number(item.Qty) || 0;

      const usdPrice = Number(String(item.UnitPriceUSD || '').replace(/[^0-9.-]+/g, '')) || 0;
      const usdTot = (item.TotalPriceUSD !== undefined && item.TotalPriceUSD !== '')
        ? Number(String(item.TotalPriceUSD).replace(/[^0-9.-]+/g, ''))
        : qty * usdPrice;
      if (!isNaN(usdTot)) totalUSD += usdTot;

      const idrPrice = Number(String(item.UnitPriceIDR || item.UnitPrice || '').replace(/[^0-9.-]+/g, '')) || 0;
      const idrTot = (item.TotalPriceIDR !== undefined && item.TotalPriceIDR !== '')
        ? Number(String(item.TotalPriceIDR).replace(/[^0-9.-]+/g, ''))
        : qty * idrPrice;
      if (!isNaN(idrTot)) totalIDR += idrTot;
    });
    return { totalUSD, totalIDR };
  };

  const poSubtotal = calculatePoSubtotal();
  const poDiscount = parseAmountOrPercent(printDocHeader.Discount, poSubtotal);
  const poVat = parseAmountOrPercent(printDocHeader.Vat, poSubtotal - poDiscount);
  const poGrandTotal = poSubtotal - poDiscount + poVat;

  return (
    <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-50 print:p-0 print:m-0 print:bg-transparent print:static print:block">
      <div className="bg-white rounded-3xl shadow-2xl max-w-5xl w-full overflow-hidden flex flex-col max-h-[95vh] border border-slate-100 print:border-none print:shadow-none print:rounded-none print:max-w-none print:max-h-none print:p-0 print:m-0 print:bg-transparent">
        
        {/* Top Control Bar */}
        <div className="bg-slate-900 text-white px-4 sm:px-6 py-3.5 sm:py-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 print:hidden">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-yellow-400 text-slate-900 flex items-center justify-center font-bold text-sm shrink-0">
              <i className="fa-solid fa-file-pen"></i>
            </div>
            <div>
              <h3 className="font-bold text-sm uppercase tracking-wider">
                {isMaterialIssued
                  ? 'Material Issued Slip Blueprint'
                  : isPurchaseOrder
                  ? 'Purchase Order Blueprint Form'
                  : isMaterialReceive
                  ? 'Material Receiving Report Blueprint'
                  : 'Document Blueprint Header Form'}
              </h3>
              <p className="text-xs text-yellow-400 font-semibold flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>{canEdit ? 'Editable & Printable Official Document Form' : 'Mode Hanya Lihat (Print Preview Only)'}</span>
              </p>
            </div>
          </div>
          
          <div className="flex flex-wrap items-center justify-between w-full sm:w-auto gap-2">
            {isPurchaseOrder && (
              <div
                className="flex items-center gap-1 bg-slate-800 border border-slate-700 rounded-xl p-1 print:hidden"
                title="Pilih mata uang harga yang ditampilkan pada form Purchase Order (tidak tampil saat cetak)"
              >
                <span className="text-[11px] font-bold text-slate-300 px-1.5">Price:</span>
                <button
                  type="button"
                  onClick={() => {
                    setPrintDocItems(prev =>
                      prev.map(row => {
                        const qty = parseFlexiblePriceInput(row.Qty) ?? 0;
                        const uIdr = parseFlexiblePriceInput(row.UnitPriceIDR);
                        const uUsd = parseFlexiblePriceInput(row.UnitPriceUSD);
                        const tIdr = parseFlexiblePriceInput(row.TotalPriceIDR);
                        const tUsd = parseFlexiblePriceInput(row.TotalPriceUSD);
                        if ((uIdr === null || uIdr === 0) && uUsd !== null && uUsd > 0) {
                          const convUnit = Math.round(uUsd * DEFAULT_EXCHANGE_RATE);
                          const convTotal =
                            tUsd !== null && tUsd > 0
                              ? Math.round(tUsd * DEFAULT_EXCHANGE_RATE)
                              : Math.round(qty * convUnit);
                          return { ...row, UnitPriceIDR: convUnit, TotalPriceIDR: convTotal };
                        }
                        if ((tIdr === null || tIdr === 0) && tUsd !== null && tUsd > 0) {
                          return { ...row, TotalPriceIDR: Math.round(tUsd * DEFAULT_EXCHANGE_RATE) };
                        }
                        return row;
                      })
                    );
                    setPrintDocHeader(prev => ({ ...prev, PriceCurrency: 'IDR' }));
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    !isPoUsd
                      ? 'bg-yellow-400 text-slate-900 shadow-xs'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  IDR (Rp)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPrintDocItems(prev =>
                      prev.map(row => {
                        const qty = parseFlexiblePriceInput(row.Qty) ?? 0;
                        const uIdr = parseFlexiblePriceInput(row.UnitPriceIDR);
                        const uUsd = parseFlexiblePriceInput(row.UnitPriceUSD);
                        const tIdr = parseFlexiblePriceInput(row.TotalPriceIDR);
                        const tUsd = parseFlexiblePriceInput(row.TotalPriceUSD);
                        if ((uUsd === null || uUsd === 0) && uIdr !== null && uIdr > 0) {
                          const convUnit = parseFloat((uIdr / DEFAULT_EXCHANGE_RATE).toFixed(2));
                          const convTotal =
                            tIdr !== null && tIdr > 0
                              ? parseFloat((tIdr / DEFAULT_EXCHANGE_RATE).toFixed(2))
                              : parseFloat((qty * convUnit).toFixed(2));
                          return { ...row, UnitPriceUSD: convUnit, TotalPriceUSD: convTotal };
                        }
                        if ((tUsd === null || tUsd === 0) && tIdr !== null && tIdr > 0) {
                          return { ...row, TotalPriceUSD: parseFloat((tIdr / DEFAULT_EXCHANGE_RATE).toFixed(2)) };
                        }
                        return row;
                      })
                    );
                    setPrintDocHeader(prev => ({ ...prev, PriceCurrency: 'USD' }));
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    isPoUsd
                      ? 'bg-yellow-400 text-slate-900 shadow-xs'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  USD ($)
                </button>
              </div>
            )}
            {!isPurchaseOrder && !isMaterialReceive && !isMaterialIssued && onOpenRequestComments && (
              <button
                type="button"
                onClick={() => onOpenRequestComments(String(printDocHeader.RequestID || printDocId || ''))}
                className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition flex items-center gap-2 cursor-pointer print:hidden"
                title="Buka kolom komentar & mention user pada Material Request ini"
              >
                <i className="fa-solid fa-comments"></i>
                <span>Komentar</span>
                {requestCommentCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-white text-indigo-700 text-[10px] font-black leading-none">
                    {requestCommentCount}
                  </span>
                )}
              </button>
            )}
            {canEdit ? (
              <button
                type="button"
                onClick={handleToggleEditMode}
                className={`px-3.5 py-2 rounded-xl text-sm font-bold transition flex items-center gap-2 cursor-pointer ${
                  effectiveEditMode ? 'bg-yellow-400 text-slate-900 shadow-xs' : 'bg-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                <i className={`fa-solid ${effectiveEditMode ? 'fa-pen-to-square' : 'fa-eye'}`}></i>
                <span>{effectiveEditMode ? 'Form Edit Mode Active' : 'Print Preview Mode'}</span>
              </button>
            ) : (
              <span className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-slate-800 text-slate-200 border border-slate-700 flex items-center gap-1.5">
                <i className="fa-solid fa-eye text-amber-400"></i>
                <span>Hanya Lihat</span>
              </span>
            )}
            <button
              type="button"
              onClick={handleCloseModal}
              title={canEdit ? 'Simpan otomatis & tutup form' : 'Tutup form'}
              className="text-slate-400 hover:text-white text-xl cursor-pointer px-2"
            >
              &times;
            </button>
          </div>
        </div>

        {/* Printable Document Container */}
        <div className="p-3 sm:p-6 md:p-8 space-y-6 overflow-y-auto flex-grow bg-white text-slate-900 print:p-0 print:m-0 print:overflow-visible print:bg-white print:shadow-none print:border-none" id="printBlueprintDoc">
          <div className="overflow-x-auto w-full">
            
            {/* ========================================================= */}
            {/* 1. PURCHASE ORDER FORM LAYOUT (EXACT MATCH TO ATTACHED PDF) */}
            {/* ========================================================= */}
            {isPurchaseOrder ? (
              <div className="space-y-3 text-slate-900 text-xs bg-white min-w-[700px] font-sans p-1">
                
                {/* Header Top Section */}
                <div className="flex justify-between items-start gap-4">
                  {/* Left Logo + Address */}
                  <div className="space-y-1.5 max-w-[340px]">
                    <div className="bg-black p-2.5 inline-block rounded-xs min-w-[210px]">
                      <img
                        src={companyHeader.logoUrl || "https://static.wixstatic.com/media/6daabc_acbf1201bd204e28becacd2ce16a7fb5~mv2.png/v1/fill/w_357,h_100,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/6daabc_acbf1201bd204e28becacd2ce16a7fb5~mv2.png"}
                        alt="Silver City Drilling Logo"
                        className="h-9 object-contain"
                      />
                    </div>
                    <div className="text-[10px] leading-tight text-black font-semibold space-y-0.5">
                      <p className="font-extrabold text-[11px]">PT. Silver City Drilling</p>
                      <p>Jl. Saraswati Ujung Blok R No 9 A RT 2 RW 11</p>
                      <p>Kel. Cipete Utara Kec. Kecamatan Kebayoran</p>
                      <p>Kota Jakarta Selatan, Kode Pos: Pos 12150</p>
                      <p>Telp : 021-48679276</p>
                    </div>
                  </div>

                  {/* Right Document Title + Meta Box */}
                  <div className="flex flex-col items-end space-y-3 shrink-0">
                    <h1 className="text-2xl font-black text-black tracking-wider uppercase font-sans">
                      PURCHASE ORDER
                    </h1>

                    <div className="border border-black text-[10px] font-bold divide-y divide-black bg-white min-w-[235px]">
                      <div className="grid grid-cols-[78px_10px_1fr] items-center p-1 px-2 gap-x-1">
                        <span className="text-black whitespace-nowrap">Date</span>
                        <span className="text-black text-center">:</span>
                        {effectiveEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.Date || '4/08/2026'}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Date: e.target.value }))}
                            className="w-full text-right bg-yellow-50 font-bold outline-none"
                          />
                        ) : (
                          <span className="text-right">{formatShortDate(printDocHeader.Date)}</span>
                        )}
                      </div>

                      <div className="grid grid-cols-[78px_10px_1fr] items-center p-1 px-2 gap-x-1">
                        <span className="text-black whitespace-nowrap">PO</span>
                        <span className="text-black text-center">:</span>
                        {effectiveEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.RequestID || printDocId || '000093'}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, RequestID: e.target.value }))}
                            className="w-full text-right bg-yellow-50 font-bold outline-none"
                          />
                        ) : (
                          <span className="text-right">{printDocHeader.RequestID || printDocId || '000093'}</span>
                        )}
                      </div>

                      <div className="grid grid-cols-[78px_10px_1fr] items-center p-1 px-2 gap-x-1">
                        <span className="text-black whitespace-nowrap">No. MREQ</span>
                        <span className="text-black text-center">:</span>
                        {effectiveEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.MrqRef || ''}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, MrqRef: e.target.value }))}
                            placeholder="MRQ-0001"
                            className="w-full text-right bg-yellow-50 font-bold outline-none"
                          />
                        ) : (
                          <span className="text-right">{printDocHeader.MrqRef || '-'}</span>
                        )}
                      </div>

                      <div className="grid grid-cols-[78px_10px_1fr] items-center p-1 px-2 gap-x-1">
                        <span className="text-black whitespace-nowrap">Quotation</span>
                        <span className="text-black text-center">:</span>
                        {effectiveEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.Quotation === 'Penawaran Harga' ? '' : (printDocHeader.Quotation ?? '')}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Quotation: e.target.value }))}
                            placeholder="Input Quotation"
                            className="w-full text-right bg-yellow-50 font-bold outline-none"
                          />
                        ) : (
                          <span className="text-right min-h-[14px]">
                            {printDocHeader.Quotation === 'Penawaran Harga' ? '' : (printDocHeader.Quotation || '')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Vendor & Ship To Grid */}
                <div className="border border-black text-[10px]">
                  <div className="grid grid-cols-2 bg-black text-white font-black uppercase text-center text-[10px]">
                    <div className="p-1 border-r border-white">VENDOR</div>
                    <div className="p-1">SHIP TO</div>
                  </div>

                  <div className="grid grid-cols-2 divide-x divide-black p-2.5 min-h-[110px] text-black">
                    {/* VENDOR */}
                    <div className="pr-3 space-y-1 min-w-0">
                      {effectiveEditMode ? (
                        <div className="space-y-1.5">
                          <div>
                            <div className="flex items-center justify-between gap-1 mb-0.5">
                              <label className="text-[9px] font-bold text-slate-500 uppercase block">Vendor Name</label>
                              {suppliers.length > 0 && (
                                <select
                                  value={findSupplierByName(suppliers, printDocHeader.VendorName)?.SupplierName || ''}
                                  onChange={(e) => {
                                    if (e.target.value) handleVendorNameChange(e.target.value);
                                  }}
                                  className="text-[9px] font-bold bg-amber-100 text-slate-900 border border-amber-300 rounded px-1 py-0.5 outline-none cursor-pointer max-w-[140px]"
                                  title="Pilih dari tabel Suppliers untuk auto-isi alamat & kontak"
                                >
                                  <option value="">Pilih Master Supplier...</option>
                                  {suppliers
                                    .filter((s) => String(s.SupplierName || '').trim() !== '')
                                    .map((s, idx) => (
                                      <option key={`po-sup-${idx}-${s.SupplierName}`} value={String(s.SupplierName).trim()}>
                                        {s.SupplierName}
                                      </option>
                                    ))}
                                </select>
                              )}
                            </div>
                            <input
                              type="text"
                              list="suppliers-datalist"
                              value={printDocHeader.VendorName || ''}
                              onChange={(e) => handleVendorNameChange(e.target.value)}
                              className="w-full font-bold border-b border-slate-300 outline-none bg-yellow-50 px-1 py-0.5 text-xs"
                              placeholder="Nama Vendor / Supplier"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] font-bold text-slate-500 uppercase block">Address & City</label>
                            <div className="grid grid-cols-3 gap-1 items-start">
                              <textarea
                                rows={2}
                                value={printDocHeader.VendorAddress || ''}
                                onChange={(e) => setPrintDocHeader(prev => ({ ...prev, VendorAddress: e.target.value }))}
                                className="col-span-2 border border-slate-300 rounded-xs outline-none bg-yellow-50 px-1.5 py-1 text-xs leading-snug whitespace-pre-wrap break-words resize-y"
                                placeholder="Alamat Vendor"
                              />
                              <input
                                type="text"
                                value={printDocHeader.VendorCity || ''}
                                onChange={(e) => setPrintDocHeader(prev => ({ ...prev, VendorCity: e.target.value }))}
                                className="border-b border-slate-300 outline-none bg-yellow-50 px-1 py-0.5 text-xs"
                                placeholder="Kota"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-[9px] font-bold text-slate-500 uppercase block">Contact Person</label>
                              <input
                                type="text"
                                value={printDocHeader.VendorContact || ''}
                                onChange={(e) => setPrintDocHeader(prev => ({ ...prev, VendorContact: e.target.value }))}
                                className="w-full border-b border-slate-300 outline-none bg-yellow-50 px-1 py-0.5 text-xs"
                                placeholder="Kontak Person"
                              />
                            </div>
                            <div>
                              <label className="text-[9px] font-bold text-slate-500 uppercase block">Phone / Telp</label>
                              <input
                                type="text"
                                value={printDocHeader.VendorPhone || ''}
                                onChange={(e) => setPrintDocHeader(prev => ({ ...prev, VendorPhone: e.target.value }))}
                                className="w-full border-b border-slate-300 outline-none bg-yellow-50 px-1 py-0.5 text-xs"
                                placeholder="No. Telepon"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="text-[9px] font-bold text-slate-500 uppercase block">Email Address</label>
                            <input
                              type="text"
                              value={printDocHeader.VendorEmail || ''}
                              onChange={(e) => setPrintDocHeader(prev => ({ ...prev, VendorEmail: e.target.value }))}
                              className="w-full border-b border-slate-300 outline-none bg-yellow-50 px-1 py-0.5 text-xs"
                              placeholder="Alamat Email"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1 min-w-0">
                          <p className="font-extrabold text-[11px] min-h-[16px] whitespace-pre-wrap break-words leading-snug">
                            {printDocHeader.VendorName || ''}
                          </p>
                          <p className="text-[10px] min-h-[14px] whitespace-pre-wrap break-words leading-snug">
                            {printDocHeader.VendorAddress ? (
                              <>
                                {printDocHeader.VendorAddress}
                                {printDocHeader.VendorCity ? `, ${printDocHeader.VendorCity}` : ''}
                              </>
                            ) : (
                              printDocHeader.VendorCity || ''
                            )}
                          </p>
                          <div className="pt-1 space-y-0.5 text-[10px] break-words">
                            <div className="grid grid-cols-[58px_10px_1fr] items-start gap-x-0.5">
                              <span className="font-bold">Contact</span>
                              <span className="font-bold text-center">:</span>
                              <span className="break-words">{printDocHeader.VendorContact || ''}</span>
                            </div>
                            <div className="grid grid-cols-[58px_10px_1fr] items-start gap-x-0.5">
                              <span className="font-bold">Phone</span>
                              <span className="font-bold text-center">:</span>
                              <span className="break-words">{printDocHeader.VendorPhone || ''}</span>
                            </div>
                            <div className="grid grid-cols-[58px_10px_1fr] items-start gap-x-0.5">
                              <span className="font-bold">Email</span>
                              <span className="font-bold text-center">:</span>
                              <span className="break-words">{printDocHeader.VendorEmail || ''}</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* SHIP TO */}
                    <div className="pl-3 space-y-1 min-w-0">
                      {effectiveEditMode ? (
                        <div className="space-y-1.5">
                          <div>
                            <div className="flex items-center justify-between gap-1 mb-0.5">
                              <label className="text-[9px] font-bold text-slate-500 uppercase block">Ship To / Destination</label>
                              {shipDestinations.length > 0 && (
                                <select
                                  value={findShipDestinationByName(shipDestinations, printDocHeader.ShipToName)?.DestinationName || ''}
                                  onChange={(e) => {
                                    if (e.target.value) handleShipToNameChange(e.target.value);
                                  }}
                                  className="text-[9px] font-bold bg-sky-100 text-slate-900 border border-sky-300 rounded px-1 py-0.5 outline-none cursor-pointer max-w-[150px]"
                                  title="Pilih dari tabel Ship Destination untuk auto-isi alamat & kontak"
                                >
                                  <option value="">Pilih Ship Destination...</option>
                                  {shipDestinations
                                    .filter((d) => String(d.DestinationName || '').trim() !== '')
                                    .map((d, idx) => (
                                      <option key={`po-dest-${idx}-${d.DestinationName}`} value={String(d.DestinationName).trim()}>
                                        {d.DestinationName}
                                      </option>
                                    ))}
                                </select>
                              )}
                            </div>
                            <input
                              type="text"
                              list="ship-destinations-datalist"
                              value={printDocHeader.ShipToName || ''}
                              onChange={(e) => handleShipToNameChange(e.target.value)}
                              className="w-full font-bold border-b border-slate-300 outline-none bg-yellow-50 px-1 py-0.5 text-xs"
                              placeholder="Nama Penerima / Lokasi"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] font-bold text-slate-500 uppercase block">Delivery Address</label>
                            <textarea
                              rows={2}
                              value={printDocHeader.ShipToAddress || ''}
                              onChange={(e) => setPrintDocHeader(prev => ({ ...prev, ShipToAddress: e.target.value }))}
                              className="w-full border border-slate-300 rounded-xs outline-none bg-yellow-50 px-1.5 py-1 text-xs leading-snug whitespace-pre-wrap break-words resize-y"
                              placeholder="Alamat Lengkap Pengiriman"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="text-[9px] font-bold text-slate-500 uppercase block">Contact Person</label>
                              <input
                                type="text"
                                value={printDocHeader.ShipToContact || ''}
                                onChange={(e) => setPrintDocHeader(prev => ({ ...prev, ShipToContact: e.target.value }))}
                                className="w-full border-b border-slate-300 outline-none bg-yellow-50 px-1 py-0.5 text-xs"
                                placeholder="Kontak Person"
                              />
                            </div>
                            <div>
                              <label className="text-[9px] font-bold text-slate-500 uppercase block">Phone / Telp</label>
                              <input
                                type="text"
                                value={printDocHeader.ShipToPhone || ''}
                                onChange={(e) => setPrintDocHeader(prev => ({ ...prev, ShipToPhone: e.target.value }))}
                                className="w-full border-b border-slate-300 outline-none bg-yellow-50 px-1 py-0.5 text-xs"
                                placeholder="No. Telepon"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="text-[9px] font-bold text-slate-500 uppercase block">Email Address</label>
                            <input
                              type="text"
                              value={printDocHeader.ShipToEmail || ''}
                              onChange={(e) => setPrintDocHeader(prev => ({ ...prev, ShipToEmail: e.target.value }))}
                              className="w-full border-b border-slate-300 outline-none bg-yellow-50 px-1 py-0.5 text-xs"
                              placeholder="Alamat Email"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1 min-w-0">
                          <p className="font-extrabold text-[11px] min-h-[16px] whitespace-pre-wrap break-words leading-snug">
                            {printDocHeader.ShipToName || ''}
                          </p>
                          <p className="text-[10px] min-h-[14px] whitespace-pre-wrap break-words leading-snug">
                            {printDocHeader.ShipToAddress || ''}
                          </p>
                          <div className="pt-1 space-y-0.5 text-[10px] break-words">
                            <div className="grid grid-cols-[58px_10px_1fr] items-start gap-x-0.5">
                              <span className="font-bold">Contact</span>
                              <span className="font-bold text-center">:</span>
                              <span className="break-words">{printDocHeader.ShipToContact || ''}</span>
                            </div>
                            <div className="grid grid-cols-[58px_10px_1fr] items-start gap-x-0.5">
                              <span className="font-bold">Phone</span>
                              <span className="font-bold text-center">:</span>
                              <span className="break-words">{printDocHeader.ShipToPhone || ''}</span>
                            </div>
                            <div className="grid grid-cols-[58px_10px_1fr] items-start gap-x-0.5">
                              <span className="font-bold">Email</span>
                              <span className="font-bold text-center">:</span>
                              <span className="break-words">{printDocHeader.ShipToEmail || ''}</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Shipping Terms Bar */}
                <div className="border border-black text-[10px]">
                  <div className="grid grid-cols-4 bg-black text-white font-black uppercase text-center">
                    <div className="p-1 border-r border-white">REQUISITIONER</div>
                    <div className="p-1 border-r border-white">SHIP VIA</div>
                    <div className="p-1 border-r border-white">F.O.B.</div>
                    <div className="p-1">SHIPPING TERMS</div>
                  </div>
                  <div className="grid grid-cols-4 divide-x divide-black text-center font-semibold text-black min-h-[26px]">
                    <div className="p-1 min-w-0 flex items-center justify-center">
                      {effectiveEditMode ? (
                        <textarea
                          rows={2}
                          value={printDocHeader.Requisitioner || ''}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Requisitioner: e.target.value }))}
                          className="w-full text-center bg-yellow-50 outline-none whitespace-pre-wrap break-words leading-snug resize-y px-1 py-0.5 text-[10px] font-semibold"
                        />
                      ) : (
                        <div className="w-full whitespace-pre-wrap break-words leading-snug text-center">
                          {printDocHeader.Requisitioner || ''}
                        </div>
                      )}
                    </div>
                    <div className="p-1 min-w-0 flex items-center justify-center">
                      {effectiveEditMode ? (
                        <textarea
                          rows={2}
                          value={printDocHeader.ShipVia || ''}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, ShipVia: e.target.value }))}
                          className="w-full text-center bg-yellow-50 outline-none whitespace-pre-wrap break-words leading-snug resize-y px-1 py-0.5 text-[10px] font-semibold"
                        />
                      ) : (
                        <div className="w-full whitespace-pre-wrap break-words leading-snug text-center">
                          {printDocHeader.ShipVia || ''}
                        </div>
                      )}
                    </div>
                    <div className="p-1 min-w-0 flex items-center justify-center">
                      {effectiveEditMode ? (
                        <textarea
                          rows={2}
                          value={printDocHeader.Fob || ''}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Fob: e.target.value }))}
                          className="w-full text-center bg-yellow-50 outline-none whitespace-pre-wrap break-words leading-snug resize-y px-1 py-0.5 text-[10px] font-semibold"
                        />
                      ) : (
                        <div className="w-full whitespace-pre-wrap break-words leading-snug text-center">
                          {printDocHeader.Fob || ''}
                        </div>
                      )}
                    </div>
                    <div className="p-1 min-w-0 flex items-center justify-center">
                      {effectiveEditMode ? (
                        <textarea
                          rows={2}
                          value={printDocHeader.ShippingTerms || ''}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, ShippingTerms: e.target.value }))}
                          className="w-full text-center bg-yellow-50 outline-none whitespace-pre-wrap break-words leading-snug resize-y px-1 py-0.5 text-[10px] font-semibold"
                        />
                      ) : (
                        <div className="w-full whitespace-pre-wrap break-words leading-snug text-center">
                          {printDocHeader.ShippingTerms || ''}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Items Table */}
                <table className="w-full border-collapse border border-black text-xs font-sans">
                  <thead>
                    <tr className="bg-black text-white font-black text-[10px] uppercase text-center">
                      <th className="p-1.5 border-r border-white w-10">No.</th>
                      <th className="p-1.5 border-r border-white">DESCRIPTION</th>
                      <th className="p-1.5 border-r border-white w-14">QTY</th>
                      <th className="p-1.5 border-r border-white w-14">UOM</th>
                      <th className="p-1.5 border-r border-white w-32">
                        {isPoUsd ? 'Price (Each/USD)' : 'Price (Each/IDR)'}
                      </th>
                      <th className="p-1.5 w-36">
                        {isPoUsd ? 'TOTAL PRICE (USD)' : 'TOTAL PRICE (IDR)'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="text-[11px] font-medium text-black divide-y divide-black">
                    {printDocItems.map((item, idx) => {
                      const qty = item.Qty;
                      const numQty = parseFlexiblePriceInput(qty) ?? 0;
                      const editUnitPriceValue = isPoUsd
                        ? (item.UnitPriceUSD !== undefined && item.UnitPriceUSD !== null ? item.UnitPriceUSD : '')
                        : (item.UnitPriceIDR !== undefined && item.UnitPriceIDR !== null ? item.UnitPriceIDR : '');
                      const editTotalPriceValue = isPoUsd
                        ? (item.TotalPriceUSD !== undefined && item.TotalPriceUSD !== null ? item.TotalPriceUSD : '')
                        : (item.TotalPriceIDR !== undefined && item.TotalPriceIDR !== null ? item.TotalPriceIDR : '');

                      const parsedDisplayUnit = parseFlexiblePriceInput(editUnitPriceValue);
                      const fallbackDisplayUnit =
                        parsedDisplayUnit !== null
                          ? parsedDisplayUnit
                          : isPoUsd
                          ? (item.UnitPriceUSD === undefined && (parseFlexiblePriceInput(item.UnitPriceIDR) ?? 0) > 0
                              ? parseFloat(((parseFlexiblePriceInput(item.UnitPriceIDR) ?? 0) / DEFAULT_EXCHANGE_RATE).toFixed(2))
                              : 0)
                          : 0;
                      const parsedDisplayTotal = parseFlexiblePriceInput(editTotalPriceValue);
                      const fallbackDisplayTotal =
                        parsedDisplayTotal !== null
                          ? parsedDisplayTotal
                          : fallbackDisplayUnit > 0
                          ? (isPoUsd
                              ? parseFloat((numQty * fallbackDisplayUnit).toFixed(2))
                              : Math.round(numQty * fallbackDisplayUnit))
                          : 0;

                      return (
                        <tr key={idx} className="h-8">
                          {/* No */}
                          <td className="p-1 border-r border-black text-center font-bold">
                            {item.ItemName || item.ItemID ? idx + 1 : ''}
                          </td>

                          {/* DESCRIPTION */}
                          <td className="p-1 border-r border-black pl-2 whitespace-pre-wrap break-words">
                            {effectiveEditMode ? (
                              <textarea
                                rows={1}
                                value={item.ItemName || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPrintDocItems(prev => {
                                    const copy = [...prev];
                                    copy[idx] = { ...copy[idx], ItemName: val };
                                    return copy;
                                  });
                                }}
                                className="w-full bg-yellow-50 outline-none resize-y whitespace-pre-wrap break-words min-h-[28px]"
                              />
                            ) : (
                              item.ItemName || ''
                            )}
                          </td>

                          {/* QTY */}
                          <td className="p-1 border-r border-black text-center font-bold">
                            {effectiveEditMode ? (
                              <input
                                type="text"
                                value={qty !== undefined ? qty : ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPrintDocItems(prev => {
                                    const copy = [...prev];
                                    const nextQty = parseFlexiblePriceInput(val);
                                    const curUnitIdr = parseFlexiblePriceInput(copy[idx]?.UnitPriceIDR);
                                    const curUnitUsd = parseFlexiblePriceInput(copy[idx]?.UnitPriceUSD);
                                    if (val.trim() === '') {
                                      copy[idx] = {
                                        ...copy[idx],
                                        Qty: '',
                                        TotalPriceIDR: '',
                                        TotalPriceUSD: '',
                                      };
                                    } else {
                                      const nextTotalIdr =
                                        nextQty !== null && curUnitIdr !== null
                                          ? Math.round(nextQty * curUnitIdr)
                                          : copy[idx]?.TotalPriceIDR;
                                      const nextTotalUsd =
                                        nextQty !== null && curUnitUsd !== null
                                          ? parseFloat((nextQty * curUnitUsd).toFixed(2))
                                          : copy[idx]?.TotalPriceUSD;
                                      copy[idx] = {
                                        ...copy[idx],
                                        Qty: val,
                                        TotalPriceIDR: nextTotalIdr,
                                        TotalPriceUSD: nextTotalUsd,
                                      };
                                    }
                                    return copy;
                                  });
                                }}
                                className="w-full text-center bg-yellow-50 outline-none font-bold"
                              />
                            ) : (
                              qty !== undefined ? qty : ''
                            )}
                          </td>

                          {/* UOM */}
                          <td className="p-1 border-r border-black text-center">
                            {effectiveEditMode ? (
                              <input
                                type="text"
                                value={item.UoM || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPrintDocItems(prev => {
                                    const copy = [...prev];
                                    copy[idx] = { ...copy[idx], UoM: val };
                                    return copy;
                                  });
                                }}
                                className="w-full text-center bg-yellow-50 outline-none"
                              />
                            ) : (
                              item.UoM || ''
                            )}
                          </td>

                          {/* PRICE (EACH/IDR or USD) */}
                          <td className="p-1 border-r border-black text-right pr-2">
                            {effectiveEditMode ? (
                              <input
                                type="text"
                                inputMode="decimal"
                                value={editUnitPriceValue}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPrintDocItems(prev => {
                                    const copy = [...prev];
                                    if (val.trim() === '') {
                                      copy[idx] = {
                                        ...copy[idx],
                                        UnitPriceUSD: '',
                                        UnitPriceIDR: '',
                                        TotalPriceUSD: '',
                                        TotalPriceIDR: '',
                                      };
                                      return copy;
                                    }
                                    const curQty = parseFlexiblePriceInput(copy[idx]?.Qty) ?? 0;
                                    const nextUnit = parseFlexiblePriceInput(val);
                                    if (isPoUsd) {
                                      if (nextUnit === null) {
                                        copy[idx] = { ...copy[idx], UnitPriceUSD: val };
                                      } else {
                                        const nextTotalUsd = parseFloat((curQty * nextUnit).toFixed(2));
                                        const convertedIdr = Math.round(nextUnit * DEFAULT_EXCHANGE_RATE);
                                        const convertedTotalIdr = Math.round(curQty * nextUnit * DEFAULT_EXCHANGE_RATE);
                                        copy[idx] = {
                                          ...copy[idx],
                                          UnitPriceUSD: val,
                                          TotalPriceUSD: nextTotalUsd,
                                          UnitPriceIDR: convertedIdr,
                                          TotalPriceIDR: convertedTotalIdr,
                                        };
                                      }
                                    } else {
                                      if (nextUnit === null) {
                                        copy[idx] = { ...copy[idx], UnitPriceIDR: val };
                                      } else {
                                        const nextTotalIdr = Math.round(curQty * nextUnit);
                                        const convertedUsd = parseFloat((nextUnit / DEFAULT_EXCHANGE_RATE).toFixed(2));
                                        const convertedTotalUsd = parseFloat(((curQty * nextUnit) / DEFAULT_EXCHANGE_RATE).toFixed(2));
                                        copy[idx] = {
                                          ...copy[idx],
                                          UnitPriceIDR: val,
                                          TotalPriceIDR: nextTotalIdr,
                                          UnitPriceUSD: convertedUsd,
                                          TotalPriceUSD: convertedTotalUsd,
                                        };
                                      }
                                    }
                                    return copy;
                                  });
                                }}
                                className="w-full text-right bg-yellow-50 outline-none"
                              />
                            ) : (
                              fallbackDisplayUnit !== 0
                                ? `${poCurrencyPrefix}  ${formatPoValue(fallbackDisplayUnit)}`
                                : ''
                            )}
                          </td>

                          {/* TOTAL PRICE (IDR or USD) */}
                          <td className="p-1 text-right pr-2 font-semibold">
                            {effectiveEditMode ? (
                              <input
                                type="text"
                                inputMode="decimal"
                                value={editTotalPriceValue}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPrintDocItems(prev => {
                                    const copy = [...prev];
                                    if (val.trim() === '') {
                                      copy[idx] = {
                                        ...copy[idx],
                                        TotalPriceUSD: '',
                                        TotalPriceIDR: '',
                                      };
                                      return copy;
                                    }
                                    const nextTotal = parseFlexiblePriceInput(val);
                                    if (isPoUsd) {
                                      copy[idx] = {
                                        ...copy[idx],
                                        TotalPriceUSD: val,
                                        ...(nextTotal !== null ? { TotalPriceIDR: Math.round(nextTotal * DEFAULT_EXCHANGE_RATE) } : {}),
                                      };
                                    } else {
                                      copy[idx] = {
                                        ...copy[idx],
                                        TotalPriceIDR: val,
                                        ...(nextTotal !== null ? { TotalPriceUSD: parseFloat((nextTotal / DEFAULT_EXCHANGE_RATE).toFixed(2)) } : {}),
                                      };
                                    }
                                    return copy;
                                  });
                                }}
                                className="w-full text-right bg-yellow-50 outline-none font-semibold"
                              />
                            ) : (
                              fallbackDisplayTotal !== 0
                                ? `${poCurrencyPrefix}  ${formatPoValue(fallbackDisplayTotal)}`
                                : ''
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {/* Totals Summary Block */}
                <div className="flex justify-end font-sans">
                  <div className="w-64 border border-black text-[11px] font-bold divide-y divide-black text-black">
                    <div className="flex justify-between p-1 px-2">
                      <span>SUBTOTAL</span>
                      <span>{poCurrencyPrefix} {formatPoValue(poSubtotal)}</span>
                    </div>

                    <div className="flex justify-between items-center p-1 px-2">
                      <span>DISCOUNT</span>
                      {effectiveEditMode ? (
                        <div className="flex items-center gap-1 justify-end">
                          <span className="text-[10px]">{poCurrencyPrefix}</span>
                          <input
                            type="text"
                            value={printDocHeader.Discount !== undefined ? printDocHeader.Discount : ''}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Discount: e.target.value }))}
                            placeholder="0 / 10%"
                            className="w-24 text-right bg-yellow-50 font-bold outline-none border-b border-slate-300 text-[11px]"
                          />
                        </div>
                      ) : (
                        <span>{poCurrencyPrefix} {formatPoValue(poDiscount)}</span>
                      )}
                    </div>

                    <div className="flex justify-between items-center p-1 px-2">
                      <span>VAT</span>
                      {effectiveEditMode ? (
                        <div className="flex items-center gap-1 justify-end">
                          <span className="text-[10px]">{poCurrencyPrefix}</span>
                          <input
                            type="text"
                            value={printDocHeader.Vat !== undefined ? printDocHeader.Vat : ''}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Vat: e.target.value }))}
                            placeholder="0 / 11%"
                            className="w-24 text-right bg-yellow-50 font-bold outline-none border-b border-slate-300 text-[11px]"
                          />
                        </div>
                      ) : (
                        <span>{poCurrencyPrefix} {formatPoValue(poVat)}</span>
                      )}
                    </div>

                    <div className="flex justify-between p-1.5 px-2 bg-black text-white font-black text-xs">
                      <span>GRAND TOTAL</span>
                      <span>{poCurrencyPrefix} {formatPoValue(poGrandTotal)}</span>
                    </div>
                  </div>
                </div>

                {/* Approval Section */}
                <div className="flex justify-between items-end gap-4 pt-2">
                  <div className="w-72 border border-black text-black font-sans">
                    <div className="bg-black text-white p-1 px-2 font-black text-[10px] uppercase">
                      Approved:
                    </div>
                    <div className="p-3 relative min-h-[75px] flex flex-col justify-between">
                      <div className="h-10"></div>

                      <div className="grid grid-cols-3 text-[9px] font-extrabold border-t border-black pt-1 text-center relative z-10">
                        <div>Manager</div>
                        <div className="text-blue-950">{printDocHeader.ApprovedByName || 'Daniel Marron'}</div>
                        <div>Signature</div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Footer Legal Terms */}
                <div className="text-[9px] text-black font-medium leading-tight space-y-1 pt-2 border-t border-slate-200">
                  <p>Payment terms are 30 days from the date of invoice, subject to the Purchaser's receipt and acceptance of all goods in full and in good condition</p>
                  <p className="text-center font-normal text-slate-700">
                    If you have any questions about this purchase order, please contact<br />
                    <span className="font-semibold text-black">dharmendra@silvercitydrilling.co.id</span> or <span className="font-semibold text-black">dmarron@silvercitydrilling.com.au</span>
                  </p>
                </div>

              </div>
            ) : isMaterialIssued ? (

              /* ========================================================= */
              /* 2. MATERIAL ISSUED SLIP FORM LAYOUT */
              /* ========================================================= */
              <div className="space-y-0 text-slate-900 text-xs border-2 border-black bg-white min-w-[700px]">
                
                {/* Header Grid */}
                <div className="grid grid-cols-12 border-b-2 border-black">
                  
                  {/* Left Logo Container */}
                  <div className="col-span-5 bg-black p-3 flex items-center justify-center border-r-2 border-black min-h-[90px]">
                    <img
                      src={companyHeader.logoUrl || "https://static.wixstatic.com/media/6daabc_acbf1201bd204e28becacd2ce16a7fb5~mv2.png/v1/fill/w_357,h_100,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/6daabc_acbf1201bd204e28becacd2ce16a7fb5~mv2.png"}
                      alt="Silver City Drilling Logo"
                      className="max-h-14 max-w-full object-contain"
                    />
                  </div>

                  {/* Right Header Metadata Table */}
                  <div className="col-span-7 bg-white p-2.5 text-[11px] font-bold flex flex-col justify-center space-y-1">
                    
                    <div className="grid grid-cols-[104px_12px_1fr] items-center gap-x-1">
                      <span className="text-black whitespace-nowrap">MIS No</span>
                      <span className="text-center text-black">:</span>
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.RequestID || printDocId}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, RequestID: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-slate-400 rounded text-xs font-bold text-blue-900 bg-yellow-50 outline-none"
                        />
                      ) : (
                        <span className="font-extrabold text-black">{printDocHeader.RequestID || printDocId}</span>
                      )}
                    </div>

                    <div className="grid grid-cols-[104px_12px_1fr] items-center gap-x-1">
                      <span className="text-black whitespace-nowrap">DATE</span>
                      <span className="text-center text-black">:</span>
                      {isHeaderEditMode ? (
                        <input
                          type="date"
                          value={printDocHeader.Date || ''}
                          onChange={(e) => {
                            const newDate = e.target.value;
                            setPrintDocHeader(prev => ({ ...prev, Date: newDate }));
                            const activeDocId = printDocId || printDocHeader.RequestID;
                            setPrintDocItems(prev =>
                              recalcIssuedStockOnRows(
                                prev.map(r => ({ ...r, Date: newDate })),
                                newDate,
                                activeDocId
                              )
                            );
                          }}
                          className="w-full px-1.5 py-0.5 border border-slate-400 rounded text-xs font-semibold bg-yellow-50 outline-none"
                        />
                      ) : (
                        <span className="text-blue-900 font-semibold">{formatLongDate(printDocHeader.Date)}</span>
                      )}
                    </div>

                    <div className="grid grid-cols-[104px_12px_1fr] items-center gap-x-1">
                      <span className="text-black whitespace-nowrap">WELL NAME</span>
                      <span className="text-center text-black">:</span>
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.WellLoc || ''}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, WellLoc: e.target.value }))}
                          placeholder="Well Name"
                          className="w-full px-1.5 py-0.5 border border-slate-400 rounded text-xs font-semibold bg-yellow-50 outline-none"
                        />
                      ) : (
                        <span className="text-black font-semibold uppercase">{printDocHeader.WellLoc || ''}</span>
                      )}
                    </div>

                    <div className="grid grid-cols-[104px_12px_1fr] items-center gap-x-1">
                      <span className="text-black whitespace-nowrap">RIG NAME</span>
                      <span className="text-center text-black">:</span>
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          list="rigname-datalist"
                          value={printDocHeader.RigName || 'Rig Silver City 20'}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, RigName: e.target.value }))}
                          placeholder="Rig Name"
                          className="w-full px-1.5 py-0.5 border border-slate-400 rounded text-xs font-semibold bg-yellow-50 outline-none"
                        />
                      ) : (
                        <span className="text-blue-900 font-bold uppercase">{printDocHeader.RigName || 'Rig Silver City 20'}</span>
                      )}
                    </div>

                  </div>
                </div>

                {/* Document Title Banner */}
                <div className="bg-[#e0e0e0] text-black text-center font-serif font-black py-1.5 uppercase tracking-wider border-b-2 border-black text-base sm:text-lg">
                  MATERIAL ISSUED SLIP
                </div>

                {/* Items Table with Department Sections */}
                <table className="w-full border-collapse text-xs border-b-2 border-black">
                  <thead>
                    <tr className="bg-white text-[10px] font-black uppercase text-center border-b border-black">
                      <th className="p-1 border-r border-black w-8 print:w-9">No.</th>
                      <th className="p-1 border-r border-black w-28 print:w-32">NUMBER CODE</th>
                      <th className="p-1 border-r border-black">DESCRIPTION</th>
                      <th className="p-1 border-r border-black w-16 print:w-20">ISSUED QTY</th>
                      <th className="p-1 border-r border-black w-12 print:w-14">Uom</th>
                      <th className="p-1 border-r border-black w-20 print:w-24">STOCK ON HAND</th>
                      <th className="p-1 w-36 print:w-40">REMARK USED</th>
                    </tr>
                  </thead>
                  <tbody>
                    {departments.map((dept) => {
                      const deptItems = getDepartmentItems(dept);
                      const minPrintRows = Math.max(deptItems.length, 1);
                      const extraBlank = isHeaderEditMode ? (extraRowsByDept[dept] || 0) : 0;
                      const visibleRowCount = isHeaderEditMode
                        ? Math.max(deptItems.length + 1, 2) + extraBlank
                        : minPrintRows;
                      const rowIndices = Array.from({ length: visibleRowCount }, (_, i) => i);

                      return (
                        <React.Fragment key={dept}>
                          {/* Department Bar */}
                          <tr className="bg-[#e0e0e0] text-black font-extrabold text-[11px] border-y border-black">
                            <td colSpan={7} className="px-2 py-0.5 text-left border-black">
                              <div className="flex items-center justify-between gap-2">
                                <span>{dept}</span>
                                {isHeaderEditMode && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExtraRowsByDept(prev => ({
                                        ...prev,
                                        [dept]: (prev[dept] || 0) + 1
                                      }))
                                    }
                                    className="print:hidden px-1.5 py-0.5 text-[10px] font-bold bg-white hover:bg-slate-100 text-slate-800 border border-slate-500 rounded cursor-pointer"
                                  >
                                    + Baris
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* Dynamic Adjustable Rows per Department */}
                          {rowIndices.map((rowIdx) => {
                            const item = deptItems[rowIdx];
                            const isTrailingEditBlankRow = !item && rowIdx >= minPrintRows;
                            return (
                              <tr
                                key={rowIdx}
                                className={`border-b border-black h-6 text-[10px]${isTrailingEditBlankRow ? ' print:hidden' : ''}`}
                              >
                                {/* No. */}
                                <td className="p-0.5 border-r border-black text-center font-bold">
                                  {rowIdx + 1}
                                </td>

                                {/* NUMBER CODE */}
                                <td className="p-0.5 border-r border-black text-center font-mono font-medium">
                                  {isHeaderEditMode ? (
                                    <input
                                      type="text"
                                      value={item?.ItemID || ''}
                                      onChange={(e) => updateDepartmentItemCell(item, dept, 'ItemID', e.target.value)}
                                      className="w-full text-center bg-yellow-50 outline-none"
                                    />
                                  ) : (
                                    item?.ItemID || ''
                                  )}
                                </td>

                                {/* DESCRIPTION */}
                                <td className="p-0.5 border-r border-black font-medium pl-1.5 whitespace-pre-wrap break-words">
                                  {isHeaderEditMode ? (
                                    <textarea
                                      rows={1}
                                      value={item?.ItemName || ''}
                                      onChange={(e) => updateDepartmentItemCell(item, dept, 'ItemName', e.target.value)}
                                      className="w-full bg-yellow-50 outline-none resize-y whitespace-pre-wrap break-words min-h-[28px]"
                                    />
                                  ) : (
                                    item?.ItemName || ''
                                  )}
                                </td>

                                {/* ISSUED QTY */}
                                <td className="p-0.5 border-r border-black text-center font-bold w-14">
                                  {isHeaderEditMode ? (
                                    <input
                                      type="text"
                                      value={item?.Qty !== undefined ? item.Qty : ''}
                                      onChange={(e) => updateDepartmentItemCell(item, dept, 'Qty', e.target.value)}
                                      className="w-full text-center bg-yellow-50 outline-none font-bold"
                                    />
                                  ) : (
                                    item?.Qty !== undefined ? item.Qty : ''
                                  )}
                                </td>

                                {/* Uom */}
                                <td className="p-0.5 border-r border-black text-center font-medium">
                                  {isHeaderEditMode ? (
                                    <input
                                      type="text"
                                      value={item?.UoM || ''}
                                      onChange={(e) => updateDepartmentItemCell(item, dept, 'UoM', e.target.value)}
                                      className="w-full text-center bg-yellow-50 outline-none"
                                    />
                                  ) : (
                                    item?.UoM || ''
                                  )}
                                </td>

                                {/* STOCK ON HAND */}
                                <td className="p-0.5 border-r border-black text-center font-medium">
                                  {isHeaderEditMode ? (
                                    <input
                                      type="text"
                                      value={item?.Stock !== undefined ? item.Stock : ''}
                                      onChange={(e) => updateDepartmentItemCell(item, dept, 'Stock', e.target.value)}
                                      className="w-full text-center bg-yellow-50 outline-none"
                                    />
                                  ) : (
                                    item?.Stock !== undefined ? item.Stock : ''
                                  )}
                                </td>

                                {/* REMARK USED */}
                                <td className="p-0.5 font-medium pl-1">
                                  {isHeaderEditMode ? (
                                    <input
                                      type="text"
                                      value={item?.Remark || ''}
                                      onChange={(e) => updateDepartmentItemCell(item, dept, 'Remark', e.target.value)}
                                      className="w-full bg-yellow-50 outline-none"
                                    />
                                  ) : (
                                    item?.Remark || ''
                                  )}
                                </td>

                              </tr>
                            );
                          })}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>

                {/* Signatures Table Grid */}
                <div className="print-keep-together grid grid-cols-6 border-b-2 border-black text-[11px] font-medium text-black">
                  
                  {/* Top Titles */}
                  <div className="col-span-1 border-r border-black p-1 italic">
                    Prepared by,
                  </div>
                  <div className="col-span-4 border-r border-black p-1 italic text-center">
                    User by,
                  </div>
                  <div className="col-span-1 p-1 italic">
                    Approved by,
                  </div>

                  {/* Empty Signature Boxes */}
                  <div className="col-span-1 border-r border-t border-b border-black h-16"></div>
                  <div className="col-span-1 border-r border-t border-b border-black h-16"></div>
                  <div className="col-span-1 border-r border-t border-b border-black h-16"></div>
                  <div className="col-span-1 border-r border-t border-b border-black h-16"></div>
                  <div className="col-span-1 border-r border-t border-b border-black h-16"></div>
                  <div className="col-span-1 border-t border-b border-black h-16"></div>

                  {/* Role Labels */}
                  <div className="col-span-1 border-r border-black p-1 text-center font-bold text-[10px]">
                    Material Man
                  </div>
                  <div className="col-span-1 border-r border-black p-1 text-center font-bold text-[10px]">
                    Drilling
                  </div>
                  <div className="col-span-1 border-r border-black p-1 text-center font-bold text-[10px]">
                    Mechanic
                  </div>
                  <div className="col-span-1 border-r border-black p-1 text-center font-bold text-[10px]">
                    Electric
                  </div>
                  <div className="col-span-1 border-r border-black p-1 text-center font-bold text-[10px]">
                    Welder
                  </div>
                  <div className="col-span-1 p-1 text-center font-bold text-[10px]">
                    Rig Manager
                  </div>

                </div>

                {/* Company Address Footer */}
                <div className="p-2 text-[9px] text-slate-800 bg-white leading-tight font-medium space-y-0.5">
                  <p>Block R, Kl. Saraswati No. 9A Blok R, Cipete Utara, Kecamatan Kebayoran Baru, Jakarta Selatan, Daerah Khusus Ibukota Jakarta 12150.</p>
                  <p>Tel +61 8 8952 2966 Email: jakartaoffice@silvercitydrilling.co.id</p>
                  <div className="w-full h-1.5 bg-[#00a651] mt-1"></div>
                </div>

              </div>
            ) : isMaterialReceive ? (

              /* ========================================================= */
              /* 3. MATERIAL RECEIVING REPORT FORM LAYOUT (MATCHING ATTACHED IMAGE) */
              /* ========================================================= */
              <div className="space-y-0 text-slate-900 text-xs border-2 border-black bg-white min-w-[760px] font-sans">
                
                {/* 1. Top Header Grid: Company Logo + Support Office */}
                <div className="grid grid-cols-12 border-b-2 border-black">
                  {/* Left Logo Container */}
                  <div className="col-span-3 bg-black p-3 flex items-center justify-center border-r-2 border-black min-h-[85px]">
                    <img
                      src={companyHeader.logoUrl || "https://static.wixstatic.com/media/6daabc_acbf1201bd204e28becacd2ce16a7fb5~mv2.png/v1/fill/w_357,h_100,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/6daabc_acbf1201bd204e28becacd2ce16a7fb5~mv2.png"}
                      alt="Silver City Drilling Logo"
                      className="max-h-14 max-w-full object-contain"
                    />
                  </div>

                  {/* Right Company Information */}
                  <div className="col-span-9 bg-white p-2.5 text-[10px] font-sans leading-tight text-black flex flex-col justify-center">
                    {isHeaderEditMode ? (
                      <div className="space-y-1">
                        <input
                          type="text"
                          value={companyHeader.companyName}
                          onChange={(e) => setCompanyHeader(prev => ({ ...prev, companyName: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-slate-400 rounded text-xs font-black text-black bg-yellow-50 outline-none"
                        />
                        <input
                          type="text"
                          value={companyHeader.supportOffice}
                          onChange={(e) => setCompanyHeader(prev => ({ ...prev, supportOffice: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-slate-400 rounded text-[10px] text-slate-700 bg-yellow-50 outline-none"
                        />
                        <input
                          type="text"
                          value={companyHeader.addressLine1}
                          onChange={(e) => setCompanyHeader(prev => ({ ...prev, addressLine1: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-slate-400 rounded text-[10px] text-slate-700 bg-yellow-50 outline-none"
                        />
                        <input
                          type="text"
                          value={companyHeader.addressLine2}
                          onChange={(e) => setCompanyHeader(prev => ({ ...prev, addressLine2: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-slate-400 rounded text-[10px] text-slate-700 bg-yellow-50 outline-none"
                        />
                        <input
                          type="text"
                          value={companyHeader.phone}
                          onChange={(e) => setCompanyHeader(prev => ({ ...prev, phone: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-slate-400 rounded text-[10px] text-slate-700 bg-yellow-50 outline-none"
                        />
                      </div>
                    ) : (
                      <>
                        <p className="font-extrabold text-xs text-black uppercase mb-0.5">{companyHeader.companyName || 'PT. SILVER CITY DRILLING'}</p>
                        <p className="text-[9px] font-bold text-black uppercase tracking-wider">SUPPORT OFFICE :</p>
                        <p className="text-[10px] text-black font-normal">{companyHeader.addressLine1 || 'Block R, Kl. Saraswati No. 9A Blok R, Cipete Utara,'}</p>
                        <p className="text-[10px] text-black font-normal">{companyHeader.addressLine2 || 'Kec. Kebayoran Baru, Jakarta Selatan, D.K.I Jakarta 12150'}</p>
                        <p className="text-[10px] text-black font-normal">PHONE : {companyHeader.phone || '(+61) 8 8952 2966'}</p>
                      </>
                    )}
                  </div>
                </div>

                {/* 2. Light Green Title Bar */}
                <div className="grid grid-cols-12 border-b-2 border-black bg-[#c8e6c9] items-center text-black font-extrabold text-xs">
                  {/* Left RIG Label */}
                  <div className="col-span-3 border-r-2 border-black px-3 py-1.5 text-left text-[11px]">
                    {isHeaderEditMode ? (
                      <input
                        type="text"
                        value={printDocHeader.RigName || 'RIG SCD#20'}
                        onChange={(e) => setPrintDocHeader(prev => ({ ...prev, RigName: e.target.value }))}
                        className="w-full px-1 py-0.5 border border-slate-400 rounded text-xs font-bold bg-yellow-50 outline-none"
                      />
                    ) : (
                      <span>{printDocHeader.RigName || 'RIG SCD#20'}</span>
                    )}
                  </div>

                  {/* Center Title */}
                  <div className="col-span-5 text-center py-1.5 text-sm font-black uppercase tracking-wide">
                    MATERIAL RECEIVING REPORT
                  </div>

                  {/* Right Date Container */}
                  <div className="col-span-4 border-l-2 border-black px-2 py-1 flex items-center justify-between text-[11px] bg-[#c8e6c9]">
                    <span className="font-bold shrink-0 mr-2">DATE</span>
                    <div className="border border-black bg-white px-2 py-0.5 text-right font-bold text-indigo-950 italic text-[11px] w-full truncate">
                      {isHeaderEditMode ? (
                        <input
                          type="date"
                          value={printDocHeader.Date || ''}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Date: e.target.value }))}
                          className="w-full text-center bg-yellow-50 outline-none font-sans not-italic text-xs"
                        />
                      ) : (
                        <span>{formatLongDate(printDocHeader.Date)}</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 3. Metadata Fields Section */}
                <div className="border-b-2 border-black p-2 bg-white text-[10px] font-bold text-black space-y-1.5">
                  <div className="grid grid-cols-2 gap-x-6">
                    
                    {/* Left Side Metadata */}
                    <div className="space-y-1">
                      {/* RECVD & POSTED BY */}
                      <div className="grid grid-cols-[148px_10px_1fr] items-center gap-x-1">
                        <span className="whitespace-nowrap">RECVD &amp; POSTED BY</span>
                        <span className="text-center">:</span>
                        {isHeaderEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.RecvdPostedBy || 'WAREHOUSE RIG SCD #20'}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, RecvdPostedBy: e.target.value }))}
                            className="w-full border-b border-black text-blue-900 font-bold px-1 bg-yellow-50 outline-none"
                          />
                        ) : (
                          <span className="border-b border-black text-blue-900 font-bold uppercase px-1">
                            {printDocHeader.RecvdPostedBy || 'WAREHOUSE RIG SCD #20'}
                          </span>
                        )}
                      </div>

                      {/* MRQ REFFERENCE */}
                      <div className="grid grid-cols-[148px_10px_1fr] items-center gap-x-1">
                        <span className="whitespace-nowrap">MRQ REFFERENCE</span>
                        <span className="text-center">:</span>
                        {isHeaderEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.MrqRef || ''}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, MrqRef: e.target.value }))}
                            className="w-full border-b border-black text-blue-900 font-bold px-1 bg-yellow-50 outline-none"
                          />
                        ) : (
                          <span className="border-b border-black text-blue-900 font-bold uppercase px-1 min-h-[16px]">
                            {printDocHeader.MrqRef || ''}
                          </span>
                        )}
                      </div>

                      {/* WELL / LOCATION */}
                      <div className="grid grid-cols-[148px_10px_1fr] items-center gap-x-1">
                        <span className="whitespace-nowrap">WELL / LOCATION</span>
                        <span className="text-center">:</span>
                        {isHeaderEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.WellLoc || 'YARD - PAMANUKAN'}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, WellLoc: e.target.value }))}
                            className="w-full border-b border-black text-blue-900 font-bold px-1 bg-yellow-50 outline-none"
                          />
                        ) : (
                          <span className="border-b border-black text-blue-900 font-bold uppercase px-1">
                            {printDocHeader.WellLoc || 'YARD - PAMANUKAN'}
                          </span>
                        )}
                      </div>

                      {/* PROJECT NAME */}
                      <div className="grid grid-cols-[148px_10px_1fr] items-center gap-x-1">
                        <span className="whitespace-nowrap">PROJECT NAME</span>
                        <span className="text-center">:</span>
                        {isHeaderEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.Project || ''}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Project: e.target.value }))}
                            className="w-full border-b border-black text-blue-900 font-bold px-1 bg-yellow-50 outline-none"
                          />
                        ) : (
                          <span className="border-b border-black text-blue-900 font-bold uppercase px-1 min-h-[16px]">
                            {printDocHeader.Project || ''}
                          </span>
                        )}
                      </div>

                      {/* MAIN GROUP (aligned cleanly with left metadata colons) */}
                      <div className="grid grid-cols-[148px_10px_1fr] items-center gap-x-1">
                        <span className="whitespace-nowrap">MAIN GROUP</span>
                        <span className="text-center">:</span>
                        {isHeaderEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.MainGroup || ''}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, MainGroup: e.target.value }))}
                            className="w-full border-b border-black text-blue-900 font-bold px-1 bg-yellow-50 outline-none"
                          />
                        ) : (
                          <span className="border-b border-black text-blue-900 font-bold uppercase px-1 min-h-[16px]">
                            {printDocHeader.MainGroup || ''}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Right Side Metadata */}
                    <div className="space-y-1">
                      {/* MRR No. */}
                      <div className="grid grid-cols-[84px_10px_1fr] items-center gap-x-1">
                        <span className="whitespace-nowrap">MRR No.</span>
                        <span className="text-center">:</span>
                        {isHeaderEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.RequestID || printDocId}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, RequestID: e.target.value }))}
                            className="w-full border-b border-black text-blue-900 font-bold px-1 bg-yellow-50 outline-none"
                          />
                        ) : (
                          <span className="text-blue-900 font-bold px-1">
                            {printDocHeader.RequestID || printDocId}
                          </span>
                        )}
                      </div>

                      {/* DEPT. */}
                      <div className="grid grid-cols-[84px_10px_1fr] items-center gap-x-1">
                        <span className="whitespace-nowrap">DEPT.</span>
                        <span className="text-center">:</span>
                        {isHeaderEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.Department || 'DRILLING'}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Department: e.target.value }))}
                            className="w-full border-b border-black text-blue-900 font-bold px-1 bg-yellow-50 outline-none"
                          />
                        ) : (
                          <span className="border-b border-black text-blue-900 font-bold uppercase px-1">
                            {printDocHeader.Department || 'DRILLING'}
                          </span>
                        )}
                      </div>

                      {/* SUPPLIER */}
                      <div className="grid grid-cols-[84px_10px_1fr] items-center gap-x-1">
                        <span className="whitespace-nowrap">SUPPLIER</span>
                        <span className="text-center">:</span>
                        {isHeaderEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.Supplier || printDocHeader.VendorName || ''}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Supplier: e.target.value }))}
                            className="w-full border-b border-black text-blue-900 font-bold px-1 bg-yellow-50 outline-none"
                          />
                        ) : (
                          <span className="border-b border-black text-blue-900 font-bold uppercase px-1 min-h-[16px]">
                            {printDocHeader.Supplier || printDocHeader.VendorName || ''}
                          </span>
                        )}
                      </div>

                      {/* P.O No. */}
                      <div className="grid grid-cols-[84px_10px_1fr] items-center gap-x-1">
                        <span className="whitespace-nowrap">P.O No.</span>
                        <span className="text-center">:</span>
                        {isHeaderEditMode ? (
                          <input
                            type="text"
                            value={printDocHeader.PoNo || ''}
                            onChange={(e) => setPrintDocHeader(prev => ({ ...prev, PoNo: e.target.value }))}
                            className="w-full border-b border-black text-blue-900 font-bold px-1 bg-yellow-50 outline-none"
                          />
                        ) : (
                          <span className="border-b border-black text-blue-900 font-bold uppercase px-1 min-h-[16px]">
                            {printDocHeader.PoNo || ''}
                          </span>
                        )}
                      </div>
                    </div>

                  </div>
                </div>

                {/* 4. Table Grid */}
                <div className="overflow-x-auto w-full">
                  <table className="w-full border-collapse text-[10px] border-b-2 border-black">
                    <thead>
                      <tr className="bg-white text-black font-black uppercase text-center border-b-2 border-black">
                        <th rowSpan={2} className="p-1 border-r border-black w-7">NO</th>
                        <th rowSpan={2} className="p-1 border-r border-black w-20">MRQ No.</th>
                        <th rowSpan={2} className="p-1 border-r border-black">DESCRIPTION FULL</th>
                        <th colSpan={2} className="p-1 border-r border-black border-b border-black">RECEIVED</th>
                        <th colSpan={4} className="p-1 border-b border-black">By. Supplier</th>
                      </tr>
                      <tr className="bg-white text-black font-black uppercase text-center border-b-2 border-black">
                        <th className="p-1 border-r border-black w-12">QTY</th>
                        <th className="p-1 border-r border-black w-10">U/I</th>
                        <th className="p-1 border-r border-black w-24">Unit Price (USD)</th>
                        <th className="p-1 border-r border-black w-24">Total Price (USD)</th>
                        <th className="p-1 border-r border-black w-24">Unit Price (Rp)</th>
                        <th className="p-1 w-24">Total Price (Rp)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {/* Ensure at least 8 rows rendered matching image.png */}
                      {Array.from({ length: Math.max(8, printDocItems.length) }).map((_, idx) => {
                        const item = printDocItems[idx];
                        return (
                          <tr key={idx} className="border-b border-black h-8 text-[10px] text-black">
                            {/* NO (Blue number) */}
                            <td className="p-0.5 border-r border-black text-center font-bold text-blue-900">
                              {idx + 1}
                            </td>

                            {/* MRQ No. */}
                            <td className="p-0.5 border-r border-black text-center font-medium">
                              {isHeaderEditMode ? (
                                <input
                                  type="text"
                                  value={item?.MRQNo || item?.Remark || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPrintDocItems(prev => {
                                      const copy = [...prev];
                                      while (copy.length <= idx) copy.push({});
                                      copy[idx] = { ...copy[idx], MRQNo: val };
                                      return copy;
                                    });
                                  }}
                                  className="w-full text-center bg-yellow-50 outline-none"
                                />
                              ) : (
                                item?.MRQNo || item?.Remark || ''
                              )}
                            </td>

                            {/* DESCRIPTION FULL */}
                            <td className="p-0.5 border-r border-black font-medium pl-1.5 whitespace-pre-wrap break-words">
                              {isHeaderEditMode ? (
                                <input
                                  type="text"
                                  value={item?.ItemName || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPrintDocItems(prev => {
                                      const copy = [...prev];
                                      while (copy.length <= idx) copy.push({});
                                      copy[idx] = { ...copy[idx], ItemName: val };
                                      return copy;
                                    });
                                  }}
                                  className="w-full bg-yellow-50 outline-none"
                                />
                              ) : (
                                item?.ItemName || ''
                              )}
                            </td>

                            {/* QTY */}
                            <td className="p-0.5 border-r border-black text-center font-bold">
                              {isHeaderEditMode ? (
                                <input
                                  type="text"
                                  value={item?.Qty !== undefined ? item.Qty : ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPrintDocItems(prev => {
                                      const copy = [...prev];
                                      while (copy.length <= idx) copy.push({});
                                      copy[idx] = { ...copy[idx], Qty: val };
                                      return copy;
                                    });
                                  }}
                                  className="w-full text-center bg-yellow-50 outline-none font-bold"
                                />
                              ) : (
                                item?.Qty !== undefined ? item.Qty : ''
                              )}
                            </td>

                            {/* U/I */}
                            <td className="p-0.5 border-r border-black text-center font-medium">
                              {isHeaderEditMode ? (
                                <input
                                  type="text"
                                  value={item?.UoM || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPrintDocItems(prev => {
                                      const copy = [...prev];
                                      while (copy.length <= idx) copy.push({});
                                      copy[idx] = { ...copy[idx], UoM: val };
                                      return copy;
                                    });
                                  }}
                                  className="w-full text-center bg-yellow-50 outline-none"
                                />
                              ) : (
                                item?.UoM || ''
                              )}
                            </td>

                            {/* Unit Price (USD) */}
                            <td className="p-0.5 border-r border-black text-right font-medium pr-1">
                              {isHeaderEditMode ? (
                                <input
                                  type="text"
                                  value={item?.UnitPriceUSD !== undefined ? item.UnitPriceUSD : ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPrintDocItems(prev => {
                                      const copy = [...prev];
                                      while (copy.length <= idx) copy.push({});
                                      copy[idx] = { ...copy[idx], UnitPriceUSD: val };
                                      return copy;
                                    });
                                  }}
                                  className="w-full text-right bg-yellow-50 outline-none"
                                />
                              ) : (
                                item?.UnitPriceUSD ? formatCurrency(item.UnitPriceUSD) : ''
                              )}
                            </td>

                            {/* Total Price (USD) */}
                            <td className="p-0.5 border-r border-black text-right font-medium pr-1">
                              {isHeaderEditMode ? (
                                <input
                                  type="text"
                                  value={item?.TotalPriceUSD !== undefined ? item.TotalPriceUSD : ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPrintDocItems(prev => {
                                      const copy = [...prev];
                                      while (copy.length <= idx) copy.push({});
                                      copy[idx] = { ...copy[idx], TotalPriceUSD: val };
                                      return copy;
                                    });
                                  }}
                                  className="w-full text-right bg-yellow-50 outline-none"
                                />
                              ) : (
                                item?.TotalPriceUSD ? formatCurrency(item.TotalPriceUSD) : ''
                              )}
                            </td>

                            {/* Unit Price (Rp) */}
                            <td className="p-0.5 border-r border-black text-right font-medium pr-1">
                              {isHeaderEditMode ? (
                                <input
                                  type="text"
                                  value={item?.UnitPriceIDR || item?.UnitPrice || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPrintDocItems(prev => {
                                      const copy = [...prev];
                                      while (copy.length <= idx) copy.push({});
                                      copy[idx] = { ...copy[idx], UnitPriceIDR: val };
                                      return copy;
                                    });
                                  }}
                                  className="w-full text-right bg-yellow-50 outline-none"
                                />
                              ) : (
                                (item?.UnitPriceIDR || item?.UnitPrice) ? formatCurrency(item?.UnitPriceIDR || item?.UnitPrice) : ''
                              )}
                            </td>

                            {/* Total Price (Rp) */}
                            <td className="p-0.5 text-right font-medium pr-1">
                              {isHeaderEditMode ? (
                                <input
                                  type="text"
                                  value={item?.TotalPriceIDR || item?.TotalPrice || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPrintDocItems(prev => {
                                      const copy = [...prev];
                                      while (copy.length <= idx) copy.push({});
                                      copy[idx] = { ...copy[idx], TotalPriceIDR: val };
                                      return copy;
                                    });
                                  }}
                                  className="w-full text-right bg-yellow-50 outline-none"
                                />
                              ) : (
                                (item?.TotalPriceIDR || item?.TotalPrice) ? formatCurrency(item?.TotalPriceIDR || item?.TotalPrice) : ''
                              )}
                            </td>

                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* 5. Bottom Signatures & Totals Section */}
                <div className="print-keep-together grid grid-cols-12 border-b-2 border-black text-black">
                  
                  {/* Box 1: RECEIVED BY */}
                  <div className="col-span-3 border-r-2 border-black p-2 flex flex-col justify-between h-28">
                    <span className="font-bold text-[10px] uppercase">RECEIVED BY,</span>
                    
                    {/* Signature Area */}
                    <div className="flex-1"></div>

                    <div className="text-center border-t border-black pt-1">
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.ReceivedByTitle || 'MATERIAL MAN'}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, ReceivedByTitle: e.target.value }))}
                          className="w-full text-center font-extrabold text-[10px] uppercase bg-yellow-50 outline-none"
                        />
                      ) : (
                        <span className="font-extrabold text-[10px] uppercase block">
                          {printDocHeader.ReceivedByTitle || 'MATERIAL MAN'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Box 2: APPROVED BY */}
                  <div className="col-span-3 border-r-2 border-black p-2 flex flex-col justify-between h-28">
                    <span className="font-bold text-[10px] uppercase">APPROVED BY</span>
                    
                    {/* Signature Area */}
                    <div className="flex-1"></div>

                    <div className="text-center border-t border-black pt-1">
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.ApprovedByTitle || 'RIG MANAGER'}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, ApprovedByTitle: e.target.value }))}
                          className="w-full text-center font-extrabold text-[10px] uppercase bg-yellow-50 outline-none"
                        />
                      ) : (
                        <span className="font-extrabold text-[10px] uppercase block">
                          {printDocHeader.ApprovedByTitle || 'RIG MANAGER'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Box 3: TOTAL USD */}
                  <div className="col-span-3 border-r-2 border-black p-2 flex items-center justify-between font-bold text-xs text-black">
                    <span className="uppercase">TOTAL</span>
                    <span className="text-blue-900 font-extrabold">$</span>
                    <span className="text-blue-900 font-extrabold">
                      {calculateReceiveTotals().totalUSD > 0 ? formatCurrency(calculateReceiveTotals().totalUSD) : '-'}
                    </span>
                  </div>

                  {/* Box 4: TOTAL Rp */}
                  <div className="col-span-3 p-2 flex items-center justify-between font-bold text-xs text-black">
                    <span className="uppercase">TOTAL</span>
                    <span className="text-blue-900 font-extrabold">Rp</span>
                    <span className="text-blue-900 font-extrabold">
                      {calculateReceiveTotals().totalIDR > 0 ? formatCurrency(calculateReceiveTotals().totalIDR) : '-'}
                    </span>
                  </div>

                </div>

                {/* 6. Footer Company Address & Green Accent Line */}
                <div className="p-2 text-[9px] text-black bg-white leading-tight font-medium">
                  <div className="w-full h-1 bg-[#00a651] mb-1.5 rounded-full"></div>
                  <p>Block R, Kl. Saraswati No. 9A Blok R, Cipete Utara, Kec. Kebayoran Baru, Jakarta Selatan, D.K.I Jakarta 12150.</p>
                  <p>Tel +61 8 8952 2966 Email: jakartaoffice@silvercitydrilling.co.id</p>
                  <div className="w-full h-0.5 bg-[#00a651] mt-1.5"></div>
                </div>

              </div>
            ) : (

              /* ========================================================= */
              /* 3. STANDARD DOCUMENT FORM LAYOUT (MATERIAL REQUEST / RECEIVE) */
              /* ========================================================= */
              <div className="space-y-0 text-slate-900 text-xs border-2 border-blue-900 bg-white min-w-[620px]">
                <div className="grid grid-cols-2 border-b-2 border-blue-900">
                  <div className="p-3 bg-white flex flex-col justify-between border-r-2 border-blue-900 space-y-2">
                    <div className="flex items-center space-x-2 mb-1">
                      <img
                        src={companyHeader.logoUrl}
                        alt="Logo"
                        className="h-9 object-contain self-start"
                      />
                    </div>
                    
                    <div className="text-[9px] text-slate-700 leading-tight space-y-1">
                      {isHeaderEditMode ? (
                        <div className="space-y-1">
                          <input
                            type="text"
                            value={companyHeader.companyName}
                            onChange={(e) => setCompanyHeader(prev => ({ ...prev, companyName: e.target.value }))}
                            placeholder="Company Name"
                            className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[10px] font-bold text-blue-950 bg-yellow-50/50 outline-none"
                          />
                          <input
                            type="text"
                            value={companyHeader.supportOffice}
                            onChange={(e) => setCompanyHeader(prev => ({ ...prev, supportOffice: e.target.value }))}
                            placeholder="Header Support Office"
                            className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[9px] font-semibold text-slate-600 bg-yellow-50/50 outline-none"
                          />
                          <input
                            type="text"
                            value={companyHeader.addressLine1}
                            onChange={(e) => setCompanyHeader(prev => ({ ...prev, addressLine1: e.target.value }))}
                            placeholder="Address Line 1"
                            className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[9px] text-slate-700 bg-yellow-50/50 outline-none"
                          />
                          <input
                            type="text"
                            value={companyHeader.addressLine2}
                            onChange={(e) => setCompanyHeader(prev => ({ ...prev, addressLine2: e.target.value }))}
                            placeholder="Address Line 2"
                            className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[9px] text-slate-700 bg-yellow-50/50 outline-none"
                          />
                          <div className="flex items-center space-x-1">
                            <span className="font-bold text-[9px]">TEL:</span>
                            <input
                              type="text"
                              value={companyHeader.phone}
                              onChange={(e) => setCompanyHeader(prev => ({ ...prev, phone: e.target.value }))}
                              placeholder="Phone No."
                              className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[9px] text-slate-700 bg-yellow-50/50 outline-none"
                            />
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className="font-bold text-blue-950 text-[10px] uppercase">{companyHeader.companyName}</p>
                          <p className="font-semibold text-slate-600">{companyHeader.supportOffice}</p>
                          <p>{companyHeader.addressLine1}</p>
                          <p>{companyHeader.addressLine2}</p>
                          <p className="font-medium">PHONE : {companyHeader.phone}</p>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="p-2.5 space-y-1 text-[11px] bg-white flex flex-col justify-center">
                    <div className="grid grid-cols-[136px_12px_1fr] items-center gap-x-1">
                      <span className="font-bold text-slate-700 whitespace-nowrap">{printDocHeader.DocNoLabel || 'MRQ No.'}</span>
                      <span className="text-center font-bold text-slate-700">:</span>
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.RequestID || printDocId}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, RequestID: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[10px] font-black text-blue-900 bg-yellow-50/50 outline-none"
                        />
                      ) : (
                        <strong className="text-blue-900 font-black">{printDocHeader.RequestID || printDocId}</strong>
                      )}
                    </div>

                    <div className="grid grid-cols-[136px_12px_1fr] items-center gap-x-1">
                      <span className="font-bold text-slate-700 whitespace-nowrap">DATE</span>
                      <span className="text-center font-bold text-slate-700">:</span>
                      {isHeaderEditMode ? (
                        <input
                          type="date"
                          value={printDocHeader.Date || ''}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, Date: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[10px] font-semibold bg-yellow-50/50 outline-none"
                        />
                      ) : (
                        <span>{printDocHeader.Date}</span>
                      )}
                    </div>

                    <div className="grid grid-cols-[136px_12px_1fr] items-center gap-x-1">
                      <span className="font-bold text-slate-700 whitespace-nowrap">WELL / LOC.</span>
                      <span className="text-center font-bold text-slate-700">:</span>
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.WellLoc || ''}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, WellLoc: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[10px] font-semibold bg-yellow-50/50 outline-none"
                        />
                      ) : (
                        <span>{printDocHeader.WellLoc}</span>
                      )}
                    </div>

                    <div className="grid grid-cols-[136px_12px_1fr] items-center gap-x-1">
                      <span className="font-bold text-slate-700 whitespace-nowrap">RIG NAME</span>
                      <span className="text-center font-bold text-slate-700">:</span>
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.RigName || 'Rig Silver City 20'}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, RigName: e.target.value }))}
                          className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[10px] font-semibold bg-yellow-50/50 outline-none"
                        />
                      ) : (
                        <span>{printDocHeader.RigName || 'Rig Silver City 20'}</span>
                      )}
                    </div>

                    <div className="grid grid-cols-[136px_12px_1fr] items-center gap-x-1">
                      <span className="font-bold text-slate-700 whitespace-nowrap">DEPT</span>
                      <span className="text-center font-bold text-slate-700">:</span>
                      {effectiveEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.Department || ''}
                          onChange={(e) => {
                            const newDept = e.target.value;
                            setPrintDocHeader(prev => ({
                              ...prev,
                              Department: newDept,
                              UserBy: (!prev.UserBy || prev.UserBy === prev.Department) ? newDept : prev.UserBy
                            }));
                          }}
                          className="w-full px-1.5 py-0.5 border border-blue-300 rounded text-[10px] font-semibold bg-yellow-50/50 outline-none"
                        />
                      ) : (
                        <span>{printDocHeader.Department}</span>
                      )}
                    </div>

                    <div className="grid grid-cols-[136px_12px_1fr] items-center gap-x-1">
                      <span className="font-bold text-slate-700 whitespace-nowrap">PRIORITY STATUS</span>
                      <span className="text-center font-bold text-slate-700">:</span>
                      {effectiveEditMode ? (
                        <select
                          value={printDocHeader.Priority || 'Normal'}
                          onChange={(e) => {
                            const nextPriority = e.target.value;
                            setPrintDocHeader(prev => ({ ...prev, Priority: nextPriority }));
                            setPrintDocItems(prev =>
                              prev.map(row =>
                                row.ItemID || row.ItemName || (row.Qty !== undefined && row.Qty !== '')
                                  ? { ...row, Priority: nextPriority }
                                  : row
                              )
                            );
                          }}
                          className={`w-full px-1.5 py-0.5 border rounded text-[10px] font-black outline-none cursor-pointer ${
                            (printDocHeader.Priority || 'Normal') === 'Urgent'
                              ? 'border-rose-400 bg-rose-50 text-rose-700'
                              : (printDocHeader.Priority || 'Normal') === 'High'
                              ? 'border-amber-400 bg-amber-50 text-amber-700'
                              : 'border-blue-300 bg-yellow-50/50 text-slate-800'
                          }`}
                        >
                          <option value="Normal">Normal</option>
                          <option value="High">High</option>
                          <option value="Urgent">Urgent</option>
                        </select>
                      ) : (
                        <div>
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-black uppercase ${
                              (printDocHeader.Priority || 'Normal') === 'Urgent'
                                ? 'bg-rose-100 text-rose-700 border border-rose-300'
                                : (printDocHeader.Priority || 'Normal') === 'High'
                                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {printDocHeader.Priority || 'Normal'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="bg-blue-600 text-white text-center font-black py-1.5 uppercase tracking-wider border-b-2 border-blue-900 text-sm flex items-center justify-center">
                  {effectiveEditMode ? (
                    <input
                      type="text"
                      value={printDocHeader.DocTitle || 'MATERIAL REQUEST'}
                      onChange={(e) => setPrintDocHeader(prev => ({ ...prev, DocTitle: e.target.value }))}
                      className="bg-blue-700 text-white text-center font-black px-3 py-0.5 rounded text-xs border border-blue-400 outline-none w-2/3"
                      placeholder="Document Form Title"
                    />
                  ) : (
                    <span>{printDocHeader.DocTitle || 'MATERIAL REQUEST'}</span>
                  )}
                </div>

                {/* DESTINATION / NEEDED FOR box (below MATERIAL REQUEST title, above items table) */}
                <div className="border-b-2 border-blue-900 bg-white text-xs">
                  <div className="py-1.5 px-3 text-center font-extrabold text-slate-900 uppercase tracking-wider border-b border-blue-900 text-[11px]">
                    DESTINATION / NEEDED FOR
                  </div>
                  <div className="py-2 px-3 text-center min-h-[34px] flex items-center justify-center">
                    {effectiveEditMode ? (
                      <textarea
                        rows={1}
                        value={printDocHeader.NeededFor || ''}
                        onChange={(e) => setPrintDocHeader(prev => ({ ...prev, NeededFor: e.target.value }))}
                        placeholder="Masukkan Destination / Needed For..."
                        className="w-full max-w-2xl border border-blue-300 px-3 py-1 text-xs text-center bg-yellow-50/70 font-semibold text-blue-700 rounded outline-none focus:ring-1 focus:ring-blue-500 whitespace-pre-wrap break-words resize-y min-h-[26px] leading-snug"
                      />
                    ) : (
                      <span className="font-semibold text-blue-700 text-xs sm:text-sm whitespace-pre-wrap break-words leading-snug">
                        {printDocHeader.NeededFor || ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto w-full">
                  <table className="w-full min-w-[600px] border-collapse border-b-2 border-blue-900 text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-[11px] border-b-2 border-blue-900">
                        <th className="p-2 border-r-2 border-blue-900 w-10">NO</th>
                        <th className="p-2 border-r-2 border-blue-900 w-14">QTY</th>
                        <th className="p-2 border-r-2 border-blue-900 w-14">UoM</th>
                        <th className="p-2 border-r-2 border-blue-900 w-24">MAT. CODE</th>
                        <th className="p-2 border-r-2 border-blue-900">DESCRIPTION FULL</th>
                        <th className="p-2 border-r-2 border-blue-900 w-14">STOCK</th>
                        <th className="p-2 border-r-2 border-blue-900 w-20">PRIORITY</th>
                        <th className="p-2 w-24">REMARK</th>
                      </tr>
                    </thead>
                    <tbody>
                      {printDocItems.map((r, idx) => {
                        const hasItemContent = Boolean(
                          r.ItemID || r.ItemName || (r.Qty !== undefined && r.Qty !== '')
                        );
                        const rowPriority = r.Priority || printDocHeader.Priority || 'Normal';
                        return (
                          <tr key={idx} className="border-b border-blue-900 h-9">
                            <td className="p-1 border-r border-blue-900 text-center font-bold text-slate-500">{idx + 1}</td>
                            <td className="p-1 border-r border-blue-900 text-center font-bold">{r.Qty}</td>
                            <td className="p-1 border-r border-blue-900 text-center font-medium">{r.UoM || ''}</td>
                            <td className="p-1 border-r border-blue-900 text-center font-medium">{r.ItemID}</td>
                            <td className="p-1 border-r border-blue-900 font-medium">{r.ItemName}</td>
                            <td className="p-1 border-r border-blue-900 text-center font-medium">{r.Stock !== undefined ? r.Stock : ''}</td>
                            <td className="p-1 border-r border-blue-900 text-center font-bold">
                              {hasItemContent ? (
                                effectiveEditMode ? (
                                  <select
                                    value={rowPriority}
                                    onChange={(e) => {
                                      const nextVal = e.target.value;
                                      setPrintDocItems(prev => {
                                        const copy = [...prev];
                                        copy[idx] = { ...copy[idx], Priority: nextVal };
                                        return copy;
                                      });
                                    }}
                                    className={`w-full text-center text-[10px] font-black rounded px-1 py-0.5 outline-none cursor-pointer ${
                                      rowPriority === 'Urgent'
                                        ? 'bg-rose-50 text-rose-700'
                                        : rowPriority === 'High'
                                        ? 'bg-amber-50 text-amber-800'
                                        : 'bg-yellow-50 text-slate-800'
                                    }`}
                                  >
                                    <option value="Normal">Normal</option>
                                    <option value="High">High</option>
                                    <option value="Urgent">Urgent</option>
                                  </select>
                                ) : (
                                  <span
                                    className={`text-[10px] font-black uppercase ${
                                      rowPriority === 'Urgent'
                                        ? 'text-rose-700'
                                        : rowPriority === 'High'
                                        ? 'text-amber-700'
                                        : 'text-slate-700'
                                    }`}
                                  >
                                    {rowPriority}
                                  </span>
                                )
                              ) : (
                                ''
                              )}
                            </td>
                            <td className="p-1 text-center font-medium">{r.Remark || ''}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="print-keep-together grid grid-cols-4 border-b-2 border-blue-900 text-center text-[10px] font-bold">
                  <div className="border-r-2 border-blue-900 p-2 flex flex-col justify-between h-24">
                    <span className="text-slate-500">User by</span>
                    <div className="border-t border-slate-800 pt-1">
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.UserBy || 'Mechanic'}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, UserBy: e.target.value }))}
                          className="w-full text-center bg-yellow-50 outline-none text-[10px] font-bold"
                        />
                      ) : (
                        <span>{printDocHeader.UserBy || 'Mechanic'}</span>
                      )}
                    </div>
                  </div>
                  <div className="border-r-2 border-blue-900 p-2 flex flex-col justify-between h-24">
                    <span className="text-slate-500">Prepared by</span>
                    <div className="border-t border-slate-800 pt-1">
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.PreparedBy || 'Material Man'}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, PreparedBy: e.target.value }))}
                          className="w-full text-center bg-yellow-50 outline-none text-[10px] font-bold"
                        />
                      ) : (
                        <span>{printDocHeader.PreparedBy || 'Material Man'}</span>
                      )}
                    </div>
                  </div>
                  <div className="border-r-2 border-blue-900 p-2 flex flex-col justify-between h-24">
                    <span className="text-slate-500">Acknowledged by</span>
                    <div className="border-t border-slate-800 pt-1">
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.AcknowledgedBy || 'Rig Manager'}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, AcknowledgedBy: e.target.value }))}
                          className="w-full text-center bg-yellow-50 outline-none text-[10px] font-bold"
                        />
                      ) : (
                        <span>{printDocHeader.AcknowledgedBy || 'Rig Manager'}</span>
                      )}
                    </div>
                  </div>
                  <div className="p-2 flex flex-col justify-between h-24">
                    <span className="text-slate-500">Approved By</span>
                    <div className="border-t border-slate-800 pt-1">
                      {isHeaderEditMode ? (
                        <input
                          type="text"
                          value={printDocHeader.ApprovedBy || 'General Manager'}
                          onChange={(e) => setPrintDocHeader(prev => ({ ...prev, ApprovedBy: e.target.value }))}
                          className="w-full text-center bg-yellow-50 outline-none text-[10px] font-bold"
                        />
                      ) : (
                        <span>{printDocHeader.ApprovedBy || 'General Manager'}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="p-2 text-[9px] text-slate-600 bg-slate-50 flex justify-between items-center gap-2">
                  <span className="font-semibold">{companyHeader.addressLine1} {companyHeader.addressLine2}</span>
                  <span className="font-semibold">Email: {companyHeader.email}</span>
                </div>
              </div>
            )}

          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-2.5 print:hidden">
          {canEdit ? (
            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleManualSaveAndClose}
                className="px-5 py-2.5 bg-emerald-600 text-white rounded-xl text-sm font-bold hover:bg-emerald-700 shadow-md shadow-emerald-600/20 transition flex items-center justify-center gap-2 cursor-pointer w-full sm:w-auto"
              >
                <i className="fa-solid fa-floppy-disk text-sm"></i> Save & Close
              </button>
              <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                {autoSaveStatus === 'saving' ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin text-amber-500"></i>
                    <span>Menyimpan otomatis...</span>
                  </>
                ) : autoSaveStatus === 'saved' ? (
                  <>
                    <i className="fa-solid fa-circle-check text-emerald-600"></i>
                    <span className="text-emerald-700">Tersimpan otomatis</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-cloud-arrow-up text-slate-400"></i>
                    <span>Auto-save aktif saat edit & tutup</span>
                  </>
                )}
              </span>
            </div>
          ) : (
            <div className="text-xs font-bold text-slate-500 flex items-center gap-2">
              <i className="fa-solid fa-lock text-slate-400"></i>
              <span>Akun Anda hanya memiliki izin lihat & cetak pada dokumen ini.</span>
            </div>
          )}

          <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={handlePrintDocument}
              className="px-5 py-2.5 bg-yellow-400 text-slate-900 rounded-xl text-sm font-bold hover:bg-yellow-500 shadow-md shadow-yellow-400/20 transition flex items-center justify-center gap-2 cursor-pointer w-full sm:w-auto"
            >
              <i className="fa-solid fa-print text-sm"></i> Print Document
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};

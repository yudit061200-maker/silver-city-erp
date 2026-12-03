import React, { useMemo, useState } from 'react';
import { CompanyHeader, DocHeader, RecordRow } from '../types';
import {
  DocumentExportType,
  DocumentPeriodMode,
  exportMaterialRequestToExcel,
  exportPurchaseOrderToExcel,
  filterDocumentsByPeriod,
  getAvailableDocumentPeriods,
  getDocumentExportSummary,
} from '../utils/exportDocumentsExcel';

interface ExportDocumentsExcelModalProps {
  docType: DocumentExportType;
  allRows: RecordRow[];
  filteredRows: RecordRow[];
  hasActiveFilter: boolean;
  items: RecordRow[];
  savedDocHeaders: Record<string, DocHeader>;
  companyHeader?: CompanyHeader;
  onClose: () => void;
  onSuccess: (fileName: string) => void;
  onError: (msg: string) => void;
}

const MONTH_LABELS_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

const formatMonthChip = (ym: string) => {
  const [y, m] = ym.split('-');
  const mIdx = parseInt(m, 10) - 1;
  return `${MONTH_LABELS_ID[mIdx] || m} ${y}`;
};

export const ExportDocumentsExcelModal: React.FC<ExportDocumentsExcelModalProps> = ({
  docType,
  allRows,
  filteredRows,
  hasActiveFilter,
  items,
  savedDocHeaders,
  companyHeader,
  onClose,
  onSuccess,
  onError,
}) => {
  const isPo = docType === 'PurchaseOrder';
  const titleLabel = isPo ? 'Purchase Order (PO)' : 'Material Request (MRQ)';

  const [scope, setScope] = useState<'all' | 'filtered'>('all');
  const sourceRows = scope === 'filtered' && hasActiveFilter ? filteredRows : allRows;

  const availablePeriods = useMemo(
    () => getAvailableDocumentPeriods(sourceRows),
    [sourceRows]
  );

  const defaultMonth = availablePeriods.months[0] || new Date().toISOString().slice(0, 7);
  const defaultYear = availablePeriods.years[0] || new Date().getFullYear();

  const [periodMode, setPeriodMode] = useState<DocumentPeriodMode>('month');
  const [selectedMonths, setSelectedMonths] = useState<string[]>([defaultMonth]);
  const [monthInput, setMonthInput] = useState<string>(defaultMonth);

  const [selectedYears, setSelectedYears] = useState<number[]>([defaultYear]);
  const [yearInput, setYearInput] = useState<string>(String(defaultYear));

  const [isExporting, setIsExporting] = useState(false);

  const sortedSelectedMonths = useMemo(
    () => [...selectedMonths].sort((a, b) => a.localeCompare(b)),
    [selectedMonths]
  );
  const sortedSelectedYears = useMemo(
    () => [...selectedYears].sort((a, b) => a - b),
    [selectedYears]
  );

  const matchingRows = useMemo(
    () =>
      filterDocumentsByPeriod(
        sourceRows,
        periodMode,
        sortedSelectedMonths,
        sortedSelectedYears
      ),
    [sourceRows, periodMode, sortedSelectedMonths, sortedSelectedYears]
  );

  const summary = useMemo(
    () =>
      getDocumentExportSummary({
        docType,
        rows: matchingRows,
        items,
        savedDocHeaders,
      }),
    [docType, matchingRows, items, savedDocHeaders]
  );

  const toggleMonth = (ym: string) => {
    setSelectedMonths((prev) => {
      if (prev.includes(ym)) {
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== ym);
      }
      return [...prev, ym];
    });
  };

  const handleAddMonth = () => {
    if (!monthInput || !/^\d{4}-\d{2}$/.test(monthInput)) return;
    setSelectedMonths((prev) => (prev.includes(monthInput) ? prev : [...prev, monthInput]));
  };

  const toggleYear = (yr: number) => {
    setSelectedYears((prev) => {
      if (prev.includes(yr)) {
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== yr);
      }
      return [...prev, yr];
    });
  };

  const handleAddYear = () => {
    const parsed = parseInt(yearInput, 10);
    if (!Number.isFinite(parsed) || parsed < 2000 || parsed > 2100) return;
    setSelectedYears((prev) => (prev.includes(parsed) ? prev : [...prev, parsed]));
  };

  const handleDownload = async () => {
    if (matchingRows.length === 0) {
      onError(`Tidak ada data ${titleLabel} pada periode yang dipilih.`);
      return;
    }
    try {
      setIsExporting(true);
      let fileName = '';
      if (isPo) {
        fileName = await exportPurchaseOrderToExcel({
          purchaseOrders: sourceRows,
          items,
          savedDocHeaders,
          companyHeader,
          periodMode,
          selectedMonths: sortedSelectedMonths,
          selectedYears: sortedSelectedYears,
        });
      } else {
        fileName = await exportMaterialRequestToExcel({
          requests: sourceRows,
          savedDocHeaders,
          companyHeader,
          periodMode,
          selectedMonths: sortedSelectedMonths,
          selectedYears: sortedSelectedYears,
        });
      }
      onSuccess(fileName);
      onClose();
    } catch (err: any) {
      onError(`Gagal mengekspor Excel: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
      <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-800">
        {/* Header */}
        <div className="bg-emerald-700 text-white px-6 py-4 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/15 flex items-center justify-center text-lg">
              <i className="fa-solid fa-file-excel"></i>
            </div>
            <div>
              <h3 className="font-extrabold text-base tracking-wide">
                Export Excel {titleLabel}
              </h3>
              <p className="text-xs text-emerald-100 font-medium">
                Laporan tabel lengkap &amp; rapi (.xlsx) — pilihan Per Bulan atau Per Tahun
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-emerald-100 hover:text-white text-2xl leading-none px-1 cursor-pointer"
          >
            &times;
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 text-sm overflow-y-auto">
          {/* Period Mode Tabs: Per Month vs Per Year */}
          <div className="space-y-2">
            <label className="block font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wide text-xs">
              Mode Periode Export
            </label>
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setPeriodMode('month')}
                className={`py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition cursor-pointer ${
                  periodMode === 'month'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-regular fa-calendar"></i>
                <span>Per Bulan (Per Month)</span>
              </button>
              <button
                type="button"
                onClick={() => setPeriodMode('year')}
                className={`py-2.5 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition cursor-pointer ${
                  periodMode === 'year'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-calendar-days"></i>
                <span>Per Tahun (Per Year)</span>
              </button>
            </div>
          </div>

          {/* Per Month Selector */}
          {periodMode === 'month' ? (
            <div className="space-y-3">
              <label className="block font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wide text-xs">
                Pilih Bulan &amp; Tahun
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="month"
                  value={monthInput}
                  onChange={(e) => setMonthInput(e.target.value)}
                  className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-bold text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="button"
                  onClick={handleAddMonth}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0 shadow-xs"
                >
                  <i className="fa-solid fa-plus text-[10px]"></i> Tambah
                </button>
              </div>

              {/* Selected Months */}
              <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-2xl p-3 space-y-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 block">
                  Bulan Terpilih ({sortedSelectedMonths.length}):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {sortedSelectedMonths.map((ym) => (
                    <span
                      key={`doc-sel-m-${ym}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-extrabold shadow-xs"
                    >
                      <span>{formatMonthChip(ym)}</span>
                      {sortedSelectedMonths.length > 1 && (
                        <button
                          type="button"
                          onClick={() => toggleMonth(ym)}
                          className="ml-0.5 hover:text-emerald-200 cursor-pointer leading-none text-sm font-black"
                        >
                          &times;
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>

              {availablePeriods.months.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    Periode bulan dengan data {isPo ? 'PO' : 'MRQ'} (klik untuk pilih/batal):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {availablePeriods.months.slice(0, 12).map((ym) => {
                      const active = selectedMonths.includes(ym);
                      return (
                        <button
                          key={ym}
                          type="button"
                          onClick={() => toggleMonth(ym)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer border flex items-center gap-1.5 ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                          }`}
                        >
                          {active && <i className="fa-solid fa-check text-[10px]"></i>}
                          <span>{formatMonthChip(ym)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Per Year Selector */
            <div className="space-y-3">
              <label className="block font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wide text-xs">
                Pilih Tahun Export
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={2000}
                  max={2100}
                  value={yearInput}
                  onChange={(e) => setYearInput(e.target.value)}
                  placeholder="Contoh: 2026"
                  className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-bold text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="button"
                  onClick={handleAddYear}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0 shadow-xs"
                >
                  <i className="fa-solid fa-plus text-[10px]"></i> Tambah Tahun
                </button>
              </div>

              <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-2xl p-3 space-y-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 block">
                  Tahun Terpilih ({sortedSelectedYears.length}):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {sortedSelectedYears.map((yr) => (
                    <span
                      key={`doc-sel-y-${yr}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-extrabold shadow-xs"
                    >
                      <span>Tahun {yr}</span>
                      {sortedSelectedYears.length > 1 && (
                        <button
                          type="button"
                          onClick={() => toggleYear(yr)}
                          className="ml-0.5 hover:text-emerald-200 cursor-pointer leading-none text-sm font-black"
                        >
                          &times;
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>

              {availablePeriods.years.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    Tahun dengan data {isPo ? 'PO' : 'MRQ'}:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {availablePeriods.years.map((yr) => {
                      const active = selectedYears.includes(yr);
                      return (
                        <button
                          key={yr}
                          type="button"
                          onClick={() => toggleYear(yr)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer border flex items-center gap-1.5 ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                          }`}
                        >
                          {active && <i className="fa-solid fa-check text-[10px]"></i>}
                          <span>{yr}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Scope selector when search/filter is active */}
          {hasActiveFilter && (
            <div className="space-y-2">
              <label className="block font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wider text-[11px]">
                Cakupan Data
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    scope === 'all'
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <div className="font-extrabold">Semua Data</div>
                  <div className="text-[11px] opacity-80">{allRows.length} baris total</div>
                </button>
                <button
                  type="button"
                  onClick={() => setScope('filtered')}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    scope === 'filtered'
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <div className="font-extrabold">Hasil Filter Saat Ini</div>
                  <div className="text-[11px] opacity-80">{filteredRows.length} baris terpilih</div>
                </button>
              </div>
            </div>
          )}

          {/* Live Summary Preview */}
          {isPo ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700">
              <div className="text-center">
                <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">Dokumen PO</div>
                <div className="text-base font-black text-slate-900 dark:text-white mt-0.5">
                  {summary.docCount.toLocaleString('id-ID')}
                </div>
                <div className="text-[10px] text-slate-400">{summary.lineItemCount} item</div>
              </div>
              <div className="text-center sm:border-l border-slate-200 dark:border-slate-700">
                <div className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase">Grand Total</div>
                <div className="text-xs font-black text-indigo-700 dark:text-indigo-300 mt-1">
                  Rp {Math.round(summary.totalValueIDR).toLocaleString('id-ID')}
                </div>
                <div className="text-[10px] text-slate-400">
                  ${summary.totalValueUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} • A${summary.totalValueAUD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
              <div className="text-center sm:border-l border-slate-200 dark:border-slate-700">
                <div className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase">Total Payment</div>
                <div className="text-xs font-black text-emerald-700 dark:text-emerald-300 mt-1">
                  Rp {Math.round(summary.totalPaymentIDR).toLocaleString('id-ID')}
                </div>
              </div>
              <div className="text-center sm:border-l border-slate-200 dark:border-slate-700">
                <div className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase">Sisa Tagihan</div>
                <div className="text-xs font-black text-amber-700 dark:text-amber-300 mt-1">
                  Rp {Math.round(summary.totalBalanceIDR).toLocaleString('id-ID')}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2.5 bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700">
              <div className="text-center">
                <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">Dokumen MRQ</div>
                <div className="text-base font-black text-slate-900 dark:text-white mt-0.5">
                  {summary.docCount.toLocaleString('id-ID')}
                </div>
              </div>
              <div className="text-center border-x border-slate-200 dark:border-slate-700">
                <div className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase">Total Line Item</div>
                <div className="text-base font-black text-indigo-700 dark:text-indigo-300 mt-0.5">
                  {summary.lineItemCount.toLocaleString('id-ID')}
                </div>
              </div>
              <div className="text-center">
                <div className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase">Total Qty</div>
                <div className="text-base font-black text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {summary.totalQty.toLocaleString('id-ID')}
                </div>
              </div>
            </div>
          )}

          {/* Sheet Contents Preview */}
          <div className="text-xs text-slate-600 dark:text-slate-300 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/60 rounded-xl p-3.5 leading-relaxed space-y-1">
            <div className="font-extrabold text-sky-900 dark:text-sky-200">
              Isi File Excel (2 Sheet Lengkap &amp; Rapi):
            </div>
            {isPo ? (
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                <li>
                  <strong>Sheet 1 — PO Detail:</strong> No PO, No MREQ, Tanggal, Vendor, Ship Destination, Item Code, Deskripsi, Qty, UoM, Harga Satuan &amp; Total (IDR/USD/AUD), Status &amp; Jumlah Payment, Quotation, Remark + rumus total otomatis.
                </li>
                <li>
                  <strong>Sheet 2 — Summary per PO:</strong> Rekap per nomor PO berisi Subtotal, Discount, VAT, Grand Total (IDR/USD/AUD), Payment Status, Total Payment, dan Balance Due (sisa tagihan) dengan rumus Excel aktif.
                </li>
              </ul>
            ) : (
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                <li>
                  <strong>Sheet 1 — MRQ Detail:</strong> No MRQ, Tanggal, Department, Priority Status (berwarna), Status, Item Code, Deskripsi, Qty, UoM, Well/Loc, Rig Name, Remark + total Qty otomatis.
                </li>
                <li>
                  <strong>Sheet 2 — Summary per MRQ:</strong> Rekap per dokumen MRQ berisi Total Item, Total Qty, Priority Status, Status, Prepared By, Approved By, dan Remark.
                </li>
              </ul>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="px-5 py-2.5 rounded-xl text-sm font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-600 transition cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={isExporting || matchingRows.length === 0}
            className="px-5 py-2.5 rounded-xl text-sm font-extrabold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white shadow-md shadow-emerald-600/20 flex items-center gap-2 transition cursor-pointer"
          >
            <i className={`fa-solid ${isExporting ? 'fa-spinner fa-spin' : 'fa-file-excel'}`}></i>
            <span>
              {isExporting
                ? 'Membuat Excel...'
                : `Download Excel (${summary.docCount} ${isPo ? 'PO' : 'MRQ'})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

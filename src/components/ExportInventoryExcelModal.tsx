import React, { useMemo, useState } from 'react';
import { RecordRow } from '../types';
import {
  exportInventoryToExcel,
  getAvailableTransactionMonths,
  getMonthlyInventorySummary,
  parseYearMonthStr,
  YearMonthPeriod,
} from '../utils/exportInventoryExcel';

interface ExportInventoryExcelModalProps {
  allItems: RecordRow[];
  filteredItems: RecordRow[];
  hasActiveFilter: boolean;
  receives: RecordRow[];
  issued: RecordRow[];
  pos: RecordRow[];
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

export const ExportInventoryExcelModal: React.FC<ExportInventoryExcelModalProps> = ({
  allItems,
  filteredItems,
  hasActiveFilter,
  receives,
  issued,
  pos,
  onClose,
  onSuccess,
  onError,
}) => {
  const availableMonths = useMemo(
    () => getAvailableTransactionMonths(receives, issued),
    [receives, issued]
  );

  const defaultMonth = availableMonths[0] || new Date().toISOString().slice(0, 7);

  const [selectedMonths, setSelectedMonths] = useState<string[]>([defaultMonth]);
  const [pickerMonthStr, setPickerMonthStr] = useState<string>(defaultMonth);
  const [scope, setScope] = useState<'all' | 'filtered'>('all');
  const [isExporting, setIsExporting] = useState(false);

  const targetItems = scope === 'filtered' && hasActiveFilter ? filteredItems : allItems;

  const sortedSelectedMonths = useMemo(
    () => [...selectedMonths].sort((a, b) => a.localeCompare(b)),
    [selectedMonths]
  );

  const parsedPeriods = useMemo<YearMonthPeriod[]>(() => {
    return sortedSelectedMonths
      .map((ym) => parseYearMonthStr(ym))
      .filter((p): p is YearMonthPeriod => p !== null);
  }, [sortedSelectedMonths]);

  const summary = useMemo(
    () =>
      getMonthlyInventorySummary({
        items: targetItems,
        receives,
        issued,
        months: parsedPeriods,
      }),
    [targetItems, receives, issued, parsedPeriods]
  );

  const toggleMonth = (ym: string) => {
    setSelectedMonths((prev) => {
      if (prev.includes(ym)) {
        if (prev.length === 1) return prev; // keep at least 1 selected
        return prev.filter((item) => item !== ym);
      }
      return [...prev, ym];
    });
  };

  const handleAddPickerMonth = () => {
    if (!pickerMonthStr || !/^\d{4}-\d{2}$/.test(pickerMonthStr)) return;
    setSelectedMonths((prev) => (prev.includes(pickerMonthStr) ? prev : [...prev, pickerMonthStr]));
  };

  const handleRemoveMonth = (ym: string) => {
    setSelectedMonths((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((item) => item !== ym);
    });
  };

  const handleSelectLastTwoMonths = () => {
    if (availableMonths.length >= 2) {
      setSelectedMonths(availableMonths.slice(0, 2));
      return;
    }
    const base = parseYearMonthStr(defaultMonth);
    if (!base) return;
    const prevDate = new Date(base.year, base.month - 2, 1);
    const prevStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
    setSelectedMonths([prevStr, defaultMonth]);
  };

  const handleDownload = async () => {
    if (targetItems.length === 0) {
      onError('Tidak ada data item inventory untuk diekspor.');
      return;
    }
    if (parsedPeriods.length === 0) {
      onError('Pilih minimal 1 bulan periode export.');
      return;
    }
    try {
      setIsExporting(true);
      const fileName = await exportInventoryToExcel({
        items: targetItems,
        receives,
        issued,
        pos,
        months: parsedPeriods,
      });
      onSuccess(fileName);
      onClose();
    } catch (err: any) {
      onError(`Gagal mengekspor Excel: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsExporting(false);
    }
  };

  const sheetPreviewList = useMemo(
    () => sortedSelectedMonths.map((ym) => `Inventory ${formatMonthChip(ym)}`),
    [sortedSelectedMonths]
  );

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
              <h3 className="font-extrabold text-base tracking-wide">Export Excel Inventory Sheet</h3>
              <p className="text-xs text-emerald-100 font-medium">
                Bisa pilih 1 atau beberapa bulan (Sheet Inventory terpisah + List IN &amp; OUT digabung)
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
          {/* Multi-Month selector */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="block font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wide text-xs">
                Pilih Periode Bulan &amp; Tahun (Multi-Bulan)
              </label>
              <button
                type="button"
                onClick={handleSelectLastTwoMonths}
                className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                + Pilih 2 Bulan Terakhir
              </button>
            </div>

            {/* Add any month picker */}
            <div className="flex items-center gap-2">
              <input
                type="month"
                value={pickerMonthStr}
                onChange={(e) => setPickerMonthStr(e.target.value)}
                className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-bold text-sm outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="button"
                onClick={handleAddPickerMonth}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0 shadow-xs"
              >
                <i className="fa-solid fa-plus text-[10px]"></i> Tambah Bulan
              </button>
            </div>

            {/* Selected months chips */}
            <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-2xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  Bulan Terpilih ({sortedSelectedMonths.length} bulan):
                </span>
                {sortedSelectedMonths.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSelectedMonths([sortedSelectedMonths[sortedSelectedMonths.length - 1]])}
                    className="text-[11px] font-bold text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 cursor-pointer"
                  >
                    Reset 1 Bulan
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sortedSelectedMonths.map((ym) => (
                  <span
                    key={`sel-${ym}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-extrabold shadow-xs"
                  >
                    <i className="fa-regular fa-calendar text-[10px] opacity-90"></i>
                    <span>{formatMonthChip(ym)}</span>
                    {sortedSelectedMonths.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveMonth(ym)}
                        title="Hapus bulan ini"
                        className="ml-0.5 hover:text-emerald-200 cursor-pointer leading-none text-sm font-black"
                      >
                        &times;
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>

            {/* Quick toggle chips for months with transactions */}
            {availableMonths.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  Klik untuk pilih / batalkan periode dengan data transaksi:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {availableMonths.slice(0, 12).map((ym) => {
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

          {/* Scope selector (only when search/filter is active) */}
          {hasActiveFilter && (
            <div className="space-y-2">
              <label className="block font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wider text-[11px]">
                Cakupan Item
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
                  <div className="font-extrabold">Semua Item</div>
                  <div className="text-[11px] opacity-80">{allItems.length} item inventory</div>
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
                  <div className="text-[11px] opacity-80">{filteredItems.length} item terpilih</div>
                </button>
              </div>
            </div>
          )}

          {/* Summary Box */}
          <div className="grid grid-cols-3 gap-2.5 bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700">
            <div className="text-center">
              <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">Total Item</div>
              <div className="text-base font-black text-slate-900 dark:text-white mt-0.5">
                {summary.itemCount.toLocaleString('id-ID')}
              </div>
              <div className="text-[10px] text-slate-400">{sortedSelectedMonths.length} bulan</div>
            </div>
            <div className="text-center border-x border-slate-200 dark:border-slate-700">
              <div className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase">Total IN</div>
              <div className="text-base font-black text-emerald-700 dark:text-emerald-300 mt-0.5">
                +{summary.totalInQty.toLocaleString('id-ID')}
              </div>
              <div className="text-[10px] text-slate-400">{summary.inRecordCount} tx</div>
            </div>
            <div className="text-center">
              <div className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase">Total OUT</div>
              <div className="text-base font-black text-amber-700 dark:text-amber-300 mt-0.5">
                -{summary.totalOutQty.toLocaleString('id-ID')}
              </div>
              <div className="text-[10px] text-slate-400">{summary.outRecordCount} tx</div>
            </div>
          </div>

          {/* Sheet structure preview */}
          <div className="text-xs text-slate-600 dark:text-slate-300 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/60 rounded-xl p-3.5 leading-relaxed space-y-1.5">
            <div className="font-extrabold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
              <i className="fa-solid fa-layer-group text-sky-600 dark:text-sky-400"></i>
              <span>
                Struktur File Excel ({sortedSelectedMonths.length + 1} Sheet):
              </span>
            </div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
              <li>
                <strong>{sortedSelectedMonths.length} Sheet Inventory terpisah</strong>:{' '}
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  {sheetPreviewList.join(', ')}
                </span>{' '}
                (stok awal, transaksi harian 1–31, rumus otomatis, valuasi USD/AUD/IDR).
              </li>
              <li>
                <strong>1 Sheet gabungan Detail IN &amp; OUT</strong> berisi seluruh list barang masuk &amp; keluar dari{' '}
                {sortedSelectedMonths.length > 1
                  ? `ke-${sortedSelectedMonths.length} bulan tersebut`
                  : 'bulan terpilih'}{' '}
                beserta total rekap otomatis.
              </li>
            </ul>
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
            disabled={isExporting || targetItems.length === 0 || parsedPeriods.length === 0}
            className="px-5 py-2.5 rounded-xl text-sm font-extrabold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white shadow-md shadow-emerald-600/20 flex items-center gap-2 transition cursor-pointer"
          >
            <i className={`fa-solid ${isExporting ? 'fa-spinner fa-spin' : 'fa-file-excel'}`}></i>
            <span>
              {isExporting
                ? 'Membuat Excel...'
                : `Download Excel (${sortedSelectedMonths.length} Bln)`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

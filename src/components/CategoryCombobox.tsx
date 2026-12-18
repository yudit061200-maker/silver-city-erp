import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CategoryOption } from '../utils/categories';

interface CategoryComboboxProps {
  value: string;
  categories: CategoryOption[];
  onChange: (nextVal: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  compact?: boolean;
  tableCell?: boolean;
}

interface DropdownRect {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

export const CategoryCombobox: React.FC<CategoryComboboxProps> = ({
  value,
  categories,
  onChange,
  onBlur,
  placeholder = 'Pilih atau ketik category...',
  compact = false,
  tableCell = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [hasTypedSinceOpen, setHasTypedSinceOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [dropdownRect, setDropdownRect] = useState<DropdownRect | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const normalizedVal = String(value || '').trim().toLowerCase();

  // When opening while editing an existing value (before user types), show ALL categories
  // so the user immediately sees the complete list of every existing category.
  const filteredCategories = useMemo(() => {
    if (!hasTypedSinceOpen) return categories;
    const q = normalizedVal;
    if (!q) return categories;
    return categories.filter((c) => c.name.toLowerCase().includes(q));
  }, [categories, hasTypedSinceOpen, normalizedVal]);

  const hasExactMatch = useMemo(
    () =>
      Boolean(
        normalizedVal &&
          categories.some((c) => c.name.trim().toLowerCase() === normalizedVal)
      ),
    [categories, normalizedVal]
  );

  const updatePosition = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportH = window.innerHeight || 800;
    const viewportW = window.innerWidth || 1200;
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < 210 && spaceAbove > spaceBelow;
    const width = Math.min(Math.max(rect.width, 260), viewportW - 16);
    const left = Math.max(8, Math.min(rect.left, viewportW - width - 8));

    if (openUpward) {
      setDropdownRect({
        bottom: viewportH - rect.top + 6,
        left,
        width,
        maxHeight: Math.min(280, Math.max(140, spaceAbove - 40)),
      });
    } else {
      setDropdownRect({
        top: rect.bottom + 6,
        left,
        width,
        maxHeight: Math.min(280, Math.max(140, spaceBelow - 40)),
      });
    }
  }, []);

  useEffect(() => {
    setActiveIdx(0);
  }, [filteredCategories.length, value]);

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!dropdownRef.current || !dropdownRef.current.contains(target))
      ) {
        setIsOpen(false);
        setHasTypedSinceOpen(false);
      }
    };
    const handleReposition = () => updatePosition();

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, updatePosition]);

  const selectCategory = (catName: string) => {
    onChange(catName);
    setIsOpen(false);
    setHasTypedSinceOpen(false);
    if (onBlur) {
      setTimeout(() => onBlur(), 0);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setIsOpen(true);
        setHasTypedSinceOpen(false);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      setHasTypedSinceOpen(false);
      return;
    }

    if (filteredCategories.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((prev) => (prev + 1) % filteredCategories.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((prev) =>
          prev === 0 ? filteredCategories.length - 1 : prev - 1
        );
        return;
      }
      if (e.key === 'Enter') {
        const picked = filteredCategories[activeIdx];
        if (picked) {
          e.preventDefault();
          selectCategory(picked.name);
        }
      }
    }
  };

  const dropdownContent =
    isOpen && dropdownRect ? (
      <div
        ref={dropdownRef}
        style={{
          position: 'fixed',
          top: dropdownRect.top,
          bottom: dropdownRect.bottom,
          left: dropdownRect.left,
          width: dropdownRect.width,
        }}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl z-70 overflow-hidden"
      >
        <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <span>
            <i className="fa-solid fa-tags mr-1.5 text-amber-500"></i>
            Daftar Category ({filteredCategories.length}
            {hasTypedSinceOpen && filteredCategories.length !== categories.length
              ? ` / ${categories.length}`
              : ''}
            )
          </span>
          {hasTypedSinceOpen && filteredCategories.length !== categories.length && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setHasTypedSinceOpen(false)}
              className="text-indigo-600 dark:text-indigo-400 hover:underline normal-case font-bold cursor-pointer"
            >
              Tampilkan Semua
            </button>
          )}
        </div>

        <div
          style={{ maxHeight: dropdownRect.maxHeight }}
          className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80"
        >
          {filteredCategories.length === 0 ? (
            <div className="px-3.5 py-3 text-xs text-slate-400 font-medium text-center">
              {categories.length === 0
                ? 'Belum ada category tersimpan. Ketik nama category baru.'
                : 'Tidak ada category yang cocok.'}
            </div>
          ) : (
            filteredCategories.map((cat, idx) => {
              const isSelected = cat.name.trim().toLowerCase() === normalizedVal;
              const isActive = idx === activeIdx;
              return (
                <button
                  key={cat.name}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectCategory(cat.name);
                  }}
                  onMouseEnter={() => setActiveIdx(idx)}
                  className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200'
                      : isActive
                      ? 'bg-slate-100/80 dark:bg-slate-800 text-slate-900 dark:text-white'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <i
                      className={`fa-solid ${
                        isSelected
                          ? 'fa-circle-check text-amber-500'
                          : 'fa-tag text-slate-300 dark:text-slate-600'
                      } text-[11px] shrink-0`}
                    ></i>
                    <span className="text-xs font-bold truncate" title={cat.name}>
                      {cat.name}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px] font-bold shrink-0">
                    {cat.count} item
                  </span>
                </button>
              );
            })
          )}

          {value.trim() !== '' && !hasExactMatch && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                selectCategory(value.trim());
              }}
              className="w-full px-3.5 py-2.5 bg-indigo-50/70 dark:bg-indigo-950/40 hover:bg-indigo-100/80 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-xs font-extrabold flex items-center gap-2 transition cursor-pointer"
            >
              <i className="fa-solid fa-plus text-[11px]"></i>
              <span className="truncate">Gunakan category baru: “{value.trim()}”</span>
            </button>
          )}
        </div>
      </div>
    ) : null;

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          onFocus={() => {
            setIsOpen(true);
            setHasTypedSinceOpen(false);
          }}
          onClick={() => {
            setIsOpen(true);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            setIsOpen(true);
            setHasTypedSinceOpen(true);
          }}
          onBlur={() => {
            if (onBlur) onBlur();
          }}
          onKeyDown={handleKeyDown}
          className={
            tableCell
              ? 'w-full min-w-[130px] bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-yellow-400 border border-transparent focus:border-yellow-400 rounded-lg pl-2 pr-10 py-1 text-xs font-medium text-slate-800 dark:text-slate-100 outline-none transition'
              : compact
              ? 'w-full border border-slate-200 dark:border-slate-700 rounded-xl pl-3 pr-12 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400 transition'
              : 'w-full pl-4 pr-14 py-3 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm font-semibold focus:ring-2 focus:ring-yellow-400 outline-none bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 transition'
          }
        />

        <div className={`absolute ${tableCell ? 'right-1' : 'right-2'} flex items-center gap-0.5`}>
          {value && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange('');
                setIsOpen(true);
                setHasTypedSinceOpen(false);
                inputRef.current?.focus();
              }}
              title="Kosongkan category"
              className={`${
                tableCell ? 'w-5 h-5 text-[10px]' : 'w-6 h-6 text-xs'
              } rounded-lg text-slate-400 hover:text-rose-500 hover:bg-slate-200/70 dark:hover:bg-slate-700 flex items-center justify-center transition cursor-pointer`}
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          )}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
                setHasTypedSinceOpen(false);
              } else {
                setIsOpen(true);
                setHasTypedSinceOpen(false);
                inputRef.current?.focus();
              }
            }}
            title="Tampilkan semua category"
            className={`${
              tableCell ? 'w-5 h-5 text-[10px]' : 'w-7 h-7 text-xs'
            } rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700 flex items-center justify-center transition cursor-pointer`}
          >
            <i
              className={`fa-solid fa-chevron-down transition-transform duration-150 ${
                isOpen ? 'rotate-180' : ''
              }`}
            ></i>
          </button>
        </div>
      </div>

      {dropdownContent && typeof document !== 'undefined'
        ? createPortal(dropdownContent, document.body)
        : null}
    </div>
  );
};

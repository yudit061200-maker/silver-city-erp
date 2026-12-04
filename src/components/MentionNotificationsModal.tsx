import React, { useMemo, useState } from 'react';
import { UserNotification } from '../types';
import { getUserInitials } from '../utils/mentions';

interface MentionNotificationsModalProps {
  notifications: UserNotification[];
  onClose: () => void;
  onOpenNotification: (notification: UserNotification) => void;
  onMarkAllRead: () => void;
  onDeleteNotification: (notificationId: string) => void;
}

export const MentionNotificationsModal: React.FC<MentionNotificationsModalProps> = ({
  notifications,
  onClose,
  onOpenNotification,
  onMarkAllRead,
  onDeleteNotification,
}) => {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [pendingDeleteNotif, setPendingDeleteNotif] = useState<UserNotification | null>(null);

  const sortedNotifications = useMemo(
    () =>
      [...notifications].sort((a, b) =>
        String(b.createdAtISO || '').localeCompare(String(a.createdAtISO || ''))
      ),
    [notifications]
  );

  const unreadCount = useMemo(
    () => sortedNotifications.filter((n) => !n.read).length,
    [sortedNotifications]
  );

  const visibleNotifications = useMemo(
    () =>
      filter === 'unread'
        ? sortedNotifications.filter((n) => !n.read)
        : sortedNotifications,
    [sortedNotifications, filter]
  );

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-50"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-xl w-full overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[85vh]"
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500 text-white flex items-center justify-center font-black text-base shadow-md shadow-indigo-500/30">
              <i className="fa-solid fa-at"></i>
            </div>
            <div>
              <h3 className="font-extrabold text-sm uppercase tracking-wider flex items-center gap-2">
                <span>Notifikasi Mention</span>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">
                    {unreadCount} Baru
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-slate-300 font-medium">
                Komentar Material Request yang menyebut akun Anda
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white text-2xl font-light cursor-pointer px-2 leading-none"
            aria-label="Tutup notifikasi mention"
          >
            &times;
          </button>
        </div>

        {/* Filter & Actions Bar */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                filter === 'all'
                  ? 'bg-slate-900 dark:bg-amber-400 text-white dark:text-slate-950'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              Semua ({sortedNotifications.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                filter === 'unread'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              Belum Dibaca ({unreadCount})
            </button>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-extrabold transition flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-check-double text-[10px]"></i>
              <span>Tandai Semua Dibaca</span>
            </button>
          )}
        </div>

        {/* Notifications List */}
        <div className="p-4 space-y-2.5 overflow-y-auto flex-grow">
          {visibleNotifications.length === 0 ? (
            <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/30">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto mb-3 text-xl">
                <i className="fa-regular fa-bell-slash"></i>
              </div>
              <p className="text-sm font-extrabold text-slate-700 dark:text-slate-200">
                {filter === 'unread'
                  ? 'Semua notifikasi mention sudah dibaca'
                  : 'Belum ada notifikasi mention'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Saat user lain menandai Anda dengan @username di komentar Material Request, notifikasi akan muncul di sini.
              </p>
            </div>
          ) : (
            visibleNotifications.map((notif) => (
              <div
                key={notif.id}
                onClick={() => onOpenNotification(notif)}
                className={`group rounded-2xl p-3.5 border transition cursor-pointer flex items-start gap-3 ${
                  !notif.read
                    ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100/70 dark:hover:bg-indigo-950/60'
                    : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="relative shrink-0">
                  <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white text-xs font-black flex items-center justify-center">
                    {getUserInitials(notif.fromFullname || notif.fromUsername)}
                  </div>
                  {!notif.read && (
                    <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-rose-500 border-2 border-white dark:border-slate-900"></span>
                  )}
                </div>

                <div className="flex-grow min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-extrabold text-slate-900 dark:text-white">
                      {notif.fromFullname || notif.fromUsername}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 font-medium">
                      menyebut Anda di
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10px] font-black">
                      {notif.requestId}
                    </span>
                  </div>

                  <p className="mt-1.5 text-xs text-slate-700 dark:text-slate-200 bg-white/80 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 rounded-xl px-2.5 py-2 line-clamp-2 whitespace-pre-wrap break-words">
                    “{notif.message}”
                  </p>

                  <div className="mt-1.5 flex items-center justify-between text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                    <span>
                      <i className="fa-regular fa-clock mr-1"></i>
                      {notif.createdAt}
                    </span>
                    <span className="text-indigo-600 dark:text-indigo-400 font-extrabold group-hover:underline">
                      Buka Komentar &rarr;
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPendingDeleteNotif(notif);
                  }}
                  title="Hapus notifikasi"
                  className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer shrink-0 text-xs"
                >
                  <i className="fa-solid fa-trash-can"></i>
                </button>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-bold transition cursor-pointer"
          >
            Tutup
          </button>
        </div>

        {/* Delete Notification Confirmation Overlay */}
        {pendingDeleteNotif && (
          <div
            onClick={() => setPendingDeleteNotif(null)}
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
                      Hapus Notifikasi?
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Notifikasi mention ini akan dihapus dari daftar notifikasi Anda (komentar asli pada Request tetap tersimpan).
                    </p>
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-extrabold text-slate-800 dark:text-slate-200">
                      {pendingDeleteNotif.fromFullname || pendingDeleteNotif.fromUsername}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-black">
                      {pendingDeleteNotif.requestId}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 line-clamp-3 whitespace-pre-wrap break-words">
                    “{pendingDeleteNotif.message}”
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPendingDeleteNotif(null)}
                    className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = pendingDeleteNotif.id;
                      setPendingDeleteNotif(null);
                      onDeleteNotification(targetId);
                    }}
                    className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-trash-can text-[11px]"></i>
                    <span>Ya, Hapus Notifikasi</span>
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

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RecordRow, RequestComment, UserSession } from '../types';
import {
  extractMentionedUsernames,
  getMentionUserOptions,
  getUserInitials,
  MentionUserOption,
  normalizeUsername,
  parseCommentSegments,
} from '../utils/mentions';

interface RequestCommentsModalProps {
  requestId: string;
  requestRows: RecordRow[];
  comments: RequestComment[];
  users: RecordRow[];
  currentUser: UserSession;
  canDeleteAny?: boolean;
  onClose: () => void;
  onAddComment: (requestId: string, text: string, mentions: string[]) => void;
  onDeleteComment: (commentId: string) => void;
  onOpenRequestForm?: (requestId: string) => void;
}

export const RequestCommentsModal: React.FC<RequestCommentsModalProps> = ({
  requestId,
  requestRows,
  comments,
  users,
  currentUser,
  canDeleteAny = false,
  onClose,
  onAddComment,
  onDeleteComment,
  onOpenRequestForm,
}) => {
  const [draft, setDraft] = useState('');
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStartIdx, setMentionStartIdx] = useState<number>(-1);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const [pendingDeleteComment, setPendingDeleteComment] = useState<RequestComment | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const userOptions = useMemo(() => getMentionUserOptions(users), [users]);
  const currentNorm = normalizeUsername(currentUser.username);

  const threadComments = useMemo(() => {
    const targetNorm = String(requestId || '').trim().toLowerCase();
    return comments
      .filter((c) => String(c.requestId || '').trim().toLowerCase() === targetNorm)
      .sort((a, b) => String(a.createdAtISO || '').localeCompare(String(b.createdAtISO || '')));
  }, [comments, requestId]);

  const filteredSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.trim().toLowerCase();
    const list = q
      ? userOptions.filter(
          (u) =>
            u.normalizedUsername.includes(q) ||
            u.fullname.toLowerCase().includes(q) ||
            u.role.toLowerCase().includes(q)
        )
      : userOptions;
    // Put other users before self so mentioning colleagues is immediate
    return [...list].sort((a, b) => {
      const aSelf = a.normalizedUsername === currentNorm ? 1 : 0;
      const bSelf = b.normalizedUsername === currentNorm ? 1 : 0;
      if (aSelf !== bSelf) return aSelf - bSelf;
      return a.fullname.localeCompare(b.fullname);
    });
  }, [mentionQuery, userOptions, currentNorm]);

  const detectedMentions = useMemo(
    () => extractMentionedUsernames(draft, userOptions),
    [draft, userOptions]
  );

  const notifiedOtherMentions = useMemo(
    () => detectedMentions.filter((m) => m !== currentNorm),
    [detectedMentions, currentNorm]
  );

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [threadComments.length]);

  useEffect(() => {
    setActiveSuggestionIdx(0);
  }, [mentionQuery]);

  const detectMentionTrigger = (text: string, cursorPos: number) => {
    const beforeCursor = text.slice(0, cursorPos);
    const match = beforeCursor.match(/(?:^|[\s([{"'])@([A-Za-z0-9._-]*)$/);
    if (match) {
      const query = match[1];
      const atIdx = beforeCursor.lastIndexOf('@');
      setMentionQuery(query);
      setMentionStartIdx(atIdx);
    } else {
      setMentionQuery(null);
      setMentionStartIdx(-1);
    }
  };

  const handleDraftChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setDraft(val);
    detectMentionTrigger(val, e.target.selectionStart ?? val.length);
  };

  const insertMention = (option: MentionUserOption) => {
    const el = textareaRef.current;
    const cursorPos = el ? (el.selectionStart ?? draft.length) : draft.length;
    const insertToken = `@${option.username} `;

    let nextText = draft;
    let nextCursor = cursorPos;

    if (mentionStartIdx >= 0 && mentionStartIdx <= cursorPos) {
      nextText = draft.slice(0, mentionStartIdx) + insertToken + draft.slice(cursorPos);
      nextCursor = mentionStartIdx + insertToken.length;
    } else {
      const needsSpace = draft.length > 0 && !/\s$/.test(draft);
      const prefix = needsSpace ? ' ' : '';
      nextText = draft + prefix + insertToken;
      nextCursor = nextText.length;
    }

    setDraft(nextText);
    setMentionQuery(null);
    setMentionStartIdx(-1);

    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const handleQuickMentionClick = () => {
    const el = textareaRef.current;
    if (!el) return;
    const pos = el.selectionStart ?? draft.length;
    const before = draft.slice(0, pos);
    const after = draft.slice(pos);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const nextText = `${before}${needsSpace ? ' ' : ''}@${after}`;
    const nextPos = before.length + (needsSpace ? 2 : 1);
    setDraft(nextText);
    setMentionQuery('');
    setMentionStartIdx(nextPos - 1);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    const mentions = extractMentionedUsernames(trimmed, userOptions);
    onAddComment(requestId, trimmed.slice(0, 1500), mentions);
    setDraft('');
    setMentionQuery(null);
    setMentionStartIdx(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionQuery !== null && filteredSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveSuggestionIdx((prev) => (prev + 1) % filteredSuggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveSuggestionIdx((prev) =>
          prev === 0 ? filteredSuggestions.length - 1 : prev - 1
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertMention(filteredSuggestions[activeSuggestionIdx]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
        setMentionStartIdx(-1);
        return;
      }
    }

    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const mainRow = requestRows[0];
  const reqDepartment = String(mainRow?.Department || '-');
  const reqStatus = String(mainRow?.Status || 'Pending');
  const reqPriority = String(mainRow?.Priority || 'Normal');

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-50"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black text-base shrink-0 shadow-xs">
              <i className="fa-solid fa-comments"></i>
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                  Komentar Request {requestId}
                </h3>
                <span className="px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-bold text-amber-400">
                  {threadComments.length} Komentar
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-slate-300 font-medium">
                <span>
                  <i className="fa-solid fa-building-user mr-1 text-slate-400"></i>
                  {reqDepartment}
                </span>
                <span>•</span>
                <span>Status: <strong className="text-white">{reqStatus}</strong></span>
                <span>•</span>
                <span>Priority: <strong className="text-amber-300">{reqPriority}</strong></span>
                {requestRows.length > 0 && (
                  <>
                    <span>•</span>
                    <span>{requestRows.length} item</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenRequestForm && (
              <button
                type="button"
                onClick={() => onOpenRequestForm(requestId)}
                title="Buka Form Material Request"
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer"
              >
                <i className="fa-solid fa-file-lines text-amber-400"></i>
                <span className="hidden sm:inline">Buka Form</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white text-2xl font-light cursor-pointer px-2 leading-none"
              aria-label="Tutup modal komentar"
            >
              &times;
            </button>
          </div>
        </div>

        {/* Item Summary Strip */}
        {requestRows.length > 0 && (
          <div className="px-5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-1.5 shrink-0">
            <span className="font-extrabold text-slate-500 dark:text-slate-400 uppercase text-[10px] mr-1">
              Item:
            </span>
            {requestRows.slice(0, 3).map((r, i) => (
              <span
                key={`${r.ItemID || i}-${i}`}
                className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold truncate max-w-[200px]"
                title={`${r.ItemID || ''} - ${r.ItemName || ''}`}
              >
                {r.ItemName || r.ItemID || 'Material'} ({r.Qty || 0} {r.UoM || ''})
              </span>
            ))}
            {requestRows.length > 3 && (
              <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                +{requestRows.length - 3} item lainnya
              </span>
            )}
          </div>
        )}

        {/* Comments Thread */}
        <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-grow bg-slate-50/40 dark:bg-slate-950/30 min-h-[240px]">
          {threadComments.length === 0 ? (
            <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/50">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto mb-3 text-xl">
                <i className="fa-regular fa-comment-dots"></i>
              </div>
              <p className="text-sm font-extrabold text-slate-700 dark:text-slate-200">
                Belum ada komentar pada {requestId}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
                Tulis catatan atau ketik <strong className="text-indigo-600 dark:text-indigo-400">@username</strong> untuk mention rekan kerja agar mereka langsung menerima notifikasi.
              </p>
            </div>
          ) : (
            threadComments.map((comment) => {
              const isOwn = normalizeUsername(comment.authorUsername) === currentNorm;
              const mentionsMe = Array.isArray(comment.mentions) && comment.mentions.includes(currentNorm);
              const canDelete = isOwn || canDeleteAny;
              const segments = parseCommentSegments(comment.text, userOptions);

              return (
                <div
                  key={comment.id}
                  className={`rounded-2xl p-3.5 border transition ${
                    mentionsMe
                      ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800/80'
                      : isOwn
                      ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200/80 dark:border-amber-800/50'
                      : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center text-xs font-black shrink-0 ${
                          isOwn
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-slate-800 dark:bg-slate-700 text-white'
                        }`}
                      >
                        {getUserInitials(comment.authorFullname || comment.authorUsername)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                            {comment.authorFullname || comment.authorUsername}
                          </span>
                          <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500">
                            @{comment.authorUsername}
                          </span>
                          {comment.authorRole && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[9px] font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                              {comment.authorRole}
                            </span>
                          )}
                          {mentionsMe && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[9px] font-extrabold uppercase tracking-wide">
                              Menyebut Anda
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-400 dark:text-slate-500 font-semibold">
                          {comment.createdAt}
                        </p>
                      </div>
                    </div>

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setPendingDeleteComment(comment)}
                        title="Hapus komentar"
                        className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 p-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer shrink-0 text-xs"
                      >
                        <i className="fa-solid fa-trash-can"></i>
                      </button>
                    )}
                  </div>

                  <div className="mt-2.5 pl-10 text-xs sm:text-[13px] text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-wrap break-words">
                    {segments.map((seg, sIdx) =>
                      seg.type === 'mention' ? (
                        <span
                          key={sIdx}
                          title={seg.user ? `${seg.user.fullname} (${seg.user.role})` : seg.value}
                          className={`inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded-md text-[11px] font-extrabold ${
                            seg.user?.normalizedUsername === currentNorm
                              ? 'bg-indigo-600 text-white'
                              : 'bg-indigo-100 dark:bg-indigo-900/70 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-700'
                          }`}
                        >
                          {seg.value}
                        </span>
                      ) : (
                        <React.Fragment key={sIdx}>{seg.value}</React.Fragment>
                      )
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={listEndRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="p-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 shrink-0 relative"
        >
          {/* Floating @mention Autocomplete Dropdown */}
          {mentionQuery !== null && (
            <div className="absolute left-4 right-4 bottom-full mb-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden z-20 max-h-52 flex flex-col">
              <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span>
                  <i className="fa-solid fa-at mr-1 text-indigo-500"></i>
                  Pilih User untuk Mention
                </span>
                <span>Enter / Klik</span>
              </div>
              {filteredSuggestions.length === 0 ? (
                <div className="p-3 text-xs text-slate-400 text-center font-medium">
                  User tidak ditemukan
                </div>
              ) : (
                <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700/60">
                  {filteredSuggestions.map((u, idx) => {
                    const isActive = idx === activeSuggestionIdx;
                    return (
                      <button
                        key={u.normalizedUsername}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          insertMention(u);
                        }}
                        onMouseEnter={() => setActiveSuggestionIdx(idx)}
                        className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                          isActive
                            ? 'bg-indigo-50 dark:bg-indigo-950/60'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-700/50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                            {getUserInitials(u.fullname)}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                              {u.fullname}
                              {u.normalizedUsername === currentNorm && (
                                <span className="ml-1.5 text-[10px] font-semibold text-slate-400">
                                  (Anda)
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 truncate">
                              @{u.username}
                            </div>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200 text-[10px] font-bold shrink-0">
                          {u.role}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="space-y-2.5">
            <textarea
              ref={textareaRef}
              rows={3}
              value={draft}
              onChange={handleDraftChange}
              onClick={(e) =>
                detectMentionTrigger(draft, e.currentTarget.selectionStart ?? draft.length)
              }
              onKeyUp={(e) => {
                if (['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) return;
                detectMentionTrigger(draft, e.currentTarget.selectionStart ?? draft.length);
              }}
              onKeyDown={handleKeyDown}
              maxLength={1500}
              placeholder="Tulis komentar... Ketik @ untuk mention user lain (Ctrl+Enter untuk kirim)"
              className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-amber-400 focus:border-amber-400 outline-none resize-none transition"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleQuickMentionClick}
                  className="px-2.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-extrabold transition flex items-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-at text-[11px]"></i>
                  <span>Mention User</span>
                </button>

                {notifiedOtherMentions.length > 0 && (
                  <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                    <i className="fa-solid fa-bell text-[10px]"></i>
                    Notifikasi ke: {notifiedOtherMentions.map((m) => `@${m}`).join(', ')}
                  </span>
                )}
              </div>

              <button
                type="submit"
                disabled={!draft.trim()}
                className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 disabled:opacity-45 disabled:cursor-not-allowed text-slate-950 text-xs font-extrabold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <i className="fa-solid fa-paper-plane text-[11px]"></i>
                <span>Kirim Komentar</span>
              </button>
            </div>
          </div>
        </form>

        {/* Delete Comment Confirmation Overlay */}
        {pendingDeleteComment && (
          <div
            onClick={() => setPendingDeleteComment(null)}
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
                      Hapus Komentar?
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Komentar ini dan notifikasi mention terkait akan dihapus permanen.
                    </p>
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs space-y-1">
                  <div className="font-extrabold text-slate-800 dark:text-slate-200">
                    {pendingDeleteComment.authorFullname || pendingDeleteComment.authorUsername}
                    <span className="ml-1.5 text-[10px] font-semibold text-slate-400">
                      {pendingDeleteComment.createdAt}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 line-clamp-3 whitespace-pre-wrap break-words">
                    “{pendingDeleteComment.text}”
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPendingDeleteComment(null)}
                    className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = pendingDeleteComment.id;
                      setPendingDeleteComment(null);
                      onDeleteComment(targetId);
                    }}
                    className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-trash-can text-[11px]"></i>
                    <span>Ya, Hapus Komentar</span>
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

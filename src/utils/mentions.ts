import { AttachmentItem, RecordRow } from '../types';

export interface MentionUserOption {
  username: string;
  normalizedUsername: string;
  fullname: string;
  role: string;
  email: string;
}

export const normalizeUsername = (raw: unknown): string =>
  String(raw ?? '').trim().toLowerCase();

export const getMentionUserOptions = (users: RecordRow[]): MentionUserOption[] => {
  const seen = new Set<string>();
  const result: MentionUserOption[] = [];

  (users || []).forEach((u) => {
    const username = String(u?.Username ?? u?.username ?? '').trim();
    const normalized = normalizeUsername(username);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    const fullname = String(u?.Fullname ?? u?.fullname ?? username).trim() || username;
    const role = String(u?.Role ?? u?.role ?? 'Staff').trim() || 'Staff';
    const email = String(u?.Email ?? u?.email ?? '').trim();
    result.push({
      username,
      normalizedUsername: normalized,
      fullname,
      role,
      email,
    });
  });

  return result.sort((a, b) => a.fullname.localeCompare(b.fullname));
};

export const extractMentionedUsernames = (
  text: string,
  userOptions: MentionUserOption[]
): string[] => {
  if (!text || !userOptions.length) return [];
  const validMap = new Map<string, MentionUserOption>();
  userOptions.forEach((u) => validMap.set(u.normalizedUsername, u));

  const mentioned = new Set<string>();
  const regex = /(?:^|[\s([{"'])@([A-Za-z0-9._-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    // Strip trailing punctuation like .,!?:;
    const rawToken = match[1].replace(/[.,!?:;]+$/, '');
    const norm = normalizeUsername(rawToken);
    if (norm && validMap.has(norm)) {
      mentioned.add(norm);
    }
  }
  return Array.from(mentioned);
};

export const extractTaggedAttachments = (
  text: string,
  attachments: AttachmentItem[]
): AttachmentItem[] => {
  if (!text || !attachments.length) return [];
  const byName = new Map<string, AttachmentItem>();
  attachments.forEach((att) => {
    const key = att.name.trim().toLowerCase();
    if (key && !byName.has(key)) byName.set(key, att);
  });

  const found: AttachmentItem[] = [];
  const seenIds = new Set<string>();
  const regex = /#\[([^\]\r\n]+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const rawName = match[1].trim().toLowerCase();
    const att = byName.get(rawName);
    if (att && !seenIds.has(att.id)) {
      seenIds.add(att.id);
      found.push(att);
    }
  }
  return found;
};

export const formatCommentPreviewText = (text: string): string => {
  if (!text) return '';
  return text.replace(/#\[([^\]\r\n]+)\]/g, '📎 $1');
};

export interface CommentTextSegment {
  type: 'text' | 'mention' | 'attachment';
  value: string;
  user?: MentionUserOption;
  attachment?: AttachmentItem;
  attachmentName?: string;
}

export const parseCommentSegments = (
  text: string,
  userOptions: MentionUserOption[],
  attachments: AttachmentItem[] = []
): CommentTextSegment[] => {
  if (!text) return [];
  const validMap = new Map<string, MentionUserOption>();
  userOptions.forEach((u) => validMap.set(u.normalizedUsername, u));

  const attachmentByName = new Map<string, AttachmentItem>();
  attachments.forEach((att) => {
    const key = att.name.trim().toLowerCase();
    if (key && !attachmentByName.has(key)) {
      attachmentByName.set(key, att);
    }
  });

  const segments: CommentTextSegment[] = [];
  // Matches either #[Attachment Title] or @username
  const tokenRegex = /(#\[[^\]\r\n]+\]|@[A-Za-z0-9._-]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    const start = match.index;
    const rawMatch = match[1];

    if (rawMatch.startsWith('#[') && rawMatch.endsWith(']')) {
      const innerName = rawMatch.slice(2, -1).trim();
      if (innerName) {
        if (start > lastIndex) {
          segments.push({ type: 'text', value: text.slice(lastIndex, start) });
        }
        const matchedAtt = attachmentByName.get(innerName.toLowerCase());
        segments.push({
          type: 'attachment',
          value: matchedAtt ? matchedAtt.name : innerName,
          attachmentName: innerName,
          attachment: matchedAtt,
        });
        lastIndex = start + rawMatch.length;
      }
      continue;
    }

    // Mention token (@username)
    const cleanedToken = rawMatch.replace(/[.,!?:;]+$/, '');
    const trailingPunct = rawMatch.slice(cleanedToken.length);
    const usernamePart = cleanedToken.slice(1);
    const norm = normalizeUsername(usernamePart);
    const matchedUser = validMap.get(norm);

    const prevChar = start > 0 ? text[start - 1] : '';
    const validBoundary = start === 0 || /[\s([{"']/.test(prevChar);

    if (matchedUser && validBoundary) {
      if (start > lastIndex) {
        segments.push({ type: 'text', value: text.slice(lastIndex, start) });
      }
      segments.push({
        type: 'mention',
        value: `@${matchedUser.username}`,
        user: matchedUser,
      });
      if (trailingPunct) {
        segments.push({ type: 'text', value: trailingPunct });
      }
      lastIndex = start + rawMatch.length;
    }
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments;
};

export const getUserInitials = (name: string): string => {
  const parts = String(name || '?')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

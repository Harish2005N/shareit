// Shared allow-list for shared files. The client keeps a mirrored copy in client/src/utils/fileRules.js.
export const ALLOWED_TYPES = {
  pdf: ['application/pdf'],
  png: ['image/png'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  gif: ['image/gif'],
  txt: ['text/plain'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  zip: ['application/zip', 'application/x-zip-compressed'],
  mp4: ['video/mp4'],
  m4v: ['video/mp4', 'video/x-m4v'],
  webm: ['video/webm'],
  mov: ['video/quicktime'],
  mkv: ['video/x-matroska'],
  avi: ['video/x-msvideo'],
};

export const extensionOf = (name = '') => {
  const i = name.lastIndexOf('.');
  return i === -1 ? '' : name.slice(i + 1).toLowerCase();
};

export function sanitizeFileName(name = 'file') {
  const base = String(name).split(/[\\/]/).pop();
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim().slice(0, 200);
  return cleaned || 'file';
}

/** Returns null when valid, otherwise an error message. */
export function validateFileMeta({ name, mime, size }, maxBytes) {
  const ext = extensionOf(name);
  const allowed = ALLOWED_TYPES[ext];
  if (!allowed) return `File type ".${ext || '?'}" is not supported.`;
  // Browsers sometimes send an empty or generic MIME type; the extension is authoritative then.
  if (mime && mime !== 'application/octet-stream' && !allowed.includes(mime)) {
    return 'File content type does not match its extension.';
  }
  if (typeof size === 'number') {
    if (size <= 0) return 'File is empty.';
    if (size > maxBytes) return `File exceeds the ${Math.round(maxBytes / 1048576)} MB limit.`;
  }
  return null;
}

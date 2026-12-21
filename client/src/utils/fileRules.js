// Mirrors server/utils/fileRules.js (the server re-validates everything).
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

export const ACCEPT_ATTR = Object.keys(ALLOWED_TYPES).map((e) => `.${e}`).join(',');

export const extensionOf = (name = '') => {
  const i = name.lastIndexOf('.');
  return i === -1 ? '' : name.slice(i + 1).toLowerCase();
};

export function validateFileMeta({ name, mime, size }, maxBytes) {
  const ext = extensionOf(name);
  const allowed = ALLOWED_TYPES[ext];
  if (!allowed) return `".${ext || '?'}" files are not supported.`;
  if (mime && mime !== 'application/octet-stream' && !allowed.includes(mime)) return 'File content does not match its extension.';
  if (typeof size === 'number') {
    if (size <= 0) return 'File is empty.';
    if (size > maxBytes) return `File is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`;
  }
  return null;
}

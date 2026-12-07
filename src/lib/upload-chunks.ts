// Shared limits for chunked artwork uploads (Fix List 4.2). Pure: imported by the browser and the server.
// A chunk stays well under the ~4.5 MB request cap of hosted functions.
export const UPLOAD_CHUNK_BYTES = 3 * 1024 * 1024;
// Files above this size go up in chunks; smaller ones are sent in one request as before.
export const CHUNKED_UPLOAD_THRESHOLD = UPLOAD_CHUNK_BYTES;
// Safety ceiling only (memory/DB), far above any print file: 30 chunks = 90 MB.
export const MAX_UPLOAD_CHUNKS = 30;
export const UPLOAD_ID_PATTERN = /^[a-f0-9-]{16,64}$/i;

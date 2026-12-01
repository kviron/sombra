/** A dev server may return the SPA document with status 200 for a missing asset. */
export function verifyVoiceWasm(binary: ArrayBuffer) {
 const bytes = new Uint8Array(binary);
 const header = [0, 97, 115, 109, 1, 0, 0, 0];
 if (!header.every((byte, index) => bytes[index] === byte)) {
  throw new Error('Не удалось загрузить модуль шумоподавления: неверный формат файла.');
 }
 return binary;
}

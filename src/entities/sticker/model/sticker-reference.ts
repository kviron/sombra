export const stickerReferenceTypes = ['image/png', 'image/jpeg', 'image/webp'];

export async function prepareReference(file: File) {
 if (!stickerReferenceTypes.includes(file.type) || file.size > 8 * 1024 * 1024)
  throw new Error('Референс должен быть изображением PNG, JPEG или WebP до 8 МБ.');
 const bitmap = await createImageBitmap(file);
 try {
  const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Не удалось подготовить изображение.');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const image = canvas.toDataURL('image/webp', 0.82);
  if (!image.startsWith('data:image/webp;base64,') || image.length > 350000)
   throw new Error('Не удалось сжать референс до 256 КБ.');
  return image;
 } finally {
  bitmap.close();
 }
}

export const avatarBackgrounds = [
 ['#ffb13b', '#f14979'],
 ['#ac8ff0', '#6243ac'],
 ['#53ccbf', '#207bac'],
 ['#77ca6b', '#2d855d'],
 ['#678ee9', '#424ca5'],
 ['#ed8d9f', '#9a4f9d']
] as const;

export function emojiAvatar(emoji: string, colors: readonly string[]) {
 const canvas = document.createElement('canvas');
 canvas.width = canvas.height = 256;
 const context = canvas.getContext('2d');
 if (!context) throw new Error('Не удалось создать аватар');
 const gradient = context.createLinearGradient(0, 0, 256, 256);
 gradient.addColorStop(0, colors[0]);
 gradient.addColorStop(1, colors[1] || colors[0]);
 context.fillStyle = gradient;
 context.fillRect(0, 0, 256, 256);
 context.font = '156px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
 context.textAlign = 'center';
 context.textBaseline = 'middle';
 context.fillText(emoji, 128, 139);
 return canvas.toDataURL('image/png');
}

export async function clipboardAvatar(): Promise<File> {
 if (!navigator.clipboard?.read)
  throw new Error('Чтение изображений из буфера недоступно. Вставьте фото через Ctrl+V или выберите файл.');
 const items = await navigator.clipboard.read();
 for (const item of items) {
  const type = item.types.find(type => ['image/png', 'image/jpeg', 'image/webp'].includes(type));
  if (type) return new File([await item.getType(type)], 'clipboard-avatar', {type});
 }
 throw new Error('В буфере обмена нет изображения');
}

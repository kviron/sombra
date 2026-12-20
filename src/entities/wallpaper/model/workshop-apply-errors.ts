import {missingWebFiles} from './web-wallpaper.ts';

// Native or renderer errors may include environment details. Only fixed public copy
// from this compatibility boundary can reach a toast.
const safeDetails = new Set([
 'Сцена недоступна или её пакет не поддерживается.',
 'Не удалось воспроизвести сцену на этом устройстве.',
 'Не удалось показать фон на этом устройстве.',
 'В веб-проекте нет совместимых локальных стилей.',
 'Веб-проект недоступен.',
 'Не удалось прочитать локальный HTML/CSS-проект.',
 'Веб-проект содержит изображение, которое не удалось загрузить в изолированный рендерер.',
 'Изолированный рендерер JavaScript-обоев недоступен.',
 'Изолированный рендерер JavaScript-обоев недоступен. Можно выбрать статичное превью.',
 'Изолированный веб-рендерер не выдал кадр.',
 'Истекло время ожидания кадра от изолированного веб-рендерера.',
 'Веб-рендерер вернул кадр, который не удалось декодировать.',
 missingWebFiles
]);

export function workshopApplyFailureDetail(reason: unknown): string | undefined {
 const message = reason instanceof Error ? reason.message : reason;
 return typeof message === 'string' && safeDetails.has(message) ? message : undefined;
}

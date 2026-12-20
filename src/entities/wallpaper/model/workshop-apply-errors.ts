import {missingWebFiles} from './web-wallpaper';

// Native or renderer errors may include environment details. Only fixed public copy
// from this compatibility boundary can reach a toast.
const safeDetails = new Set([
 'Сцена недоступна или её пакет не поддерживается.',
 'Не удалось воспроизвести сцену на этом устройстве.',
 'Не удалось показать фон на этом устройстве.',
 'В веб-проекте нет совместимых локальных стилей.',
 missingWebFiles
]);

export function workshopApplyFailureDetail(reason: unknown): string | undefined {
 const message = reason instanceof Error ? reason.message : reason;
 return typeof message === 'string' && safeDetails.has(message) ? message : undefined;
}

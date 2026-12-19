import {
 Keyboard,
 Bell,
 Bot,
 Activity,
 Gamepad2,
 HardDrive,
 Mic,
 Monitor,
 Palette,
 RefreshCw,
 Server,
 ShieldCheck,
 UserRound,
 type LucideIcon
} from 'lucide-react';

/**
 * Раздел окна настроек: какие экраны существуют и как они называются в меню,
 * знает срез настроек аккаунта. Содержимое раздела собирает страница,
 * поэтому тип живёт здесь, а не в модели страницы.
 */
export type AccountSection =
 | 'profile'
 | 'ai-agent'
 | 'security'
 | 'sessions'
 | 'shortcuts'
 | 'voice'
 | 'overlay'
 | 'updates'
 | 'notifications'
 | 'storage'
 | 'diagnostics'
 | 'appearance'
 | 'server';

/** Пункт меню настроек: id, подпись и иконка. */
export type AccountMenuItem<T extends string = string> = {id: T; label: string; keywords?: string; icon: LucideIcon};

/** Разделы окна настроек: список собирает срез, меню только показывает его. */
export const accountSections: readonly AccountMenuItem<AccountSection>[] = [
 {
  id: 'updates',
  keywords: 'версия проверить бета предварительные версии prerelease',
  label: 'Обновления',
  icon: RefreshCw
 },
 {
  id: 'voice',
  keywords: 'микрофон камера шумоподавление эхо наушники звук громкость динамики чувствительность устройство тест',
  label: 'Голос и видео',
  icon: Mic
 },
 {id: 'shortcuts', label: 'Горячие клавиши', icon: Keyboard, keywords: 'сочетания быстрые команды клавиатура'},
 {id: 'overlay', keywords: 'игра окно', label: 'Оверлей', icon: Gamepad2},
 {
  id: 'appearance',
  keywords: 'тема фон обои обоев цвет акцент оформление прозрачность steam workshop wallpaper каталог затемнение',
  label: 'Внешний вид',
  icon: Palette
 },
 {id: 'ai-agent', keywords: 'модель бот инструменты', label: 'ИИ-агент', icon: Bot},
 {id: 'notifications', keywords: 'звук исключения упоминания чаты', label: 'Уведомления', icon: Bell},
 {id: 'storage', keywords: 'кэш кеш файлы вложения очистить загрузки', label: 'Данные и память', icon: HardDrive},
 {id: 'profile', keywords: 'аватар профиль имя обложка украшения почта', label: 'Учётная запись', icon: UserRound},
 {id: 'security', keywords: 'почта код вход подтверждение', label: 'Пароль и безопасность', icon: ShieldCheck},
 {id: 'sessions', keywords: 'устройства выйти завершить сессии', label: 'Активные сеансы', icon: Monitor},
 {id: 'diagnostics', keywords: 'журнал логи соединение', label: 'Диагностика', icon: Activity},
 {id: 'server', keywords: 'пользователи метрики управление', label: 'Сервер', icon: Server}
];

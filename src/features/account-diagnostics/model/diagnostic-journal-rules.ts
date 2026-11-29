// Чистые правила журнала диагностики: подписи категорий, экспорт и порядок записей.
export type DiagnosticEntry = {
 time: number;
 source: 'desktop' | 'server';
 operation: string;
 category: string;
 status: number | null;
};

export type JournalPhase = 'loading' | 'ready' | 'failed';
export type JournalState = {phase: JournalPhase; entries: DiagnosticEntry[] | null};
export type JournalTab = 'all' | 'errors' | 'events' | 'requests';

const CATEGORIES: Record<string, string> = {
 transport: 'Ошибка соединения',
 timeout: 'Время ожидания истекло',
 invalid_response: 'Некорректный ответ',
 ui_freeze: 'Зависание интерфейса',
 session_storage: 'Ошибка хранения сеанса',
 http_error: 'Ошибка HTTP',
 js_error: 'Ошибка интерфейса',
 unhandled_rejection: 'Ошибка интерфейса',
 render_error: 'Экран остановился из-за ошибки',
 device_error: 'Ошибка устройства',
 device_permission: 'Нет доступа к устройству',
 camera_on: 'Камера включена',
 camera_off: 'Камера выключена',
 ice_checking: 'Проверка голосового соединения',
 ice_connected: 'Голосовое соединение установлено',
 ice_disconnected: 'Голосовое соединение прервано',
 ice_failed: 'Не удалось установить голосовое соединение',
 path_direct: 'Прямое голосовое соединение',
 path_relay: 'Звук через ретранслятор',
 audio_receive_stalled: 'Входящие аудиопакеты перестали поступать',
 audio_receive_recovered: 'Приём аудиопакетов возобновился',
 audio_send_stalled: 'Отправка аудиопакетов остановилась',
 audio_send_recovered: 'Отправка аудиопакетов возобновилась',
 audio_receive_silent: 'Тишина во входящем звуке',
 audio_receive_silent_recovered: 'Во входящем потоке снова есть звук',
 audio_send_silent: 'Тишина в исходящем звуке',
 audio_send_silent_recovered: 'В исходящем потоке снова есть звук',
 mic_muted: 'Микрофон выключен',
 mic_unmuted: 'Микрофон включён',
 output_deafened: 'Звук звонка выключен',
 output_undeafened: 'Звук звонка включён',
 playback_failed: 'Не удалось обработать звук для воспроизведения',
 output_device_failed: 'Устройство вывода недоступно',
 input_device_failed: 'Устройство ввода недоступно',
 mic_silent: 'Микрофон молчит',
 mic_silent_recovered: 'Звук с микрофона пошёл',
 autoplay_blocked: 'Автовоспроизведение заблокировано',
 playback_error: 'Ошибка воспроизведения'
};

const TITLES: Record<string, string> = {
 voice_poll: 'Не удалось обновить состояние голосовой комнаты',
 state: 'Не удалось загрузить состояние приложения'
};

const timestamp = new Intl.DateTimeFormat('sv-SE', {dateStyle: 'short', timeStyle: 'medium'});
const errorCategories = new Set([
 'transport',
 'timeout',
 'invalid_response',
 'ui_freeze',
 'session_storage',
 'http_error',
 'js_error',
 'unhandled_rejection',
 'render_error',
 'device_error',
 'device_permission',
 'ice_failed',
 'audio_receive_stalled',
 'audio_send_stalled',
 'playback_failed',
 'output_device_failed',
 'input_device_failed',
 'autoplay_blocked',
 'playback_error',
 'internal',
 'storage',
 'upstream'
]);

export function categoryLabel(category: string): string {
 return CATEGORIES[category] ?? 'Диагностическое событие';
}

/** Операция важнее категории: так запись узнаётся без открытия деталей. */
export function entryLabel(operation: string, category: string): string {
 return TITLES[operation] ?? categoryLabel(category);
}

export function isDiagnosticError(entry: DiagnosticEntry): boolean {
 return (entry.status ?? 0) >= 400 || errorCategories.has(entry.category);
}

export function filterJournal(entries: DiagnosticEntry[], tab: JournalTab, query: string): DiagnosticEntry[] {
 if (tab === 'requests') return [];
 const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
 return entries.filter(entry => {
  const error = isDiagnosticError(entry);
  if ((tab === 'errors' && !error) || (tab === 'events' && error)) return false;
  if (!terms.length) return true;
  const searchable = [
   journalTimestamp(entry.time),
   entry.source,
   entry.operation,
   entry.category,
   entryLabel(entry.operation, entry.category),
   entry.status === null ? '' : `HTTP ${entry.status}`,
   error ? 'ERROR Ошибка' : 'INFO Событие'
  ]
   .join(' ')
   .toLowerCase();
  return terms.every(term => searchable.includes(term));
 });
}

/** Допустимые поля для экспорта строки. */
export function entryDetails({
 operation,
 category,
 status,
 source = 'desktop'
}: Pick<DiagnosticEntry, 'operation' | 'category' | 'status'> & Partial<Pick<DiagnosticEntry, 'source'>>) {
 return {source, operation, category, status};
}

/** Экспорт в NDJSON: каждая запись отдельной строкой, в конце — перевод строки. */
export function journalExportText(entries: DiagnosticEntry[]): string {
 return entries.map(entry => JSON.stringify({time: entry.time, ...entryDetails(entry)})).join('\n') + '\n';
}

/** Свежие записи сверху: журнал читается как хронология от нового к старому. */
export function newestFirst(entries: DiagnosticEntry[]): DiagnosticEntry[] {
 return [...entries].reverse();
}

export function journalTimestamp(time: number): string {
 const date = new Date(time * 1000);
 return Number.isFinite(date.getTime()) ? timestamp.format(date) : '—';
}

import {tauri} from '../tauri';
import {clearSession, session, sessionEpoch} from '../transport';

/**
 * Идентификатор сеанса — это состояние транспорта, а не операция API. Сервис нужен, чтобы
 * проверки «сеанс не сменился» в интерфейсе не зависели от внутренностей транспорта.
 */
export const sessionService = {
 token: () => (tauri.isTauri() ? String(sessionEpoch()) : session()),
 clear: () => clearSession()
};

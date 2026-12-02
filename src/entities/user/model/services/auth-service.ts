import {api} from '@/shared/api';

/** Вход и выход: компоненты не ходят к транспорту напрямую. */
export const authService = {
 login: (payload: Record<string, unknown> = {}) => api.auth.login(payload),
 mailStatus: () => api.auth.mailStatus<{enabled: boolean}>(),
 requestCode: (email: string) => api.auth.requestCode({email}),
 loginWithCode: (payload: {email: string; code: string; remember_me: boolean}) => api.auth.loginWithCode(payload),
 requestPasswordReset: (email: string) => api.auth.requestPasswordReset({email}),
 register: (payload: Record<string, unknown> = {}) => api.auth.register(payload),
 logout: () => api.auth.logout()
};

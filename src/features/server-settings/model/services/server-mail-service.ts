import {api} from '@/shared/api';
import type {ServerMailSettings} from '@/shared/types/server-mail';

export const serverMailService = {
 settings: () => api.serverMail.settings<ServerMailSettings>(),
 save: (payload: {sender: string; enabled: boolean; api_key?: string}) =>
  api.serverMail.save<ServerMailSettings>(payload),
 test: (email: string) => api.serverMail.test<{ok: true}>({email})
};

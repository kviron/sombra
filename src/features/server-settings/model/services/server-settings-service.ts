import {api} from '@/shared/api';
import type {
 AdminIntegrations,
 HermesProviderId,
 Integration,
 IntegrationCheck,
 IntegrationPatch
} from '@/shared/types/server-settings';

export const serverSettingsService = {
 load: () => api.serverSettings.integrations<AdminIntegrations>(),
 save: (patch: IntegrationPatch) => api.serverSettings.saveIntegration<AdminIntegrations>(patch),
 check: (integration: Integration, providerId?: HermesProviderId) =>
  api.serverSettings.checkIntegration<IntegrationCheck>({integration, providerId})
};

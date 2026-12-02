import {api} from '@/shared/api';
import type {
 AdminIntegrations,
 HermesProviderId,
 HermesQueueAction,
 HermesQueueSnapshot,
 Integration,
 IntegrationCheck,
 IntegrationPatch,
 ServerMetricsSnapshot
} from '@/shared/types/server-settings';

export const serverSettingsService = {
 metrics: () => api.serverSettings.metrics<ServerMetricsSnapshot>(),
 hermesQueue: () => api.serverSettings.hermesQueue<HermesQueueSnapshot>(),
 hermesAction: (action: HermesQueueAction) =>
  api.serverSettings.hermesAction<HermesQueueSnapshot>({action, confirmed: true}),
 load: () => api.serverSettings.integrations<AdminIntegrations>(),
 save: (patch: IntegrationPatch) => api.serverSettings.saveIntegration<AdminIntegrations>(patch),
 check: (integration: Integration, providerId?: HermesProviderId) =>
  api.serverSettings.checkIntegration<IntegrationCheck>({integration, providerId})
};

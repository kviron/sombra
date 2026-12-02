export type HermesQueueAction = 'stop_all' | 'restart';
export type HermesQueueTask = {id: number; sender: string; chat: string; createdAt: number};
export type HermesQueueSnapshot = {
 status: 'unconfigured' | 'offline' | 'online';
 running: HermesQueueTask[];
 waiting: HermesQueueTask[];
 operation: {
  id: string;
  action: HermesQueueAction;
  status: 'pending' | 'restarting' | 'complete' | 'failed';
 } | null;
};

export type CredentialStatus = 'managed' | 'environment' | 'missing';
export type HermesProviderId = 'openai' | 'openrouter' | 'xai';
export type HermesReasoning = '' | 'low' | 'medium' | 'high';
export type Integration = 'klipy' | 'yandex' | 'hermes';

export type HermesProvider = {
 id: HermesProviderId;
 credential: CredentialStatus;
 models: string[];
 defaultModel: string;
};

export type AdminIntegrations = {
 klipy: {credential: CredentialStatus};
 yandex: {credential: CredentialStatus; helperConfigured: boolean; managedSupported: boolean};
 hermes: {
  providers: HermesProvider[];
  activeProvider: HermesProviderId | '';
  reasoning: HermesReasoning;
  workerConfigured: boolean;
 };
 audit: {actor: string; action: string; target: string; time: number}[];
};

export type IntegrationCheck = {status: 'connected' | 'failed' | 'unavailable'; checkedAt: number};

type MetricSample<T> = {value: T; checkedAt: number};
type ResourceUsage = {usedBytes: number; totalBytes: number};

export type ServerMetricsSnapshot = {
 checkedAt: number;
 staleAfterSeconds: number;
 cpu: MetricSample<number> | null;
 memory: MetricSample<ResourceUsage> | null;
 disk: MetricSample<ResourceUsage> | null;
 api: {status: 'available'; lastFailureAt: number | null; lastFailureStatus: number | null};
 hermes: {status: 'available' | 'unavailable' | 'missing'; lastSeenAt: number | null; lastFailureAt: number | null};
};

export type IntegrationPatch = (
 {credential: string} | {useDefaultCredential: true} | {credential?: never; useDefaultCredential?: never}
) &
 (
  | {integration: 'klipy' | 'yandex'}
  | {
     integration: 'hermes';
     providerId: HermesProviderId;
     models: string[];
     defaultModel: string;
     reasoning: HermesReasoning;
     active: boolean;
    }
 );

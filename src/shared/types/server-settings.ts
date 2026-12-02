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

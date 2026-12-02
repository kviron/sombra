import {useEffect, useId, useState, type FormEvent} from 'react';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {OptionsSelect} from '@/shared/ui/select';
import {SettingsField} from '@/shared/ui/settings-field';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import type {
 AdminIntegrations,
 CredentialStatus,
 HermesProvider,
 HermesProviderId,
 HermesReasoning,
 Integration,
 IntegrationCheck,
 IntegrationPatch
} from '@/shared/types/server-settings';
import {serverSettingsService} from '../model/services/server-settings-service';
import {HermesAdmin} from './hermes-admin';
import {ServerMailSettings} from './server-mail-settings';
import {ServerMetrics} from './server-metrics';
import {ServerUsers} from './server-users';

const sources: Record<CredentialStatus, string> = {
 managed: 'Задан в приложении',
 environment: 'Используется настройка сервера',
 missing: 'Не задан'
};

const providerNames: Record<HermesProviderId, string> = {openai: 'OpenAI', openrouter: 'OpenRouter', xai: 'xAI'};
const reasoningOptions = [
 {value: '', label: 'По умолчанию'},
 {value: 'low', label: 'Низкое'},
 {value: 'medium', label: 'Среднее'},
 {value: 'high', label: 'Высокое'}
];

const checkLabels: Record<IntegrationCheck['status'], string> = {
 connected: 'Подключение работает',
 failed: 'Не удалось подключиться',
 unavailable: 'Подключение недоступно'
};

const time = (timestamp: number) => new Date(timestamp * 1000).toLocaleString('ru-RU');

function errorText(value: unknown) {
 const text = value instanceof Error ? value.message : String(value);
 if (text.includes('ADMIN_FORBIDDEN')) return 'Доступ к настройкам сервера ограничен.';
 if (text.includes('ADMIN_INTEGRATION_UNAVAILABLE')) return 'На сервере сначала нужно подключить сервис.';
 if (text.includes('ADMIN_INTEGRATION_INVALID')) return 'Проверьте ключ, список моделей и модель по умолчанию.';
 return 'Не удалось выполнить операцию. Попробуйте ещё раз.';
}

function useIntegration(
 integration: Integration,
 onSaved: (data: AdminIntegrations) => void,
 providerId?: HermesProviderId
) {
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [result, setResult] = useState<IntegrationCheck>();
 const [saved, setSaved] = useState(false);

 async function perform(action: () => Promise<void>) {
  setBusy(true);
  setError('');
  setResult(undefined);
  setSaved(false);
  try {
   await action();
  } catch (reason) {
   setError(errorText(reason));
  } finally {
   setBusy(false);
  }
 }

 return {
  busy,
  feedback: (
   <>
    {error && (
     <p role="alert" className="text-destructive text-sm">
      {error}
     </p>
    )}
    {saved && (
     <p role="status" className="text-muted-foreground text-sm">
      Сохранено
     </p>
    )}
    {result && (
     <p role="status" className="text-muted-foreground text-sm">
      {checkLabels[result.status]} · {time(result.checkedAt)}
     </p>
    )}
   </>
  ),
  save: (patch: IntegrationPatch, clear: () => void) =>
   perform(async () => {
    onSaved(await serverSettingsService.save(patch));
    clear();
    setSaved(true);
   }),
  check: () => perform(async () => setResult(await serverSettingsService.check(integration, providerId)))
 };
}

function CredentialField({
 id,
 label,
 status,
 value,
 onChange,
 disabled
}: {
 id: string;
 label: string;
 status: CredentialStatus;
 value: string;
 onChange: (value: string) => void;
 disabled?: boolean;
}) {
 return (
  <SettingsField
   label={label}
   htmlFor={id}
   description={sources[status]}
   control={
    <Input
     id={id}
     type="password"
     autoComplete="new-password"
     spellCheck={false}
     value={value}
     placeholder={status === 'missing' ? 'Введите ключ' : 'Введите новый ключ'}
     maxLength={512}
     onChange={event => onChange(event.target.value)}
     disabled={disabled}
    />
   }
  />
 );
}

function CredentialIntegration({
 name,
 integration,
 status,
 onSaved,
 editable = true,
 checkable = true
}: {
 name: string;
 integration: 'klipy' | 'yandex';
 status: CredentialStatus;
 onSaved: (data: AdminIntegrations) => void;
 editable?: boolean;
 checkable?: boolean;
}) {
 const id = useId();
 const [value, setValue] = useState('');
 const {busy, feedback, save, check} = useIntegration(integration, onSaved);
 function submit(event: FormEvent) {
  event.preventDefault();
  if (value.trim()) void save({integration, credential: value.trim()}, () => setValue(''));
 }

 return (
  <form className="grid gap-3" aria-labelledby={id + '-heading'} aria-busy={busy} onSubmit={submit}>
   <h2 id={id + '-heading'} className="text-sm font-semibold">
    {name}
   </h2>
   <CredentialField
    id={id}
    label={integration === 'yandex' ? 'Токен' : 'Ключ API'}
    status={status}
    value={value}
    onChange={setValue}
    disabled={busy || !editable}
   />
   {!editable && (
    <p className="text-muted-foreground text-sm">
     Управление токеном станет доступно после обновления музыкального сервиса.
    </p>
   )}
   <div className="flex flex-wrap gap-2">
    <Button size="sm" type="submit" disabled={busy || !editable || !value.trim()}>
     Сохранить
    </Button>
    <Button
     size="sm"
     type="button"
     variant="outline"
     disabled={busy || !checkable || status === 'missing'}
     onClick={() => void check()}
    >
     Проверить подключение
    </Button>
    {status === 'managed' && (
     <Button
      size="sm"
      type="button"
      variant="outline"
      disabled={busy}
      onClick={() => void save({integration, useDefaultCredential: true}, () => setValue(''))}
     >
      Вернуть ключ сервера
     </Button>
    )}
   </div>
   {feedback}
  </form>
 );
}

function HermesProviderForm({
 provider,
 hermes,
 onSaved
}: {
 provider: HermesProvider;
 hermes: AdminIntegrations['hermes'];
 onSaved: (data: AdminIntegrations) => void;
}) {
 const id = useId();
 const [credential, setCredential] = useState('');
 const [clearKey, setClearKey] = useState(false);
 const [modelInput, setModelInput] = useState(provider.models.join('\n'));
 const [defaultModel, setDefaultModel] = useState(provider.defaultModel);
 const [reasoning, setReasoning] = useState(hermes.reasoning);
 const [active, setActive] = useState(hermes.activeProvider === provider.id);
 const {busy, feedback, save, check} = useIntegration('hermes', onSaved, provider.id);
 const models = [...new Set(modelInput.split(/\s+/).filter(Boolean))];
 const model = models.includes(defaultModel) ? defaultModel : (models[0] ?? '');
 const canActivate =
  hermes.workerConfigured && !!model && (!!credential.trim() || (!clearKey && provider.credential === 'managed'));

 function submit(event: FormEvent) {
  event.preventDefault();
  const keyPatch = clearKey
   ? {useDefaultCredential: true as const}
   : credential.trim()
     ? {credential: credential.trim()}
     : {};
  void save(
   {integration: 'hermes', providerId: provider.id, models, defaultModel: model, reasoning, active, ...keyPatch},
   () => {
    setCredential('');
    setClearKey(false);
   }
  );
 }

 return (
  <form
   className="grid gap-3"
   aria-label={'Настройки ' + providerNames[provider.id]}
   onSubmit={submit}
   aria-busy={busy}
  >
   <CredentialField
    id={id + '-key'}
    label="Ключ API"
    status={provider.credential}
    value={credential}
    onChange={value => {
     setCredential(value);
     setClearKey(false);
    }}
    disabled={busy}
   />
   {provider.credential === 'managed' && (
    <SettingsField
     label="Удалить ключ"
     control={
      <input
       type="checkbox"
       aria-label="Удалить ключ"
       disabled={busy}
       checked={clearKey}
       onChange={event => {
        setClearKey(event.target.checked);
        if (event.target.checked) {
         setActive(false);
         setCredential('');
        }
       }}
      />
     }
    />
   )}
   <SettingsField
    label="Модели"
    htmlFor={id + '-models'}
    description="Один идентификатор в строке"
    control={
     <textarea
      id={id + '-models'}
      rows={3}
      value={modelInput}
      maxLength={4840}
      onChange={event => setModelInput(event.target.value)}
      disabled={busy}
      className="border-input bg-background focus-visible:ring-ring w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:outline-none"
     />
    }
   />
   <SettingsField
    label="Модель по умолчанию"
    htmlFor={id + '-model'}
    control={
     <OptionsSelect
      id={id + '-model'}
      label="Модель по умолчанию"
      value={model}
      disabled={busy || !models.length}
      options={models.map(value => ({value, label: value}))}
      onValueChange={setDefaultModel}
     />
    }
   />
   <SettingsField
    label="Уровень размышления"
    htmlFor={id + '-reasoning'}
    control={
     <OptionsSelect
      id={id + '-reasoning'}
      label="Уровень размышления"
      value={reasoning}
      disabled={busy}
      options={reasoningOptions}
      onValueChange={value => setReasoning(value as HermesReasoning)}
     />
    }
   />
   <SettingsField
    label="Использовать провайдера"
    control={
     <input
      type="checkbox"
      aria-label="Использовать провайдера"
      checked={active}
      disabled={busy || (!active && !canActivate)}
      onChange={event => setActive(event.target.checked)}
     />
    }
   />
   {!hermes.workerConfigured && (
    <p className="text-muted-foreground text-sm">Интеграцию с агентом нужно включить на сервере.</p>
   )}
   <div className="flex flex-wrap gap-2">
    <Button size="sm" type="submit" disabled={busy || (active && !canActivate)}>
     Сохранить
    </Button>
    <Button
     size="sm"
     type="button"
     variant="outline"
     disabled={busy || provider.credential === 'missing'}
     onClick={() => void check()}
    >
     Проверить подключение
    </Button>
   </div>
   {feedback}
  </form>
 );
}

function HermesSettings({
 hermes,
 onSaved
}: {
 hermes: AdminIntegrations['hermes'];
 onSaved: (data: AdminIntegrations) => void;
}) {
 const [selected, setSelected] = useState<HermesProviderId>(hermes.activeProvider || 'openai');
 const provider = hermes.providers.find(value => value.id === selected);
 return (
  <section className="grid gap-3" aria-label="Hermes">
   <h2 className="text-sm font-semibold">Hermes</h2>
   <SettingsField
    label="Провайдер"
    description={
     hermes.activeProvider ? 'Используется ' + providerNames[hermes.activeProvider] : 'Используется профиль агента'
    }
    control={
     <OptionsSelect
      label="Провайдер"
      value={selected}
      onValueChange={value => setSelected(value as HermesProviderId)}
      options={hermes.providers.map(item => ({value: item.id, label: providerNames[item.id]}))}
     />
    }
   />
   {provider && <HermesProviderForm key={selected} provider={provider} hermes={hermes} onSaved={onSaved} />}
  </section>
 );
}

export function ServerSettings() {
 const [tab, setTab] = useState('dashboard');
 const [data, setData] = useState<AdminIntegrations>();
 const [error, setError] = useState('');
 const [retry, setRetry] = useState(0);

 useEffect(() => {
  let alive = true;
  void serverSettingsService
   .load()
   .then(value => {
    if (alive) setData(value);
   })
   .catch(reason => {
    if (alive) setError(errorText(reason));
   });
  return () => {
   alive = false;
  };
 }, [retry]);

 const loadStatus = error ? (
  <div className="grid justify-items-start gap-2">
   <p role="alert" className="text-destructive text-sm">
    {error}
   </p>
   <Button
    variant="outline"
    size="sm"
    onClick={() => {
     setError('');
     setRetry(value => value + 1);
    }}
   >
    Повторить
   </Button>
  </div>
 ) : (
  <p role="status" className="text-muted-foreground text-sm">
   Загрузка настроек сервера…
  </p>
 );

 return (
  <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-5">
   <div className="overflow-x-auto border-b pb-1">
    <TabsList variant="line" aria-label="Разделы настроек сервера">
     <TabsTrigger value="dashboard">Дашборд</TabsTrigger>
     <TabsTrigger value="mail">Почта</TabsTrigger>
     <TabsTrigger value="integrations">Интеграции</TabsTrigger>
     <TabsTrigger value="users">Пользователи</TabsTrigger>
     <TabsTrigger value="agent">Агент</TabsTrigger>
    </TabsList>
   </div>
   <TabsContent value="dashboard" forceMount className="grid gap-4 data-[state=inactive]:hidden">
    <ServerMetrics />
    {!data
     ? loadStatus
     : data.audit.length > 0 && (
        <details>
         <summary className="cursor-pointer text-sm font-semibold">Журнал изменений</summary>
         <ul className="text-muted-foreground mt-2 grid gap-2 text-sm">
          {data.audit.map((entry, index) => (
           <li key={entry.time + '-' + index} className="wrap-anywhere">
            <time dateTime={new Date(entry.time * 1000).toISOString()}>{time(entry.time)}</time>
            {' · '}
            {entry.action === 'integration_updated' ? 'Настройки интеграции' : entry.action} ·{' '}
            {providerNames[entry.target as HermesProviderId] ?? entry.target} · {entry.actor}
           </li>
          ))}
         </ul>
        </details>
       )}
   </TabsContent>
   <TabsContent value="mail" forceMount className="data-[state=inactive]:hidden">
    <ServerMailSettings />
   </TabsContent>
   <TabsContent value="integrations" forceMount className="grid gap-4 data-[state=inactive]:hidden">
    {data ? (
     <>
      <CredentialIntegration name="KLIPY" integration="klipy" status={data.klipy.credential} onSaved={setData} />
      <section className="border-t pt-4">
       <CredentialIntegration
        name="Яндекс Музыка"
        integration="yandex"
        status={data.yandex.credential}
        onSaved={setData}
        editable={data.yandex.managedSupported}
        checkable={data.yandex.helperConfigured}
       />
      </section>
     </>
    ) : (
     loadStatus
    )}
   </TabsContent>
   <TabsContent value="users" forceMount className="data-[state=inactive]:hidden">
    <ServerUsers />
   </TabsContent>
   <TabsContent value="agent" forceMount className="grid gap-4 data-[state=inactive]:hidden">
    {data ? <HermesSettings hermes={data.hermes} onSaved={setData} /> : loadStatus}
    {tab === 'agent' && <HermesAdmin />}
   </TabsContent>
  </Tabs>
 );
}

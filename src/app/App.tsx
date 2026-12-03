// App: раскладка из shared/layouts, данные и провайдеры остаются здесь.
import {useEffect, useState} from 'react';
import {DesktopAccountPicker, desktopAccountActions, useDesktopAccounts} from '@/features/desktop-accounts';
import {UpdateNotice, UpdateSettings} from '@/features/updates';
import {userService} from '@/entities/user';
import {useChatRouteHistory} from '@/pages/chat';
import {LoginPage} from '@/pages/login';
import {RegisterPage} from '@/pages/register';
import {isTauri} from '@/shared/api';
import {Toaster} from '@/shared/ui';
import {Button} from '@/shared/ui/button';
import {MainLayout, TitleBar, WindowResizeHandles} from '@/shared/layouts';
import {AppRouter, type AuthState} from '@/app/providers/router';
import {AppBackground, AppearanceSettings, useTheme, withTheme} from '@/app/providers/ThemeProvider';
import {useWindowMaximized} from '@/app/lib/use-window-maximized';

import './styles/settings.css';
import './styles/chat-extras.css';
import './styles/logo.css';
import './styles/themes.css';
import './styles/accents.css';

function AppContent() {
 const [showUpdates, setShowUpdates] = useState(false);
 useEffect(() => {
  const open = () => setShowUpdates(true);
  window.addEventListener('sombra:open-updates', open);
  return () => window.removeEventListener('sombra:open-updates', open);
 }, []);
 const [route, setRoute] = useState(window.location.hash);
 useEffect(() => {
  const navigate = () => setRoute(window.location.hash);
  window.addEventListener('hashchange', navigate);
  return () => window.removeEventListener('hashchange', navigate);
 }, []);
 const [auth, setAuth] = useState<AuthState>('checking');
 const [attempt, setAttempt] = useState(0);
 const inTauri = isTauri();
 const desktop = useDesktopAccounts();
 const desktopChat = inTauri && (desktop.screen === 'chat' || (desktop.screen === 'login' && !!desktop.activeId));
 const checkRoute = inTauri ? desktop.activeId : route;
 useEffect(() => {
  if (!inTauri) return;
  const changed = (event: Event) => {
   const reason = (event as CustomEvent<string>).detail;
   setAuth('checking');
   if (reason !== 'desktop-switch')
    void desktopAccountActions.load(reason === 'authenticated' ? 'authenticated' : 'cleared');
  };
  window.addEventListener('authchange', changed);
  void desktopAccountActions.load('startup');
  return () => window.removeEventListener('authchange', changed);
 }, [inTauri]);
 useEffect(() => {
  if (inTauri && !desktopChat) return;
  let active = true;
  const check = () => {
   setAuth('checking');
   void userService
    .me()
    .then(() => {
     if (active) setAuth('ready');
    })
    .catch(error => {
     if (active)
      setAuth(String(error).includes('РЎРµСЃСЃРёСЏ') || String(error).includes('AUTH_REQUIRED') ? 'guest' : 'error');
    });
  };
  const changed = () => {
   setAuth('guest');
  };
  check();
  if (!inTauri) window.addEventListener('authchange', changed);
  return () => {
   active = false;
   window.removeEventListener('authchange', changed);
  };
 }, [inTauri, desktopChat, checkRoute, attempt]);
 const {theme, toggleTheme} = useTheme();
 const isMaximized = useWindowMaximized(inTauri);
 const history = useChatRouteHistory();
 const showDesktopLogin = inTauri && desktop.screen === 'login';
 const showDesktopPicker = inTauri && !desktopChat && !showDesktopLogin;
 const router = (
  <AppRouter
   key={inTauri ? desktop.activeId : undefined}
   auth={auth}
   route={inTauri ? '#chat' : route}
   onRetry={() => setAttempt(n => n + 1)}
   appearanceSettings={<AppearanceSettings />}
  />
 );

 return (
  <>
   <MainLayout
    className={`${auth === 'ready' && !showDesktopLogin && !showDesktopPicker ? 'chat-window' : 'auth-window'}`}
    ambient={<AppBackground />}
    titleBar={
     <TitleBar
      inTauri={inTauri}
      isMaximized={isMaximized}
      canGoBack={auth === 'ready' && history.canGoBack}
      canGoForward={auth === 'ready' && history.canGoForward}
      onBack={history.back}
      onForward={history.forward}
      theme={theme}
      onToggleTheme={toggleTheme}
     />
    }
    content={
     inTauri ? (
      <>
       {desktopChat && (
        <div className={showDesktopLogin ? 'hidden' : 'contents'} inert={showDesktopLogin}>
         {router}
        </div>
       )}
       {showDesktopPicker && <DesktopAccountPicker />}
       {showDesktopLogin && (
        <div className="relative flex min-h-0 flex-1 flex-col">
         {(desktop.activeId || desktop.accounts.length > 0) && (
          <Button
           type="button"
           className="absolute top-3 right-4 z-10"
           variant="ghost"
           disabled={desktop.formBusy}
           onClick={desktopAccountActions.cancel}
          >
           Отмена
          </Button>
         )}
         {route === '#register' && !desktop.loginAccount ? (
          <RegisterPage onBusyChange={desktopAccountActions.setFormBusy} />
         ) : (
          <LoginPage
           key={desktop.loginAccount?.id}
           initialEmail={desktop.loginAccount?.email}
           accountName={desktop.loginAccount?.name}
           onBusyChange={desktopAccountActions.setFormBusy}
          />
         )}
        </div>
       )}
      </>
     ) : (
      router
     )
    }
    resizeHandles={<WindowResizeHandles inTauri={inTauri} isMaximized={isMaximized} />}
   />
   <UpdateNotice />
   {showUpdates && auth !== 'ready' && (
    <div className="update-guest-overlay">
     <section className="update-guest-dialog" role="dialog" aria-modal="true" aria-label="РћР±РЅРѕРІР»РµРЅРёСЏ Sombra">
      <button type="button" onClick={() => setShowUpdates(false)} aria-label="Р—Р°РєСЂС‹С‚СЊ РѕР±РЅРѕРІР»РµРЅРёСЏ">
       Р—Р°РєСЂС‹С‚СЊ
      </button>
      <UpdateSettings inCall={false} />
     </section>
    </div>
   )}
   <Toaster position="bottom-right" theme={theme} offset={{bottom: 60, right: 20}} />
  </>
 );
}

export const App = withTheme(AppContent);

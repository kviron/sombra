import {ModalBackdrop, ModalSurface} from '@/shared/ui/dialog-surface';
// App: раскладка из shared/layouts, данные и провайдеры остаются здесь.
import {useEffect, useState} from 'react';
import {DesktopAccountPicker, desktopAccountActions, useDesktopAccounts} from '@/features/desktop-accounts';
import {bindExistingSignInWallpaper, useDesktopWallpaperScope} from '@/entities/wallpaper';
import {checkForUpdates, UpdateNotice, UpdateSettings} from '@/features/updates';
import {authService, userService} from '@/entities/user';
import {toast} from 'sonner';
import {version as packageVersion} from '../../package.json';
import {openStickerWorkshop, useChatRouteHistory} from '@/pages/chat';
import {LoginPage} from '@/pages/login';
import {RegisterPage} from '@/pages/register';
import {isTauri, tauri} from '@/shared/api';
import {Toaster} from '@/shared/ui';
import {Button} from '@/shared/ui/button';
import {MainLayout, TitleBar, WindowResizeHandles} from '@/shared/layouts';
import {AppRouter, type AuthState} from '@/app/providers/router';
import {
 AppBackground,
 AppearanceSettings,
 LegacyBackgroundProvider,
 useTheme,
 withTheme
} from '@/app/providers/ThemeProvider';
import {useWindowMaximized} from '@/app/lib/use-window-maximized';
import {TitleBarMenu} from '@/app/layout/title-bar-menu';
import {TitleBarWallpaperStats} from '@/app/layout/title-bar-wallpaper-stats';
import {TitleBarWallpaperCatalog} from '@/app/layout/title-bar-wallpaper-catalog';

import './styles/settings.css';
import './styles/chat-extras.css';
import './styles/logo.css';
import './styles/themes.css';
import './styles/accents.css';

function AppContent() {
 const [showUpdates, setShowUpdates] = useState(false);
 const [route, setRoute] = useState(window.location.hash);
 useEffect(() => {
  const navigate = () => setRoute(window.location.hash);
  window.addEventListener('hashchange', navigate);
  return () => window.removeEventListener('hashchange', navigate);
 }, []);
 const [auth, setAuth] = useState<AuthState>('checking');
 const [attempt, setAttempt] = useState(0);
 const inTauri = isTauri();
 const [version, setVersion] = useState(packageVersion);
 useEffect(() => {
  if (inTauri)
   void tauri
    .appVersion()
    .then(setVersion)
    .catch(() => {});
 }, [inTauri]);
 const desktop = useDesktopAccounts();
 const desktopChat =
  inTauri &&
  (desktop.screen === 'chat' || ((desktop.screen === 'login' || desktop.screen === 'picker') && !!desktop.activeId));
 const checkRoute = inTauri ? desktop.activeId : route === '#login' || route === '#register' ? route : '#chat';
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
 const {theme, toggleTheme, titleBarGlass} = useTheme();
 const isMaximized = useWindowMaximized(inTauri);
 const history = useChatRouteHistory();
 const showDesktopLogin = inTauri && desktop.screen === 'login';
 const showDesktopPicker = inTauri && (desktop.screen === 'picker' || (!desktopChat && !showDesktopLogin));
 const showChatMenu = auth === 'ready' && !showDesktopLogin && !showDesktopPicker;
 const verifiedProfileId = showChatMenu && inTauri ? desktop.activeId : undefined;
 const signInScope = useDesktopWallpaperScope(verifiedProfileId);
 const singleVerifiedProfile =
  !!verifiedProfileId && desktop.accounts.length === 1 && desktop.accounts[0].id === verifiedProfileId;
 const signInAccountId =
  showDesktopLogin && desktop.accounts.some(account => account.id === desktop.loginAccount?.id)
   ? desktop.loginAccount?.id
   : undefined;
 useEffect(() => {
  if (signInScope && singleVerifiedProfile) bindExistingSignInWallpaper(signInScope);
 }, [signInScope, singleVerifiedProfile]);
 useEffect(() => {
  const open = () => {
   if (!showChatMenu) setShowUpdates(true);
  };
  window.addEventListener('sombra:open-updates', open);
  return () => window.removeEventListener('sombra:open-updates', open);
 }, [showChatMenu]);
 const router = (
  <AppRouter
   key={inTauri ? desktop.activeId : undefined}
   auth={auth}
   route={inTauri ? '#chat' : route}
   onRetry={() => setAttempt(n => n + 1)}
   appearanceSettings={showChatMenu ? <AppearanceSettings signInScope={signInScope} /> : null}
  />
 );

 return (
  <LegacyBackgroundProvider enabled={showChatMenu}>
   <MainLayout
    className={`${showChatMenu ? 'chat-window' : 'auth-window'}`}
    ambient={
     <AppBackground builtInOnly={!showChatMenu} signInAccountId={signInAccountId} rotationProfile={signInScope} />
    }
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
      glass={showChatMenu && titleBarGlass}
      wallpaperStats={showChatMenu ? <TitleBarWallpaperStats /> : undefined}
      wallpaperCatalog={showChatMenu ? <TitleBarWallpaperCatalog signInScope={signInScope} /> : undefined}
      menu={
       <TitleBarMenu
        version={version}
        onProfile={showChatMenu ? () => window.dispatchEvent(new Event('sombra:open-own-profile')) : undefined}
        onLogout={
         showChatMenu
          ? () => void authService.logout().catch(() => toast.error('Не удалось выйти из аккаунта.'))
          : undefined
        }
        onSwitchAccount={showChatMenu && inTauri ? desktopAccountActions.openPicker : undefined}
        onCheckUpdates={() => void checkForUpdates()}
        onStickers={showChatMenu ? openStickerWorkshop : undefined}
       />
      }
     />
    }
    content={
     inTauri ? (
      <>
       {desktopChat && (
        <div
         className={showDesktopLogin || showDesktopPicker ? 'hidden' : 'contents'}
         inert={showDesktopLogin || showDesktopPicker}
        >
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
   {showUpdates && !showChatMenu && (
    <ModalBackdrop className="update-guest-overlay">
     <ModalSurface
      className="update-guest-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="РћР±РЅРѕРІР»РµРЅРёСЏ Sombra"
     >
      <button type="button" onClick={() => setShowUpdates(false)} aria-label="Р—Р°РєСЂС‹С‚СЊ РѕР±РЅРѕРІР»РµРЅРёСЏ">
       Р—Р°РєСЂС‹С‚СЊ
      </button>
      <UpdateSettings inCall={false} />
     </ModalSurface>
    </ModalBackdrop>
   )}
   <Toaster position="bottom-right" theme={theme} offset={{bottom: 60, right: 20}} />
  </LegacyBackgroundProvider>
 );
}

export const App = withTheme(AppContent);

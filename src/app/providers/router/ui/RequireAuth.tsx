import type {ReactNode} from 'react';
import {LoginPage} from '@/pages/login';
import {AuthSurface} from '@/shared/ui/auth-surface';
import {Button} from '@/shared/ui/button';
import type {AuthState} from '../config/routeConfig';

type Props = {auth: AuthState; onRetry: () => void; children: ReactNode};

/** Пускает дальше только с подтверждённой сессией: гость видит вход, проверка — статус. */
export function RequireAuth({auth, onRetry, children}: Props) {
 if (auth === 'ready') return <>{children}</>;
 if (auth === 'guest') return <LoginPage />;
 return (
  <AuthSurface headingId="auth-status-heading" className="text-center">
   <h1 id="auth-status-heading" className="text-primary mb-3 text-sm font-semibold">
    Sombra
   </h1>
   <p role="status">{auth === 'checking' ? 'Проверяем сессию…' : 'Не удалось проверить сессию.'}</p>
   {auth === 'error' && (
    <Button type="button" variant="outline" className="mt-4" onClick={onRetry}>
     Повторить
    </Button>
   )}
  </AuthSurface>
 );
}

import type {ReactNode} from 'react';

export function ServerSettings({children}: {children?: ReactNode}) {
 return <div className="grid gap-6">{children}</div>;
}

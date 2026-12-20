import {createContext, useContext} from 'react';

type LegacyBackground = {
 backgroundImage?: string;
 backgroundBusy: boolean;
 removeBackground: () => Promise<void>;
};

export const LegacyBackgroundContext = createContext<LegacyBackground | null>(null);

export function useLegacyBackground() {
 const context = useContext(LegacyBackgroundContext);
 if (!context) throw new Error('LegacyBackgroundProvider is missing');
 return context;
}

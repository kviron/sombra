import {api} from '@/shared/api';
import type {SteamWorkshopResults} from '@/shared/types';

export const workshopService = {
 status: () => api.wallpaper.searchWorkshop<SteamWorkshopResults>({status_only: true}),
 search: (query: string) => api.wallpaper.searchWorkshop<SteamWorkshopResults>({query})
};

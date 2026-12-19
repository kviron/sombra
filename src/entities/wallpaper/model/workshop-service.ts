import {api} from '@/shared/api';
import type {SteamWorkshopQuery, SteamWorkshopResults} from '@/shared/types';

export const workshopService = {
 status: () => api.wallpaper.searchWorkshop<SteamWorkshopResults>({status_only: true}),
 search: (query: SteamWorkshopQuery) => api.wallpaper.searchWorkshop<SteamWorkshopResults>(query)
};

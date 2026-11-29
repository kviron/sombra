import {api} from '@/shared/api/api';

export const sombraGroupService = {
 access: (group: string, enabled: boolean) => api.bot.sombraGroupAccess({group, enabled}),
 channel: (group: string, channel: string, enabled: boolean) => api.bot.sombraChannelMode({group, channel, enabled}),
 allChannels: (group: string, enabled: boolean) => api.bot.sombraAllChannelsMode({group, enabled})
};

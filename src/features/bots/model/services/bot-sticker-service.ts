import {api} from '@/shared/api';
import type {BotStickerLibrary} from '@/shared/types';
export const botStickerService = {list: (bot: string) => api.bot.stickers<BotStickerLibrary>({bot})};

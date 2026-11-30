import {createContext} from 'react';
import type {StickerImageFetcher} from './sticker-image-cache';

export const StickerImageTransport = createContext<StickerImageFetcher | undefined>(undefined);

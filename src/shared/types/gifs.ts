export type MediaKind = 'gif' | 'clip' | 'meme' | 'sticker';
export type GifProvider = {
 name: string;
 linkPrefix: string;
 kinds?: MediaKind[];
 linkPrefixes?: Partial<Record<MediaKind, string>>;
};

export type GifItem = {
 kind?: MediaKind;
 image?: string | null;
 previewType?: 'image' | 'video';
 link: string;
 title: string;
 preview: string;
 video: string;
 width: number;
 height: number;
};

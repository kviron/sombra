// Общий каталог стикеров: страницы, повтор загрузки и открытый предпросмотр набора.
import {createStore} from 'zustand/vanilla';
import {listPublicPacks, type PublicPack} from './public-packs';
import {matchesPackName} from './sticker-library-rules';

export const catalogPageSize = 24;

export type StickerCatalogState = {
 packs: PublicPack[];
 next: number | null;
 busy: boolean;
 error: string;
 preview: string | undefined;
 offset: number;
 generation: number;
 query: string;
};

const initialState: StickerCatalogState = {
 packs: [],
 next: null,
 busy: true,
 error: '',
 preview: undefined,
 offset: 0,
 generation: 0,
 query: ''
};

export function createStickerCatalogModel() {
 const store = createStore<StickerCatalogState>(() => initialState);

 const actions = {
  /** Страница каталога: первая заменяет список, следующая дополняет без повторов. */
  async load({
   offset,
   isAlive,
   paged,
   query
  }: {
   offset: number;
   isAlive: () => boolean;
   paged?: boolean;
   query: string;
  }) {
   const previousQuery = store.getState().query;
   store.setState({busy: true, error: '', query});
   try {
    if (query) {
     const matches = new Map<string, PublicPack>();
     let next: number | null = 0;
     while (next !== null) {
      const page = await listPublicPacks({offset: next});
      if (!isAlive()) return;
      for (const pack of page.packs) {
       if (matchesPackName(pack.name, query)) matches.set(pack.id, pack);
      }
      next = page.nextOffset;
     }
     store.setState({packs: [...matches.values()], next: null});
     return;
    }
    const {packs, nextOffset} = await listPublicPacks({offset});
    if (!isAlive()) return;
    store.setState(state => ({
     packs:
      offset && !paged && !previousQuery
       ? [...new Map([...state.packs, ...packs].map(pack => [pack.id, pack])).values()]
       : packs,
     next: nextOffset
    }));
   } catch (reason) {
    if (isAlive()) store.setState({error: (reason as Error).message});
   } finally {
    if (isAlive()) store.setState({busy: false});
   }
  },
  nextPage() {
   const {next} = store.getState();
   if (next !== null) store.setState({offset: next});
  },
  previousPage() {
   store.setState(state => ({offset: Math.max(0, state.offset - catalogPageSize), preview: undefined}));
  },
  retry() {
   store.setState(state => ({generation: state.generation + 1}));
  },
  openPreview(preview: string) {
   store.setState({preview});
  },
  closePreview() {
   store.setState({preview: undefined});
  },
  markInstalled(id: string, installed: boolean) {
   store.setState(state => ({
    packs: state.packs.map(pack => (pack.id === id ? {...pack, installed} : pack))
   }));
  }
 };

 return {store, actions};
}

import {useEffect, useState} from 'react';
import {useStore} from 'zustand';
import {createStickerCatalogModel} from './sticker-catalog';

type Options = {user: string; refresh: () => Promise<unknown>; paged?: boolean; query?: string};

/** Каталог стикеров: страницы, повтор загрузки и предпросмотр набора. */
export function useStickerCatalog({user, refresh, paged, query = ''}: Options) {
 const [model] = useState(createStickerCatalogModel);
 const state = useStore(model.store);

 useEffect(() => {
  let current = true;
  const load = () => void model.actions.load({offset: state.offset, isAlive: () => current, paged, query});
  const debounce = query ? window.setTimeout(load, 250) : undefined;
  if (!query) load();
  return () => {
   current = false;
   window.clearTimeout(debounce);
  };
 }, [model, state.offset, state.generation, user, paged, query]);

 return {
  ...state,
  busy: state.busy || state.query !== query,
  error: state.query === query ? state.error : '',
  actions: {
   nextPage: model.actions.nextPage,
   previousPage: model.actions.previousPage,
   retry: model.actions.retry,
   openPreview: model.actions.openPreview,
   closePreview: model.actions.closePreview,
   refreshInstalled: async (id: string, installed = true) => {
    model.actions.markInstalled(id, installed);
    await refresh();
   }
  }
 };
}

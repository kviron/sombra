import {createStore} from 'zustand/vanilla';

export function stickerContextSelection(clickedId: string, selectedIds: string[]) {
 return selectedIds.includes(clickedId) ? selectedIds : [clickedId];
}

type Selection = {selected: ReadonlySet<string>; anchor?: string};

export function createStickerSelectionModel() {
 const store = createStore<Selection>(() => ({selected: new Set()}));

 return {
  store,
  clear() {
   store.setState({selected: new Set(), anchor: undefined});
  },
  mark(ids: string[], checked: boolean) {
   store.setState(({selected, anchor}) => {
    const next = new Set(selected);
    for (const id of ids) {
     if (checked) next.add(id);
     else next.delete(id);
    }
    return {selected: next, anchor: anchor && next.has(anchor) ? anchor : undefined};
   });
  },
  select(id: string, order: string[], range: boolean, toggle: boolean) {
   store.setState(({selected, anchor}) => {
    const from = range && anchor ? order.indexOf(anchor) : -1;
    const to = range ? order.indexOf(id) : -1;
    if (from >= 0 && to >= 0) {
     const ids = order.slice(Math.min(from, to), Math.max(from, to) + 1);
     return {selected: new Set(toggle ? [...selected, ...ids] : ids)};
    }
    if (!toggle) return {selected: new Set([id]), anchor: id};
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return {selected: next, anchor: id};
   });
  }
 };
}

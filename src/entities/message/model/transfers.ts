import {create} from 'zustand';

type Transfer = {
 id: string;
 name: string;
 direction: 'Скачивание' | 'Отправка';
 status: string;
 active: boolean;
 cancel?: () => void;
};
export const useTransfers = create<Transfer[]>(() => []);
export function clearTransfers(all = false) {
 useTransfers.setState(rows => (all ? [] : rows.filter(row => row.active)), true);
}
export function beginTransfer(name: string, direction: Transfer['direction'], cancel?: () => void) {
 const id = crypto.randomUUID();
 useTransfers.setState(
  rows => [
   {id, name, direction, status: 'В процессе', active: true, cancel},
   ...rows.filter((row, index) => row.active || index < 49)
  ],
  true
 );
 return (status: string, active = false, cancellable = active) =>
  useTransfers.setState(
   rows =>
    rows.map(row => (row.id === id ? {...row, status, active, cancel: cancellable ? row.cancel : undefined} : row)),
   true
  );
}

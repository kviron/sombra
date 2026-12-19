export function highlightSetting(query: string) {
 const word = query.trim().toLowerCase();
 if (!word) return;
 requestAnimationFrame(() => {
  const panel = document.getElementById('account-panel');
  if (!panel) return;
  const background = panel.querySelector<HTMLElement>('[data-settings-background-tab]');
  if (background && /фон|обои|обоев|steam|workshop|каталог|wallpaper/i.test(word)) background.click();
  requestAnimationFrame(() => {
   const target =
    Array.from(panel.querySelectorAll<HTMLElement>('label,h2,h3,h4,strong,button,p,span,legend')).find(
     el => el.offsetHeight && el.innerText.toLowerCase().includes(word)
    ) ?? panel.querySelector('h2,h1');
   target?.scrollIntoView({block: 'center'});
   if (target?.hasAttribute('data-settings-plain-heading')) return;
   target?.animate([{backgroundColor: 'var(--accent)'}, {backgroundColor: 'transparent'}], {duration: 1600});
  });
 });
}

/* global document, window, chrome, ImageData, requestAnimationFrame, getComputedStyle */
const c=document.querySelector('canvas'), g=c.getContext('2d');
const invoke=window.__TAURI__.core.invoke;
chrome.webview.addEventListener('sharedbufferreceived',async event=>{
 const buf=event.getBuffer(), seq=event.additionalData;
 let pixel;
 try {
  if(buf.byteLength!==1920*1080*4 || (seq!==0 && seq!==1))throw Error('unexpected buffer');
  g.putImageData(new ImageData(new Uint8ClampedArray(buf),1920,1080),0,0);
  pixel=g.getImageData(1440,540,1,1).data[0];
 } finally {chrome.webview.releaseBuffer(buf);}
 requestAnimationFrame(()=>requestAnimationFrame(async()=>{
  await invoke('probe_ack',{seq,pixel,blur:getComputedStyle(document.querySelector('div')).backdropFilter==='blur(20px)'});
  if(seq===0)await invoke('probe_frame',{seq:1});
 }));
});
invoke('probe_frame',{seq:0});

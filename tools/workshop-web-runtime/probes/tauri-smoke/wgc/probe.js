/* global document, window, performance, chrome, ImageData, requestAnimationFrame, getComputedStyle */
const c=document.querySelector('canvas'), g=c.getContext('2d'), glass=document.querySelector('div');
const invoke=window.__TAURI__.core.invoke;
const count=144, arms=[[],[]], unique=[new Set(),new Set()];
let frameAt=performance.now();
chrome.webview.addEventListener('sharedbufferreceived',async event=>{
 const buf=event.getBuffer(), seq=event.additionalData;
 let pixel;
 try {
  if(buf.byteLength!==1920*1080*4 || !Number.isInteger(seq) || seq<0 || seq>=count)throw Error('unexpected buffer');
  g.putImageData(new ImageData(new Uint8ClampedArray(buf),1920,1080),0,0);
  pixel=g.getImageData(1440,540,1,1).data[0];
  const mark=g.getImageData(48,48,1,1).data;
  unique[+(seq>=count/2)].add((mark[0]<<16)|(mark[1]<<8)|mark[2]);
 } finally {chrome.webview.releaseBuffer(buf);}
 requestAnimationFrame(()=>requestAnimationFrame(async()=>{
  const arm=+(seq>=count/2);
  arms[arm].push(performance.now()-frameAt);
  if(seq===count-1){
   if(unique.some(v=>v.size<12))throw Error('capture did not advance');
   const summary=arms.map((a,i)=>({fps:1000*a.length/a.reduce((x,y)=>x+y,0),p95:a.toSorted((x,y)=>x-y)[Math.ceil(a.length*.95)-1],unique:unique[i].size}));
   await invoke('probe_summary',{summary});
  }
  await invoke('probe_ack',{seq,pixel,blur:glass.style.display!=='none' && getComputedStyle(glass).backdropFilter==='blur(20px)'});
  if(seq+1<count){
   if(seq+1===count/2)glass.style.display='none';
   frameAt=performance.now();
   await invoke('probe_frame',{seq:seq+1});
  }
 }));
});
invoke('probe_frame',{seq:0});

import fs from 'node:fs';
import cp from 'node:child_process';
import net from 'node:net';
import assert from 'node:assert/strict';
import path from 'node:path';
import {once} from 'node:events';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const executable = path.resolve(process.argv[2] || 'bin/Debug/net10.0-windows/SombraWorkshopWeb.exe');
const item = path.resolve('synthetic-package-'+process.pid+'.bin');
let connections = 0;
const canary = net.createServer(socket => { connections++; socket.end(); });
const width=Number(process.argv[3] ?? 96),height=Number(process.argv[4] ?? 64);

function open(binary, args) {
    const child = cp.spawn(binary,args,{windowsHide:true});
    child.stdin.on('error', () => {});
    child.stderr.on('data',data=>process.stderr.write(data));
    const closed = new Promise((resolve,reject) => {
        child.on('close',code => resolve(code));
        child.on('error',reject);
    });
    let buffer=Buffer.alloc(0), target=0;
    const queue=[];
    let next;
    child.stdout.on('data',chunk=>{
        buffer=Buffer.concat([buffer,chunk]);
        while(buffer.length>=4 && buffer.length>=buffer.readUInt32LE(0)+4) {
            const n=buffer.readUInt32LE(0);
            const data=buffer.subarray(4,n+4);
            target++;
            buffer=buffer.subarray(n+4);
            if(next) { const assigned=next; next=null; assigned(data); }
            else queue.push(data);
        }
    });
    return {child,closed,total:()=>target,async frame(command='frame'){
        child.stdin.write(command+'\n');
        return Promise.race([
            queue.length ? Promise.resolve(queue.shift()) : new Promise(resolve=>next=resolve),
            closed.then(()=>{throw Error('Helper closed before replying with a frame')}),
        ]);
    }};
}

(async()=>{
    let process;
    try {
        canary.listen(0,'127.0.0.1'); await once(canary,'listening');
        const port=canary.address().port;
        const positive=net.createConnection(port,'127.0.0.1');
        await once(positive,'close');
        assert.equal(connections,1,'inert loopback positive control');
        const probe='http://127.0.0.1:'+port+'/normal-test';
        const png='http://127.0.0.1:'+port+'/image.png';
        const scroll=`const gl=document.querySelector('canvas').getContext('webgl');let x=0;setInterval(()=>{x=(x+1)%251;gl.clearColor(x/251,0.25,0.75,1);gl.clear(gl.COLOR_BUFFER_BIT)},40);`;
        const normalNetwork=`fetch(${JSON.stringify(probe)}).catch(()=>{}); const socket = new WebSocket(${JSON.stringify(probe.replace('http:','ws:'))});socket.onerror=()=>{}; window.open(${JSON.stringify(probe)},'_blank');`;
        const fixture={version:1,
            html:`<style>html,body{margin:0}canvas{display:block;width:100vw;height:100vh}img{visibility:hidden}</style><canvas width="96" height="64"></canvas><img src="${png}"><script src="animation.js"></script>`,
            styles:[],images:[],scripts:[{name:'animation.js',text:scroll+normalNetwork}]};
        fs.writeFileSync(item,'SOMBRA-WEB/1\n'+JSON.stringify(fixture));
        let current=process=open(executable,['--supervise',item,String(width),String(height)]);
        const one=await current.frame();
        assert.equal(one.readUInt32BE(16),width); assert.equal(one.readUInt32BE(20),height);
        await sleep(300);
        const two=await current.frame();
        assert.notDeepEqual(one,two,'external local JS changes real WebGL frame');
        current.child.stdin.write('pause\n');
        const frozen=await current.frame();
        await sleep(300);
        assert.deepEqual(frozen,await current.frame(),'pause returns the held frame');
        current.child.stdin.write('resume\n'); await sleep(250);
        assert.notDeepEqual(frozen,await current.frame(),'resume paints different WebGL pixels');
        current.child.stdin.end('stop\n');
        assert.equal(await current.closed,0);
        assert.equal(connections,1,'normal fetch, WS, img and new view reach no loopback listener');

        const texture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAANSURBVBhXYwhf/Ps/AAY/AvVdNvWaAAAAAElFTkSuQmCC';
        const imageFixture = {
            ...fixture,
            images: [{name:'img/local.png',mime:'image/png',base64:texture}],
            scripts: [{name:'animation.js',text:`
                const gl = document.querySelector('canvas').getContext('webgl');
                const image = new Image();
                function check(src, supplied, expected) {
                    const value = new Image();
                    if (supplied !== null) value.crossOrigin = supplied;
                    value.src = src;
                    if (value.getAttribute('crossorigin') !== expected) throw Error('unexpected mode: '+src);
                }
                check('img/local.png', 'use-credentials', 'use-credentials');
                check('img/local.png', '', '');
                check('https://sombra-wallpaper.invalid/img/local.png', null, 'anonymous');
                check('https://guest:guest@sombra-wallpaper.invalid/img/local.png', null, null);
                check('img/missing.png', null, null);
                check('animation.js', null, null);
                check('data:image/png;base64,${texture}', null, null);
                const blob = URL.createObjectURL(new Blob(['inert']));
                check(blob, null, null);
                URL.revokeObjectURL(blob);
                check(${JSON.stringify(png)}, null, null);
                image.onload = () => {
                    const t = gl.createTexture();
                    gl.bindTexture(gl.TEXTURE_2D, t);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
                    let counter = 0;
                    setInterval(() => {
                        gl.clearColor((++counter % 251)/251, 0.25, 0.75, 1);
                        gl.clear(gl.COLOR_BUFFER_BIT);
                    }, 40);
                };
                image.src = 'img/local.png';
            `}]
        };
        fs.writeFileSync(item,'SOMBRA-WEB/1\n'+JSON.stringify(imageFixture));
        current=process=open(executable,['--supervise',item,String(width),String(height)]);
        await current.frame();
        await sleep(450);
        const textured = await current.frame();
        await sleep(260);
        assert.notDeepEqual(textured,await current.frame(),'anonymous bundled Image() upload enables real WebGL animation');
        current.child.stdin.end('stop\n');
        assert.equal(await current.closed,0);
        assert.equal(connections,1,'bundled Image() defaults grant no external reach');


        const seedText = '</script>\n"author data"';
        const defaults = Object.fromEntries([
            ...Array.from({length:398},(_,i)=>['Setting_'+i,i]),
            ['date_isDate',true], ['date_isdate',false], ['ToString','never passed'],
            ['accent','0.1 0.5 0.8'], ['fpsbool',false], ['cmmode',2], ['text',seedText],
            ['__proto__', 'never passed'], ['constructor', 'never passed'],
            ['path', {value:'C:/private/not-allowed'}], ['large', 1e20]
        ]);
        const prepareProperties = [
            "const gl=document.querySelector('canvas').getContext('webgl');",
            'let calls=0;',
            'const draw=(red,green,blue)=>{gl.clearColor(red,green,blue,1);gl.clear(gl.COLOR_BUFFER_BIT)};',
            'draw(0,0,0);',
            'const listener={applyUserProperties(values){',
            'if(++calls!==1||this!==listener||values.text?.value!==' + JSON.stringify(seedText),
            '||values.fpsbool?.value!==false||values.cmmode?.value!==2',
            '||values.date_isDate?.value!==true||values.date_isdate?.value!==false||values.Setting_397?.value!==397',
            "||Object.prototype.hasOwnProperty.call(values,'ToString')",
            "||Object.prototype.hasOwnProperty.call(values,'__proto__')",
            "||Object.prototype.hasOwnProperty.call(values,'constructor')",
            '||values.path||values.large){draw(1,0,0);return;}',
            "draw(...values.accent.value.split(' ').map(Number));",
            '}};'
        ].join('\n');
        const propertyFrame = async (tail, properties, wait) => {
            const project = {
                ...fixture,
                scripts:[{name:'animation.js',text:prepareProperties+tail}],
                ...(properties ? {property_defaults:properties} : {})
            };
            fs.writeFileSync(item,'SOMBRA-WEB/1\n'+JSON.stringify(project));
            const renderer = process = open(executable,['--supervise',item,String(width),String(height)]);
            const first = await renderer.frame();
            if (wait) await sleep(wait);
            const final = wait ? await renderer.frame() : first;
            renderer.child.stdin.end('stop\n');
            assert.equal(await renderer.closed,0);
            return final;
        };
        const truth = await propertyFrame('draw(.1,.5,.8)', null, 0);
        const black = await propertyFrame('window.wallpaperPropertyListener=listener;', null, 0);
        assert.notDeepEqual(black,truth,'property-driven fixture is black without defaults');
        const seeded = await propertyFrame('window.wallpaperPropertyListener=listener;', defaults, 0);
        assert.deepEqual(seeded,truth,'author defaults paint the first frame with the expected color');
        const overBudget = {...defaults,...Object.fromEntries(
            Array.from({length:128},(_,i)=>['long_'+i,'☃'.repeat(170)])
        )};
        assert.deepEqual(await propertyFrame('window.wallpaperPropertyListener=listener;', overBudget, 0),black,
            'an oversized derived map does not initialize a partial set');
        const late = await propertyFrame(
            'window.wallpaperPropertyListener={}; setTimeout(()=>{window.wallpaperPropertyListener=listener}, 120);'
            +'setTimeout(()=>{void window.wallpaperPropertyListener; window.wallpaperPropertyListener=listener},170);',
            defaults, 240
        );
        assert.deepEqual(late,truth,'a late listener initializes once without a host bridge');
        assert.equal(connections,1,'author defaults do not extend host or network access');

        fs.writeFileSync(item,'SOMBRA-WEB/1\n'+JSON.stringify({...fixture,scripts_unavailable:true}));
        current=process=open(executable,['--supervise',item,String(width),String(height)]);
        current.child.stdin.end('frame\n');
        assert.equal(await current.closed,2);
        assert.equal(current.total(),0,'incomplete declared scripts never paint a replacement');

        fs.writeFileSync(item,'SOMBRA-WEB/1\n'+JSON.stringify(fixture));
        current=process=open(executable,['--supervise',item,String(width),String(height)]);
        await current.frame();
        current.child.stdin.end();
        assert.equal(await current.closed,0,'EOF stops renderer as well as a protocol stop');
        const draw="const gl=document.querySelector('canvas').getContext('webgl');window.onmousemove=e=>{gl.clearColor(e.clientX>innerWidth/2 ? 1 : .1,e.clientY>innerHeight/2?.75:.2,0,1);gl.clear(gl.COLOR_BUFFER_BIT)};";
        const reactive={...fixture,html:'<style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas width="96" height="64"></canvas><script src="animation.js"></script>',scripts:[{name:'animation.js',text:draw}]};
        fs.writeFileSync(item,'SOMBRA-WEB/1\n'+JSON.stringify(reactive));
        current=process=open(executable,['--supervise',item,String(width),String(height)]);
        await current.frame();
        await current.frame('frame 100 100');
        const left=await current.frame();
        await current.frame('frame 923 923');
        const right=await current.frame();
        assert.notDeepEqual(left,right,'synthetic mousemove coordinates change actual WebGL pixels');
        assert.deepEqual(right,await current.frame(),'no input is invented for an ordinary frame');
        current.child.stdin.write('pause\n');
        assert.deepEqual(right,await current.frame('frame 100 100'),'a paused worker does not deliver movement');
        current.child.stdin.end('frame 1024 1\n');
        assert.equal(await current.closed,2,'supervisor fails closed on out-of-range coordinates');
        console.log('PASS actual WebGL pixels, pointer-scoped movement, pause, resume, stop/EOF, blocked ordinary network/new views, incomplete-script and out-of-range input rejection');
    } catch (error) {
        console.error(error);
        process?.child.kill();
        globalThis.process.exitCode = 1;
    } finally {
        canary.close();
        fs.rmSync(item,{force:true});
    }
})();

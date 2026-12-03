// vuong-design carrier (courier route without retyping). A use_figma courier is a model: everything it sends as `code`
// and every result it saves is retyped, about 3.7 s per KB (2026-12-02). The carrier moves the bytes outside the model:
//   send:    X.png = a 1x1 PNG whose private chunk vdDa holds the script X.js byte for byte. The courier gets an upload URL
//            from the Figma MCP tool upload_assets and POSTs the file (curl); then sends X.run.js (about 1.5 KB) with
//            use_figma: it reads the image by its hash (Figma's image hash is the SHA-1 of the bytes, so the hash is
//            known before the upload), removes the frame upload_assets placed, and runs the script.
//   receive: a result up to INLINE characters comes back as it is. A longer one is written into a PNG (chunk vdRe) set
//            on a frame of the page CARRIER_PAGE; the run returns { carrier, node, bytes }; the courier calls
//            download_assets on that node and saves the raw image (curl), and ingest reads the PNG (readResult).
// Measured 2026-12-02: a 45.7 KB batch read back in Figma byte for byte (226 ms), a 12 KB result downloaded byte for
// byte. The script and its result keep their own hashes (loader data hash, result hash h), so nothing is trusted more
// than before. The bridge sends X.js as before.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

export const CARRIER_PAGE = '_vd-carriers';
export const INLINE = 1500;
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (buf) => { let c = -1; for (const x of buf) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => {
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
// one transparent RGBA pixel: zlib stored block of the row (filter 0 + 4 bytes)
const IDAT = Buffer.from([0x78, 1, 1, 5, 0, 250, 255, 0, 0, 0, 0, 0, 0, 5, 0, 1]);
const IHDR = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);

// carryPng(text, type): a valid 1x1 PNG with text (UTF-8) in the private ancillary chunk `type`
export function carryPng(text, type = 'vdDa') {
  return Buffer.concat([SIG, chunk('IHDR', IHDR), chunk(type, Buffer.from(text, 'utf8')), chunk('IDAT', IDAT), chunk('IEND', Buffer.alloc(0))]);
}
// readCarried(buf, type): the chunk's text, or null when buf is not a PNG or has no such chunk (a bad CRC throws)
export function readCarried(buf, type = 'vdRe') {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIG)) return null;
  for (let i = 8; i + 12 <= buf.length;) {
    const len = buf.readUInt32BE(i), t = buf.toString('latin1', i + 4, i + 8);
    if (i + 12 + len > buf.length) throw new Error('PNG cut short');
    if (t === type) {
      if (crc32(buf.subarray(i + 4, i + 8 + len)) !== buf.readUInt32BE(i + 8 + len)) throw new Error(`chunk ${type}: CRC mismatch`);
      return buf.toString('utf8', i + 8, i + 8 + len);
    }
    i += 12 + len;
  }
  return null;
}
export const sha1 = (buf) => createHash('sha1').update(buf).digest('hex');

// The runner body is installed once in the file (carrier.js: root shared plugin data crun / crunv, as the runtime is),
// so each X.run.js the courier types is about 300 B instead of 2.7 KB. H: the image hash, K: the script's key.
const RUN_BODY = `const F=figma,CP='${CARRIER_PAGE}',T=Date.now();
const img=F.getImageByHash(H);if(!img)return{carrier:K,missing:'upload '+K+'.png with upload_assets first'};
const b=await img.getBytesAsync();let d=null;
for(let i=8;i+12<=b.length;){const L=(b[i]<<24|b[i+1]<<16|b[i+2]<<8|b[i+3])>>>0,t=String.fromCharCode(b[i+4],b[i+5],b[i+6],b[i+7]);if(t=='vdDa'){d=b.subarray(i+8,i+8+L);break}i+=12+L}
if(!d)return{carrier:K,missing:'no vdDa chunk in '+K+'.png'};
let s='';for(let k=0;k<d.length;){const c=d[k++];if(c<128)s+=String.fromCharCode(c);else if(c<224)s+=String.fromCharCode((c&31)<<6|d[k++]&63);else if(c<240)s+=String.fromCharCode((c&15)<<12|(d[k++]&63)<<6|d[k++]&63);else{const u=((c&7)<<18|(d[k++]&63)<<12|(d[k++]&63)<<6|d[k++]&63)-65536;s+=String.fromCharCode(55296+(u>>10),56320+(u&1023))}}
const im=n=>n.type=='FRAME'&&Array.isArray(n.fills)&&n.fills.length==1&&n.fills[0].type=='IMAGE'&&n.fills[0].imageHash==H;
for(const p of new Set([F.root.children[0],F.currentPage])){await p.loadAsync();for(const n of[...p.children])if(im(n))n.remove()}
let r;try{r=await new(Object.getPrototypeOf(async function(){}).constructor)('figma',s)(F)}catch(e){return{carrier:K,error:String(e&&e.message||e).slice(0,500)}}
const j=JSON.stringify(r===undefined?null:r);if(j.length<=${INLINE})return r;
const u=[];for(let k=0;k<j.length;k++){let c=j.charCodeAt(k);if(c>=55296&&c<56320){c=65536+((c-55296)<<10)+(j.charCodeAt(++k)-56320)}if(c<128)u.push(c);else if(c<2048)u.push(192|c>>6,128|c&63);else if(c<65536)u.push(224|c>>12,128|c>>6&63,128|c&63);else u.push(240|c>>18,128|c>>12&63,128|c>>6&63,128|c&63)}
const C=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;C[n]=c>>>0}
const be=n=>[n>>>24&255,n>>>16&255,n>>>8&255,n&255],ch=(t,x)=>{const a=[...t].map(z=>z.charCodeAt(0)).concat(x);let c=-1;for(const z of a)c=C[(c^z)&255]^(c>>>8);return be(x.length).concat(a,be((c^-1)>>>0))};
const png=new Uint8Array([137,80,78,71,13,10,26,10,...ch('IHDR',[0,0,0,1,0,0,0,1,8,6,0,0,0]),...ch('vdRe',u),...ch('IDAT',[120,1,1,5,0,250,255,0,0,0,0,0,0,5,0,1]),...ch('IEND',[])]);
let pg=F.root.children.find(p=>p.name==CP);if(!pg){pg=F.createPage();pg.name=CP}else await pg.loadAsync();
// a carrier of the same key, or older than 30 minutes, was downloaded or abandoned
for(const n of[...pg.children]){const m=/^vd-result (\\S+) (\\d+)$/.exec(n.name);if(!m||m[1]==K||T-+m[2]>18e5)n.remove()}
const f=F.createFrame();pg.appendChild(f);f.name='vd-result '+K+' '+T;f.resize(1,1);f.fills=[{type:'IMAGE',imageHash:F.createImage(png).hash,scaleMode:'FILL'}];
return{carrier:K,node:f.id,bytes:j.length};
`;
export const CARRIER_VERSION = createHash('sha1').update(RUN_BODY).digest('hex').slice(0, 12);
const NS = 'vuongdesign';
// carrierInstallCode(): carrier.js, sent once per file with use_figma (directly, it cannot travel by carrier)
export const carrierInstallCode = () => `// vuong-design carrier runner (figma-carrier.mjs), installed once per file
figma.root.setSharedPluginData('${NS}','crun',${JSON.stringify(RUN_BODY)});figma.root.setSharedPluginData('${NS}','crunv','${CARRIER_VERSION}');
return{carrier:'installed',version:'${CARRIER_VERSION}'};
`;
// carriersCleanCode(prefix): carriers-clean.js, sent last: removes the carrier page (the result carriers left).
// With a prefix (a Figma source read: 'src-') only that run's `vd-result <prefix>...` frames go, so a figma.mjs build
// half way on the same file keeps its results; the page goes only when empty and not the only page.
export const carriersCleanCode = (prefix) => prefix == null ? `// vuong-design: remove the result carriers (figma-carrier.mjs)
const p=figma.root.children.find(p=>p.name=='${CARRIER_PAGE}');if(!p)return{carriers:0};await p.loadAsync();const n=p.children.length;
if(figma.root.children.length>1)p.remove();else for(const c of[...p.children])c.remove();return{carriers:n};
` : `// vuong-design: remove the source-read carriers (figma-carrier.mjs)
const p=figma.root.children.find(p=>p.name=='${CARRIER_PAGE}');if(!p)return{carriers:0,left:0,page:'none'};await p.loadAsync();
let n=0;for(const c of[...p.children])if(c.name.startsWith(${JSON.stringify('vd-result ' + prefix)})){c.remove();n++}
const l=p.children.length,g=!l&&figma.root.children.length>1;if(g)p.remove();return{carriers:n,left:l,page:g?'removed':'kept'};
`;
// runnerCode(hash, key): X.run.js, the use_figma code that runs the carried script (README "Figma carrier")
export function runnerCode(hash, key) {
  return `// vuong-design carrier: runs ${key}.js from ${key}.png
const H='${hash}',K=${JSON.stringify(key)},g=k=>figma.root.getSharedPluginData('${NS}',k);
if(g('crunv')!='${CARRIER_VERSION}')return{carrier:K,install:'send carrier.js with use_figma first'};
return await new(Object.getPrototypeOf(async()=>{}).constructor)('figma','H','K',g('crun'))(figma,H,K);
`;
}

// writeScript(path, code): X.js as before, plus X.png (the script carried) and X.run.js (its runner)
export function writeScript(path, code) {
  writeFileSync(path, code);
  const png = carryPng(code);
  writeFileSync(path.replace(/\.js$/, '.png'), png);
  writeFileSync(path.replace(/\.js$/, '.run.js'), runnerCode(sha1(png), path.replace(/^.*[\\/]/, '').replace(/\.js$/, '')));
}

// readResult(path): { res, text } of a result saved as JSON (use_figma output, bridge) or as the downloaded result PNG
export function readResult(path, what = 'result file') {
  if (!existsSync(path)) throw Object.assign(new Error(`${what} not found: ${path}`), { usage: true });
  const buf = readFileSync(path);
  let text;
  try { text = readCarried(buf); } catch (e) { throw Object.assign(new Error(`${path}: ${e.message}`), { usage: true }); }
  if (text == null) text = buf.toString('utf8');
  try { return { res: JSON.parse(text), text }; } catch (e) { throw Object.assign(new Error(`${path}: not valid JSON (${e.message})`), { usage: true }); }
}

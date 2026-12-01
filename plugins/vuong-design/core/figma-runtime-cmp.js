// vuong-design component runtime (plan 3b Task 6). Installed once like figma-runtime.js (shared plugin data rtc /
// rtcv); the loader of a batch that uses components (D.K or D.cm) inserts it into the screen runtime before the
// screen loop and patches three calls there (figma.mjs CMP_PATCHES): mk() hands a node with `i` to XI, screen()
// passes a built root through CV, and PO runs after the loop. So it shares the runtime's scope (mk, txt, read,
// screen, S ...). Marks it reads: figma-cmp.mjs header. README "Figma components".
// XM: K name -> component (plugin data cmp), from the components page, then the ones this batch builds.
// R110: a frame (screen root or variant) a component rebuild changed while it was unedited (swp: when) is not edited
// for 30 minutes: real Figma lays swapped instances out after the rebuild signed the frame again (2026-11-29)
const rok=t=>{const m=+gd(t,'swp');return m>0&&Date.now()-m<18e5},
// R122 (place(), CMP_PATCHES): a late layer stretched on an axis (constraint LR / TB: a state overlay) is sized to its
// parent as Figma laid it out, less the insets the browser gave it, before STRETCH fixes them. Sized at its encoded
// width it kept Figma's extra width as an inset (real Figma 2026-11-30: btn pressed 128.22 in a 129 hug root, the
// right 0.78 px of the border left uncovered)
XV=(n,e,p)=>{const a=e&&e.a,q=a&&n.type!='TEXT'&&(S.reg.find(r=>r[1]==p)||[])[2];
if(q&&(a[2]=='LR'||a[3]=='TB'))n.resize(Math.max(a[2]=='LR'?p.width-q.w+e.w:n.width,.01),Math.max(a[3]=='TB'?p.height-q.h+e.h:n.height,.01))},
XM=new Map,XC=[],XO=[],XA=['Horizontal','Vertical'],
XN=async()=>{const p=F.root.children.find(p=>p.name==(D.cp||'Components'));if(p){await p.loadAsync();for(const n of p.findAll(n=>n.type=='COMPONENT'&&gd(n,'cmp')))XM.set(gd(n,'cmp'),n)}},
XG=async i=>{const c=XM.get(D.K[i]);if(!c)throw Error('component missing in the file: '+D.K[i]);return c},
// property names -> the instance's keys ('<name>#<id>'); INSTANCE_SWAP values are K indices of icon components. A swap
// to the component the instance shows already is left out: real Figma (2026-11-29) drops the nested icon's size variables
XP=async(n,p)=>{const r={},cp=n.componentProperties;for(const k in p){const q=Object.keys(cp).find(x=>x.split('#')[0]==k);if(!q)throw Error('no property '+k);const v=typeof p[k]=='number'?(await XG(p[k])).id:p[k];if(!(typeof p[k]=='number'&&cp[q].value==v))r[q]=v}return r},
// a TEXT property writes characters: the fonts of the instance's texts must be loaded first
XL=async n=>{for(const t of n.findAll(x=>x.type=='TEXT'))for(const f of t.characters.length?t.getRangeAllFontNames(0,t.characters.length):[t.fontName]){const u=f.family+' '+f.style;if(f!=MX&&!LD.has(u)){await F.loadFontAsync(f);LD.add(u)}}},
// sizing as mk sets it: FILL only in an auto-layout parent (not absolute), HUG only with auto layout or on text
XZ=(n,e,al,T)=>{const s=e.s||'XX',ia=al&&!e.a;if(ia||e.l)XA.forEach((f,i)=>{const m=SZ[s[i]],k='layoutSizing'+f;if(!(m=='FILL'&&!ia)&&!(m=='HUG'&&!e.l&&!T)&&n[k]!=m)n[k]=m})},
// an instance (or a nested one, ex): its own size and placement on a new one, then what differs from its encoding
XI=async(e,par,sc,ex)=>{const o=e.o;let n=ex;
try{const M=await XG(e.i);
if(!n){n=M.createInstance();if(par)par.appendChild(n)}else if(await n.getMainComponentAsync()!=M)n.swapComponent(M);
if(e.p){if(Object.values(e.p).some(x=>typeof x=='string'))await XL(n);const r=await XP(n,e.p);if(Object.keys(r)[0])n.setProperties(r)}
pd(n,'id',o);
await XF(n,e,o,!ex);
if(!ex){const s=e.s||'XX',v=e.v||{};n.resize(Math.max(e.w,.01),Math.max(e.h,.01));XZ(n,e,isAL(par),0);if(e.mn!=U)n.minWidth=e.mn;if(e.mx!=U)n.maxWidth=e.mx;
if(s[0]=='X')bn(o,'w',v.w,n,'width');if(s[1]=='X')bn(o,'h',v.h,n,'height');if(e.a||e.tf)S.late.push([n,e,par])}
S.reg.push([o,n,e])
}catch(x){fail(o,x);skip(e);try{!ex&&n&&n.remove()}catch(y){}return}
await XS(n,e,sc);return n},
// the children of an instance layer: k[i] is the layer at j (else i); a nested occurrence is an instance itself
XS=async(n,e,sc)=>{const c=n.children||[];
for(const[i,k]of(e.k||[]).entries()){const x=c[k.j!=U?k.j:i];
if(!x){fail(k.o,'no layer '+(k.j!=U?k.j:i)+' in the instance');skip(k);continue}
if(k.i!=U){await XI(k,n,sc,x);continue}
try{pd(x,'id',k.o);await XF(x,k,k.o);S.reg.push([k.o,x,k])}catch(z){fail(k.o,z);skip(k);continue}
await XS(x,k,sc)}
if(e.bd&&e.bd.o){const id=e.o+'#stroke',w=c[c.length-1];if(w){pd(w,'id',id);S.reg.push([id,w,e,1])}else fail(id,'no stroke layer')}},
// sets on a layer of an instance only what differs from its encoding e (each set is an override); top: the instance
// root, whose size and sizing XI sets
XF=async(n,e,o,top)=>{const T=n.type=='TEXT',gl=!!(e.ic&&e.ic.g!=U),d=read(n,e)||{},v=e.v||{},l=e.l,p=n.parent,q=(k,w)=>{if(J(n[k])!=J(w))n[k]=w};
if(T){if(d.text||d.runs)await txt(n,e);
const L=n.lineHeight;if(L!=MX&&(e.lh!=U?L.unit!='PIXELS'||r2(L.value)!=e.lh:L.unit!='AUTO'))n.lineHeight=e.lh!=U?px(e.lh):{unit:'AUTO'};
const A=n.letterSpacing;if(A!=MX&&r2(A.value||0)!=(e.ls||0))n.letterSpacing=px(e.ls||0);
q('textAutoResize',gl||e.ar=='N'?'NONE':e.ar=='H'?'HEIGHT':'WIDTH_AND_HEIGHT');if(!gl)q('textAlignHorizontal',TA[e.ta]||'LEFT')}
else{const rv=d.vars;if(d.fills||rv){const fl=[],im=e.im;if(e.bg!=U)fl.push(bp(o,'bg',v.bg,PC(e.bg)));for(const g of e.gr||[])fl.push(grad(g,e));
if(im){const m=/^data:[^,]*;base64,(.*)$/.exec(D.M[im.m]);if(m)fl.push({type:'IMAGE',imageHash:F.createImage(F.base64Decode(m[1])).hash,scaleMode:/contain|scale-down/.test(im.f)?'FIT':'FILL'})}
n.fills=fl}
if(d.strokes||rv&&e.bd){if(e.bd&&!e.bd.o)stroke(n,e,o);else n.strokes=[]}
if(d.radius){if(e.rd==U)n.cornerRadius=0;else radius(n,e,o)}
// other variables than the encoding's (a nested main binds its own): each field to the encoded one, or unbound
if(rv)for(const k in VF){const f=VF[k];if(/^(fills|strokes|vf|vs|width|height)$/.test(f))continue;if(v[k]!=U)bn(o,k,v[k],n,f);else if(BA(n.boundVariables||{},f))try{n.setBoundVariable(f,null)}catch(z){ub(o,k,'',BF)}}
if(d.es&&e.es!=U)await sty(o,'es',e.es,id=>n.setEffectStyleIdAsync(id));
if(e.es==U){const ef=(e.sh||[]).map(([c,x,y,b,s,i])=>({type:i?'INNER_SHADOW':'DROP_SHADOW',color:ra(D.C[c]),offset:{x,y},radius:b,spread:s,visible:true,blendMode:'NORMAL'})),
k=f=>J((f||[]).map(z=>[z.type,HX(z.color)+x2(z.color.a),z.offset.x,z.offset.y,z.radius,z.spread||0]));if(k(ef)!=k(n.effects))n.effects=ef}
if(!!n.clipsContent!=!!e.cl)n.clipsContent=!!e.cl;
if(l&&n.layoutMode!='NONE'){const P=l.p||[0,0,0,0];['paddingTop','paddingRight','paddingBottom','paddingLeft'].forEach((k,i)=>q(k,P[i]));
if(!l.sb)q('itemSpacing',l.g||0);q('primaryAxisAlignItems',l.sb?'SPACE_BETWEEN':AX[l.pa]||'MIN');q('counterAxisAlignItems',AX[l.ca]||'MIN');
q('layoutWrap',l.wr?'WRAP':'NO_WRAP');if(l.wr)q('counterAxisSpacing',l.cg||0)}
// an icon bound to INSTANCE_SWAP or with an icon override: its colours as its own svg draws them
if(e.rc&&e.ic&&e.ic.i!=U){const t=F.createNodeFromSvg(svg(e));try{const a=t.findAll(()=>1),b=n.findAll(()=>1),B={fills:gv(o,'vf',v.vf),strokes:gv(o,'vs',v.vs)},Q={fills:e.ic.f,strokes:e.ic.s};
// colours and the colour variables (vf / vs, bound as mk binds them) of each vector, and its stroke weight: an instance
// resized from its icon component keeps the main's weight (real Figma 2026-11-29), the svg drawn at e's size has the right one (R105)
const Y=ps=>J([pl(ps),ps==MX?0:(ps||[]).map(z=>BC(z)&&BC(z).id)]);
if(a.length==b.length)a.forEach((y,i)=>{const W=y.strokeWeight;if(typeof W=='number'&&typeof b[i].strokeWeight=='number'&&Math.abs(W-b[i].strokeWeight)>.01)b[i].strokeWeight=W;for(const k of['fills','strokes'])if(Array.isArray(y[k])&&Array.isArray(b[i][k])){let w=y[k];if(B[k]&&Q[k]!=U&&Q[k]!=-1)w=w.map(z=>z.type=='SOLID'&&HX(z.color)==D.C[Q[k]].slice(0,7).toLowerCase()?bv(o,k=='fills'?'vf':'vs',B[k],z):z);if(Y(w)!=Y(b[i][k]))b[i][k]=w}});
else ub(o,'rc','','icon layers differ')}finally{t.remove()}}}
if(d.op)n.opacity=e.op!=U?e.op:1;
if(!top&&p)XZ(n,e,!!p.layoutMode&&p.layoutMode!='NONE',T)},
// readback (CMP_PATCHES): an instance (i) or an icon an INSTANCE_SWAP value sets (mi) whose main component is not the
// encoded one reads back d.mc = the main's cmp key ('' when it has none); mainComponent itself is not readable with
// documentAccess dynamic-page
XK=async(n,e,d)=>{const x=e.i!=U?e.i:e.mi;if(x!=U&&n.type=='INSTANCE'){const m=await n.getMainComponentAsync(),k=m?gd(m,'cmp'):'';if(k!=D.K[x])(d=d||{}).mc=k}return d},
// component batch (D.cm): a built template root becomes a component (CV); once the last variant of a name is built
// (a component's variants are consecutive; too many for one call go in parts, D.cs), placed and read back (R121) (XLP: screen() names the root
// after its screen key first, a name that breaks a set) they form a set and the set (or the component) gets its
// properties (XD), before a later component uses it; after the loop (PO) the components of an
// earlier build of the same names hand their instances to the new ones and go
// D.cs[name] = { p, k }: a name split over batches (figma-encode.mjs planBatches). Part 0 forms the set and marks it
// with a token of this build (set plugin data cmpb, root plugin data cs:<name>); a later part adds its variants to the
// set with that token (XB) and gives them the properties the set has. Without the set (part 0 not sent, failed, or
// kept as edited) a later part reports an error and its variants stay single components (the next build replaces them)
XR={},XE=[],XF2=new Set,XLP=[0],XB={},
CV=async(n,sc)=>{const c=sc.cm;XLP[0]=0;if(!c||!n)return n;const m=F.createComponentFromNode(n),k=D.K[c.k],L=D.screens,i=L.indexOf(sc);
pd(m,'id',sc.T.o);pd(m,'screen',sc.screen);pd(m,'file',sc.file);pd(m,'cmp',k);
for(const r of S.reg)if(r[1]==n)r[1]=m;for(const l of S.late)if(l[2]==n)l[2]=m;
XM.set(k,m);XC.push([m,sc]);if(!L[i+1]||L[i+1].cm.n!=c.n)XLP[0]=c.n;return m},
XD=async nm=>{const L=XC.filter(x=>x[1].cm.n==nm);let o=L[0][0];XF2.add(nm);
for(const[m,sc]of L){const e=sc.T,s=e.s||'XX';m.name=sc.cm.v||nm;if(e.l)XA.forEach((f,i)=>{if(s[i]=='H')m['layoutSizing'+f]='HUG'})}
try{const c=(D.cs||{})[nm];
if(c&&c.p){o=XB[nm]&&pg.findAll(n=>n.type=='COMPONENT_SET'&&gd(n,'cmp')==nm&&gd(n,'cmpb')==XB[nm])[0];if(!o)throw Error('the set '+nm+' of an earlier part of this build is missing: send the cmp batches in order');for(const[m]of L)o.appendChild(m)}
else if(L[0][1].cm.v){o=F.combineAsVariants(L.map(x=>x[0]),pg);o.name=nm;pd(o,'cmp',nm);if(c){const t=Date.now()+'.'+Math.random().toString(36).slice(2);pd(o,'cmpb',t);pd(F.root,'cs:'+nm,t)}}
const P=L[0][1].cm.p||{};
// a layer can take several properties (an icon: visible and mainComponent): assigning the references replaces them all
// (real Figma 2026-11-29), so each property adds its field to the ones already there (R104)
for(const k in P){const[t,d]=P[k],q=(c&&c.p&&Object.keys(o.componentPropertyDefinitions).find(x=>x.split('#')[0]==k))||o.addComponentProperty(k,t,t=='INSTANCE_SWAP'?(await XG(d)).id:d),f={TEXT:'characters',BOOLEAN:'visible',INSTANCE_SWAP:'mainComponent'}[t];
for(const[m,sc]of L){const b=(sc.cm.b||{})[k];if(b==U)continue;const id=b?sc.T.o+'.'+b:sc.T.o,x=b?m.findAll(y=>gd(y,'id')==id)[0]:m;if(!x)throw Error('no node '+id+' for property '+k);x.componentPropertyReferences={...x.componentPropertyReferences,[f]:q}}}
XR[nm]=o.id}catch(z){XE.push({o:nm,msg:String(z&&z.message||z).slice(0,200)})}},
PO=async()=>{if(!D.cm)return;
// a set whose last variant failed: its built variants still form it
for(const[,sc]of XC)if(!XF2.has(sc.cm.n))await XD(sc.cm.n);
// screen() names a built root after its screen key: a variant takes its axis=value name back
for(const[m,sc]of XC)m.name=sc.cm.v||sc.cm.n;
// an old component replaced by this build hands its instances over and goes (kept while some stay); one this build
// failed to replace stays as it is
// R92: the swap is this build's own change, not a hand edit: the outermost node with a sig above a swapped instance (a
// screen root, or a variant of a component another batch built) that was unedited before every swap gets its sig again
// after them; an edited one keeps its old sig (still edited)
// R98: a swap inside a main component rebuilds its instances' sublayers (the nested instances found before are gone):
// each old component's instances are asked for again right before its swaps, and a removed one is skipped
const XW=[],XS=new Map,XT=n=>{let r=null;for(let p=n.parent;p&&p.type!='PAGE';p=p.parent)if(gd(p,'sig'))r=p;return r};
for(const o of XO)if(o.type=='COMPONENT'){const w=XM.get(gd(o,'cmp'));if(!w||w==o)continue;XW.push([o,w]);for(const i of await o.getInstancesAsync()){const r=XT(i);if(r&&!XS.has(r)){const g=gd(r,'sig');XS.set(r,g==sig(r)||g==sig(r,1)||rok(r))}}}
let sw=0,kept=0;for(const[o,w]of XW)for(const i of await o.getInstancesAsync())if(!i.removed){i.swapComponent(w);sw++}
for(const o of XO)if(o.type=='COMPONENT'&&!o.removed){const w=XM.get(gd(o,'cmp'));if(!w||w==o)continue;if((await o.getInstancesAsync()).length)kept++;else o.remove()}
// R110: real Figma lays the swapped instances out later: the frame is also marked (swp), so the next batches do not
// read the late layout as a hand edit (figma-runtime.js rok)
if(sw)await new Promise(r=>setTimeout(r,0));
for(const[r,ok]of XS)if(ok&&!r.removed){pd(r,'sig',sig(r));pd(r,'swp',''+Date.now())}
// layout: one row per component, the icons share one; a set holds its variants in one row (24 apart and in); rows 64
// apart, below what is left on the page (other batches' components, old ones still used)
{const R=new Map;for(const[m,sc]of XC){const o=m.parent&&m.parent.type=='COMPONENT_SET'?m.parent:m,g=sc.cm.n.startsWith('icon/')?'icon/':sc.cm.n,r=R.get(g)||[];if(r.indexOf(o)<0)r.push(o);R.set(g,r)}
const own=new Set([...R.values()].flat());for(const o of own)if(o.type=='COMPONENT_SET'){let x=24,h=0;for(const v of o.children){v.x=x;v.y=24;x+=v.width+24;h=Math.max(h,v.height)}o.resize(x,h+48)}
let y=pg.children.filter(c=>!own.has(c)).reduce((m,c)=>Math.max(m,c.y+c.height+64),0);
for(const r of R.values()){let x=0,h=0;for(const o of r){o.x=x;o.y=y;x+=o.width+40;h=Math.max(h,o.height)}y+=h+64}}
// R115: an instance layer of a main component can lose its bound size on the way (real Figma 2026-11-29: the icon of the
// one variant whose icon is the INSTANCE_SWAP default read unbound, as an instance swapped to its own icon does, R102):
// each icon instance of a variant whose encoding binds a size is bound again when it is not
for(const[m,sc]of XC){const W=e=>{if(e.t=='V'&&e.i!=U&&e.v){const n=m.findAll(y=>gd(y,'id')==e.o)[0],s=e.s||'XX',b=n&&n.type=='INSTANCE'?n.boundVariables||{}:null;
if(b){if(s[0]=='X'&&e.v.w!=U&&!b.width)bn(e.o,'w',e.v.w,n,'width');if(s[1]=='X'&&e.v.h!=U&&!b.height)bn(e.o,'h',e.v.h,n,'height')}}(e.k||[]).forEach(W)};if(!m.removed)W(sc.T)}
// signatures once the sets, properties and swaps are done (they move and size the variants)
// R123: fin = the variant root as it is left (sizing and size per axis): the readback is taken before the set forms
for(const[m,sc]of XC){pd(m,'sig',sig(m));const r=out.screens.find(x=>x.screen==sc.screen);if(r){r.sig=gd(m,'sig');if(!m.removed)r.fin=[m.layoutSizingHorizontal,m.layoutSizingVertical,r2(m.width),r2(m.height)]}}
for(const o of XO)if(o.type=='COMPONENT_SET'&&!o.removed&&!(o.children||[]).length)o.remove();
out.cm={sets:XR,swapped:sw,oldKept:kept,errors:XE}};
if(D.K||D.cm)await XN();
// an earlier build of the components this batch builds (other batches' stay out): out of screen()'s frame lookup (PO
// replaces them). A component edited by hand (sig, as a screen frame's) keeps its whole name (every variant, the set):
// its variants are not built, each reports edited with the old root, its instances keep it; D.force 'cmp:<name>'
// rebuilds it. A variant the kept name lacks is not built (an error).
// A split name: every part checks the variants of all its parts (k) for edits; the set of this build's part 0 (XB) and
// its variants are not old
if(D.cm){const KN={},E=new Set,FO=D.force||[],CS=D.cs||{};for(const sc of D.screens)KN[D.K[sc.cm.k]]=sc.cm.n;
for(const nm in CS){for(const k of CS[nm].k)KN[k]=nm;if(CS[nm].p)XB[nm]=gd(F.root,'cs:'+nm);else pd(F.root,'cs:'+nm,'')}const NS=new Set(Object.values(KN));
const XQ=n=>{const s=n.type=='COMPONENT_SET'?n:n.parent&&n.parent.type=='COMPONENT_SET'?n.parent:null,b=s&&XB[gd(s,'cmp')];return !!b&&gd(s,'cmpb')==b};
const L=pg.findAll(n=>(n.type=='COMPONENT'||n.type=='COMPONENT_SET')&&gd(n,'cmp')).filter(n=>(n.type=='COMPONENT'?KN[gd(n,'cmp')]!=U:NS.has(gd(n,'cmp')))&&!XQ(n));
for(const n of L){const g=gd(n,'sig'),nm=KN[gd(n,'cmp')];if(n.type=='COMPONENT'&&g&&g!=sig(n)&&g!=sig(n,1)&&!rok(n)&&FO.indexOf('cmp:'+nm)<0)E.add(nm)}
for(const n of L)if(!E.has(n.type=='COMPONENT'?KN[gd(n,'cmp')]:gd(n,'cmp'))){XO.push(n);pd(n,'screen','')}
D.screens=D.screens.filter(sc=>{const nm=sc.cm.n;if(!E.has(nm))return 1;const m=XM.get(D.K[sc.cm.k]);
out.screens.push(m?{screen:sc.screen,root:m.id,edited:true,sig:gd(m,'sig')}:{screen:sc.screen,fontMissing:[],errors:[{o:sc.T.o,msg:'not built: component '+nm+' was edited by hand and is kept (--force cmp:'+nm+' rebuilds it)'}]})})}

// Screens page layout (figma.mjs plan: the `layout` job after the screen batches). The runtime places a new screen
// frame to the right of everything on the page, so a file ends as one long row. This job moves the screen frames
// (never rebuilds them) into Figma sections: one area per platform (Mobile above, Desktop below), and in it one
// section per module, a row of its screens in the page's order.
//
// screenGroup(id, W) -> { area: 'Mobile' | 'Desktop', group }
//   group: the screen code up to its first '-' (AUTH-01-M -> AUTH; a code without '-' is its own group).
//   area: a code ending in -M / -D (case-insensitive) says it; else the width at A (W[0]) below 768 px is Mobile.
// layoutPlan(screens [{ screen, W }]) -> [[area, [[group, [screen ...]] ...]] ...]: areas Mobile then Desktop, groups
//   and screens in the order they come (the HTML order); an empty area is left out.
// layoutCode(screens, { page, file }) -> the use_figma code. It finds each screen's frame by plugin data (screen, file)
//   on the page or in a section, and the sections it made before by plugin data `sec` (a:<area>, g:<area>/<group>), so
//   a section renamed or moved by hand is reused. A screen frame not built yet is listed in `missing` (a module or area
//   with none built gets no section); frames of other screens, other files or made by hand stay where they are. A
//   section of this job left empty goes.
//   Result { layout: 1, moved, missing: [screen], sections } (moved: frames placed, whether they moved or not).
// A frame's position is no part of its signature (figma-runtime.js sig), so the move is not a hand edit; a screen
// built again later stays in its section (figma-runtime.js screen()).
import { jsLiteral } from './figma-encode.mjs';
const NS = 'vuongdesign'; // shared plugin data namespace, as figma.mjs / figma-ids.mjs

export const MOBILE_MAX = 768;
export const LAYOUT = { gap: 80, pad: 80, title: 120, groupGap: 160, areaGap: 400 };

export function screenGroup(id, W) {
  const s = String(id);
  const m = /-([MD])$/i.exec(s);
  const area = m ? (m[1].toUpperCase() === 'M' ? 'Mobile' : 'Desktop') : (W && W[0] < MOBILE_MAX ? 'Mobile' : 'Desktop');
  const i = s.indexOf('-');
  return { area, group: i > 0 ? s.slice(0, i) : s };
}

export function layoutPlan(screens) {
  const areas = new Map([['Mobile', new Map()], ['Desktop', new Map()]]);
  for (const { screen, W } of screens) {
    const { area, group } = screenGroup(screen, W);
    const g = areas.get(area);
    if (!g.has(group)) g.set(group, []);
    g.get(group).push(String(screen));
  }
  return [...areas].filter(([, g]) => g.size).map(([a, g]) => [a, [...g]]);
}

export function layoutCode(screens, { page = 'Screens', file } = {}) {
  const D = { pg: page, file, a: layoutPlan(screens), L: LAYOUT };
  return `const D=${jsLiteral(D)};
const gd=(n,k)=>n.getSharedPluginData('${NS}',k),pd=(n,k,v)=>n.setSharedPluginData('${NS}',k,v),L=D.L;
const pg=figma.root.children.find(p=>p.name==D.pg);if(!pg)return{layout:1,moved:0,missing:D.a.flatMap(a=>a[1].flatMap(g=>g[1])),sections:0,error:'no page '+D.pg};
await pg.loadAsync();
const walk=p=>p.children.flatMap(c=>c.type=='SECTION'?[c,...walk(c)]:[c]),all=walk(pg),fr=new Map;
for(const n of all)if(n.type!='SECTION'&&gd(n,'file')==D.file){const s=gd(n,'screen');if(s&&!fr.has(s))fr.set(s,n)}
const keys=new Set,sec=(par,k,name)=>{keys.add(k);let s=all.find(n=>n.type=='SECTION'&&gd(n,'sec')==k);if(!s){s=figma.createSection();s.name=name;pd(s,'sec',k)}if(s.parent!=par)par.appendChild(s);return s};
let ay=0,moved=0;const missing=[];
for(const[area,G]of D.a){const groups=G.filter(([,c])=>c.some(x=>fr.has(x)));for(const[,c]of G)if(!c.some(x=>fr.has(x)))missing.push(...c);if(!groups.length)continue;
const A=sec(pg,'a:'+area,area);let gy=L.title,aw=0;
for(const[g,codes]of groups){const S=sec(A,'g:'+area+'/'+g,g);let x=L.pad,h=0;
for(const c of codes){const f=fr.get(c);if(!f){missing.push(c);continue}if(f.parent!=S)S.appendChild(f);f.x=x;f.y=L.title;x+=f.width+L.gap;h=Math.max(h,f.height);moved++}
S.x=L.pad;S.y=gy;S.resizeWithoutConstraints(Math.max(x-L.gap+L.pad,L.pad*4),L.title+h+L.pad);gy+=S.height+L.groupGap;aw=Math.max(aw,S.width)}
A.x=0;A.y=ay;A.resizeWithoutConstraints(aw+2*L.pad,gy-L.groupGap+L.pad);ay+=A.height+L.areaGap}
for(const n of walk(pg).reverse())if(n.type=='SECTION'&&gd(n,'sec')&&!keys.has(gd(n,'sec'))&&!n.children.length)n.remove();
return{layout:1,moved,missing,sections:keys.size};
`;
}

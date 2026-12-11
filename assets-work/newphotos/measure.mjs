// Re-measures the 8 model photos after they were replaced (Nov 2026): size, garment mask, torso frame estimate.
//   node assets-work/newphotos/measure.mjs
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const FILES = [["FITTED","WHITE","front","TGFM White"],["FITTED","WHITE","back","TGFM White Back"],["FITTED","BLACK","front","TGFM Black"],["FITTED","BLACK","back","TGFM Black Back"],
["OVERSIZED","WHITE","front","Oversized White"],["OVERSIZED","WHITE","back","Oversized White Back"],["OVERSIZED","BLACK","front","Oversized Black"],["OVERSIZED","BLACK","back","Oversized Black Back"]];
const out = {};
for (const [product,color,side,name] of FILES) {
  const { data, info } = await sharp(path.join(root,"public/images",name+".png")).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const W=info.width,H=info.height,white=color==="WHITE";
  const mask=new Uint8Array(W*H); let transparent=0;
  for(let i=0;i<W*H;i++){const r=data[i*4],g=data[i*4+1],b=data[i*4+2],a=data[i*4+3]; if(a<250){transparent++;continue;} const l=.299*r+.587*g+.114*b,ch=Math.max(r,g,b)-Math.min(r,g,b),blue=b>r+10; mask[i]=white?(l>110&&ch<26&&!blue?1:0):(l<62&&ch<24&&!blue?1:0);}
  const ext=(y,x0=0,x1=W)=>{let mn=W,mx=-1,n=0;for(let x=x0;x<x1;x++)if(mask[y*W+x]){n++;if(x<mn)mn=x;if(x>mx)mx=x;}return {mn,mx,n};};
  // rows per 2% of H
  const rows=[];for(let p=0.2;p<=0.95;p+=0.025){const y=Math.round(p*H);const e=ext(y);rows.push([+p.toFixed(3),e.n,e.mn,e.mx]);}
  out[`${product}_${color}_${side}`]={size:`${W}x${H}`,transparentPct:+(transparent/(W*H)*100).toFixed(1),rows};
  console.log(`${product} ${color} ${side} ${W}x${H} transparent ${(transparent/(W*H)*100).toFixed(1)}%`);
  console.log(rows.map(r=>`${r[0]}:${(r[1]/W).toFixed(2)}[${(r[2]/W).toFixed(2)}-${(r[3]/W).toFixed(2)}]`).join(" "));
}
fs.writeFileSync(path.join(root,"assets-work/newphotos/measure.json"),JSON.stringify(out,null,1));

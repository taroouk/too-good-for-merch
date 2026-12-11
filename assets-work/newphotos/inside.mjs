import sharp from "sharp"; import path from "node:path";
const root="/Volumes/F/Development/TGFM Project/too-good-for-merch";
import { createRequire } from "node:module"; const req=createRequire(root+"/package.json"); const pc=req(root+"/.render-test-build/placement-config.js");
for (const [product,color,name] of [["FITTED","WHITE","TGFM White Back"],["FITTED","BLACK","TGFM Black Back"],["OVERSIZED","WHITE","Oversized White Back"],["OVERSIZED","BLACK","Oversized Black Back"]]) {
  const {data,info}=await sharp(path.join(root,"public/images",name+".png")).ensureAlpha().raw().toBuffer({resolveWithObject:true}); const W=info.width,H=info.height,white=color==="WHITE";
  const box=pc.getPlacementBox(product,color,"FULL_BACK"); const x0=Math.round(box.xPct*W),y0=Math.round(box.yPct*H),w=Math.round(box.widthPct*W),h=Math.round(w*pc.getPlacementFrameAspect("FULL_BACK"));
  let out=0,tot=0; const rows=[]; const cols=[];
  for(let y=y0;y<y0+h;y++){let ro=0;for(let x=x0;x<x0+w;x++){const i=(y*W+x)*4;const r=data[i],g=data[i+1],b=data[i+2],a=data[i+3];const l=.299*r+.587*g+.114*b,ch=Math.max(r,g,b)-Math.min(r,g,b),blue=b>r+10;const m=a>=250&&(white?(l>110&&ch<26&&!blue):(l<62&&ch<24&&!blue));tot++;if(!m){out++;ro++;}}rows.push(ro);}
  const bandTop=rows.slice(0,Math.round(h*.2)).reduce((a,b)=>a+b,0), bandBot=rows.slice(-Math.round(h*.2)).reduce((a,b)=>a+b,0);
  console.log(product,color,"box",JSON.stringify(box),"px",x0,y0,w,h,"outside%",(out/tot*100).toFixed(1),"top20%rows out",bandTop,"bottom20% out",bandBot);
}

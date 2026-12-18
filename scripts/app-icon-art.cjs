const fs = require('node:fs');
const zlib = require('node:zlib');
function crc(buffer){let c=~0;for(const b of buffer){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return(c^~0)>>>0}
function chunk(name,data){const n=Buffer.from(name),out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length,0);n.copy(out,4);data.copy(out,8);out.writeUInt32BE(crc(out.subarray(4,8+data.length)),8+data.length);return out}
function contains(x,y,points){let inside=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const a=points[i],b=points[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside}return inside}
function render(file,size,bg,fg,disc=false){const rowBytes=size*4+1,raw=Buffer.alloc(rowBytes*size),cx=size/2,cy=size/2,points=[];for(let i=0;i<8;i++){const radius=i%2?size*.105:size*.27,angle=-Math.PI/2+i*Math.PI/4;points.push([cx+Math.cos(angle)*radius,cy+Math.sin(angle)*radius])}for(let y=0;y<size;y++){const row=y*rowBytes;for(let x=0;x<size;x++){let color=bg;if(disc&&Math.hypot(x-cx,y-cy)<size*.34)color=[198,164,108,255];if(contains(x+.5,y+.5,points)||(!disc&&((Math.hypot(x-cx-size*.18,y-cy+size*.16)<size*.025)||(Math.hypot(x-cx+size*.19,y-cy-size*.12)<size*.017))))color=fg;const p=row+1+x*4;raw[p]=color[0];raw[p+1]=color[1];raw[p+2]=color[2];raw[p+3]=color[3]}}
  const header=Buffer.alloc(13);header.writeUInt32BE(size,0);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;
  fs.writeFileSync(file,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]));}
fs.mkdirSync('assets',{recursive:true});
render('assets/icon.png',1024,[81,67,63,255],[255,253,248,255],true);
render('assets/adaptive-icon.png',1024,[0,0,0,0],[198,164,108,255]);
render('assets/splash-icon.png',512,[0,0,0,0],[198,164,108,255]);

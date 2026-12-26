// Run after vite build. Embed only the runtime assets, so this file works over file://.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const assets='dist/assets/';
const files=readdirSync(assets);
const bundle=pattern=>{
  const path=files.find(f=>pattern.test(f));
  if(!path)throw Error('Missing production bundle '+pattern);
  return path;
};
const encode=p=>readFileSync(assets+p).toString('base64');
const data={};
for(const dir of ['models','textures']){
  for(const name of readdirSync(assets+dir)){
    if(!/\.(glb|webp)$/.test(name)||['arjun.glb','lastlight-player.glb','station_character.glb','technician.glb','detective.glb'].includes(name))continue;
    data[dir+'/'+name]=encode(dir+'/'+name);
  }
}
for(const name of ['clue','relay','end','check0','check1','check2','check3','check4'])data['audio/dev-'+name+'.mp3']=encode('audio/dev-'+name+'.mp3');
const physics=bundle(/^rapier-.*\.js$/);
let js=readFileSync(assets+bundle(/^index-.*\.js$/),'utf8');
if(!js.includes('./'+physics))throw Error('Unexpected physics chunk');
js=js.replaceAll('./'+physics,'data:text/javascript;base64,'+encode(physics));
const css=readFileSync(assets+bundle(/^index-.*\.css$/),'utf8').replace(/url\(\.\/([\w.-]+\.(woff2?))\)/g,(_,p,ext)=>'url(data:font/'+ext+';base64,'+encode(p)+')');
const preload=`
(() => {
  const assets=${JSON.stringify(data)};
  const fetchExternal=window.fetch.bind(window);
  window.fetch=(request,opts)=>{
    const path=new URL(request.url||request,location.href).pathname.split('/assets/').at(-1);
    const item=assets[path];
    if(typeof item!=='string')return fetchExternal(request,opts);
    const raw=atob(item),bytes=new Uint8Array(raw.length);
    for(let i=0;i<bytes.length;i++)bytes[i]=raw.charCodeAt(i);
    const type=path.endsWith('.webp')?'image/webp':'model/gltf-binary';
    return Promise.resolve(new Response(bytes,{headers:{'Content-Type':type,'Content-Length':String(raw.length)}}));
  };
})();
`;
const notices=['LICENSE','Motion-Lab.txt','Motion-Lab-Notices.md','Three.txt','Meshoptimizer.md'].map(name=>readFileSync('public/licenses/stride/'+name,'utf8')).join('\n');
const sierra=['LICENSE','CREDITS.txt'].map(f=>readFileSync('public/licenses/sierra/'+f,'utf8')).join('\n');
const mocap=readFileSync("public/licenses/Rocketbox.md","utf8")+readFileSync('public/licenses/CMU-motion.txt','utf8');
const meadow=['CREDITS.txt','LICENSE','LICENSE-soil-studio.txt'].map(f=>readFileSync('public/licenses/soil-grass/'+f,'utf8')).join('\n');
const html=readFileSync('dist/index.html','utf8')
  .replace(/<script type="module"[^>]*><\/script>/,'')
  .replace(/<link rel="stylesheet"[^>]*>/,()=>'<style>'+css+'</style>')
  .replace('</body>',()=>'<!--\n'+notices+'\n'+sierra+'\n'+meadow+'\n'+mocap+'\n-->\n<script>'+preload+'</script><script type="module">'+js.replace(/<\/script/gi,'<\\/script')+'</script></body>');
writeFileSync('Last-Light-Station.html',html);
console.log('Embedded',Object.keys(data).length,'game assets in Last-Light-Station.html');

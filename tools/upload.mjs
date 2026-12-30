// Uploads dist/web to Cloudflare Pages and prints the manifest a deployment needs. JWT is the project's upload token.
// Publish in two deployments: old index.html with the old and new folders, then the new index.html with both.
// A hash covers the file's path, so reuse the old folder's hashes from live-manifest.json as they are.
import { readdirSync, readFileSync, writeFileSync } from "fs"; import { createHash } from "crypto"; import { extname } from "path";
const jwt=process.env.JWT, root="dist/web", api="https://api.cloudflare.com/client/v4/pages/assets/";
const T={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".wasm":"application/wasm",".txt":"text/plain",".md":"text/markdown",".toml":"text/plain",".sql":"text/plain"};
const files=readdirSync(root,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>{const p=`${f.parentPath}/${f.name}`,b=readFileSync(p);return{path:p.slice(root.length),b,type:T[extname(p)]??"application/octet-stream",hash:createHash("sha256").update(b).update(p).digest("hex").slice(0,32)}});
const post=async(what,body)=>{const r=await fetch(api+what,{method:"POST",headers:{authorization:`Bearer ${jwt}`,"content-type":"application/json"},body:JSON.stringify(body)});const t=await r.text();if(!r.ok)throw new Error(`${what} ${r.status} ${t.slice(0,300)}`);return JSON.parse(t).result};
const missing=new Set(await post("check-missing",{hashes:files.map(f=>f.hash)}));
const todo=files.filter(f=>missing.has(f.hash)).sort((a,b)=>b.b.length-a.b.length);
const item=f=>({key:f.hash,value:f.b.toString("base64"),metadata:{contentType:f.type},base64:true});
const big=todo.filter(f=>f.b.length>2e6), small=todo.filter(f=>f.b.length<=2e6);
await Promise.all([...big.map(f=>post("upload",[item(f)])), post("upload",small.map(item))]);
await post("upsert-hashes",{hashes:files.map(f=>f.hash)});
console.log(JSON.stringify(Object.fromEntries(files.map(f=>[f.path,f.hash]))));

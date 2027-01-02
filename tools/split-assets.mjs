// Keep base64 Pages uploads below the connector's 4 MiB request limit.
// Split the finished bytes, including any gzip framing, in the build directory.
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

export function splitAssets(root, limit = 3_000_000) {
  const parts = {};
  for (const file of readdirSync(root, {recursive:true, withFileTypes:true})) {
    if (!file.isFile() || !/\.(bin|wasm)$/.test(file.name)) continue;
    const src = join(file.parentPath, file.name);
    if (statSync(src).size <= limit) continue;
    const bytes = readFileSync(src);
    const key = "./"+relative(root,src);
    const names = parts[key] = [];
    for (let offset=0; offset<bytes.length; offset+=limit) {
      const name = key+"."+names.length+".bin";
      writeFileSync(join(root,name),bytes.subarray(offset,offset+limit),{flag:"wx"});
      names.push(name);
    }
    unlinkSync(src);
  }
  writeFileSync(join(root,"asset-parts.json"),JSON.stringify(parts));
}

if (import.meta.main) splitAssets("dist/web");

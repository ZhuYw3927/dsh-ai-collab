// One-shot repair for the BOM guard in scripts/check-ps1-bom.mjs.
// Windows PowerShell 5.1 reads BOM-less .ps1 files as ANSI (GBK on zh-CN), which
// mangles Chinese literals and can break parsing outright.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && /\.ps1$/i.test(entry.name)) out.push(full);
  }
  return out;
}

let fixed = 0;
for (const top of ['Project', '.ai']) {
  const abs = join(root, top);
  try {
    if (!statSync(abs).isDirectory()) continue;
  } catch {
    continue;
  }
  for (const file of walk(abs)) {
    const buf = readFileSync(file);
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) continue;
    writeFileSync(file, Buffer.concat([BOM, buf]));
    console.log(`已加 BOM: ${relative(root, file)}`);
    fixed += 1;
  }
}
console.log(fixed === 0 ? '所有 .ps1 已带 BOM' : `完成：修复 ${fixed} 个文件`);

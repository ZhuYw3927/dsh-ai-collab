// Guard: Windows PowerShell 5.1 decodes .ps1 files without a UTF-8 BOM using the
// ANSI code page (GBK on zh-CN). Chinese literals then turn into mojibake and can
// even break the parser, so every shipped script must start with EF BB BF.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const SCAN = ['Project', '.ai'];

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

/** @type {string[]} */
const missing = [];
let total = 0;
for (const top of SCAN) {
  const abs = join(root, top);
  let isDir = true;
  try {
    isDir = statSync(abs).isDirectory();
  } catch {
    continue; // .ai is not shipped in the npm tarball
  }
  if (!isDir) continue;
  for (const file of walk(abs)) {
    total += 1;
    const head = readFileSync(file).subarray(0, 3);
    if (!head.equals(BOM)) missing.push(relative(root, file).replace(/\\/g, '/'));
  }
}

if (missing.length > 0) {
  console.error(`缺少 UTF-8 BOM 的 PowerShell 脚本（${missing.length}/${total}）：`);
  for (const file of missing) console.error(`  - ${file}`);
  console.error('修复：node scripts/add-ps1-bom.mjs 或手动在首行前加 EF BB BF（PS 5.1 需要 BOM 才按 UTF-8 解码）');
  process.exit(1);
}
console.log(`UTF-8 BOM 检查通过：${total} 个 .ps1 均带 BOM`);

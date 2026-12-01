#!/usr/bin/env node
// Cài / kiểm tra PlayableConfig trong project Cocos Creator hoặc Unity (Luna).
//
//   npx github:Gaku20THCenturyboy/HtmlVariantsConfig            cài (tự nhận Cocos / Unity)
//   npx github:Gaku20THCenturyboy/HtmlVariantsConfig cocos      ép cài cho Cocos
//   npx github:Gaku20THCenturyboy/HtmlVariantsConfig unity      ép cài cho Unity
//   npx github:Gaku20THCenturyboy/HtmlVariantsConfig check      so bản đã cài với bản mới nhất
//   thêm --dry-run để chỉ in ra, không ghi file

'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const PKG_ROOT = path.join(__dirname, '..');
const CMD = 'npx github:Gaku20THCenturyboy/HtmlVariantsConfig';
const RAW_BASE = 'https://raw.githubusercontent.com/Gaku20THCenturyboy/HtmlVariantsConfig/main/';

const ENGINES = {
  cocos: { src: 'cocos/Playable', dest: 'assets/scripts/Playable', lib: 'PlayableConfig.ts', re: /VERSION\s*=\s*'([^']+)'/ },
  unity: { src: 'unity/Playable', dest: 'Assets/Scripts/Playable', lib: 'PlayableConfig.cs', re: /VERSION\s*=\s*"([^"]+)"/ },
};

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const pos = args.filter(a => !a.startsWith('--'));
const cmd = pos[0] || 'install';

function detect(dir) {
  // Đi ngược lên thư mục cha để chạy được cả từ thư mục con
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'ProjectSettings', 'ProjectVersion.txt')) && fs.existsSync(path.join(d, 'Assets')))
      return { engine: 'unity', root: d };
    const pj = path.join(d, 'package.json');
    if (fs.existsSync(path.join(d, 'assets'))) {
      let creator = false;
      try { creator = !!JSON.parse(fs.readFileSync(pj, 'utf8')).creator; } catch (e) { }
      if (creator || fs.existsSync(path.join(d, 'settings'))) return { engine: 'cocos', root: d };
    }
    if (path.dirname(d) === d) return null;
  }
}

function readVersion(engine, file) {
  if (!fs.existsSync(file)) return null;
  const m = fs.readFileSync(file, 'utf8').match(ENGINES[engine].re);
  return m ? m[1] : '0.0.0';
}
const installedVersion = (engine, root) => readVersion(engine, path.join(root, ENGINES[engine].dest, ENGINES[engine].lib));
const bundledVersion = engine => readVersion(engine, path.join(PKG_ROOT, ENGINES[engine].src, ENGINES[engine].lib));

function cmpVersion(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}

// Phiên bản mới nhất của engine = VERSION trong PlayableConfig trên GitHub (mỗi engine có số riêng)
function fetchLatest(engine) {
  const e = ENGINES[engine];
  return new Promise(resolve => {
    const req = https.get(RAW_BASE + e.src + '/' + e.lib, { timeout: 5000 }, res => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => { const m = body.match(e.re); resolve(m ? m[1] : null); });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

function resolveTarget() {
  const forced = ENGINES[cmd] ? cmd : null;
  const found = detect(process.cwd());
  if (forced) return { engine: forced, root: found && found.engine === forced ? found.root : process.cwd() };
  if (found) return found;
  console.error('✗ Không nhận ra project Cocos / Unity ở thư mục này.');
  console.error(`  Chạy lệnh ở thư mục gốc project, hoặc chỉ định: ${CMD} cocos | unity`);
  process.exit(1);
}

function install() {
  const { engine, root } = resolveTarget();
  const e = ENGINES[engine];
  const src = path.join(PKG_ROOT, e.src);
  const dest = path.join(root, e.dest);
  const old = installedVersion(engine, root);

  console.log(`${engine === 'cocos' ? 'Cocos Creator' : 'Unity (Luna)'} · ${root}`);
  console.log(`PlayableConfig ${old ? old + ' → ' : ''}${bundledVersion(engine)}${dryRun ? '  (dry-run, không ghi file)' : ''}`);
  if (!dryRun) fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const to = path.join(dest, name);
    const tag = fs.existsSync(to) ? 'ghi đè' : 'mới   ';
    if (!dryRun) fs.copyFileSync(path.join(src, name), to);
    console.log(`  ${tag}  ${path.relative(root, to).split(path.sep).join('/')}`);
  }
  console.log(dryRun ? 'Xong (dry-run).' : '✓ Xong. Quay lại editor để import, rồi commit thư mục Playable.');
}

async function check() {
  const found = detect(process.cwd());
  if (!found) {
    console.error('✗ Không nhận ra project Cocos / Unity ở thư mục này.');
    process.exit(1);
  }
  const cur = installedVersion(found.engine, found.root);
  const latest = (await fetchLatest(found.engine)) || bundledVersion(found.engine);
  if (!cur) {
    console.log(`PlayableConfig chưa được cài. Cài: ${CMD}`);
    process.exit(1);
  }
  if (cmpVersion(cur, latest) < 0) {
    console.log(`⚠ PlayableConfig ${cur} đã cũ — mới nhất ${latest}.`);
    console.log(`  Cập nhật: ${CMD}`);
    process.exit(2);
  }
  console.log(`✓ PlayableConfig ${cur} là bản mới nhất.`);
}

if (cmd === 'check') check();
else if (cmd === 'install' || ENGINES[cmd]) install();
else {
  console.log(`Dùng:\n  ${CMD} [cocos|unity] [--dry-run]\n  ${CMD} check`);
  process.exit(cmd === 'help' || cmd === '--help' ? 0 : 1);
}

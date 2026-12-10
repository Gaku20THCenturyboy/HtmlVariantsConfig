#!/usr/bin/env node
// Cài / kiểm tra PlayableConfig trong project Cocos Creator hoặc Unity (Luna).
//
//   npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig            cài (tự nhận Cocos / Unity)
//   npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig cocos      ép cài cho Cocos
//   npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig unity      ép cài cho Unity
//   npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig check      so bản đã cài với bản mới nhất
//   thêm --dry-run để chỉ in ra, không ghi file

'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const PKG_ROOT = path.join(__dirname, '..');
const CMD = 'npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig';
const RAW_BASE = 'https://raw.githubusercontent.com/Gaku20THCenturyboy/HtmlVariantsConfig/main/';

const ENGINES = {
  // dest: thư mục riêng ở gốc assets (như 1 package). legacy: vị trí cũ, tự chuyển sang dest khi cài lại.
  cocos: { src: 'cocos/Playable', dest: 'assets/Playable', legacy: 'assets/scripts/Playable', lib: 'PlayableConfig.ts', re: /VERSION\s*=\s*'([^']+)'/ },
  unity: { src: 'unity/Playable', dest: 'Assets/Playable', legacy: 'Assets/Scripts/Playable', lib: 'PlayableConfig.cs', re: /VERSION\s*=\s*"([^"]+)"/ },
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
// Bản cài kiểu cũ (scripts/Playable) vẫn được nhận để check nhắc cập nhật
const installedVersion = (engine, root) => {
  const e = ENGINES[engine];
  return readVersion(engine, path.join(root, e.dest, e.lib)) || readVersion(engine, path.join(root, e.legacy, e.lib));
};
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
  const legacy = path.join(root, e.legacy);
  const rel = p => path.relative(root, p).split(path.sep).join('/');
  const old = installedVersion(engine, root);

  console.log(`${engine === 'cocos' ? 'Cocos Creator' : 'Unity (Luna)'} · ${root}`);
  console.log(`PlayableConfig ${old ? old + ' → ' : ''}${bundledVersion(engine)}${dryRun ? '  (dry-run, không ghi file)' : ''}`);

  // Chuyển bản cũ scripts/Playable → Playable, GIỮ .meta (UUID) để scene/prefab đang gắn PlayableImage không mất tham chiếu
  let moved = false;
  if (fs.existsSync(legacy)) {
    if (fs.existsSync(dest)) {
      console.error(`✗ Có cả ${rel(legacy)} và ${rel(dest)} → trùng class / trùng UUID.`);
      console.error(`  Xoá 1 trong 2 thư mục (kèm file .meta cùng tên) rồi chạy lại.`);
      process.exit(1);
    }
    console.log(`  chuyển  ${rel(legacy)} → ${rel(dest)}`);
    if (!dryRun) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.renameSync(legacy, dest);
      if (fs.existsSync(legacy + '.meta')) fs.renameSync(legacy + '.meta', dest + '.meta');
    }
    moved = true;
  }
  if (!dryRun) fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const to = path.join(dest, name);
    const tag = fs.existsSync(to) || moved ? 'ghi đè' : 'mới   ';
    if (!dryRun) fs.copyFileSync(path.join(src, name), to);
    console.log(`  ${tag}  ${rel(to)}`);
  }
  linkClaudeMd(root, e.dest, rel);
  if (moved && engine === 'cocos') {
    console.log(`⚠ Sửa import cũ (vd '../Playable/PlayableConfig') thành:`);
    console.log(`    import { PlayableConfig } from 'db://assets/Playable/PlayableConfig';`);
  }
  console.log(dryRun ? 'Xong (dry-run).' : '✓ Xong. Quay lại editor để import, rồi commit thư mục Playable.');
}

// CLAUDE.md ở gốc project: thêm (hoặc cập nhật) 1 đoạn trỏ tới <dest>/CLAUDE.md (hướng dẫn setup dành cho Claude Code).
// Chỉ đụng tới phần giữa 2 marker, phần còn lại của file giữ nguyên.
function linkClaudeMd(root, dest, rel) {
  const S = '<!-- playable-config:start -->', E = '<!-- playable-config:end -->';
  const block = [
    S,
    '## PlayableConfig / Edit Preview',
    `Before adding or changing anything editable in Edit Preview (PlayableConfig get/declare, PlayableImage,`,
    `replacing images / audio / spine / model, preview.config.json), read \`${dest}/CLAUDE.md\` first and follow it.`,
    E,
  ].join('\n');
  const file = path.join(root, 'CLAUDE.md');
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const i = cur.indexOf(S), j = cur.indexOf(E);
  const next = i >= 0 && j > i ? cur.slice(0, i) + block + cur.slice(j + E.length)
    : (cur ? cur.replace(/\s*$/, '\n\n') : '') + block + '\n';
  if (next === cur) return;
  if (!dryRun) fs.writeFileSync(file, next);
  console.log(`  ${cur ? 'cập nhật' : 'mới   '}  ${rel(file)} (trỏ tới ${dest}/CLAUDE.md cho Claude Code)`);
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

# PlayableConfig (Cocos Creator 3.x) — AI setup reference

Audience: Claude Code / AI agents only. Goal: wire a Cocos playable so the **Edit Preview** tool
(`preview-standalone/index.html` in repo `Gaku20THCenturyboy/HtmlVariantsConfig`) can show controls, live-edit values,
replace assets and export per-network builds. Human docs: `preview-standalone/huong-dan.html` (same repo).

## 1. How it works (mental model)

- Game code calls `PlayableConfig.getX(key, def, meta)` / `declare(key, type, def, meta)`.
  Each call registers a schema entry in `window.__PLAYABLE_SCHEMA__`; after 200 ms the lib posts the FULL schema
  (`{type:'parameter-schema', params, lib:'cocos', version}`) to `window.parent` — only when running inside the
  preview iframe (`window.__PLAYABLE_LISTENER_REGISTERED__` set by the tool). Exported builds do nothing extra.
- Value source priority: `window.mainTheOneSdk.getParameterValue(key)` (tool, live) → `window.__PLAYABLE_PARAMETERS__[key]`
  (baked into `<head>` on Export) → `def`. Empty string counts as "not set" → `def`.
  ⇒ Without the tool every getter returns `def`: the game must behave exactly as before. Never break this.
- Live update: tool → `mainTheOnePlayable.onParameterUpdated({key})` → listeners from `PlayableConfig.on(key|'*', cb, target)`.
  Keys with `reload: true`, and types `model`/`json`/`audio`, plus replaced images/spine, reload the iframe instead.
- The tool caches the schema per build and **drops `auto` keys the game no longer reports** (after ~3 s). Keep key names stable.
- The tool only sees keys whose code actually RAN. Code on inactive nodes / later scenes / lazy branches is invisible
  until it runs → `declare` everything up-front in an always-active component's `onLoad`, or list it in `preview.config.json`.

## 2. Install / update

Run in project root (copies `cocos/Playable/*` → `assets/Playable/`, keeps `.meta`):
```
npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig          # install / update
npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig check    # compare with latest
```
Import (same path from any folder):
```ts
import { PlayableConfig } from 'db://assets/Playable/PlayableConfig';
```
Old location `assets/scripts/Playable` is auto-moved; fix old relative imports to the `db://` path.
Do NOT edit files in `assets/Playable/` (overwritten on update). Current lib version: see `PlayableConfig.VERSION`.

## 3. API (static, class `PlayableConfig`)

| Call | Registers type | Returns |
|---|---|---|
| `getNumber(key, def, meta?)` | float | number |
| `getInt(key, def, meta?)` | int | Math.round(number) |
| `getBool(key, def, meta?)` | bool | accepts true/1/'true'/'1'/'yes' |
| `getString(key, def, meta?)` | string (or `meta.type`) | string |
| `getVec2(key, def{x,y}, meta?)` / `getVec3(key, def{x,y,z}, meta?)` | vec2 / vec3 | new `Vec2`/`Vec3`; bad axis → def axis |
| `getEnum(key, def, options, meta?)` | enum | selected value string; unknown → def |
| `getEnumOf(key, EnumObj, defValue, meta?)` | enum (names of TS enum) | enum value |
| `declare(key, type, def, meta?)` | any | void — register only (for keys read later) |
| `raw(key)` / `has(key)` | — | raw value / whether tool/baked value exists |
| `on(key \| '*', cb(key), target)` / `off(target)` | — | subscribe / unsubscribe all of target |

First registration wins for `type`/`default`; later calls only add meta fields. `declare` accepts `Vec2/Vec3/{x,y,z}` for vec defaults.

`ParamType`: `int float bool string enum vec2 vec3 image color spine model json`.
`'audio'` is supported by the tool but missing from the TS union → pass `'audio' as any`.

### Meta fields (`ParamMeta`, all optional)
`group` (left column, default `Auto`) · `label` · `type` · `min max step` (number & per-axis vec) · `hint` · `maxKB`
(image/spine/model upload limit) · `options` (enum: `string[]` or `{value,label}[]`) · `reload` (true = value only read at
startup → tool reloads game) · `showIf` (`'key'` bool on, `'!key'` bool off, `'key=value'` enum/string equals; UI-only, game
must still check the switch itself; nesting works).

Tool-only fields (not in the TS interface → build the meta object as `any`):
- `replaceUuid` — uuid of the ORIGINAL native file to overwrite in the build (image: `ImageAsset` uuid; audio: `AudioClip` uuid).
- `replaceRect: [x, y, w, h]` — sub-rect in texture pixels (atlas/packed SpriteFrame); omitted = whole texture.
- `replaceRotated: true` — frame rotated in atlas → tool refuses to replace (falls back to "add").
- `replaceFit` — `contain` (default; `cover` default for JPG) | `stretch` | `cover`.
- `spineSrc` — original SkeletonData descriptor (see §5.6).
- `htmlOnly: true` — value is consumed by the tool, not sent to the game runtime.
- `modelFormat: 'cocos'` (type `model`, lib ≥ 1.4.0 has it in the interface) — game reads Cocos-compressed meshes (GLB
  extension `CC_mesh`) → tool compresses like Cocos Mesh Compress (half-float + meshopt + zlib), ~3-4× smaller than a
  float GLB. Code: `assets/Playable/LEVEL_MODEL.md`. Omitted → plain float32 GLB (old behaviour).
- `modelEncode: false` — with `modelFormat:'cocos'`, skip meshopt (project culled the `meshopt` engine module).

Value formats: color `#rrggbb`; vec `"x,y"` / `"x,y,z"`; image/audio/model = data URL; json = string;
spine = JSON string `{ name, json, atlas, textures: { pageName: dataURL } }`.

## 4. Mandatory pattern per value

```ts
@property speed = 5;
private curSpeed = 5;
onLoad() {
    PlayableConfig.declare('speed', 'float', this.speed, { group: 'Player', label: 'Tốc độ', min: 0, max: 20, step: 0.1 });
    this.readSpeed();
    PlayableConfig.on('speed', () => this.readSpeed(), this);   // live update
}
readSpeed() { this.curSpeed = PlayableConfig.getNumber('speed', this.speed); }
onDestroy() { PlayableConfig.off(this); }                       // always
```
Rules:
- Default = the existing `@property` value (Inspector stays the source of truth when no tool).
- Replace EVERY read of the old field with the getter / cached value. Hot paths (update) read a cached field refreshed in `on`.
- If a value is only consumed at init (level setup, spawn tables, physics config), use `reload: true` instead of `on`.
- Clamp/validate values from the tool (`Math.max(1, getInt(...))`).
- Arrays: one key per element `key_1, key_2…`, declare all in `onLoad` (later waves too).
- Enum from TS enum: `getEnumOf('difficulty', Difficulty, this.difficulty, meta)` in onLoad (first call = declare).
- Group switches: a bool switch + `showIf: 'switch'` on dependents; code: `if (!getBool('switch', false)) return default`.
- Keep keys camelCase, stable, unique across the project. Group names short (`UI`, `Audio`, `Player`, `Enemy`, `Level`, `Gameplay`).

## 5. Asset recipes

### 5.1 Image — runtime swap on one node (no code)
Add component `Playable/PlayableImage` to a node with `Sprite`: `paramKey`, `sizeMode` (`FitInside | Stretch | ImageSize`).
Many nodes may share a key. Declares `image` (group `UI`) on `onLoad`; inactive node at startup → not reported → add to
`preview.config.json`. Original image stays in the build (file grows).

### 5.2 Image — replace the ORIGINAL texture in the build (preferred: no size growth, every user of the texture changes)
Declare `image` with `replaceUuid` of the texture's `ImageAsset` (+ rect when the SpriteFrame is a sub-rect), and still load
the value at runtime for live preview:
```ts
const sf = this.sprite.spriteFrame;
const img = sf?.texture instanceof Texture2D ? sf.texture.image : null;   // ImageAsset
const r = sf?.rect;
PlayableConfig.declare('bgImage', 'image', '', {
    group: 'UI', label: 'Background', maxKB: 2048, reload: true,
    replaceUuid: img?.uuid,                                   // base uuid, no '@…' suffix
    replaceRect: r ? [r.x, r.y, r.width, r.height] : undefined,
    replaceRotated: sf?.rotated,
} as any);
const url = PlayableConfig.getString('bgImage', '');
if (url) assetManager.loadRemote<ImageAsset>(url, { ext: /^data:image\/jpe?g/i.test(url) ? '.jpg' : '.png' }, (e, im) => { /* new Texture2D + SpriteFrame */ });
```
Export overwrites the original native file (or composes into `replaceRect`) and skips baking the value.

### 5.3 Audio — replace original clip (tool always rewrites the clip file, also in preview; change = reload)
```ts
for (const entry of this.sounds) {          // e.g. [{ type, clip: AudioClip, volume }]
    if (!entry.clip) continue;
    PlayableConfig.declare('sound' + name, 'audio' as any, '', {
        group: 'Audio', label: 'Sound ' + name, maxKB: 2048, hint: entry.clip.name, replaceUuid: entry.clip.uuid,
    } as any);
    entry.volume = PlayableConfig.getNumber('volume' + name, entry.volume,
        { group: 'Audio', label: 'Volume ' + name, min: 0, max: 1, step: 0.05, reload: true });
}
```
No runtime loading code needed — the clip bytes are swapped in the build. New file must be the same format (MP3 → MP3).
The key's clip is the one whose uuid you pass; make sure it is the clip actually played for that event
(e.g. tap SFX may be a different clip than the enum entry named "Click").
Volume only: plain `float` 0..1 on the `AudioSource.volume`.

### 5.4 Color / text / toggle
`color` → `new Color().fromHEX(getString(key, '#ffcc00'))`; `string` → `Label.string`; `bool` → `node.active`.

### 5.5 Splash logo
No code. Tool adds `SplashLogo` (htmlOnly) automatically; requires Project Settings › Splash Screen with a custom logo.

### 5.6 Spine
Two options:
- **Replace original SkeletonData in build (preferred, no code at runtime)**: declare `spine` with
  `spineSrc = { name, version, pages, pageUuids, anims, skins }` computed from the original `sp.SkeletonData`:
  `name = sd.name`, `version = sd.skeletonJson.skeleton.spine`, `pages = sd.textureNames`,
  `pageUuids = sd.textures.map(t => t.image.uuid)` (base uuid), `anims = Object.keys(json.animations)`,
  `skins = names of json.skins`. Tool requires: JSON (not .skel), same Spine major.minor, page count ≤ original.
- **Runtime load**: parse the JSON string value, `assetManager.loadRemote` each page → `Texture2D`, build
  `new sp.SkeletonData()` with a unique `_uuid` set BEFORE `skeletonJson`, then `textures/textureNames/atlasText/skeletonJson`.
  Keep original SkeletonData to restore; delay game start until loaded. Full code: `huong-dan.html#d-cocos-spine`.

### 5.7 Model 3D + level JSON
**New projects: copy the complete template in `assets/Playable/LEVEL_MODEL.md`** (`RuntimeLevelModel.ts`, verbatim,
only its 3 `HOOK`s change; tested on a real build). It declares `modelFormat: 'cocos'`, so the replacement model is
compressed exactly like the original imported FBX and the export stays the same size as the original build
(tractor 77 pieces: float GLB +1137 KB → CC_mesh ~332 KB, while the stripped old model frees ~373 KB).
Existing projects with their own RuntimeLevelModel: add CC_mesh support = `ccStruct()` + the `ext` branch in `readMesh`
+ the `g.cc` branch in `createPieceMesh` (`new Mesh(); mesh.reset({struct, data}); mesh.initialize()`), allow
`CC_mesh` in `extensionsRequired`, then add `modelFormat: 'cocos'` to the `levelModel` meta. Order matters: deploy the
code BEFORE adding the meta (an old build receiving CC_mesh refuses the model and keeps the original).
The notes below apply to any implementation (alternative design, reference ThreadJam `assets/scripts/RuntimeLevelModel.ts`):
- `declare('levelModel', 'model', '', { group: 'Level', maxKB: 8192, modelFormat: 'cocos' })`, `declare('levelPieceJson', 'json', '', …)`;
  read synchronously BEFORE the level is built (`RuntimeLevelModel.prepare()` then `LevelController.Init()`).
  Tool converts .fbx → GLB data URL. model/json always reload.
- Build new pieces by cloning a fully set-up piece already in the scene (material, collider, rigidbody, scripts) and
  swapping its mesh (`parseGlb`, `dataUrlToBuffer`, `createPieceMesh`).
- **Required for Export to strip the old model** (otherwise the old meshes stay → +MB). The tool does NOT find the old
  meshes itself: it only strips the uuids the game reports in `meshes`. Copy these two functions verbatim (the project
  may not have ThreadJam; this is the full reference code):
  ```ts
  import { Node, Mesh, MeshRenderer, MeshCollider } from 'cc';

  /** uuids of mesh assets (MeshRenderer + MeshCollider) under oldRoot that NO node outside oldRoot uses.
   *  Scans the WHOLE scene, so oldRoot must still be attached to the scene when this runs. */
  private static collectOldMeshes(oldRoot: Node): string[] {
      const inside = new Set<string>(), outside = new Set<string>();
      const visit = (n: Node, under: boolean) => {
          const u = under || n === oldRoot;
          for (const c of n.components) {
              const mesh: Mesh | null = c instanceof MeshRenderer ? c.mesh : c instanceof MeshCollider ? c.mesh : null;
              if (mesh && mesh.uuid) (u ? inside : outside).add(mesh.uuid);   // runtime meshes have no uuid → skipped
          }
          for (const ch of n.children) visit(ch, u);
      };
      const scene = oldRoot.scene;
      if (!scene) console.warn('[LevelModel] collectOldMeshes: oldRoot not in scene → 0 mesh');
      else visit(scene, false);
      return Array.from(inside).filter(x => !outside.has(x));
  }

  /** Report to the Edit Preview tool (no-op outside it) which old meshes Export may strip. */
  private static reportReplaced(meshes: string[]) {
      const w = window as any;
      if (!w.__PLAYABLE_LISTENER_REGISTERED__ || !w.parent || w.parent === w) return;
      try { w.parent.postMessage({ type: 'level-model-replaced', key: 'levelModel', meshes }, '*'); } catch (e) { }
      console.log('[LevelModel]', `Báo editor ${meshes.length} mesh model cũ (xoá tận gốc khi Export)`);
  }
  ```
  Call order (exactly this; collect while the old model is still intact and in the scene):
  ```ts
  const oldMeshes = this.collectOldMeshes(oldRoot);    // 1. BEFORE anything is built/removed/destroyed
  try {
      // 2. parse GLB, build new root by cloning a template piece, assign lc.modelLevel = newRoot
      // 3. oldRoot.active = false; oldRoot.destroy(); this.modelReplaced = true;
      if (this.modelReplaced) this.reportReplaced(oldMeshes);   // 4. only after success
  } catch (e) {
      console.warn('[LevelModel] replace failed, keep original level:', e);
      this.modelReplaced = false; lc.modelLevel = oldRoot; oldRoot.active = true;   // never report on failure
  }
  ```
  Tool log must show `Game đã thay levelModel: N mesh…` with **N > 0**; Export then logs `♻ xoá tận gốc model cũ: N/M mesh`.
  If the tool logs **`0 mesh`** (old model stays in the export), check in this order:
  | Cause | Fix |
  |---|---|
  | `collectOldMeshes` ran when `oldRoot.scene` is null (not yet attached / already removed) → silently `[]` | call it when oldRoot is in the scene, before step 2 |
  | collected AFTER children were removed / reparented / destroyed, or after building the new model from them | move the call to step 1 |
  | wrong node passed (new root, an empty container, the Rotater parent's sibling…) | pass the node that holds the original piece meshes |
  | the same meshes are also used outside oldRoot (clone for edit mode, tutorial copy, preview duplicate, UI 3D icon) → filtered out | don't share level meshes; build clones only after collecting, or destroy them first |
  | uuid read from the wrong object (`node.uuid`, `renderer.uuid`, `mesh._uuid` of a runtime mesh) or only `SkinnedMeshRenderer` used | use `MeshRenderer.mesh.uuid` / `MeshCollider.mesh.uuid` (add `SkinnedMeshRenderer` if the model uses it) |
  | message field/type wrong (`meshUuids`, `Mesh[]` objects, `type` typo) | `{ type: 'level-model-replaced', key: 'levelModel', meshes: string[] }` |
  | **`[...new Set(x)]`** used to dedupe: Cocos builds transpile spread loosely to `[].concat(new Set(x))` → sends `[Set]`, not uuids (works in editor preview, breaks in build) | always `Array.from(new Set(x))`; never spread a Set/Map/iterator in game code (tool ≥ 1.3.4 flattens it, older tools show `0 mesh`) |
  Verify in the game's console (iframe context): `Báo editor N mesh model cũ…` must show the same N.
  Do not share level-model meshes with prefabs (not scanned → not stripped, or broken if stripped).
- CC_mesh pitfalls: build a NEW struct per mesh (engine `inflateMesh` mutates it); pass `new Uint8Array(buf.slice(...))`
  (own buffer), not a view; compressed meshes store half floats, so read bounds from `mesh.struct.minPosition/maxPosition`,
  not `readAttribute`. Requires engine module `meshopt` (Project Settings › Feature Cropping) unless `modelEncode: false`.

## 6. preview.config.json (optional, give to tool users)
```json
{ "title": "Game", "exportName": "Game_v2",
  "groups": [ { "group": "UI", "icon": "🖼", "desc": "…" } ],
  "params": [ { "key": "CTAIcon", "group": "UI", "label": "CTA Icon", "type": "image", "default": "", "maxKB": 2048 } ],
  "sizeLimitMB": { "default": 5 } }
```
Use for keys the game cannot report at startup (inactive nodes). Config fields win over game meta; game fills missing ones.
vec defaults as `"x,y,z"` or arrays.

## 7. Verify (do this after wiring)
1. Build with super-html (any network). Open the `.html` (or the whole `super-html` folder) in `preview-standalone/index.html`.
2. Log shows `+ auto: key (type, default …)` for each key; badge `⚠ chưa thấy trong game` = typo / not built / inactive node.
3. Change values: live keys update instantly; `reload` keys restart. Without the tool (open build directly) game = original.
4. Asset keys: log `♻ … thay ảnh/clip gốc` = replaced in place; `+ … thêm ảnh mới` = only added (reason follows);
   `⚠ không tìm thấy clip gốc (uuid)` = wrong uuid or asset not in this build.
5. If the game logs `⚠ PlayableConfig … đã cũ` in the tool → run the install command again.

## 8. Build internals the tool handles (useful when debugging asset replacement)
super-html stores assets in `window.__res` (path → text / data URL) and, in `_min`/zip builds, in `window.__zip`
(base64 zip): separate entries `assets/<bundle>/native/xx/<uuid>.<ext>` whose CONTENT is a data-URL string, plus an entry
named `__res` (JSON map merged into `window.__res`). Newer super-html inserts one junk char into every data URL at index
`window.oasjidx` (e.g. 30) and `getRes()` strips it — any tool/script writing data URLs into a build must insert it too.
Native file name = `ImageAsset`/`AudioClip` base uuid (+ optional `.xxxxx` hash). `config.json` of the bundle maps
compressed uuids; AudioClip import entries look like `[16,"name",".mp3",duration]`.

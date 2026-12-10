# PlayableConfig (Unity + Luna) — AI setup reference

Audience: Claude Code / AI agents only. Goal: wire a Unity playable (built with Luna) so the **Edit Preview** tool
(`preview-standalone/index.html` in repo `Gaku20THCenturyboy/HtmlVariantsConfig`) can show controls, live-edit values,
replace textures/clips and export per-network builds. Human docs: `preview-standalone/huong-dan.html` (same repo).

## 1. How it works (mental model)

- C# calls `PlayableConfig.GetX(key, def, meta)` / `Declare(key, type, def, meta)` → registers into JS
  `window.__PLAYABLE_SCHEMA__` (via `Bridge.Script.Eval`, Luna only) → full schema posted to the tool
  (`{type:'parameter-schema', lib:'unity'}`) only inside the preview iframe (`__PLAYABLE_LISTENER_REGISTERED__`).
- Value priority: `window.mainTheOneSdk.getParameterValue(key)` (tool) → `window.__PLAYABLE_PARAMETERS__[key]`
  (baked on Export) → `def`. **In the Unity Editor (not Luna) every Get returns `def`** — game must behave as before.
- Live update: `PlayableConfig.On(key | "*", k => …, this)`; `reload = true` keys, audio, and replaced assets reload the iframe.
- The tool only sees keys whose code RAN (object active, Awake/Start executed). It caches schema per build and drops
  `auto` keys no longer reported → keep keys stable; declare early on an always-active object.
- Luna builds: the tool also lists every texture/clip in the build automatically (`img:<path>`, `snd:<path>`) and replaces
  them in place. Once the game declares at least one `ImageSource`, only declared image slots are shown
  (`"lunaAssets": { "showAll": true }` in `preview.config.json` shows all again).

## 2. Install / update

Project root (copies `unity/Playable/*` → `Assets/Playable/`, keeps `.meta`):
```
npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig          # install / update
npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig check
```
`PlayableConfig`, `ParamMeta`, `PlayableImage` live in the global namespace (no `using`). Do NOT edit `Assets/Playable/*`
(overwritten on update). Version: `PlayableConfig.VERSION`.

## 3. API (static class `PlayableConfig`)

| Call | Type | Notes |
|---|---|---|
| `GetNumber(key, float def, meta)` | float | parses with '.' |
| `GetInt(key, int def, meta)` | int | |
| `GetBool(key, bool def, meta)` | bool | |
| `GetString(key, string def, meta)` | string / `meta.type` | image value = data URL |
| `GetColor(key, Color def, meta)` | color | `#rrggbb`, keeps def alpha |
| `GetVector2/GetVector3(key, def, meta)` | vec2 / vec3 | value `"x,y(,z)"` |
| `GetEnum(key, string def, string[] options, meta)` | enum | unknown → def |
| `GetEnum<T>(key, T def, meta)` | enum (names of T) | returns T |
| `GetIntArray / GetNumberArray(key, def[], meta)` | one key per element `key_1…` | count = def.Length |
| `Declare(key, string type, object def, meta)` | any | register only (bool/int/float/Vector2/Vector3/string defs) |
| `ImageSource(key, Sprite \| Texture \| Image \| SpriteRenderer \| RawImage \| Renderer \| GameObject, meta)` | image, htmlOnly | replace ORIGINAL texture in build |
| `AudioSource(key, AudioClip \| UnityEngine.AudioSource, meta)` | audio, htmlOnly | replace ORIGINAL clip in build |
| `On(key \| "*", Action<string>, target)` / `Off(target)` | | `Off(this)` in OnDestroy is mandatory |
| `Raw(key)` / `Has(key)` | | |
| `LoadTexture(dataUrl, cb)` / `LoadSprite(dataUrl, ppu, cb)` (coroutines), `DecodeDataUrl`, `ReadImageSize` | helpers | runtime image loading |

`ParamMeta` (all optional; NaN/null = unset):
```cs
new ParamMeta("Player")                         // group
new ParamMeta("Player", "Shoot Dmg")            // group, label
new ParamMeta("Player", "Shoot Dmg", 1, 10, 1)  // + min, max, step (vec: per axis)
new ParamMeta("Gameplay", "Level") { reload = true }
new ParamMeta("UI", "Skin") { options = new[] { "Red", "Blue" } }
new ParamMeta("UI", "Icon") { maxKB = 2048, hint = "512x512" }
new ParamMeta("Enemy", "Scale 1") { showIf = "scaleEnemy" }   // "!key", "key=value" also
```
`showIf` hides on the tool only; game code must still check the switch.

## 4. Mandatory pattern per value

```cs
public float speed = 5f;
float curSpeed;
void Awake() {
    PlayableConfig.Declare("speed", "float", speed, new ParamMeta("Player", "Tốc độ", 0, 20, 0.1f));
    ReadSpeed();
    PlayableConfig.On("speed", k => ReadSpeed(), this);
}
void ReadSpeed() { curSpeed = PlayableConfig.GetNumber("speed", speed); }
void OnDestroy() { PlayableConfig.Off(this); }
```
Rules: default = current Inspector field; replace every read of the field; cache values used per frame; init-only values →
`reload = true`; clamp tool values; declare later-used keys (later waves, CTA screen) in an always-active manager's Awake;
stable camelCase keys; short groups (`UI`, `Audio`, `Player`, `Enemy`, `Level`, `Gameplay`).
Luna limits: avoid CultureInfo/NumberStyles, LINQ-heavy or reflection code in config paths.

## 5. Asset recipes

### 5.1 Replace original texture (preferred: build does not grow, every user of the texture changes)
Script on an object ACTIVE from the start, in `Start()`:
```cs
PlayableConfig.ImageSource("catSprite", catSprite, new ParamMeta("Ảnh", "Con mèo"));
```
Tool matches by texture name/size in the Luna build. Sprite Mesh Type = Tight crops the new image to the old outline →
set Full Rect. Example: `Assets/Playable/PlayableSourceExample.cs`.

### 5.2 Runtime swap on one object (no code)
Add `PlayableImage` (Image / SpriteRenderer / Renderer): `paramKey`, `group`, `label`, `sizeMode`
(`FitInside | Stretch | ImageSize`), `maxKB`. Original stays in build (file grows). Inactive object at startup →
add key to `preview.config.json`.

### 5.3 Replace original audio clip
```cs
void Start() { PlayableConfig.AudioSource("bgm", bgmClip, new ParamMeta("Âm thanh", "Nhạc nền")); }
```
Use MP3 of the same format. Volume: plain `float` 0..1 applied to `AudioSource.volume`.

### 5.4 Automatic (no code)
"Ảnh build" / "Âm thanh build" lists (when no Image/AudioSource declared), Luna preloader logo (`LunaPreloader`).

### 5.5 Not supported on Unity
Spine, model 3D, level JSON replacement (Cocos only).

## 6. preview.config.json (optional)
```json
{ "title": "Cat Rescue", "exportName": "CatRescue_v2",
  "groups": [ { "group": "Gameplay", "icon": "🎮" } ],
  "params": [ { "key": "CTAIcon", "group": "UI", "label": "CTA Icon", "type": "image", "default": "", "maxKB": 2048 } ],
  "lunaAssets": { "showAll": false, "include": [], "exclude": [] },
  "sizeLimitMB": { "default": 5 } }
```
`lunaAssets.include/exclude` = globs on Unity asset paths (`Assets/Art/**/*.png`), filter the auto-listed build assets.

## 7. Verify
1. Build Luna → open the html (or super-html folder / network zip) in `preview-standalone/index.html`.
2. Log `+ auto: key` per declared key; badge `⚠ chưa thấy trong game` = not executed / typo / old build.
3. Image/Audio sources: field shows the original asset; log `♻ … thay` on change/Export.
4. Unity Editor play mode must behave exactly as before (all defaults).
5. `⚠ PlayableConfig … đã cũ` → rerun install.

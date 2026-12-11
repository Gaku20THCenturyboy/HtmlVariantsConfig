# Thay model 3D level trên Edit Preview (Cocos Creator 3.8)

Hướng dẫn đầy đủ để game cho phép **thay model level (.fbx / .glb) + JSON level** trên tool Edit Preview, với
file export **không nặng hơn bản gốc**: tool nén model mới **y hệt Cocos nén model import** (Mesh Compress) và
**xoá tận gốc model cũ** khỏi file khi Export.

> Dành cho dev và AI (Claude Code…). Làm đúng thứ tự các bước, chép nguyên văn code mẫu ở §3, chỉ sửa 2 chỗ
> đánh dấu `HOOK`. Mẫu này đã chạy thật trên YarnSort (PATEST, Cocos 3.8.3): model 77 piece, file export
> nhẹ hơn bản gốc 16 KB.

---

## 1. Cơ chế (đọc để hiểu, không cần code)

| Bước | Ai làm | Chi tiết |
|---|---|---|
| 1 | Game | Khai báo key `levelModel` (type `model`) với `modelFormat: 'cocos'` |
| 2 | Tool | Người dùng thả `.fbx`/`.glb` → tool Simplify + Optimize + **nén như Cocos** (half-float + meshopt + zlib) → GLB có extension `CC_mesh` |
| 3 | Game | Đọc GLB → mỗi mesh: `new Mesh(); mesh.reset({struct, data}); mesh.initialize()` → **engine tự giải nén** (cùng code giải nén model import) |
| 4 | Game | Dựng node mới thay model cũ, **báo tool danh sách mesh cũ** (`level-model-replaced`) |
| 5 | Tool | Export: xoá tận gốc mesh cũ khỏi build + nhúng model mới |

So sánh kích thước (tractor.fbx 1,9 MB, Simplify 0.7, trong HTML):

| Cách lưu | Model trong HTML | File export (gốc 3,91 MB) |
|---|---|---|
| GLB thường (game chưa khai báo `modelFormat`) | ~1137 KB | 4,64 MB (+0,73) |
| **`modelFormat: 'cocos'`** | **~332 KB** | **3,89 MB (−16 KB)** |
| `modelFormat: 'cocos'` + `modelEncode: false` | ~393 KB | ~3,95 MB |

Model cũ do Cocos nén (pigbee.fbx, Mesh Compress) chiếm 373 KB → model mới cùng cỡ thay vào không làm file to lên.

---

## 2. Yêu cầu project

1. **Engine module `meshopt` bật**: Project Settings › Feature Cropping → *Mesh Optimizer (meshopt)* ✔
   (`settings/v2/packages/engine.json` có `"meshopt": { "_value": true }`). Model level gốc import với
   **Mesh Compress › Encode** thì chắc chắn đã bật. Tắt → thêm `modelEncode: false` vào meta (§3, chỗ `HOOK 3`),
   model nặng hơn ~20%.
2. **PlayableConfig ≥ 1.4.0** (1.3.2 cũng chạy, meta để `as any`): `npx --allow-git=all github:Gaku20THCenturyboy/HtmlVariantsConfig`
3. Model level gốc nằm trong **1 node gốc** (`oldRoot`), mỗi con cấp 1 = 1 piece có `MeshRenderer`. Mesh của model gốc
   **không dùng chung** với prefab / node khác (dùng chung thì Export không xoá được, hoặc xoá làm hỏng node kia).
4. Game có bước "setup model" chạy **sau** khi thay model (gán material theo JSON, collider, tutorial…) — mẫu chỉ dựng
   hình + 1 material tạm (của piece đầu tiên trong model gốc).

---

## 3. Code mẫu — `assets/Scripts/RuntimeLevelModel.ts` (chép nguyên văn)

Chỉ sửa các chỗ `HOOK`:
- `HOOK 1` `isSamePieceName`: so tên mesh với `namepiece` trong JSON. Game có sẵn hàm (vd `IsSamePieceName` trong
  `LevelController`) thì import dùng; không thì giữ mặc định.
- `HOOK 2` `editEnabled`: có công tắc bật/tắt thay model (vd `InitData.editModel`) thì trả về công tắc đó; không thì `true`.
- `HOOK 3` meta: thêm `modelEncode: false` nếu project tắt meshopt.

```ts
import { director, Mat4, Mesh, MeshCollider, MeshRenderer, Node, Quat, Vec3, utils } from 'cc';
import { PlayableConfig } from 'db://assets/Playable/PlayableConfig';

// ============================ HOOK theo game ============================
/** HOOK 1: tên mesh trong model có khớp namepiece trong JSON không (vd import { IsSamePieceName } from './LevelController'). */
const isSamePieceName = (meshName: string, jsonName: string): boolean =>
    meshName === jsonName || meshName.replace(/[.\s]/g, '_') === jsonName.replace(/[.\s]/g, '_');
/** HOOK 2: công tắc cho phép thay model (vd () => InitData.editModel). */
const editEnabled = (): boolean => true;
// =======================================================================

/**
 * Model level thay được trên Edit Preview (param 'levelModel').
 * Tool gửi data URL GLB (.fbx/.glb được tool tự convert): chỉ mesh cấp trên cùng, mỗi mesh = 1 piece.
 * modelFormat:'cocos' → tool nén mesh y như Cocos import FBX (Mesh Compress: quantize + meshopt + zlib), mỗi mesh nằm
 * trong extension CC_mesh (ccStruct dựng lại Mesh.IStruct) → Mesh.reset + Mesh.initialize (engine tự giải nén).
 * GLB thường (float32, file cũ / tool cũ) vẫn đọc được.
 * Không có param / dữ liệu lỗi → giữ model gốc trong scene.
 */
export interface GlbPiece {
    name: string;
    /** Piece cấp trên: so với gốc GLB. Mesh con (accessory...): so với piece cha. */
    world: Mat4;
    /** Mesh lồng bên trong (accessory), giữ cha – con như model import trong Cocos. */
    children: GlbPiece[];
    positions: number[];
    normals: number[];
    uvs: number[];
    indices: number[];
    /** Mesh nén chuẩn Cocos (CC_mesh): có thì dùng thay positions/normals/uvs/indices. */
    cc?: { struct: Mesh.IStruct; data: Uint8Array };
}

/** Extension của tool: mesh nén chuẩn Cocos. */
const CC_MESH = 'CC_mesh';

/**
 * Dựng Mesh.IStruct (giống struct Cocos lưu khi import FBX có Mesh Compress) từ phần chung (cấp GLB) + phần riêng mesh.
 * top = { quantized, encoded, compressed, primitiveMode, stride, attributes }
 * m   = { vertex: [length, count], index: [offset, length, count, stride], min: [x,y,z], max: [x,y,z] }
 * Mỗi lần gọi trả object mới (engine sửa thẳng struct khi giải nén).
 */
function ccStruct(top: any, m: any): Mesh.IStruct {
    return {
        quantized: top.quantized, encoded: top.encoded, compressed: top.compressed,
        primitives: [{
            primitiveMode: top.primitiveMode, vertexBundelIndices: [0],
            indexView: { offset: m.index[0], length: m.index[1], count: m.index[2], stride: m.index[3] },
        }],
        vertexBundles: [{
            view: { offset: 0, length: m.vertex[0], count: m.vertex[1], stride: top.stride },
            attributes: top.attributes.map((a: any) => ({ ...a })),
        }],
        minPosition: new Vec3(m.min[0], m.min[1], m.min[2]),
        maxPosition: new Vec3(m.max[0], m.max[1], m.max[2]),
    } as Mesh.IStruct;
}

export function dataUrlToBuffer(url: string): ArrayBuffer {
    const bin = atob(url.slice(url.indexOf(',') + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
}

const COMPONENT_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NORMALIZE_MAX: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const TYPE_SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function readComponent(dv: DataView, o: number, type: number): number {
    switch (type) {
        case 5120: return dv.getInt8(o);
        case 5121: return dv.getUint8(o);
        case 5122: return dv.getInt16(o, true);
        case 5123: return dv.getUint16(o, true);
        case 5125: return dv.getUint32(o, true);
        default: return dv.getFloat32(o, true);
    }
}

export function parseGlb(buf: ArrayBuffer): GlbPiece[] {
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('không phải file GLB');
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
    const unsupported = (json.extensionsRequired || []).filter((x: string) => x !== CC_MESH);
    if (unsupported.length) throw new Error('GLB dùng extension chưa hỗ trợ: ' + unsupported.join(', '));
    const bin = 20 + jsonLen + 8; // sau chunk JSON là header 8 byte của chunk BIN

    const read = (index: number): number[] => {
        const a = json.accessors[index];
        if (a.sparse || a.bufferView === undefined) throw new Error('accessor sparse/rỗng chưa hỗ trợ');
        const v = json.bufferViews[a.bufferView];
        const n = TYPE_SIZE[a.type], size = COMPONENT_SIZE[a.componentType];
        const stride = v.byteStride || n * size;
        const base = bin + (v.byteOffset || 0) + (a.byteOffset || 0);
        const div = a.normalized ? NORMALIZE_MAX[a.componentType] : 1;
        const out: number[] = new Array(a.count * n);
        for (let k = 0; k < a.count; k++) {
            for (let c = 0; c < n; c++) out[k * n + c] = readComponent(dv, base + k * stride + c * size, a.componentType) / div;
        }
        return out;
    };

    const readMesh = (meshIndex: number, name: string, world: Mat4): GlbPiece => {
        const g: GlbPiece = { name, world, children: [], positions: [], normals: [], uvs: [], indices: [] };
        const ext = json.meshes[meshIndex].extensions?.[CC_MESH];
        if (ext) {
            const v = json.bufferViews[ext.bufferView];
            const start = bin + (v.byteOffset || 0);
            // slice = bản copy có buffer riêng (engine đọc mesh.data.buffer theo offset tuyệt đối)
            g.cc = { struct: ccStruct(json.extensions[CC_MESH], ext), data: new Uint8Array(buf.slice(start, start + v.byteLength)) };
            return g;
        }
        for (const p of json.meshes[meshIndex].primitives) {
            if ((p.mode ?? 4) !== 4) continue; // chỉ nhận TRIANGLES
            const base = g.positions.length / 3;
            const pos = read(p.attributes.POSITION);
            const count = pos.length / 3;
            const nor = p.attributes.NORMAL !== undefined ? read(p.attributes.NORMAL) : new Array(count * 3).fill(0);
            const uv = p.attributes.TEXCOORD_0 !== undefined ? read(p.attributes.TEXCOORD_0) : new Array(count * 2).fill(0);
            for (const x of pos) g.positions.push(x);
            for (const x of nor) g.normals.push(x);
            for (const x of uv) g.uvs.push(x);
            if (p.indices !== undefined) for (const i of read(p.indices)) g.indices.push(i + base);
            else for (let i = 0; i < count; i++) g.indices.push(i + base);
        }
        return g;
    };

    // Giống glbMeshNames của tool: chỉ lấy mesh cấp trên cùng (mesh nằm trong mesh khác = phụ kiện của piece)
    const nodes = json.nodes || [], pieces: GlbPiece[] = [];
    const visit = (i: number, parent: Mat4, out: GlbPiece[]) => {
        const n = nodes[i];
        const local = new Mat4();
        if (n.matrix) Mat4.fromArray(local, n.matrix);
        else {
            const r = n.rotation || [0, 0, 0, 1], t = n.translation || [0, 0, 0], s = n.scale || [1, 1, 1];
            Mat4.fromRTS(local, new Quat(r[0], r[1], r[2], r[3]), new Vec3(t[0], t[1], t[2]), new Vec3(s[0], s[1], s[2]));
        }
        const world = Mat4.multiply(new Mat4(), parent, local);
        // *_Clone* = piece con dựng sẵn, game tự sinh lúc chạy → bỏ mesh này (vẫn duyệt con của nó), giống tool
        if (n.mesh !== undefined && !/_clone/i.test(n.name || '')) {
            const p = readMesh(n.mesh, n.name || `mesh_${i}`, world);
            out.push(p);
            (n.children || []).forEach((c: number) => visit(c, new Mat4(), p.children)); // con tính theo piece cha
            return;
        }
        (n.children || []).forEach((c: number) => visit(c, world, out));
    };
    const scene = json.scenes ? json.scenes[json.scene || 0] : null;
    (scene ? scene.nodes : nodes.map((_: any, i: number) => i)).forEach((i: number) => visit(i, new Mat4(), pieces));
    return pieces;
}

export function createPieceMesh(g: GlbPiece): Mesh {
    if (g.cc) {
        // Mesh nén chuẩn Cocos: engine tự inflate (zlib) → decode (meshopt) → dequantize (nếu GPU không đọc được half-float),
        // giống hệt mesh import FBX có Mesh Compress. g.cc.struct là object riêng của piece này (ccStruct tạo mới mỗi lần),
        // vì inflateMesh sửa thẳng struct (compressed=false).
        const mesh = new Mesh();
        mesh.reset({ struct: g.cc.struct, data: g.cc.data });
        mesh.initialize();
        if (!mesh.struct.minPosition || !mesh.struct.maxPosition) throw new Error(`piece "${g.name}": mesh Cocos thiếu min/maxPosition`);
        return mesh;
    }
    // GLB thường: createMesh ghi index 16-bit, piece > 65535 đỉnh bị từ chối
    if (g.positions.length / 3 > 65535) throw new Error(`piece "${g.name}" có ${g.positions.length / 3} đỉnh (> 65535)`);
    // calculateBounds: code đọc mesh.struct.minPosition/maxPosition (fade, fit scale...) vẫn chạy
    return utils.MeshUtils.createMesh({ positions: g.positions, normals: g.normals, uvs: g.uvs, indices: g.indices }, undefined, { calculateBounds: true });
}

/** Gộp bounding box (min,max) của mesh sau khi biến đổi bởi m vào out. */
function addBox(out: { min: Vec3, max: Vec3 }, min: Readonly<Vec3>, max: Readonly<Vec3>, m: Mat4) {
    const p = new Vec3();
    for (let i = 0; i < 8; i++) {
        p.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z);
        Vec3.transformMat4(p, p, m);
        Vec3.min(out.min, out.min, p);
        Vec3.max(out.max, out.max, p);
    }
}

function maxExtent(b: { min: Vec3, max: Vec3 }): number {
    return Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
}

const emptyBox = () => ({ min: new Vec3(Infinity, Infinity, Infinity), max: new Vec3(-Infinity, -Infinity, -Infinity) });

/**
 * Hệ số đưa model mới về cùng kích thước model gốc (cạnh lớn nhất bounding box).
 * FBX qua tool (three.js) giữ đơn vị gốc (thường cm) còn Cocos import đổi sang m → không fit sẽ to ~100 lần.
 */
function fitScale(oldRoot: Node, pieces: GlbPiece[], meshes: Mesh[]): number {
    const toOld = Mat4.invert(new Mat4(), oldRoot.worldMatrix);
    const oldBox = emptyBox(), newBox = emptyBox();
    for (const mr of oldRoot.getComponentsInChildren(MeshRenderer)) {
        const s = mr.mesh?.struct;
        if (s?.minPosition && s.maxPosition) addBox(oldBox, s.minPosition, s.maxPosition, Mat4.multiply(new Mat4(), toOld, mr.node.worldMatrix));
    }
    pieces.forEach((p, i) => addBox(newBox, meshes[i].struct.minPosition!, meshes[i].struct.maxPosition!, p.world));
    const o = maxExtent(oldBox), n = maxExtent(newBox);
    return o > 0 && n > 0 && isFinite(o) && isFinite(n) ? o / n : 1;
}

/** Tên khác JSON nhưng cùng số lượng → ghép theo thứ tự tên (cube→cube_1, cube_1→cube_2...), như tool báo. */
function matchNames(pieces: GlbPiece[], jsonNames: string[]) {
    if (jsonNames.every(n => pieces.some(p => isSamePieceName(p.name, n)))) return;
    if (pieces.length !== jsonNames.length) throw new Error(`model ${pieces.length} mesh, JSON ${jsonNames.length} piece và tên không khớp`);
    const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
    const names = jsonNames.slice().sort(cmp);
    pieces.slice().sort((a, b) => cmp(a.name, b.name)).forEach((p, i) => p.name = names[i]);
}

export class RuntimeLevelModel {
    /**
     * Báo tool: thay model thành công + các mesh CHỈ model cũ dùng → khi Export tool xoá tận gốc các mesh này
     * (file không phải chở cả model cũ lẫn model mới). Mesh còn được node khác trong scene dùng thì không báo.
     * Gọi khi oldRoot CÒN trong scene (trước removeFromParent/destroy).
     */
    private static ReportReplaced(oldRoot: Node) {
        const w: any = typeof window !== 'undefined' ? window : null;
        // chỉ khi chạy trong Edit Preview (bản export / iframe của network không có cờ này)
        if (!w || !w.__PLAYABLE_LISTENER_REGISTERED__ || !w.parent || w.parent === w) return;
        // Mesh của cả MeshRenderer lẫn MeshCollider (scene có collider dùng mesh riêng)
        const meshesOf = (root: Node) => root.getComponentsInChildren(MeshRenderer).map(c => ({ c: c as any, u: c.mesh?.uuid }))
            .concat(root.getComponentsInChildren(MeshCollider).map(c => ({ c: c as any, u: c.mesh?.uuid })));
        const inOld = meshesOf(oldRoot);
        const oldComps = new Set(inOld.map(x => x.c));
        const usedElsewhere = new Set(meshesOf(director.getScene()!).filter(x => !oldComps.has(x.c)).map(x => x.u));
        // Array.from, KHÔNG [...new Set()]: build Cocos dịch spread thành [].concat(Set) → gửi [Set] thay vì danh sách uuid
        const meshes = Array.from(new Set(inOld.map(x => x.u))).filter(u => u && !usedElsewhere.has(u));
        w.parent.postMessage({ type: 'level-model-replaced', key: 'levelModel', meshes }, '*');
    }

    /** Đọc param 'levelModel'; có model mới thì dựng node thay oldRoot (cùng cha, vị trí) và trả về node mới. */
    public static Build(oldRoot: Node, jsonNames: string[]): Node {
        // modelFormat:'cocos' → tool nén mesh như Cocos (quantize + meshopt + zlib), nhẹ ~3-4 lần GLB thường.
        // HOOK 3: project tắt module meshopt (Project Settings › Feature Cropping) thì thêm modelEncode: false.
        const url = PlayableConfig.getString('levelModel', '', {
            type: 'model', group: 'Level', label: 'Model (.fbx / .glb)', maxKB: 8192, modelFormat: 'cocos',
        } as any);
        if (!url || !editEnabled()) return oldRoot;
        try {
            const parent = oldRoot.parent;
            if (!parent || !oldRoot.scene) throw new Error('model gốc phải nằm trong scene (có node cha)');
            const pieces = parseGlb(dataUrlToBuffer(url));
            if (!pieces.length) throw new Error('GLB không có mesh');
            matchNames(pieces, jsonNames);

            const meshes = pieces.map(createPieceMesh);
            const k = fitScale(oldRoot, pieces, meshes);
            const tpl = oldRoot.getComponentInChildren(MeshRenderer);
            const root = new Node(oldRoot.name);
            root.layer = oldRoot.layer;
            const q = new Quat(), t = new Vec3(), s = new Vec3();
            const makeNode = (p: GlbPiece, mesh: Mesh, scale: number): Node => {
                const n = new Node(p.name);
                n.layer = oldRoot.layer;
                const mr = n.addComponent(MeshRenderer);
                mr.mesh = mesh;
                if (tpl) {
                    mr.shadowCastingMode = tpl.shadowCastingMode;
                    mr.receiveShadow = tpl.receiveShadow;
                    mr.setSharedMaterial(tpl.sharedMaterial, 0); // game gán lại material theo JSON ở bước setup sau đó
                }
                Mat4.toRTS(p.world, q, t, s);
                n.setRTS(q, t.multiplyScalar(scale), s.multiplyScalar(scale));
                for (const c of p.children) n.addChild(makeNode(c, createPieceMesh(c), 1)); // con đã theo scale của cha
                return n;
            };
            // scale đều quanh gốc model, chỉ áp cho piece cấp trên
            pieces.forEach((p, i) => root.addChild(makeNode(p, meshes[i], k)));
            root.setRTS(oldRoot.rotation, oldRoot.position, oldRoot.scale);
            RuntimeLevelModel.ReportReplaced(oldRoot);          // oldRoot còn trong scene
            const index = oldRoot.getSiblingIndex();
            oldRoot.removeFromParent();
            oldRoot.destroy();
            parent.insertChild(root, index);
            console.log(`[RuntimeLevelModel] dựng ${pieces.length} piece từ GLB, fit scale x${k.toFixed(4)} theo model gốc`);
            return root;
        } catch (e) {
            console.warn('[RuntimeLevelModel] model lỗi, giữ model gốc:', e);
            return oldRoot;
        }
    }
}
```

> Mẫu YarnSort: `HOOK 1` = `import { IsSamePieceName } from './LevelController'`, `HOOK 2` = `() => InitData.editModel`
> (key `editModel` thêm `showIf: 'editModel'` vào meta của `levelModel` để ô model chỉ hiện khi bật công tắc).

---

## 4. Gọi từ game

Gọi `Build` **trước** mọi code dùng model (gán material theo JSON, collider, tutorial, intro…), thường đầu hàm khởi tạo level:

```ts
// LevelController.Init (ví dụ YarnSort)
this.LoadDataPiece();                                           // JSON level (J_piece_list) — có thể cũng thay được trên tool
const names = this.dataPiece.items.map(i => i.namepiece);
this.modelLevel = RuntimeLevelModel.Build(this.modelLevel, names); // model mới hoặc giữ nguyên model gốc
// ... sau đó setup như cũ: material theo JSON, collider, tutorial... (dùng this.modelLevel)
```

JSON level thay được trên tool (khai báo cùng nhóm `Level`, type `json`, đọc **đồng bộ** trước `Build`):

```ts
const s = PlayableConfig.getString('levelPieceJson', '', { type: 'json', group: 'Level', label: 'J_piece_list.json' });
const pieceData = s ? JSON.parse(s) : this.dataPieceJson.json;   // trống → JSON gốc của build
```

---

## 5. Không được làm

| Sai | Hậu quả | Đúng |
|---|---|---|
| `[...new Set(x)]` | build Cocos dịch thành `[].concat(Set)` → tool nhận `[Set]` → log `0 mesh` (tool ≥ 1.3.4 tự xử lý, nhưng vẫn sửa) | `Array.from(new Set(x))` — không spread Set/Map/iterator |
| Gọi `ReportReplaced` sau `removeFromParent` / `destroy` | `oldRoot.scene` null → báo 0 mesh | gọi khi oldRoot còn trong scene (như mẫu) |
| Dùng chung struct cho nhiều mesh | `inflateMesh` sửa struct (`compressed=false`) → mesh thứ 2 không giải nén → lỗi | `ccStruct()` mỗi lần (như mẫu) |
| `g.cc.data = new Uint8Array(buf, offset, len)` (view) | engine đọc `data.buffer` theo offset tuyệt đối → sai dữ liệu khi không nén | `new Uint8Array(buf.slice(...))` (như mẫu) |
| Quên `modelFormat: 'cocos'` | tool gửi GLB float32 → model nặng ~3-4 lần, file export to thêm | giữ nguyên meta như mẫu |
| Model gốc dùng chung mesh với prefab/node khác | Export không xoá được (hoặc xoá làm hỏng node kia) | tách mesh, hoặc chấp nhận model gốc còn trong file |
| Code đọc `mesh.readAttribute(...,'a_position')` của piece mong số thực | mesh nén (cũ lẫn mới) là half-float → trả giá trị 16-bit thô | đọc `mesh.struct.minPosition/maxPosition`, hoặc tự giải half-float |

---

## 6. Kiểm tra (bắt buộc sau khi làm)

1. Build super-html (bản `_min` hoặc network zip đều được), mở `.html` trong tool Edit Preview.
2. Bật công tắc thay model (nếu có), thả `.fbx` (+ `J_piece_list.json`, `J_colors_finish.json`). Log tool phải có:
   ```
   Convert xxx.fbx (… KB) → mesh nén chuẩn Cocos...
     Nén như Cocos (quantize + meshopt + zlib): 646 KB → 203 KB, 80 mesh
   xxx.fbx: 77 mesh, mesh Cocos 242 KB (~332 KB khi nhúng vào HTML)
   Game đã thay levelModel: 52 mesh model gốc sẽ bị xoá tận gốc khi Export
   ```
   - Thấy `ℹ Game chưa khai báo modelFormat:'cocos'` → build chưa có meta `modelFormat` (build lại / sai key).
   - `0 mesh` → xem §5 hàng 1–2.
3. Console game (DevTools, context iframe): `[RuntimeLevelModel] dựng N piece từ GLB, fit scale x…`. Có
   `model lỗi, giữ model gốc: …` → đọc lỗi (thường: tên mesh ≠ JSON và khác số lượng).
4. Export → log `♻ … xoá tận gốc model cũ: N/N mesh, giảm ~X KB`; dung lượng file ≈ gốc − X + (KB model mới trong HTML).
5. Mở file export (không qua tool): model mới hiện đủ màu, phụ kiện, chơi được.

---

## 7. Định dạng `CC_mesh` (tham khảo, tool tạo — game không cần tự tạo)

GLB 2.0, `extensionsRequired: ['CC_mesh']` (game chưa hỗ trợ sẽ từ chối → giữ model gốc, không đọc sai):

```jsonc
{
  "extensions": { "CC_mesh": {            // phần chung mọi mesh
    "version": 1, "quantized": true, "encoded": true, "compressed": true, "primitiveMode": 7, "stride": 16,
    "attributes": [ { "name": "a_position", "format": 29, "isNormalized": false },   // RGB16F
                    { "name": "a_normal",   "format": 29, "isNormalized": false },   // RGB16F
                    { "name": "a_texCoord", "format": 18, "isNormalized": false } ] },// RG16F
  "nodes": [ { "name": "done.129", "translation": [..], "rotation": [..], "scale": [..], "mesh": 0, "children": [..] } ],
  "meshes": [ { "name": "done.129", "primitives": [], "extensions": { "CC_mesh": {
      "bufferView": 0,
      "vertex": [3076, 239],          // [độ dài vertex đã encode, số đỉnh]
      "index": [3076, 299, 798, 2],   // [offset, độ dài đã encode, số index, stride 2|4]
      "min": [-0.37, -0.30, -0.38], "max": [0.37, 0.27, 0.38] } } } ]
}
```

`bufferView` = zlib(vertex đã meshopt-encode ‖ pad 4 ‖ index đã encode); offset/độ dài tính trên dữ liệu **sau** inflate.
Giống hệt struct Cocos lưu cho model import có Mesh Compress (đối chiếu từ build thật).

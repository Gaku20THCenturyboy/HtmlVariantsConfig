/**
 * PlayableConfig - lớp đọc thông số cho Edit Preview (tương thích PlayableLabs-style host).
 *
 * Nguồn giá trị (ưu tiên từ trên xuống):
 *   1. window.mainTheOneSdk.getParameterValue(key)   (do trang editor / host inject)
 *   2. window.__PLAYABLE_PARAMETERS__[key]            (giá trị được bake vào HTML khi export)
 *   3. giá trị mặc định truyền vào (thường là giá trị @property trong Inspector)
 *
 * Cập nhật trực tiếp: host gửi postMessage {type:'parameter-update'} → script host gọi
 * window.mainTheOnePlayable.onParameterUpdated({key}) → PlayableConfig báo cho các listener đã đăng ký.
 *
 * Khi chạy độc lập (không có editor) mọi hàm get đều trả về giá trị mặc định → game chạy y như cũ.
 */

import { Vec2, Vec3 } from 'cc';

type ParamListener = (key: string) => void;

export type ParamType = 'int' | 'float' | 'bool' | 'string' | 'enum' | 'vec2' | 'vec3' | 'image' | 'color' | 'spine' | 'model' | 'json';

/** 1 lựa chọn của thông số enum: 'Hard' hoặc { value: 'Hard', label: 'Khó' }. */
export type EnumOption = string | { value: string | number; label?: string };

/** Metadata để Edit Preview tự render ô chỉnh. Tất cả đều tùy chọn. */
export interface ParamMeta {
    label?: string;
    group?: string;
    type?: ParamType;
    min?: number;
    max?: number;
    step?: number;
    hint?: string;
    maxKB?: number;
    /** Danh sách lựa chọn cho type 'enum' (editor hiện dropdown). */
    options?: EnumOption[];
    /** true: đổi giá trị thì editor reload game (cho key chỉ đọc lúc khởi động). model/json luôn reload. */
    reload?: boolean;
    /** Chỉ hiện ô này trên editor khi điều kiện đúng: 'key' (bool bật), '!key' (bool tắt), 'key=value' (enum/string bằng value).
     *  Chỉ ẩn trên tool — game vẫn nên tự kiểm tra công tắc trước khi dùng giá trị. */
    showIf?: string;
    /** type 'model': 'cocos' = game đọc mesh nén chuẩn Cocos (extension CC_mesh) → tool nén như Cocos Mesh Compress,
     *  model nhẹ ~3-4 lần GLB thường. Code đọc: assets/Playable/LEVEL_MODEL.md. */
    modelFormat?: 'cocos';
    /** type 'model' + modelFormat 'cocos': false = không dùng meshopt encode (project tắt module meshopt). Mặc định true. */
    modelEncode?: boolean;
}

interface SchemaEntry extends ParamMeta {
    key: string;
    type: ParamType;
    default: any;
}

interface ListenerEntry {
    key: string;          // '*' = nghe tất cả
    cb: ParamListener;
    target: any;
}

const w: any = (typeof window !== 'undefined') ? window : {};

export class PlayableConfig {
    /** Phiên bản thư viện. Tăng khi phát hành bản mới (khớp package.json + PLAYABLE_LIB_VERSION trong tool). */
    public static readonly VERSION = '1.4.0';

    private static _listeners: ListenerEntry[] = [];
    private static _installed = false;

    /** Đọc giá trị thô (any). Trả về undefined nếu không có. */
    public static raw(key: string): any {
        try {
            const sdk = w.mainTheOneSdk;
            if (sdk && typeof sdk.getParameterValue === 'function') {
                const v = sdk.getParameterValue(key);
                if (v !== null && v !== undefined && v !== '') return v;
            }
            const params = w.__PLAYABLE_PARAMETERS__;
            if (params && params[key] !== undefined && params[key] !== null && params[key] !== '') {
                return params[key];
            }
        } catch (e) { }
        return undefined;
    }

    /** Có thông số này từ host/editor hay không. */
    public static has(key: string): boolean {
        return this.raw(key) !== undefined;
    }

    public static getNumber(key: string, def: number, meta?: ParamMeta): number {
        this._register(key, 'float', def, meta);
        return this._num(key, def);
    }

    public static getInt(key: string, def: number, meta?: ParamMeta): number {
        this._register(key, 'int', def, meta);
        return Math.round(this._num(key, def));
    }

    private static _num(key: string, def: number): number {
        const v = this.raw(key);
        if (v === undefined) return def;
        const n = typeof v === 'number' ? v : parseFloat(v);
        return isNaN(n) ? def : n;
    }

    public static getBool(key: string, def: boolean, meta?: ParamMeta): boolean {
        this._register(key, 'bool', def, meta);
        const v = this.raw(key);
        if (v === undefined) return def;
        if (typeof v === 'boolean') return v;
        if (typeof v === 'number') return v !== 0;
        const s = String(v).toLowerCase();
        return s === 'true' || s === '1' || s === 'yes';
    }

    /** Ảnh: truyền meta {type:'image'}. Màu: {type:'color'} (dạng #rrggbb).
     *  Spine: {type:'spine'} — chuỗi JSON {json, atlas, textures:{tênFile: dataURL}}. */
    public static getString(key: string, def: string, meta?: ParamMeta): string {
        this._register(key, 'string', def, meta);
        const v = this.raw(key);
        return v === undefined ? def : String(v);
    }

    /**
     * Vector2: tool hiện 2 thanh kéo X/Y (min/max/step áp cho từng trục). Trả về Vec2 mới.
     *   const off = PlayableConfig.getVec2('ctaOffset', this.ctaOffset, { group: 'UI', min: -300, max: 300, step: 1 });
     */
    public static getVec2(key: string, def: Readonly<{ x: number, y: number }>, meta?: ParamMeta): Vec2 {
        const d = [def ? def.x : 0, def ? def.y : 0];
        this._register(key, 'vec2', PlayableConfig._vecStr(d), meta);
        const v = this._vec(key, d);
        return new Vec2(v[0], v[1]);
    }

    /** Vector3: tool hiện 3 thanh kéo X/Y/Z. Trả về Vec3 mới. */
    public static getVec3(key: string, def: Readonly<{ x: number, y: number, z: number }>, meta?: ParamMeta): Vec3 {
        const d = [def ? def.x : 0, def ? def.y : 0, def ? def.z : 0];
        this._register(key, 'vec3', PlayableConfig._vecStr(d), meta);
        const v = this._vec(key, d);
        return new Vec3(v[0], v[1], v[2]);
    }

    /** Giá trị vec trên tool là chuỗi "x,y" / "x,y,z" (cũng nhận mảng hoặc {x,y,z}). Trục lỗi → giữ mặc định. */
    private static _vec(key: string, def: number[]): number[] {
        let v = this.raw(key);
        if (v === undefined) return def;
        if (typeof v === 'string') v = v.split(',');
        else if (typeof v === 'object' && !Array.isArray(v)) v = [v.x, v.y, v.z];
        if (!Array.isArray(v)) return def;
        return def.map((x, i) => { const n = parseFloat(v[i]); return isNaN(n) ? x : n; });
    }

    private static _vecStr(a: number[]): string { return a.map(n => String(n)).join(','); }

    /**
     * Enum (dropdown): trả về value (string) đang chọn; giá trị không nằm trong options → def.
     *   const mode = PlayableConfig.getEnum('difficulty', 'Normal', ['Easy', 'Normal', 'Hard'], { group: 'Gameplay' });
     */
    public static getEnum(key: string, def: string, options: EnumOption[], meta?: ParamMeta): string {
        this._register(key, 'enum', def, Object.assign({}, meta || {}, { type: 'enum', options }));
        const v = this.raw(key);
        if (v === undefined) return def;
        const s = String(v);
        return (options || []).some(o => (typeof o === 'object' && o ? String(o.value) : String(o)) === s) ? s : def;
    }

    /**
     * Enum TypeScript (hoặc cc.Enum): dropdown là tên các phần tử, trả về đúng giá trị enum.
     *   enum Difficulty { Easy, Normal, Hard }
     *   const d = PlayableConfig.getEnumOf('difficulty', Difficulty, this.difficulty, { group: 'Gameplay' });
     */
    public static getEnumOf<E extends { [name: string]: string | number }>(key: string, enumObj: E, def: E[keyof E], meta?: ParamMeta): E[keyof E] {
        const names = Object.keys(enumObj).filter(k => isNaN(Number(k))); // bỏ reverse mapping số → tên
        const defName = names.find(n => enumObj[n] === def) || names[0] || '';
        const name = this.getEnum(key, defName, names, meta);
        return (enumObj as any)[name];
    }

    // ===== Tự khai báo thông số cho Edit Preview =====

    /**
     * Khai báo thông số mà không đọc giá trị — dùng cho key chỉ được đọc muộn
     * (vd wave 3 chỉ đọc khi tới đợt 3) để editor thấy ngay từ đầu. Gọi trong onLoad.
     */
    public static declare(key: string, type: ParamType, def: any, meta?: ParamMeta): void {
        // vec2/vec3: nhận Vec2/Vec3 hoặc {x,y,z} → chuỗi "x,y(,z)"
        if ((type === 'vec2' || type === 'vec3') && def && typeof def === 'object') {
            def = PlayableConfig._vecStr(type === 'vec2' ? [def.x, def.y] : [def.x, def.y, def.z]);
        }
        this._register(key, type, def, meta);
    }

    private static _flushTimer: any = null;

    private static _schema(): { [key: string]: SchemaEntry } {
        return w.__PLAYABLE_SCHEMA__ = w.__PLAYABLE_SCHEMA__ || {};
    }

    private static _register(key: string, type: ParamType, def: any, meta?: ParamMeta): void {
        if (!key) return;
        try {
            const schema = this._schema();
            const cur = schema[key];
            if (!cur) {
                schema[key] = Object.assign({ key, type, default: def }, meta || {});
                if (meta && meta.type) schema[key].type = meta.type;
            } else if (meta) {
                // Lần sau chỉ bổ sung meta, giữ default & type đã ghi lần đầu (trừ khi meta.type chỉ rõ)
                for (const k in meta) if ((meta as any)[k] !== undefined) (cur as any)[k] = (meta as any)[k];
            } else {
                return;
            }
            this._scheduleFlush();
        } catch (e) { }
    }

    private static _scheduleFlush(): void {
        // Chỉ báo lên editor khi chạy trong iframe preview (bản Export không có cờ này)
        if (!w.__PLAYABLE_LISTENER_REGISTERED__ || this._flushTimer) return;
        this._flushTimer = setTimeout(() => {
            this._flushTimer = null;
            this._postSchema();
        }, 200);
    }

    private static _postSchema(): void {
        try {
            if (!w.parent || w.parent === w) return;
            const schema = this._schema();
            const params = Object.keys(schema).map(k => schema[k]);
            w.parent.postMessage({ type: 'parameter-schema', params, lib: 'cocos', version: PlayableConfig.VERSION }, '*');
        } catch (e) { }
    }

    /**
     * Đăng ký nhận thông báo khi thông số thay đổi trên editor.
     * @param key  tên thông số, hoặc '*' để nghe mọi thông số
     * @param target thường là `this` (Component) để off() gọn trong onDestroy
     */
    public static on(key: string, cb: ParamListener, target?: any): void {
        this.install();
        this._listeners.push({ key, cb, target });
    }

    /** Hủy toàn bộ listener của target (gọi trong onDestroy). */
    public static off(target: any): void {
        this._listeners = this._listeners.filter(l => l.target !== target);
    }

    /** Gắn hook window.mainTheOnePlayable.onParameterUpdated (giữ lại handler cũ nếu có). */
    public static install(): void {
        if (this._installed) return;
        this._installed = true;

        const playable = w.mainTheOnePlayable = w.mainTheOnePlayable || {};
        const prev = playable.onParameterUpdated;
        playable.onParameterUpdated = (data: { key: string }) => {
            try { if (typeof prev === 'function') prev(data); } catch (e) { }
            PlayableConfig._emit(data && data.key);
        };

        // Editor hỏi lại danh sách thông số (vd sau khi editor render lại)
        if (w.__PLAYABLE_LISTENER_REGISTERED__ && typeof w.addEventListener === 'function') {
            w.addEventListener('message', (e: any) => {
                const d = e && e.data;
                if (d && d.type === 'parameter-schema-request') PlayableConfig._postSchema();
            });
        }
    }

    private static _emit(key: string): void {
        if (!key) return;
        console.log('[PlayableConfig] parameter updated:', key, '=', this.raw(key));
        // copy để listener có thể off() trong lúc chạy
        const list = this._listeners.slice();
        for (const l of list) {
            if (l.key !== '*' && l.key !== key) continue;
            if (l.target && l.target.isValid === false) continue;
            try { l.cb.call(l.target, key); } catch (e) {
                console.warn('[PlayableConfig] listener error for', key, e);
            }
        }
    }
}

// Cài hook ngay khi module được load để không bỏ lỡ update sớm.
PlayableConfig.install();

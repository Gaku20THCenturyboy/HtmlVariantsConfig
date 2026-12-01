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

type ParamListener = (key: string) => void;

export type ParamType = 'int' | 'float' | 'bool' | 'string' | 'image' | 'color' | 'spine' | 'model' | 'json';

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
    /** true: đổi giá trị thì editor reload game (cho key chỉ đọc lúc khởi động). model/json luôn reload. */
    reload?: boolean;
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
    public static readonly VERSION = '1.1.0';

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

    // ===== Tự khai báo thông số cho Edit Preview =====

    /**
     * Khai báo thông số mà không đọc giá trị — dùng cho key chỉ được đọc muộn
     * (vd wave 3 chỉ đọc khi tới đợt 3) để editor thấy ngay từ đầu. Gọi trong onLoad.
     */
    public static declare(key: string, type: ParamType, def: any, meta?: ParamMeta): void {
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

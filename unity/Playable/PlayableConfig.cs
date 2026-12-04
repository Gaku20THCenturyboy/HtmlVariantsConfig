// PlayableConfig (Unity + Luna) - bản C# tương đương assets/Playable/PlayableConfig.ts bên Cocos.
// Dùng chung tool E:\DicHead\tools\preview-editor (hoặc preview-standalone), KHÔNG cần sửa editor.
//
// Nguồn giá trị (ưu tiên từ trên xuống):
//   1. window.mainTheOneSdk.getParameterValue(key)   (editor / host inject)
//   2. window.__PLAYABLE_PARAMETERS__[key]            (bake vào <head> khi Export)
//   3. def (giá trị Inspector)
// Trong Unity Editor (không phải build Luna) mọi hàm Get trả về def -> game chạy y như cũ.
//
// Live update: editor postMessage -> bootstrap gọi window.mainTheOnePlayable.onParameterUpdated({key})
//   -> PlayableConfig.Emit(key) -> các listener đăng ký bằng On(key | "*", cb, this).
// Tự báo schema: Get/Declare ghi window.__PLAYABLE_SCHEMA__ và postMessage {type:'parameter-schema'} lên editor
//   (chỉ khi có cờ __PLAYABLE_LISTENER_REGISTERED__, tức là đang chạy trong iframe preview).
// Thay ảnh / âm thanh GỐC trong build (chỉ hiện những ô mình chọn): ImageSource(key, ...) / AudioSource(key, clip).

using System;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using UnityEngine;
using UnityEngine.UI;

/// <summary>Metadata để editor tự render ô chỉnh. Mọi field đều tùy chọn (NaN / null = không set).</summary>
public class ParamMeta
{
    public string label;
    public string group;
    /// <summary>int | float | bool | string | enum | vec2 | vec3 | image | color</summary>
    public string type;
    public float min = float.NaN;
    public float max = float.NaN;
    public float step = float.NaN;
    public string hint;
    public int maxKB;
    /// <summary>Danh sách lựa chọn cho type "enum" (editor hiện dropdown).</summary>
    public string[] options;
    /// <summary>true: đổi giá trị thì editor reload game (cho key chỉ đọc lúc khởi động).</summary>
    public bool reload;
    /// <summary>Chỉ hiện ô này trên editor khi điều kiện đúng: "key" (bool bật), "!key" (bool tắt), "key=value" (enum/string bằng value).</summary>
    public string showIf;

    public ParamMeta() { }
    public ParamMeta(string group, string label = null) { this.group = group; this.label = label; }
    public ParamMeta(string group, string label, float min, float max, float step = float.NaN)
    {
        this.group = group; this.label = label; this.min = min; this.max = max; this.step = step;
    }

    public ParamMeta Clone()
    {
        return new ParamMeta { label = label, group = group, type = type, min = min, max = max, step = step, hint = hint, maxKB = maxKB, options = options, reload = reload, showIf = showIf };
    }
}

public static class PlayableConfig
{
    /// <summary>Phiên bản thư viện. Tăng khi phát hành bản mới (khớp package.json + PLAYABLE_LIB_VERSION trong tool).</summary>
    public const string VERSION = "1.2.0";

    class Listener { public string key; public Action<string> cb; public UnityEngine.Object target; }

    static readonly List<Listener> _listeners = new List<Listener>();
    static bool _installed;

    // ================= Đọc giá trị =================

    /// <summary>Giá trị thô dạng string, null nếu editor/host không cung cấp.</summary>
    public static string Raw(string key)
    {
        Install();
#if UNITY_LUNA
        return Bridge.Script.Write<string>("window.__pcu.raw({0})", key);
#else
        return null;
#endif
    }

    public static bool Has(string key) { return Raw(key) != null; }

    public static float GetNumber(string key, float def, ParamMeta meta = null)
    {
        Register(key, "float", Num(def), meta);
        return ReadNum(key, def);
    }

    public static int GetInt(string key, int def, ParamMeta meta = null)
    {
        Register(key, "int", def.ToString(), meta); // int.ToString(IFormatProvider) Luna không hỗ trợ; số nguyên không phụ thuộc culture
        return Mathf.RoundToInt(ReadNum(key, def));
    }

    public static bool GetBool(string key, bool def, ParamMeta meta = null)
    {
        Register(key, "bool", def ? "true" : "false", meta);
        string v = Raw(key);
        if (v == null) return def;
        v = v.ToLower();
        return v == "true" || v == "1" || v == "yes";
    }

    /// <summary>String / màu (meta.type = "color", dạng #rrggbb) / ảnh (meta.type = "image", data URL).</summary>
    public static string GetString(string key, string def, ParamMeta meta = null)
    {
        Register(key, "string", Str(def ?? ""), meta);
        string v = Raw(key);
        return v ?? def;
    }

    public static Color GetColor(string key, Color def, ParamMeta meta = null)
    {
        ParamMeta m = meta != null ? meta.Clone() : new ParamMeta();
        m.type = "color";
        string hex = GetString(key, ToHex(def), m);
        Color c;
        return TryParseHex(hex, out c) ? new Color(c.r, c.g, c.b, def.a) : def;
    }

    /// <summary>Vector2: tool hiện 2 thanh kéo X/Y (min/max/step áp cho từng trục).</summary>
    public static Vector2 GetVector2(string key, Vector2 def, ParamMeta meta = null)
    {
        Register(key, "vec2", Str(Num(def.x) + "," + Num(def.y)), meta);
        float[] v = ReadVec(key, new float[] { def.x, def.y });
        return new Vector2(v[0], v[1]);
    }

    /// <summary>Vector3: tool hiện 3 thanh kéo X/Y/Z.</summary>
    public static Vector3 GetVector3(string key, Vector3 def, ParamMeta meta = null)
    {
        Register(key, "vec3", Str(Num(def.x) + "," + Num(def.y) + "," + Num(def.z)), meta);
        float[] v = ReadVec(key, new float[] { def.x, def.y, def.z });
        return new Vector3(v[0], v[1], v[2]);
    }

    // Giá trị vec trên tool là chuỗi "x,y,z" (dấu '.' thập phân). Trục lỗi -> giữ mặc định.
    static float[] ReadVec(string key, float[] def)
    {
        string raw = Raw(key);
        if (raw == null) return def;
        string[] parts = raw.Split(',');
        float[] outArr = new float[def.Length];
        for (int i = 0; i < def.Length; i++)
        {
            float f;
            outArr[i] = i < parts.Length && float.TryParse(parts[i].Trim(), out f) ? f : def[i];
        }
        return outArr;
    }

    /// <summary>Enum dạng chuỗi (dropdown). Trả về lựa chọn đang chọn; giá trị không nằm trong options -> def.</summary>
    public static string GetEnum(string key, string def, string[] options, ParamMeta meta = null)
    {
        ParamMeta m = meta != null ? meta.Clone() : new ParamMeta();
        m.type = "enum";
        m.options = options;
        Register(key, "enum", Str(def ?? ""), m);
        string v = Raw(key);
        if (v == null || options == null) return def;
        for (int i = 0; i < options.Length; i++) if (options[i] == v) return v;
        return def;
    }

    /// <summary>Enum C#: dropdown là tên các phần tử của T, trả về đúng giá trị enum.
    ///   Difficulty d = PlayableConfig.GetEnum("difficulty", difficulty, new ParamMeta("Gameplay"));</summary>
    public static T GetEnum<T>(string key, T def, ParamMeta meta = null) where T : struct
    {
        string[] names = Enum.GetNames(typeof(T));
        string name = GetEnum(key, def.ToString(), names, meta);
        return name == def.ToString() ? def : (T)Enum.Parse(typeof(T), name);
    }

    // Tự chuyển #rrggbb (không dùng ColorUtility để chắc chạy được trên Luna)
    static string ToHex(Color c)
    {
        return "#" + Hex2(c.r) + Hex2(c.g) + Hex2(c.b);
    }
    static string Hex2(float v)
    {
        const string digits = "0123456789abcdef";
        int n = Mathf.Clamp(Mathf.RoundToInt(v * 255f), 0, 255);
        return "" + digits[n >> 4] + digits[n & 15];
    }
    static bool TryParseHex(string s, out Color c)
    {
        c = Color.white;
        if (string.IsNullOrEmpty(s)) return false;
        if (s[0] == '#') s = s.Substring(1);
        if (s.Length != 6) return false;
        int[] ch = new int[3];
        for (int i = 0; i < 3; i++)
        {
            int hi = HexVal(s[i * 2]), lo = HexVal(s[i * 2 + 1]);
            if (hi < 0 || lo < 0) return false;
            ch[i] = hi * 16 + lo;
        }
        c = new Color(ch[0] / 255f, ch[1] / 255f, ch[2] / 255f, 1f);
        return true;
    }
    static int HexVal(char x)
    {
        if (x >= '0' && x <= '9') return x - '0';
        if (x >= 'a' && x <= 'f') return x - 'a' + 10;
        if (x >= 'A' && x <= 'F') return x - 'A' + 10;
        return -1;
    }

    /// <summary>Mảng: mỗi phần tử 1 ô, key `key_1`, `key_2`... (số phần tử = def.Length).</summary>
    public static int[] GetIntArray(string key, int[] def, ParamMeta meta = null)
    {
        int[] outArr = new int[def != null ? def.Length : 0];
        for (int i = 0; i < outArr.Length; i++)
            outArr[i] = GetInt(key + "_" + (i + 1), def[i], ArrayMeta(key, meta, i));
        return outArr;
    }

    public static float[] GetNumberArray(string key, float[] def, ParamMeta meta = null)
    {
        float[] outArr = new float[def != null ? def.Length : 0];
        for (int i = 0; i < outArr.Length; i++)
            outArr[i] = GetNumber(key + "_" + (i + 1), def[i], ArrayMeta(key, meta, i));
        return outArr;
    }

    /// <summary>Chỉ khai báo (cho key đọc muộn) để editor thấy ngay. Gọi trong Awake/Start.</summary>
    public static void Declare(string key, string type, object def, ParamMeta meta = null)
    {
        string defJson;
        if (def == null) defJson = "\"\"";
        else if (def is bool) defJson = ((bool)def) ? "true" : "false";
        else if (def is int) defJson = ((int)def).ToString();
        else if (def is float) defJson = Num((float)def);
        else if (def is Vector2) { Vector2 v2 = (Vector2)def; defJson = Str(Num(v2.x) + "," + Num(v2.y)); }
        else if (def is Vector3) { Vector3 v3 = (Vector3)def; defJson = Str(Num(v3.x) + "," + Num(v3.y) + "," + Num(v3.z)); }
        else defJson = Str(def.ToString());
        Register(key, type, defJson, meta);
    }

    // ================= Asset gốc trong build (chỉ cần với build Luna) =================
    // Khai báo "ô này = ảnh / âm thanh gốc X". Editor tìm X trong build (theo tên texture/clip) và THAY HẲN X trong file
    // build -> mọi chỗ dùng X đều đổi, file không phình, game không cần code load ảnh.
    // Khi game có khai báo ít nhất 1 ô như vậy, editor CHỈ hiện các ô đã khai báo (ẩn danh sách đầy đủ "Ảnh build" /
    // "Âm thanh build"); muốn hiện lại tất cả: "lunaAssets": {"showAll": true} trong preview.config.json.
    // Gọi trong Awake/Start (object phải đang bật để code chạy). Đổi giá trị trên editor -> iframe reload.

    /// <summary>Ảnh gốc của Image / RawImage / SpriteRenderer / Renderer (mainTexture).</summary>
    public static void ImageSource(string key, Component c, ParamMeta meta = null)
    {
        if (c == null) { Debug.LogWarning("[PlayableConfig] ImageSource(" + key + "): component null"); return; }
        Image img = c as Image;
        if (img != null) { ImageSource(key, img.sprite, meta); return; }
        SpriteRenderer sr = c as SpriteRenderer;
        if (sr != null) { ImageSource(key, sr.sprite, meta); return; }
        RawImage raw = c as RawImage;
        if (raw != null) { ImageSource(key, raw.texture, meta); return; }
        Renderer r = c as Renderer;
        if (r != null && r.sharedMaterial != null) { ImageSource(key, r.sharedMaterial.mainTexture, meta); return; }
        Debug.LogWarning("[PlayableConfig] ImageSource(" + key + "): " + c.name + " không có ảnh (cần Image / RawImage / SpriteRenderer / Renderer)");
    }

    /// <summary>Tự tìm Image / SpriteRenderer / RawImage / Renderer trên GameObject.</summary>
    public static void ImageSource(string key, GameObject go, ParamMeta meta = null)
    {
        if (go == null) { Debug.LogWarning("[PlayableConfig] ImageSource(" + key + "): GameObject null"); return; }
        Component c = go.GetComponent<Image>();
        if (c == null) c = go.GetComponent<SpriteRenderer>();
        if (c == null) c = go.GetComponent<RawImage>();
        if (c == null) c = go.GetComponent<Renderer>();
        ImageSource(key, c, meta);
    }

    public static void ImageSource(string key, Sprite sprite, ParamMeta meta = null)
    {
        if (sprite == null || sprite.texture == null) { Debug.LogWarning("[PlayableConfig] ImageSource(" + key + "): sprite null"); return; }
        Texture t = sprite.texture;
        RegisterSource(key, "image", "tex", t.name, t.width, t.height, sprite.name, meta);
    }

    public static void ImageSource(string key, Texture texture, ParamMeta meta = null)
    {
        if (texture == null) { Debug.LogWarning("[PlayableConfig] ImageSource(" + key + "): texture null"); return; }
        RegisterSource(key, "image", "tex", texture.name, texture.width, texture.height, null, meta);
    }

    /// <summary>Âm thanh gốc (AudioClip). Nên thay bằng MP3.</summary>
    public static void AudioSource(string key, AudioClip clip, ParamMeta meta = null)
    {
        if (clip == null) { Debug.LogWarning("[PlayableConfig] AudioSource(" + key + "): clip null"); return; }
        RegisterSource(key, "audio", "snd", clip.name, 0, 0, null, meta);
    }

    public static void AudioSource(string key, UnityEngine.AudioSource src, ParamMeta meta = null)
    {
        AudioSource(key, src != null ? src.clip : null, meta);
    }

    static void RegisterSource(string key, string type, string kind, string name, int w, int h, string sprite, ParamMeta meta)
    {
        ParamMeta m = meta != null ? meta.Clone() : new ParamMeta();
        m.type = type;
        if (string.IsNullOrEmpty(m.label)) m.label = key;
        if (m.maxKB <= 0) m.maxKB = 2048;
        var src = new StringBuilder("{\"kind\":").Append(Str(kind)).Append(",\"name\":").Append(Str(name ?? ""));
        if (w > 0 && h > 0) src.Append(",\"w\":").Append(w.ToString()).Append(",\"h\":").Append(h.ToString());
        if (!string.IsNullOrEmpty(sprite)) src.Append(",\"sprite\":").Append(Str(sprite));
        src.Append('}');
        Register(key, type, "\"\"", m, "\"htmlOnly\":true,\"lunaSrc\":" + src.ToString());
    }

    static ParamMeta ArrayMeta(string key, ParamMeta meta, int i)
    {
        ParamMeta m = meta != null ? meta.Clone() : new ParamMeta();
        m.label = (meta != null && !string.IsNullOrEmpty(meta.label) ? meta.label : key) + " #" + (i + 1);
        return m;
    }

    static float ReadNum(string key, float def)
    {
        string v = Raw(key);
        if (v == null) return def;
        float f;
        // Không dùng CultureInfo/NumberStyles (Luna không hỗ trợ đủ). Giá trị từ editor luôn dùng dấu '.'
        return float.TryParse(v.Replace(',', '.'), out f) ? f : def;
    }

    // ================= Listener =================

    /// <summary>Nhận thông báo khi editor đổi key ("*" = mọi key). target thường là this.</summary>
    public static void On(string key, Action<string> cb, UnityEngine.Object target = null)
    {
        Install();
        _listeners.Add(new Listener { key = key, cb = cb, target = target });
    }

    /// <summary>BẮT BUỘC gọi trong OnDestroy.</summary>
    public static void Off(UnityEngine.Object target)
    {
        _listeners.RemoveAll(l => l.target == target);
    }

    static void Emit(string key)
    {
        if (string.IsNullOrEmpty(key)) return;
        Debug.Log("[PlayableConfig] parameter updated: " + key + " = " + Short(Raw(key)));
        Listener[] list = _listeners.ToArray(); // listener có thể Off() trong lúc chạy
        for (int i = 0; i < list.Length; i++)
        {
            Listener l = list[i];
            if (l.key != "*" && l.key != key) continue;
            if (!ReferenceEquals(l.target, null) && l.target == null) continue; // đã bị Destroy
            try { l.cb(key); }
            catch (Exception e) { Debug.LogWarning("[PlayableConfig] listener error for " + key + ": " + e); }
        }
    }

    static string Short(string v) { return v != null && v.Length > 60 ? "<" + (v.Length * 3 / 4 / 1024) + "KB data>" : v; }

    // ================= Cầu nối JS (chỉ chạy trong build Luna) =================

    public static void Install()
    {
        if (_installed) return;
        _installed = true;
#if UNITY_LUNA
        Bridge.Script.Eval(JS_RUNTIME.Replace("__PC_VERSION__", VERSION));
        Action<string> cb = Emit;
        Bridge.Script.Write("window.__pcu.hook({0})", cb);
#endif
    }

    static void Register(string key, string type, string defJson, ParamMeta meta, string extraJson = null)
    {
        if (string.IsNullOrEmpty(key)) return;
#if UNITY_LUNA
        Install();
        string metaJson = MetaJson(meta, extraJson);
        Bridge.Script.Write("window.__pcu.reg({0},{1},{2},{3})", key, type, defJson, metaJson);
#endif
    }

    // extraJson: các cặp "k":v viết sẵn, nối thêm vào object meta
    static string MetaJson(ParamMeta m, string extraJson = null)
    {
        if (m == null && string.IsNullOrEmpty(extraJson)) return "";
        if (m == null) m = new ParamMeta();
        var sb = new StringBuilder("{");
        bool first = true;
        Action<string, string> add = (k, v) => { if (!first) sb.Append(','); first = false; sb.Append('"').Append(k).Append("\":").Append(v); };
        if (!string.IsNullOrEmpty(extraJson)) { sb.Append(extraJson); first = false; }
        if (!string.IsNullOrEmpty(m.label)) add("label", Str(m.label));
        if (!string.IsNullOrEmpty(m.group)) add("group", Str(m.group));
        if (!string.IsNullOrEmpty(m.type)) add("type", Str(m.type));
        if (!string.IsNullOrEmpty(m.hint)) add("hint", Str(m.hint));
        if (!float.IsNaN(m.min)) add("min", Num(m.min));
        if (!float.IsNaN(m.max)) add("max", Num(m.max));
        if (!float.IsNaN(m.step)) add("step", Num(m.step));
        if (m.maxKB > 0) add("maxKB", m.maxKB.ToString());
        if (m.reload) add("reload", "true");
        if (!string.IsNullOrEmpty(m.showIf)) add("showIf", Str(m.showIf));
        if (m.options != null)
        {
            var arr = new StringBuilder("[");
            for (int i = 0; i < m.options.Length; i++) { if (i > 0) arr.Append(','); arr.Append(Str(m.options[i] ?? "")); }
            add("options", arr.Append(']').ToString());
        }
        sb.Append('}');
        return sb.ToString();
    }

    // JSON cần dấu '.' thập phân; ToString() trên máy dùng locale dấu ',' (vd vi-VN) thì đổi lại
    static string Num(float f) { return f.ToString().Replace(',', '.'); }

    static string Str(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c == '\n') sb.Append("\\n");
            else if (c == '\r') sb.Append("\\r");
            else if (c < ' ') sb.Append(' ');
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }

    // Logic giống hệt PlayableConfig.ts (raw / _register / _postSchema / install) để editor không phân biệt Cocos hay Unity.
    const string JS_RUNTIME = @"(function () {
  var w = window; if (w.__pcu) return;
  var timer = null;
  function empty(v) { return v === null || v === undefined || v === ''; }
  function schema() { return w.__PLAYABLE_SCHEMA__ = w.__PLAYABLE_SCHEMA__ || {}; }
  function post() {
    try {
      if (!w.parent || w.parent === w) return;
      var s = schema(), a = [];
      for (var k in s) a.push(s[k]);
      w.parent.postMessage({ type: 'parameter-schema', params: a, lib: 'unity', version: '__PC_VERSION__' }, '*');
    } catch (e) { }
  }
  function flush() {
    if (!w.__PLAYABLE_LISTENER_REGISTERED__ || timer) return;
    timer = setTimeout(function () { timer = null; post(); }, 200);
  }
  w.__pcu = {
    raw: function (k) {
      try {
        var v, sdk = w.mainTheOneSdk;
        if (sdk && typeof sdk.getParameterValue === 'function') v = sdk.getParameterValue(k);
        if (empty(v)) { var P = w.__PLAYABLE_PARAMETERS__; v = P ? P[k] : undefined; }
        return empty(v) ? null : String(v);
      } catch (e) { return null; }
    },
    reg: function (k, t, defJson, metaJson) {
      try {
        var s = schema(), cur = s[k], meta = metaJson ? JSON.parse(metaJson) : null, def;
        try { def = JSON.parse(defJson); } catch (e) { def = defJson; }
        if (!cur) {
          cur = s[k] = { key: k, type: t, default: def };
          if (meta) for (var m in meta) cur[m] = meta[m];
        } else if (meta) {
          var changed = false;
          for (var m2 in meta) if (String(cur[m2]) !== String(meta[m2])) { cur[m2] = meta[m2]; changed = true; }
          if (!changed) return;
        } else return;
        flush();
      } catch (e) { }
    },
    hook: function (cb) {
      var pl = w.mainTheOnePlayable = w.mainTheOnePlayable || {};
      var prev = pl.onParameterUpdated;
      pl.onParameterUpdated = function (d) {
        try { if (typeof prev === 'function') prev(d); } catch (e) { }
        try { cb(d && d.key ? String(d.key) : null); } catch (e) { console.warn('[PlayableConfig]', e); }
      };
      if (w.__PLAYABLE_LISTENER_REGISTERED__) w.addEventListener('message', function (e) {
        var d = e && e.data;
        if (d && d.type === 'parameter-schema-request') post();
      });
    }
  };
})();";

    // ================= Ảnh từ data URL =================

    /// <summary>
    /// Tạo Texture2D từ data URL (giá trị của ô type 'image'). Luna load ảnh bất đồng bộ nên phải chạy qua coroutine
    /// (dùng StartCoroutine, không yield thẳng IEnumerator):
    ///   StartCoroutine(PlayableConfig.LoadTexture(url, tex => { ... }));
    /// cb(null) nếu lỗi. Người gọi tự Destroy texture cũ khi thay ảnh mới.
    /// </summary>
    public static IEnumerator LoadTexture(string dataUrl, Action<Texture2D> cb)
    {
        byte[] bytes = DecodeDataUrl(dataUrl);
        int w, h;
        if (bytes == null || !ReadImageSize(bytes, out w, out h))
        {
            Debug.LogWarning("[PlayableConfig] ảnh không hợp lệ (chỉ hỗ trợ data URL png/jpeg)");
            cb(null);
            yield break;
        }
        var tex = new Texture2D(2, 2, TextureFormat.RGBA32, false);
        tex.LoadImage(bytes);
        // Unity: LoadImage đồng bộ. Luna: gán qua <img>.onload -> chờ texture nhận kích thước thật (tối đa ~2s)
        float until = Time.realtimeSinceStartup + 2f;
        while ((tex.width != w || tex.height != h) && Time.realtimeSinceStartup < until) yield return null;
        tex.wrapMode = TextureWrapMode.Clamp;
        cb(tex);
    }

    /// <summary>Sprite từ data URL, pivot giữa. ppu nên = pixelsPerUnit của sprite gốc.</summary>
    public static IEnumerator LoadSprite(string dataUrl, float pixelsPerUnit, Action<Sprite> cb)
    {
        byte[] bytes = DecodeDataUrl(dataUrl);
        int w, h;
        if (bytes == null || !ReadImageSize(bytes, out w, out h))
        {
            Debug.LogWarning("[PlayableConfig] ảnh không hợp lệ (chỉ hỗ trợ data URL png/jpeg)");
            cb(null);
            yield break;
        }
        var tex = new Texture2D(2, 2, TextureFormat.RGBA32, false);
        tex.LoadImage(bytes);
        float until = Time.realtimeSinceStartup + 2f;
        while ((tex.width != w || tex.height != h) && Time.realtimeSinceStartup < until) yield return null;
        tex.wrapMode = TextureWrapMode.Clamp;
        // Rect theo size đọc từ header, phòng khi Luna chưa cập nhật tex.width
        Sprite sp = Sprite.Create(tex, new Rect(0, 0, w, h), new Vector2(0.5f, 0.5f), pixelsPerUnit > 0 ? pixelsPerUnit : 100f);
        sp.name = "PlayableImage_" + (++_spriteSeq);
        cb(sp);
    }
    static int _spriteSeq;

    public static byte[] DecodeDataUrl(string dataUrl)
    {
        if (string.IsNullOrEmpty(dataUrl)) return null;
        int comma = dataUrl.IndexOf(',');
        if (!dataUrl.StartsWith("data:") || comma < 0 || dataUrl.IndexOf(";base64", 0, comma) < 0) return null;
        try { return Convert.FromBase64String(dataUrl.Substring(comma + 1)); }
        catch { return null; }
    }

    /// <summary>Đọc kích thước từ header PNG / JPEG.</summary>
    public static bool ReadImageSize(byte[] b, out int w, out int h)
    {
        w = h = 0;
        if (b == null || b.Length < 24) return false;
        // PNG: IHDR width/height big-endian ở byte 16..23
        if (b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47)
        {
            w = (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19];
            h = (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23];
            return w > 0 && h > 0;
        }
        // JPEG: tìm marker SOF0..SOF15 (trừ C4, C8, CC)
        if (b[0] == 0xFF && b[1] == 0xD8)
        {
            int i = 2;
            while (i + 9 < b.Length)
            {
                if (b[i] != 0xFF) { i++; continue; }
                int marker = b[i + 1];
                int len = (b[i + 2] << 8) | b[i + 3];
                if (marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC)
                {
                    h = (b[i + 5] << 8) | b[i + 6];
                    w = (b[i + 7] << 8) | b[i + 8];
                    return w > 0 && h > 0;
                }
                i += 2 + len;
            }
        }
        return false;
    }
}

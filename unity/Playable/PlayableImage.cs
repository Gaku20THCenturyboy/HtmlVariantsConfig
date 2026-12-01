// PlayableImage (Unity + Luna) - tương đương PlayableImage.ts bên Cocos.
// Gắn vào GameObject có UI.Image, SpriteRenderer hoặc Renderer (3D, thay mainTexture), điền paramKey.
// Ô ảnh tự hiện trên editor (nhóm `group`). Nhiều object dùng chung 1 key được.
// Object ẩn từ đầu (chưa chạy Awake/OnEnable) -> editor chưa thấy key -> khai báo thêm trong preview.config.json.
//
// Component này đổi ảnh LÚC CHẠY (ảnh mới bake vào <head>, ảnh gốc vẫn nằm trong build) cho 1 object cụ thể.
// Muốn THAY HẲN ảnh gốc trong file (nhẹ hơn, mọi chỗ dùng ảnh đó đều đổi) thì không cần component này:
// editor tự liệt kê mọi texture trong build ở nhóm "Ảnh build" (key img:<path Unity>). Xem EDIT_PREVIEW.md mục Unity.

using System.Collections;
using UnityEngine;
using UnityEngine.UI;

public class PlayableImage : MonoBehaviour
{
    public enum SizeMode
    {
        /// <summary>Giữ tỉ lệ, nằm gọn trong khung ảnh gốc</summary>
        FitInside,
        /// <summary>Kéo giãn đúng khung ảnh gốc</summary>
        Stretch,
        /// <summary>Kích thước thật của ảnh mới (UI: SetNativeSize, Sprite: giữ ppu)</summary>
        ImageSize,
    }

    public string paramKey;
    public string group = "UI";
    public string label;
    public SizeMode sizeMode = SizeMode.FitInside;
    public int maxKB = 2048;

    Image _image;
    SpriteRenderer _spriteRenderer;
    Renderer _renderer;

    Sprite _origSprite;
    Texture _origTexture;
    Vector2 _origSizeDelta;
    Vector3 _origScale;
    bool _origPreserveAspect;
    bool _captured;

    string _appliedUrl;  // url đang hiển thị ('' = ảnh gốc)
    string _loadingUrl;  // url đang load
    Texture2D _customTex;
    Sprite _customSprite;

    void Awake()
    {
        Capture();
        if (string.IsNullOrEmpty(paramKey)) return;
        PlayableConfig.Declare(paramKey, "image", "", new ParamMeta
        {
            type = "image",
            group = group,
            label = string.IsNullOrEmpty(label) ? paramKey : label,
            maxKB = maxKB,
            hint = OrigName(),
        });
        PlayableConfig.On(paramKey, k => Apply(), this);
    }

    void OnEnable() { Apply(); }

    void OnDestroy()
    {
        PlayableConfig.Off(this);
        FreeCustom();
    }

    void Capture()
    {
        if (_captured) return;
        _captured = true;
        _image = GetComponent<Image>();
        _spriteRenderer = GetComponent<SpriteRenderer>();
        _renderer = (_image == null && _spriteRenderer == null) ? GetComponent<Renderer>() : null;
        _origScale = transform.localScale;
        if (_image != null)
        {
            _origSprite = _image.sprite;
            _origSizeDelta = _image.rectTransform.sizeDelta;
            _origPreserveAspect = _image.preserveAspect;
        }
        else if (_spriteRenderer != null) _origSprite = _spriteRenderer.sprite;
        else if (_renderer != null && _renderer.sharedMaterial != null) _origTexture = _renderer.sharedMaterial.mainTexture;
    }

    string OrigName()
    {
        if (_origSprite != null) return _origSprite.name;
        if (_origTexture != null) return _origTexture.name;
        return name;
    }

    /// <summary>Áp lại ảnh theo giá trị hiện tại của paramKey.</summary>
    public void Apply()
    {
        if (string.IsNullOrEmpty(paramKey)) return;
        Capture();
        string url = PlayableConfig.Raw(paramKey) ?? "";
        if (url == (_appliedUrl ?? "") || url == _loadingUrl) return;
        if (url == "") { Restore(); return; }
        if (!isActiveAndEnabled) return; // coroutine cần object đang bật -> OnEnable sẽ gọi lại
        _loadingUrl = url;
        StartCoroutine(LoadAndSet(url));
    }

    IEnumerator LoadAndSet(string url)
    {
        float ppu = _origSprite != null ? _origSprite.pixelsPerUnit : 100f;
        Sprite sp = null;
        Texture2D tex = null;
        if (_renderer != null) yield return StartCoroutine(PlayableConfig.LoadTexture(url, t => tex = t));
        else yield return StartCoroutine(PlayableConfig.LoadSprite(url, ppu, s => sp = s));

        if (url != _loadingUrl || this == null) // đã có ảnh mới hơn / object bị huỷ
        {
            if (sp != null) { Destroy(sp.texture); Destroy(sp); }
            if (tex != null) Destroy(tex);
            yield break;
        }
        _loadingUrl = null;
        if (sp == null && tex == null) yield break;

        FreeCustom();
        _appliedUrl = url;
        if (_renderer != null)
        {
            _customTex = tex;
            _renderer.material.mainTexture = tex; // .material tạo instance -> không đụng material dùng chung
        }
        else
        {
            _customSprite = sp;
            _customTex = sp.texture;
            SetSprite(sp);
        }
    }

    void SetSprite(Sprite sp)
    {
        Vector2 newSize = sp.rect.size;
        if (_image != null)
        {
            _image.sprite = sp;
            RectTransform rt = _image.rectTransform;
            rt.sizeDelta = _origSizeDelta;
            _image.preserveAspect = false;
            if (sizeMode == SizeMode.FitInside) _image.preserveAspect = true;
            else if (sizeMode == SizeMode.ImageSize) _image.SetNativeSize();
            return;
        }
        if (_spriteRenderer == null) return;
        _spriteRenderer.sprite = sp;
        transform.localScale = _origScale;
        if (_origSprite == null || sizeMode == SizeMode.ImageSize) return;
        // Đưa kích thước hiển thị về khung của sprite gốc
        Vector2 o = _origSprite.bounds.size, n = sp.bounds.size;
        if (n.x <= 0 || n.y <= 0) return;
        float sx = o.x / n.x, sy = o.y / n.y;
        if (sizeMode == SizeMode.FitInside) sx = sy = Mathf.Min(sx, sy);
        transform.localScale = new Vector3(_origScale.x * sx, _origScale.y * sy, _origScale.z);
    }

    void Restore()
    {
        _loadingUrl = null;
        if (string.IsNullOrEmpty(_appliedUrl)) return;
        _appliedUrl = "";
        if (_image != null)
        {
            _image.sprite = _origSprite;
            _image.rectTransform.sizeDelta = _origSizeDelta;
            _image.preserveAspect = _origPreserveAspect;
        }
        else if (_spriteRenderer != null)
        {
            _spriteRenderer.sprite = _origSprite;
            transform.localScale = _origScale;
        }
        else if (_renderer != null) _renderer.material.mainTexture = _origTexture;
        FreeCustom();
    }

    void FreeCustom()
    {
        if (_customSprite != null) Destroy(_customSprite);
        if (_customTex != null) Destroy(_customTex);
        _customSprite = null;
        _customTex = null;
    }
}

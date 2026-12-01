// Ví dụ: object `cat` có component Image, ảnh nguồn là `catSprite`.
// Edit Preview hiện ô "Con mèo" (key: catSprite). Kéo ảnh mới vào → editor thay hẳn texture của catSprite trong file build,
// cat (và mọi chỗ khác dùng catSprite) hiện ảnh mới. Không cần code load ảnh.
//
// Cách dùng: gắn script này vào 1 GameObject đang bật trong scene,
//   - kéo object con mèo (có Image) vào ô `cat`
//   - kéo sprite con mèo vào ô `catSprite`
// Build Luna + Gaku → mở file html bằng Edit Preview → nhóm "Ảnh" → ô "Con mèo".
// LƯU Ý: GameObject chứa script phải BẬT ngay từ đầu (object ẩn thì Start chưa chạy → editor không thấy khai báo).
// Object cần đổi ảnh bị ẩn lúc đầu → gắn script lên object luôn bật, hoặc gọi ImageSource trong manager (vd PLY12UIManager.Awake).

using UnityEngine;
using UnityEngine.UI;

public class PlayableSourceExample : MonoBehaviour
{
    public Image cat;
    public Sprite catSprite;

    void Start()
    {
        if (cat != null && catSprite != null) cat.sprite = catSprite;
        PlayableConfig.ImageSource("catSprite", catSprite, new ParamMeta("Ảnh", "Con mèo"));
    }
}

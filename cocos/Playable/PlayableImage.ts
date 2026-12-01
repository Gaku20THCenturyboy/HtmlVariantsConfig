import { _decorator, Component, Enum, ImageAsset, Size, Sprite, SpriteFrame, Texture2D, UITransform, assetManager } from 'cc';
import { PlayableConfig } from './PlayableConfig';

const { ccclass, property, menu, requireComponent } = _decorator;

export enum PlayableImageSize {
    /** Giữ khung node cũ, ảnh mới co giãn vừa khít bên trong, giữ tỉ lệ (khuyên dùng cho icon/logo/CTA) */
    FitInside,
    /** Giữ đúng kích thước node cũ, kéo giãn ảnh mới (có thể méo) */
    Stretch,
    /** Dùng kích thước gốc của ảnh mới */
    ImageSize,
}

/**
 * PlayableImage - gắn vào node có Sprite để cho phép Edit Preview thay ảnh.
 *
 * Editor gửi thông số <paramKey> = data URL ảnh (hoặc link ảnh). Rỗng = quay về ảnh gốc.
 * Nhiều node có thể dùng chung 1 paramKey (vd 10 node background).
 *
 * Lưu ý: component chỉ chạy khi node active. Node đang ẩn (vd màn CTA) sẽ nhận ảnh mới
 * ngay khi được bật lên.
 */
@ccclass('PlayableImage')
@menu('Playable/PlayableImage')
@requireComponent(Sprite)
export class PlayableImage extends Component {
    @property({ tooltip: 'Tên thông số trên Edit Preview, vd: CTAIcon, LogoImage, BackgroundImage' })
    public paramKey: string = '';

    @property({ type: Enum(PlayableImageSize), tooltip: 'Cách đặt kích thước khi thay ảnh' })
    public sizeMode: PlayableImageSize = PlayableImageSize.FitInside;

    private _sprite: Sprite = null;
    private _origFrame: SpriteFrame = null;
    private _origSize: Size = null;
    private _origSizeMode: number = 0;
    private _origTrim: boolean = true;
    private _currentUrl: string = '';
    private _customTexture: Texture2D = null;
    private _customFrame: SpriteFrame = null;
    private _inited = false;

    protected onLoad(): void {
        this._sprite = this.getComponent(Sprite);
        const ui = this.getComponent(UITransform);
        this._origFrame = this._sprite.spriteFrame;
        this._origSize = ui ? ui.contentSize.clone() : new Size(100, 100);
        this._origSizeMode = this._sprite.sizeMode;
        this._origTrim = this._sprite.trim;
        this._inited = true;

        if (this.paramKey) {
            PlayableConfig.declare(this.paramKey, 'image', '', { group: 'UI', hint: this.nodePath(), maxKB: 2048 });
            PlayableConfig.on(this.paramKey, () => this.apply(), this);
        }
    }

    protected onEnable(): void {
        // Áp giá trị hiện tại mỗi khi node được bật (bắt kịp thay đổi lúc node đang ẩn)
        this.apply();
    }

    protected onDestroy(): void {
        PlayableConfig.off(this);
        this.releaseCustom();
    }

    /** Đọc thông số và áp ảnh tương ứng. */
    public apply(): void {
        if (!this._inited || !this.paramKey) return;
        const url = PlayableConfig.getString(this.paramKey, '');
        if (url === this._currentUrl) return;
        this._currentUrl = url;

        if (!url) {
            this.restore();
            return;
        }

        assetManager.loadRemote<ImageAsset>(url, { ext: PlayableImage.guessExt(url) }, (err, img) => {
            if (url !== this._currentUrl || !this.isValid) return; // đã có ảnh mới hơn / node bị hủy
            if (err || !img) {
                console.warn('[PlayableImage] load failed:', this.paramKey, err);
                return;
            }
            const tex = new Texture2D();
            tex.image = img;
            const frame = new SpriteFrame();
            frame.texture = tex;

            const oldFrame = this._customFrame, oldTex = this._customTexture;
            this._customTexture = tex;
            this._customFrame = frame;
            this.setFrame(frame, img.width, img.height);
            // Giải phóng ảnh custom trước đó sau khi sprite đã chuyển sang ảnh mới
            if (oldFrame) oldFrame.destroy();
            if (oldTex) oldTex.destroy();
            console.log(`[PlayableImage] ${this.paramKey} -> ${img.width}x${img.height} on ${this.node.name}`);
        });
    }

    private setFrame(frame: SpriteFrame, w: number, h: number): void {
        const ui = this.getComponent(UITransform);
        this._sprite.trim = false;
        this._sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        this._sprite.spriteFrame = frame;
        if (!ui) return;

        const box = this._origSize;
        switch (this.sizeMode) {
            case PlayableImageSize.Stretch:
                ui.setContentSize(box.width, box.height);
                break;
            case PlayableImageSize.ImageSize:
                ui.setContentSize(w, h);
                break;
            default: { // FitInside
                const s = Math.min(box.width / w, box.height / h);
                ui.setContentSize(w * s, h * s);
            }
        }
    }

    private restore(): void {
        const ui = this.getComponent(UITransform);
        this._sprite.trim = this._origTrim;
        this._sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        this._sprite.spriteFrame = this._origFrame;
        if (ui) ui.setContentSize(this._origSize);
        this._sprite.sizeMode = this._origSizeMode;
        this.releaseCustom();
    }

    private releaseCustom(): void {
        if (this._customFrame) { this._customFrame.destroy(); this._customFrame = null; }
        if (this._customTexture) { this._customTexture.destroy(); this._customTexture = null; }
    }

    private nodePath(): string {
        const names: string[] = [];
        let n = this.node;
        while (n && n.parent) { names.unshift(n.name); n = n.parent; }
        return names.join('/');
    }

    private static guessExt(url: string): string {
        const m = /^data:image\/([a-z0-9.+-]+)/i.exec(url);
        if (m) {
            const t = m[1].toLowerCase();
            if (t === 'jpeg' || t === 'jpg') return '.jpg';
            if (t === 'webp') return '.webp';
            return '.png';
        }
        const ext = /\.(png|jpe?g|webp)(\?|#|$)/i.exec(url);
        return ext ? '.' + ext[1].toLowerCase() : '.png';
    }
}

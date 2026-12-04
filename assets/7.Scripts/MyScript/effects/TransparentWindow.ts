/**
 * TransparentWindow — cửa sổ nhìn xuyên kính: tách ảnh cửa sổ thành 2 layer con
 *   Glass (kính xanh + vệt phản chiếu, UIOpacity chỉnh độ trong) vẽ SAU
 *   Frame (khung gỗ + thanh chia ô, luôn giữ độ đục gốc)          vẽ TRƯỚC
 * Sprite gốc trên node cửa sổ bị tắt khi tách thành công (tránh vẽ chồng).
 *
 * Nguồn ảnh 2 layer:
 *   - frameSpriteFrame + glassSpriteFrame gán sẵn trong Inspector -> dùng luôn.
 *   - Không có -> tách sourceSpriteFrame (trống = SpriteFrame của Sprite trên node) lúc chạy game:
 *     vẽ ảnh nguồn lên canvas, đọc RGBA, phân loại pixel kính theo màu (HSV), tạo 2 Texture2D mới.
 *     Chỉ tách 1 lần cho mỗi asset (cache dùng chung giữa các cửa sổ), không đụng texture gốc.
 *
 * Tách pixel (giữ nguyên RGB, chỉ chia alpha; w = mức "là kính" 0..1, mềm ở biên):
 *   frameA = a·(1−w);  glassA = (a − frameA) / (1 − frameA)
 *   -> Glass opacity 255 + Frame đè lên = đúng y ảnh gốc (kể cả pixel anti-alias ở biên) -> không viền / khe.
 *
 * Giới hạn: đọc pixel cần ảnh nguồn là ảnh thường (PNG/JPG) còn giữ dữ liệu trên máy. Texture nén
 * (ETC/ASTC/PVR...) hoặc ImageAsset đã bị giải phóng dữ liệu -> báo lỗi, giữ Sprite gốc; khi đó hãy
 * gán sẵn frameSpriteFrame + glassSpriteFrame.
 *
 * Tương tác ItemController: lúc kéo, ItemGraphic tô bóng mọi Sprite trong đích rồi restoreTargetSprites
 * bật lại hết -> lateUpdate tắt lại Sprite gốc (chỉ kiểm tra cờ enabled, không xử lý pixel).
 */

import {
    _decorator, Color, Component, ImageAsset, Node, Rect, Size, Sorting2D, Sprite, SpriteFrame,
    Texture2D, Tween, tween, UIOpacity, UITransform, Vec2,
} from 'cc';
import { EDITOR } from 'cc/env';

const { ccclass, property, menu } = _decorator;

interface SplitResult { frame: SpriteFrame; glass: SpriteFrame; textures: Texture2D[]; refs: number; }

@ccclass('TransparentWindow')
@menu('Effects/TransparentWindow')
export class TransparentWindow extends Component {

    @property({ type: SpriteFrame, tooltip: 'SpriteFrame cửa sổ gốc. Trống = SpriteFrame của Sprite trên node này.' })
    sourceSpriteFrame: SpriteFrame | null = null;

    @property({ type: SpriteFrame, tooltip: 'SpriteFrame khung cửa tách sẵn (có cả Glass thì không tách lại ảnh gốc).' })
    frameSpriteFrame: SpriteFrame | null = null;

    @property({ type: SpriteFrame, tooltip: 'SpriteFrame kính tách sẵn.' })
    glassSpriteFrame: SpriteFrame | null = null;

    @property({ tooltip: 'Độ đục của kính (UIOpacity 0..255). 0 = trong suốt hẳn, 80 = vừa phải, 255 = như ảnh gốc.', range: [0, 255, 1], slide: true })
    get glassOpacity(): number { return this._glassOpacity; }
    set glassOpacity(v: number) { this.setGlassOpacity(v); }

    @property({ type: Node, tooltip: 'Node kính (Glass). Trống = tự tìm / tạo node con "Glass".' })
    glassNode: Node | null = null;

    @property({ type: Node, tooltip: 'Node khung (Frame). Trống = tự tìm / tạo node con "Frame".' })
    frameNode: Node | null = null;

    @property({ tooltip: 'Tự khởi tạo khi chạy game.' })
    autoInitialize = true;

    @property({ tooltip: 'Debug: log thống kê tách pixel, tô đỏ layer kính (opacity 255) để kiểm tra vùng nhận diện.' })
    debugMode = false;

    @property({ tooltip: 'Màu kính chuẩn (lấy hue để nhận diện kính khi tách ảnh).' })
    glassColor = new Color(105, 136, 176, 255);

    @property({ tooltip: 'Độ lệch hue (0..0.5 = 0..180°) vẫn tính là kính.', range: [0, 0.5, 0.005], slide: true })
    colorTolerance = 0.08;

    @property({ tooltip: 'Độ rộng vùng chuyển mềm kính / gỗ khi tách (xử lý pixel anti-alias ở biên).', range: [0.005, 0.3, 0.005], slide: true })
    edgeTolerance = 0.05;

    @property private _glassOpacity = 80;

    /** Cache kết quả tách theo asset nguồn + thông số -> nhiều cửa sổ dùng chung 1 asset chỉ tách 1 lần. */
    private static cache = new Map<string, SplitResult>();

    private cacheKey: string | null = null;
    private sourceSprite: Sprite | null = null;
    private ready = false;

    protected onLoad(): void {
        if (EDITOR) { this.applyOpacityToNode(); return; }
        if (this.autoInitialize) this.initialize();
    }

    /** Khởi tạo cửa sổ: lấy / tách 2 SpriteFrame, dựng node Glass + Frame, tắt Sprite gốc. Gọi lại nhiều lần an toàn. */
    initialize(): boolean {
        this.sourceSprite = this.getComponent(Sprite);
        const source = this.sourceSpriteFrame ?? this.sourceSprite?.spriteFrame ?? null;

        let frame = this.frameSpriteFrame, glass = this.glassSpriteFrame;
        if (!frame || !glass) {
            const split = this.splitSpriteFrame(source);
            if (!split) return false;   // đã báo lỗi, giữ nguyên Sprite gốc
            frame = split.frame; glass = split.glass;
        }

        const glassNode = this.createGlassNode();
        const frameNode = this.createFrameNode();
        glassNode.getComponent(Sprite)!.spriteFrame = glass;
        frameNode.getComponent(Sprite)!.spriteFrame = frame;
        glassNode.active = true;
        frameNode.active = true;
        if (this.sourceSprite) this.sourceSprite.enabled = false;
        this.ready = true;
        this.applyOpacityToNode();
        if (this.debugMode) {
            glassNode.getComponent(Sprite)!.color = new Color(255, 60, 60, 255);
            glassNode.getComponent(UIOpacity)!.opacity = 255;
        }
        return true;
    }

    /**
     * Tách SpriteFrame cửa sổ thành Frame + Glass (cùng kích thước, rect, offset, rotate với ảnh gốc).
     * Trả null + báo lỗi nếu không đọc được pixel.
     */
    splitSpriteFrame(source: SpriteFrame | null = this.sourceSpriteFrame ?? this.getComponent(Sprite)?.spriteFrame ?? null): { frame: SpriteFrame; glass: SpriteFrame } | null {
        const tag = '[TransparentWindow] ' + this.node.name + ': ';
        if (!source) { console.error(tag + 'không có SpriteFrame nguồn.'); return null; }

        const key = source.uuid + '|' + this.glassColor.toHEX() + '|' + this.colorTolerance + '|' + this.edgeTolerance;
        if (this.cacheKey === key) {
            const own = TransparentWindow.cache.get(key);
            if (own) return own;
        }
        const cached = TransparentWindow.cache.get(key);
        if (cached) {
            this.releaseCache();
            cached.refs++;
            this.cacheKey = key;
            return cached;
        }

        const pixels = TransparentWindow.readPixels(source, tag);
        if (!pixels) return null;
        const { data, width, height } = pixels;

        const frameData = new Uint8Array(data.length);
        const glassData = new Uint8Array(data.length);
        const refHue = rgbToHsv(this.glassColor.r / 255, this.glassColor.g / 255, this.glassColor.b / 255)[0];
        const tol = this.colorTolerance, e = this.edgeTolerance, minSat = 0.18;
        let glassCount = 0, edgeCount = 0;
        for (let i = 0; i < data.length; i += 4) {
            const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
            frameData[i] = glassData[i] = r;
            frameData[i + 1] = glassData[i + 1] = g;
            frameData[i + 2] = glassData[i + 2] = b;
            if (a === 0) continue;   // alpha 0 giữ 0 ở cả 2 layer
            const [h, s] = rgbToHsv(r / 255, g / 255, b / 255);
            let dh = Math.abs(h - refHue);
            dh = Math.min(dh, 1 - dh);
            const w = (1 - smoothstep(tol, tol + e, dh)) * smoothstep(minSat - e, minSat + e, s);
            const A = a / 255;
            const fA = A * (1 - w);
            const gA = fA >= 1 ? 0 : (A - fA) / (1 - fA);
            frameData[i + 3] = Math.round(fA * 255);
            glassData[i + 3] = Math.round(gA * 255);
            if (w >= 0.99) glassCount++; else if (w > 0.01) edgeCount++;
        }
        if (glassCount === 0) {
            console.error(tag + 'không tìm thấy pixel kính (kiểm tra glassColor / colorTolerance). Giữ Sprite gốc.');
            return null;
        }

        const frameTex = TransparentWindow.makeTexture(frameData, width, height);
        const glassTex = TransparentWindow.makeTexture(glassData, width, height);
        const result: SplitResult = {
            frame: TransparentWindow.makeFrame(source, frameTex, source.name + '_frame'),
            glass: TransparentWindow.makeFrame(source, glassTex, source.name + '_glass'),
            textures: [frameTex, glassTex],
            refs: 1,
        };
        this.releaseCache();
        TransparentWindow.cache.set(key, result);
        this.cacheKey = key;
        if (this.debugMode) console.log(tag + `tách ${width}x${height}: ${glassCount} px kính, ${edgeCount} px biên.`);
        return result;
    }

    /** Tạo (hoặc lấy lại) node con Frame — vẽ trên Glass, giữ độ đục gốc. */
    createFrameNode(): Node {
        if (!this.frameNode || !this.frameNode.isValid) this.frameNode = this.setupLayer('Frame', 1);
        return this.frameNode;
    }

    /** Tạo (hoặc lấy lại) node con Glass — vẽ sau Frame, có UIOpacity. */
    createGlassNode(): Node {
        if (!this.glassNode || !this.glassNode.isValid) this.glassNode = this.setupLayer('Glass', 0);
        if (!this.glassNode.getComponent(UIOpacity)) this.glassNode.addComponent(UIOpacity);
        return this.glassNode;
    }

    setGlassOpacity(value: number): void {
        this._glassOpacity = Math.max(0, Math.min(255, Math.round(value)));
        if (this.glassNode) Tween.stopAllByTarget(this.glassNode.getComponent(UIOpacity));
        this.applyOpacityToNode();
    }

    getGlassOpacity(): number {
        return this._glassOpacity;
    }

    /** Đổi độ đục kính mượt bằng Tween (chỉ đổi UIOpacity, không xử lý lại texture). */
    fadeGlassOpacity(targetOpacity: number, duration: number): void {
        const op = this.glassNode?.getComponent(UIOpacity);
        const target = Math.max(0, Math.min(255, Math.round(targetOpacity)));
        this._glassOpacity = target;
        if (!op) return;
        Tween.stopAllByTarget(op);
        if (duration <= 0) { op.opacity = target; return; }
        tween(op).to(duration, { opacity: target }).start();
    }

    /** Trả cửa sổ về ban đầu: bật lại Sprite gốc, tắt 2 layer. */
    restoreOriginal(): void {
        this.ready = false;
        if (this.sourceSprite) this.sourceSprite.enabled = true;
        if (this.glassNode?.isValid) this.glassNode.active = false;
        if (this.frameNode?.isValid) this.frameNode.active = false;
    }

    protected lateUpdate(): void {
        // restoreTargetSprites (ItemGraphic) bật lại mọi Sprite của đích -> giữ Sprite gốc tắt
        if (this.ready && this.sourceSprite && this.sourceSprite.enabled) this.sourceSprite.enabled = false;
    }

    protected onDestroy(): void {
        if (this.glassNode?.isValid) Tween.stopAllByTarget(this.glassNode.getComponent(UIOpacity));
        this.releaseCache();
    }

    // ------------------------------------------------------------------ nội bộ

    private applyOpacityToNode(): void {
        const op = this.glassNode?.getComponent(UIOpacity);
        if (op) op.opacity = this._glassOpacity;
    }

    /** Node con cùng kích thước / anchor / layer với node cửa sổ, vị trí 0, Sorting2D = order cửa sổ + offset. */
    private setupLayer(name: string, orderOffset: number): Node {
        let n = this.node.getChildByName(name);
        if (!n) {
            n = new Node(name);
            this.node.addChild(n);
        }
        n.layer = this.node.layer;
        n.setPosition(0, 0, 0);
        n.setRotationFromEuler(0, 0, 0);
        n.setScale(1, 1, 1);
        const src = this.node.getComponent(UITransform)!;
        const ui = n.getComponent(UITransform) ?? n.addComponent(UITransform);
        ui.setContentSize(src.contentSize);
        ui.setAnchorPoint(src.anchorPoint);
        const sp = n.getComponent(Sprite) ?? n.addComponent(Sprite);
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        sp.type = Sprite.Type.SIMPLE;
        if (this.sourceSprite) sp.trim = this.sourceSprite.trim;
        const baseSort = this.node.getComponent(Sorting2D);
        if (baseSort) {
            const so = n.getComponent(Sorting2D) ?? n.addComponent(Sorting2D);
            so.sortingLayer = baseSort.sortingLayer;
            so.sortingOrder = baseSort.sortingOrder + orderOffset;
        }
        return n;
    }

    private releaseCache(): void {
        const key = this.cacheKey;
        if (!key) return;
        this.cacheKey = null;
        const c = TransparentWindow.cache.get(key);
        if (!c || --c.refs > 0) return;
        TransparentWindow.cache.delete(key);
        c.frame.destroy();
        c.glass.destroy();
        for (const t of c.textures) t.destroy();
    }

    /** Đọc RGBA đúng vùng SpriteFrame trong texture (atlas / rotate / trim: lấy nguyên vùng rect như lưu trong texture). */
    private static readPixels(sf: SpriteFrame, tag: string): { data: Uint8ClampedArray | Uint8Array; width: number; height: number } | null {
        const tex = sf.texture as Texture2D;
        const image: ImageAsset | null = tex && (tex as any).image ? (tex as any).image : null;
        if (!image) { console.error(tag + 'texture không có ImageAsset -> không đọc được pixel. Hãy gán sẵn frameSpriteFrame + glassSpriteFrame.'); return null; }
        if (image.isCompressed) { console.error(tag + 'texture bị nén (' + image.format + ') -> không đọc được pixel. Hãy gán sẵn frameSpriteFrame + glassSpriteFrame.'); return null; }

        const rect = sf.rect;
        // Vùng thực trong texture: frame bị xoay 90° trong atlas thì rộng/cao đổi chỗ
        const w = sf.rotated ? rect.height : rect.width;
        const h = sf.rotated ? rect.width : rect.height;
        const x = rect.x, y = rect.y;
        const raw: any = image.data;
        if (!raw) { console.error(tag + 'dữ liệu ảnh đã bị giải phóng (CLEANUP_IMAGE_CACHE?) -> không đọc được pixel. Hãy gán sẵn frameSpriteFrame + glassSpriteFrame.'); return null; }

        // Ảnh thô RGBA8888
        if (ArrayBuffer.isView(raw)) {
            if (image.format !== Texture2D.PixelFormat.RGBA8888) { console.error(tag + 'định dạng pixel ' + image.format + ' không hỗ trợ (cần RGBA8888).'); return null; }
            const src = raw as Uint8Array, tw = image.width;
            const out = new Uint8Array(w * h * 4);
            for (let row = 0; row < h; row++) out.set(src.subarray(((y + row) * tw + x) * 4, ((y + row) * tw + x + w) * 4), row * w * 4);
            return { data: out, width: w, height: h };
        }
        // HTMLImageElement / HTMLCanvasElement / ImageBitmap -> vẽ lên canvas rồi đọc
        if (typeof document === 'undefined') { console.error(tag + 'môi trường không có document/canvas -> không đọc được pixel.'); return null; }
        try {
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) { console.error(tag + 'không tạo được canvas 2D.'); return null; }
            ctx.drawImage(raw, x, y, w, h, 0, 0, w, h);
            const id = ctx.getImageData(0, 0, w, h);
            canvas.width = canvas.height = 0;
            return { data: id.data, width: w, height: h };
        } catch (err) {
            console.error(tag + 'đọc pixel thất bại (ảnh khác nguồn / canvas bị chặn): ' + err + '. Hãy gán sẵn frameSpriteFrame + glassSpriteFrame.');
            return null;
        }
    }

    private static makeTexture(data: Uint8Array, width: number, height: number): Texture2D {
        const img = new ImageAsset({ _data: data, _compressed: false, width, height, format: Texture2D.PixelFormat.RGBA8888 });
        const tex = new Texture2D();
        tex.image = img;
        tex.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR);
        tex.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE);
        return tex;
    }

    /** SpriteFrame mới trên texture tách, giữ nguyên kích thước gốc / offset (trim) / rotate của frame nguồn. */
    private static makeFrame(src: SpriteFrame, tex: Texture2D, name: string): SpriteFrame {
        const sf = new SpriteFrame();
        sf.reset({
            texture: tex,
            rect: new Rect(0, 0, src.rect.width, src.rect.height),
            originalSize: new Size(src.originalSize.width, src.originalSize.height),
            offset: new Vec2(src.offset.x, src.offset.y),
            isRotate: src.rotated,
        });
        sf.name = name;
        return sf;
    }
}

function smoothstep(e0: number, e1: number, x: number): number {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
}

/** RGB 0..1 -> [h, s, v] 0..1. */
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d > 1e-10) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h /= 6;
        if (h < 0) h += 1;
    }
    return [h, max > 1e-10 ? d / max : 0, max];
}

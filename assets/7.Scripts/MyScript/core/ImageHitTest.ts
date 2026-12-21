/**
 * ImageHitTest — bắt chạm theo ẢNH thay cho Collider2D.
 *
 *   - rect  : điểm chạm nằm trong khung (UITransform) của một Sprite đang hiện.
 *   - pixel : như rect, rồi tra kênh alpha của texture tại điểm chạm -> chỗ trong suốt không bắt chạm
 *             (chạm xuyên xuống item bên dưới).
 *
 * Alpha đọc 1 lần cho mỗi texture (vẽ ảnh nguồn ra canvas -> getImageData) rồi cache, chỉ giữ kênh alpha.
 * Hỗ trợ: anchor, scale/flip/xoay node (đổi về toạ độ local), spriteFrame trong atlas (rect + rotated),
 * trim (offset / originalSize), Dynamic Atlas (đọc texture GỐC qua spriteFrame.original).
 * Texture không đọc được pixel (nén GPU, render texture...) -> coi như trúng nếu trong khung (giống rect).
 */

import { Enum, Mat4, Node, Sprite, SpriteFrame, Texture2D, UITransform, Vec3 } from 'cc';

/** Cách item bắt chạm (ItemManager.itemHitMode). */
export enum ItemHitMode {
    /** Chạm vào phần ảnh có màu (bỏ qua chỗ trong suốt). */
    Pixel = 0,
    /** Chạm vào khung chữ nhật của ảnh. */
    ImageRect = 1,
    /** Như cũ: khung Collider2D trên node item. */
    Collider = 2,
}
Enum(ItemHitMode);

/** Alpha của 1 texture: w×h byte, hàng 0 = hàng TRÊN CÙNG của ảnh. null = không đọc được. */
interface AlphaMap { w: number; h: number; data: Uint8Array; }

const tmpMat = new Mat4();
const tmpLocal = new Vec3();

export class ImageHitTest {
    private static cache = new Map<Texture2D, AlphaMap | null>();
    private static canvas: HTMLCanvasElement | null = null;

    /**
     * Có chạm trúng ảnh của `root` (Sprite của chính nó + con cháu đang hiện) không.
     * pixel = false: chỉ xét khung ảnh. padding: nới vùng chạm thêm N px (toạ độ local của Sprite).
     */
    static hit(root: Node, worldPos: Vec3, pixel: boolean, alphaThreshold: number, padding: number): boolean {
        const sprites = root.getComponentsInChildren(Sprite);
        for (const s of sprites) {
            if (!s.enabledInHierarchy || !s.spriteFrame) continue;
            if (ImageHitTest.hitSprite(s, worldPos, pixel, alphaThreshold, padding)) return true;
        }
        return false;
    }

    /** Có Sprite nào đang hiện để bắt chạm không (không có -> nơi gọi tự lùi về cách khác). */
    static hasImage(root: Node): boolean {
        return root.getComponentsInChildren(Sprite).some((s) => s.enabledInHierarchy && !!s.spriteFrame);
    }

    static hitSprite(s: Sprite, worldPos: Vec3, pixel: boolean, alphaThreshold: number, padding: number): boolean {
        const ut = s.node.getComponent(UITransform);
        const sf = s.spriteFrame;
        if (!ut || !sf) return false;

        // Ảnh đang bị thu về 0 (item ẩn bằng scale 0 chờ hộp nhả, pop-in...): ma trận suy biến, invert ra 0
        // -> MỌI điểm chạm quy về tâm ảnh và "trúng" khắp màn hình (giành chạm của nút Install...). Bỏ qua.
        const m = s.node.worldMatrix;
        if (Math.abs(m.m00 * m.m05 - m.m01 * m.m04) < 1e-6) return false;

        // world -> local (ma trận nghịch đảo của node: xử lý luôn scale âm / xoay)
        Mat4.invert(tmpMat, m);
        Vec3.transformMat4(tmpLocal, worldPos, tmpMat);

        const w = ut.width, h = ut.height;
        if (w <= 0 || h <= 0) return false;
        // toạ độ trong khung, (0,0) = góc dưới-trái
        const lx = tmpLocal.x + ut.anchorX * w;
        const ly = tmpLocal.y + ut.anchorY * h;
        if (lx < -padding || lx > w + padding || ly < -padding || ly > h + padding) return false;
        if (!pixel) return true;

        // chỉ tra pixel cho Sprite kiểu SIMPLE (sliced/tiled/filled: khung là đủ)
        if (s.type !== Sprite.Type.SIMPLE) return true;

        const map = ImageHitTest.getAlpha(sf);
        if (!map) return true;   // không đọc được pixel -> coi như trúng trong khung

        // Ảnh đã trim: phần hiện (rect) nằm giữa originalSize, lệch theo offset. Node có thể bị kéo giãn
        // (sizeMode CUSTOM) -> đổi điểm chạm về hệ px của originalSize (trim = false thì phần trong suốt
        // vẫn nằm trong khung, nên luôn quy về originalSize).
        const orig = sf.originalSize;
        const rect = sf.rect;
        const useOrig = !s.trim;
        const fullW = useOrig ? orig.width : rect.width;
        const fullH = useOrig ? orig.height : rect.height;
        const px = (lx / w) * fullW;           // px tính từ trái
        const pyBottom = (ly / h) * fullH;     // px tính từ dưới

        // vị trí của rect (phần ảnh thật) bên trong originalSize, tính từ trái / dưới
        const rx0 = useOrig ? (orig.width - rect.width) / 2 + sf.offset.x : 0;
        const ry0 = useOrig ? (orig.height - rect.height) / 2 + sf.offset.y : 0;

        const pad = padding * (fullW / w);
        return ImageHitTest.sampleRegion(map, sf, px - rx0, pyBottom - ry0, rect.width, rect.height, pad, alphaThreshold);
    }

    /**
     * Tra alpha tại (u, vBottom) trong phần ảnh thật (rw×rh, gốc dưới-trái). pad > 0: lấy thêm vài điểm
     * xung quanh (vòng tròn bán kính pad) — trúng 1 điểm là trúng.
     */
    private static sampleRegion(map: AlphaMap, sf: SpriteFrame, u: number, vBottom: number,
                                rw: number, rh: number, pad: number, threshold: number): boolean {
        if (ImageHitTest.alphaAt(map, sf, u, vBottom, rw, rh) > threshold) return true;
        if (pad < 1) return false;
        const steps = 8;
        for (const r of [pad * 0.5, pad]) {
            for (let k = 0; k < steps; k++) {
                const a = (k / steps) * Math.PI * 2;
                if (ImageHitTest.alphaAt(map, sf, u + Math.cos(a) * r, vBottom + Math.sin(a) * r, rw, rh) > threshold) return true;
            }
        }
        return false;
    }

    /** Alpha (0..255) tại điểm (u, v) trong rect của spriteFrame (gốc dưới-trái), ngoài rect = 0. */
    private static alphaAt(map: AlphaMap, sf: SpriteFrame, u: number, vBottom: number, rw: number, rh: number): number {
        if (u < 0 || vBottom < 0 || u >= rw || vBottom >= rh) return 0;
        const vTop = rh - vBottom;   // tính từ trên xuống (hệ ảnh)
        const r = ImageHitTest.sourceRect(sf);
        let tx: number, ty: number;
        if (sf.rotated) {
            // Atlas xoay (theo SpriteFrame._calculateUV): trong texture rect có kích thước rh × rw,
            // góc dưới-trái ảnh = (x, y) texture, đi lên theo ảnh = sang phải trong texture, sang phải = xuống.
            tx = r.x + vBottom;
            ty = r.y + u;
        } else {
            tx = r.x + u;
            ty = r.y + vTop;
        }
        const ix = Math.floor(tx), iy = Math.floor(ty);
        if (ix < 0 || iy < 0 || ix >= map.w || iy >= map.h) return 0;
        return map.data[iy * map.w + ix];
    }

    // ======================================================== đọc alpha của texture
    /** Texture + rect gốc (bỏ qua Dynamic Atlas: atlas động là RenderTexture, không đọc pixel được). */
    private static sourceTexture(sf: SpriteFrame): Texture2D | null {
        const original = (sf as any).original as { _texture?: Texture2D } | null;
        const tex = (original?._texture ?? sf.texture) as Texture2D;
        return tex instanceof Texture2D ? tex : null;
    }

    private static sourceRect(sf: SpriteFrame): { x: number; y: number } {
        const original = (sf as any).original as { _x?: number; _y?: number } | null;
        if (original && original._x !== undefined) return { x: original._x, y: original._y ?? 0 };
        return { x: sf.rect.x, y: sf.rect.y };
    }

    private static getAlpha(sf: SpriteFrame): AlphaMap | null {
        const tex = ImageHitTest.sourceTexture(sf);
        if (!tex) return null;
        if (ImageHitTest.cache.has(tex)) return ImageHitTest.cache.get(tex)!;
        const map = ImageHitTest.readAlpha(tex);
        ImageHitTest.cache.set(tex, map);
        if (!map) console.warn(`[ImageHitTest] Không đọc được pixel của texture "${tex.name}" -> bắt chạm theo khung ảnh.`);
        return map;
    }

    private static readAlpha(tex: Texture2D): AlphaMap | null {
        try {
            const source = (tex.image as any)?.data as CanvasImageSource | ArrayBufferView | null;
            const w = tex.width, h = tex.height;
            if (!source || w <= 0 || h <= 0) return null;

            // Ảnh dạng dữ liệu thô RGBA (Uint8Array)
            if (ArrayBuffer.isView(source)) {
                const raw = source as Uint8Array;
                if (raw.length < w * h * 4) return null;
                const data = new Uint8Array(w * h);
                for (let i = 0; i < w * h; i++) data[i] = raw[i * 4 + 3];
                return { w, h, data };
            }

            if (typeof document === 'undefined') return null;
            const canvas = ImageHitTest.canvas ?? (ImageHitTest.canvas = document.createElement('canvas'));
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true } as any) as CanvasRenderingContext2D | null;
            if (!ctx) return null;
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(source as CanvasImageSource, 0, 0, w, h);
            const rgba = ctx.getImageData(0, 0, w, h).data;
            const data = new Uint8Array(w * h);
            for (let i = 0; i < w * h; i++) data[i] = rgba[i * 4 + 3];
            // giải phóng bộ nhớ canvas
            canvas.width = canvas.height = 1;
            return { w, h, data };
        } catch (e) {
            console.warn('[ImageHitTest] Lỗi đọc pixel:', e);
            return null;
        }
    }
}

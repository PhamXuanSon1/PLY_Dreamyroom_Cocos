/**
 * WindowExcludeMask — khoét lỗ trên các sprite "excludedNodes" (vd tường `base`) đúng hình KÍNH cửa sổ,
 * để nhìn qua kính thấy nền / tuyết phía sau thay vì thấy tường.
 *
 * Cách làm (chỉ dùng API Cocos 3.8.8, không shader / RenderTexture / camera phụ):
 *   - Tạo 1 node Mask (type SPRITE_STENCIL, inverted = true, spriteFrame = SpriteFrame kính).
 *   - Đưa các excludedNodes vào làm con của Mask (giữ nguyên world transform) -> chúng chỉ được vẽ
 *     ở NGOÀI vùng kính (alpha kính > alphaThreshold).
 *   - Node Mask luôn bám theo world transform + size + anchor của node Glass (kể cả khi cửa sổ khác cha),
 *     các excludedNodes được bù lại world transform nên không bị xê dịch khi Mask di chuyển.
 *   - SpriteFrame kính: lấy từ glassSpriteFrame (gán tay) hoặc Sprite của glassNode (TransparentWindow
 *     tách ra lúc chạy). Chưa có SpriteFrame kính / cửa sổ chưa hiện (chưa ghép) -> Mask tắt, tường vẽ bình thường.
 *
 * Lưu ý Sorting2D: lúc vào Mask engine flush hàng đợi Sorting2D, nhóm [Mask + con] được sort riêng
 * rồi vẽ tại vị trí của Mask trong Hierarchy. Node Mask được gắn Sorting2D = (order nhỏ nhất của con) - 1
 * để stencil luôn được vẽ TRƯỚC các con.
 */

import { _decorator, Component, Mask, Mat4, Node, Quat, Size, Sorting2D, Sprite, SpriteFrame, UITransform, Vec2, Vec3 } from 'cc';

const { ccclass, property, menu } = _decorator;

interface OriginalPlace {
    node: Node;
    parent: Node | null;
    index: number;
}

@ccclass('WindowExcludeMask')
@menu('Effects/WindowExcludeMask')
export class WindowExcludeMask extends Component {

    @property({ type: Node, tooltip: 'Node cửa sổ (vd cuaso1Place). Mask chỉ bật khi node này đang hiện (activeInHierarchy).' })
    windowNode: Node | null = null;

    @property({ type: Node, tooltip: 'Node kính (Glass) — Mask bám theo world transform / size / anchor của node này. Trống = windowNode.' })
    glassNode: Node | null = null;

    @property({ type: SpriteFrame, tooltip: 'SpriteFrame kính dùng làm hình khoét. Trống = lấy SpriteFrame đang gán trên Sprite của glassNode (TransparentWindow tách lúc chạy).' })
    glassSpriteFrame: SpriteFrame | null = null;

    @property({ type: Node, tooltip: 'Node Mask. Trống = tự tạo node "WindowExcludeMask" tại vị trí của excludedNodes[0] trong Hierarchy.' })
    maskNode: Node | null = null;

    @property({ type: [Node], tooltip: 'Các node bị khoét lỗ (không nhìn thấy qua kính), vd base.' })
    excludedNodes: Node[] = [];

    @property({ tooltip: 'Pixel kính có alpha > ngưỡng này thì khoét. 0.1 = cả phần kính mờ cũng khoét.', range: [0, 1, 0.01], slide: true })
    alphaThreshold = 0.1;

    @property({ tooltip: 'Tự khởi tạo khi chạy game.' })
    autoInitialize = true;

    @property({ tooltip: 'Tự bám theo cửa sổ khi cửa sổ di chuyển / xoay / scale (chỉ cập nhật khi có thay đổi).' })
    autoSyncTransform = true;

    @property({ tooltip: 'TRUE: chỉ khoét khi windowNode đang hiện (vd sau khi ghép cửa sổ). FALSE: khoét luôn.' })
    onlyWhenWindowActive = true;

    @property({ tooltip: 'Log trạng thái bật / tắt Mask, SpriteFrame dùng, số node bị khoét.' })
    debugMode = false;

    private mask: Mask | null = null;
    private sorting: Sorting2D | null = null;
    private createdMaskNode = false;
    private initialized = false;
    private userEnabled = true;
    private applied = false;
    private originals: OriginalPlace[] = [];

    // cache để chỉ sync khi đổi, không cấp phát mỗi frame
    private lastGlassMat = new Mat4();
    private lastSize = new Size();
    private lastAnchor = new Vec2();
    private hasLast = false;
    private tmpPos: Vec3[] = [];
    private tmpRot: Quat[] = [];
    private tmpScale: Vec3[] = [];

    protected onLoad(): void {
        if (this.autoInitialize) this.initialize();
    }

    /** Tạo Mask + đưa excludedNodes vào Mask. Gọi nhiều lần không sao. */
    initialize(): boolean {
        if (this.initialized) return true;
        if (!this.glassNode) this.glassNode = this.windowNode;
        if (!this.glassNode) {
            console.warn('[WindowExcludeMask] Chưa gán windowNode / glassNode.');
            return false;
        }
        if (!this.setupMask()) return false;
        this.initialized = true;
        for (const n of this.excludedNodes.slice()) this.attach(n);
        this.refreshSortingOrder();
        this.updateState(true);
        return true;
    }

    /** Tạo / cấu hình node Mask (SPRITE_STENCIL, inverted). */
    setupMask(): boolean {
        if (!this.maskNode || !this.maskNode.isValid) {
            const first = this.excludedNodes.find((n) => n && n.isValid);
            const parent = first?.parent ?? this.node;
            const node = new Node('WindowExcludeMask');
            node.layer = first ? first.layer : this.node.layer;
            node.addComponent(UITransform);
            parent.addChild(node);
            if (first) node.setSiblingIndex(first.getSiblingIndex());
            this.maskNode = node;
            this.createdMaskNode = true;
        }
        const mn = this.maskNode;
        if (!mn.getComponent(UITransform)) mn.addComponent(UITransform);
        this.mask = mn.getComponent(Mask) ?? mn.addComponent(Mask);
        this.mask.type = Mask.Type.SPRITE_STENCIL;
        this.mask.inverted = true;
        this.mask.alphaThreshold = this.alphaThreshold;
        const sp = mn.getComponent(Sprite);
        if (sp) {
            sp.sizeMode = Sprite.SizeMode.CUSTOM;
            sp.type = Sprite.Type.SIMPLE;
            sp.trim = false;
        }
        this.sorting = mn.getComponent(Sorting2D) ?? mn.addComponent(Sorting2D);
        this.mask.enabled = false;
        this.applied = false;
        return true;
    }

    /** Đặt node Mask trùng world transform / size / anchor với kính, bù lại world transform cho các con. */
    syncMaskTransform(force = false): void {
        const glass = this.glassNode;
        const mn = this.maskNode;
        if (!glass || !mn || !glass.isValid || !mn.isValid) return;
        const gt = glass.getComponent(UITransform);
        const mt = mn.getComponent(UITransform);
        if (!gt || !mt) return;

        const gm = glass.worldMatrix;
        if (!force && this.hasLast
            && Mat4.equals(gm, this.lastGlassMat)
            && this.lastSize.equals(gt.contentSize)
            && this.lastAnchor.equals(gt.anchorPoint)) return;

        // lưu world transform của các con trước khi di chuyển Mask
        const kids = mn.children;
        for (let i = 0; i < kids.length; i++) {
            if (!this.tmpPos[i]) { this.tmpPos[i] = new Vec3(); this.tmpRot[i] = new Quat(); this.tmpScale[i] = new Vec3(); }
            kids[i].getWorldPosition(this.tmpPos[i]);
            kids[i].getWorldRotation(this.tmpRot[i]);
            this.tmpScale[i].set(kids[i].worldScale);
        }

        mn.setWorldPosition(glass.worldPosition);
        mn.setWorldRotation(glass.worldRotation);
        mn.setWorldScale(glass.worldScale);
        mt.setContentSize(gt.contentSize);
        mt.setAnchorPoint(gt.anchorPoint);

        for (let i = 0; i < kids.length; i++) {
            kids[i].setWorldPosition(this.tmpPos[i]);
            kids[i].setWorldRotation(this.tmpRot[i]);
            kids[i].setWorldScale(this.tmpScale[i]);
        }

        Mat4.copy(this.lastGlassMat, glass.worldMatrix);
        this.lastSize.set(gt.contentSize);
        this.lastAnchor.set(gt.anchorPoint);
        this.hasLast = true;
    }

    /** Thêm 1 node vào danh sách bị khoét (giữ nguyên vị trí trên màn hình). */
    addExcludedNode(node: Node): void {
        if (!node || !node.isValid) return;
        if (this.excludedNodes.indexOf(node) < 0) this.excludedNodes.push(node);
        if (!this.initialized) return;
        this.attach(node);
        this.refreshSortingOrder();
    }

    /** Bỏ 1 node khỏi danh sách: trả về cha + vị trí cũ, giữ nguyên world transform. */
    removeExcludedNode(node: Node): void {
        const i = this.excludedNodes.indexOf(node);
        if (i >= 0) this.excludedNodes.splice(i, 1);
        this.detach(node);
        this.refreshSortingOrder();
    }

    /** Bật / tắt khoét lúc chạy (tắt = tường vẽ bình thường). */
    setMaskEnabled(enabled: boolean): void {
        this.userEnabled = enabled;
        this.updateState(true);
    }

    /** Trả tất cả node về cha / thứ tự cũ (giữ world transform), xoá node Mask nếu do script tạo. */
    restoreOriginalHierarchy(): void {
        for (let i = this.originals.length - 1; i >= 0; i--) this.detach(this.originals[i].node);
        this.originals.length = 0;
        if (this.mask?.isValid) this.mask.enabled = false;
        if (this.createdMaskNode && this.maskNode?.isValid) this.maskNode.destroy();
        if (this.createdMaskNode) this.maskNode = null;
        this.createdMaskNode = false;
        this.mask = null;
        this.sorting = null;
        this.applied = false;
        this.hasLast = false;
        this.initialized = false;
    }

    protected lateUpdate(): void {
        if (!this.initialized) return;
        this.updateState(false);
    }

    protected onDestroy(): void {
        this.restoreOriginalHierarchy();
    }

    // ------------------------------------------------------------------ nội bộ

    private currentGlassFrame(): SpriteFrame | null {
        if (this.glassSpriteFrame) return this.glassSpriteFrame;
        const sp = this.glassNode?.isValid ? this.glassNode.getComponent(Sprite) : null;
        return sp ? sp.spriteFrame : null;
    }

    private updateState(force: boolean): void {
        const mask = this.mask;
        if (!mask || !mask.isValid) return;
        const frame = this.currentGlassFrame();
        const windowOk = !this.onlyWhenWindowActive || !!(this.windowNode ?? this.glassNode)?.activeInHierarchy;
        const want = this.userEnabled && windowOk && !!frame && this.maskNode!.children.length > 0;

        if (want) {
            if (mask.spriteFrame !== frame) mask.spriteFrame = frame;
            if (mask.alphaThreshold !== this.alphaThreshold) mask.alphaThreshold = this.alphaThreshold;
            if (this.autoSyncTransform || force || !this.applied) this.syncMaskTransform(!this.applied);
        }
        if (want !== this.applied) {
            this.applied = want;
            mask.enabled = want;
            if (this.debugMode) {
                console.log(`[WindowExcludeMask] mask ${want ? 'ON' : 'OFF'} frame=${frame ? frame.name : 'null'} excluded=${this.maskNode!.children.length}`);
            }
        }
    }

    private attach(node: Node): void {
        const mn = this.maskNode;
        if (!node || !node.isValid || !mn || node.parent === mn) return;
        if (!this.originals.some((o) => o.node === node)) {
            this.originals.push({ node, parent: node.parent, index: node.getSiblingIndex() });
        }
        node.setParent(mn, true);
        this.hasLast = false;
    }

    private detach(node: Node): void {
        const k = this.originals.findIndex((o) => o.node === node);
        if (k < 0) return;
        const o = this.originals[k];
        this.originals.splice(k, 1);
        if (!node.isValid) return;
        if (o.parent && o.parent.isValid) {
            node.setParent(o.parent, true);
            node.setSiblingIndex(Math.min(o.index, o.parent.children.length - 1));
        }
    }

    /** Stencil phải vẽ trước các con trong nhóm Sorting2D của Mask -> order = min(con) - 1, cùng sortingLayer. */
    private refreshSortingOrder(): void {
        const s = this.sorting;
        const mn = this.maskNode;
        if (!s || !mn) return;
        let min = Number.MAX_SAFE_INTEGER;
        let layer = s.sortingLayer;
        mn.walk((n) => {
            if (n === mn) return;
            const cs = n.getComponent(Sorting2D);
            if (cs && cs.sortingOrder < min) { min = cs.sortingOrder; layer = cs.sortingLayer; }
        });
        if (min === Number.MAX_SAFE_INTEGER) min = 0;
        s.sortingLayer = layer;
        s.sortingOrder = Math.max(-32768, min - 1);
    }
}

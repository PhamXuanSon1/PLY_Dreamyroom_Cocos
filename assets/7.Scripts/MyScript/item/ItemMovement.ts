/**
 * ItemMovement — port từ Assets/_GAME/Script/Item/ItemMovement.cs (Unity)
 *
 * Bảng đổi DOTween -> cc.tween:
 *   DOScale(v, t).SetEase(Ease.OutQuad) -> tween(node).to(t, {scale:v}, {easing:'quadOut'})
 *   DORotate / DOLocalRotate           -> to(t, {eulerAngles:v})
 *   Ease.OutBack                       -> 'backOut'
 *   transform.DOKill()                 -> Tween.stopAllByTarget(node)
 *
 * Xem COCOS_MIGRATION_PLAN.md mục 4.6.
 */

import { _decorator, Component, Node, Vec3, tween, Tween, randomRange } from 'cc';
import { ItemGraphic } from './ItemGraphic';
import { ItemManager } from '../managers/ItemManager';
import { TweenUtil } from '../core/TweenUtil';

const { ccclass, property } = _decorator;

@ccclass('ItemMovement')
export class ItemMovement extends Component {

    // ---- cấu hình chung (lấy động từ ItemManager trên Inspector) ----
    private static _enableDragScale: boolean | null = null;
    private static _dragScaleAmount: number | null = null;

    /** Unity: ItemManager.enableDragScale */
    static get enableDragScale(): boolean {
        if (ItemManager.instance) return ItemManager.instance.enableDragScale;
        return ItemMovement._enableDragScale ?? false;
    }
    static set enableDragScale(v: boolean) {
        ItemMovement._enableDragScale = v;
    }

    /** Unity: ItemManager.dragScaleAmount */
    static get dragScaleAmount(): number {
        if (ItemManager.instance) return ItemManager.instance.dragScaleAmount;
        return ItemMovement._dragScaleAmount ?? 1.1;
    }
    static set dragScaleAmount(v: number) {
        ItemMovement._dragScaleAmount = v;
    }

    // ---- field khớp tên bản Unity ----
    // Bên Unity 2 field này gán trong Awake, trong scene chúng là [0,0,0].
    // Nên phải tự tính lại lúc onLoad, đừng tin giá trị từ JSON.
    @property({ type: Vec3, visible: false })
    originalScale: Vec3 = new Vec3(1, 1, 1);

    @property({ type: Vec3, visible: false })
    originalRotation: Vec3 = new Vec3(0, 0, 0);

    private isScaling = false;
    /** originalScale đã được chụp từ scale THẬT của node (không phải giá trị serialize). */
    private scaleCaptured = false;

    onLoad() {
        this.captureOriginal();
    }

    start() {
        // SceneBuilder gán field ở pass 2, có thể ghi đè bằng [0,0,0] từ JSON.
        // Bắt lại ở start() cho chắc — captureOriginal() tự bỏ qua scale 0.
        if (ItemMovement.isZeroScale(this.originalScale)) this.captureOriginal();
    }

    /** scale gần bằng 0 => không dùng làm scale gốc được. */
    private static isZeroScale(v: Vec3): boolean {
        return Math.abs(v.x) < 1e-4 || Math.abs(v.y) < 1e-4;
    }

    /**
     * Chụp lại scale/rotation gốc từ node.
     * ⚠ Item vừa sinh ra từ hộp bị setScale(0) rồi mới tween phóng to, nên nếu chụp
     *   đúng frame đó sẽ ra [0,0,0] và item biến mất khi click. Vì vậy khi node đang
     *   ở scale 0 thì lấy listScale của ItemGraphic (scale khi nằm trong thanh bar),
     *   cuối cùng mới fallback về 1.
     */
    captureOriginal(): void {
        const s = this.node.scale;
        if (!ItemMovement.isZeroScale(s)) {
            this.originalScale = s.clone();
            this.scaleCaptured = true;
        } else if (this.scaleCaptured && !ItemMovement.isZeroScale(this.originalScale)) {
            // đã chụp đúng từ trước (vd ItemManager.hideItemsAtStart) -> giữ nguyên
        } else {
            const list = this.getComponent(ItemGraphic)?.listScale;
            this.originalScale = (list && !ItemMovement.isZeroScale(list))
                ? list.clone()
                : new Vec3(1, 1, 1);
        }
        this.originalRotation = this.node.eulerAngles.clone();
    }

    // ======================================================== tween theo kênh
    // Mỗi kênh (scale / rotation) giữ 1 tween riêng: chạy tween mới chỉ dừng tween CÙNG kênh,
    // không dùng Tween.stopAllByTarget (sẽ giết luôn tween scale của khay / tween bay về...).
    private scaleTween: Tween<Node> | null = null;
    private rotTween: Tween<Node> | null = null;

    /** Tween scale node gốc (kênh scale). */
    tweenScale(target: Vec3, duration: number, easing = 'quadOut', onDone?: () => void): void {
        this.scaleTween?.stop();
        const tw = tween(this.node)
            .to(duration, { scale: target.clone() }, { easing: easing as never })
            .call(() => { if (this.scaleTween === tw) this.scaleTween = null; onDone?.(); });
        this.scaleTween = tw;
        tw.start();
    }

    /** Tween góc xoay node gốc (kênh rotation). */
    tweenRotation(target: Vec3, duration: number, easing = 'quadOut'): void {
        this.rotTween?.stop();
        const tw = tween(this.node)
            .to(duration, { eulerAngles: target.clone() }, { easing: easing as never })
            .call(() => { if (this.rotTween === tw) this.rotTween = null; });
        this.rotTween = tw;
        tw.start();
    }

    // ======================================================== phản hồi khi nhấn (click)
    /** Scale lúc bắt đầu nhấn; != null = đang có hiệu ứng nhấn. */
    private pressBase: Vec3 | null = null;

    /**
     * Nhấn xuống: phồng nhẹ item để có phản hồi ngay, CHƯA nhấc item lên.
     * Bỏ qua nếu node đang có tween scale khác (pop-in / bay về) — đọc scale lúc đó sẽ sai mốc.
     */
    pressFeedback(): void {
        const k = ItemManager.instance?.clickPressScale ?? 1;
        if (Math.abs(k - 1) < 1e-4) return;     // = 1 -> click không đổi scale
        if (!this.pressBase) {
            if (TweenUtil.isTweening(this.node) || ItemMovement.isZeroScale(this.node.scale)) return;
            this.pressBase = this.node.scale.clone();
        }
        const b = this.pressBase;
        this.tweenScale(new Vec3(b.x * k, b.y * k, b.z), 0.08, 'quadOut');
    }

    /** Nhả tay mà không kéo (click): nảy về scale lúc nhấn. */
    releasePress(): void {
        const b = this.pressBase;
        if (!b) return;
        this.tweenScale(b, 0.18, 'backOut', () => { this.pressBase = null; });
    }

    /** Bắt đầu kéo: bỏ mốc nhấn (tween scale kéo / khay sẽ thay thế). */
    clearPress(): void {
        this.pressBase = null;
    }

    // ======================================================== drag
    /**
     * Unity: StartDragAnimation
     * @param scaleUp false = không đụng kênh scale (item khay tự tween về scale thật trong phòng).
     */
    startDragAnimation(scaleUp = true): void {
        // Phòng trường hợp originalScale vẫn còn [0,0,0] (bị JSON ghi đè, hoặc item
        // được click ngay khi vừa bay ra khỏi hộp) — nếu không item sẽ scale về 0.
        if (ItemMovement.isZeroScale(this.originalScale)) this.captureOriginal();

        this.isScaling = scaleUp && ItemMovement.enableDragScale;
        if (this.isScaling) {
            const k = ItemMovement.dragScaleAmount;
            const o = this.originalScale;
            this.tweenScale(new Vec3(o.x * k, o.y * k, o.z * k), 0.15, 'quadOut');
        }

        // trả lại rotation gốc
        this.tweenRotation(this.originalRotation, 0.2, 'quadOut');
    }

    /** Unity: CancelDragAnimation */
    cancelDragAnimation(targetScale: Vec3, targetRotation: Vec3): void {
        this.isScaling = false;
        this.tweenScale(targetScale, 0.2, 'quadOut');
        this.tweenRotation(targetRotation, 0.2, 'quadOut');
    }

    /** Unity: StopDragAnimation */
    stopDragAnimation(): void {
        if (ItemMovement.enableDragScale && this.isScaling) {
            this.tweenScale(this.originalScale, 0.2, 'quadOut', () => { this.isScaling = false; });
        } else {
            this.isScaling = false;
        }
    }

    /** Unity: SnapFailedAnimation — xoay lệch ngẫu nhiên khi thả hụt. */
    snapFailedAnimation(): void {
        this.tweenRotation(new Vec3(0, 0, randomRange(-30, 30)), 0.25, 'backOut');
    }

    // ======================================================== bám theo ngón tay
    private following = false;
    /** Vị trí ngón tay (world) mới nhất. */
    private followTouch = new Vec3();
    /** itemPos - touchPos lúc bắt đầu kéo; co dần về 0 trong centerDuration giây. */
    private followOffset = new Vec3();
    private centerElapsed = 0;
    private followTarget = new Vec3();
    private static readonly tmp = new Vec3();

    /**
     * Bắt đầu bám theo con trỏ.
     * @param touchPos vị trí ngón tay lúc bắt đầu kéo.
     * Tâm item trượt dần từ chỗ đang cầm về đúng ngón tay trong ItemManager.dragCenterDuration giây
     * (lerp offset -> 0), vị trí được nội suy trong update() thay vì nhảy theo từng TOUCH_MOVE.
     */
    beginFollow(touchPos: Vec3): void {
        this.following = true;
        this.followTouch.set(touchPos);
        Vec3.subtract(this.followOffset, this.node.worldPosition, touchPos);
        this.centerElapsed = 0;
        this.followTarget.set(this.node.worldPosition);
    }

    /** Cập nhật vị trí ngón tay (world). */
    setFollowTarget(touchPos: Vec3): void {
        this.followTouch.set(touchPos);
        if (!this.following) this.node.setWorldPosition(touchPos);
    }

    /** Thả tay: chốt item vào đúng vị trí đích hiện tại (để snap tính đúng chỗ người chơi thả). */
    endFollow(): void {
        if (!this.following) return;
        this.following = false;
        this.node.setWorldPosition(this.followTarget);
    }

    update(dt: number): void {
        if (!this.following) return;
        const im = ItemManager.instance;

        // 1. Offset co dần về 0 -> tâm item về đúng ngón tay sau centerDuration giây (quadOut)
        const dur = im?.dragCenterDuration ?? 0.2;
        this.centerElapsed += dt;
        const t = dur > 0 ? Math.min(this.centerElapsed / dur, 1) : 1;
        const keep = (1 - t) * (1 - t);          // 1 - quadOut(t)
        Vec3.scaleAndAdd(this.followTarget, this.followTouch, this.followOffset, keep);

        // 2. Làm mượt vị trí theo ngón tay (độc lập framerate)
        const k = im?.dragFollowSharpness ?? 30;
        if (k <= 0 || dt <= 0) {
            this.node.setWorldPosition(this.followTarget);
            return;
        }
        const a = 1 - Math.exp(-k * dt);
        const out = ItemMovement.tmp;
        Vec3.lerp(out, this.node.worldPosition, this.followTarget, a);
        if (Vec3.squaredDistance(out, this.followTarget) < 0.01) out.set(this.followTarget);
        this.node.setWorldPosition(out);
    }

    onDisable(): void {
        this.following = false;
    }

    /** Unity: MoveToPosition — bám thẳng theo con trỏ, không nội suy. */
    moveToPosition(worldPos: Vec3): void {
        this.node.setWorldPosition(worldPos);
    }

    /** Unity: MoveToTarget — bay vào vị trí đích rồi gọi callback. */
    moveToTarget(target: Node, duration: number, onComplete?: () => void): void {
        this.following = false;
        const dest = target.worldPosition.clone();
        tween(this.node)
            .to(duration, { worldPosition: dest }, { easing: 'quadOut' })
            .call(() => onComplete?.())
            .start();
    }
}

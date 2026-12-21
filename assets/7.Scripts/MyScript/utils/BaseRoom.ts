/**
 * BaseRoom — port từ Assets/_GAME/Script/Utils/BaseRoom.cs (Unity)
 * Pan 1 ngón (trục X, tuỳ chọn thêm trục Y) + pinch zoom 2 ngón + mouse wheel cho desktop.
 *
 * KHÁC bản Unity:
 *   - Không poll Input; pan đi qua InputManager ở mức ưu tiên Room (thấp nhất),
 *     nên chạm trúng item / hộp / thanh bar đều được ưu tiên trước.
 *   - Pinch nhận qua InputManager.registerPinch vì chuỗi capture 1-ngón
 *     bị huỷ khi có ngón thứ 2.
 *
 * Mọi khoảng cách là PIXEL.
 */

import { _decorator, Component, Node, Vec2, Vec3, EventTouch, math, input, Input, EventMouse } from 'cc';
import { DreamyInputManager, InputPriority, IPointerHandler, IPinchHandler } from '../core/DreamyInputManager';
import { UIManager } from '../managers/UIManager';

const { ccclass, property } = _decorator;

@ccclass('BaseRoom')
export class BaseRoom extends Component implements IPointerHandler, IPinchHandler {

    @property({ tooltip: 'Kéo phòng sang PHẢI tối đa bao nhiêu px, tính từ vị trí phòng sau intro (Base Room EndPos).' })
    panRight = 120;

    @property({ tooltip: 'Kéo phòng sang TRÁI tối đa bao nhiêu px, tính từ vị trí phòng sau intro (Base Room EndPos).' })
    panLeft = 120;

    @property({ tooltip: 'Cho phép kéo phòng lên/xuống (trục Y), không chỉ trái/phải.' })
    enableVerticalPan = true;

    @property({ tooltip: 'Kéo phòng LÊN tối đa bao nhiêu px, tính từ vị trí phòng sau intro.', visible(this: BaseRoom) { return this.enableVerticalPan; } })
    panUp = 80;

    @property({ tooltip: 'Kéo phòng XUỐNG tối đa bao nhiêu px, tính từ vị trí phòng sau intro.', visible(this: BaseRoom) { return this.enableVerticalPan; } })
    panDown = 80;

    @property({ tooltip: 'Tốc độ pinch zoom trên mobile.' })
    mobileZoomSpeed = 0.005;

    @property({ tooltip: 'Tốc độ zoom bằng con lăn chuột (desktop).' })
    editorZoomSpeed = 0.1;

    @property({ tooltip: 'Tỉ lệ scale nhỏ nhất.' })
    minScaleMultiplier = 0.8;

    @property({ tooltip: 'Tỉ lệ scale lớn nhất.' })
    maxScaleMultiplier = 1.2;

    @property({ tooltip: 'Tốc độ kéo trượt màn hình.' })
    panSpeed = 1;

    readonly inputPriority = InputPriority.Room;

    /**
     * glue Cocos: hệ số zoom hiện tại của phòng, đọc được từ NGOÀI cây Scale.
     * Item khi nằm trong Holder / DragLayer (không còn là con cháu của Scale, xem
     * ItemGraphic/HolderSlot) không tự ăn theo scale của phòng qua cây node được nữa,
     * nên phải tự đọc số này rồi nhân thêm vào scale của chính nó (ItemGraphic.syncRoomZoomScale).
     */
    static currentZoomFactor = 1;

    /** glue Cocos: node đang gắn BaseRoom (gốc cây Scale), để item kiểm tra mình đang nằm trong hay ngoài phòng. */
    static roomNode: Node | null = null;

    /**
     * Scale world thật của phòng (|worldScale.x| của roomNode). Đổi theo MỌI cách làm phòng to/nhỏ:
     * pinch zoom, intro, chuyển khung nhìn giữa các lượt (BaseRoomManager.moveToView), chỉnh tay...
     * Item ngoài cây Scale (Holder / DragLayer) dùng số này để giữ kích thước khớp với phòng.
     * Chưa có phòng thì trả về currentZoomFactor.
     */
    static get roomWorldScale(): number {
        const room = BaseRoom.roomNode;
        if (!room || !room.isValid) return BaseRoom.currentZoomFactor;
        return Math.abs(room.worldScale.x) || BaseRoom.currentZoomFactor;
    }

    /** Node `n` có nằm trong cây Scale (con cháu của roomNode) không. */
    static isInsideRoom(n: Node | null): boolean {
        const room = BaseRoom.roomNode;
        if (!room || !room.isValid) return false;
        for (let p = n; p; p = p.parent) if (p === room) return true;
        return false;
    }

    private originalLocalScale = new Vec3(1, 1, 1);
    private currentScaleFactor = 1;
    private originalScaleInitialized = false;
    private interactionEnabled = false;

    /**
     * Khung kéo theo số (MapPhaseManager đặt theo từng lượt) — có thì dùng thay cho panLeft/Right/Up/Down.
     * Lưu theo toạ độ LOCAL của node cha phòng (không phải world): xoay màn làm canvas dịch / scale thì
     * khung vẫn đi theo phòng, không kẹp phòng về chỗ cũ.
     */
    private panBounds: { minX: number; maxX: number; minY: number; maxY: number } | null = null;

    /** Mốc (local của node cha) cho panLeft/Right/Up/Down. Chưa đặt thì lấy vị trí phòng lúc kẹp lần đầu. */
    private panAnchor: Vec3 | null = null;

    /** World -> local của node cha phòng (không có cha thì giữ nguyên). */
    private toParentLocal(world: Readonly<Vec3>): Vec3 {
        const out = new Vec3(world);
        this.node.parent?.inverseTransformPoint(out, world);
        return out;
    }

    /** Hệ số scale world của node cha (đổi khoảng px world -> local). */
    private parentScale(): Vec2 {
        const s = this.node.parent?.worldScale;
        return new Vec2(Math.abs(s?.x || 1), Math.abs(s?.y || 1));
    }

    private dragStartWorld = new Vec3();
    private roomStartPosition = new Vec3();
    private dragging = false;

    // ======================================================== lifecycle
    onLoad() {
        if (!this.originalScaleInitialized) {
            this.originalLocalScale = this.node.scale.clone();
            this.currentScaleFactor = 1;
            this.originalScaleInitialized = true;
        }
        BaseRoom.currentZoomFactor = this.currentScaleFactor;
        BaseRoom.roomNode = this.node;
    }

    onDestroy() {
        if (BaseRoom.roomNode === this.node) BaseRoom.roomNode = null;
    }

    onEnable() {
        DreamyInputManager.register(this);
        DreamyInputManager.registerPinch(this);
        input.on(Input.EventType.MOUSE_WHEEL, this.onMouseWheel, this);
    }

    onDisable() {
        DreamyInputManager.unregister(this);
        DreamyInputManager.unregisterPinch(this);
        input.off(Input.EventType.MOUSE_WHEEL, this.onMouseWheel, this);
    }

    /** Unity: InitializeOriginalScale */
    initializeOriginalScale(originalScale: Vec3): void {
        this.originalLocalScale = originalScale.clone();
        this.currentScaleFactor = this.originalLocalScale.x !== 0
            ? this.node.scale.x / this.originalLocalScale.x
            : 1;
        this.originalScaleInitialized = true;
        BaseRoom.currentZoomFactor = this.currentScaleFactor;
        BaseRoom.roomNode = this.node;
    }

    enableInteraction(): void {
        this.interactionEnabled = true;
    }

    /** Tạm khoá kéo / zoom phòng (MapPhaseManager khi các món đang rơi). */
    disableInteraction(): void {
        this.interactionEnabled = false;
        this.dragging = false;
    }

    get isInteractionEnabled(): boolean {
        return this.interactionEnabled;
    }

    /** Mốc cho panLeft/Right/Up/Down (thường là vị trí phòng sau intro). Bỏ khung setPanBounds nếu có. */
    setPanAnchor(pos: Readonly<Vec3>): void {
        this.panAnchor = this.toParentLocal(pos);
        this.panBounds = null;
    }

    /** Cho kéo phòng trong khoảng center ± range (world). Thay cho panLeft/Right/Up/Down tới khi clearPanBounds(). */
    setPanBounds(center: Readonly<Vec3>, range: Readonly<Vec2>): void {
        const c = this.toParentLocal(center);
        const ps = this.parentScale();
        const rx = Math.abs(range.x) / ps.x, ry = Math.abs(range.y) / ps.y;
        this.panBounds = { minX: c.x - rx, maxX: c.x + rx, minY: c.y - ry, maxY: c.y + ry };
    }

    clearPanBounds(): void {
        this.panBounds = null;
    }

    /**
     * Phòng (vị trí hiện tại) nằm ngoài khung kéo -> lần kéo đầu tiên phòng bị giật về mép khung.
     * Chỉ xảy ra với khung setPanBounds (Room View của MapPhaseManager). Chỉ cảnh báo, không tự sửa.
     */
    warnIfOutsideLimits(): void {
        const cur = this.node.worldPosition;
        const clamped = this.clampPosition(cur.clone());
        if (Vec3.distance(cur, clamped) <= 1) return;
        console.warn(`[BaseRoom] Phòng ở (${cur.x.toFixed(0)}, ${cur.y.toFixed(0)}) nằm NGOÀI khung kéo `
            + `-> chạm kéo là phòng nhảy tới (${clamped.x.toFixed(0)}, ${clamped.y.toFixed(0)}). `
            + `Kiểm tra Room Pos / Pan Range của lượt trong MapPhaseManager.`);
    }

    // ======================================================== pan
    hitTest(worldPos: Vec3): boolean {
        if (UIManager.instance?.isGameEnded) return false;
        if (!this.interactionEnabled) return false;
        return DreamyInputManager.hitTestCollider(this.node, worldPos);
    }

    onPointerDown(worldPos: Vec3, _ev: EventTouch): boolean {
        if (UIManager.instance?.isGameEnded) return false;
        if (!this.interactionEnabled) return false;
        this.dragging = true;
        this.dragStartWorld.set(worldPos);
        this.roomStartPosition.set(this.node.worldPosition);
        return true;
    }

    onPointerMove(worldPos: Vec3, _ev: EventTouch): void {
        if (!this.dragging) return;

        const diffX = worldPos.x - this.dragStartWorld.x;
        const diffY = this.enableVerticalPan ? worldPos.y - this.dragStartWorld.y : 0;
        const target = new Vec3(
            this.roomStartPosition.x + diffX * this.panSpeed,
            this.roomStartPosition.y + diffY * this.panSpeed,
            this.roomStartPosition.z,
        );
        this.node.setWorldPosition(this.clampPosition(target));
    }

    onPointerUp(): void { this.dragging = false; }
    onPointerCancel(): void { this.dragging = false; }

    // ======================================================== zoom
    /** Pinch 2 ngón. delta > 0 = xoè ra = phóng to. */
    onPinch(deltaDistance: number): void {
        if (UIManager.instance?.isGameEnded) return;
        if (!this.interactionEnabled) return;
        this.dragging = false;   // đang pinch thì không pan
        this.setScaleFactor(this.currentScaleFactor + deltaDistance * this.mobileZoomSpeed);
    }

    private onMouseWheel(ev: EventMouse): void {
        if (UIManager.instance?.isGameEnded) return;
        if (!this.interactionEnabled) return;
        const scroll = ev.getScrollY();
        if (Math.abs(scroll) < 0.01) return;
        // Chuẩn hoá về ±1 rồi nhân tốc độ, tránh phụ thuộc đơn vị của từng browser
        const dir = scroll > 0 ? 1 : -1;
        this.setScaleFactor(this.currentScaleFactor * (1 + dir * this.editorZoomSpeed));
    }

    private setScaleFactor(factor: number): void {
        this.currentScaleFactor = math.clamp(factor, this.minScaleMultiplier, this.maxScaleMultiplier);
        this.node.setScale(
            this.originalLocalScale.x * this.currentScaleFactor,
            this.originalLocalScale.y * this.currentScaleFactor,
            this.originalLocalScale.z * this.currentScaleFactor,
        );
        this.node.setWorldPosition(this.clampPosition(this.node.worldPosition.clone()));

        // glue Cocos: item ngoài cây Scale (Holder/DragLayer) tự đọc số này mỗi frame
        // để nhân thêm vào scale của chính nó (xem ItemGraphic.syncRoomZoomScale).
        BaseRoom.currentZoomFactor = this.currentScaleFactor;
    }

    // ======================================================== clamp
    /** Unity: ClampPosition — kẹp trục X (panLeft/panRight), và trục Y (panUp/panDown) nếu bật enableVerticalPan. Đơn vị px world. */
    private clampPosition(position: Vec3): Vec3 {
        // Kẹp trong hệ local của node cha (khung lưu ở hệ đó), rồi đổi lại world cho nơi gọi
        const local = this.toParentLocal(position);
        const b = this.panBounds;
        if (b) {
            local.x = math.clamp(local.x, b.minX, b.maxX);
            if (this.enableVerticalPan) local.y = math.clamp(local.y, b.minY, b.maxY);
        } else {
            if (!this.panAnchor) this.panAnchor = this.node.position.clone();
            const a = this.panAnchor;
            const ps = this.parentScale();
            local.x = math.clamp(local.x, a.x - Math.abs(this.panLeft) / ps.x, a.x + Math.abs(this.panRight) / ps.x);
            if (this.enableVerticalPan) {
                local.y = math.clamp(local.y, a.y - Math.abs(this.panDown) / ps.y, a.y + Math.abs(this.panUp) / ps.y);
            }
        }
        const parent = this.node.parent;
        if (parent) Vec3.transformMat4(position, local, parent.worldMatrix);
        else position.set(local);
        return position;
    }
}

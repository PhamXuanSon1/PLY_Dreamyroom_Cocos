/**
 * ItemController — Quản lý tương tác, kéo thả và ghép item vào vị trí đích (Target).
 * Sử dụng hệ thống âm thanh từ PLY_SoundManager (sm).
 */

import { _decorator, BoxCollider2D, director, Collider2D, Component, Enum, EventTouch, Node, ParticleSystem2D, sp, Sorting2D, Sprite, UITransform, Vec2, Vec3 } from 'cc';
import { DreamyInputManager, InputPriority, IPointerHandler } from '../core/DreamyInputManager';
import { ItemGraphic } from './ItemGraphic';
import { ItemMovement } from './ItemMovement';
import { OpenItem } from './OpenItem';
import { ItemManager } from '../managers/ItemManager';
import { UIManager } from '../managers/UIManager';
import { WorldScrollManager } from '../managers/WorldScrollManager';
import { SeatHandler } from '../utils/SeatHandler';
import { HolderSlot } from '../utils/HolderSlot';
import { DrawerHandler } from '../utils/DrawerHandler';
import { TurnOnSpine } from '../utils/TurnOnSpine';
import { ChangeLight } from '../utils/ChangeLight';
import { Ply_Pool, PoolType as PlyPoolType } from '../ScriptTemplate/Ply_Pool';
import { ObjectPool, PoolType } from '../core/ObjectPool';
import { BlinkEffect } from '../effects/BlinkEffect';
import { TweenUtil } from '../core/TweenUtil';
import { Ply_SoundManager, FxType } from '../ScriptTemplate/Ply_SoundManager';
import { FollowNode } from '../pipeline/FollowNode';
import { ItemTray } from '../managers/ItemTray';
import { AreaItemSpawner } from '../managers/AreaItemSpawner';
import { MistakeHintMode } from '../managers/MistakeHintMode';
import { ImageHitTest, ItemHitMode } from '../core/ImageHitTest';

const { ccclass, property } = _decorator;

/** Danh sách các loại âm thanh chất liệu tuỳ chọn khi ghép đúng */
export enum MaterialType {
    None = 0,
    ClickBox = 1,
    PickItem = 2,
    HeavyWood = 3,
    SmallWood = 4,
    Cloth = 5,
    DropMetal = 6,
    Glass = 7,
    DropOnFloor = 8,
    Cat1 = 9,
    Cat2 = 10,
    Cat3 = 11,
    Water = 12,
    BurnOn = 13,
    BookOpen = 14,
    CapyDrop = 15,
    Grass = 16,
    Chair = 17,
    CoinBag = 18,
    GoldChest = 19,
    WoodenFish = 20,
    Window = 21,
    WoodenDoor = 22,
    Skeleton = 23,
    WoodenChair = 24,
    ComCop = 25,
    Rem = 26,
    ClothesDrop = 27,
    Decor = 28,
    Sat1 = 29,
    Sat2 = 30,
    Computer = 31,
    Rock = 32,
    Piano = 33,
    Ghost = 34,
    Pumpkin = 35,
    BroomSweep = 36,
    BoilingPot = 37,
    GhostScare = 38,
    Clock = 39,
    Ring = 40,
    // 41 = Santa (đã dùng ở nhánh V59)
    Frog = 42,
    Dog = 43,
}
Enum(MaterialType);

@ccclass('ItemController')
export class ItemController extends Component implements IPointerHandler {

    // ---- Vị trí đích ----
    @property({ type: Node, tooltip: 'Vị trí đích mà item cần được kéo vào để ghép.' })
    targetPoint: Node | null = null;

    @property({
        type: [Node],
        tooltip: 'Đích dùng chung (cho nhóm item giống nhau): item ghép được vào Target Point HOẶC bất kỳ đích nào ở đây. '
            + 'Kéo vào node ĐÍCH, hoặc kéo luôn node ITEM (tự lấy Target Point của item đó; có thể kéo cả chính nó). '
            + 'Đích đã có item ghép vào thì không nhận item khác nữa.',
    })
    sharedTargets: Node[] = [];

    @property({
        tooltip: 'Dùng cho nhóm item KHÁC hình nhưng đổi chỗ được cho nhau (VD balo khác màu). Ghép vào đích dùng chung '
            + 'của item khác -> đổi chỗ (vị trí, thứ tự vẽ) Target Point gốc của item này với đích đó, nên hiện đúng hình của item này.',
        visible(this: ItemController) { return this.sharedTargets.length > 0; },
    })
    swapWithSharedTarget = false;

    /** Target Point gốc (gán trong Inspector), giữ lại trước khi bị đổi sang đích dùng chung khác. */
    private homeTarget: Node | null = null;

    /** Đích đã có item ghép vào (hoặc đang bay vào) — không nhận item khác nữa. */
    private static claimedTargets = new Set<Node>();
    private static instances = new Set<ItemController>();

    // ---- Tham số kéo thả & Snap ----
    @property({ tooltip: 'Khoảng cách tối thiểu để item tự hút vào đích (pixel).' })
    snapDistance = 200;

    @property({ tooltip: 'Thời gian bay vào vị trí đích (giây).' })
    moveDuration = 0.2;

    @property({
        type: Enum(MaterialType),
        tooltip: 'Âm thanh chất liệu tuỳ chọn khi ghép đúng (None = không phát/tuỳ chọn).'
    })
    materialType: MaterialType = MaterialType.None;

    @property({
        type: [Enum(MaterialType)],
        displayName: 'Sound Type',
        tooltip: 'Danh sach FX phat khi ghep dung (lan luot, hoac cung luc neu bat Play Together). Neu co gia tri o day, Material Type se duoc bo qua.'
    })
    soundTypes: MaterialType[] = [];

    @property({
        displayName: 'Play Together',
        tooltip: 'Bật: mọi FX trong Sound Type phát CÙNG LÚC. Tắt: phát lần lượt, FX sau chờ FX trước xong.',
        visible(this: ItemController) { return this.soundTypes.length > 1; },
    })
    playSoundsTogether = false;

    /** Đã ghép thành công vào đích hay chưa */
    isPlaced = false;

    @property({ tooltip: 'Luôn hiện bóng ở đích ngay từ đầu; thả hụt / huỷ kéo KHÔNG tắt bóng, chỉ tắt khi ghép đúng.' })
    persistentShadow = false;

    // ---- Bật/tắt node khi ghép xong ----
    @property({ type: [Node], tooltip: 'Các node sẽ được BẬT khi item ghép đúng vào đích.' })
    activeOnPlaced: Node[] = [];

    @property({ type: [Node], tooltip: 'Các node sẽ bị TẮT khi item ghép đúng vào đích.' })
    deactiveOnPlaced: Node[] = [];

    @property({
        type: [Node],
        tooltip: 'Bóng đổ của item (node con). Ẩn lúc nằm holder / đang kéo; ghép xong mới hiện, '
            + 'chuyển sang làm con của đích (item bị ẩn sau khi ghép). Để trống = tự lấy node con có tên chứa "_sd" / "shadow".',
    })
    dropShadows: Node[] = [];

    itemGraphic: ItemGraphic = null!;
    itemMovement: ItemMovement = null!;
    currentHolderSlot: HolderSlot | null = null;

    readonly inputPriority = InputPriority.Item;

    /** Đang nhấn giữ item (đã bắt sự kiện). */
    private dragging = false;
    /** Đã kéo quá ngưỡng dragStartThreshold -> item thực sự được nhấc lên. Chưa nhấc mà nhả = click. */
    private lifted = false;
    /** Vị trí chạm lúc nhấn (để đo ngưỡng kéo). */
    private pressWorldPos = new Vec3();
    private moving = false;
    private itemCollider: Collider2D | null = null;
    private initialWorldPos = new Vec3();

    /** glue Cocos: lần cầm này item có được cấp bóng lúc kéo không — snap xong mới trừ 1 lượt. */
    private usedDragShadow = false;

    /** Âm thanh ghép (playFxSequence lúc tới đích) đang phát. */
    private landSoundPlaying = false;
    private landSoundWaiters: (() => void)[] = [];

    /** Tổng thời gian (giây) đã kéo item này mà chưa ghép được, cộng dồn qua các lần kéo. */
    private dragTimeTotal = 0;
    /** Đã kéo quá ItemManager.dragShadowDelay -> từ giờ item này luôn có bóng khi kéo. */
    private lateShadowUnlocked = false;
    /** Lần kéo hiện tại đang hiện bóng chưa (để không bật lại mỗi frame). */
    private shadowShownThisDrag = false;

    // ======================================================== Lifecycle
    onLoad() {
        ItemController.instances.add(this);
        this.itemGraphic = this.getComponent(ItemGraphic) ?? this.addComponent(ItemGraphic);
        this.itemMovement = this.getComponent(ItemMovement) ?? this.addComponent(ItemMovement);
        this.setupCollider();
        this.initDropShadows();
        // Chưa ghép: vẽ theo thứ tự cây (hộp / khay / lớp kéo) đè lên map, ghép xong mới về order Unity
        if (!this.isPlaced) ItemGraphic.setMapSorting(this.node, false);
    }

    /** Tự dò bóng đổ (nếu chưa gán tay) rồi ẩn đi — chỉ hiện sau khi ghép (placeDropShadows). */
    private initDropShadows(): void {
        if (this.dropShadows.length === 0) {
            this.dropShadows = this.node.children.filter((c) => /(_sd(\b|_)|shadow)/i.test(c.name));
        }
        for (const s of this.dropShadows) if (s && s.isValid) s.active = false;
    }

    /**
     * Ghép xong: chuyển bóng sang làm con của đích (đứng đầu = vẽ dưới hình đích) và bật lên.
     * Lúc này item đã cùng cha + vị trí + góc với đích (matchItemSortingOrderToTarget), chỉ khác
     * scale (item có thể đang phóng to lúc kéo) -> quy đổi theo scale gốc của item / scale đích.
     */
    private placeDropShadows(target: Node): void {
        const orig = this.itemMovement?.originalScale;
        const kx = (orig?.x ?? 1) / (target.scale.x || 1);
        const ky = (orig?.y ?? 1) / (target.scale.y || 1);
        for (const s of this.dropShadows) {
            if (!s || !s.isValid) continue;
            const p = s.position.clone(), sc = s.scale.clone();
            s.setParent(target, false);
            s.setPosition(p.x * kx, p.y * ky, p.z);
            s.setScale(sc.x * kx, sc.y * ky, sc.z);
            s.setSiblingIndex(0);
            s.active = true;
        }
    }

    onEnable() {
        if (!this.itemGraphic) this.itemGraphic = this.getComponent(ItemGraphic) ?? this.addComponent(ItemGraphic);
        if (!this.itemMovement) this.itemMovement = this.getComponent(ItemMovement) ?? this.addComponent(ItemMovement);
        DreamyInputManager.register(this);
    }

    onDisable() {
        DreamyInputManager.unregister(this);
    }

    onDestroy() {
        ItemController.instances.delete(this);
    }

    // ======================================================== Shared targets
    /** Mọi đích item này ghép được: targetPoint + sharedTargets (không trùng, còn valid). */
    get candidateTargets(): Node[] {
        const out: Node[] = [];
        for (const t of [this.targetPoint, ...this.sharedTargetNodes]) {
            if (t && t.isValid && !out.includes(t)) out.push(t);
        }
        return out;
    }

    /** sharedTargets đã quy đổi: node có ItemController -> Target Point gốc của item đó. */
    get sharedTargetNodes(): Node[] {
        const out: Node[] = [];
        for (const n of this.sharedTargets) {
            if (!n || !n.isValid) continue;
            const ic = n.getComponent(ItemController);
            const t = ic ? (ic.homeTarget ?? ic.targetPoint) : n;
            if (t && t.isValid && !out.includes(t)) out.push(t);
        }
        return out;
    }

    /** Đổi targetPoint, nhớ lại Target Point gốc cho lần đổi đầu tiên. */
    private setTargetPoint(t: Node): void {
        if (!this.homeTarget) this.homeTarget = this.targetPoint;
        this.targetPoint = t;
    }

    static isTargetClaimed(target: Node): boolean {
        return ItemController.claimedTargets.has(target);
    }

    /** targetPoint đã bị item khác chiếm -> chuyển sang đích dùng chung đầu tiên còn trống. */
    ensureFreeTarget(): void {
        if (this.isPlaced || this.sharedTargets.length === 0) return;
        const cur = this.targetPoint;
        if (cur && cur.isValid && !ItemController.isTargetClaimed(cur)) return;
        const free = this.candidateTargets.find((t) => !ItemController.isTargetClaimed(t));
        if (free) this.setTargetPoint(free);
    }

    /** Đánh dấu đích đã có chủ, các item khác đang trỏ vào đích này tự đổi sang đích trống. */
    private claimTarget(target: Node): void {
        ItemController.claimedTargets.add(target);
        for (const other of ItemController.instances) {
            if (other !== this && other.isValid) other.ensureFreeTarget();
        }
    }

    /** Đích trống gần nhất mà item đang nằm trong vùng snap (collider của đích hoặc snapDistance). */
    private findSnapTarget(): Node | null {
        const itemPos = this.node.worldPosition;
        const itemPos2D = new Vec2(itemPos.x, itemPos.y);
        let best: Node | null = null;
        let bestDist = Infinity;
        for (const t of this.candidateTargets) {
            if (ItemController.isTargetClaimed(t)) continue;
            if (this.getLockingParentItem(t)) continue;
            const dist = Vec3.distance(itemPos, t.worldPosition);
            const aabb = t.getComponent(Collider2D)?.worldAABB;
            const inside = !!aabb && aabb.contains(itemPos2D);
            if ((inside || dist <= this.snapDistance) && dist < bestDist) {
                best = t;
                bestDist = dist;
            }
        }
        return best;
    }

    /** Thả vào đích dùng chung khác targetPoint: tắt bóng ở đích cũ, đổi targetPoint sang đích mới. */
    private switchTarget(newTarget: Node): void {
        const old = this.targetPoint;
        if (old === newTarget) return;
        if (old && old.isValid) {
            this.itemGraphic.restoreTargetSprites();
            old.active = false;
            FollowNode.setSuppressedFor(old, false);
        }
        this.setTargetPoint(newTarget);
        // Ghi lại sprite của đích mới để restoreTargetSprites() lúc ghép xong trả đúng màu
        // (đích mới có thể đang bị item khác tô bóng persistent).
        this.itemGraphic.handleTargetSprites(newTarget, true);
    }

    /**
     * swapWithSharedTarget: item thả vào chỗ của đích dùng chung `spot` -> đem Target Point gốc của item tới chỗ đó
     * (đổi vị trí, sibling index, Sorting2D order với `spot`) và trả về Target Point gốc để ghép vào.
     * Mỗi item luôn ghép vào đích gốc của chính nó nên đích gốc không bao giờ bị item khác chiếm;
     * `spot` dời về chỗ cũ của đích gốc và vẫn trống cho item khác.
     */
    private swapHomeTargetInto(spot: Node): Node {
        const home = this.homeTarget ?? this.targetPoint;
        if (!home || !home.isValid || home === spot || ItemController.isTargetClaimed(home)) return spot;

        const homeWorld = home.worldPosition.clone();
        const spotWorld = spot.worldPosition.clone();
        home.setWorldPosition(spotWorld);
        spot.setWorldPosition(homeWorld);

        if (home.parent && home.parent === spot.parent) {
            const hi = home.getSiblingIndex();
            const si = spot.getSiblingIndex();
            home.setSiblingIndex(si);
            spot.setSiblingIndex(hi);
        }

        // Sorting2D: dời order cả nhánh theo chênh lệch order của 2 node gốc
        const hs = Sorting2D ? home.getComponent(Sorting2D) : null;
        const ss = Sorting2D ? spot.getComponent(Sorting2D) : null;
        if (hs && ss) {
            const delta = ss.sortingOrder - hs.sortingOrder;
            if (delta !== 0) {
                for (const s of home.getComponentsInChildren(Sorting2D)) s.sortingOrder += delta;
                for (const s of spot.getComponentsInChildren(Sorting2D)) s.sortingOrder -= delta;
            }
        }
        return home;
    }

    /**
     * glue Cocos: item nằm ngoài cây Scale (Holder/DragLayer — xem ItemGraphic) không tự ăn theo
     * zoom của phòng qua cây node, nên phải tự đồng bộ mỗi frame trong lúc còn đang hiển thị.
     * Chỉ chạy khi node đang active (Holder/đang kéo/đang bay vào đích), tự dừng khi ghép xong
     * (this.node.active = false trong moveToTarget()).
     */
    update(dt: number): void {
        if (this.isPlaced) return;
        this.tickLateShadow(dt);
        // Khay (ItemTray) tự lo scale: trong ô = vừa khít ô, lúc cầm = kích thước thật trong phòng
        if (ItemTray.instance) return;
        this.itemGraphic?.syncRoomZoomScale();
    }

    /**
     * Item không được cấp bóng (hết lượt shadowItemCount): cộng dồn thời gian kéo, quá
     * ItemManager.dragShadowDelay giây mà chưa ghép được thì mở khoá bóng cho riêng item này.
     */
    private tickLateShadow(dt: number): void {
        if (!this.dragging || this.shadowShownThisDrag) return;
        // Item đang bị SeatHandler chặn (chưa ghép item bắt buộc) -> không đếm, không mở bóng
        if (!this.canShowTargetShadow()) return;
        const im = ItemManager.instance;
        const delay = im?.dragShadowDelay ?? 0;
        if (delay <= 0) return;

        // Chỉ item nhỏ (contentSize < N×N) mới được hiện bóng muộn
        const maxSize = im?.dragShadowMaxSize ?? 0;
        if (maxSize > 0) {
            const ut = this.getComponent(UITransform);
            if (ut && (ut.width >= maxSize || ut.height >= maxSize)) return;
        }

        this.dragTimeTotal += dt;
        if (this.dragTimeTotal < delay) return;

        this.lateShadowUnlocked = true;
        this.shadowShownThisDrag = true;
        this.showTargetShadow();
    }

    /** Đồng bộ collider để Item luôn dùng Collider 2D (Box/Polygon/Circle) cho thao tác kéo-thả. */
    /** Collider của item chỉ dùng ở itemHitMode = Collider (thêm BoxCollider2D lúc cần, xem hitTest). */
    private setupCollider(): void {
        this.itemCollider = this.getComponent(Collider2D);
    }

    // ======================================================== Input & HitTest
    hitTest(worldPos: Vec3): boolean {
        if (UIManager.instance?.isGameEnded) return false;
        if (this.isPlaced || this.moving || !this.node.activeInHierarchy) return false;

        const im = ItemManager.instance;
        const mode = im?.itemHitMode ?? ItemHitMode.Pixel;
        if (mode === ItemHitMode.Collider) {
            if (!this.itemCollider) this.itemCollider = this.addComponent(BoxCollider2D);
            return DreamyInputManager.hitTestCollider(this.node, worldPos);
        }
        if (!DreamyInputManager.isNodeInteractable(this.node)) return false;

        // Nằm trong khay (ItemTray): bấm chỗ nào trong ô cũng cầm được (như collider phủ ô trước đây)
        const slot = this.currentHolderSlot;
        const tray = ItemTray.instance;
        if (slot && tray && slot.node.isChildOf(tray.node)) {
            const slotUT = slot.getComponent(UITransform);
            if (slotUT) return slotUT.getBoundingBoxToWorld().contains(new Vec2(worldPos.x, worldPos.y));
        }

        // Không có ảnh để bắt chạm -> lùi về collider (nếu item có)
        if (!ImageHitTest.hasImage(this.node)) return DreamyInputManager.hitTestCollider(this.node, worldPos);

        return ImageHitTest.hit(this.node, worldPos, mode === ItemHitMode.Pixel,
            im?.itemHitAlphaThreshold ?? 10, im?.itemHitPadding ?? 0);
    }

    /** Bắt đầu nhấc item lên (Pick) */
    onPointerDown(worldPos: Vec3, _ev: EventTouch): boolean {
        if (UIManager.instance?.isGameEnded) return false;
        if (this.isPlaced || this.moving) return false;

        this.initialWorldPos = this.node.worldPosition.clone();
        // MistakeHintMode: đếm số lần click liên tiếp vào item này (click item khác -> đếm lại)
        MistakeHintMode.clickHint?.onItemPressed(this);
        // Đích của item có thể đã bị item giống nó chiếm -> đổi sang đích trống trước khi hiện bóng
        this.ensureFreeTarget();

        // Đích nằm trong ngăn kéo đang đóng -> mở ngăn ra để thấy bóng đích
        if (this.canShowTargetShadow()) DrawerHandler.findFor(this.targetPoint)?.openDrawer();

        ItemTray.instance?.onItemTouched(this);

        // 1. Phát âm thanh Pick từ Ply_SoundManager (phản hồi ngay cả khi chỉ click)
        Ply_SoundManager.Ins?.playFx(FxType.PickItem);

        // 2. Chỉ ghi nhận nhấn + phồng nhẹ. Việc nhấc item (scale kéo, đổi layer, rời ô) để tới khi
        //    ngón tay đi quá dragStartThreshold (lift()) -> click không làm item nhảy layer / xoay.
        this.dragging = true;
        this.lifted = false;
        this.pressWorldPos.set(worldPos);
        this.itemMovement.pressFeedback();

        // 3. Hiện bóng (shadow) ở vị trí đích — chỉ hiện khi đang kéo item này, và chỉ
        //    khi chưa dùng hết shadowItemCount lượt (ItemManager.canShowDragShadow)
        //    hoặc item đã tick persistentShadow.
        // Item đang bị SeatHandler chặn không snap được -> không cấp (và không giữ) lượt bóng
        this.usedDragShadow = !this.persistentShadow
            && this.canShowTargetShadow()
            && ItemManager.instance?.canShowDragShadow(this) !== false;

        this.shadowShownThisDrag = this.persistentShadow || this.usedDragShadow || this.lateShadowUnlocked;
        if (this.shadowShownThisDrag) this.showTargetShadow();

        // 4. Thông báo cho ItemManager
        const im = ItemManager.instance;
        if (im) {
            if (im.isStuckHintActive) {
                if (im.stuckTargetItem && im.stuckTargetItem !== this) {
                    // Chạm sang item khác -> huỷ stuck hint 5s và chuyển về logic 3s
                    im.cancelStuckHint();
                } else if (im.stuckTargetItem === this) {
                    // Đang kéo đúng item stuck -> tạm ẩn hint trong lúc kéo
                    if (im.handHint) im.handHint.active = false;
                }
            } else {
                if (im.handHint) im.handHint.active = false;
            }

            im.isDragging = true;
            im.setLastItem(this);
            im.resetIdleTimer();
        }

        return true;
    }

    /** Ngón tay đã đi quá ngưỡng: nhấc item lên thật sự (trước đây làm ngay lúc nhấn). */
    private lift(touchPos: Vec3): void {
        this.lifted = true;
        this.itemMovement.clearPress();
        // Dừng mọi tween đang chạy trên node (pop-in, bay về ô/holder, nhấp nhô, phồng khi nhấn)
        TweenUtil.killAll(this.node);
        this.currentHolderSlot?.stopBobbingAnimation();

        // Đưa lên lớp kéo trên cùng TRƯỚC, khay tính scale theo cha mới (giữ world transform)
        this.itemGraphic.bringToFront();
        // Item trong khay: tween nhanh về scale thật trong phòng (= target), không phóng to thêm
        const inTray = ItemTray.instance?.liftItem(this) ?? false;
        this.itemMovement.startDragAnimation(!inTray);

        WorldScrollManager.instance?.itemPickedUp(this);
        // Offset tính lại SAU bringToFront/scale: tâm item trượt từ chỗ đang cầm về ngón tay
        this.itemMovement.beginFollow(touchPos);
    }

    /** Di chuyển theo ngón tay / chuột */
    onPointerMove(worldPos: Vec3, _ev: EventTouch): void {
        if (!this.dragging) return;
        if (!this.lifted) {
            const threshold = ItemManager.instance?.dragStartThreshold ?? 10;
            if (Vec3.squaredDistance(worldPos, this.pressWorldPos) < threshold * threshold) return;
            this.lift(worldPos);
        }
        // ItemMovement.update() kéo tâm item về ngón tay trong dragCenterDuration giây
        this.itemMovement.setFollowTarget(worldPos);
    }

    /** Thả tay (Pointer Up) */
    onPointerUp(_worldPos: Vec3, _ev: EventTouch): void {
        if (!this.dragging) return;
        this.dragging = false;

        const im = ItemManager.instance;
        if (im) {
            im.isDragging = false;
            im.resetIdleTimer();
        }

        if (!this.lifted) {
            this.clickReleased();
            return;
        }
        this.lifted = false;
        this.itemMovement.endFollow();
        this.itemMovement.stopDragAnimation();
        this.checkSnap();
    }

    /** Huỷ thao tác giữa chừng */
    onPointerCancel(): void {
        if (!this.dragging) return;
        this.dragging = false;
        if (ItemManager.instance) ItemManager.instance.isDragging = false;

        if (!this.lifted) {
            this.clickReleased();
            return;
        }
        this.lifted = false;
        this.itemMovement.endFollow();
        this.itemMovement.stopDragAnimation();
        this.snapFailed();
    }

    /**
     * Nhả tay khi chưa kéo (click): item chưa rời chỗ nên chỉ nảy về scale cũ, tắt bóng đích.
     * Không xoay lệch, không bay về, không đổi layer. MistakeHintMode vẫn đếm như thả hụt.
     */
    private clickReleased(): void {
        this.itemMovement.releasePress();
        this.usedDragShadow = false;
        ItemController.refreshDrawer(DrawerHandler.findFor(this.targetPoint));
        this.hideTargetShadow();
        this.reportWrongDrop();
        ItemManager.instance?.showStuckHintAgain();
    }

    // ======================================================== Target shadow
    /** Bật bóng ở đích khi bắt đầu kéo item (hoặc ngay từ đầu nếu persistentShadow). */
    showTargetShadow(): void {
        const target = this.targetPoint;
        if (!target || !target.isValid || this.isPlaced) return;
        // Chưa ghép xong các item bắt buộc (SeatHandler.requiredItems) -> chưa hiện bóng.
        // Với persistentShadow: ItemManager.refreshPersistentShadows() sẽ bật lại khi đủ điều kiện.
        if (!this.canShowTargetShadow()) return;

        // có thể được gọi từ ItemManager.start()/onBoxFirstClicked() khi node item chưa
        // active (onLoad chưa chạy) -> itemGraphic có thể chưa được gán.
        if (!this.itemGraphic) this.itemGraphic = this.getComponent(ItemGraphic) ?? this.addComponent(ItemGraphic);

        target.active = true;
        // Đích có spine: lúc kéo chỉ hiện Image dạng bóng, spine chưa bật
        this.setTargetSpineMode(target, false);
        this.itemGraphic.handleTargetSprites(target, true);
        // Node tách ra theo target (FollowNode, vd cuaso_top) không được hiện khi target chỉ là bóng
        FollowNode.setSuppressedFor(target, true);
    }

    /**
     * Bóng ở đích chỉ được hiện khi SeatHandler (nếu có) đã thoả requiredItems
     * và đích không nằm trong đích của item khác chưa ghép (vd đồ trong tủ lạnh).
     */
    canShowTargetShadow(): boolean {
        const seat = this.getComponent(SeatHandler);
        if (seat && !seat.canPlace()) return false;
        return !this.getLockingParentItem(this.targetPoint);
    }

    /**
     * Đích nằm bên trong đích của item khác (vd HolderDrawer_tu lanh_sua nằm trong Holder_tu lanh f)
     * mà item đó chưa ghép -> đích đang bị ẩn theo cha, chưa được ghép vào.
     */
    private getLockingParentItem(target: Node | null): ItemController | null {
        if (!target || !target.isValid) return null;
        const others = ItemController.getAllItems();
        for (let n = target.parent; n; n = n.parent) {
            for (const other of others) {
                if (other === this || other.isPlaced || !other.isValid) continue;
                if (other.targetPoint === n || other.homeTarget === n) return other;
            }
        }
        return null;
    }

    /** Mọi item của màn: lấy từ ItemManager.itemList (gồm cả item chưa active), trống thì lấy item đã onLoad. */
    private static getAllItems(): ItemController[] {
        // Cache theo frame: getLockingParentItem/refreshDrawer gọi lặp lại nhiều lần trong cùng 1 frame
        const frame = director.getTotalFrames();
        if (ItemController.allItemsCache && ItemController.allItemsFrame === frame) return ItemController.allItemsCache;
        ItemController.allItemsFrame = frame;
        return (ItemController.allItemsCache = ItemController.collectAllItems());
    }
    private static allItemsCache: ItemController[] | null = null;
    private static allItemsFrame = -1;

    private static collectAllItems(): ItemController[] {
        const itemList = ItemManager.instance?.itemList;
        if (!itemList || itemList.length === 0) return [...ItemController.instances];
        const out: ItemController[] = [];
        for (const n of itemList) {
            const ic = n?.isValid ? n.getComponent(ItemController) : null;
            if (ic) out.push(ic);
        }
        return out;
    }

    /** Ngăn kéo còn item chưa ghép có đích trong ngăn -> giữ mở; ghép hết rồi -> tự đóng sau closeDelay. */
    private static refreshDrawer(drawer: DrawerHandler | null): void {
        if (!drawer) return;
        const pending = ItemController.getAllItems().some((ic) => ic.isValid && !ic.isPlaced
            && ic.candidateTargets.some((t) => drawer.contains(t)));
        if (pending) drawer.openDrawer();
        else drawer.closeAfterDelay();
    }

    /** Tắt bóng khi thả tay mà chưa ghép được. Bỏ qua nếu bóng là persistent. */
    private hideTargetShadow(): void {
        const target = this.targetPoint;
        if (!target || !target.isValid || this.isPlaced) return;
        if (this.persistentShadow) return;

        // trả sprite về màu gốc trước rồi mới ẩn node, để lần sau bật lại sạch sẽ
        this.itemGraphic.restoreTargetSprites();
        target.active = false;
        FollowNode.setSuppressedFor(target, false);
    }

    // ======================================================== Snap Logic
    /** Kiểm tra xem item có đủ gần đích để ghép không */
    private checkSnap(): void {
        // targetPoint + sharedTargets: lấy đích trống gần nhất, đích đã có item thì bỏ qua
        const snapTarget = this.findSnapTarget();

        if (snapTarget) {
            // Kiểm tra điều kiện phụ (SeatHandler nếu có)
            const seat = this.getComponent(SeatHandler);
            if (seat && !seat.canPlace()) {
                console.log('[ItemController] Phải đặt item khác trước!');
                this.reportWrongDrop();
                // Bị chặn ngay TRÊN đích: nằm lại đó trông như đã ghép -> bay về lại chỗ cũ (slot)
                this.snapFailed(true);
                return;
            }
            this.switchTarget(this.swapWithSharedTarget ? this.swapHomeTargetInto(snapTarget) : snapTarget);
            this.moveToTarget();
        } else {
            this.reportWrongDrop();
            this.snapFailed();
        }
    }

    /** MistakeHintMode: thả ra mà không ghép được (kể cả chỉ click) -> click đủ số lần thì hiện tay. */
    private reportWrongDrop(): void {
        MistakeHintMode.clickHint?.onItemReleased(this);
    }

    /**
     * Thả trượt: Bay về vị trí ban đầu (Holder / vị trí nhấc lên). Thả hụt không phát âm thanh.
     * returnToSlot: item đang nằm Holder / vùng spawn thì bay về lại đúng chỗ của slot thay vì nằm lại chỗ thả
     * (dùng khi SeatHandler chặn — chỗ thả là chính đích nên nằm lại trông như đã ghép).
     */
    private snapFailed(returnToSlot = false): void {
        // Thả hụt KHÔNG tốn lượt bóng — lần cầm sau vẫn xin lại bình thường
        this.usedDragShadow = false;

        // Thả hụt -> ngăn vẫn còn item chưa ghép (chính item này) nên giữ mở
        ItemController.refreshDrawer(DrawerHandler.findFor(this.targetPoint));

        // Item trong khay -> bay về lại ô của nó
        if (ItemTray.instance?.returnItem(this)) {
            this.hideTargetShadow();
            ItemManager.instance?.showStuckHintAgain();
            return;
        }

        // Thả hụt -> ẩn bóng đi, chỉ hiện lại khi cầm item lên lần sau
        this.hideTargetShadow();

        // Item của vùng spawn (slot động) thả hụt RA NGOÀI vùng -> bay về chỗ cũ, không nằm lại ngoài phòng
        // (màn ngang có khoảng trống lớn hai bên phòng). Thả hụt trong vùng vẫn nằm lại chỗ thả như cũ.
        if (!returnToSlot && this.currentHolderSlot) {
            const area = AreaItemSpawner.instance?.areaColliderOf(this.currentHolderSlot) ?? null;
            if (area && !AreaItemSpawner.containsPoint(area, this.node.worldPosition)) returnToSlot = true;
        }

        if (this.currentHolderSlot && returnToSlot) {
            // Bay về chỗ của slot (vẫn ở lớp kéo cho tới khi tới nơi -> không bị item khác che lúc bay),
            // tới nơi mới trả về slot và nhấp nhô tiếp. Không killAll: giữ tween thu scale chạy song song.
            const slot = this.currentHolderSlot;
            const home = (slot.originPosition ?? slot.node).worldPosition.clone();
            TweenUtil.moveTo(this.node, home, this.moveDuration, 'quadOut', () => {
                if (this.isPlaced || this.dragging || this.currentHolderSlot !== slot) return;   // đã bị cầm lại giữa chừng
                this.itemGraphic.restoreOriginalLayers();
                slot.startBobbingAnimation();
                ItemManager.instance?.showStuckHintAgain();
            });
        } else if (this.currentHolderSlot) {
            // Thả hụt: GIỮ NGUYÊN vị trí vừa thả, KHÔNG bay về lại Holder.
            // Không killAll nữa: để tween thu scale (stopDragAnimation) chạy hết cho mượt.
            // (Trước đây killAll giết luôn cả tween xoay lệch lẫn thu scale -> item kẹt ở scale kéo.)
            this.itemGraphic.restoreOriginalLayers();
            this.currentHolderSlot.startBobbingAnimation();   // nhấp nhô tiếp ngay tại vị trí vừa thả
            ItemManager.instance?.showStuckHintAgain();
        } else if (WorldScrollManager.instance) {
            WorldScrollManager.instance.itemReturned(this);
            ItemManager.instance?.showStuckHintAgain();
        } else {
            // Không killAll: giữ tween thu scale (stopDragAnimation) chạy song song với bay về
            TweenUtil.moveTo(this.node, this.initialWorldPos, this.moveDuration, 'quadOut', () => {
                this.itemGraphic.restoreOriginalLayers();
                ItemManager.instance?.showStuckHintAgain();
            });
        }
    }

    /** Ghép đúng: Bay vào Target + bật Target + phát âm thanh Done/LandRight */
    private moveToTarget(): void {
        const target = this.targetPoint!;
        this.moving = true;
        // Chiếm đích ngay lúc bắt đầu bay -> item khác không snap vào đích này nữa
        this.claimTarget(target);

        WorldScrollManager.instance?.itemPlaced(this);

        this.itemMovement.moveToTarget(target, this.moveDuration, () => {
            // Đích rỗng (HPlaceHolder bên Unity: renderer tắt, không sprite) -> item ở lại đích làm hình,
            // thay vì ẩn item để hình của đích hiện thay. Phải xét TRƯỚC khi bóng / FX được gắn vào đích.
            const keepItemVisible = !ItemGraphic.hasVisual(target);

            // 1. Kích hoạt Target và tất cả các node con của Target
            target.active = true;
            for (const child of target.children) {
                child.active = true;
            }
            // Đích có spine: tắt Image, bật spine
            this.setTargetSpineMode(target, true);
            // Ghép xong -> node FollowNode theo target mới được hiện
            FollowNode.setSuppressedFor(target, false);

            this.isPlaced = true;

            // 2. Kích hoạt spine hoặc trigger phụ
            this.getComponent(TurnOnSpine)?.activateSpine();
            for (const n of this.deactiveOnPlaced) if (n && n.isValid) n.active = false;
            for (const n of this.activeOnPlaced) if (n && n.isValid) n.active = true;
            this.getComponent(OpenItem)?.onItemPlaced();

            // 3. Phát âm thanh Done / LandRight từ Ply_SoundManager
            const soundTypes = this.soundTypes.length > 0
                ? this.soundTypes
                : [this.materialType];
            const fxTypes = soundTypes
                .filter((materialType) => materialType !== MaterialType.None)
                .map((materialType) => this.materialTypeToFxType(materialType))
                .filter((fxType): fxType is FxType => fxType !== null);
            const sm = Ply_SoundManager.Ins;
            if (sm) {
                this.landSoundPlaying = true;
                const list = fxTypes.length > 0 ? fxTypes : [FxType.HeavyWood];
                if (this.playSoundsTogether) sm.playFxTogether(list, () => this.onLandSoundDone());
                else sm.playFxSequence(list, () => this.onLandSoundDone());
            }


            // 4. Giải phóng slot nếu nằm trong thanh bar
            if (this.currentHolderSlot) {
                const freed = this.currentHolderSlot;
                freed.clearSlot();
                this.currentHolderSlot = null;
                // Khay: ô vừa trống -> lấp item tiếp theo
                ItemTray.instance?.onSlotFreed(freed);
                // Spawner chế độ Holder Nodes: item kế tiếp trong hàng vào Holder vừa trống
                AreaItemSpawner.active?.onSlotFreed(freed);
            }

            this.itemGraphic.restoreOriginalLayers();
            this.itemGraphic.matchItemSortingOrderToTarget(target);
            this.node.setWorldRotation(target.worldRotation);
            this.itemGraphic.restoreTargetSprites();
            // restoreTargetSprites bật lại sprite đích đã tô bóng -> đích có spine thì tắt lại ảnh tĩnh
            this.setTargetSpineMode(target, true);
            this.placeDropShadows(target);
            // Unity: MatchItemSortingOrderToTarget — về lại order Unity (item + bóng vừa chuyển sang đích)
            ItemGraphic.setMapSorting(this.node, true);
            for (const s of this.dropShadows) if (s && s.isValid) ItemGraphic.setMapSorting(s, true);

            this.moving = false;
            DreamyInputManager.unregister(this);

            if (keepItemVisible) {
                // 5. Ở lại đích: giờ là anh em của đích trong cây phòng (Items/Holders cùng transform),
                //    trả về đúng kích thước gốc — bỏ scale khay / kéo và hệ số zoom đang nhân vào ảnh.
                TweenUtil.killAll(this.node);
                this.node.setPosition(target.position);
                this.node.setScale(this.itemMovement.originalScale);
                this.itemGraphic.resetZoomScale();
            } else {
                // 5. Ẩn item đi (hình ảnh ở Target đã hiện lên thay thế)
                this.node.active = false;
            }

            // 6. Hiệu ứng Blink / Star FX
            this.spawnBlinkEffect(target);
            // Vừa ghép tủ (đích chứa ngăn kéo) -> mở các ngăn còn item chưa ghép.
            // Đích nằm trong ngăn kéo -> ngăn chỉ đóng khi đã ghép hết item của ngăn.
            for (const d of target.getComponentsInChildren(DrawerHandler)) ItemController.refreshDrawer(d);
            ItemController.refreshDrawer(DrawerHandler.findFor(target));

            // 7. Báo cho ItemManager tiến độ
            //    Item được cấp bóng lúc kéo -> giờ mới trừ 1 lượt trong shadowItemCount.
            if (this.usedDragShadow) {
                this.usedDragShadow = false;
                ItemManager.instance?.notifyDragShadowPlaced();
            }
            ItemManager.instance?.itemArrivedAtTarget(this);
            ItemManager.instance?.setLastItem(null);
            // Item này có thể là requiredItem của item khác -> bật bóng persistent vừa được mở khoá
            ItemManager.instance?.refreshPersistentShadows();

            ChangeLight.notifyItemPlaced();
        });
    }

    /** Gọi cb khi âm thanh ghép của item phát xong (không phát / đã xong -> gọi ngay). */
    whenLandSoundDone(cb: () => void): void {
        if (this.landSoundPlaying) this.landSoundWaiters.push(cb);
        else cb();
    }

    private onLandSoundDone(): void {
        this.landSoundPlaying = false;
        const waiters = this.landSoundWaiters;
        this.landSoundWaiters = [];
        for (const cb of waiters) cb();
    }

    /**
     * Đích có node spine (sp.Skeleton) bên trong: spineOn = false -> hiện Image, tắt spine (lúc bóng);
     * spineOn = true -> tắt Image, bật spine (ghép xong). Đích không có spine thì không làm gì.
     */
    private setTargetSpineMode(target: Node, spineOn: boolean): void {
        const skeletons = target.getComponentsInChildren(sp.Skeleton);
        if (skeletons.length === 0) return;
        for (const sk of skeletons) sk.node.active = spineOn;
        const img = target.getChildByName('Image');
        if (img) img.active = !spineOn;
        else {
            // SceneBuilder.flattenImageNode: Sprite nằm ngay trên đích, không có node con Image
            const sr = target.getComponent(Sprite);
            if (sr) sr.enabled = !spineOn;
        }
    }

    private materialTypeToFxType(materialType: MaterialType): FxType | null {
        const soundName = MaterialType[materialType];
        const fxType = FxType[soundName as keyof typeof FxType]
            ?? FxType[`${soundName.charAt(0).toLowerCase()}${soundName.slice(1)}` as keyof typeof FxType];
        return typeof fxType === 'number' ? fxType : null;
    }

    /** Spawn hiệu ứng lấp lánh khi đặt đúng vào target */
    private spawnBlinkEffect(target: Node): void {
        let fxNode: Node | null = null;

        // 1. Lấy effect từ Ply_Pool (hoặc ObjectPool)
        if (Ply_Pool.Ins) {
            const unit = Ply_Pool.Ins.spawn(PlyPoolType.CorrectEffect, target.worldPosition);
            if (unit) fxNode = unit.node;
        } else if (ObjectPool.instance) {
            fxNode = ObjectPool.instance.spawn(PoolType.BlinkFX, target.worldPosition);
        }

        if (!fxNode) return;

        // 2. Cho nó là con của targetNode, đặt tại tâm khung item và rải sao vừa contentSize
        fxNode.setParent(target, false);
        fxNode.active = true;
        const blink = fxNode.getComponent(BlinkEffect) ?? fxNode.addComponent(BlinkEffect);
        blink.fitToNode(target);

        // 3. Reset ParticleSystem2D để kích hoạt phát hạt.
        //    GROUPED: hạt gắn theo emitter -> pan/zoom BaseRoom thì FX đi theo đồ đã snap
        //    (prefab để FREE = hạt nằm ở world space, kéo phòng thì FX đứng im).
        for (const ps of fxNode.getComponentsInChildren(ParticleSystem2D)) {
            ps.positionType = ParticleSystem2D.PositionType.GROUPED;
            ps.resetSystem();
        }

        // 4. Bật deSpawnByTime tự thu hồi về pool sau thời gian định sẵn (2s)
        blink.deSpawnByTime(2);
    }
}

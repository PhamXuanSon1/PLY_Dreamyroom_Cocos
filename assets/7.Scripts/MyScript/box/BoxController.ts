/**
 * BoxController — port từ Assets/_GAME/Script/Box/BoxController.cs (Unity)
 *
 * KHÁC bản Unity:
 *   - Không poll Input + Physics.Raycast; đăng ký IPointerHandler ở mức Box.
 *   - DOJump -> TweenUtil.jumpTo.
 *   - SaveLayersAndSetTo20 -> ItemGraphic.bringToFront (lớp kéo).
 *   - Bỏ SetLayerRecursively (dead code bên Unity, không nơi nào gọi).
 */

import { _decorator, BoxCollider2D, Collider2D, Component, Enum, EventTouch, Node, randomRange, UITransform, Vec2, Vec3 } from 'cc';
import { DreamyInputManager, InputPriority, IPointerHandler } from '../core/DreamyInputManager';
import { BoxGraphic } from './BoxGraphic';
import { ItemManager } from '../managers/ItemManager';
import { UIManager } from '../managers/UIManager';
import { BaseRoomManager } from '../managers/BaseRoomManager';
import { ItemController } from '../item/ItemController';
import { ItemMovement } from '../item/ItemMovement';
import { ItemGraphic } from '../item/ItemGraphic';
import { AreaItemSpawner } from '../managers/AreaItemSpawner';
import { HandOfBox } from '../utils/HandOfBox';
import { HolderSlot } from '../utils/HolderSlot';
import { Ply_SoundManager, FxType } from '../ScriptTemplate/Ply_SoundManager';
import { TweenUtil } from '../core/TweenUtil';

const { ccclass, property } = _decorator;

@ccclass('BoxController')
export class BoxController extends Component implements IPointerHandler {

    @property({ type: Node, tooltip: 'Vị trí hộp di chuyển tới sau intro.' })
    MoveAfterIntroPosOfBox: Node | null = null;

    @property({ tooltip: 'Thời gian di chuyển hộp tới vị trí MoveAfterIntroPosOfBox (giây).' })
    moveAfterIntroDuration = 1.2;

    @property({ type: Node, tooltip: 'Bàn tay/chữ hướng dẫn click vào hộp.' })
    handText: Node | null = null;

    @property({ type: HandOfBox, tooltip: 'Script di chuyển bàn tay theo hộp lúc intro.' })
    handOfBox: HandOfBox | null = null;

    @property({ type: Node, tooltip: 'Thanh trượt UI hiện khi bắt đầu tương tác.' })
    slider: Node | null = null;

    @property({ tooltip: 'Đã xong lượt click tutorial mở hộp đầu tiên chưa.' })
    finishedTutorial = false;

    @property({ tooltip: 'Click Box lần đầu: chờ bao nhiêu giây (tính từ lúc click) thì item đầu tiên bay ra. 0 = bay ra ngay.', min: 0 })
    firstItemDelay = 1;

    @property({ type: [Node], tooltip: 'Các node bị tắt (active = false) ngay khi click Box lần đầu tiên.' })
    deactivateOnFirstClick: Node[] = [];

    // ========================================== THÔNG SỐ NHẢY ITEM (DOJUMP)
    @property({ tooltip: 'Độ cao cực đại của đường bay Parabol (pixel).' })
    jumpHeight = 150;

    @property({ tooltip: 'Thời gian item bay từ hộp tới Holder (giây).' })
    jumpDuration = 1.0;

    @property({ tooltip: 'Số nhịp nảy khi bay (mặc định 1 nhịp).' })
    jumpCount = 1;

    @property({ tooltip: 'Kiểu gia tốc nảy (easing), vd: backOut, quadOut, sineOut.' })
    jumpEasing = 'backOut';

    // ========================================== CLICK 1 LẦN RA HẾT ITEM (port từ PLY27)
    @property({
        group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' },
        tooltip: 'Bật: mỗi lần click hộp nhả HẾT item của lượt (tới spawnLimit) ra vùng Spawn Area, mỗi item nằm 1 chỗ ngẫu nhiên và nhấp nhô. '
            + 'Tắt: mỗi click 1 item vào Holder như cũ. Hết item thì hộp tự đóng / bay đi (BoxManager / MapPhaseManager).',
    })
    spawnAllOnClick = false;

    @property({
        type: Collider2D, group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' },
        tooltip: 'Vùng item rơi xuống: node có Box / Circle / Polygon Collider2D (nên nằm trong Canvas UI giống Holder).',
        visible(this: BoxController) { return this.spawnAllOnClick; },
    })
    spawnArea: Collider2D | null = null;

    @property({
        group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' }, min: 0,
        tooltip: 'Thu vùng vào trong bao nhiêu px để item không sát mép (Box/Circle).',
        visible(this: BoxController) { return this.spawnAllOnClick; },
    })
    spawnEdgePadding = 60;

    @property({
        group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' }, min: 0,
        tooltip: 'Khoảng cách thời gian giữa 2 item bay ra (giây). 0 = bắn TẤT CẢ cùng lúc.',
        visible(this: BoxController) { return this.spawnAllOnClick; },
    })
    spawnInterval = 0.25;

    @property({
        group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' },
        tooltip: 'Bật: item sau chỉ bay khi item trước ĐÃ ĐÁP XUỐNG (+ Spawn Interval). Tắt: chỉ cách nhau Spawn Interval.',
        visible(this: BoxController) { return this.spawnAllOnClick; },
    })
    waitPreviousLanded = false;

    @property({
        group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' },
        tooltip: 'Khoảng nhấp nhô lên xuống của item nằm chờ trong vùng (px).',
        visible(this: BoxController) { return this.spawnAllOnClick; },
    })
    spawnBobbingDistance = 20;

    @property({
        group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' }, min: 0.1,
        tooltip: 'Thời gian 1 chu kỳ nhấp nhô (giây). Mỗi item lệch ngẫu nhiên ±15%.',
        visible(this: BoxController) { return this.spawnAllOnClick; },
    })
    spawnBobbingDuration = 1.6;

    @property({
        group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' },
        tooltip: 'Phát sound mỗi khi 1 item bay ra khỏi hộp.',
        visible(this: BoxController) { return this.spawnAllOnClick; },
    })
    playSpawnFx = true;

    @property({
        type: Enum(FxType), group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' },
        tooltip: 'Sound phát khi item bay ra (clip cấu hình trong Ply_SoundManager).',
        visible(this: BoxController) { return this.spawnAllOnClick && this.playSpawnFx; },
    })
    spawnFxType: FxType = FxType.ClickBox;

    @property({
        group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' }, range: [0, 1, 0.05], slide: true,
        tooltip: 'Nhân thêm vào volume của sound (1 = giữ nguyên volume trong Ply_SoundManager).',
        visible(this: BoxController) { return this.spawnAllOnClick && this.playSpawnFx; },
    })
    spawnFxVolume = 1;

    @property({
        group: { name: 'Click 1 lần ra hết item', id: 'spawnAll' }, min: 1, step: 1,
        tooltip: 'Cứ N item bay ra mới phát sound 1 lần (item 1, 1+N, 1+2N…). 1 = item nào cũng phát. '
            + 'Tăng lên nếu sound phát lại dồn quá nhanh.',
        visible(this: BoxController) { return this.spawnAllOnClick && this.playSpawnFx; },
    })
    spawnFxEveryNItems = 3;

    /** Số item đã bay ra trong đợt nhả hiện tại (đếm cho spawnFxEveryNItems). */
    private spawnFxCounter = 0;

    private isClicked = false;
    private isClosing = false;
    /** Đang nhả hết item ra vùng (spawnAllOnClick) — khoá click tới khi item cuối rời hộp. */
    private dispensingAll = false;

    /** Hộp đang nhận click (không đang mở lần đầu / đóng / bay đi / nhả hết item). */
    get canClick(): boolean { return !this.isClicked && !this.isClosing && !this.dispensingAll; }
    private hasBeenClicked = false;
    private boxGraphic: BoxGraphic | null = null;

    readonly inputPriority = InputPriority.Box;

    // ======================================================== lifecycle
    onLoad() {
        this.boxGraphic = this.getComponent(BoxGraphic);
        this.boxGraphic?.playReady();
    }

    onEnable() {
        DreamyInputManager.register(this);
        this.node.on(Node.EventType.TOUCH_START, this.onDirectTouch, this);
    }

    onDisable() {
        DreamyInputManager.unregister(this);
        this.node.off(Node.EventType.TOUCH_START, this.onDirectTouch, this);
    }

    private onDirectTouch(): void {
        this.onClick();
    }

    // ======================================================== input
    hitTest(worldPos: Vec3): boolean {
        if (UIManager.instance?.isGameEnded) return false;
        if (!this.canClick) return false;
        if (DreamyInputManager.hitTestCollider(this.node, worldPos)) return true;
        const ut = this.getComponent(UITransform);
        if (ut && ut.getBoundingBoxToWorld().contains(new Vec2(worldPos.x, worldPos.y))) {
            return true;
        }
        return false;
    }

    onPointerDown(_worldPos: Vec3, _ev: EventTouch): boolean {
        if (UIManager.instance?.isGameEnded) return false;
        if (!this.canClick) return false;
        this.onClick();
        return true;
    }

    // ======================================================== logic
    /** Unity: OnClick */
    private onClick(): void {
        if (ItemManager.instance?.openingPlacementActive) return;
        if (UIManager.instance?.isGameEnded) {
            UIManager.instance.gotoStore();
            return;
        }
        if (!this.canClick) return;

        Ply_SoundManager.Ins?.playFx(FxType.ClickBox);

        this.applyFirstClickDeactivation();

        const im = ItemManager.instance;
        if (im) {
            if (im.handIntro) im.handIntro.active = false;
            im.enableFirstClickObjects();
            im.onBoxFirstClicked();
        }

        // Đồng hồ tự ép ra Store (UIManager.autoEndAfterSeconds) chỉ bắt đầu đếm từ click Box đầu tiên.
        UIManager.instance?.startAutoEndTimer();

        if (this.handText) {
            this.handText.active = false;
        }

        if (this.handOfBox) {
            this.handOfBox.moveAfterIntro(this.moveAfterIntroDuration);
            this.handOfBox.node.active = false;
        }

        this.isClicked = true;

        if (this.slider) this.slider.active = true;

        // ---- CLICK ĐẦU TIÊN ----
        if (!this.finishedTutorial) {
            this.boxGraphic?.playFirstOpen();

            // khoá click ngay (kể cả trong lúc chờ firstItemDelay) nếu sẽ nhả hết item
            if (this.spawnAllOnClick) this.dispensingAll = true;
            if (this.firstItemDelay > 0) TweenUtil.delayedCall(this, this.firstItemDelay, () => this.dispense());
            else this.dispense();

            if (this.MoveAfterIntroPosOfBox) {
                TweenUtil.moveTo(this.node, this.MoveAfterIntroPosOfBox.worldPosition, this.moveAfterIntroDuration, 'linear');
            }

            const finish = () => {
                this.finishedTutorial = true;
                // Unity giữ cờ này trên ItemManager — đồng bộ để script khác đọc được
                if (ItemManager.instance) ItemManager.instance.finishedTutorial = true;
                this.isClicked = false;
            };

            const room = BaseRoomManager.instance;
            // Ver có intro đặt cây đã đưa phòng tới Map 1: chỉ chờ nhả item, không chạy lại camera.
            if (room?.hasCompletedIntro) {
                if (this.firstItemDelay > 0) TweenUtil.delayedCall(this, this.firstItemDelay, finish);
                else finish();
            } else if (room) room.playIntroAnimation(finish);
            else finish();

            return;
        }

        // ---- NHỮNG CLICK SAU ----
        if (!this.spawnAllOnClick) this.boxGraphic?.playItemDispense();   // spawn-all: mỗi item tự chạy anim
        this.dispense();
        this.isClicked = false;
    }

    /** Nhả item theo chế độ: 1 item vào Holder, hoặc hết item của lượt ra vùng (spawnAllOnClick). */
    private dispense(): void {
        if (this.spawnAllOnClick) this.spawnAllItems();
        else this.spawnItem();
    }

    // ======================================================== click 1 lần ra hết item
    /** Số item đang bay từ hộp ra vùng (chưa đáp). */
    private inFlight = 0;

    /**
     * Nhả lần lượt mọi item còn lại của lượt ra Spawn Area. Lấy TỪNG item ngay lúc nó bay (không rút hết trước),
     * để ItemManager chỉ báo "hết item" (BoxManager -> đóng hộp / MapPhaseManager -> hộp bay đi) khi item cuối
     * đã rời hộp — tránh flyAway huỷ mất các item đang hẹn giờ.
     */
    private spawnAllItems(): void {
        if (!ItemManager.instance || !AreaItemSpawner.instance) {
            console.warn('[BoxController] spawnAllOnClick cần ItemManager + AreaItemSpawner (mode Box) trong scene!');
            this.dispensingAll = false;
            return;
        }
        if (!this.spawnArea) console.warn('[BoxController] Chưa gán Spawn Area — item sẽ rơi ngay tại hộp.');

        this.dispensingAll = true;
        this.spawnFxCounter = 0;   // mỗi đợt nhả: item đầu tiên luôn có sound
        const taken = AreaItemSpawner.instance.getTakenAreaPoints();

        // interval 0 + không chờ đáp: bắn tất cả trong cùng 1 frame
        if (this.spawnInterval <= 0 && !this.waitPreviousLanded) {
            const im = ItemManager.instance;
            let count = 0;
            this.boxGraphic?.playItemDispense();
            this.playSpawnSound();
            for (let n = im.getCurrentItem(); n; n = im.getCurrentItem()) {
                this.launchToArea(n, taken);
                count++;
            }
            if (count === 0) console.warn('[BoxController] Hết item rồi!');
            this.dispensingAll = false;
            return;
        }

        this.launchNext(taken, true);
    }

    /** Sound lúc item bay ra khỏi hộp — chỉ phát ở item thứ 1, 1+N, 1+2N… của đợt (spawnFxEveryNItems). */
    private playSpawnSound(): void {
        const n = Math.max(1, Math.floor(this.spawnFxEveryNItems));
        const index = this.spawnFxCounter++;
        if (!this.playSpawnFx || index % n !== 0) return;
        Ply_SoundManager.Ins?.playFx(this.spawnFxType, this.spawnFxVolume);
    }

    /** Bắn 1 item rồi hẹn item kế tiếp (hoặc chờ nó đáp nếu waitPreviousLanded); hết item thì mở khoá click. */
    private launchNext(taken: Vec3[], first: boolean): void {
        if (!this.dispensingAll || UIManager.instance?.isGameEnded) { this.dispensingAll = false; return; }
        const item = ItemManager.instance?.getCurrentItem() ?? null;
        if (!item) {
            if (first) console.warn('[BoxController] Hết item rồi!');
            this.dispensingAll = false;
            // item cuối đã đáp trước cả lúc hết hàng (Spawn Interval > thời gian bay) -> hint ở đây
            if (!first && this.inFlight <= 0) ItemManager.instance?.showFirstDragHint(null);
            return;
        }

        this.boxGraphic?.playItemDispense();
        this.playSpawnSound();
        const next = () => TweenUtil.delayedCall(this, this.spawnInterval, () => this.launchNext(taken, false));
        this.launchToArea(item, taken, this.waitPreviousLanded ? next : undefined);
        if (!this.waitPreviousLanded) next();
    }

    /** Một item bay từ hộp tới 1 HolderSlot động đặt ngẫu nhiên trong Spawn Area (nhấp nhô / thả hụt / hint như Holder). */
    private launchToArea(item: Node, taken: Vec3[], onLanded?: () => void): void {
        const spawner = AreaItemSpawner.instance;
        if (!spawner || !item?.isValid) { onLanded?.(); return; }

        const pos = AreaItemSpawner.pickPointIn(this.spawnArea, this.spawnEdgePadding, 30, taken)
            ?? (this.spawnArea?.node ?? this.node).worldPosition.clone();
        taken.push(pos);

        const slotParent = this.spawnArea?.node ?? spawner.node;
        const slot = spawner.createAreaSlot(slotParent, pos, this.spawnBobbingDistance, this.spawnBobbingDuration);

        this.inFlight++;
        this.launchItem(item, slot, (itemScript) => {
            this.inFlight--;
            // Item vừa vào slot -> xếp lại để item chơi trước vẽ đè lên item chơi sau
            this.sortSpawnSlotsByPlayOrder(slotParent);
            // Hint dắt tay: chỉ khi item CUỐI của đợt đã đáp (không còn item bay / chờ bắn)
            if (this.inFlight <= 0 && !this.dispensingAll && itemScript) ItemManager.instance?.showFirstDragHint(itemScript);
            onLanded?.();
        });
    }

    /**
     * Thứ tự vẽ trong vùng spawn. Item chưa ghép bị tắt Sorting2D (ItemController.onLoad -> setMapSorting false)
     * nên vẽ theo THỨ TỰ CÂY: SpawnSlot đứng sau vẽ đè lên. Slot mới luôn thêm vào cuối, mà hộp nhả theo thứ tự
     * chơi -> item chơi trước bị đè dưới. Hàm này xếp lại các SpawnSlot (chỉ đổi chỗ giữa chúng với nhau, node
     * khác trong `parent` giữ nguyên) để item chơi càng sớm càng nằm trên; slot trống xuống dưới cùng.
     */
    private sortSpawnSlotsByPlayOrder(parent: Node): void {
        const im = ItemManager.instance;
        if (!im || !parent?.isValid) return;

        const list = im.itemList;
        // 0 = chơi đầu tiên. spawnFromLast: hộp nhả từ cuối list -> item cuối list chơi trước.
        const playOrder = (slot: HolderSlot): number => {
            const item = slot.itemInSlot;
            const idx = item?.isValid ? list.indexOf(item) : -1;
            if (idx < 0) return Number.MAX_SAFE_INTEGER;   // slot trống / item lạ -> dưới cùng
            return im.spawnFromLast ? list.length - 1 - idx : idx;
        };

        const slots = parent.children
            .map((n) => n.getComponent(HolderSlot))
            .filter((s): s is HolderSlot => !!s);
        if (slots.length < 2) return;

        // Các vị trí (sibling index) đang do slot chiếm, tăng dần -> rải lại slot đã sắp vào đúng các vị trí đó
        const positions = slots.map((s) => s.node.getSiblingIndex()).sort((a, b) => a - b);
        // Chơi sau (order lớn) đứng trước = vẽ dưới; chơi trước đứng sau cùng = vẽ trên
        const sorted = slots.slice().sort((a, b) => playOrder(b) - playOrder(a));
        sorted.forEach((s, i) => s.node.setSiblingIndex(positions[i]));
    }

    /** Tắt deactivateOnFirstClick ở lần click Box đầu tiên — chỉ chạy 1 lần (kể cả hộp flyBack lượt sau). */
    private applyFirstClickDeactivation(): void {
        if (this.hasBeenClicked) return;
        this.hasBeenClicked = true;
        for (const n of this.deactivateOnFirstClick) {
            if (n) n.active = false;
        }
    }

    /** Unity: SpawnItem */
    private spawnItem(): void {
        const im = ItemManager.instance;
        if (!im) return;

        // Holder do AreaItemSpawner giữ (mode = Box: spawner chỉ giữ danh sách Holder, hộp tự nhả item)
        const holderSlot = AreaItemSpawner.instance?.getFreeHolder() ?? null;
        if (!holderSlot) {
            console.warn('[BoxController] Hết holder trống!');
            return;
        }

        const currentItem = im.getCurrentItem();
        if (!currentItem) {
            console.warn('[BoxController] Hết item rồi!');
            return;
        }

        this.launchItem(currentItem, holderSlot, (itemScript) => {
            if (itemScript) im.showFirstDragHint(itemScript);
        });
    }

    /**
     * Item bay (nảy parabol) từ hộp vào `holderSlot`, phóng to từ 0 trong lúc bay; đáp thì vào slot + nhấp nhô.
     * onLanded luôn chạy khi đáp; với item mở Store (storeTriggerItem) nhận null để không hint vào nó.
     */
    private launchItem(currentItem: Node, holderSlot: HolderSlot, onLanded: (itemScript: ItemController | null) => void): void {
        const im = ItemManager.instance;
        currentItem.setWorldPosition(this.node.worldPosition.clone());
        currentItem.active = true;

        const itemScript = currentItem.getComponent(ItemController);

        // ⚠ Chốt scale gốc TRƯỚC khi setScale(0), nếu không ItemMovement.start()
        //   sẽ chụp nhầm [0,0,0] và item bị scale về 0 ngay khi click.
        currentItem.getComponent(ItemMovement)?.captureOriginal();

        // Đặt scale ban đầu bằng 0 khi vừa sinh ra tại hộp
        currentItem.setScale(0, 0, 0);

        // Tween scale phóng to dần từ 0 lên 1 (hoặc target scale) trong quá trình bay
        const targetScale = im?.enablePopScale ? im.popScaleAmount : 1;
        TweenUtil.scaleTo(currentItem, new Vec3(targetScale, targetScale, targetScale), 0.4, 'backOut');

        currentItem.setRotationFromEuler(0, 0, randomRange(-90, 90));

        holderSlot.isEmpty = false;
        if (itemScript) itemScript.currentHolderSlot = holderSlot;

        // Unity: DOJump(holder.position, 1.5f, 1, 1f).SetEase(Ease.OutBack)
        TweenUtil.jumpTo(
            currentItem,
            holderSlot.node,   // node (không phải toạ độ): xoay màn giữa lúc bay thì vẫn đáp đúng slot
            this.jumpHeight,
            this.jumpCount,
            this.jumpDuration,
            this.jumpEasing,
            () => {
                // Item bay ra khi còn nằm trong phòng: setParent giữ world sẽ để lại scale phòng ở node gốc,
                // rồi fitToTarget lại nhân thêm lần nữa -> item nhỏ hơn đích. Dừng tween pop (nếu chưa xong)
                // và trả node gốc về đúng targetScale SAU khi vào Holder, để chỉ node ảnh mang tỉ lệ phòng.
                TweenUtil.killAll(currentItem);
                holderSlot.setItem(currentItem);
                currentItem.setScale(targetScale, targetScale, targetScale);
                // Holder ở UI: cho item bằng kích thước đích trong phòng (như AreaItemSpawner)
                if (itemScript?.targetPoint) currentItem.getComponent(ItemGraphic)?.fitToTarget(itemScript.targetPoint, targetScale);
                // Item mở Store: không dắt tay hint vào nó (onLanded nhận itemScript = null)
                if (im?.isStoreTriggerItem(currentItem)) {
                    UIManager.instance?.enableStoreOnAnyClick();
                    onLanded(null);
                    return;
                }
                onLanded(itemScript);
            },
        );
    }

    // ======================================================== chuyển lượt (MapPhaseManager)
    /** Chỗ hộp đứng lúc bay đi — bay về đúng chỗ này. */
    private homeWorldPos: Vec3 | null = null;
    private exitWorldPos: Vec3 | null = null;

    /** Hết item của lượt: khoá click, đóng hộp và bay theo `offset` (world), xong thì tắt node. */
    flyAway(offset: Vec3, duration: number, easing = 'backIn', onDone?: () => void): void {
        this.isClicked = true;
        this.isClosing = true;
        TweenUtil.killAll(this.node);
        this.unscheduleAllCallbacks();   // huỷ spawnItem đang hẹn giờ (firstItemDelay) / item kế tiếp của spawn-all
        this.dispensingAll = false;
        this.homeWorldPos = this.node.worldPosition.clone();
        this.exitWorldPos = this.homeWorldPos.clone().add(offset);
        this.boxGraphic?.playClosing();
        TweenUtil.moveTo(this.node, this.exitWorldPos, duration, easing, () => {
            this.node.active = false;
            onDone?.();
        });
    }

    /** Lượt mới: bật hộp ở chỗ đã bay ra, bay về chỗ cũ, mở hộp và bật lại tay chỉ (không bật TapToDecor/handText); xong mới cho click. */
    flyBack(duration: number, easing = 'backOut', onDone?: () => void): void {
        const home = this.homeWorldPos ?? this.node.worldPosition.clone();
        TweenUtil.killAll(this.node);
        this.node.active = true;
        if (this.exitWorldPos) this.node.setWorldPosition(this.exitWorldPos);
        this.boxGraphic?.playReady();
        TweenUtil.moveTo(this.node, home, duration, easing, () => {
            this.boxGraphic?.playFirstOpen();
            this.isClicked = false;
            this.isClosing = false;
            if (this.handOfBox) this.handOfBox.node.active = true;
            onDone?.();
        });
    }

    /** Khóa tương tác, chạy hiệu ứng đóng và ẩn Box sau thời gian giữ nguyên gameplay cũ. */
    closeAndHide(delay = 2): void {
        if (this.isClosing) return;
        this.isClosing = true;
        this.isClicked = true;
        this.boxGraphic?.playClosing();
        this.scheduleOnce(() => this.goToEndPos(), delay);
    }

    /** Hiệu ứng kết thúc trên node Box; chỉ BoxController được quyền ẩn node này. */
    private goToEndPos(): void {
        TweenUtil.scaleTo(this.node, Vec3.ZERO, 0.5, 'sineInOut', () => {
            this.node.active = false;
        });
    }
}

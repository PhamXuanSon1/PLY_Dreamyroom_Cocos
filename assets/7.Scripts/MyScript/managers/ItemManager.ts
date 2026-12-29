/**
 * ItemManager — port từ Assets/_GAME/Script/Manager/ItemManager.cs (Unity)
 *
 * BỎ so với bản Unity:
 *   - Toàn bộ khối Luna (optimizeForLuna / objectsToDisableForLuna /
 *     animatorsToDisableForLuna) — project này không build Luna.
 *
 * GLUE riêng cho Cocos (Unity không có, nhưng bắt buộc phải có ở đây):
 *   - ItemGraphic.targetShadowColor/targetNormalColor là static -> phải bơm màu
 *     từ ItemManager xuống lúc onLoad.
 *   - Holder (chỗ item chờ trước khi ghép) do AreaItemSpawner quản lý, không nằm ở đây.
 *     Hint chỉ đọc HolderSlot.all để tìm item đang chờ.
 *   - WorldScrollManager.setupItems(): bên Unity item nằm sẵn đúng vị trí trong
 *     scene, bên Cocos thanh bar do WorldScrollManager xếp. Không ai khác gọi
 *     hàm này nên phải gọi ở đây.
 *   - onAnyPointerDown(): thay cho việc poll Input trong Update bên Unity.
 *   - Bỏ layerTop: Cocos render theo thứ tự cây, item được đẩy lên trên bằng
 *     ItemGraphic.bringToFront() (reparent sang DragLayer do DreamyInputManager
 *     gán), không có sorting order như Unity.
 *   - Tween của hint phải giữ tham chiếu để stop() — TweenUtil.valueTo chạy trên
 *     object trung gian, killAll(handHint) không chạm tới được (Unity dùng
 *     SetTarget(handHint) + DOKill()).
 */

import { _decorator, Component, Enum, Node, Color, Vec3, Tween } from 'cc';
import { ItemController } from '../item/ItemController';
import { ItemGraphic } from '../item/ItemGraphic';
import { ItemMovement } from '../item/ItemMovement';
import { HolderSlot } from '../utils/HolderSlot';
import { TweenUtil } from '../core/TweenUtil';
import { WorldScrollManager } from './WorldScrollManager';
import { UIManager } from './UIManager';
import { BoxManager } from './BoxManager';
import { BoxController } from '../box/BoxController';
import { MistakeHintMode } from './MistakeHintMode';
import { ItemHitMode } from '../core/ImageHitTest';

const { ccclass, property } = _decorator;

@ccclass('ItemManager')
export class ItemManager extends Component {

    static instance: ItemManager | null = null;

    /** Phát trên node ItemManager mỗi lần 1 item ghép xong (tham số: ItemController | undefined). */
    static readonly EVENT_ITEM_ARRIVED = 'item-arrived';

    /**
     * Số item ĐẦU TIÊN trong itemList hộp được phép rớt (MapPhaseManager mở dần theo lượt).
     * < 0 = cả danh sách. Chỉ áp dụng khi spawnFromLast = false.
     */
    spawnLimit = -1;

    /** MapPhaseManager bật trong lúc chuyển lượt: không hiện Idle / Stuck / First-drag hint. */
    private hintsBlocked = false;

    /** Intro đặt item có sẵn đang giữ quyền điều phối hộp và tay hướng dẫn. */
    openingPlacementActive = false;

    // ---------------- Elements ----------------
    @property({ tooltip: 'Lấy item từ cuối danh sách (từ dưới lên trên).' })
    spawnFromLast = false;

    /** Item của màn (lúc chạy) — MapPhaseManager điền từ danh sách Items (Single / Multi Phase), không khai báo ở đây. */
    itemList: Node[] = [];

    @property({ type: Node, tooltip: 'Item được spawn sẽ chuyển sang Store ngay lập tức. Để trống nếu không dùng.' })
    storeTriggerItem: Node | null = null;

    private currentItemIndex = 0;

    // ---------------- Item Pop Settings ----------------
    @property({ tooltip: 'Có cho phép tăng scale của item khi lấy ra từ hộp không?' })
    enablePopScale = true;

    @property({ tooltip: 'Lượng scale tăng lên khi lấy ra khỏi hộp (mặc định 1.2).' })
    popScaleAmount = 1.2;

    @property({ tooltip: 'Vào game: thu scale mọi item chưa ghép về 0 (ẩn), lấy ra từ hộp mới phóng to lên. '
        + 'Tránh lộ item nằm chờ ngoài phòng khi màn hình ngang/rộng.' })
    hideItemsOnStart = true;

    // ---------------- Item Drag Settings ----------------
    @property({ tooltip: 'Có cho phép tăng scale của item khi đang kéo không?' })
    enableDragScale = true;

    @property({ tooltip: 'Lượng scale của item khi đang kéo (mặc định 1.1).' })
    dragScaleAmount = 1.1;

    @property({ tooltip: 'Độ bám ngón tay khi kéo (lerp theo frame). Lớn = bám sát hơn, nhỏ = trôi mượt hơn. 0 = bám tức thì (như cũ).', min: 0 })
    dragFollowSharpness = 30;

    @property({ tooltip: 'Ngón tay phải di chuyển quá N px (toạ độ UI) mới tính là KÉO. Dưới ngưỡng rồi nhả = CLICK: item không bị nhấc / đổi layer / xoay.', min: 0 })
    dragStartThreshold = 10;

    // ---------------- Item Hit (bấm vào item) ----------------
    @property({
        type: Enum(ItemHitMode),
        tooltip: 'Cách bấm trúng item. Pixel: bấm vào phần ảnh có màu (chỗ trong suốt xuyên xuống item bên dưới). '
            + 'Image Rect: khung chữ nhật của ảnh. Collider: khung Collider2D như cũ.',
    })
    itemHitMode: ItemHitMode = ItemHitMode.Pixel;

    @property({
        tooltip: 'Pixel: alpha (0-255) lớn hơn ngưỡng này mới tính là bấm trúng.', range: [0, 254, 1], slide: true,
        visible(this: ItemManager) { return this.itemHitMode === ItemHitMode.Pixel; },
    })
    itemHitAlphaThreshold = 10;

    @property({
        tooltip: 'Nới vùng bấm ra quanh viền ảnh N px (dễ bấm món nhỏ / mảnh trên điện thoại). 0 = đúng viền.', min: 0,
        visible(this: ItemManager) { return this.itemHitMode !== ItemHitMode.Collider; },
    })
    itemHitPadding = 12;

    @property({ tooltip: 'Bắt đầu kéo: tâm item trượt (lerp) từ chỗ đang cầm về đúng vị trí ngón tay trong N giây. 0 = nhảy tâm về ngón tay ngay.', min: 0 })
    dragCenterDuration = 0.2;

    @property({ tooltip: 'Scale item khi nhấn (click) mà chưa kéo. 1 = không đổi scale; 1.06 = phồng nhẹ 6% làm phản hồi.', min: 0.5 })
    clickPressScale = 1;

    // ---------------- First Click Settings ----------------
    @property({ type: [Node], tooltip: 'Các object sẽ được bật lên khi người chơi click lần đầu tiên.' })
    objsToEnableOnFirstClick: Node[] = [];

    @property({
        group: { name: 'Target Visibility Before First Click', id: 'targetVisibilityBeforeFirstClick' },
        tooltip: 'TRUE: Target (đích ghép) của MỌI item trong Item List vẫn HIỂN THỊ bình thường cho tới khi người chơi '
            + 'click vào Box (hộp quà) lần đầu tiên — lúc đó Target của các item chưa được lấy ra khỏi hộp mới bị ẩn '
            + 'đi. Click vào chỗ khác trên màn hình (không phải Box) KHÔNG tính.\n'
            + 'FALSE (mặc định — đúng logic hiện tại): Ẩn ngay Target của các item chưa ghép xong ngay khi Start màn '
            + 'chơi, không cần đợi click.'
    })
    showTargetsBeforeFirstClick = false;

    private isFirstClicked = false;

    /** Guard riêng cho lần click Box đầu tiên — khác isFirstClicked (đó là "chạm bất kỳ đâu"). */
    private hasBoxBeenClickedOnce = false;

    // ---------------- Status ----------------
    /** Item cuối cùng mà người chơi vừa cầm/tương tác. */
    lastInteractedItem: ItemController | null = null;

    @property({ type: [Node], tooltip: 'Hiệu ứng pháo hoa bắn ra khi hoàn thành màn chơi.' })
    WinConfetti: Node[] = [];

    @property({ tooltip: 'Cờ báo hiệu người chơi đã hoàn thành bước hướng dẫn (Tutorial).' })
    finishedTutorial = false;

    // ---------------- Hint Settings ----------------
    private idleTimer = 0;

    @property({ tooltip: 'Thời gian chờ (giây) không thao tác sẽ hiện Hint gợi ý (mặc định 3s).' })
    idleTimeToHint = 3;

    private hasShownHint = false;

    private stuckTimer = 0;

    /** Thả hụt item đang có stuck hint -> chờ stuckTimeToHint giây (tính từ lúc thả tay) rồi mới hiện lại tay. */
    private stuckReshowPending = false;
    private stuckReshowTimer = 0;

    @property({ tooltip: 'Thời gian chờ (giây) không ghép được item tiếp theo sẽ hiện Hint cố định (mặc định 5s).' })
    stuckTimeToHint = 5;

    @property({ tooltip: 'Chỉ hiện Hand Hint (tay chỉ dẫn, cả Idle Hint lẫn Stuck Hint) cho N item ĐẦU TIÊN người chơi ghép xong. Ghép đủ N item thì các item sau không còn hiện hint nữa. 0 = không giới hạn, luôn hiện hint. Không ảnh hưởng Hand Intro và hint dắt tay lần đầu (showFirstDragHint) — hai cái đó luôn hiện như cũ.' })
    hintItemCount = 0;

    @property({ tooltip: 'Sau End Game (chạm đâu cũng mở Store, vd ghép đủ Items To End Game): không chạm gì N giây thì tay chỉ vẫn hiện ở item còn lại. Áp dụng mọi mode, không xét Hint Item Count. 0 = tắt.', min: 0 })
    endGameHintTime = 3;

    /** Cờ báo hiệu đang ở chế độ Hint cố định 5s (chỉ tắt khi ghép xong item đó hoặc click item khác) */
    isStuckHintActive = false;

    /** Item đang được gán hint 5s */
    stuckTargetItem: ItemController | null = null;

    @property({ type: Node, tooltip: 'Object bàn tay chỉ dẫn Hint khi người chơi rảnh rỗi quá lâu.' })
    handHint: Node | null = null;

    /** Trạng thái người chơi đang kéo thả một item. */
    isDragging = false;

    /** Số lượng item đã được ghép đúng vào vị trí đích. */
    arrivedItemCount = 0;

    @property({ tooltip: 'Số item ĐẦU TIÊN được hiện bóng ở đích khi kéo. Chỉ trừ lượt khi item ghép ĐÚNG vào target — cầm lên rồi thả hụt không tốn lượt. Ghép xong đủ N item thì các item sau kéo không còn bóng. 0 = mọi item đều có bóng khi kéo. Không ảnh hưởng cờ Persistent Shadow.' })
    shadowItemCount = 0;

    @property({ tooltip: 'Item KHÔNG còn bóng (đã hết lượt Shadow Item Count): người chơi kéo item đó cộng dồn quá N giây mà vẫn chưa ghép được thì hiện bóng cho riêng item đó (hiện ngay nếu đang kéo, và mọi lần kéo sau). Không trừ lượt Shadow Item Count. 0 = tắt.', min: 0 })
    dragShadowDelay = 5;

    @property({ tooltip: 'Chỉ áp dụng Drag Shadow Delay cho item NHỎ: contentSize (UITransform của item) có cả rộng lẫn cao < N px. Item to hơn không bao giờ hiện bóng muộn. 0 = áp dụng cho mọi item.', min: 0, visible(this: ItemManager) { return this.dragShadowDelay > 0; } })
    dragShadowMaxSize = 300;

    /** glue Cocos: số lượt bóng đã dùng — chỉ tăng khi item CÓ bóng snap đúng vào target. */
    private dragShadowUsed = 0;


    // ---------------- Target Graphic Settings ----------------
    @property({ tooltip: 'Màu của bóng/shadow hiển thị tại vị trí đích khi kéo thả.' })
    targetShadowColor: Color = new Color(51, 51, 51, 255);

    @property({ tooltip: 'Màu của đích khi phục hồi (màu bình thường).' })
    targetNormalColor: Color = new Color(255, 255, 255, 255);

    // ---------------- UI & Tutorial ----------------
    @property({ type: Node, tooltip: 'Bàn tay hướng dẫn xuất hiện ở đầu game.' })
    handIntro: Node | null = null;

    /** Cờ báo hiệu đã hiển thị hint kéo thả item lần đầu chưa. */
    showedFirstDragHint = false;

    /** Tween bàn tay hint đang chạy (thay cho .SetTarget(handHint) bên DOTween). */
    private hintTween: Tween<object> | null = null;

    // ======================================================== Unity: Awake
    onLoad() {
        ItemManager.instance = this;

        // glue Cocos: ItemGraphic đọc 2 màu này qua static
        ItemGraphic.targetShadowColor = this.targetShadowColor.clone();
        ItemGraphic.targetNormalColor = this.targetNormalColor.clone();
    }

    // ======================================================== Unity: Start
    start() {
        if (this.hideItemsOnStart) this.hideItemsAtStart();

        if (this.itemList.length > 0) {
            // Bắt đầu với item cuối cùng hoặc item đầu tiên trong danh sách
            this.currentItemIndex = this.spawnFromLast ? this.itemList.length - 1 : 0;
        }

        // glue Cocos: item tick persistentShadow hiện bóng ở đích ngay từ đầu và giữ bóng
        // kể cả khi thả hụt; các item còn lại chỉ hiện bóng lúc ĐANG KÉO, cho tới khi đủ
        // shadowItemCount item có bóng ghép xong (xem canShowDragShadow/ItemController.onPointerDown).
        // Nếu showTargetsBeforeFirstClick bật thì hoãn việc tắt Target chưa persistent tới lúc
        // người chơi click vào Box lần đầu tiên (xem onBoxFirstClicked).
        if (!this.showTargetsBeforeFirstClick) this.initTargetShadows();

        // glue Cocos: xếp item vào thanh bar (Unity không có WorldScrollManager)
        this.scheduleOnce(() => {
            const scroll = WorldScrollManager.instance;
            if (scroll && this.itemList.length > 0) scroll.setupItems(this.itemList);
        }, 0.1);
    }

    onDestroy() {
        if (ItemManager.instance === this) ItemManager.instance = null;
    }

    /**
     * Thu scale item chưa ghép về 0. Chụp scale gốc (ItemMovement.captureOriginal) TRƯỚC
     * khi setScale(0) — kéo/thả hụt sau này tween về originalScale, chụp nhầm 0 là item biến mất.
     * BoxController.spawnItem tự tween scale 0 -> popScale khi lấy item ra khỏi hộp.
     */
    private hideItemsAtStart(): void {
        for (const node of this.itemList) {
            if (!node || !node.isValid) continue;
            const item = node.getComponent(ItemController);
            if (item?.isPlaced) continue;
            node.getComponent(ItemMovement)?.captureOriginal();
            node.setScale(0, 0, 0);
        }
    }

    /**
     * glue Cocos:
     *   - persistentShadow (tick tay trong Inspector): bóng hiện NGAY TỪ ĐẦU và giữ mãi,
     *     chỉ tắt khi chính item đó snap vào target.
     *   - shadowItemCount: chỉ N item ĐẦU TIÊN ghép xong mới được hiện bóng lúc kéo
     *     (xem canShowDragShadow / notifyDragShadowPlaced); 0 = không giới hạn.
     * Các item không có persistentShadow thì target bị tắt lúc gọi hàm này.
     */
    initTargetShadows(): void {
        // Đích dùng chung (sharedTargets) chưa có item ghép -> ẩn trước, vòng dưới bật lại bóng persistent nếu có
        for (const node of this.itemList) {
            const item = node?.isValid ? node.getComponent(ItemController) : null;
            if (!item || item.isPlaced) continue;
            for (const t of item.sharedTargetNodes) {
                if (!ItemController.isTargetClaimed(t)) t.active = false;
            }
        }

        for (const node of this.itemList) {
            if (!node || !node.isValid) continue;
            const item = node.getComponent(ItemController);
            if (!item || !item.targetPoint || item.isPlaced) continue;

            if (item.persistentShadow && item.canShowTargetShadow()) item.showTargetShadow();
            else item.targetPoint.active = false;
        }
    }

    /**
     * Gọi sau mỗi lần ghép xong 1 item: item có persistentShadow nhưng lúc đầu bị
     * SeatHandler chặn (requiredItems chưa ghép) giờ đủ điều kiện thì bật bóng.
     */
    refreshPersistentShadows(): void {
        for (const node of this.itemList) {
            if (!node || !node.isValid) continue;
            const item = node.getComponent(ItemController);
            if (!item || !item.persistentShadow || !item.targetPoint || item.isPlaced) continue;
            if (item.targetPoint.active) continue;               // đã hiện rồi
            if (item.canShowTargetShadow()) item.showTargetShadow();
        }
    }

    /**
     * glue Cocos: item này có được hiện bóng ở đích LÚC ĐANG KÉO không.
     *
     * shadowItemCount = số item ĐẦU TIÊN được hiện bóng, tính theo item GHÉP XONG:
     * cầm item nào lên cũng có bóng cho tới khi đủ shadowItemCount item có bóng đã
     * snap đúng target. Cầm lên rồi thả hụt KHÔNG tốn lượt. 0 = không giới hạn.
     */
    canShowDragShadow(_item: ItemController): boolean {
        if (this.shadowItemCount <= 0) return true;              // 0 = mọi item đều có bóng khi kéo
        return this.dragShadowUsed < this.shadowItemCount;
    }

    /**
     * glue Cocos: ItemController gọi khi một item ĐANG CÓ bóng lúc kéo snap đúng target.
     * Đây mới là lúc trừ 1 lượt trong shadowItemCount.
     */
    notifyDragShadowPlaced(): void {
        if (this.shadowItemCount <= 0) return;

        this.dragShadowUsed++;
        console.log(`[ItemManager] đã dùng ${this.dragShadowUsed}/${this.shadowItemCount} lượt bóng`);
    }

    /** glue Cocos: InputManager gọi mỗi lần chạm — thay phần poll Input bên Unity. */
    onAnyPointerDown(): void {
        this.enableFirstClickObjects();
        // Không chơi bằng hộp (spawner Holder / Area đã tắt hộp): đồng hồ Auto End bắt đầu từ lần chạm
        // đầu tiên ở bất kỳ đâu. Có hộp thì đồng hồ chỉ bắt đầu khi click hộp (BoxController).
        if (!BoxManager.instance?.box?.activeInHierarchy) UIManager.instance?.startAutoEndTimer();
        this.resetIdleTimer();
        if (!this.isStuckHintActive) {
            this.hideHint();
        }
    }

    // ======================================================== Unity: EnableFirstClickObjects
    enableFirstClickObjects(): void {
        if (this.isFirstClicked) return;
        this.isFirstClicked = true;
        for (const obj of this.objsToEnableOnFirstClick) {
            if (obj?.isValid) obj.active = true;
        }
    }

    /**
     * glue Cocos: gọi RIÊNG từ BoxController khi người chơi click đúng vào Box (hộp quà) lần đầu.
     * Khác với enableFirstClickObjects()/onAnyPointerDown — cái đó tính cả click ở bất kỳ đâu trên
     * màn hình, còn đây chỉ tính click trúng Box.
     */
    onBoxFirstClicked(): void {
        if (this.hasBoxBeenClickedOnce) return;
        this.hasBoxBeenClickedOnce = true;

        // showTargetsBeforeFirstClick=true -> Target vẫn hiện lúc Start, giờ mới đến lượt
        // ẩn Target của các item chưa lấy ra khỏi hộp.
        if (this.showTargetsBeforeFirstClick) this.initTargetShadows();
    }

    // ======================================================== Unity: Update
    update(dt: number) {
        if (this.openingPlacementActive) return;
        if (UIManager.instance?.isGameEnded) {
            this.updateEndGameIdleHint(dt);
            return;
        }

        // Đang chuyển lượt (MapPhaseManager): không đếm hint, chỉ kiểm tra hết item
        if (this.hintsBlocked) {
            this.idleTimer = 0;
            this.stuckTimer = 0;
            this.stuckReshowTimer = 0;
            this.checkSpawnExhausted();
            return;
        }

        // MistakeHintMode: không có hint theo giờ — tay chỉ hiện khi click cùng 1 item đủ N lần (MistakeHintMode.onItemReleased)
        if (MistakeHintMode.clickHint) {
            this.updateBoxHandWhenHoldersEmpty();
            this.checkSpawnExhausted();
            return;
        }

        // Đang kéo: mọi bộ đếm hint đứng ở 0 -> tay chỉ hiện sau N giây TÍNH TỪ LÚC THẢ TAY
        if (this.isDragging) {
            this.idleTimer = 0;
            this.stuckTimer = 0;
            this.stuckReshowTimer = 0;
        }

        // 1. Đếm thời gian không tương tác (Idle 3s)
        if (!this.isDragging) {
            this.idleTimer += dt;
            if (!this.isStuckHintActive && this.idleTimer >= this.idleTimeToHint && !this.hasShownHint) {
                this.showHint();
                this.hasShownHint = true;
            }
        }

        // 2. Đếm thời gian không chơi được tiếp (Stuck 5s) — chỉ đếm khi KHÔNG kéo
        if (!this.isStuckHintActive && !this.isDragging) {
            this.stuckTimer += dt;
            if (this.stuckTimer >= this.stuckTimeToHint) {
                this.triggerStuckHint();
            }
        }

        // 3. Thả hụt item đang stuck -> đủ stuckTimeToHint giây sau khi thả tay mới hiện lại tay
        if (this.stuckReshowPending && !this.isDragging) {
            this.stuckReshowTimer += dt;
            if (this.stuckReshowTimer >= this.stuckTimeToHint) {
                this.stuckReshowPending = false;
                if (this.isStuckHintActive && this.stuckTargetItem?.isValid && !this.stuckTargetItem.isPlaced) {
                    this.runHintTween(this.stuckTargetItem);
                }
            }
        }

        this.checkSpawnExhausted();
    }

    /**
     * MistakeHintMode (không có hint theo giờ): sau lần click hộp đầu, holder trống hết (không còn item nằm
     * chờ / đang bay vào) và không kéo gì -> bật tay chỉ hộp (handIntro); holder có item lại thì tắt.
     */
    private updateBoxHandWhenHoldersEmpty(): void {
        const hand = this.handIntro;
        if (!hand || !this.hasBoxBeenClickedOnce) return;
        const box = BoxManager.instance?.box;
        const boxCtrl = box?.getComponent(BoxController);
        let show = !!box?.activeInHierarchy && !this.isDragging && !!boxCtrl?.canClick && this.hasItemLeftInBox();
        if (show) {
            for (const slot of HolderSlot.all) {
                if (slot.isValid && slot.enabledInHierarchy && !slot.isEmpty) { show = false; break; }
            }
        }
        if (hand.active !== show) hand.active = show;
    }

    /**
     * Sau End Game (chạm đâu cũng mở Store, vd ghép đủ Items To End Game): không chạm gì endGameHintTime giây
     * -> tay chỉ chạy từ item còn đang chờ trong holder tới đích (mọi mode, không xét hintItemCount).
     * Chạm -> mở Store + tắt tay (onEndGamePointerDown), rảnh lại đủ giây thì hiện lại.
     */
    private updateEndGameIdleHint(dt: number): void {
        if (this.endGameHintTime <= 0 || this.hasShownHint) return;
        this.idleTimer += dt;
        if (this.idleTimer < this.endGameHintTime) return;

        let item = this.getLastItem();
        if (!this.canUseItemHint(item) || item!.isPlaced) item = this.getValidHintItem();
        if (!item || !item.targetPoint || this.isDragging) return; // không còn item chờ trong holder

        this.hasShownHint = true;
        if (this.handIntro) this.handIntro.active = false;
        this.runHintTween(item);
    }

    /** DreamyInputManager gọi khi chạm sau End Game (trước khi mở Store): tắt tay, đếm lại từ đầu. */
    onEndGamePointerDown(): void {
        this.resetIdleTimer();
        this.hideHint();
    }

    /** Hộp còn item được phép rớt không. */
    private hasItemLeftInBox(): boolean {
        return this.spawnFromLast ? (this.currentItemIndex >= 0) : (this.currentItemIndex < this.spawnEnd);
    }

    /** Hộp rớt hết item được phép (cả list, hoặc tới spawnLimit) -> báo BoxManager. */
    private checkSpawnExhausted(): void {
        if (this.openingPlacementActive) return;
        const isListEmpty = this.spawnFromLast
            ? (this.currentItemIndex < 0)
            : (this.currentItemIndex >= this.spawnEnd);
        if (isListEmpty) BoxManager.instance?.handleEmptyItems();
    }

    /** Chỉ số (không gồm) item cuối hộp được phép rớt — xem spawnLimit. */
    private get spawnEnd(): number {
        return this.spawnLimit < 0 ? this.itemList.length : Math.min(this.spawnLimit, this.itemList.length);
    }

    /** Bật/tắt toàn bộ hint (tay chỉ) — MapPhaseManager khoá trong lúc chuyển lượt. */
    setHintsBlocked(blocked: boolean): void {
        this.hintsBlocked = blocked;
        if (blocked) {
            this.isStuckHintActive = false;
            this.stuckReshowPending = false;
            this.stuckTargetItem = null;
            this.hideHint();
            if (this.handIntro) this.handIntro.active = false;
        }
        this.resetIdleTimer();
        this.resetStuckTimer();
    }

    // ======================================================== item / holder
    /** Unity: GetCurrentItem — lấy item ở vị trí currentItemIndex trong itemList. */
    getCurrentItem(): Node | null {
        if (this.openingPlacementActive) return null;
        const end = this.spawnFromLast ? this.itemList.length : this.spawnEnd;
        while (this.currentItemIndex >= 0 && this.currentItemIndex < end) {
            const indexToReturn = this.currentItemIndex;

            // cập nhật index cho lần lấy tiếp theo
            if (this.spawnFromLast) this.currentItemIndex--;
            else this.currentItemIndex++;

            const node = this.itemList[indexToReturn];
            // Item được đặt sẵn trong intro vẫn thuộc lượt và tiến độ, nhưng không nhả lại từ hộp.
            if (node?.getComponent(ItemController)?.isPlaced) continue;
            return node;
        }
        return null;
    }

    isStoreTriggerItem(item: Node): boolean {
        return this.storeTriggerItem === item;
    }

    setLastItem(item: ItemController | null): void {
        this.lastInteractedItem = item;
    }

    getLastItem(): ItemController | null {
        return this.lastInteractedItem;
    }

    /** Item đã được tính vào tiến độ — chặn đếm 2 lần cho cùng 1 item. */
    private arrivedItems = new Set<ItemController>();

    /** Unity: ItemArrivedAtTarget */
    itemArrivedAtTarget(item?: ItemController): void {
        if (item) {
            if (this.arrivedItems.has(item)) {
                console.warn(`[ItemManager] "${item.node.name}" báo ghép xong lần 2 -> bỏ qua, không cộng tiến độ`);
                return;
            }
            this.arrivedItems.add(item);
        }
        this.arrivedItemCount++;
        this.onItemCompleted();

        const ui = UIManager.instance;
        if (ui) {
            ui.tuSo++;
            ui.updateText();
        }

        console.log(`[ItemManager] arrivedItemCount = ${this.arrivedItemCount}`);
        this.node.emit(ItemManager.EVENT_ITEM_ARRIVED, item);
    }

    // ======================================================== hint
    /** Unity: ResetIdleTimer */
    resetIdleTimer(): void {
        this.idleTimer = 0;
        this.hasShownHint = false;
    }

    /** Reset bộ đếm 5s không chơi được tiếp */
    resetStuckTimer(): void {
        this.stuckTimer = 0;
    }

    /** hintItemCount: N item ĐẦU TIÊN (theo arrivedItemCount) mới được hiện Hand Hint. 0 = không giới hạn. */
    private canShowHandHint(): boolean {
        return this.hintItemCount <= 0 || this.arrivedItemCount < this.hintItemCount;
    }

    /** Kích hoạt trạng thái 5s không chơi được tiếp -> hiện hint cố định cho item */
    triggerStuckHint(): void {
        if (!this.canShowHandHint()) return;

        let item = this.getLastItem();
        if (!this.canUseItemHint(item)) {
            item = this.getValidHintItem();
            if (item) this.setLastItem(item);
        }

        if (!item || !item.targetPoint) return;

        const ui = UIManager.instance;
        if (ui && ui.tuSo >= ui.mauSo) return;

        this.isStuckHintActive = true;
        this.stuckTargetItem = item;
        this.hasShownHint = true;
        if (this.handIntro) this.handIntro.active = false;
        this.runHintTween(item);
    }

    /**
     * MistakeHintMode: thả sai quá N lần -> hiện tay chỉ nước đi đúng, ưu tiên item vừa thả sai
     * (item đó chưa ghép được thì lấy item khác đang chờ). Dùng chung trạng thái stuck:
     * tay giữ nguyên tới khi ghép đúng, cầm item khác thì huỷ (cancelStuckHint).
     * Không xét hintItemCount — MistakeHintMode có luật hint riêng.
     */
    showMistakeHint(item: ItemController | null): void {
        if (this.hintsBlocked) return;
        if (!this.canUseItemHint(item) || item!.isPlaced) item = this.getValidHintItem();
        if (!item || !item.targetPoint) return;

        const ui = UIManager.instance;
        if (ui && ui.tuSo >= ui.mauSo) return;

        this.isStuckHintActive = true;
        this.stuckReshowPending = false;
        this.stuckTargetItem = item;
        this.hasShownHint = true;
        this.setLastItem(item);
        if (this.handIntro) this.handIntro.active = false;
        this.runHintTween(item);
    }

    /** Huỷ trạng thái 5s stuck khi người chơi click sang item khác -> chuyển về logic 3s không tương tác */
    cancelStuckHint(): void {
        this.isStuckHintActive = false;
        this.stuckReshowPending = false;
        this.stuckTargetItem = null;
        this.stuckTimer = 0;
        this.idleTimer = 0;
        this.hasShownHint = false;
        this.hideHint();
    }

    /** Hiện lại stuck hint (sau khi người chơi thả trượt item đang bị stuck) */
    showStuckHintAgain(): void {
        if (!this.isStuckHintActive || !this.stuckTargetItem || !this.stuckTargetItem.isValid) return;
        if (this.stuckTargetItem.isPlaced) return;
        // MistakeHintMode: tay chỉ đang hiện thì giữ nguyên — thả tay ra là hiện lại ngay
        if (MistakeHintMode.clickHint) {
            this.runHintTween(this.stuckTargetItem);
            return;
        }
        // Không hiện ngay lúc thả tay: chờ stuckTimeToHint giây (xem update, bước 3)
        this.stuckReshowPending = true;
        this.stuckReshowTimer = 0;
    }

    /** Hoàn thành ghép item -> tắt hint và reset toàn bộ bộ đếm về trạng thái bình thường */
    onItemCompleted(): void {
        this.isStuckHintActive = false;
        this.stuckReshowPending = false;
        this.stuckTargetItem = null;
        this.stuckTimer = 0;
        this.idleTimer = 0;
        this.hasShownHint = false;
        this.hideHint();
    }

    /** Unity: ShowHint */
    showHint(): void {
        if (!this.canShowHandHint()) return;

        let item = this.getLastItem();

        // item hiện tại không hợp lệ -> tìm item khác
        if (!this.canUseItemHint(item)) {
            item = this.getValidHintItem();
            if (item) this.setLastItem(item);
        }

        // không còn item nào hợp lệ
        if (!item) {
            // tay chỉ hộp chỉ có nghĩa khi đang chơi bằng hộp (spawner Holder / Area đã tắt hộp)
            if (this.handIntro && BoxManager.instance?.box?.activeInHierarchy) this.handIntro.active = true;
            this.hideHint();
            return;
        }

        // tắt handIntro nếu có item hợp lệ
        if (this.handIntro) this.handIntro.active = false;

        const ui = UIManager.instance;
        if (item.targetPoint && (!ui || ui.tuSo < ui.mauSo)) {
            this.runHintTween(item);
        }
    }

    /** Unity: ShowFirstDragHint */
    showFirstDragHint(item: ItemController | null): void {
        if (this.showedFirstDragHint) return;
        // Item bị SeatHandler chặn (chưa snap được) -> dắt tay item khác chơi được
        if (!this.canUseItemHint(item)) item = this.getValidHintItem();
        if (!item || !item.targetPoint) return;
        // Người chơi đã tự cầm item (đang kéo / đã từng chạm) -> không cần dắt tay nữa
        if (this.isDragging || this.lastInteractedItem) {
            this.showedFirstDragHint = true;
            return;
        }

        this.showedFirstDragHint = true;
        // MistakeHintMode không có idle hint hiện lại -> giữ tay như stuck hint: chạm chỗ khác (bấm hộp,
        // kéo phòng) không tắt, chỉ tắt khi ghép xong item này hoặc cầm item khác.
        if (MistakeHintMode.clickHint) {
            this.isStuckHintActive = true;
            this.stuckReshowPending = false;
            this.stuckTargetItem = item;
            this.hasShownHint = true;
        }
        this.runHintTween(item);
    }

    /**
     * Bàn tay chạy từ item tới đích, lặp vô hạn.
     * Unity: DOTween.To(...).SetEase(InOutSine).SetLoops(-1, Restart).SetTarget(handHint)
     */
    private runHintTween(item: ItemController): void {
        const hand = this.handHint;
        if (!hand) return;
        // Đang kéo item thì không bao giờ hiện tay
        if (this.isDragging) return;

        this.killHintTween();
        hand.setWorldPosition(item.node.worldPosition.clone());
        hand.active = true;

        const from = new Vec3();
        const to = new Vec3();
        const cur = new Vec3();

        this.hintTween = TweenUtil.valueTo(2, (t) => {
            if (!hand.isValid || !item.isValid || !item.targetPoint) return;
            item.node.getWorldPosition(from);
            item.targetPoint.getWorldPosition(to);
            Vec3.lerp(cur, from, to, t);
            hand.setWorldPosition(cur);
        }, 'sineInOut', true);
    }

    /** Unity: handHint.DOKill() + SetActive(false) */
    private hideHint(): void {
        this.killHintTween();
        if (this.handHint) this.handHint.active = false;
    }

    private killHintTween(): void {
        if (this.hintTween) {
            this.hintTween.stop();
            this.hintTween = null;
        }
        if (this.handHint) TweenUtil.killAll(this.handHint);
    }

    /** Unity: CanUseItemHint */
    private canUseItemHint(item: ItemController | null): boolean {
        if (!item || !item.isValid) return false;
        if (!item.targetPoint) return false;

        // SeatHandler (nếu có) phải pass điều kiện, và đích không bị khoá trong đích của item chưa ghép
        return item.canShowTargetShadow();
    }

    /** Unity: GetValidHintItem — duyệt các holder đang giữ item (Holder / vùng spawn / khay). */
    private getValidHintItem(): ItemController | null {
        for (const slot of HolderSlot.all) {
            if (!slot.isValid || !slot.enabledInHierarchy) continue;
            if (slot.isEmpty) continue;
            if (!slot.itemInSlot) continue;

            const item = slot.itemInSlot.getComponent(ItemController);
            if (this.canUseItemHint(item)) return item;
        }
        return null;
    }
}

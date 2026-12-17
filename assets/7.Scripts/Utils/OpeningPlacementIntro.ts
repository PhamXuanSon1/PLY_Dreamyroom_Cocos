import { _decorator, Component, Node, Tween, tween, Vec3 } from 'cc';
import { ItemController } from '../MyScript/item/ItemController';
import { ItemMovement } from '../MyScript/item/ItemMovement';
import { ItemGraphic } from '../MyScript/item/ItemGraphic';
import { HolderSlot } from '../MyScript/utils/HolderSlot';
import { ItemManager } from '../MyScript/managers/ItemManager';
import { BoxManager } from '../MyScript/managers/BoxManager';
import { BoxController } from '../MyScript/box/BoxController';
import { BaseRoomManager } from '../MyScript/managers/BaseRoomManager';
import { TweenUtil } from '../MyScript/core/TweenUtil';

const { ccclass, property, executionOrder } = _decorator;

/** One opening item must be placed before the usual box tutorial starts. */
@ccclass('OpeningPlacementIntro')
@executionOrder(100)
export class OpeningPlacementIntro extends Component {
    @property({ type: Node, tooltip: 'Item có sẵn đầu màn, phải đặt đúng trước khi hiện hộp.' })
    public item: Node | null = null;

    @property({ type: HolderSlot, tooltip: 'Holder giữ item đầu màn, nhấp nhô trong lúc chờ kéo.' })
    public holder: HolderSlot | null = null;

    @property({ tooltip: 'Chờ sau khi thả hụt trước khi hiện lại tay (giây).', min: 0 })
    public retryDelay = 0.6;

    @property({ tooltip: 'Thời gian cây thông phóng từ scale 0 lên 1 (giây).', min: 0.01 })
    public revealDuration = 0.4;

    private manager: ItemManager | null = null;
    private controller: ItemController | null = null;
    private box: Node | null = null;
    private handTween: Tween<object> | null = null;
    private boxTween: Tween<Node> | null = null;
    private revealTween: Tween<Node> | null = null;
    private inputEnabledBeforeReveal: boolean | null = null;
    private complete = false;
    private idleTime = 0;
    private showingHand = false;
    private ready = false;

    protected onLoad(): void {
        this.manager = ItemManager.instance;
        this.controller = this.item?.getComponent(ItemController) ?? null;
        this.box = BoxManager.instance?.box ?? null;
        if (!this.manager || !this.controller?.targetPoint || !this.box || !this.holder
            || !this.manager.itemList.includes(this.item!)) {
            console.error('[OpeningPlacementIntro] Thiếu item, target, holder, hộp hoặc item không thuộc danh sách màn.');
            this.enabled = false;
            return;
        }
        this.manager.openingPlacementActive = true;
        this.manager.setHintsBlocked(true);
        this.box.active = false;
        this.manager.node.on(ItemManager.EVENT_ITEM_ARRIVED, this.onItemArrived, this);
    }

    protected start(): void {
        const room = BaseRoomManager.instance;
        if (room) room.playIntroAnimation(() => {
            if (this.isValid && this.enabledInHierarchy) this.prepareItem();
        });
        else this.prepareItem();
    }

    private prepareItem(): void {
        const item = this.item;
        const controller = this.controller;
        if (!item || !controller || !this.manager || !this.holder) return;
        item.active = true;
        item.setWorldPosition(this.holder.node.worldPosition);
        this.holder.setItem(item);
        item.setScale(item.getComponent(ItemMovement)?.originalScale ?? Vec3.ONE);
        if (controller.targetPoint) item.getComponent(ItemGraphic)?.fitToTarget(controller.targetPoint, item.scale.x);
        controller.currentHolderSlot = this.holder;
        controller.persistentShadow = true;
        controller.showTargetShadow();
        const scale = item.scale.clone();
        item.setScale(Vec3.ZERO);
        this.inputEnabledBeforeReveal = controller.enabled;
        controller.enabled = false;
        this.revealTween = tween(item)
            .to(Math.max(0.01, this.revealDuration), { scale }, { easing: 'sineOut' })
            .call(() => {
                if (!this.isValid || !controller.isValid) return;
                this.restoreItemInput();
                this.ready = true;
                this.showHand();
            })
            .start();
    }

    protected update(dt: number): void {
        if (!this.ready || this.complete || !this.manager || !this.controller) return;
        // Chạm nền cũng đi qua ItemManager.hideHint(): cho phép tay intro hiện lại sau đó.
        if (this.showingHand && !this.manager.handHint?.active) {
            this.hideHand();
            this.idleTime = 0;
        }
        if (this.manager.isDragging) {
            this.idleTime = 0;
            this.hideHand();
            return;
        }
        this.idleTime += dt;
        if (!this.showingHand && this.idleTime >= this.retryDelay) this.showHand();
    }

    private showHand(): void {
        const hand = this.manager?.handHint;
        const controller = this.controller;
        if (!hand || !controller?.targetPoint || controller.isPlaced) return;
        // Các item thường được thả tự do quanh holder; item intro quay về holder để luôn thấy rõ.
        const slot = controller.currentHolderSlot;
        if (slot && Vec3.distance(controller.node.worldPosition, slot.node.worldPosition) > slot.bobbingDistance + 1) {
            slot.stopBobbingAnimation();
            controller.node.setWorldPosition(slot.node.worldPosition);
            slot.startBobbingAnimation();
        }
        this.hideHand();
        this.showingHand = true;
        hand.active = true;
        hand.setWorldPosition(controller.node.worldPosition);
        const position = new Vec3();
        this.handTween = TweenUtil.valueTo(1.5, (t) => {
            if (!hand.isValid || !controller.isValid || !controller.targetPoint?.isValid) return;
            Vec3.lerp(position, controller.node.worldPosition, controller.targetPoint.worldPosition, t);
            hand.setWorldPosition(position);
        }, 'sineInOut', true);
    }

    private hideHand(): void {
        this.handTween?.stop();
        this.handTween = null;
        this.showingHand = false;
        if (this.manager?.handHint?.isValid) this.manager.handHint.active = false;
    }

    private onItemArrived(item?: ItemController): void {
        if (this.complete || item !== this.controller || !this.manager || !this.box) return;
        this.complete = true;
        this.hideHand();
        const scale = this.box.scale.clone();
        this.box.active = true;
        this.box.setScale(Vec3.ZERO);
        const controller = this.box.getComponent(BoxController);
        if (controller?.handOfBox) controller.handOfBox.node.active = false;
        this.boxTween = tween(this.box)
            .to(0.35, { scale }, { easing: 'backOut' })
            .call(() => {
                if (!this.isValid || !this.manager?.isValid) return;
                this.manager.openingPlacementActive = false;
                this.manager.setHintsBlocked(false);
                if (this.manager.handIntro) this.manager.handIntro.active = true;
            })
            .start();
    }

    protected onDisable(): void {
        this.hideHand();
        this.boxTween?.stop();
        this.revealTween?.stop();
        this.restoreItemInput();
    }

    private restoreItemInput(): void {
        if (this.controller?.isValid && this.inputEnabledBeforeReveal !== null) {
            this.controller.enabled = this.inputEnabledBeforeReveal;
        }
        this.inputEnabledBeforeReveal = null;
    }

    protected onDestroy(): void {
        this.manager?.node?.off(ItemManager.EVENT_ITEM_ARRIVED, this.onItemArrived, this);
    }
}

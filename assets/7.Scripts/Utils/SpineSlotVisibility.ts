import { _decorator, Component, sp, Sprite } from 'cc';
import { ItemController } from '../MyScript/item/ItemController';
import { SpineIntroLoop } from './SpineIntroLoop';
import { FxType, Ply_SoundManager } from '../MyScript/ScriptTemplate/Ply_SoundManager';

const { ccclass, property, requireComponent } = _decorator;

@ccclass('SpineSlotRule')
export class SpineSlotRule {
    @property({ tooltip: 'Tên slot trong spine (vd "Layer 577").' })
    slot = '';

    @property({
        type: ItemController,
        tooltip: 'Slot chỉ hiện khi item này đã ghép xong. Để trống = slot luôn ẩn '
            + '(dùng khi phần đó đã có item riêng, tránh vẽ trùng).',
    })
    showWhenPlaced: ItemController | null = null;
}

/**
 * Ẩn/hiện từng slot của spine cùng node.
 * Dùng cho spine vẽ kèm đồ vật của item khác: vd gấu mẹ có sẵn tay vịn ghế tựa
 * (chỉ hiện khi ghế đã ghép), gấu con có sẵn giỏ len (trùng item giỏ len -> ẩn hẳn).
 * Hoặc 1 spine chia thành nhiều phần, mỗi phần hiện khi item tương ứng ghép xong (vd chó + 2 quả bóng bay).
 */
@ccclass('SpineSlotVisibility')
@requireComponent(sp.Skeleton)
export class SpineSlotVisibility extends Component {
    @property({ type: [SpineSlotRule] })
    rules: SpineSlotRule[] = [];

    @property({
        tooltip: 'Item trong Rules ghép xong thì tắt Sprite trên node đích (Holder_…) của item đó: '
            + 'phần spine tương ứng hiện thay cho ảnh tĩnh. Node con của đích (bóng đổ…) vẫn hiện.',
    })
    hidePlacedTargetSprites = true;

    @property({
        tooltip: 'Bật: spine chỉ hiện khi TẤT CẢ item trong Rules đã ghép xong (vd chó + 2 quả bóng). '
            + 'Trước đó mỗi item ghép xong hiện ảnh tĩnh của đích như bình thường.',
    })
    showWhenAllPlaced = false;

    @property({
        tooltip: 'Phát âm thanh lúc spine vừa hiện (chỉ khi bật Show When All Placed).',
        visible(this: SpineSlotVisibility) { return this.showWhenAllPlaced; },
    })
    playSoundOnShow = false;

    @property({
        type: FxType,
        tooltip: 'Âm thanh (Ply_SoundManager) phát lúc spine vừa hiện.',
        visible(this: SpineSlotVisibility) { return this.showWhenAllPlaced && this.playSoundOnShow; },
    })
    showSound: FxType = FxType.WooWee;

    @property({
        tooltip: 'Chờ bao nhiêu giây sau khi spine hiện mới phát âm thanh.',
        min: 0, step: 0.05,
        visible(this: SpineSlotVisibility) { return this.showWhenAllPlaced && this.playSoundOnShow; },
    })
    showSoundDelay = 0.5;

    private skeleton: sp.Skeleton | null = null;
    private attachmentNames = new Map<string, string>();
    private wasAllPlaced = false;

    protected onLoad(): void {
        this.skeleton = this.getComponent(sp.Skeleton);
    }

    protected lateUpdate(): void {
        const sk = this.skeleton;
        if (!sk || !sk.skeletonData) return;
        const allPlaced = this.isAllPlaced();
        if (this.showWhenAllPlaced && allPlaced && !this.wasAllPlaced) {
            // Vừa đủ item: chạy lại anim từ đầu để spine hiện ra tự nhiên
            const intro = this.getComponent(SpineIntroLoop);
            if (intro) intro.play();
            else if (sk.defaultAnimation) sk.setAnimation(0, sk.defaultAnimation, sk.loop);
            if (this.playSoundOnShow) {
                const play = () => Ply_SoundManager.Ins?.playFx(this.showSound);
                if (this.showSoundDelay > 0) this.scheduleOnce(play, this.showSoundDelay);
                else play();
            }
        }
        this.wasAllPlaced = allPlaced;
        for (const rule of this.rules) {
            if (!rule.slot) continue;
            const slot = sk.findSlot(rule.slot);
            if (!slot) continue;
            const show = !!rule.showWhenPlaced
                && (this.showWhenAllPlaced ? allPlaced : rule.showWhenPlaced.isPlaced);
            const current = slot.getAttachment();
            // Spine 4.2 (wasm) của Cocos 3.8 không có slot.data.attachmentName -> nhớ tên
            // attachment lúc slot còn hiện, để hiện lại được sau khi đã ẩn.
            if (current && current.name) this.attachmentNames.set(rule.slot, current.name);
            if (show && !current) {
                const name = this.attachmentNames.get(rule.slot)
                    ?? (slot.data as any).attachmentName ?? rule.slot;
                sk.setAttachment(rule.slot, name);
            } else if (!show && current) {
                slot.setAttachment(null);
            }
            // Chạy mỗi frame: ItemGraphic.restoreTargetSprites có thể bật lại sprite đích sau khi ghép
            if (show && this.hidePlacedTargetSprites) {
                const sr = rule.showWhenPlaced!.targetPoint?.getComponent(Sprite);
                if (sr && sr.enabled) sr.enabled = false;
            }
        }
    }

    /** Mọi item được gán trong Rules đều đã ghép xong (không có item nào -> false). */
    private isAllPlaced(): boolean {
        let any = false;
        for (const rule of this.rules) {
            if (!rule.showWhenPlaced) continue;
            any = true;
            if (!rule.showWhenPlaced.isPlaced) return false;
        }
        return any;
    }
}

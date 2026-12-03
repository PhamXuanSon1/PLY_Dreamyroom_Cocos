import { _decorator, Component, sp } from 'cc';

const { ccclass, property, requireComponent } = _decorator;

/**
 * Spine chạy 1 lần anim mở đầu rồi lặp mãi anim sau (vd bóng bay: action1 -> action2 loop).
 * SpineSlotVisibility (showWhenAllPlaced) gọi play() lúc spine vừa hiện để chạy lại từ đầu.
 */
@ccclass('SpineIntroLoop')
@requireComponent(sp.Skeleton)
export class SpineIntroLoop extends Component {
    @property({ tooltip: 'Anim chạy 1 lần lúc đầu.' })
    introAnimation = 'action1';

    @property({ tooltip: 'Anim lặp lại sau khi hết anim đầu.' })
    loopAnimation = 'action2';

    @property({ tooltip: 'Tự chạy khi bắt đầu (start).' })
    playOnStart = true;

    private skeleton: sp.Skeleton | null = null;

    protected onLoad(): void {
        this.skeleton = this.getComponent(sp.Skeleton);
    }

    protected start(): void {
        if (this.playOnStart) this.play();
    }

    /** Chạy intro từ đầu, hết thì nối anim lặp. */
    play(): void {
        const sk = this.skeleton;
        if (!sk || !sk.skeletonData) return;
        if (this.introAnimation) {
            sk.setAnimation(0, this.introAnimation, false);
            if (this.loopAnimation) sk.addAnimation(0, this.loopAnimation, true, 0);
        } else if (this.loopAnimation) {
            sk.setAnimation(0, this.loopAnimation, true);
        }
    }
}

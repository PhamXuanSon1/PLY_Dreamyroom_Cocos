/**
 * FireGlow — quầng sáng chập chờn quanh ngọn lửa (lò sưởi, nến...).
 *
 * Gắn vào node có Sprite quầng sáng (vd 3.Sprites/Chung/fx_fire_glow). Mỗi khoảng ngắn ngẫu nhiên
 * chọn độ sáng + kích thước mới rồi lướt mượt tới đó -> sáng tối, to nhỏ thất thường như ánh lửa.
 * Node lệch pha nhau tự nhiên (random) nên nhiều quầng cạnh nhau không nhấp nháy đồng loạt.
 */

import { _decorator, Component, randomRange, UIOpacity, Vec3 } from 'cc';

const { ccclass, property, requireComponent } = _decorator;

@ccclass('FireGlow')
@requireComponent(UIOpacity)
export class FireGlow extends Component {

    @property({ tooltip: 'Độ sáng thấp nhất (0..255).', range: [0, 255, 1], slide: true })
    minOpacity = 150;

    @property({ tooltip: 'Độ sáng cao nhất (0..255).', range: [0, 255, 1], slide: true })
    maxOpacity = 255;

    @property({ tooltip: 'Co giãn ngẫu nhiên quanh scale gốc (0.08 = ±8%).', range: [0, 0.5, 0.01], slide: true })
    scaleJitter = 0.08;

    @property({ tooltip: 'Thời gian ngắn nhất giữa 2 lần đổi (giây).', min: 0.02 })
    minInterval = 0.08;

    @property({ tooltip: 'Thời gian dài nhất giữa 2 lần đổi (giây).', min: 0.02 })
    maxInterval = 0.22;

    @property({ tooltip: 'Hiện dần lên lúc node được bật (giây). 0 = hiện ngay.', min: 0 })
    fadeInDuration = 0.6;

    private opacity: UIOpacity | null = null;
    private baseScale = new Vec3(1, 1, 1);
    private fromA = 0;
    private toA = 0;
    private fromS = 1;
    private toS = 1;
    private t = 0;
    private dur = 0.1;
    private fade = 1;
    private tmp = new Vec3();

    protected onLoad(): void {
        this.opacity = this.getComponent(UIOpacity);
        this.baseScale.set(this.node.scale);
    }

    protected onEnable(): void {
        this.fade = this.fadeInDuration > 0 ? 0 : 1;
        this.toA = this.maxOpacity;
        this.toS = 1;
        this.next();
        this.apply(this.toA, 1);
    }

    protected onDisable(): void {
        this.node.setScale(this.baseScale);
    }

    private next(): void {
        this.fromA = this.toA;
        this.fromS = this.toS;
        this.toA = randomRange(this.minOpacity, this.maxOpacity);
        this.toS = 1 + randomRange(-this.scaleJitter, this.scaleJitter);
        this.dur = randomRange(this.minInterval, Math.max(this.minInterval, this.maxInterval));
        this.t = 0;
    }

    protected update(dt: number): void {
        if (this.fade < 1) this.fade = Math.min(1, this.fade + dt / this.fadeInDuration);
        this.t += dt;
        let k = Math.min(1, this.t / this.dur);
        k = k * k * (3 - 2 * k); // smoothstep
        this.apply(this.fromA + (this.toA - this.fromA) * k, this.fromS + (this.toS - this.fromS) * k);
        if (this.t >= this.dur) this.next();
    }

    private apply(a: number, s: number): void {
        if (this.opacity) this.opacity.opacity = Math.round(a * this.fade);
        this.tmp.set(this.baseScale.x * s, this.baseScale.y * s, this.baseScale.z);
        this.node.setScale(this.tmp);
    }
}

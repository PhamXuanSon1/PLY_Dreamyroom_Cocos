import { _decorator, Component, isValid, tween, Tween, UIOpacity, Vec2 } from 'cc';

const { ccclass, property } = _decorator;

interface LightFadeState {
    opacity: UIOpacity;
    originalOpacity: number;
    animation: Tween<UIOpacity> | null;
}

/** Attach to FXLight to fade each direct child independently. Times are in seconds. */
@ccclass('RandomLightFade')
export class RandomLightFade extends Component {
    @property({ type: Vec2, tooltip: 'Khoảng thời gian fade tắt / bật (giây): X = min, Y = max.' })
    public fadeDuration = new Vec2(0.4, 0.9);

    @property({ type: Vec2, tooltip: 'Khoảng thời gian giữ sáng giữa các lần fade (giây).' })
    public onDuration = new Vec2(0.6, 2);

    @property({ type: Vec2, tooltip: 'Khoảng thời gian giữ tắt trước khi bật lại (giây).' })
    public offDuration = new Vec2(0.2, 0.8);

    @property({ type: Vec2, tooltip: 'Delay ngẫu nhiên ban đầu cho từng đèn (giây).' })
    public startDelay = new Vec2(0, 2);

    private lights: LightFadeState[] = [];

    protected onEnable(): void {
        for (const child of this.node.children) {
            const opacity = child.getComponent(UIOpacity) ?? child.addComponent(UIOpacity);
            const light: LightFadeState = {
                opacity,
                originalOpacity: opacity.opacity,
                animation: null,
            };
            this.lights.push(light);
            this.playCycle(light, this.randomTime(this.startDelay));
        }
    }

    private playCycle(light: LightFadeState, delay: number): void {
        if (!isValid(this) || !this.enabledInHierarchy || !isValid(light.opacity)) return;

        light.animation = tween(light.opacity)
            .delay(delay)
            .to(this.randomTime(this.fadeDuration, 0.01), { opacity: 0 }, { easing: 'sineInOut' })
            .delay(this.randomTime(this.offDuration))
            .to(this.randomTime(this.fadeDuration, 0.01), { opacity: light.originalOpacity }, { easing: 'sineInOut' })
            .call(() => this.playCycle(light, this.randomTime(this.onDuration)))
            .start();
    }

    private randomTime(range: Vec2, minimum: number = 0): number {
        const x = Number.isFinite(range.x) ? range.x : minimum;
        const y = Number.isFinite(range.y) ? range.y : minimum;
        const min = Math.max(minimum, Math.min(x, y));
        const max = Math.max(min, x, y);
        return min + Math.random() * (max - min);
    }

    protected onDisable(): void {
        this.stopLights();
    }

    protected onDestroy(): void {
        this.stopLights();
    }

    private stopLights(): void {
        for (const light of this.lights) {
            light.animation?.stop();
            if (isValid(light.opacity)) light.opacity.opacity = light.originalOpacity;
        }
        this.lights.length = 0;
    }
}

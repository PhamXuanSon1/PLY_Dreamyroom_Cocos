/**
 * RevealSound — âm thanh riêng lúc đồ nhỏ nảy ra (MistakeHintMode "Đồ nhỏ tự hiện").
 *
 * Gắn vào node đích của đồ nhỏ (Holder_… / …Place, con của đích đồ đựng) HOẶC vào chính node item đó.
 * Có clip -> đồ này phát clip riêng. Không gắn / để trống clip -> phát âm thanh mặc định
 * (Reveal Fx của MistakeHintMode).
 */

import { _decorator, AudioClip, Component } from 'cc';

const { ccclass, property } = _decorator;

@ccclass('RevealSound')
export class RevealSound extends Component {

    @property({ type: AudioClip, tooltip: 'Âm thanh lúc đồ này nảy ra. Trống = dùng âm thanh mặc định của MistakeHintMode.' })
    clip: AudioClip | null = null;

    @property({ tooltip: 'Âm lượng (0..1).', range: [0, 1, 0.05], slide: true })
    volume = 1;
}

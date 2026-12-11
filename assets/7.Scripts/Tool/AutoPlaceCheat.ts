/**
 * AutoPlaceCheat — hook cho nút "Tự chơi" và ô "Tốc độ" của Ply Preview (extensions/ply-preview).
 *
 * CHỈ chạy ở preview của editor (PREVIEW = true). Bản build: PREVIEW = false nên cả file thành code chết,
 * không có window.__plyAutoPlay / __plySpeed và nút trong Ply Preview tự ẩn.
 *
 *  - window.__plyAutoPlay = { get(), set(on) }
 *      Bật: game tự xếp từng món về đúng đích (món này đáp xong mới tới món sau). Hết món để xếp thì tự bấm hộp.
 *      Trong lúc bật, chạm vào món nào thì món đó tự bay về đích.
 *  - window.__plySpeed = { get(), set(k) }
 *      Nhân dt mỗi frame của game (tween, spine, animation nhanh / chậm theo).
 *
 * Không cần gắn vào scene: Cocos nạp mọi script của dự án lúc chạy, file này tự cài hook khi được nạp.
 * Bot đi qua đúng các hàm người chơi dùng (onPointerDown / onPointerMove / onPointerUp của ItemController,
 * onPointerDown của BoxController), nên mọi luật của game (SeatHandler, đích dùng chung, ngăn kéo,
 * chuyển lượt, tiến độ, âm thanh) vẫn chạy như khi chơi tay.
 */

import { director, Director, Node, Vec3 } from 'cc';
import { PREVIEW } from 'cc/env';
import { ItemController } from '../MyScript/item/ItemController';
import { BoxController } from '../MyScript/box/BoxController';
import { DreamyInputManager } from '../MyScript/core/DreamyInputManager';
import { TweenUtil } from '../MyScript/core/TweenUtil';
import { ItemManager } from '../MyScript/managers/ItemManager';
import { UIManager } from '../MyScript/managers/UIManager';
import { AreaItemSpawner } from '../MyScript/managers/AreaItemSpawner';

/** Thời gian bot kéo 1 món từ chỗ đang nằm tới đích (giây, đã nhân tốc độ). */
const DRAG_DURATION = 0.45;
/** Nghỉ giữa 2 món (giây). */
const GAP = 0.15;
/** Chờ món đáp tối đa bao lâu rồi bỏ qua (giây). */
const LAND_TIMEOUT = 3;
/** Khoảng cách giữa 2 lần bấm hộp (giây). */
const BOX_INTERVAL = 0.6;

interface Drive {
    item: ItemController;
    from: Vec3;
    t: number;
    /** true = người chơi chạm, false = bot tự chọn. */
    user: boolean;
}

class AutoPlayer {
    on = false;
    speed = 1;

    private drives: Drive[] = [];
    private driven = new Set<ItemController>();
    /** Món bot vừa thả, chờ đáp xong mới chọn món sau. */
    private landing: ItemController | null = null;
    private landingTime = 0;
    private cooldown = 0;
    private boxCooldown = 0;
    /** Số lần bot thả mà món không ghép được — quá 2 lần thì bỏ qua món đó. */
    private failed = new Map<ItemController, number>();
    /** Đang gọi hàm của item từ bot (không chặn như sự kiện thật của người chơi). */
    internal = false;

    isDriven(ic: ItemController): boolean {
        return this.driven.has(ic);
    }

    set(on: boolean): void {
        this.on = on;
        if (!on) {
            // Thả hết món đang kéo dở ngay tại chỗ (game tự xử như thả hụt / thả trúng)
            for (const d of this.drives.slice()) this.release(d);
            this.landing = null;
        }
    }

    /** Đổi scene / Chơi lại: quên hết món của scene cũ (node đã bị huỷ, không gọi lại hàm của chúng). */
    reset(): void {
        this.drives = [];
        this.driven.clear();
        this.failed.clear();
        this.landing = null;
        this.cooldown = 0;
        this.boxCooldown = 0;
    }

    // ------------------------------------------------------------ chọn món
    /** Món đã sẵn sàng để cầm và có đích trống ghép được ngay. */
    private canAutoPlace(ic: ItemController): boolean {
        if (!ic || !ic.isValid || !ic.enabledInHierarchy) return false;
        const node = ic.node;
        if (ic.isPlaced || this.driven.has(ic) || !node.activeInHierarchy) return false;
        if ((this.failed.get(ic) ?? 0) >= 2) return false;
        if ((ic as any).moving || (ic as any).dragging) return false;
        if (!DreamyInputManager.isNodeInteractable(node)) return false;
        const ws = node.worldScale;
        if (Math.abs(ws.x) < 0.05 || Math.abs(ws.y) < 0.05) return false;
        // Đang bay từ hộp ra / vào khay (TweenUtil) -> chưa cầm được
        if (TweenUtil.isTweening(node)) return false;
        const slot = ic.currentHolderSlot;
        if (slot && slot.itemInSlot !== node) return false;
        return this.hasFreeTarget(ic);
    }

    private hasFreeTarget(ic: ItemController): boolean {
        ic.ensureFreeTarget();
        const t = ic.targetPoint;
        if (!t || !t.isValid || ItemController.isTargetClaimed(t)) return false;
        return ic.canShowTargetShadow();
    }

    private allItems(): ItemController[] {
        const out: ItemController[] = [];
        const seen = new Set<ItemController>();
        // Ưu tiên thứ tự của ItemManager.itemList (thứ tự thiết kế màn chơi)
        for (const n of ItemManager.instance?.itemList ?? []) {
            const ic = n?.isValid ? n.getComponent(ItemController) : null;
            if (ic && !seen.has(ic)) { seen.add(ic); out.push(ic); }
        }
        const scene = director.getScene();
        if (scene) {
            for (const ic of scene.getComponentsInChildren(ItemController)) {
                if (!seen.has(ic)) { seen.add(ic); out.push(ic); }
            }
        }
        return out;
    }

    private pickBox(): BoxController | null {
        const scene = director.getScene();
        if (!scene) return null;
        for (const b of scene.getComponentsInChildren(BoxController)) {
            if (b.isValid && b.enabledInHierarchy && b.node.activeInHierarchy && b.canClick) return b;
        }
        return null;
    }

    // ------------------------------------------------------------ kéo
    /** Bắt đầu kéo món (bot chọn): đi qua onPointerDown như chạm thật. */
    private grab(ic: ItemController): boolean {
        const pos = ic.node.worldPosition.clone();
        ItemManager.instance?.onAnyPointerDown();
        this.internal = true;
        let ok = false;
        try { ok = ic.onPointerDown(pos, null as never); } finally { this.internal = false; }
        if (!ok) return false;
        this.startDrive(ic, false);
        return true;
    }

    /** Gọi sau khi onPointerDown của món đã chạy xong (bot hoặc người chơi chạm). */
    startDrive(ic: ItemController, user: boolean): void {
        if (this.driven.has(ic)) return;
        this.driven.add(ic);
        this.drives.push({ item: ic, from: ic.node.worldPosition.clone(), t: 0, user });
    }

    private release(d: Drive): void {
        const i = this.drives.indexOf(d);
        if (i >= 0) this.drives.splice(i, 1);
        this.driven.delete(d.item);
        if (!d.item.isValid) return;
        this.internal = true;
        try { d.item.onPointerUp(d.item.node.worldPosition.clone(), null as never); } finally { this.internal = false; }
        if (!d.user) { this.landing = d.item; this.landingTime = 0; }
    }

    // ------------------------------------------------------------ mỗi frame
    update(dt: number): void {
        // Kéo các món đang được lái tới đích (vị trí đích tính lại mỗi frame: phòng có thể đang cuộn / zoom)
        for (const d of this.drives.slice()) {
            const ic = d.item;
            const target: Node | null = ic.isValid ? ic.targetPoint : null;
            if (!ic.isValid || ic.isPlaced || !target || !target.isValid) {
                const i = this.drives.indexOf(d);
                if (i >= 0) this.drives.splice(i, 1);
                this.driven.delete(ic);
                continue;
            }
            d.t += dt;
            const k = Math.min(1, d.t / DRAG_DURATION);
            const e = k * k * (3 - 2 * k);   // smoothstep
            const p = new Vec3();
            Vec3.lerp(p, d.from, target.worldPosition, e);
            this.internal = true;
            try { ic.onPointerMove(p, null as never); } finally { this.internal = false; }
            if (k >= 1) this.release(d);
        }

        if (!this.on) return;
        if (UIManager.instance?.isGameEnded) return;

        // Chờ món vừa thả đáp xong (món này đáp xong mới tới món sau)
        if (this.landing) {
            this.landingTime += dt;
            const l = this.landing;
            const done = !l.isValid || l.isPlaced || !(l as any).moving;
            if (!done && this.landingTime < LAND_TIMEOUT) return;
            if (l.isValid && !l.isPlaced && !(l as any).moving) this.failed.set(l, (this.failed.get(l) ?? 0) + 1);
            this.landing = null;
            this.cooldown = GAP;
        }
        if (this.drives.some((d) => !d.user)) return;
        if (this.cooldown > 0) { this.cooldown -= dt; return; }
        if (!DreamyInputManager.canInput) return;

        const next = this.allItems().find((ic) => this.canAutoPlace(ic));
        if (next) {
            if (!this.grab(next)) this.cooldown = GAP;
            return;
        }

        // Không còn món nào ghép được -> bấm hộp lấy món mới (nếu còn holder trống)
        this.boxCooldown -= dt;
        if (this.boxCooldown > 0) return;
        this.boxCooldown = BOX_INTERVAL;
        const spawner = AreaItemSpawner.instance;
        if (spawner && !spawner.getFreeHolder()) return;
        const box = this.pickBox();
        if (box) {
            ItemManager.instance?.onAnyPointerDown();
            box.onPointerDown(box.node.worldPosition.clone(), null as never);
        }
    }
}

function install(): void {
    if (typeof window === 'undefined') return;
    const w = window as any;
    if (w.__plyAutoPlayer) return;   // đã cài (hot reload script)
    const bot = new AutoPlayer();
    w.__plyAutoPlayer = bot;

    // ---- chặn sự kiện thật của người chơi trên món đang được lái, và chạm-để-ghép khi bật tự chơi ----
    const proto = ItemController.prototype as any;
    const origDown = proto.onPointerDown;
    const origMove = proto.onPointerMove;
    const origUp = proto.onPointerUp;
    const origCancel = proto.onPointerCancel;

    proto.onPointerDown = function (this: ItemController, pos: Vec3, ev: unknown) {
        if (!bot.internal && bot.isDriven(this)) return false;
        const ok = origDown.call(this, pos, ev);
        // Người chơi chạm món khi đang bật tự chơi -> món đó tự bay về đích (nếu đích đang ghép được)
        if (ok && !bot.internal && bot.on) {
            const t = this.targetPoint;
            if (t && t.isValid && !ItemController.isTargetClaimed(t) && this.canShowTargetShadow()) bot.startDrive(this, true);
        }
        return ok;
    };
    proto.onPointerMove = function (this: ItemController, pos: Vec3, ev: unknown) {
        if (!bot.internal && bot.isDriven(this)) return;
        return origMove.call(this, pos, ev);
    };
    proto.onPointerUp = function (this: ItemController, pos: Vec3, ev: unknown) {
        if (!bot.internal && bot.isDriven(this)) return;
        return origUp.call(this, pos, ev);
    };
    proto.onPointerCancel = function (this: ItemController) {
        if (!bot.internal && bot.isDriven(this)) return;
        return origCancel.call(this);
    };

    // ---- tốc độ: nhân dt truyền vào director.tick (Bước vẫn chạy đúng 1 frame) ----
    const d = director as any;
    const origTick = d.tick;
    d.tick = function (dt: number) {
        const sdt = dt * bot.speed;
        origTick.call(this, sdt);
        try { bot.update(sdt); } catch (e) { console.warn('[AutoPlaceCheat]', e); }
    };

    // Đổi scene / Chơi lại: bỏ món đang lái của scene cũ
    director.on(Director.EVENT_BEFORE_SCENE_LAUNCH, () => bot.reset());

    w.__plyAutoPlay = {
        get: () => bot.on,
        set: (on: boolean) => bot.set(!!on),
    };
    w.__plySpeed = {
        get: () => bot.speed,
        set: (k: number) => {
            const v = Number(k);
            bot.speed = isFinite(v) && v > 0 ? Math.min(v, 20) : 1;
        },
    };
}

if (PREVIEW) install();

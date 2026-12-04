# FireWindowFX — Ngọn lửa có ánh sáng + Cửa sổ nhìn xuyên

Xuất từ PLY_Dreamyroom_Cocos (Cocos Creator 3.8.x). Mọi file đi kèm `.meta` để giữ nguyên uuid,
nên prefab tự nối lại với script / ảnh / spine khi chép sang project khác.

## Cài đặt
1. Chép cả thư mục `FireWindowFX` vào trong thư mục `assets/` của project mới (giữ nguyên file `.meta`).
2. Mở Cocos Creator, chờ import xong.
3. Kéo prefab trong `FireWindowFX/Prefabs` vào scene.

Lưu ý:
- Project mới cần Cocos Creator 3.8.x (có component `Sorting2D`) và module Spine (Skeletal Animation) đang bật.
- Nếu project mới đã có script trùng tên class (`FireGlow`, `TransparentWindow`, `WindowExcludeMask`)
  hoặc đã có đúng các file này (cùng uuid), đừng chép đè 2 lần: xoá bản cũ hoặc bỏ bớt file trùng.

## FireWithGlow.prefab — ngọn lửa + quầng sáng
- `FireWithGlow`: Spine `Fire` (anim `idle`).
- `FireGlowInner`: Sprite `fx_fire_glow` + `UIOpacity` + `FireGlow` (sáng tối / to nhỏ chập chờn ngẫu nhiên).
  Chỉnh `minOpacity`, `maxOpacity`, `scaleJitter`, `minInterval`, `maxInterval`, `fadeInDuration` trong Inspector.
  Muốn quầng to/nhỏ: đổi Content Size của `FireGlowInner`.
  **Component `FireGlow` đang TẮT** (giống scene gốc) → quầng sáng đứng yên. Tick bật nó lên nếu muốn chập chờn.
- Sorting2D: lửa -18809, quầng sáng -18810 (vẽ sau lửa). Đây là số của project gốc — sửa lại cho hợp thứ tự
  vẽ của scene mới (quầng sáng luôn nhỏ hơn lửa 1).
- Không kèm `FireGlowInner_Top` (lớp sáng phủ lên `Lolua_top` của lò sưởi gốc) vì nó vẽ sẵn theo đúng hình lò cũ.
  Nếu lò sưởi ở project mới có lớp che phía trước ngọn lửa, cần làm lại lớp này theo hình lò mới.

## TransparentWindow.prefab — cửa sổ nhìn xuyên kính
- Gốc: Sprite `cuaso1` + `TransparentWindow`. Khi chạy game script tự tách ảnh cửa sổ thành 2 lớp:
  `Glass` (kính, độ đục theo `glassOpacity`, mặc định 80) và `Frame` (khung, giữ nguyên).
  Ảnh nguồn phải là PNG/JPG thường (không nén ETC/ASTC/PVR) để đọc được pixel; nếu không, gán sẵn
  `frameSpriteFrame` + `glassSpriteFrame`.
- `cuaso1_sd`: bóng đổ của cửa sổ.
- Sorting2D: bóng -19509, cửa sổ/kính -19459, khung -19458 — chỉnh lại theo scene mới.

### Khoét tường sau kính (WindowExcludeMask) — làm thêm trong scene mới
Để nhìn qua kính thấy cảnh phía sau (thay vì thấy tường), gắn `WindowExcludeMask` (menu Effects) vào 1 node
bất kỳ trong scene (project gốc gắn ở node cha của tường), rồi gán:
- `windowNode`: node cửa sổ (instance của prefab).
- `glassNode`: node `Glass` của cửa sổ.
- `excludedNodes`: các node tường cần khoét lỗ.
Script tự tạo node Mask (SPRITE_STENCIL, inverted) đúng hình kính lúc chạy game.

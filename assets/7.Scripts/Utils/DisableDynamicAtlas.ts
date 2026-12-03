import { dynamicAtlasManager } from 'cc';

/**
 * Tắt hẳn dynamic atlas (Cocos mặc định tự gộp sprite nhỏ vào 1 texture 2048 lúc chạy).
 * Gộp như vậy làm viền đậm của sprite nằm cạnh lem sang (vd vạch đen bên trái con chó
 * khi BaseRoom ở scale mặc định), vì nhiều ảnh có nét vẽ chạm sát mép.
 *
 * Chạy ở top-level lúc nạp script: sau dynamicAtlasManager.init() của engine và trước
 * khi load scene, nên không sprite nào kịp bị gộp. Không dùng macro CLEANUP_IMAGE_CACHE
 * vì macro đó còn giải phóng dữ liệu ảnh (ReadImagePixel cần đọc pixel).
 */
dynamicAtlasManager.enabled = false;

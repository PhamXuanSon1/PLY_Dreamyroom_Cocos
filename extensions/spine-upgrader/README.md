# Spine Upgrader

Chuyển spine JSON **4.0 / 4.1 → 4.2** (mặc định `4.2.43`) ngay trong Cocos Creator 3.8.

## Dùng

- **Panel Assets**: chuột phải file spine `.json` hoặc thư mục → **Spine 4.0 → 4.2**
  - *Chuyển sang 4.2*
  - *Chuyển sang 4.2 + xoá file Unity (.asset/.mat)*: chuyển `_Atlas.asset`, `_SkeletonData.asset`, `_Material.mat` (kèm `.meta`) cạnh file spine vào Thùng rác.
  - Chọn nhiều asset rồi chuột phải một trong số đó thì xử lý cả vùng chọn.
- **Menu Tool → Spine Upgrader**: chạy với các asset đang chọn.
- **Từ script / MCP**: `await Editor.Message.request('spine-upgrader', 'convert', ['db://assets/...'], { removeUnity: false })` trả về báo cáo.

## Những gì được đổi

Đối chiếu với `SkeletonJson.cpp` của spine 4.2 có trong engine Cocos 3.8:

| 4.0 | 4.2 |
| --- | --- |
| `bones[].transform` | `bones[].inherit` |
| `animations.<a>.deform.<skin>.<slot>.<att>` | `animations.<a>.attachments.<skin>.<slot>.<att>.deform` |
| `skeleton.spine: "4.0.x"` | `"4.2.43"` |

File đã là 4.2 sẽ được bỏ qua. File 3.x báo lỗi (khác định dạng curve/skin, cần export lại bằng Spine Editor). Không hỗ trợ `.skel` binary. File atlas 4.0 dùng chung định dạng với 4.2 nên không đổi.

Trước khi ghi đè, file gốc được backup vào `temp/spine-upgrader-backup/<thời điểm>/`, sau đó file được reimport.

Test bộ convert: `src/converter.js` không phụ thuộc Editor, gọi được bằng node.

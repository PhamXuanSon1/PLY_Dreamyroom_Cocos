'use strict';
/**
 * Menu chuột phải trong panel Assets: hiện với file .json và thư mục.
 * Nếu asset bấm chuột phải nằm trong vùng đang chọn thì xử lý cả vùng chọn.
 */

const PKG = 'spine-upgrader';

function targets(assetInfo) {
    const selected = Editor.Selection.getSelected('asset') || [];
    if (selected.length > 1 && selected.includes(assetInfo.uuid)) return selected;
    return [assetInfo.url || assetInfo.uuid];
}

exports.onAssetMenu = function (assetInfo) {
    if (!assetInfo) return [];
    const isJson = /\.json$/i.test(assetInfo.url || '') || assetInfo.importer === 'spine-data';
    if (!assetInfo.isDirectory && !isJson) return [];

    const send = (removeUnity) => () => {
        Editor.Message.send(PKG, 'convert-from-menu', { items: targets(assetInfo), removeUnity });
    };
    return [
        {
            label: 'Spine 4.0 → 4.2',
            submenu: [
                { label: 'Chuyển sang 4.2', click: send(false) },
                { label: 'Chuyển sang 4.2 + xoá file Unity (.asset/.mat)', click: send(true) },
            ],
        },
    ];
};

'use strict';
/**
 * Spine Upgrader: chuyển spine JSON 4.0 / 4.1 sang 4.2 ngay trong Cocos Creator.
 *  - Chuột phải file .json hoặc thư mục trong panel Assets -> "Spine 4.0 → 4.2".
 *  - Menu Tool -> Spine Upgrader -> chuyển các asset đang chọn.
 * File gốc được backup vào <project>/temp/spine-upgrader-backup/<thời điểm>/ trước khi ghi đè,
 * sau đó reimport để Cocos đọc lại skeleton data. File Unity thừa (_Atlas.asset,
 * _SkeletonData.asset, _Material.mat) chỉ bị dọn khi chọn mục "+ xoá file Unity", và được
 * chuyển vào Thùng rác (khôi phục được).
 */

const fs = require('fs');
const path = require('path');
const { DEFAULT_TARGET, upgradeSpineText } = require('./src/converter');

const PKG = 'spine-upgrader';
const UNITY_LEFTOVER = /(_Atlas\.asset|_SkeletonData\.asset|_Material\.mat)(\.meta)?$/;

function log(msg) {
    console.log('[' + PKG + '] ' + msg);
}

async function request(...args) {
    try {
        return await Editor.Message.request(...args);
    } catch (e) {
        return null;
    }
}

/** uuid / db:// url / fs path -> fs path */
async function toFsPath(item) {
    if (!item) return '';
    if (item.startsWith('db://')) return (await request('asset-db', 'query-path', item)) || '';
    if (fs.existsSync(item)) return path.normalize(item);
    const info = await request('asset-db', 'query-asset-info', item);
    return info && info.file ? path.normalize(info.file) : '';
}

function walk(dir, out) {
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
        return;
    }
    for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full, out);
        else if (e.isFile()) out.push(full);
    }
}

async function collectFiles(items) {
    const files = new Set();
    for (const item of items || []) {
        const p = await toFsPath(String(item || '').trim());
        if (!p || !fs.existsSync(p)) continue;
        if (fs.statSync(p).isDirectory()) {
            const all = [];
            walk(p, all);
            all.forEach((f) => files.add(f));
        } else {
            files.add(p);
        }
    }
    return [...files];
}

function backupFile(file, backupRoot) {
    const rel = path.relative(Editor.Project.path, file);
    const dest = path.join(backupRoot, rel.startsWith('..') ? path.basename(file) : rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
}

async function trashFile(file) {
    const { shell } = require('electron');
    await shell.trashItem(file);
}

async function upgrade(items, options = {}) {
    const target = options.target || DEFAULT_TARGET;
    const files = await collectFiles(items);
    const jsonFiles = files.filter((f) => f.toLowerCase().endsWith('.json'));
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupRoot = path.join(Editor.Project.path, 'temp', 'spine-upgrader-backup', stamp);

    const report = { converted: [], skipped: [], failed: [], removed: [], backupRoot: '' };
    const spineDirs = new Set();

    for (const file of jsonFiles) {
        const name = path.relative(Editor.Project.path, file);
        let text;
        try {
            text = fs.readFileSync(file, 'utf8');
        } catch (e) {
            report.failed.push(name + ': ' + e.message);
            continue;
        }
        const res = upgradeSpineText(text, target);
        if (res.from) spineDirs.add(path.dirname(file));
        if (res.status === 'converted') {
            try {
                backupFile(file, backupRoot);
                report.backupRoot = backupRoot;
                fs.writeFileSync(file, res.text, 'utf8');
                const url = await request('asset-db', 'query-url', file);
                if (url) await request('asset-db', 'reimport-asset', url);
                const line = name + ' (' + res.from + ' → ' + target + (res.notes.length ? '; ' + res.notes.join(', ') : '') + ')';
                report.converted.push(line);
                log('converted ' + line);
            } catch (e) {
                report.failed.push(name + ': ' + e.message);
            }
        } else if (res.status === 'unsupported') {
            report.failed.push(name + ': ' + res.notes.join(', '));
        } else if (res.from) {
            // spine file đã là 4.2: chỉ báo khi người dùng chọn đích danh / thư mục
            report.skipped.push(name + ': ' + res.notes.join(', '));
        }
    }

    if (options.removeUnity) {
        const dirs = new Set(spineDirs);
        for (const dir of dirs) {
            let names = [];
            try {
                names = fs.readdirSync(dir);
            } catch (e) {
                continue;
            }
            const leftovers = names.filter((n) => UNITY_LEFTOVER.test(n));
            for (const n of leftovers) {
                const full = path.join(dir, n);
                try {
                    await trashFile(full);
                    report.removed.push(path.relative(Editor.Project.path, full));
                } catch (e) {
                    report.failed.push(n + ': không xoá được (' + e.message + ')');
                }
            }
            if (leftovers.length) {
                const url = await request('asset-db', 'query-url', dir);
                if (url) await request('asset-db', 'refresh-asset', url);
            }
        }
    }

    return report;
}

function summary(report) {
    const parts = [];
    parts.push('Đã chuyển: ' + report.converted.length);
    report.converted.forEach((l) => parts.push('  • ' + l));
    if (report.skipped.length) {
        parts.push('Bỏ qua: ' + report.skipped.length);
        report.skipped.forEach((l) => parts.push('  • ' + l));
    }
    if (report.removed.length) {
        parts.push('Đã chuyển vào Thùng rác (file Unity): ' + report.removed.length);
        report.removed.forEach((l) => parts.push('  • ' + l));
    }
    if (report.failed.length) {
        parts.push('Lỗi: ' + report.failed.length);
        report.failed.forEach((l) => parts.push('  • ' + l));
    }
    if (report.backupRoot) parts.push('Backup: ' + report.backupRoot);
    return parts.join('\n');
}

async function runAndReport(items, options) {
    if (!items || !items.length) {
        await Editor.Dialog.info('Chưa chọn file spine .json hoặc thư mục nào trong Assets.', { title: 'Spine Upgrader' });
        return null;
    }
    const report = await upgrade(items, options);
    const text = summary(report);
    log('\n' + text);
    const nothing = !report.converted.length && !report.removed.length && !report.failed.length && !report.skipped.length;
    await Editor.Dialog.info(nothing ? 'Không tìm thấy file spine JSON nào trong mục đã chọn.' : text, { title: 'Spine Upgrader' });
    return report;
}

exports.methods = {
    /** Từ menu chuột phải panel Assets. payload: { items: string[], removeUnity?: boolean } */
    async convertFromMenu(payload) {
        return runAndReport((payload && payload.items) || [], payload || {});
    },
    /** Từ menu Tool: dùng các asset đang chọn. */
    async convertSelected() {
        return runAndReport(Editor.Selection.getSelected('asset'), {});
    },
    async convertSelectedRemoveUnity() {
        return runAndReport(Editor.Selection.getSelected('asset'), { removeUnity: true });
    },
    /** Gọi từ script khác / MCP: Editor.Message.request('spine-upgrader', 'convert', items, options) -> report */
    async convert(items, options) {
        return upgrade(items || [], options || {});
    },
};

exports.load = function () {};
exports.unload = function () {};

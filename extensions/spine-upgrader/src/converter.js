'use strict';
/**
 * Spine JSON 4.0 / 4.1 -> 4.2 converter (pure, no Editor API, testable with plain node).
 *
 * Differences handled, checked against spine-cpp 4.2 SkeletonJson.cpp bundled in Cocos 3.8:
 *  - bones[].transform ("noScale", ...)              -> bones[].inherit (same values)
 *  - animations.<a>.deform.<skin>.<slot>.<att> = []  -> animations.<a>.attachments.<skin>.<slot>.<att>.deform = []
 *  - skeleton.spine                                   -> target version (default 4.2.43)
 * Everything else in a 4.0 export (curves, rgba timelines, skins array, mix* constraint keys)
 * is already read the same way by the 4.2 runtime. 3.x files use another curve/skin format
 * and are reported as unsupported instead of being half converted.
 */

const DEFAULT_TARGET = '4.2.43';

function parseVersion(v) {
    const m = /^(\d+)\.(\d+)/.exec(String(v || ''));
    return m ? { major: +m[1], minor: +m[2] } : null;
}

/** Quick check on raw text so non-spine .json files are skipped without a full parse warning. */
function looksLikeSpineText(text) {
    return text.indexOf('"skeleton"') >= 0 && text.indexOf('"bones"') >= 0;
}

/**
 * Converts the parsed object in place.
 * @returns {{status:'converted'|'skipped'|'unsupported', from:string, notes:string[]}}
 */
function upgradeSpineData(data, target = DEFAULT_TARGET) {
    const notes = [];
    const from = data && data.skeleton && data.skeleton.spine;
    if (!from || !Array.isArray(data.bones)) {
        return { status: 'skipped', from: '', notes: ['không phải file spine JSON'] };
    }
    const v = parseVersion(from);
    if (!v) return { status: 'unsupported', from, notes: ['không đọc được version'] };
    if (v.major > 4 || (v.major === 4 && v.minor >= 2)) {
        return { status: 'skipped', from, notes: ['đã là ' + from] };
    }
    if (v.major < 4) {
        return { status: 'unsupported', from, notes: ['spine 3.x: cần mở bằng Spine Editor rồi export lại 4.2'] };
    }

    // 1. bone transform -> inherit
    let inheritCount = 0;
    for (const bone of data.bones) {
        if (Object.prototype.hasOwnProperty.call(bone, 'transform')) {
            const mode = bone.transform;
            delete bone.transform;
            if (mode && mode !== 'normal') bone.inherit = mode;
            inheritCount++;
        }
    }
    if (inheritCount) notes.push(inheritCount + ' bone: transform -> inherit');

    // 2. deform timelines -> attachments.<skin>.<slot>.<att>.deform
    let deformCount = 0;
    const anims = data.animations || {};
    for (const animName of Object.keys(anims)) {
        const anim = anims[animName];
        if (!anim || !anim.deform) continue;
        const attachments = anim.attachments || (anim.attachments = {});
        for (const skin of Object.keys(anim.deform)) {
            const slots = anim.deform[skin];
            const outSkin = attachments[skin] || (attachments[skin] = {});
            for (const slot of Object.keys(slots)) {
                const atts = slots[slot];
                const outSlot = outSkin[slot] || (outSkin[slot] = {});
                for (const att of Object.keys(atts)) {
                    const outAtt = outSlot[att] || (outSlot[att] = {});
                    outAtt.deform = atts[att];
                    deformCount++;
                }
            }
        }
        delete anim.deform;
    }
    if (deformCount) notes.push(deformCount + ' deform timeline -> attachments');

    data.skeleton.spine = target;
    return { status: 'converted', from, notes };
}

/** Keeps the file's indent style, line endings and BOM. */
function detectFormat(text) {
    const bom = text.charCodeAt(0) === 0xfeff;
    const body = bom ? text.slice(1) : text;
    const eol = body.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
    let indent = 0;
    const m = /\n([ \t]+)\S/.exec(body);
    if (m) indent = m[1][0] === '\t' ? '\t' : m[1].length;
    const trailingNewline = /\r?\n$/.test(body);
    return { bom, eol, indent, trailingNewline, body };
}

/**
 * Converts raw JSON text.
 * @returns {{status, from, notes, text?:string}} text is set only when status === 'converted'
 */
function upgradeSpineText(text, target = DEFAULT_TARGET) {
    if (!looksLikeSpineText(text)) return { status: 'skipped', from: '', notes: ['không phải file spine JSON'] };
    const fmt = detectFormat(text);
    let data;
    try {
        data = JSON.parse(fmt.body);
    } catch (e) {
        return { status: 'unsupported', from: '', notes: ['JSON lỗi: ' + e.message] };
    }
    const result = upgradeSpineData(data, target);
    if (result.status !== 'converted') return result;
    let out = JSON.stringify(data, null, fmt.indent || undefined);
    if (fmt.eol !== '\n') out = out.replace(/\n/g, fmt.eol);
    if (fmt.trailingNewline) out += fmt.eol;
    if (fmt.bom) out = '﻿' + out;
    return Object.assign(result, { text: out });
}

module.exports = { DEFAULT_TARGET, parseVersion, looksLikeSpineText, upgradeSpineData, upgradeSpineText };

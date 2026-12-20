/**
 * =============================================================================
 * Модуль: vpr.js
 * Описание: Единый контроллер Генератора ВПР для расширения «МЭШ Помогатор».
 * Архитектура (3 режима в одном файле):
 *   1. Контентный скрипт МЭШ и Моя Школа (school.mos.ru / authedu.mosreg.ru):
 *      Отслеживает раздел /teacher/study-process/home-tasks и внедряет кнопку
 *      «🖨️ Генератор ВПР по информатике» в верхнюю панель <aside>.
 *   2. Вкладка Генератора (vpr.html):
 *      Динамически сканирует каталог /scripts/VPRGenerator/Предметы/<Предмет>/<Класс>,
 *      загружает метаданные заданий (task_*.py --meta) через песочницу Brython,
 *      генерирует индивидуальные варианты (--generate) и открывает вкладку редактора.
 *   3. Вкладка Редактора А4 (vpr.html?mode=editor):
 *      Формирует альбомные листы А4 (297×210 мм), позволяет точечно перегенерировать
 *      любое задание по клику на его кружок номера, генерирует ключи и вызывает печать.
 * =============================================================================
 */

(() => {
    const $ = id => document.getElementById(id);
    const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
    const pad2 = n => String(n).padStart(2, '0');
    const isExtPage = location.protocol === 'chrome-extension:' && !!$('generatorView');
    const isEditorMode = isExtPage && new URLSearchParams(location.search).get('mode') === 'editor';

    // =========================================================================
    // РЕЖИМ 1: КОНТЕНТНЫЙ СКРИПТ НА СТРАНИЦЕ МЭШ (ВНЕДРЕНИЕ КНОПКИ В ASIDE)
    // =========================================================================
    if (!isExtPage) {
        const TARGET_PATH = '/teacher/study-process/home-tasks';
        const BTN_ID = 'mesh-vpr-generator-btn';

        function injectVprButton() {
            const isHomeTasksList = location.pathname.includes(TARGET_PATH)
                && !/^\/teacher\/study-process\/home-tasks\/\d+/.test(location.pathname);
            if (!isHomeTasksList) {
                $(BTN_ID)?.remove();
                return;
            }
            const schoolBtn = document.querySelector('button[data-test-component="schoolButtonChoice"]');
            const aside = document.querySelector('aside.rUlQ9EWlNWIMbbZh.Et14spNe2tEZiyY3')
                       || schoolBtn?.closest('aside')
                       || [...document.querySelectorAll('aside')].find(el => !el.closest('.mshhlpr-modal-overlay') && !/mshhlpr/i.test(el.className));
            if (!aside || $(BTN_ID)) return;

            const btn = document.createElement('button');
            btn.id = BTN_ID;
            btn.type = 'button';
            btn.className = 'mshhlpr-universal-toggle-btn mshhlpr-compact-toggle';
            btn.style.cssText = 'margin-right:8px!important;flex-shrink:0!important;cursor:pointer!important;position:relative!important;z-index:100!important;';
            btn.innerHTML = `<span class="mshhlpr-universal-toggle-text">🖨️ Генератор ВПР по информатике</span>`;

            btn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                const url = chrome.runtime.getURL('scripts/VPRGenerator/vpr.html');
                try {
                    chrome.runtime.sendMessage({ action: 'openVprGenerator' }, (res) => {
                        if (chrome.runtime.lastError || !res) window.open(url, '_blank');
                    });
                } catch { window.open(url, '_blank'); }
            };

            aside.prepend(btn);
        }

        let obsStarted = false;
        window.initVprGenerator = function () {
            if (obsStarted) return;
            obsStarted = true;
            let scheduled = false;
            new MutationObserver(() => {
                if (!scheduled) {
                    scheduled = true;
                    requestAnimationFrame(() => { injectVprButton(); scheduled = false; });
                }
            }).observe(document.body, { childList: true, subtree: true });
            injectVprButton();
        };

        chrome.storage.local.get(['extensionEnabled'], r => {
            if (r.extensionEnabled !== false) window.initVprGenerator();
        });
        return;
    }

    // =========================================================================
    // ОБЩИЙ МОСТ К PYTHON SANDBOX И ФАЙЛОВОЙ СИСТЕМЕ (ДЛЯ ГЕНЕРАТОРА И РЕДАКТОРА)
    // =========================================================================
    const BASE_SUBJECTS_PATH = 'scripts/VPRGenerator/Предметы';
    const pyCodeCache = new Map(), metaCache = new Map(), pendingReqs = new Map();
    let subjectsRootEntry = null, reqCounter = 0, sandboxReady = false, sandboxReadyPromise = null;

    window.addEventListener('message', (e) => {
        if (!e.data) return;
        if (e.data.type === 'PY_SANDBOX_READY') { sandboxReady = true; return; }
        if (e.data.type === 'PY_RESULT') {
            const resolve = pendingReqs.get(e.data.reqId);
            if (resolve) { pendingReqs.delete(e.data.reqId); resolve(e.data); }
        }
    });

    const ensureSandboxReady = () => sandboxReady ? Promise.resolve() : (sandboxReadyPromise ||= new Promise(resolve => {
        const frame = $('pythonSandboxFrame');
        if (frame && !frame.getAttribute('src')) frame.src = frame.dataset.src || 'pythonSandbox.html';
        const timer = setInterval(() => {
            if (sandboxReady) { clearInterval(timer); resolve(); return; }
            $('pythonSandboxFrame')?.contentWindow?.postMessage({ type: 'PY_PING' }, '*');
        }, 40);
    }));

    async function runPythonCode(code, arg) {
        await ensureSandboxReady();
        return new Promise((resolve, reject) => {
            const win = $('pythonSandboxFrame')?.contentWindow;
            if (!win) return reject(new Error('Песочница Python не найдена'));
            const reqId = ++reqCounter;
            pendingReqs.set(reqId, r => r.ok ? resolve(r.stdout) : reject(new Error(r.error || 'Ошибка Python')));
            win.postMessage({ type: 'PY_EXEC', reqId, code, arg }, '*');
        });
    }

    async function runPythonBatch(code, arg, count, perVariant = 1) {
        if (count <= 1) {
            try { return [JSON.parse(await runPythonCode(code, arg))]; } catch { return [null]; }
        }
        await ensureSandboxReady();
        return new Promise((resolve, reject) => {
            const win = $('pythonSandboxFrame')?.contentWindow;
            if (!win) return reject(new Error('Песочница Python не найдена'));
            const reqId = ++reqCounter;
            pendingReqs.set(reqId, r => r.ok ? resolve(r.items || []) : reject(new Error(r.error || 'Ошибка Python')));
            win.postMessage({ type: 'PY_EXEC_BATCH', reqId, code, arg, count, perVariant }, '*');
        });
    }

    const getPackageRoot = () => new Promise((res, rej) => chrome?.runtime?.getPackageDirectoryEntry ? chrome.runtime.getPackageDirectoryEntry(res) : rej(new Error('API недоступно')));
    const getSubDir = (parent, path) => new Promise((res, rej) => parent.getDirectory(path, { create: false }, res, rej));
    const readFileText = (entry) => new Promise((res, rej) => entry.file(f => {
        const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsText(f, 'utf-8');
    }, rej));
    const readAllEntries = (dir) => new Promise((res, rej) => {
        const reader = dir.createReader(), all = [];
        const next = () => reader.readEntries(b => b.length ? (all.push(...b), next()) : res(all), rej);
        next();
    });

    async function getTaskCodeByKey(key) {
        if (pyCodeCache.has(key)) return pyCodeCache.get(key);
        const root = await getPackageRoot();
        const fileEntry = await new Promise((res, rej) => root.getFile(`${BASE_SUBJECTS_PATH}/${key}`, { create: false }, res, rej));
        const code = await readFileText(fileEntry);
        pyCodeCache.set(key, code);
        return code;
    }

    // =========================================================================
    // КАСТОМНЫЙ ГОРИЗОНТАЛЬНЫЙ КОД-ПОЛОСКА (6-БИТНЫЙ КОДЕК + CRC-16 + SVG)
    // =========================================================================
    const VPRBarcode = (() => {
        const ALPHABET = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя0123456789 -.,()/_№:«»"\'+&=';
        const SHIFT_UPPER = 60, RAW_BYTE = 61, SEP = 63;
        const utf8Enc = new TextEncoder(), utf8Dec = new TextDecoder('utf-8', { fatal: false });

        const pushBits = (arr, val, len) => { for (let i = len - 1; i >= 0; i--) arr.push((val >> i) & 1); };

        function encodeStringBits(bits, str) {
            for (const ch of String(str || '')) {
                const low = ch.toLowerCase(), idx = ALPHABET.indexOf(low);
                if (idx !== -1) {
                    if (ch !== low && ch === low.toUpperCase()) pushBits(bits, SHIFT_UPPER, 6);
                    pushBits(bits, idx, 6);
                } else {
                    for (const b of utf8Enc.encode(ch)) { pushBits(bits, RAW_BYTE, 6); pushBits(bits, b, 8); }
                }
            }
        }

        function bitsToBytes(bits) {
            while (bits.length % 8) bits.push(0);
            const out = [];
            for (let i = 0; i < bits.length; i += 8) {
                let b = 0;
                for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
                out.push(b);
            }
            return out;
        }

        const bytesToBits = (bytes) => {
            const bits = [];
            for (const byte of bytes) pushBits(bits, byte, 8);
            return bits;
        };

        function makeBitReader(bits) {
            let pos = 0;
            const readBits = (n) => {
                if (pos + n > bits.length) return null;
                let v = 0;
                for (let i = 0; i < n; i++) v = (v << 1) | bits[pos++];
                return v;
            };
            const readString = () => {
                let out = '', upper = false, rawBuf = [];
                const flushRaw = () => { if (rawBuf.length) { out += utf8Dec.decode(new Uint8Array(rawBuf)); rawBuf = []; } };
                while (pos + 6 <= bits.length) {
                    const sym = readBits(6);
                    if (sym === SEP) { flushRaw(); return out; }
                    if (sym === SHIFT_UPPER) { flushRaw(); upper = true; continue; }
                    if (sym === RAW_BYTE) {
                        const b = readBits(8);
                        if (b === null) break;
                        rawBuf.push(b); upper = false; continue;
                    }
                    flushRaw();
                    if (sym < ALPHABET.length) { const c = ALPHABET[sym]; out += upper ? c.toUpperCase() : c; }
                    upper = false;
                }
                flushRaw();
                return out;
            };
            return { readBits, readString };
        }

        const maskAnswersBytes = (arr, vNum, cnt) => {
            let s = ((vNum & 0xFF) * 73 + (cnt & 0xFF) * 37 + 0x5A) & 0xFF;
            return arr.map(b => (s = (s * 141 + 19) & 0xFF, b ^ s));
        };

        function crc16(bytes) {
            let crc = 0xFFFF;
            for (const b of bytes) {
                crc ^= b << 8;
                for (let i = 0; i < 8; i++) crc = ((crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1)) & 0xFFFF;
            }
            return crc;
        }

        function wrapFrame(body) {
            const b = body.length > 250 ? body.slice(0, 250) : body;
            const p = [b.length, ...b], crc = crc16(p);
            return new Uint8Array([0xEB, 0x90, ...p, (crc >> 8) & 0xFF, crc & 0xFF]);
        }

        const clampInt = (v, min, max, fb) => (Number.isFinite(v) && v >= min && v <= max) ? v : fb;

        function buildFrame({ className, dateStr, timeStr, variantNum, pageNum, flags = 0, student }) {
            const now = new Date();
            const d = String(dateStr || '').split('.').map(s => parseInt(s, 10));
            const t = String(timeStr || '').split(/[.:]/).map(s => parseInt(s, 10));
            const bits = [];
            pushBits(bits, 1, 4);
            pushBits(bits, Math.max(0, Math.min(3, pageNum || 0)), 2);
            pushBits(bits, (flags || 0) & 3, 2);
            pushBits(bits, clampInt(d[0], 1, 31, now.getDate()), 5);
            pushBits(bits, clampInt(d[1], 1, 12, now.getMonth() + 1), 4);
            pushBits(bits, Math.max(0, Math.min(127, clampInt(d[2], 2025, 2152, now.getFullYear()) - 2025)), 7);
            pushBits(bits, clampInt(t[0], 0, 23, now.getHours()), 5);
            pushBits(bits, clampInt(t[1], 0, 59, now.getMinutes()), 6);
            pushBits(bits, Math.max(1, Math.min(255, variantNum)), 8);
            encodeStringBits(bits, className); pushBits(bits, SEP, 6);
            encodeStringBits(bits, student); pushBits(bits, SEP, 6);
            return wrapFrame(bitsToBytes(bits));
        }

        function buildAnswersFrame({ variantNum, tasks }) {
            const list = Array.isArray(tasks) ? tasks.slice(0, 63) : [];
            const vNum = Math.max(1, Math.min(255, variantNum || 1)), count = list.length, bits = [];
            for (const t of list) {
                pushBits(bits, t.pageSide ? 1 : 0, 1);
                pushBits(bits, Math.max(0, Math.min(127, Math.round(t.y7 || 0))), 7);
                encodeStringBits(bits, String(t.answer ?? ''));
                pushBits(bits, SEP, 6);
            }
            const rest = bitsToBytes(bits).slice(0, 247);
            return wrapFrame([0x20, vNum, count, ...maskAnswersBytes(rest, vNum, count)]);
        }

        function decodeFrameBytes(bytes) {
            if (!bytes || bytes.length < 6 || bytes[0] !== 0xEB || bytes[1] !== 0x90) return null;
            const len = bytes[2];
            if (!len || len > 250 || bytes.length < 5 + len) return null;
            if (crc16(bytes.slice(2, 3 + len)) !== ((bytes[3 + len] << 8) | bytes[4 + len])) return null;

            const body = bytes.slice(3, 3 + len), version = body[0] >> 4;
            if (version === 1) {
                const { readBits, readString } = makeBitReader(bytesToBits(body));
                readBits(4);
                const pageNum = readBits(2), flags = readBits(2);
                const dd = readBits(5), mm = readBits(4), yyyy = 2025 + readBits(7);
                const hh = readBits(5), min = readBits(6), variantNum = readBits(8);
                if (variantNum === null) return null;
                return { kind: 'main', version: 1, pageNum, flags, dateStr: `${pad2(dd)}.${pad2(mm)}.${yyyy}`, timeStr: `${pad2(hh)}.${pad2(min)}`, variantNum, className: readString(), student: readString() };
            }
            if (version === 2 && body.length >= 3) {
                const vNum = body[1], count = body[2];
                const { readBits, readString } = makeBitReader(bytesToBits(maskAnswersBytes(Array.from(body.slice(3)), vNum, count)));
                const tasks = [];
                for (let i = 0; i < count; i++) {
                    const pageSide = readBits(1), y7 = readBits(7);
                    if (pageSide === null || y7 === null) break;
                    tasks.push({ num: i + 1, pageSide, y7, answer: readString() });
                }
                return { kind: 'answers', version: 2, variantNum: vNum, tasks };
            }
            return null;
        }

        function calcCols(frame, colWidthPx, { minModuleMm = 0.46, minCopies = 2 } = {}) {
            const widthMm = Math.max(40, ((colWidthPx > 50 ? colWidthPx : 510) / 3.7795275591) - 5);
            const minCols = Math.ceil((frame.length * minCopies * 8) / 4);
            let cols = Math.floor(widthMm / 0.60);
            if (cols < minCols) cols = Math.min(Math.floor(widthMm / minModuleMm), Math.max(cols, minCols));
            if (cols % 2) cols--;
            return Math.max(2, cols);
        }

        function renderSvgFromFrame(frame, colWidthPx, opts) {
            const cols = calcCols(frame, colWidthPx, opts);
            let pathD = '';
            for (let c = 0; c < cols; c++) {
                if (c % 2 === 0) pathD += `M${c} 0h1v1h-1z`;
                const bitBase = c * 4;
                for (let r = 0; r < 4; r++) {
                    const gBit = bitBase + r;
                    if ((frame[Math.floor(gBit / 8) % frame.length] >> (7 - (gBit % 8))) & 1) pathD += `M${c} ${r + 2}h1v1h-1z`;
                }
            }
            return `<svg class="variant-barcode-svg" viewBox="0 0 ${cols} 8" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg"><rect width="${cols}" height="8" fill="#fff"/><path d="${pathD}" fill="#000"/><rect y="7" width="${cols}" height="1" fill="#000"/></svg>`;
        }

        let sharedCanvas = null, sharedCtx = null;
        const imgCache = new Map();
        function renderImgFromFrame(frame, colWidthPx, opts) {
            if (typeof document === 'undefined') return renderSvgFromFrame(frame, colWidthPx, opts);
            const cols = calcCols(frame, colWidthPx, opts), sc = 4;
            const cacheKey = `${cols}:${frame.join(',')}`;
            if (imgCache.has(cacheKey)) return imgCache.get(cacheKey);
            if (!sharedCanvas) {
                sharedCanvas = document.createElement('canvas');
                sharedCtx = sharedCanvas.getContext('2d', { alpha: false });
            }
            const cw = cols * sc, ch = 8 * sc;
            if (sharedCanvas.width !== cw || sharedCanvas.height !== ch) { sharedCanvas.width = cw; sharedCanvas.height = ch; }
            sharedCtx.fillStyle = '#fff';
            sharedCtx.fillRect(0, 0, cw, ch);
            sharedCtx.fillStyle = '#000';
            sharedCtx.fillRect(0, 7 * sc, cw, sc);
            for (let c = 0; c < cols; c++) {
                if (c % 2 === 0) sharedCtx.fillRect(c * sc, 0, sc, sc);
                const bitBase = c * 4;
                for (let r = 0; r < 4; r++) {
                    const gBit = bitBase + r;
                    if ((frame[Math.floor(gBit / 8) % frame.length] >> (7 - (gBit % 8))) & 1) {
                        sharedCtx.fillRect(c * sc, (r + 2) * sc, sc, sc);
                    }
                }
            }
            const tag = `<img class="variant-barcode-svg" src="${sharedCanvas.toDataURL('image/png')}" alt="">`;
            if (imgCache.size > 500) imgCache.clear();
            imgCache.set(cacheKey, tag);
            return tag;
        }

        return {
            renderSvg: (d, w) => renderSvgFromFrame(buildFrame(d), w, { minModuleMm: 0.46, minCopies: 2 }),
            renderAnswersSvg: (d, w) => renderSvgFromFrame(buildAnswersFrame(d), w, { minModuleMm: 0.36, minCopies: 2 }),
            renderImg: (d, w) => renderImgFromFrame(buildFrame(d), w, { minModuleMm: 0.46, minCopies: 2 }),
            renderAnswersImg: (d, w) => renderImgFromFrame(buildAnswersFrame(d), w, { minModuleMm: 0.36, minCopies: 2 }),
            buildFrame, buildAnswersFrame, calcCols,
            decodeFrameBytes, crc16, ALPHABET
        };
    })();
    window.VPRBarcode = VPRBarcode;
    window.VPRUtils = { esc, pad2 };

    const rulesLoadCache = new Map();
    window.VPRScanRulesLoader = {
        async loadForSubject(subject) {
            if (!subject) return null;
            if (window.VPRScanRules?.[subject]) return window.VPRScanRules[subject];
            if (rulesLoadCache.has(subject)) return rulesLoadCache.get(subject);
            const p = (async () => {
                const rel = `${BASE_SUBJECTS_PATH}/${subject}/scanRules.js`;
                const url = chrome?.runtime?.getURL ? chrome.runtime.getURL(rel) : rel;
                try {
                    const resp = await fetch(url);
                    if (!resp.ok) return null;
                } catch { return null; }
                await new Promise((res, rej) => {
                    const s = document.createElement('script');
                    s.src = url;
                    s.onload = res;
                    s.onerror = () => rej(new Error(`Ошибка загрузки ${rel}`));
                    document.head.appendChild(s);
                });
                return window.VPRScanRules?.[subject] || null;
            })().catch(() => null);
            rulesLoadCache.set(subject, p);
            return p;
        },
        async getClassRules(subject, gradeFolder) {
            const subjRules = await this.loadForSubject(subject);
            return subjRules?.classes?.[gradeFolder] || null;
        }
    };

    // =========================================================================
    // РЕЖИМ 3: ВКЛАДКА РЕДАКТОРА ЛИСТОВ А4 И ПЕЧАТИ (vpr.html?mode=editor)
    // =========================================================================
    if (isEditorMode) {
        document.body.classList.add('mode-editor');

        let DATA = null;
        let rebuildSeq = 0;
        const CIRCLED = ["①","②","③","④","⑤","⑥","⑦","⑧","⑨","⑩","⑪","⑫","⑬","⑭","⑮","⑯","⑰","⑱","⑲","⑳","㉑","㉒","㉓","㉔","㉕","㉖","㉗","㉘","㉙","㉚"];
        const isBlankMode = () => Boolean(DATA?.useOgeBlank);

        const applyZoom = () => {
            const val = $('zoomSelect').value;
            const scale = val === 'fit'
                ? Math.min(1.0, Math.max(0.4, (window.innerWidth - 60) / ((297 / 25.4) * 96)))
                : parseFloat(val);
            document.documentElement.style.setProperty('--zoom-scale', scale);
        };

        const buildTableHtml = (t) => {
            const tbl = t.table || t.code_table || (Array.isArray(t.answer_table) ? {
                headers: t.answer_table, rows: [t.answer_table.map(() => '&nbsp;')]
            } : null);
            if (!tbl || !Array.isArray(tbl.headers)) return '';
            return `<table class="answer-grid"><tr>${tbl.headers.map(h => `<td>${h}</td>`).join('')}</tr>` +
                (tbl.rows || []).map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('') + `</table>`;
        };

        const renderTaskHtml = (t, idx, vIdx) => {
            const blankMode = isBlankMode();
            const lines = String(t.task || '').split('\n').map(s => s.trim()).filter(Boolean);
            const [title = '', ...body] = lines;
            const rawTbl = buildTableHtml(t);
            const isAnsTbl = Array.isArray(t.answer_table) || ((t.table || t.code_table)?.rows || []).some(r => r.some(c => !String(c ?? '').replace(/&nbsp;/g, '').trim()));
            const tbl = (blankMode && isAnsTbl) ? '' : rawTbl;
            const ansLineHtml = blankMode ? '' : `<div class="answer-line">Ответ: ___________</div>`;
            const inlineAnsHtml = blankMode ? '' : `<span class="inline-answer">Ответ: ___________</span>`;
            const blockAnsHtml = blankMode ? '' : `<div class="inline-answer">Ответ: ___________</div>`;
            let h = `<div class="task-block"><div class="task-title"><span class="task-circle" contenteditable="false" data-v="${vIdx}" data-t="${idx}" title="Нажмите, чтобы перегенерировать это задание"><span class="tc-num">${CIRCLED[idx] || `${idx + 1}.`}</span><span class="tc-icon">🔄</span></span><span>${title}</span></div><div class="task-body">`;
            if (tbl) {
                if (!body.length) h += `<div class="task-line-with-table">${tbl}</div>`;
                else {
                    body.slice(0, -1).forEach(l => { h += `<div class="task-line">${l}</div>`; });
                    h += `<div class="task-line-with-table"><span class="task-line-text">${body[body.length - 1]}</span>${tbl}</div>`;
                }
                if (!isAnsTbl) h += ansLineHtml;
            } else if (Array.isArray(t.variants) && t.variants.length) {
                body.forEach(l => { h += `<div class="task-line">${l}</div>`; });
                const isInline = t.variant_style === 'inline' || (t.variant_style !== 'block' && t.variants.every(v => String(v).length < 25 && !String(v).includes('\\')));
                if (isInline) {
                    h += `<div class="variants-inline-flow">${t.variants.map((v, i) => `<span class="variant-chip"><strong>${i + 1})</strong> ${v}</span>`).join('')}${inlineAnsHtml}</div>`;
                } else {
                    t.variants.forEach((v, i) => {
                        h += (i === t.variants.length - 1 && !blankMode)
                            ? `<div class="task-line last-variant-row"><div><strong>${i + 1})</strong> ${v}</div>${blockAnsHtml}</div>`
                            : `<div class="task-line"><strong>${i + 1})</strong> ${v}</div>`;
                    });
                }
            } else {
                body.forEach(l => { h += `<div class="task-line">${l}</div>`; });
                h += ansLineHtml;
            }
            return h + `</div></div>`;
        };

        const fillColumn = (col, tasks, vIdx) => {
            const maxH = col.clientHeight;
            col.insertAdjacentHTML('beforeend', tasks.map((t, idx) => renderTaskHtml(t, idx, vIdx)).join(''));
            if (col.scrollHeight <= maxH + 1) return [];

            const overflow = [];
            for (let idx = tasks.length - 1; idx >= 0; idx--) {
                if (col.scrollHeight <= maxH + 1) break;
                const last = col.lastElementChild;
                if (!last || !last.classList.contains('task-block')) break;
                last.remove();
                overflow.unshift({ task: tasks[idx], idx });
            }
            return overflow;
        };

        const createSheet = (host, label, cls = '') => {
            const c = document.createElement('div');
            c.className = 'sheet-container';
            c.innerHTML = `<div class="sheet-label">${label}</div><div class="page ${cls}" contenteditable="true" spellcheck="false"><div class="overflow-badge"></div></div>`;
            host.appendChild(c);
            return c.querySelector('.page');
        };

        const headerHtml = (num, student, cls, short = false, includeBarcode = false, hideAnswersBar = false) => {
            if (!includeBarcode) {
                return short
                    ? `<div class="variant-header-box no-barcode" contenteditable="false"><div class="variant-header"><div class="variant-left">Вариант ${num}</div></div></div>`
                    : `<div class="variant-header-box no-barcode" contenteditable="false"><div class="variant-header"><div class="variant-left">Вариант ${num}</div><div class="variant-right"><span class="variant-student">${student}</span><span class="variant-class">Класс: ${cls}</span></div></div></div>`;
            }
            const ansBar = hideAnswersBar ? '' : `<div class="variant-barcode-wrap variant-barcode-answers"><svg class="variant-barcode-svg" viewBox="0 0 10 8" preserveAspectRatio="none"></svg></div>`;
            return short
                ? `<div class="variant-header-box" contenteditable="false"><div class="variant-header"><div class="variant-left">Вариант ${num}</div></div><div class="variant-barcode-wrap variant-barcode-main"></div></div>`
                : `<div class="variant-header-box" contenteditable="false"><div class="variant-header"><div class="variant-left">Вариант ${num}</div><div class="variant-right"><span class="variant-student">${student}</span><span class="variant-class">Класс: ${cls}</span></div></div><div class="variant-barcode-wrap variant-barcode-main"></div>${ansBar}</div>`;
        };

        const renderHeaderBarcode = (col, v, vIdx, pageNum, colW) => {
            const wrap = col.querySelector('.variant-barcode-main');
            if (!wrap) return;
            wrap.innerHTML = VPRBarcode.renderImg({
                className: DATA.className || '',
                dateStr: DATA.dateStr || '',
                timeStr: DATA.timeStr || '',
                variantNum: vIdx + 1,
                pageNum,
                flags: isBlankMode() ? 1 : 0,
                student: v.student || ''
            }, colW || col.clientWidth);
        };

        const renderAnswersBarcode = (frontCol, backCol, v, vIdx, pageH, colW) => {
            const wrap = frontCol?.querySelector('.variant-barcode-answers');
            if (!wrap || !pageH) return;

            const measureSide = (col, pageSide) => {
                if (!col) return [];
                const hdr = col.querySelector('.variant-header-box');
                const hdrBottom = hdr ? (hdr.offsetTop + hdr.offsetHeight) : 0;
                const list = [];
                col.querySelectorAll('.task-block').forEach(el => {
                    const tIdx = Number(el.querySelector('.task-circle')?.dataset.t);
                    if (!Number.isFinite(tIdx)) return;
                    const rel = Math.max(0, Math.min(1, (el.offsetTop - hdrBottom) / pageH));
                    list.push({
                        tIdx,
                        pageSide,
                        y7: Math.round(rel * 127),
                        answer: v.tasks?.[tIdx]?.answer ?? ''
                    });
                });
                return list;
            };

            const measured = [...measureSide(frontCol, 0), ...measureSide(backCol, 1)]
                .sort((a, b) => a.tIdx - b.tIdx);

            wrap.innerHTML = VPRBarcode.renderAnswersImg({
                variantNum: vIdx + 1,
                tasks: measured
            }, colW || frontCol.clientWidth);
        };

        const fitVariantHeader = headerEl => {
            const studentEl = headerEl?.querySelector('.variant-student'), leftEl = headerEl?.querySelector('.variant-left'), classEl = headerEl?.querySelector('.variant-class');
            if (!studentEl || !leftEl || !classEl) return;
            studentEl.style.fontSize = '';
            const availW = headerEl.clientWidth - leftEl.offsetWidth - classEl.offsetWidth - 24;
            if (availW <= 30 || studentEl.offsetWidth <= availW) return;
            let scale = Math.max(0.45, Math.min(0.98, (availW / studentEl.offsetWidth) * 0.98));
            do { studentEl.style.fontSize = `${scale.toFixed(3)}em`; scale -= 0.02; } while (studentEl.offsetWidth > availW && scale >= 0.45);
        };

        const checkOverflows = () => {
            let overflowCount = 0, maxExMm = 0, firstOverflowSheet = null;
            document.querySelectorAll('.page:not(.keys-card)').forEach(p => {
                const badge = p.querySelector('.overflow-badge');
                if (!badge) return;
                const ex = Math.max(0, ...[...p.querySelectorAll('.column-block')].map(c => c.scrollHeight - c.clientHeight));
                const isOver = ex > 2;
                badge.style.display = isOver ? 'block' : 'none';
                if (isOver) {
                    const mm = Math.max(1, Math.round((ex / 96) * 25.4));
                    badge.innerText = `⚠️ Не влезает: +${mm} мм — уменьшите кегль или включите двустороннюю печать!`;
                    overflowCount++;
                    maxExMm = Math.max(maxExMm, mm);
                    firstOverflowSheet ||= p.closest('.sheet-container');
                }
            });
            const topWarn = $('toolbarOverflowWarn');
            if (topWarn) {
                topWarn.style.display = overflowCount > 0 ? 'inline-flex' : 'none';
                if (overflowCount > 0) {
                    topWarn.innerText = `⚠️ Не влезает (${overflowCount} л., до +${maxExMm} мм)`;
                    topWarn.title = 'Нажмите, чтобы перейти к проблемному листу';
                    topWarn.onclick = () => firstOverflowSheet?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                } else topWarn.onclick = null;
            }
        };

        const rebuildPages = async () => {
            if (!DATA) return;
            const mySeq = ++rebuildSeq;
            const prevScrollX = window.scrollX, prevScrollY = window.scrollY;
            const rootStyle = document.documentElement.style;
            rootStyle.setProperty('--font-family', $('fontFamilySelect').value);
            rootStyle.setProperty('--font-size', $('fontSizeSelect').value);
            rootStyle.setProperty('--page-padding', $('marginsSelect').value);

            const vp = $('viewportArea');
            const blankMode = isBlankMode();
            const blankRules = blankMode
                ? await window.VPRScanRulesLoader.getClassRules(DATA.subject || 'Информатика', DATA.gradeFolder || '9 класс')
                : null;
            if (mySeq !== rebuildSeq) return;

            const stage = document.createElement('div');
            stage.style.cssText = 'position:fixed;left:-99999px;top:0;visibility:hidden;pointer-events:none;--zoom-scale:1;';
            document.body.appendChild(stage);
            const frag = document.createDocumentFragment();

            const isTwoCol = $('twoColumnsCheckbox').checked, isDuplex = $('duplexCheckbox').checked;
            const includeBarcode = blankMode ? true : Boolean($('editorBarcodeToggle')?.checked);
            const step = isTwoCol ? 2 : 1, modeCls = isTwoCol ? 'two-columns-mode' : 'one-column-mode';
            let sheetNum = 1, cachedColW = 0, cachedPageH = 0;

            for (let i = 0; i < DATA.variants.length; i += step) {
                const pair = DATA.variants.slice(i, i + step), cur = sheetNum++;
                const desc = isTwoCol ? `Вар. ${i + 1}${pair[1] ? ' и ' + (i + 2) : ''}` : `Вариант ${i + 1}`;
                const front = createSheet(stage, isDuplex ? `📄 Лист ${cur} (ЛИЦО • ${desc})` : `📄 Лист ${cur} (${desc})`, modeCls);
                const overflows = [], frontCols = [], backCols = [];

                for (let s = 0; s < step; s++) {
                    const col = document.createElement('div');
                    col.className = 'column-block';
                    front.appendChild(col);
                    frontCols[s] = col;
                    if (!cachedColW) cachedColW = col.clientWidth;
                    const v = pair[s], vIdx = i + s;
                    if (!v) { overflows.push([]); continue; }
                    col.innerHTML = headerHtml(vIdx + 1, v.student, DATA.className, false, includeBarcode, blankMode);
                    fitVariantHeader(col.querySelector('.variant-header'));
                    if (includeBarcode) renderHeaderBarcode(col, v, vIdx, isDuplex ? 1 : 0, cachedColW);
                    if (isDuplex) overflows.push(fillColumn(col, v.tasks, vIdx));
                    else col.insertAdjacentHTML('beforeend', v.tasks.map((t, idx) => renderTaskHtml(t, idx, vIdx)).join(''));
                }

                let back = null;
                if (isDuplex) {
                    const backOrder = isTwoCol ? [1, 0] : [0];
                    const backDesc = isTwoCol ? `Вар. ${pair[1] ? i + 2 : '—'} слева, Вар. ${i + 1} справа` : `Вариант ${i + 1}`;
                    back = createSheet(stage, `📄 Лист ${cur} (ОБОРОТ • ${backDesc})`, modeCls);
                    backOrder.forEach(s => {
                        const col = document.createElement('div');
                        col.className = 'column-block';
                        back.appendChild(col);
                        backCols[s] = col;
                        if (pair[s]) {
                            const vIdx = i + s;
                            col.innerHTML = headerHtml(vIdx + 1, null, null, true, includeBarcode, blankMode);
                            if (includeBarcode) renderHeaderBarcode(col, pair[s], vIdx, 2, cachedColW);
                            col.insertAdjacentHTML('beforeend', overflows[s].map(x => renderTaskHtml(x.task, x.idx, vIdx)).join(''));
                        }
                    });
                }

                if (!cachedPageH) cachedPageH = front.clientHeight || 793.7;
                if (includeBarcode && !blankMode) {
                    for (let s = 0; s < step; s++) {
                        if (pair[s]) renderAnswersBarcode(frontCols[s], backCols[s] || null, pair[s], i + s, cachedPageH, cachedColW);
                    }
                }

                frag.appendChild(front.closest('.sheet-container'));
                if (back) frag.appendChild(back.closest('.sheet-container'));
            }

            if (blankMode && blankRules) {
                sheetNum = await blankRules.appendBlankSheetsToFragment(frag, DATA, { isDuplex, startSheetNum: sheetNum });
                if (mySeq !== rebuildSeq) { stage.remove(); return; }
            }

            // Генерация листов с ключами и ответами
            const taskCount = DATA.variants[0]?.tasks.length || 0;
            const ths = Array.from({ length: taskCount }, (_, i) => `<th>№${i + 1}</th>`).join('');
            let idx = 0, part = 1;

            while (idx < DATA.variants.length || idx === 0) {
                const sfx = part > 1 ? ` (Часть ${part})` : '';
                const page = createSheet(stage, `📄 Лист ${sheetNum++} (КЛЮЧИ И ОТВЕТЫ${sfx})`, 'keys-card');
                page.innerHTML = `<h2 style="margin-top:0;border-bottom:2px solid #000;padding-bottom:4px;font-size:1.1em;">КЛЮЧИ И ОТВЕТЫ (Класс: ${DATA.className})${sfx}</h2><table class="keys-table"><thead><tr><th style="width:45px;">Вар.</th><th>Ученик</th>${ths}</tr></thead><tbody></tbody></table>`;
                const tbody = page.querySelector('tbody'), maxH = page.clientHeight;
                let added = 0;

                while (idx < DATA.variants.length) {
                    const v = DATA.variants[idx], tr = document.createElement('tr');
                    tr.innerHTML = `<td>${idx + 1}</td><td>${v.student}</td>` + v.tasks.map(t => `<td><b>${t.answer || '—'}</b></td>`).join('');
                    tbody.appendChild(tr);
                    if (page.scrollHeight > maxH && added > 0) { tbody.removeChild(tr); break; }
                    added++; idx++;
                }
                frag.appendChild(page.closest('.sheet-container'));
                if (!DATA.variants.length) break;
                part++;
            }

            stage.remove();
            vp.replaceChildren(frag);
            checkOverflows();
            applyZoom();
            window.scrollTo(prevScrollX, prevScrollY);
        };

        ['fontFamilySelect', 'fontSizeSelect', 'marginsSelect', 'twoColumnsCheckbox', 'duplexCheckbox'].forEach(id => $(id).addEventListener('change', rebuildPages));
        $('editorBarcodeToggle')?.addEventListener('change', () => {
            if (DATA) {
                DATA.includeBarcode = $('editorBarcodeToggle').checked;
                localStorage.setItem('msh_vpr_editor_data', JSON.stringify(DATA));
            }
            rebuildPages();
        });
        $('zoomSelect').addEventListener('change', applyZoom);
        $('printBtn').addEventListener('click', () => window.print());
        $('viewportArea').addEventListener('input', () => {document.querySelectorAll('.variant-header').forEach(fitVariantHeader);checkOverflows();});

        // Предотвращаем фокус/скролл contenteditable при нажатии на кружок перегенерации
        $('viewportArea').addEventListener('mousedown', (e) => {
            if (e.target.closest('.task-circle')) e.preventDefault();
        });

        // Клик по кружочку номера задания — перегенерация только этого задания
        $('viewportArea').addEventListener('click', async (e) => {
            const circle = e.target.closest('.task-circle');
            if (!circle || circle.classList.contains('is-loading')) return;
            e.preventDefault();
            e.stopPropagation();

            const vIdx = Number(circle.dataset.v), tIdx = Number(circle.dataset.t);
            const curTask = DATA?.variants?.[vIdx]?.tasks?.[tIdx];
            if (!curTask?._key) return;

            circle.classList.add('is-loading');
            try {
                const code = await getTaskCodeByKey(curTask._key);
                const nextTask = JSON.parse(await runPythonCode(code, '--generate'));
                nextTask._key = curTask._key;
                nextTask.taskId = curTask.taskId;
                DATA.variants[vIdx].tasks[tIdx] = nextTask;
                localStorage.setItem('msh_vpr_editor_data', JSON.stringify(DATA));
                await rebuildPages();
            } catch (err) {
                meshToast('Ошибка перегенерации: ' + err.message, 'error');
                circle.classList.remove('is-loading');
            }
        });

        window.addEventListener('resize', () => { if ($('zoomSelect').value === 'fit') applyZoom(); });

        const raw = localStorage.getItem('msh_vpr_editor_data');
        if (raw) {
            DATA = JSON.parse(raw);
            document.title = `${DATA.className}_Варианты ВПР`;
            if ($('editorBarcodeToggle')) {
                $('editorBarcodeToggle').checked = Boolean(DATA.includeBarcode || DATA.useOgeBlank);
                if (DATA.useOgeBlank) {
                    $('editorBarcodeToggle').disabled = true;
                    $('editorBarcodeToggle').title = 'Обязательно для связи с бланками ОГЭ';
                }
            }
            rebuildPages();
        }
        return;
    }

    // =========================================================================
    // РЕЖИМ 2: ВКЛАДКА НАСТРОЙКИ И ГЕНЕРАЦИИ ВАРИАНТОВ (vpr.html)
    // =========================================================================
    async function initCatalog() {
        try {
            const root = await getPackageRoot();
            subjectsRootEntry = await getSubDir(root, BASE_SUBJECTS_PATH);
            const subjects = (await readAllEntries(subjectsRootEntry))
                .filter(e => e.isDirectory && !e.name.startsWith('.'))
                .map(e => e.name)
                .sort((a, b) => a === 'Информатика' ? -1 : b === 'Информатика' ? 1 : a.localeCompare(b, 'ru', { numeric: true }));

            if (!subjects.length) {
                $('tasksContainer').innerHTML = `<em>В папке "${BASE_SUBJECTS_PATH}" нет предметов.</em>`;
                return;
            }
            $('subjectSelector').innerHTML = subjects.map(s => `<option value="${s}">${s}</option>`).join('');
            await onSubjectChange(true);
        } catch (err) {
            $('tasksContainer').innerHTML = `<div style="color:#dc2626;padding:8px;">Не удалось прочитать <b>${BASE_SUBJECTS_PATH}</b>:<br><small>${err.message}</small></div>`;
        }
    }

    async function onSubjectChange(isInitial = false) {
        const subject = $('subjectSelector').value;
        if (!subject || !subjectsRootEntry) return;
        try {
            const classes = (await readAllEntries(await getSubDir(subjectsRootEntry, subject)))
                .filter(e => e.isDirectory && !e.name.startsWith('.'))
                .map(e => e.name)
                .sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
            $('classSelector').innerHTML = classes.map(c => `<option value="${c}">${c}</option>`).join('');
            await onClassChange(isInitial === true);
        } catch {
            $('classSelector').innerHTML = '';
            $('tasksContainer').innerHTML = `<em>В предмете "${subject}" нет папок классов.</em>`;
        }
    }

    let activeClassBlankRules = null;

    function validateOgeBlankSelection() {
        if (!activeClassBlankRules) return { ok: false, reason: 'Для выбранного класса нет правил бланков ОГЭ.' };
        const maxTasks = activeClassBlankRules.maxTasks || 12;
        let total = 0, hasMulti = false;
        document.querySelectorAll('.vpr-task-item').forEach(row => {
            if (!row.querySelector('.task-cb')?.checked) return;
            const qty = Math.max(1, Math.min(50, parseInt(row.querySelector('.vpr-qty-input')?.value, 10) || 1));
            if (qty > 1) hasMulti = true;
            total += qty;
        });
        if (hasMulti) return { ok: false, reason: 'Для печати с бланками нельзя выбирать задания по несколько штук!' };
        if (total < 1) return { ok: false, reason: 'Выберите хотя бы одно задание для бланка!' };
        if (total > maxTasks) return { ok: false, reason: `На бланке ОГЭ помещается максимум ${maxTasks} заданий!` };
        return { ok: true };
    }

    function syncOgeFieldsVisibility() {
        const box = $('ogeBlankFieldsBox');
        if (box) box.style.display = (activeClassBlankRules && $('ogeBlankToggle')?.checked) ? 'grid' : 'none';
    }

    function enforceOgeBlankGuard() {
        const tg = $('ogeBlankToggle');
        if (!tg?.checked) return syncOgeFieldsVisibility();
        const v = validateOgeBlankSelection();
        if (!v.ok) {
            tg.checked = false;
            meshToast(`Режим бланков отключён: ${v.reason}`, 'warning');
        }
        syncOgeFieldsVisibility();
    }

    async function onClassChange(skipClassNameSync = false) {
        const subject = $('subjectSelector').value, folder = $('classSelector').value;
        if (!subject || !folder || !subjectsRootEntry) return;

        activeClassBlankRules = await window.VPRScanRulesLoader.getClassRules(subject, folder);
        const ogeRow = $('ogeBlankToggleRow'), ogeTg = $('ogeBlankToggle');
        if (ogeRow) ogeRow.style.display = activeClassBlankRules ? '' : 'none';
        if (!activeClassBlankRules && ogeTg) ogeTg.checked = false;
        syncOgeFieldsVisibility();

        const numMatch = folder.match(/^(\d+)/), clsInput = $('className');
        if (!skipClassNameSync && !$('myClassesSelect')?.value && numMatch && /^\d+(-|$)/.test(clsInput.value)) {
            clsInput.value = `${numMatch[1]}-${clsInput.value.split('-')[1] || '1'}`;
        }

        $('tasksContainer').innerHTML = '<div style="color:#64748b;padding:10px;">⏳ Загрузка заданий (.py)...</div>';
        try {
            const pyFiles = (await readAllEntries(await getSubDir(subjectsRootEntry, `${subject}/${folder}`)))
                .filter(e => e.isFile && e.name.startsWith('task_') && e.name.endsWith('.py'));
            if (!pyFiles.length) {
                $('tasksContainer').innerHTML = '<em>В выбранной папке нет файлов task_*.py</em>';
                return;
            }

            const tasks = [];
            for (const entry of pyFiles) {
                const key = `${subject}/${folder}/${entry.name}`;
                if (!pyCodeCache.has(key)) pyCodeCache.set(key, await readFileText(entry));
                if (!metaCache.has(key)) {
                    try {
                        const parsed = JSON.parse(await runPythonCode(pyCodeCache.get(key), '--meta'));
                        metaCache.set(key, { key, id: parsed.id ?? 999, title: parsed.title || entry.name });
                    } catch (e) { console.warn(`[VPR] Ошибка META в ${entry.name}:`, e); }
                }
                if (metaCache.has(key)) tasks.push(metaCache.get(key));
            }

            tasks.sort((a, b) => a.id - b.id);
            $('tasksContainer').innerHTML = tasks.map(t => `
                <label class="vpr-task-item">
                    <input type="checkbox" class="task-cb" value="${t.key}" checked>
                    <span class="vpr-task-title-text"><b>${t.id}.</b> ${t.title}</span>
                    <div class="vpr-qty-box">
                        <button type="button" class="vpr-qty-btn" data-dir="-1">−</button>
                        <input type="number" class="vpr-qty-input" value="1" min="1" max="50">
                        <button type="button" class="vpr-qty-btn" data-dir="1">+</button>
                    </div>
                </label>`).join('');
        } catch (err) {
            $('tasksContainer').innerHTML = `<div style="color:#dc2626;">Ошибка: ${err.message}</div>`;
        }
    }

    // =========================================================================
    // ЗАГРУЗКА СВОИХ КЛАССОВ И УЧЕНИКОВ ИЗ МЭШ (БЕЗ КЭШИРОВАНИЯ В STORAGE)
    // =========================================================================
    const pageParams = new URLSearchParams(location.search);
    const sourceTabId = pageParams.get('sourceTabId');
    const sourceHost = pageParams.get('sourceHost') || '';
    const myClassesMap = new Map();
    let activeAuthCtx = null;
    let studentsAbortCtrl = null;

    function setMyClassesUiState({ loading = false, error = false, statusText = '', selectDisabled = false, optionsHtml = null }) {
        const sel = $('myClassesSelect');
        const btn = $('refreshClassesBtn');
        const statusEl = $('myClassesStatus');
        if (optionsHtml !== null && sel) sel.innerHTML = optionsHtml;
        if (sel) sel.disabled = selectDisabled || loading;
        if (btn) btn.disabled = loading;
        if (statusEl) {
            statusEl.textContent = statusText;
            statusEl.classList.toggle('is-loading', loading);
            statusEl.classList.toggle('is-error', error);
        }
    }

    const meshHeaders = (token, sub, { profileId = '', aid = '', isJsonPost = false } = {}) => ({
        'authorization': `Bearer ${token}`,
        'x-mes-subsystem': sub,
        'x-mes-hostid': '9',
        'x-mes-roleid': '9',
        'accept': 'application/json',
        ...(profileId && { 'profile-id': profileId }),
        ...(aid && { aid }),
        ...(isJsonPost && { 'content-type': 'application/json' })
    });

    const setMyClassesDisabled = (optLabel, statusText, error = false) => setMyClassesUiState({
        loading: false,
        error,
        selectDisabled: true,
        statusText,
        optionsHtml: `<option value="">${optLabel}</option>`
    });

    async function resolveAuthSession() {
        if (!chrome?.storage?.session) return null;
        const all = await chrome.storage.session.get(null);
        const projects = Array.isArray(window.MESH_PROJECTS) ? window.MESH_PROJECTS : [];
        const srcProj = (typeof window.findProjectByHost === 'function' && sourceHost) ? window.findProjectByHost(sourceHost) : null;

        let token = '', profileId = '', aid = '', host = sourceHost;
        const tryPrefix = (p) => p && all[`token_${p}`] && (token = all[`token_${p}`], profileId = all[`profileId_${p}`] || profileId, aid = all[`aid_${p}`] || aid, true);

        if (!(sourceTabId && tryPrefix(`tab_${sourceTabId}`)) && !(srcProj && tryPrefix(`proj_${srcProj.id}`)) && !(sourceHost && tryPrefix(sourceHost))) {
            for (const p of projects) {
                if (tryPrefix(`proj_${p.id}`) || tryPrefix(p.domain)) { host = p.domain; break; }
            }
        }
        if (!token && all.currentBearerToken) { token = all.currentBearerToken; profileId = all.currentProfileId || profileId; aid = all.currentAid || aid; }
        if (!token) return null;

        const apiBase = (typeof window.getMeshApiBase === 'function') ? window.getMeshApiBase(host || 'authedu.mosreg.ru') : `https://${host || 'authedu.mosreg.ru'}`;
        if (!profileId && typeof window.getMeshSessionInfo === 'function') {
            profileId = (await window.getMeshSessionInfo({ apiBase, token }))?.profileId || '';
        }
        if (!profileId) return null;
        const resolvedAid = (typeof window.resolveMeshAcademicYearId === 'function')
            ? await window.resolveMeshAcademicYearId(aid, { apiBase, token, profileId })
            : String(aid || '14');
        return { token, profileId: String(profileId), aid: resolvedAid, apiBase };
    }

    async function meshApiGet(url, sub, auth, signal = null, timeoutMs = 8000) {
        const ctrl = new AbortController(), tid = setTimeout(() => ctrl.abort(), timeoutMs);
        if (signal) {
            if (signal.aborted) { clearTimeout(tid); throw new DOMException('Aborted', 'AbortError'); }
            signal.addEventListener('abort', () => ctrl.abort(), { once: true });
        }
        try {
            const res = await fetch(url, { headers: meshHeaders(auth.token, sub, { profileId: auth.profileId, aid: auth.aid }), signal: ctrl.signal });
            if (res.status === 401 || res.status === 403) return { __authError: true };
            return res.ok ? await res.json() : null;
        } catch (e) {
            if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            return null;
        } finally { clearTimeout(tid); }
    }

    async function loadMyClasses() {
        studentsAbortCtrl?.abort();
        myClassesMap.clear();
        classStudentsCacheMem.clear();
        setMyClassesUiState({ loading: true, statusText: '⏳ Загрузка классов...', optionsHtml: '<option value="">⏳ Загрузка классов...</option>' });

        try {
            const auth = await resolveAuthSession();
            if (!auth) return setMyClassesDisabled('— Авторизуйтесь в МЭШ —', '🔒 Авторизуйтесь в МЭШ (откройте вкладку и нажмите 🔄)');
            activeAuthCtx = auth;

            const prof = await meshApiGet(`${auth.apiBase}/api/ej/core/teacher/v1/teacher_profiles/${auth.profileId}?with_assigned_groups=true`, 'teacherweb', auth);
            if (prof?.__authError) return setMyClassesDisabled('— Сессия истекла —', '🔒 Сессия МЭШ истекла — обновите вкладку МЭШ и нажмите 🔄', true);

            const groupIds = prof?.assigned_group_ids || [];
            if (!groupIds.length) return setMyClassesDisabled('— Классы не найдены —', 'ℹ️ Назначенные классы не найдены (используйте ручной ввод)');

            const rawGroups = await meshApiGet(`${auth.apiBase}/api/ej/plan/teacher/v1/groups?page=1&academic_year_id=${auth.aid}&group_ids=${groupIds.join(',')}&with_periods_schedule_id=true&per_page=300`, 'journalw', auth);
            (Array.isArray(rawGroups) ? rawGroups : (rawGroups?.groups || [])).forEach(g => {
                const raw = (g.short_name || g.name || '').trim();
                const cls = g.class_unit_name?.trim() || raw.match(/\b\d{1,2}[-_ ]?[А-Яа-яA-Za-z]?\d*\b/)?.[0].replace('_', '-').replace(/\s+/g, '') || raw || `Группа_${g.id}`;
                if (!myClassesMap.has(cls)) myClassesMap.set(cls, new Set());
                (g.student_ids || []).forEach(id => myClassesMap.get(cls).add(id));
            });

            const sortedClasses = [...myClassesMap.keys()].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
            if (!sortedClasses.length) return setMyClassesDisabled('— Классы не найдены —', 'ℹ️ Классы не найдены (используйте ручной ввод)');

            const opts = ['<option value="">— Выберите свой класс —</option>', ...sortedClasses.map(c => `<option value="${esc(c)}">${esc(c)} (${myClassesMap.get(c).size} уч.)</option>`)].join('');
            setMyClassesUiState({ loading: false, selectDisabled: false, statusText: `✅ Доступно классов: ${sortedClasses.length}`, optionsHtml: opts });
        } catch (err) {
            setMyClassesDisabled('— Ошибка загрузки —', `⚠️ Не удалось загрузить классы: ${err.message}`, true);
        }
    }

    function formatStudentLastFirst(raw) {
        if (!raw || raw.__authError) return null;
        const u = raw.user || raw.person || raw;
        const last = String(u.last_name || '').trim();
        const first = String(u.first_name || '').trim();
        if (last && first) return `${last} ${first}`;
        const full = String(u.full_name || raw.user_name || '').trim();
        if (!full) return null;
        const words = full.split(/\s+/).filter(Boolean);
        return words.length >= 2 ? `${words[0]} ${words[1]}` : words[0];
    }

    const classStudentsCacheMem = new Map();

    async function fetchStudentsForClass(cls, { signal = null, onProgress = null } = {}) {
        if (!cls || !myClassesMap.has(cls)) return [];
        const ids = Array.from(myClassesMap.get(cls));
        if (!ids.length) return [];

        const auth = activeAuthCtx || await resolveAuthSession();
        if (!auth) throw new Error('NO_AUTH');

        const batchNames = [];
        for (let i = 0; i < ids.length; i += 100) {
            if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            const chunk = ids.slice(i, i + 100);
            const raw = await meshApiGet(
                `${auth.apiBase}/api/ej/core/teacher/v1/student_profiles?ids=${chunk.join(',')}&academic_year_id=${auth.aid}&with_user_info=true&per_page=150`,
                'teacherweb',
                auth,
                signal
            );
            if (raw?.__authError) throw new Error('AUTH_EXPIRED');
            const list = Array.isArray(raw) ? raw : (raw?.student_profiles || raw?.data || []);
            if (Array.isArray(list)) {
                list.forEach(item => {
                    const formatted = formatStudentLastFirst(item);
                    if (formatted) batchNames.push(formatted);
                });
            }
            if (onProgress && !signal?.aborted) onProgress(Math.min(i + chunk.length, ids.length), ids.length);
        }

        const uniqueSorted = Array.from(new Set(batchNames)).sort((a, b) => a.localeCompare(b, 'ru'));
        classStudentsCacheMem.set(cls, uniqueSorted);
        console.log('[МЭШ][VPR][API] Ученики класса загружены одним пакетом:', { cls, count: uniqueSorted.length });
        return uniqueSorted;
    }

    async function onMyClassSelected() {
        const cls = $('myClassesSelect')?.value;
        studentsAbortCtrl?.abort();
        if (!cls || !myClassesMap.has(cls)) return;

        $('className').value = cls;
        const numMatch = cls.match(/^(\d+)/);
        if (numMatch) {
            const classSel = $('classSelector');
            const targetOpt = Array.from(classSel?.options || []).find(o => o.value.match(/^(\d+)/)?.[1] === numMatch[1]);
            if (targetOpt && classSel.value !== targetOpt.value) {
                classSel.value = targetOpt.value;
                onClassChange(true);
            }
        }

        const total = myClassesMap.get(cls).size;
        if (!total) {
            $('studentsList').value = '';
            updateCount();
            setMyClassesUiState({ loading: false, statusText: `ℹ️ В классе ${cls} нет учеников` });
            return;
        }

        const ctrl = new AbortController();
        studentsAbortCtrl = ctrl;
        setMyClassesUiState({ loading: true, statusText: `⏳ Загрузка учеников ${cls}: 0/${total}...` });

        try {
            const uniqueSorted = await fetchStudentsForClass(cls, {
                signal: ctrl.signal,
                onProgress: (done, all) => setMyClassesUiState({ loading: true, statusText: `⏳ Загрузка учеников ${cls}: ${done}/${all}...` })
            });
            $('studentsList').value = uniqueSorted.join('\n');
            updateCount();
            setMyClassesUiState({ loading: false, statusText: `✅ Загружен класс ${cls}: ${uniqueSorted.length} уч.` });
        } catch (err) {
            if (err.name === 'AbortError') return;
            if (err.message === 'NO_AUTH') {
                setMyClassesUiState({ error: true, statusText: '🔒 Сессия МЭШ не найдена — нажмите 🔄' });
            } else if (err.message === 'AUTH_EXPIRED') {
                setMyClassesUiState({ loading: false, error: true, statusText: '🔒 Сессия МЭШ истекла — обновите вкладку МЭШ и нажмите 🔄' });
            } else {
                setMyClassesUiState({ loading: false, error: true, statusText: `⚠️ Ошибка загрузки учеников: ${err.message}` });
            }
        }
    }

    window.VPRClassesBridge = {
        getClasses: () => Array.from(myClassesMap.keys()),
        getClassStudents: async (cls) => {
            if (classStudentsCacheMem.has(cls)) return classStudentsCacheMem.get(cls);
            if (!myClassesMap.has(cls)) return [];
            try { return await fetchStudentsForClass(cls); } catch { return []; }
        }
    };

    const updateCount = () => {
        $('countBadge').innerText = `${$('studentsList').value.split('\n').filter(s => s.trim()).length} уч.`;
    };

    async function generate() {
        const className = $('className').value.trim() || 'Класс';
        const now = new Date();
        const pad2 = n => String(n).padStart(2, '0');
        const dateStr = `${pad2(now.getDate())}.${pad2(now.getMonth() + 1)}.${now.getFullYear()}`;
        const timeStr = `${pad2(now.getHours())}.${pad2(now.getMinutes())}`;

        const students = $('studentsList').value
            .split(/\r?\n/)
            .map(s => s.replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        const keys = [];
        document.querySelectorAll('.vpr-task-item').forEach(row => {
            const cb = row.querySelector('.task-cb');
            const qty = Math.max(1, Math.min(50, parseInt(row.querySelector('.vpr-qty-input')?.value, 10) || 1));
            if (cb?.checked) {
                for (let i = 0; i < qty; i++) keys.push(cb.value);
            }
        });
        if (!students.length || !keys.length) return meshToast('Укажите учеников и выберите хотя бы одно задание!', 'warning');

        const btn = $('genBtn');
        btn.disabled = true;
        btn.textContent = '⏳ Генерация вариантов...';

        try {
            // Пакетная генерация по уникальным файлам заданий (вместо сотни отдельных round-trip к Python)
            const keyCounts = new Map();
            const keyPerVariant = new Map();
            for (const k of keys) {
                keyCounts.set(k, (keyCounts.get(k) || 0) + students.length);
                keyPerVariant.set(k, (keyPerVariant.get(k) || 0) + 1);
            }

            const pools = new Map();
            let doneKeys = 0, totalKeys = keyCounts.size;
            for (const [key, totalNeed] of keyCounts.entries()) {
                btn.textContent = `⏳ Генерация заданий (${++doneKeys}/${totalKeys})...`;
                const items = await runPythonBatch(pyCodeCache.get(key), '--generate', totalNeed, keyPerVariant.get(key) || 1);
                pools.set(key, items);
            }

            const cursors = new Map();
            const variants = students.map((student, s) => ({
                variantNum: s + 1,
                student,
                tasks: keys.map(key => {
                    const idx = cursors.get(key) || 0;
                    cursors.set(key, idx + 1);
                    const generated = pools.get(key)?.[idx];
                    const taskId = metaCache.get(key)?.id || null;
                    if (generated && generated.task) {
                        generated._key = key;
                        generated.taskId = taskId;
                        return generated;
                    }
                    return { task: 'Ошибка генерации задания', answer: '—', _key: key, taskId };
                })
            }));
            const useOgeBlank = Boolean(activeClassBlankRules && $('ogeBlankToggle')?.checked);
            if (useOgeBlank) {
                const chk = validateOgeBlankSelection();
                if (!chk.ok) return meshToast(chk.reason, 'warning');
            }
            const includeBarcode = useOgeBlank ? true : Boolean($('barcodeToggle')?.checked);
            const subject = $('subjectSelector')?.value || '';
            const gradeFolder = $('classSelector')?.value || '';
            const ogeMeta = useOgeBlank ? {
                regionCode: String($('ogeRegionCode')?.value ?? '50').replace(/\D/g, '').slice(0, 2),
                orgCode: String($('ogeOrgCode')?.value ?? '154').replace(/\D/g, '').slice(0, 6),
                ppeCode: String($('ogePpeCode')?.value ?? '154').replace(/\D/g, '').slice(0, 4),
                roomNum: String($('ogeRoomNum')?.value ?? '325').replace(/\D/g, '').slice(0, 4)
            } : null;
            localStorage.setItem('msh_vpr_editor_data', JSON.stringify({ className, dateStr, timeStr, includeBarcode, useOgeBlank, subject, gradeFolder, ogeMeta, variants }));
            window.open(chrome.runtime.getURL('scripts/VPRGenerator/vpr.html?mode=editor'), '_blank');
        } catch (err) {
            meshToast('Ошибка генерации: ' + err.message, 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = '✨ Сгенерировать варианты';
        }
    }

    $('subjectSelector').addEventListener('change', () => onSubjectChange(false));
    $('classSelector').addEventListener('change', () => onClassChange(false));
    $('myClassesSelect').addEventListener('change', onMyClassSelected);
    $('refreshClassesBtn').addEventListener('click', loadMyClasses);
    $('studentsList').addEventListener('input', updateCount);
    $('pasteBtn').addEventListener('click', async () => {
        try {
            const t = await navigator.clipboard.readText();
            if (t && t.trim()) {
                const el = $('studentsList');
                el.value = el.value.trim() ? `${el.value.trim()}\n${t.trim()}` : t.trim();
                updateCount();
            }
        } catch { meshToast('Используйте Ctrl+V', 'info'); }
    });
    $('clearBtn').addEventListener('click', () => { $('studentsList').value = ''; updateCount(); });
    $('selectAllBtn').addEventListener('click', () => { document.querySelectorAll('.task-cb').forEach(c => { c.checked = true; }); enforceOgeBlankGuard(); });
    $('deselectAllBtn').addEventListener('click', () => { document.querySelectorAll('.task-cb').forEach(c => { c.checked = false; }); enforceOgeBlankGuard(); });
    $('tasksContainer').addEventListener('click', (e) => {
        if (e.target.closest('.vpr-qty-box')) e.preventDefault();
        const btn = e.target.closest('.vpr-qty-btn');
        if (btn) {
            const inp = btn.parentElement.querySelector('.vpr-qty-input');
            inp.value = Math.max(1, Math.min(50, (parseInt(inp.value, 10) || 1) + Number(btn.dataset.dir)));
            enforceOgeBlankGuard();
        }
    });
    $('tasksContainer').addEventListener('change', (e) => {
        if (e.target.matches('.task-cb, .vpr-qty-input')) enforceOgeBlankGuard();
    });
    $('tasksContainer').addEventListener('input', (e) => {
        if (e.target.matches('.vpr-qty-input')) enforceOgeBlankGuard();
    });
    $('bulkQtySelect')?.addEventListener('change', (e) => {
        const val = parseInt(e.target.value, 10);
        if (val > 0) {
            document.querySelectorAll('.vpr-task-item').forEach(row => {
                if (row.querySelector('.task-cb')?.checked) row.querySelector('.vpr-qty-input').value = val;
            });
            enforceOgeBlankGuard();
        }
        e.target.value = '';
    });
    const OGE_FIELDS_KEY = 'msh_vpr_oge_fields';
    const OGE_FIELD_DEFS = [
        ['ogeRegionCode', 'regionCode', '50', 2],
        ['ogeOrgCode', 'orgCode', '154', 6],
        ['ogePpeCode', 'ppeCode', '154', 4],
        ['ogeRoomNum', 'roomNum', '325', 4]
    ];
    try {
        const savedOge = JSON.parse(localStorage.getItem(OGE_FIELDS_KEY) || '{}');
        OGE_FIELD_DEFS.forEach(([id, key, fb, max]) => {
            const el = $(id);
            if (!el) return;
            if (typeof savedOge[key] === 'string') el.value = savedOge[key].replace(/\D/g, '').slice(0, max);
            else el.value = fb;
        });
    } catch {}
    OGE_FIELD_DEFS.forEach(([id, , , max]) => {
        $(id)?.addEventListener('input', (e) => {
            e.target.value = e.target.value.replace(/\D/g, '').slice(0, max);
            const out = {};
            OGE_FIELD_DEFS.forEach(([fid, key]) => { out[key] = $(fid)?.value ?? ''; });
            localStorage.setItem(OGE_FIELDS_KEY, JSON.stringify(out));
        });
    });

    $('ogeBlankToggle')?.addEventListener('change', (e) => {
        if (!e.target.checked) return syncOgeFieldsVisibility();
        const v = validateOgeBlankSelection();
        if (!v.ok) {
            e.target.checked = false;
            syncOgeFieldsVisibility();
            return meshToast(v.reason, 'error');
        }
        if ($('barcodeToggle')) $('barcodeToggle').checked = true;
        syncOgeFieldsVisibility();
    });
    $('genBtn').addEventListener('click', generate);

    updateCount();
    initCatalog();
    loadMyClasses();
})();
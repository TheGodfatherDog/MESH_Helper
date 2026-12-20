/**
 * Модуль: scanRules.js (Информатика, 9 класс — бланки ОГЭ)
 * Правила предзаполнения бланков ОГЭ, шифрованного QR-кода + избыточных VPRBarcode,
 * выравнивания сканов по реперным квадратам, CNN-распознавания клеток,
 * учёта блока «Замена ошибочных ответов», допроверки и экспорта в PDF и Excel (.xlsx).
 */
(() => {
    window.VPRScanRules = window.VPRScanRules || {};

    const BASE_DIR = 'scripts/VPRGenerator/Предметы/Информатика';
    const BLANK_PDF_PATH = `${BASE_DIR}/blank_oge_9.pdf`;
    const WEIGHTS_PATH = `${BASE_DIR}/ocr_weights.bin`;

    // Справочник кодов и кратких названий предметов ОГЭ
    const OGE_SUBJECTS = {
        'Русский язык': { code: '01', shortName: 'РУС' },
        'Математика': { code: '02', shortName: 'МАТ' },
        'Физика': { code: '03', shortName: 'ФИЗ' },
        'Химия': { code: '04', shortName: 'ХИМ' },
        'Информатика': { code: '25', shortName: 'ИНФ' },
        'Биология': { code: '06', shortName: 'БИО' },
        'История': { code: '07', shortName: 'ИСТ' },
        'География': { code: '08', shortName: 'ГЕО' },
        'Английский язык': { code: '09', shortName: 'АНГ' },
        'Обществознание': { code: '12', shortName: 'ОБЩ' },
        'Литература': { code: '18', shortName: 'ЛИТ' }
    };

    // Точные нормализованные координаты бланка (blank_oge_9.pdf, портретный A4)
    const LAYOUT = {
        corners: {
            TL: [0.22050, 0.03221],
            TR: [0.86098, 0.03221],
            BL: [0.04893, 0.96541],
            BR: [0.95023, 0.96541]
        },
        cornerSize: [0.02419, 0.01710],
        yearBox: [0.77446, 0.02494, 0.05124, 0.01425],
        qrBox: [0.03528, 0.02553, 0.17430, 0.11936],
        regionCode: {
            y: 0.09249, h: 0.02197,
            cells: [[0.22071, 0.02142], [0.24675, 0.02142]]
        },
        orgCode: {
            y: 0.09249, h: 0.02197,
            cells: [
                [0.30932, 0.02163], [0.33536, 0.02163], [0.36119, 0.02163],
                [0.38744, 0.02142], [0.41348, 0.02142], [0.43952, 0.02142]
            ]
        },
        classCode: {
            y: 0.09249, h: 0.02197,
            cells: [[0.50210, 0.02142], [0.52814, 0.02142], [0.55418, 0.02142]]
        },
        ppeCode: {
            y: 0.09249, h: 0.02197,
            cells: [[0.64154, 0.02163], [0.66779, 0.02142], [0.69383, 0.02142], [0.71987, 0.02142]]
        },
        roomNum: {
            y: 0.09249, h: 0.02197,
            cells: [[0.76396, 0.02142], [0.79000, 0.02142], [0.81604, 0.02142], [0.84208, 0.02163]]
        },
        subjectCode: {
            y: 0.15959, h: 0.02197,
            cells: [[0.34922, 0.02142], [0.37526, 0.02163]]
        },
        subjectName: {
            y: 0.15959, h: 0.02197,
            cells: [[0.41516, 0.02142], [0.44120, 0.02142], [0.46745, 0.02142]]
        },
        dateDay: {
            y: 0.15959, h: 0.02197,
            cells: [[0.50777, 0.02142], [0.53381, 0.02142]]
        },
        dateMonth: {
            y: 0.15959, h: 0.02197,
            cells: [[0.56993, 0.02142], [0.59597, 0.02142]]
        },
        dateYear: {
            y: 0.15959, h: 0.02197,
            cells: [[0.63209, 0.02142], [0.65813, 0.02142]]
        },
        lastName: {
            y: 0.26559, h: 0.01692,
            cells: [
                [0.16380, 0.02142], [0.18984, 0.02163], [0.21609, 0.02142], [0.24234, 0.02142], [0.26837, 0.02163],
                [0.29462, 0.02142], [0.32087, 0.02142], [0.34691, 0.02163], [0.37316, 0.02142], [0.39941, 0.02142],
                [0.42545, 0.02163], [0.45170, 0.02142], [0.47795, 0.02142], [0.50399, 0.02163], [0.53024, 0.02142],
                [0.55649, 0.02142], [0.58253, 0.02163], [0.60878, 0.02142], [0.63503, 0.02142], [0.66107, 0.02163],
                [0.68732, 0.02142], [0.71357, 0.02142], [0.73961, 0.02163], [0.76585, 0.02142], [0.79210, 0.02142],
                [0.81814, 0.02163], [0.84439, 0.02142], [0.87064, 0.02142], [0.89668, 0.02163], [0.92293, 0.02142]
            ]
        },
        firstName: {
            y: 0.29112, h: 0.01692,
            cells: [
                [0.16380, 0.02142], [0.18984, 0.02163], [0.21609, 0.02142], [0.24234, 0.02142], [0.26837, 0.02163],
                [0.29462, 0.02142], [0.32087, 0.02142], [0.34691, 0.02163], [0.37316, 0.02142], [0.39941, 0.02142],
                [0.42545, 0.02163], [0.45170, 0.02142], [0.47795, 0.02142], [0.50399, 0.02163], [0.53024, 0.02142],
                [0.55649, 0.02142], [0.58253, 0.02163], [0.60878, 0.02142], [0.63503, 0.02142], [0.66107, 0.02163],
                [0.68732, 0.02142], [0.71357, 0.02142], [0.73961, 0.02163], [0.76585, 0.02142], [0.79210, 0.02142],
                [0.81814, 0.02163], [0.84439, 0.02142], [0.87064, 0.02142], [0.89668, 0.02163], [0.92293, 0.02142]
            ]
        },
        answers: {
            rowsY: [
                [0.39178, 0.01663], [0.41583, 0.01633], [0.43973, 0.01648], [0.46378, 0.01648], [0.48783, 0.01648],
                [0.51692, 0.01663], [0.54097, 0.01663], [0.56488, 0.01678], [0.58893, 0.01663], [0.61298, 0.01663],
                [0.64207, 0.01663], [0.66612, 0.01663]
            ],
            cellsX: [
                [0.05985, 0.02058], [0.08526, 0.02058], [0.11067, 0.02058], [0.13587, 0.02058], [0.16128, 0.02058],
                [0.18669, 0.02058], [0.21189, 0.02058], [0.23730, 0.02058], [0.26270, 0.02058], [0.28790, 0.02058],
                [0.31331, 0.02058], [0.33872, 0.02058], [0.36392, 0.02058], [0.38933, 0.02058], [0.41474, 0.02058],
                [0.43994, 0.02058], [0.46535, 0.02058]
            ]
        },
        replacements: {
            rows: [
                {
                    y: 0.84071, h: 0.01692,
                    numX: [[0.04284, 0.01848], [0.06573, 0.01848]],
                    ansX: [
                        [0.09870, 0.01848], [0.12138, 0.01848], [0.14385, 0.01869], [0.16653, 0.01848], [0.18921, 0.01848],
                        [0.21189, 0.01848], [0.23457, 0.01848], [0.25703, 0.01869], [0.27971, 0.01848], [0.30239, 0.01848],
                        [0.32507, 0.01848], [0.34754, 0.01848], [0.37022, 0.01848], [0.39290, 0.01848], [0.41558, 0.01848],
                        [0.43826, 0.01848], [0.46073, 0.01869]
                    ]
                },
                {
                    y: 0.86401, h: 0.01678,
                    numX: [[0.04284, 0.01848], [0.06573, 0.01848]],
                    ansX: [
                        [0.09870, 0.01848], [0.12138, 0.01848], [0.14385, 0.01869], [0.16653, 0.01848], [0.18921, 0.01848],
                        [0.21189, 0.01848], [0.23457, 0.01848], [0.25703, 0.01869], [0.27971, 0.01848], [0.30239, 0.01848],
                        [0.32507, 0.01848], [0.34754, 0.01848], [0.37022, 0.01848], [0.39290, 0.01848], [0.41558, 0.01848],
                        [0.43826, 0.01848], [0.46073, 0.01869]
                    ]
                },
                {
                    y: 0.88717, h: 0.01678,
                    numX: [[0.04284, 0.01848], [0.06573, 0.01848]],
                    ansX: [
                        [0.09870, 0.01848], [0.12138, 0.01848], [0.14385, 0.01869], [0.16653, 0.01848], [0.18921, 0.01848],
                        [0.21189, 0.01848], [0.23457, 0.01848], [0.25703, 0.01869], [0.27971, 0.01848], [0.30239, 0.01848],
                        [0.32507, 0.01848], [0.34754, 0.01848], [0.37022, 0.01848], [0.39290, 0.01848], [0.41558, 0.01848],
                        [0.43826, 0.01848], [0.46073, 0.01869]
                    ]
                },
                {
                    y: 0.84071, h: 0.01692,
                    numX: [[0.51428, 0.01869], [0.53717, 0.01848]],
                    ansX: [
                        [0.57014, 0.01848], [0.59282, 0.01848], [0.61550, 0.01848], [0.63818, 0.01848], [0.66065, 0.01869],
                        [0.68333, 0.01848], [0.70601, 0.01848], [0.72869, 0.01848], [0.75115, 0.01869], [0.77383, 0.01848],
                        [0.79651, 0.01848], [0.81919, 0.01848], [0.84187, 0.01848], [0.86434, 0.01869], [0.88702, 0.01848],
                        [0.90970, 0.01848], [0.93217, 0.01869]
                    ]
                },
                {
                    y: 0.86401, h: 0.01678,
                    numX: [[0.51428, 0.01869], [0.53717, 0.01848]],
                    ansX: [
                        [0.57014, 0.01848], [0.59282, 0.01848], [0.61550, 0.01848], [0.63818, 0.01848], [0.66065, 0.01869],
                        [0.68333, 0.01848], [0.70601, 0.01848], [0.72869, 0.01848], [0.75115, 0.01869], [0.77383, 0.01848],
                        [0.79651, 0.01848], [0.81919, 0.01848], [0.84187, 0.01848], [0.86434, 0.01869], [0.88702, 0.01848],
                        [0.90970, 0.01848], [0.93217, 0.01869]
                    ]
                },
                {
                    y: 0.88717, h: 0.01678,
                    numX: [[0.51428, 0.01869], [0.53717, 0.01848]],
                    ansX: [
                        [0.57014, 0.01848], [0.59282, 0.01848], [0.61550, 0.01848], [0.63818, 0.01848], [0.66065, 0.01869],
                        [0.68333, 0.01848], [0.70601, 0.01848], [0.72869, 0.01848], [0.75115, 0.01869], [0.77383, 0.01848],
                        [0.79651, 0.01848], [0.81919, 0.01848], [0.84187, 0.01848], [0.86434, 0.01869], [0.88702, 0.01848],
                        [0.90970, 0.01848], [0.93217, 0.01869]
                    ]
                }
            ]
        },
        horizBarBox: [0.09282, 0.14222, 0.23394, 0.04751],
        vertBarBox: [0.90424, 0.02553, 0.06510, 0.16538],
        resultBox: [0.67619, 0.39192, 0.27509, 0.41271]
    };

    const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
    const pad2 = n => String(n).padStart(2, '0');
    const resolveExtUrl = rel => (typeof chrome !== 'undefined' && chrome.runtime?.getURL) ? chrome.runtime.getURL(rel) : rel;

    function crc16(bytes) {
        let crc = 0xFFFF;
        for (const b of bytes) {
            crc ^= b << 8;
            for (let i = 0; i < 8; i++) crc = ((crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1)) & 0xFFFF;
        }
        return crc;
    }

    const loadScriptOnce = (() => {
        const cache = new Map();
        return (src) => {
            if (cache.has(src)) return cache.get(src);
            const p = new Promise((res, rej) => {
                const s = document.createElement('script');
                s.src = src;
                s.onload = res;
                s.onerror = () => rej(new Error(`Не удалось загрузить ${src}`));
                document.head.appendChild(s);
            });
            cache.set(src, p);
            return p;
        };
    })();

    async function ensureEditorLibs() {
        if (!window.pdfjsLib) {
            await loadScriptOnce(resolveExtUrl('scripts/libs/pdf.min.js'));
            if (window.pdfjsLib?.GlobalWorkerOptions) {
                window.pdfjsLib.GlobalWorkerOptions.workerSrc = resolveExtUrl('scripts/libs/pdf.worker.min.js');
            }
        }
        if (!window.QRious) {
            await loadScriptOnce(resolveExtUrl('scripts/libs/qrious.min.js'));
        }
    }

    // =========================================================================
    // 1. ШИФРОВАННЫЙ КОДЕК QR (НЕЧИТАЕМ КАМЕРОЙ ТЕЛЕФОНА)
    // =========================================================================
    const utf8Enc = new TextEncoder();
    const utf8Dec = new TextDecoder('utf-8', { fatal: false });

    function xorStreamMask(bytes, salt) {
        let s = (((salt & 0xFF) * 131 + 0xA7) ^ 0x5D3B) >>> 0;
        const out = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) {
            s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
            out[i] = bytes[i] ^ ((s >>> 16) & 0xFF) ^ ((i * 29 + 0x5A) & 0xFF);
        }
        return out;
    }

    function toBase64Url(bytes) {
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function fromBase64Url(str) {
        const b64 = String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function encodeBlankQR({ subjectCode = '25', grade = '9', dateStr = '', timeStr = '', variantNum = 1, className = '', student = '', tasks = [] }) {
        const payload = [];
        const pushStr = s => {
            const b = utf8Enc.encode(String(s || ''));
            const len = Math.min(255, b.length);
            payload.push(len);
            for (let i = 0; i < len; i++) payload.push(b[i]);
        };
        const now = new Date();
        const d = String(dateStr).split('.').map(x => parseInt(x, 10));
        const t = String(timeStr).split(/[.:]/).map(x => parseInt(x, 10));
        const dd = (d[0] >= 1 && d[0] <= 31) ? d[0] : now.getDate();
        const mm = (d[1] >= 1 && d[1] <= 12) ? d[1] : (now.getMonth() + 1);
        const yy = ((d[2] >= 2020 && d[2] <= 2150) ? d[2] : now.getFullYear()) - 2020;
        const hh = (t[0] >= 0 && t[0] <= 23) ? t[0] : now.getHours();
        const mi = (t[1] >= 0 && t[1] <= 59) ? t[1] : now.getMinutes();

        pushStr(subjectCode);
        pushStr(grade);
        payload.push(dd & 0xFF, mm & 0xFF, yy & 0xFF, hh & 0xFF, mi & 0xFF, (variantNum >> 8) & 0xFF, variantNum & 0xFF);
        pushStr(className);
        pushStr(student);
        const list = (Array.isArray(tasks) ? tasks : []).slice(0, 12);
        payload.push(list.length);
        for (let i = 0; i < list.length; i++) {
            const item = list[i];
            payload.push((item.taskId || (i + 1)) & 0xFF);
            pushStr(item.answer ?? '');
        }

        const salt = ((variantNum * 73 + list.length * 37 + dd * 11 + mi * 7 + 0x5A) ^ 0xA3) & 0xFF;
        const masked = xorStreamMask(new Uint8Array(payload), salt);
        const frame = new Uint8Array(6 + masked.length);
        frame[0] = 0x56; frame[1] = 0x42; frame[2] = 0x01; frame[3] = salt;
        frame.set(masked, 4);
        const c = crc16(frame.subarray(0, 4 + masked.length));
        frame[4 + masked.length] = (c >> 8) & 0xFF;
        frame[5 + masked.length] = c & 0xFF;
        return 'M1' + toBase64Url(frame);
    }

    function decodeBlankQR(rawStr) {
        if (typeof rawStr !== 'string' || !rawStr.startsWith('M1') || rawStr.length < 12) return null;
        let bytes;
        try { bytes = fromBase64Url(rawStr.slice(2)); } catch { return null; }
        if (bytes.length < 8 || bytes[0] !== 0x56 || bytes[1] !== 0x42 || bytes[2] !== 0x01) return null;
        const bodyEnd = bytes.length - 2;
        const expectedCrc = (bytes[bodyEnd] << 8) | bytes[bodyEnd + 1];
        if (crc16(bytes.subarray(0, bodyEnd)) !== expectedCrc) return null;

        const salt = bytes[3];
        const plain = xorStreamMask(bytes.subarray(4, bodyEnd), salt);
        let pos = 0;
        const readStr = () => {
            if (pos >= plain.length) return '';
            const len = plain[pos++];
            const slice = plain.subarray(pos, Math.min(plain.length, pos + len));
            pos += len;
            return utf8Dec.decode(slice);
        };
        const readByte = () => pos < plain.length ? plain[pos++] : 0;

        const subjectCode = readStr();
        const grade = readStr();
        const dd = readByte(), mm = readByte(), yyyy = 2020 + readByte(), hh = readByte(), mi = readByte();
        const variantNum = (readByte() << 8) | readByte();
        const className = readStr();
        const student = readStr();
        const count = Math.min(12, readByte());
        const tasks = [];
        for (let i = 0; i < count; i++) {
            const taskId = readByte();
            const answer = readStr();
            tasks.push({ num: i + 1, taskId, answer });
        }
        return {
            subjectCode,
            grade,
            dateStr: `${pad2(dd)}.${pad2(mm)}.${yyyy}`,
            timeStr: `${pad2(hh)}.${pad2(mi)}`,
            variantNum,
            className,
            student,
            tasks
        };
    }

    // =========================================================================
    // 2. РЕНДЕР ПРЕДЗАПОЛНЕННОГО БЛАНКА ДЛЯ ПЕЧАТИ
    // =========================================================================
    let baseBlankCanvasPromise = null;
    async function getBaseBlankCanvas() {
        if (baseBlankCanvasPromise) return baseBlankCanvasPromise;
        baseBlankCanvasPromise = (async () => {
            await ensureEditorLibs();
            const resp = await fetch(resolveExtUrl(BLANK_PDF_PATH));
            if (!resp.ok) throw new Error(`Не найден шаблон бланка: ${BLANK_PDF_PATH}`);
            const buf = await resp.arrayBuffer();
            const doc = await window.pdfjsLib.getDocument({ data: buf }).promise;
            const page = await doc.getPage(1);
            const vp = page.getViewport({ scale: 4.167 });
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(vp.width);
            canvas.height = Math.round(vp.height);
            const ctx = canvas.getContext('2d', { alpha: false });
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;

            const W = canvas.width, H = canvas.height;
            const imgData = ctx.getImageData(0, 0, W, H);
            const px = imgData.data;
            for (let i = 0; i < px.length; i += 4) {
                for (let c = 0; c < 3; c++) {
                    const v = px[i + c];
                    px[i + c] = v >= 242 ? 255 : (v <= 140 ? Math.round(v * 0.55) : Math.round(77 + ((v - 140) / 102) * 178));
                }
            }
            ctx.putImageData(imgData, 0, 0);

            // Чёткие пунктирные границы ячеек ответов и замен (разрывный контур безопасен для OCR)
            ctx.save();
            ctx.strokeStyle = '#6E6E6E';
            ctx.lineWidth = Math.max(1.4, Math.round(W * 0.0006));
            ctx.setLineDash([Math.max(2, Math.round(W * 0.0010)), Math.max(7, Math.round(W * 0.0036))]);
            const strokeBoxes = (rowsY, cellsX) => {
                for (const [ry, rh] of rowsY) {
                    const y = Math.round(ry * H) - 0.5;
                    const h = Math.round(rh * H) + 1;
                    for (const [cx, cw] of cellsX) {
                        ctx.strokeRect(Math.round(cx * W) - 0.5, y, Math.round(cw * W) + 1, h);
                    }
                }
            };
            strokeBoxes(LAYOUT.answers.rowsY, LAYOUT.answers.cellsX);
            for (const rr of LAYOUT.replacements.rows) {
                strokeBoxes([[rr.y, rr.h]], rr.numX);
                strokeBoxes([[rr.y, rr.h]], rr.ansX);
            }
            ctx.restore();
            return canvas;
        })();
        return baseBlankCanvasPromise;
    }

    function drawTextInCells(ctx, W, H, rowSpec, text, maxLen) {
        const clean = String(text || '').toUpperCase().slice(0, maxLen || rowSpec.cells.length);
        const hPx = rowSpec.h * H;
        const yCenter = (rowSpec.y + rowSpec.h * 0.52) * H;
        ctx.fillStyle = '#000';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 ${Math.round(hPx * 0.72)}px "Segoe UI", Arial, sans-serif`;
        for (let i = 0; i < clean.length && i < rowSpec.cells.length; i++) {
            const ch = clean[i];
            if (!ch || ch === ' ') continue;
            const [cx, cw] = rowSpec.cells[i];
            ctx.fillText(ch, (cx + cw * 0.5) * W, yCenter, cw * W * 0.9);
        }
    }

    function renderBarcodeCanvas(frame, widthMm = 46) {
        const minCols = Math.ceil((frame.length * 1.65 * 8) / 4);
        const maxCols = Math.max(40, Math.floor(widthMm / 0.23));
        let cols = Math.floor(widthMm / 0.36);
        if (cols < minCols) cols = Math.min(maxCols, minCols);
        if (cols % 2) cols--;
        cols = Math.max(2, cols);
        const sc = 4;
        const c = document.createElement('canvas');
        c.width = cols * sc;
        c.height = 8 * sc;
        const ctx = c.getContext('2d', { alpha: false });
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 7 * sc, c.width, sc);
        for (let col = 0; col < cols; col++) {
            if (col % 2 === 0) ctx.fillRect(col * sc, 0, sc, sc);
            const bitBase = col * 4;
            for (let r = 0; r < 4; r++) {
                const gBit = bitBase + r;
                if ((frame[Math.floor(gBit / 8) % frame.length] >> (7 - (gBit % 8))) & 1) {
                    ctx.fillRect(col * sc, (r + 2) * sc, sc, sc);
                }
            }
        }
        return c;
    }

    function formatClassForOgeCells(className) {
        return String(className || '').replace(/[\s\-_]+/g, '').toUpperCase().slice(0, 3);
    }

    async function renderPrefilledBlankDataUrl(variant, data, subjectName) {
        const base = await getBaseBlankCanvas();
        const W = base.width, H = base.height;
        const c = document.createElement('canvas');
        c.width = W; c.height = H;
        const ctx = c.getContext('2d', { alpha: false });
        ctx.drawImage(base, 0, 0);

        const subjInfo = OGE_SUBJECTS[subjectName] || OGE_SUBJECTS['Информатика'];
        const now = new Date();
        const dateParts = String(data.dateStr || '').split('.').map(x => parseInt(x, 10));
        const dd = (dateParts[0] >= 1 && dateParts[0] <= 31) ? dateParts[0] : now.getDate();
        const mm = (dateParts[1] >= 1 && dateParts[1] <= 12) ? dateParts[1] : (now.getMonth() + 1);
        const yyyy = (dateParts[2] >= 2020 && dateParts[2] <= 2150) ? dateParts[2] : now.getFullYear();
        const yearStr = String(yyyy);
        const ogeMeta = data.ogeMeta || {};

        // 1. Динамический год в шапке вместо 2024
        const [yx, yy, yw, yh] = LAYOUT.yearBox;
        ctx.fillStyle = '#fff';
        ctx.fillRect(yx * W, yy * H, yw * W, yh * H);
        ctx.fillStyle = '#000';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = `400 ${Math.round(yh * H * 0.88)}px "Times New Roman", Times, serif`;
        ctx.fillText(yearStr, (yx + 0.002) * W, (yy + yh * 0.56) * H, yw * W);

        // 2. Поля шапки (регион, ОО, класс, ППЭ, аудитория, код/название предмета, дата)
        const digitsOnly = (v, fb, max) => String(v ?? fb).replace(/\D/g, '').slice(0, max);
        drawTextInCells(ctx, W, H, LAYOUT.regionCode, digitsOnly(ogeMeta.regionCode, '50', 2), 2);
        drawTextInCells(ctx, W, H, LAYOUT.orgCode, digitsOnly(ogeMeta.orgCode, '154', 6), 6);
        drawTextInCells(ctx, W, H, LAYOUT.classCode, formatClassForOgeCells(data.className), 3);
        drawTextInCells(ctx, W, H, LAYOUT.ppeCode, digitsOnly(ogeMeta.ppeCode, '154', 4), 4);
        drawTextInCells(ctx, W, H, LAYOUT.roomNum, digitsOnly(ogeMeta.roomNum, '325', 4), 4);

        drawTextInCells(ctx, W, H, LAYOUT.subjectCode, subjInfo.code, 2);
        drawTextInCells(ctx, W, H, LAYOUT.subjectName, subjInfo.shortName, 3);
        drawTextInCells(ctx, W, H, LAYOUT.dateDay, pad2(dd), 2);
        drawTextInCells(ctx, W, H, LAYOUT.dateMonth, pad2(mm), 2);
        drawTextInCells(ctx, W, H, LAYOUT.dateYear, yearStr.slice(-2), 2);

        // 3. Фамилия и Имя (без отчества)
        const parts = String(variant.student || '').trim().split(/\s+/).filter(Boolean);
        drawTextInCells(ctx, W, H, LAYOUT.lastName, parts[0] || '', 30);
        drawTextInCells(ctx, W, H, LAYOUT.firstName, parts[1] || '', 30);

        // 4. Шифрованный QR-код (заполняет весь пунктирный квадрат слева вверху)
        const qrStr = encodeBlankQR({
            subjectCode: subjInfo.code,
            grade: String(data.gradeFolder || '9').match(/\d+/)?.[0] || '9',
            dateStr: data.dateStr,
            timeStr: data.timeStr,
            variantNum: variant.variantNum,
            className: data.className,
            student: variant.student,
            tasks: (variant.tasks || []).map((t, idx) => ({
                num: idx + 1,
                taskId: t.taskId || (idx + 1),
                answer: t.answer ?? ''
            }))
        });
        const qr = new window.QRious({ value: qrStr, size: 560, level: 'Q', padding: 0 });
        const [qx, qy, qw, qh] = LAYOUT.qrBox;
        const qSide = Math.min(qw * W, qh * H) * 0.94;
        const qLeft = qx * W + (qw * W - qSide) * 0.5;
        const qTop = qy * H + (qh * H - qSide) * 0.5;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(qr.canvas, qLeft, qTop, qSide, qSide);
        ctx.restore();

        // 5. Избыточные VPRBarcode (оба кадра в горизонтальной и вертикальной зонах бланка)
        if (window.VPRBarcode?.buildFrame && window.VPRBarcode?.buildAnswersFrame) {
            const mainFrame = window.VPRBarcode.buildFrame({
                className: data.className || '',
                dateStr: data.dateStr || '',
                timeStr: data.timeStr || '',
                variantNum: variant.variantNum,
                pageNum: 3,
                flags: 1,
                student: variant.student || ''
            });
            const ansFrame = window.VPRBarcode.buildAnswersFrame({
                variantNum: variant.variantNum,
                tasks: (variant.tasks || []).map((t, idx) => ({
                    pageSide: 0,
                    y7: Math.max(0, Math.min(127, Number(t.taskId) || (idx + 1))),
                    answer: String(t.answer ?? '').toLowerCase()
                }))
            });

            const mainBarC = renderBarcodeCanvas(mainFrame, 46);
            const ansBarC = renderBarcodeCanvas(ansFrame, 46);

            // Горизонтальный пунктирный прямоугольник под QR (2 полосы друг под другом)
            const [hx, hy, hw, hh] = LAYOUT.horizBarBox;
            const hPadX = hw * W * 0.03, hPadY = hh * H * 0.09, hGap = hh * H * 0.12;
            const hDrawW = hw * W - hPadX * 2;
            const hStripH = (hh * H - hPadY * 2 - hGap) * 0.5;
            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(mainBarC, hx * W + hPadX, hy * H + hPadY, hDrawW, hStripH);
            ctx.drawImage(ansBarC, hx * W + hPadX, hy * H + hPadY + hStripH + hGap, hDrawW, hStripH);
            ctx.restore();

            // Вертикальный пунктирный прямоугольник справа (повёрнут на -90°)
            const [vx, vy, vw, vh] = LAYOUT.vertBarBox;
            const vPadX = vw * W * 0.09, vPadY = vh * H * 0.03, vGap = vw * W * 0.12;
            const vDrawLen = vh * H - vPadY * 2;
            const vStripH = (vw * W - vPadX * 2 - vGap) * 0.5;
            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.translate((vx + vw * 0.5) * W, (vy + vh * 0.5) * H);
            ctx.rotate(-Math.PI / 2);
            const boxW = vw * W;
            ctx.drawImage(mainBarC, -vDrawLen * 0.5, -boxW * 0.5 + vPadX, vDrawLen, vStripH);
            ctx.drawImage(ansBarC, -vDrawLen * 0.5, -boxW * 0.5 + vPadX + vStripH + vGap, vDrawLen, vStripH);
            ctx.restore();
        }

        // Поворачиваем в альбомный А4 (90° по часовой стрелке) без дробного масштабирования 1:1
        const padX = Math.round(H * 0.01), padY = Math.round(W * 0.01);
        const land = document.createElement('canvas');
        land.width = H + padX * 2; land.height = W + padY * 2;
        const lctx = land.getContext('2d', { alpha: false });
        lctx.fillStyle = '#fff';
        lctx.fillRect(0, 0, land.width, land.height);
        lctx.imageSmoothingEnabled = false;
        lctx.translate(land.width * 0.5, land.height * 0.5);
        lctx.rotate(Math.PI / 2);
        lctx.drawImage(c, -W * 0.5, -H * 0.5, W, H);
        return land.toDataURL('image/png');
    }

    async function appendBlankSheetsToFragment(frag, DATA, { isDuplex = false, startSheetNum = 1 } = {}) {
        let sheetNum = startSheetNum;
        const variants = Array.isArray(DATA?.variants) ? DATA.variants : [];
        for (let i = 0; i < variants.length; i++) {
            const v = variants[i];
            const dataUrl = await renderPrefilledBlankDataUrl(v, DATA, DATA.subject || 'Информатика');
            const c = document.createElement('div');
            c.className = 'sheet-container';
            c.innerHTML = `<div class="sheet-label">📄 Лист ${sheetNum++} (БЛАНК ОТВЕТОВ № 1 • Вар. ${v.variantNum} • ${esc(v.student)})</div>` +
                `<div class="page oge-blank-page" contenteditable="false"><img class="oge-blank-img" src="${dataUrl}" alt="Бланк"></div>`;
            frag.appendChild(c);

            if (isDuplex) {
                const b = document.createElement('div');
                b.className = 'sheet-container';
                b.innerHTML = `<div class="sheet-label">📄 Лист ${sheetNum++} (ОБОРОТ БЛАНКА • пусто • Вар. ${v.variantNum})</div>` +
                    `<div class="page oge-blank-back" contenteditable="false"><span class="oge-blank-back-hint">Пустая оборотная сторона (для двусторонней печати бланка)</span></div>`;
                frag.appendChild(b);
            }
        }
        return sheetNum;
    }

    // =========================================================================
    // 3. НЕЙРОСЕТЬ (VOCR) И ВЫРАВНИВАНИЕ БЛАНКА
    // =========================================================================
    let weightsPromise = null;
    async function loadOcrModel() {
        if (weightsPromise) return weightsPromise;
        weightsPromise = (async () => {
            const resp = await fetch(resolveExtUrl(WEIGHTS_PATH));
            if (!resp.ok) throw new Error(`Не найден файл весов OCR: ${WEIGHTS_PATH}`);
            const buf = await resp.arrayBuffer();
            const dv = new DataView(buf);
            if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'VOCR') {
                throw new Error('Неверный формат ocr_weights.bin');
            }
            let off = 4;
            const version = dv.getUint16(off, true); off += 2;
            const numClasses = dv.getUint16(off, true); off += 2;
            const clsLen = dv.getUint32(off, true); off += 4;
            const clsStr = utf8Dec.decode(new Uint8Array(buf, off, clsLen));
            off += clsLen;
            const classes = clsStr.split('\n');
            if (version !== 1 || classes.length !== numClasses) throw new Error('Несовместимая версия весов OCR');

            const layers = [];
            for (let l = 0; l < 5; l++) {
                const ndim = dv.getUint8(off++);
                const shape = [];
                let numel = 1;
                for (let d = 0; d < ndim; d++) {
                    const dim = dv.getUint32(off, true); off += 4;
                    shape.push(dim); numel *= dim;
                }
                const scale = dv.getFloat32(off, true); off += 4;
                const w = new Float32Array(numel);
                const q = new Int8Array(buf, off, numel);
                for (let i = 0; i < numel; i++) w[i] = q[i] * scale;
                off += numel;
                const bLen = dv.getUint32(off, true); off += 4;
                const b = new Float32Array(bLen);
                for (let i = 0; i < bLen; i++) { b[i] = dv.getFloat32(off, true); off += 4; }
                layers.push({ shape, w, b });
            }
            return { classes, layers };
        })();
        return weightsPromise;
    }

    function conv2dReluPool(inp, inC, H, W, layer) {
        const outC = layer.shape[0];
        const w = layer.w, b = layer.b;
        const pH = H >> 1, pW = W >> 1;
        const out = new Float32Array(outC * pH * pW);
        const kStrideC = inC * 9;
        for (let oc = 0; oc < outC; oc++) {
            const bias = b[oc];
            const wBase = oc * kStrideC;
            const outBase = oc * pH * pW;
            for (let py = 0; py < pH; py++) {
                for (let px = 0; px < pW; px++) {
                    let best = -1e9;
                    for (let dy = 0; dy < 2; dy++) {
                        const iy = py * 2 + dy;
                        for (let dx = 0; dx < 2; dx++) {
                            const ix = px * 2 + dx;
                            let sum = bias;
                            for (let ic = 0; ic < inC; ic++) {
                                const inOff = ic * H * W;
                                const kwOff = wBase + ic * 9;
                                for (let ky = -1; ky <= 1; ky++) {
                                    const sy = iy + ky;
                                    if (sy < 0 || sy >= H) continue;
                                    const rowOff = inOff + sy * W;
                                    const kRow = kwOff + (ky + 1) * 3;
                                    for (let kx = -1; kx <= 1; kx++) {
                                        const sx = ix + kx;
                                        if (sx >= 0 && sx < W) sum += inp[rowOff + sx] * w[kRow + kx + 1];
                                    }
                                }
                            }
                            if (sum < 0) sum = 0;
                            if (sum > best) best = sum;
                        }
                    }
                    out[outBase + py * pW + px] = best;
                }
            }
        }
        return out;
    }

    function linearLayer(inp, layer, relu = true) {
        const outDim = layer.shape[0], inDim = layer.shape[1];
        const w = layer.w, b = layer.b;
        const out = new Float32Array(outDim);
        for (let o = 0; o < outDim; o++) {
            let sum = b[o];
            const row = o * inDim;
            for (let i = 0; i < inDim; i++) sum += inp[i] * w[row + i];
            out[o] = (relu && sum < 0) ? 0 : sum;
        }
        return out;
    }

    function cnnPredict(model, input28, digitsOnly = false) {
        const x1 = conv2dReluPool(input28, 1, 28, 28, model.layers[0]);
        const x2 = conv2dReluPool(x1, model.layers[0].shape[0], 14, 14, model.layers[1]);
        const x3 = conv2dReluPool(x2, model.layers[1].shape[0], 7, 7, model.layers[2]);
        const x4 = linearLayer(x3, model.layers[3], true);
        const logits = linearLayer(x4, model.layers[4], false);
        const limit = digitsOnly ? Math.min(10, logits.length) : logits.length;
        let maxAll = -1e9, maxL = -1e9, bestIdx = 0;
        for (let i = 0; i < logits.length; i++) {
            if (logits[i] > maxAll) maxAll = logits[i];
        }
        let expSumAll = 0;
        for (let i = 0; i < logits.length; i++) expSumAll += Math.exp(logits[i] - maxAll);
        const logZ = maxAll + Math.log(expSumAll);
        const logProbs = new Float32Array(logits.length);
        for (let i = 0; i < logits.length; i++) logProbs[i] = logits[i] - logZ;

        for (let i = 0; i < limit; i++) {
            if (logits[i] > maxL) { maxL = logits[i]; bestIdx = i; }
        }
        let expSum = 0;
        for (let i = 0; i < limit; i++) expSum += Math.exp(logits[i] - maxL);
        return { char: model.classes[bestIdx], conf: 1 / expSum, logProbs };
    }

    // Поиск 4 реперных квадратов и вычисление 8-DOF гомографии (шаблон [0..1] -> пиксели скана)
    function findCornerSquare(gray, w, h, uExp, vExp) {
        const sqW = Math.max(8, Math.round(LAYOUT.cornerSize[0] * w));
        const sqH = Math.max(8, Math.round(LAYOUT.cornerSize[1] * h));
        const probeW = Math.max(6, Math.round(sqW * 0.85));
        const probeH = Math.max(6, Math.round(sqH * 0.85));
        const winRx = Math.round(w * 0.13), winRy = Math.round(h * 0.10);
        const cx0 = Math.round(uExp * w), cy0 = Math.round(vExp * h);
        const xStart = Math.max(0, cx0 - winRx), xEnd = Math.min(w - probeW, cx0 + winRx - Math.floor(probeW / 2));
        const yStart = Math.max(0, cy0 - winRy), yEnd = Math.min(h - probeH, cy0 + winRy - Math.floor(probeH / 2));

        const samp = [];
        for (let y = yStart; y <= yEnd + probeH && y < h; y += 4) {
            const row = y * w;
            for (let x = xStart; x <= xEnd + probeW && x < w; x += 4) samp.push(gray[row + x]);
        }
        samp.sort((a, b) => a - b);
        const thr = Math.min(155, Math.max(60, (samp[Math.floor(samp.length * 0.85)] || 220) - 65));

        const step = Math.max(2, Math.floor(probeW / 7));
        let bestScore = -1, bestX = cx0, bestY = cy0;
        for (let y = yStart; y <= yEnd; y += step) {
            for (let x = xStart; x <= xEnd; x += step) {
                let dark = 0, tot = 0;
                for (let dy = 1; dy < probeH - 1; dy += 2) {
                    const row = (y + dy) * w;
                    for (let dx = 1; dx < probeW - 1; dx += 2) {
                        if (gray[row + x + dx] < thr) dark++;
                        tot++;
                    }
                }
                const fill = tot ? dark / tot : 0;
                if (fill < 0.72) continue;
                let ringWhite = 0, ringTot = 0;
                const pad = Math.max(4, Math.round(sqW * 0.45));
                for (const [rx, ry] of [
                    [x - pad, y + probeH * 0.5], [x + probeW + pad, y + probeH * 0.5],
                    [x + probeW * 0.5, y - pad], [x + probeW * 0.5, y + probeH + pad]
                ]) {
                    const ix = Math.round(rx), iy = Math.round(ry);
                    if (ix >= 0 && ix < w && iy >= 0 && iy < h) {
                        ringTot++;
                        if (gray[iy * w + ix] > thr + 20) ringWhite++;
                    }
                }
                const distPen = Math.hypot(x + probeW * 0.5 - cx0, y + probeH * 0.5 - cy0) / Math.max(1, winRx) * 0.12;
                const sc = fill + (ringTot ? (ringWhite / ringTot) * 0.45 : 0) - distPen;
                if (sc > bestScore) { bestScore = sc; bestX = x; bestY = y; }
            }
        }
        if (bestScore < 0.90) return null;

        let sx = 0, sy = 0, cnt = 0;
        const rx0 = Math.max(0, bestX - 6), rx1 = Math.min(w - 1, bestX + sqW + 6);
        const ry0 = Math.max(0, bestY - 6), ry1 = Math.min(h - 1, bestY + sqH + 6);
        for (let y = ry0; y <= ry1; y++) {
            const row = y * w;
            for (let x = rx0; x <= rx1; x++) {
                if (gray[row + x] < thr) { sx += x; sy += y; cnt++; }
            }
        }
        return cnt > 20 ? [sx / cnt, sy / cnt] : [bestX + probeW * 0.5, bestY + probeH * 0.5];
    }

    function solveHomography(srcPts, dstPts) {
        // 8 уравнений для матрицы 3x3 (h22 = 1)
        const A = [], B = [];
        for (let i = 0; i < 4; i++) {
            const [u, v] = srcPts[i], [x, y] = dstPts[i];
            A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); B.push(x);
            A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); B.push(y);
        }
        const n = 8;
        for (let col = 0; col < n; col++) {
            let piv = col;
            for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
            [A[col], A[piv]] = [A[piv], A[col]];
            [B[col], B[piv]] = [B[piv], B[col]];
            if (Math.abs(A[col][col]) < 1e-10) return null;
            for (let r = col + 1; r < n; r++) {
                const f = A[r][col] / A[col][col];
                for (let c = col; c < n; c++) A[r][c] -= f * A[col][c];
                B[r] -= f * B[col];
            }
        }
        const h = new Array(9).fill(1);
        for (let r = n - 1; r >= 0; r--) {
            let s = B[r];
            for (let c = r + 1; c < n; c++) s -= A[r][c] * h[c];
            h[r] = s / A[r][r];
        }
        return h;
    }

    const applyH = (H, u, v) => {
        const z = H[6] * u + H[7] * v + H[8];
        return [(H[0] * u + H[1] * v + H[2]) / z, (H[3] * u + H[4] * v + H[5]) / z];
    };

    function solveAffine3(src3, dst3) {
        const [u0, v0] = src3[0], [u1, v1] = src3[1], [u2, v2] = src3[2];
        const det = u0 * (v1 - v2) - v0 * (u1 - u2) + (u1 * v2 - u2 * v1);
        if (Math.abs(det) < 1e-10) return null;
        const solve1 = (z0, z1, z2) => [
            (z0 * (v1 - v2) - v0 * (z1 - z2) + (z1 * v2 - z2 * v1)) / det,
            (u0 * (z1 - z2) - z0 * (u1 - u2) + (u1 * z2 - u2 * z1)) / det,
            (u0 * (v1 * z2 - v2 * z1) - v0 * (u1 * z2 - u2 * z1) + z0 * (u1 * v2 - u2 * v1)) / det
        ];
        const [a, b, c] = solve1(dst3[0][0], dst3[1][0], dst3[2][0]);
        const [d, e, f] = solve1(dst3[0][1], dst3[1][1], dst3[2][1]);
        return [a, b, c, d, e, f, 0, 0, 1];
    }

    function computePageHomography(gray, w, h) {
        const c = LAYOUT.corners;
        const pairs = [
            [c.TL, findCornerSquare(gray, w, h, c.TL[0], c.TL[1])],
            [c.TR, findCornerSquare(gray, w, h, c.TR[0], c.TR[1])],
            [c.BL, findCornerSquare(gray, w, h, c.BL[0], c.BL[1])],
            [c.BR, findCornerSquare(gray, w, h, c.BR[0], c.BR[1])]
        ].filter(p => p[1]);
        if (pairs.length === 4) {
            const H = solveHomography(pairs.map(p => p[0]), pairs.map(p => p[1]));
            if (H) return { H, cornersFound: 4 };
        }
        if (pairs.length === 3) {
            const H = solveAffine3(pairs.map(p => p[0]), pairs.map(p => p[1]));
            if (H) return { H, cornersFound: 3 };
        }
        return { H: [w, 0, 0, 0, h, 0, 0, 0, 1], cornersFound: pairs.length };
    }

    function shiftIn28(src, dx, dy) {
        const out = new Float32Array(784);
        for (let y = 0; y < 28; y++) {
            const sy = y - dy;
            if (sy < 0 || sy >= 28) continue;
            const sRow = sy * 28, dRow = y * 28;
            for (let x = 0; x < 28; x++) {
                const sx = x - dx;
                if (sx >= 0 && sx < 28) out[dRow + x] = src[sRow + sx];
            }
        }
        return out;
    }

    function recognizeCell(gray, w, h, H, u0, v0, cw, ch, model, digitsOnly = false) {
        const padX = -cw * 0.25, padY = -ch * 0.35;
        const sw = 44, sh = 64;
        const patch = new Float32Array(sw * sh);
        const vals = [];
        for (let py = 0; py < sh; py++) {
            const v = v0 + padY + ((py + 0.5) / sh) * (ch - 2 * padY);
            for (let px = 0; px < sw; px++) {
                const u = u0 + padX + ((px + 0.5) / sw) * (cw - 2 * padX);
                const [sx, sy] = applyH(H, u, v);
                const fx0 = Math.max(0, Math.min(w - 1, Math.floor(sx)));
                const fy0 = Math.max(0, Math.min(h - 1, Math.floor(sy)));
                const fx1 = Math.min(w - 1, fx0 + 1);
                const fy1 = Math.min(h - 1, fy0 + 1);
                const dx = Math.max(0, Math.min(1, sx - fx0));
                const dy = Math.max(0, Math.min(1, sy - fy0));
                const r0 = fy0 * w, r1 = fy1 * w;
                const v00 = gray[r0 + fx0], v10 = gray[r0 + fx1];
                const v01 = gray[r1 + fx0], v11 = gray[r1 + fx1];
                const val = (v00 * (1 - dx) + v10 * dx) * (1 - dy) + (v01 * (1 - dx) + v11 * dx) * dy;
                patch[py * sw + px] = val;
                vals.push(val);
            }
        }
        vals.sort((a, b) => a - b);
        const bg = vals[Math.floor(vals.length * 0.85)] || 245;
        const denom = Math.max(35, bg);
        const ink = new Float32Array(sw * sh);
        for (let i = 0; i < ink.length; i++) {
            const f = Math.max(0, (bg - patch[i]) / denom);
            ink[i] = f > 0.18 ? f : 0;
        }
        for (let y = 0; y < sh; y++) {
            for (let x = 0; x < sw; x++) {
                const idx = y * sw + x;
                if (ink[idx] <= 0) continue;
                let nbr = 0;
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        if (!dx && !dy) continue;
                        const ny = y + dy, nx = x + dx;
                        if (ny >= 0 && ny < sh && nx >= 0 && nx < sw && ink[ny * sw + nx] > 0) nbr++;
                    }
                }
                if (nbr === 0 && ink[idx] < 0.55) ink[idx] = 0;
            }
        }

        // Оставляем только 8-связные компоненты, принадлежащие этой клетке (>=50% по X, >=40% по Y с запасом вниз и ядро)
        const bx0 = Math.round((0.25 / 1.50) * sw);
        const bx1 = Math.round((1.25 / 1.50) * sw);
        const by0 = Math.round((0.35 / 1.70) * sh);
        const by1 = Math.round((1.35 / 1.70) * sh);
        const cx0 = bx0 + 3, cx1 = bx1 - 3;
        const cy0 = by0 + 3, cy1 = by1 - 3;
        const visited = new Uint8Array(sw * sh);
        const kept = new Float32Array(sw * sh);
        const stack = [];
        let keptCnt = 0, coreCnt = 0, maxInk = 0;
        let xMin = sw, xMax = -1, yMin = sh, yMax = -1;

        for (let sy = 0; sy < sh; sy++) {
            for (let sx = 0; sx < sw; sx++) {
                const sIdx = sy * sw + sx;
                if (visited[sIdx] || ink[sIdx] <= 0.12) continue;
                visited[sIdx] = 1;
                stack.length = 0;
                stack.push(sIdx);
                const comp = [];
                let compCore = 0, inBoxX = 0, inBoxY = 0;
                for (let ptr = 0; ptr < stack.length; ptr++) {
                    const cur = stack[ptr];
                    comp.push(cur);
                    const cy = Math.floor(cur / sw), cx = cur - cy * sw;
                    if (cx >= bx0 && cx <= bx1) inBoxX++;
                    if (cy >= by0 - 2 && cy <= by1 + 4) inBoxY++;
                    if (cx >= cx0 && cx <= cx1 && cy >= cy0 && cy <= cy1) compCore++;
                    for (let dy = -1; dy <= 1; dy++) {
                        const ny = cy + dy;
                        if (ny < 0 || ny >= sh) continue;
                        for (let dx = -1; dx <= 1; dx++) {
                            if (!dx && !dy) continue;
                            const nx = cx + dx;
                            if (nx < 0 || nx >= sw) continue;
                            const nIdx = ny * sw + nx;
                            if (!visited[nIdx] && ink[nIdx] > 0.12) {
                                visited[nIdx] = 1;
                                stack.push(nIdx);
                            }
                        }
                    }
                }
                if ((inBoxX * 2 >= comp.length) && (inBoxY * 5 >= comp.length * 2) && compCore >= 6) {
                    for (let k = 0; k < comp.length; k++) {
                        const cIdx = comp[k];
                        const v = ink[cIdx];
                        kept[cIdx] = v;
                        keptCnt++;
                        if (v > maxInk) maxInk = v;
                        const cy = Math.floor(cIdx / sw), cx = cIdx - cy * sw;
                        if (cx >= cx0 && cx <= cx1 && cy >= cy0 && cy <= cy1) coreCnt++;
                        if (cx < xMin) xMin = cx; if (cx > xMax) xMax = cx;
                        if (cy < yMin) yMin = cy; if (cy > yMax) yMax = cy;
                    }
                }
            }
        }
        if (keptCnt < 16 || coreCnt < 10 || maxInk < 0.30 || xMax < xMin) {
            return { empty: true, char: '', conf: 1, logProbs: null };
        }

        let bw = xMax - xMin + 1, bh = yMax - yMin + 1;
        const buildDilated = () => {
            const dil = new Float32Array(bw * bh);
            for (let y = 0; y < bh; y++) {
                const gy = yMin + y;
                for (let x = 0; x < bw; x++) {
                    const gx = xMin + x;
                    let best = 0;
                    for (let dy = -1; dy <= 1; dy++) {
                        const ny = gy + dy;
                        if (ny < 0 || ny >= sh) continue;
                        for (let dx = -1; dx <= 1; dx++) {
                            const nx = gx + dx;
                            if (nx < 0 || nx >= sw) continue;
                            const wgt = (!dx || !dy) ? 1.0 : 0.7;
                            const v = kept[ny * sw + nx] * wgt;
                            if (v > best) best = v;
                        }
                    }
                    dil[y * bw + x] = best;
                }
            }
            return dil;
        };

        const rasterizeTo28 = (arr, arrW, arrH, ox0, oy0) => {
            const scale = 20.0 / Math.max(bw, bh);
            const nw = Math.max(1, Math.round(bw * scale));
            const nh = Math.max(1, Math.round(bh * scale));
            const ox = Math.floor((28 - nw) / 2), oy = Math.floor((28 - nh) / 2);
            const out28 = new Float32Array(28 * 28);
            let peak = 0;
            for (let y = 0; y < nh; y++) {
                const sy = oy0 + ((y + 0.5) / nh) * bh - 0.5;
                const y0 = Math.max(oy0, Math.min(oy0 + bh - 1, Math.floor(sy)));
                const y1 = Math.max(oy0, Math.min(oy0 + bh - 1, y0 + 1));
                const fy = Math.max(0, Math.min(1, sy - y0));
                for (let x = 0; x < nw; x++) {
                    const sx = ox0 + ((x + 0.5) / nw) * bw - 0.5;
                    const x0 = Math.max(ox0, Math.min(ox0 + bw - 1, Math.floor(sx)));
                    const x1 = Math.max(ox0, Math.min(ox0 + bw - 1, x0 + 1));
                    const fx = Math.max(0, Math.min(1, sx - x0));
                    const v00 = arr[y0 * arrW + x0], v10 = arr[y0 * arrW + x1];
                    const v01 = arr[y1 * arrW + x0], v11 = arr[y1 * arrW + x1];
                    const val = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
                    out28[(oy + y) * 28 + (ox + x)] = val;
                    if (val > peak) peak = val;
                }
            }
            if (peak > 0.05) {
                for (let i = 0; i < out28.length; i++) out28[i] /= peak;
            }
            return out28;
        };

        // Адаптивное утолщение очень тонких штрихов (шариковая ручка) без заплывания петель
        const useDil = (keptCnt / (bw * bh)) < 0.20;
        const in28 = useDil
            ? rasterizeTo28(buildDilated(), bw, bh, 0, 0)
            : rasterizeTo28(kept, sw, sh, xMin, yMin);

        const basePred = cnnPredict(model, in28, digitsOnly);
        if (basePred.conf >= 0.82) {
            return { empty: false, char: basePred.char, conf: basePred.conf, logProbs: basePred.logProbs };
        }

        // Честный TTA для пограничных клеток: микросдвиги ±1px и альтернативная толщина штриха
        const in28Alt = useDil
            ? rasterizeTo28(kept, sw, sh, xMin, yMin)
            : rasterizeTo28(buildDilated(), bw, bh, 0, 0);
        const variants = [
            shiftIn28(in28, -1, 0),
            shiftIn28(in28, 1, 0),
            shiftIn28(in28, 0, -1),
            shiftIn28(in28, 0, 1),
            in28Alt
        ];
        const nCls = basePred.logProbs.length;
        const avgP = new Float32Array(nCls);
        for (let c = 0; c < nCls; c++) avgP[c] = 2 * Math.exp(basePred.logProbs[c]);
        for (const v of variants) {
            const p = cnnPredict(model, v, digitsOnly);
            for (let c = 0; c < nCls; c++) avgP[c] += Math.exp(p.logProbs[c]);
        }
        const denomW = 2 + variants.length;
        const avgLogProbs = new Float32Array(nCls);
        const limit = digitsOnly ? Math.min(10, nCls) : nCls;
        let bestIdx = 0, bestP = -1, sumLimit = 0;
        for (let c = 0; c < nCls; c++) {
            avgP[c] /= denomW;
            avgLogProbs[c] = Math.log(Math.max(1e-9, avgP[c]));
            if (c < limit) {
                sumLimit += avgP[c];
                if (avgP[c] > bestP) { bestP = avgP[c]; bestIdx = c; }
            }
        }
        return {
            empty: false,
            char: model.classes[bestIdx],
            conf: sumLimit > 0 ? bestP / sumLimit : basePred.conf,
            logProbs: avgLogProbs
        };
    }

    function getScriptGroups(model) {
        if (model._scriptGroups) return model._scriptGroups;
        const digits = [], num = [], cyr = [], lat = [];
        const homoglyphCyr = new Set('АВЕКМНОРСТХ'.split(''));
        for (let i = 0; i < model.classes.length; i++) {
            const ch = model.classes[i];
            if (ch >= '0' && ch <= '9') digits.push(i);
            if ((ch >= '0' && ch <= '9') || ch === '-' || ch === ',') num.push(i);
            if (ch >= 'А' && ch <= 'Я') cyr.push(i);
            if ((ch >= 'A' && ch <= 'Z') || homoglyphCyr.has(ch)) lat.push(i);
        }
        model._scriptGroups = {
            digits,
            num,
            cyr,
            lat,
            minusIdx: model.classes.indexOf('-'),
            commaIdx: model.classes.indexOf(',')
        };
        return model._scriptGroups;
    }

    function inferAllowedScript(expectedAnswer) {
        const s = String(expectedAnswer ?? '').trim().toUpperCase().replace(/Ё/g, 'Е');
        if (!s) return null;
        const hasDigit = /[0-9]/.test(s);
        const hasCyr = /[А-Я]/.test(s);
        const hasLat = /[A-Z]/.test(s);
        const allowComma = s.includes(',');
        const allowMinus = s.includes('-');
        if (hasDigit && !hasCyr && !hasLat) return { mode: 'num', allowMinus: true, allowComma };
        if (hasCyr && !hasDigit && !hasLat) return { mode: 'cyr', allowMinus: false, allowComma: false };
        if (hasLat && !hasDigit && !hasCyr) return { mode: 'lat', allowMinus: false, allowComma: false };
        return { mode: 'custom', hasDigit, hasCyr, hasLat, allowMinus, allowComma };
    }

    const HOMOGLYPH_TO_CANON = {
        A: 'А', B: 'В', E: 'Е', K: 'К', M: 'М', H: 'Н', O: 'О', P: 'Р', C: 'С', T: 'Т', X: 'Х'
    };

    function tryApplyBorderlineHint(activeCells, idxList, decodedText, expectedAnswer, model, scriptConstraint) {
        if (!expectedAnswer || !scriptConstraint || scriptConstraint.mode === 'num') return null;
        const expUpper = String(expectedAnswer).trim().toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, '');
        const expCanon = expUpper.replace(/[ABEKMHOPCTX]/g, ch => HOMOGLYPH_TO_CANON[ch] || ch);
        if (expCanon.length < 4 || decodedText === expCanon || normalizeForOgeCompare(decodedText, expUpper).equal) {
            return null;
        }

        const nonEmpty = activeCells.filter(r => !r.empty && r.logProbs);
        if (nonEmpty.length !== expCanon.length || decodedText.length !== expCanon.length) return null;

        const diffs = [];
        for (let i = 0; i < expCanon.length; i++) {
            if (decodedText[i] !== expCanon[i]) diffs.push(i);
        }
        const maxDiffs = expCanon.length >= 6 ? 2 : 1;
        if (diffs.length < 1 || diffs.length > maxDiffs) return null;

        for (const pos of diffs) {
            const expIdx = model.classes.indexOf(expCanon[pos]);
            if (expIdx < 0) return null;
            const lp = nonEmpty[pos].logProbs;
            let sumP = 0, pTop = 0, pExpRaw = 0;
            const probs = [];
            for (let k = 0; k < idxList.length; k++) {
                const ci = idxList[k];
                const p = Math.exp(lp[ci]);
                sumP += p;
                if (p > pTop) pTop = p;
                if (ci === expIdx) pExpRaw = p;
                probs.push(p);
            }
            if (sumP <= 0) return null;
            const pTopNorm = pTop / sumP;
            const pExpNorm = pExpRaw / sumP;
            let rank = 1;
            for (let k = 0; k < probs.length; k++) {
                if (probs[k] > pExpRaw) rank++;
            }
            if (rank > 3 || pExpNorm < 0.08 || pTopNorm >= 0.95) return null;
        }
        return { text: expCanon, hintRawText: decodedText };
    }

    function readCellSpan(gray, w, h, H, cellsX, y0, ch, model, trimTrailing = true, digitsOnly = false, scriptConstraint = null, expectedAnswer = null) {
        const results = [];
        for (const [cx, cw] of cellsX) {
            results.push(recognizeCell(gray, w, h, H, cx, y0, cw, ch, model, digitsOnly));
        }
        let endIdx = results.length;
        if (trimTrailing) {
            while (endIdx > 0 && results[endIdx - 1].empty) endIdx--;
        }
        const active = results.slice(0, endIdx);

        if (digitsOnly) {
            let minConf = 1;
            const chars = active.map(r => {
                if (!r.empty && r.conf < minConf) minConf = r.conf;
                return r.empty ? ' ' : r.char;
            });
            let str = chars.join('');
            if (trimTrailing) str = str.replace(/\s+$/, '');
            return { text: str, minConf };
        }

        const nonEmptyCount = active.filter(r => !r.empty && r.logProbs).length;
        if (!nonEmptyCount) return { text: '', minConf: 1 };

        const lastNonEmptyPos = active.reduce((acc, r, idx) => (!r.empty ? idx : acc), -1);
        const groups = getScriptGroups(model);
        const evalScript = (idxList, { isNum = false, allowMinus = true, allowComma = true } = {}, prior = 0) => {
            let sumLp = 0, minConf = 1;
            const chars = [];
            for (let pos = 0; pos < active.length; pos++) {
                const r = active[pos];
                if (r.empty || !r.logProbs) {
                    chars.push(' ');
                    continue;
                }
                let bestIdx = -1, bestLp = -1e9;
                for (let k = 0; k < idxList.length; k++) {
                    const ci = idxList[k];
                    const sym = model.classes[ci];
                    if (sym === '-' && (!allowMinus || (isNum && pos > 0))) continue;
                    if (sym === ',' && (!allowComma || (isNum && (pos === 0 || pos >= lastNonEmptyPos)))) continue;
                    const lp = r.logProbs[ci];
                    if (lp > bestLp) { bestLp = lp; bestIdx = ci; }
                }
                if (bestIdx < 0) bestIdx = idxList[0];
                sumLp += bestLp;
                const p = Math.exp(bestLp);
                if (p < minConf) minConf = p;
                chars.push(model.classes[bestIdx]);
            }
            const rawStr = chars.join('');
            return {
                score: (sumLp / nonEmptyCount) + prior,
                text: trimTrailing ? rawStr.replace(/\s+/g, '') : rawStr,
                minConf
            };
        };

        if (scriptConstraint) {
            let idxList = groups.cyr, opts = { isNum: false, allowMinus: false, allowComma: false };
            if (scriptConstraint.mode === 'num') {
                idxList = groups.num;
                opts = { isNum: true, allowMinus: scriptConstraint.allowMinus, allowComma: scriptConstraint.allowComma };
            } else if (scriptConstraint.mode === 'lat') {
                idxList = groups.lat;
            } else if (scriptConstraint.mode !== 'cyr') {
                const customSet = new Set();
                if (scriptConstraint.hasDigit) groups.digits.forEach(i => customSet.add(i));
                if (scriptConstraint.hasCyr) groups.cyr.forEach(i => customSet.add(i));
                if (scriptConstraint.hasLat) groups.lat.forEach(i => customSet.add(i));
                if (scriptConstraint.allowMinus && groups.minusIdx >= 0) customSet.add(groups.minusIdx);
                if (scriptConstraint.allowComma && groups.commaIdx >= 0) customSet.add(groups.commaIdx);
                idxList = customSet.size ? Array.from(customSet) : groups.cyr;
                opts = { isNum: false, allowMinus: scriptConstraint.allowMinus, allowComma: scriptConstraint.allowComma };
            }
            const res = evalScript(idxList, opts);
            const hinted = (!digitsOnly && expectedAnswer)
                ? tryApplyBorderlineHint(active, idxList, res.text, expectedAnswer, model, scriptConstraint)
                : null;
            if (hinted) {
                return { text: hinted.text, minConf: res.minConf, borderlineHinted: true, hintRawText: hinted.hintRawText };
            }
            return { text: res.text, minConf: res.minConf, borderlineHinted: false, hintRawText: null };
        }

        const candNum = evalScript(groups.num, { isNum: true, allowMinus: true, allowComma: true }, 0.15);
        const candCyr = evalScript(groups.cyr, { isNum: false, allowMinus: false, allowComma: false }, 0.10);
        const candLat = evalScript(groups.lat, { isNum: false, allowMinus: false, allowComma: false }, -0.55);
        let best = candNum;
        if (candCyr.score > best.score) best = candCyr;
        if (candLat.score > best.score) best = candLat;
        return { text: best.text, minConf: best.minConf };
    }

    function cropRowPreview(canvas, H, uStart, vStart, uEnd, vEnd) {
        const [x0, y0] = applyH(H, uStart, vStart);
        const [x1, y1] = applyH(H, uEnd, vEnd);
        const sx = Math.max(0, Math.floor(Math.min(x0, x1) - 6));
        const sy = Math.max(0, Math.floor(Math.min(y0, y1) - 4));
        const ex = Math.min(canvas.width, Math.ceil(Math.max(x0, x1) + 6));
        const ey = Math.min(canvas.height, Math.ceil(Math.max(y0, y1) + 4));
        const cw = Math.max(10, ex - sx), ch = Math.max(10, ey - sy);
        const c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        c.getContext('2d').drawImage(canvas, sx, sy, cw, ch, 0, 0, cw, ch);
        return c.toDataURL('image/jpeg', 0.85);
    }

    async function runBlankOcrOnCanvas(rotCanvas, taskCount, expectedTasks = null) {
        const core = window.VPRScannerCore;
        const w = rotCanvas.width, h = rotCanvas.height;
        const rgba = rotCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
        const gray = core
            ? core.canvasToGray(rotCanvas).gray
            : (() => {
                const g = new Uint8Array(w * h);
                for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
                return g;
            })();
        const ocrGray = new Uint8Array(w * h);
        for (let i = 0, p = 0; i < ocrGray.length; i++, p += 4) {
            ocrGray[i] = Math.min(rgba[p], rgba[p + 1], rgba[p + 2]);
        }

        const { H, cornersFound } = computePageHomography(gray, w, h);
        const model = await loadOcrModel();
        const cnt = Math.max(1, Math.min(12, taskCount || 12));

        const rows = [];
        for (let i = 0; i < cnt; i++) {
            const [ry, rh] = LAYOUT.answers.rowsY[i];
            const expAns = expectedTasks?.[i]?.answer ?? null;
            const constraint = inferAllowedScript(expAns);
            const read = readCellSpan(ocrGray, w, h, H, LAYOUT.answers.cellsX, ry, rh, model, true, false, constraint, expAns);
            const c0 = LAYOUT.answers.cellsX[0], cLast = LAYOUT.answers.cellsX[LAYOUT.answers.cellsX.length - 1];
            const img = cropRowPreview(rotCanvas, H, Math.max(0.02, c0[0] - 0.03), ry - 0.004, cLast[0] + cLast[1] + 0.008, ry + rh + 0.004);
            rows.push({
                num: i + 1,
                rawText: read.text,
                minConf: read.minConf,
                borderlineHinted: Boolean(read.borderlineHinted),
                hintRawText: read.hintRawText || null,
                img
            });
        }

        const replacements = [];
        const ambiguousReplacements = [];
        for (let rIdx = 0; rIdx < LAYOUT.replacements.rows.length; rIdx++) {
            const rr = LAYOUT.replacements.rows[rIdx];
            const numRead = readCellSpan(ocrGray, w, h, H, rr.numX, rr.y, rr.h, model, false, true);
            const numTrim = numRead.text.trim();
            const parsedNum = /^\d{1,2}$/.test(numTrim.replace(/\s+/g, '')) ? parseInt(numTrim.replace(/\s+/g, ''), 10) : NaN;
            const repExpAns = (Number.isInteger(parsedNum) && parsedNum >= 1 && parsedNum <= cnt)
                ? (expectedTasks?.[parsedNum - 1]?.answer ?? null)
                : null;
            const repConstraint = repExpAns !== null ? inferAllowedScript(repExpAns) : null;
            const ansRead = readCellSpan(ocrGray, w, h, H, rr.ansX, rr.y, rr.h, model, true, false, repConstraint, repExpAns);
            const ansTrim = ansRead.text.trim();
            if (!numTrim && !ansTrim) continue;

            const cFirst = rr.numX[0], cLast = rr.ansX[rr.ansX.length - 1];
            const img = cropRowPreview(rotCanvas, H, cFirst[0] - 0.006, rr.y - 0.004, cLast[0] + cLast[1] + 0.006, rr.y + rr.h + 0.004);
            if (Number.isInteger(parsedNum) && parsedNum >= 1 && parsedNum <= cnt && ansTrim) {
                replacements.push({
                    slot: rIdx + 1,
                    targetNum: parsedNum,
                    answer: ansRead.text,
                    borderlineHinted: Boolean(ansRead.borderlineHinted),
                    hintRawText: ansRead.hintRawText || null,
                    img
                });
            } else {
                ambiguousReplacements.push({ slot: rIdx + 1, rawNum: numTrim, rawAns: ansRead.text, img });
            }
        }

        // Применяем замены по официальному порядку (последняя действительная замена перезаписывает более ранние)
        const appliedByNum = new Map();
        for (const rep of replacements) appliedByNum.set(rep.targetNum, rep);

        const effectiveRows = rows.map(r => {
            const rep = appliedByNum.get(r.num);
            return {
                num: r.num,
                rawText: r.rawText,
                replacedBy: rep ? rep.answer : null,
                effectiveText: rep ? rep.answer : r.rawText,
                borderlineHinted: rep ? Boolean(rep.borderlineHinted) : Boolean(r.borderlineHinted),
                hintRawText: rep ? (rep.hintRawText || null) : (r.hintRawText || null),
                img: r.img,
                replImg: rep ? rep.img : null
            };
        });

        return { cornersFound, rows: effectiveRows, ambiguousReplacements };
    }

    // =========================================================================
    // 4. ДЕТЕКЦИЯ БЛАНКА НА СКАНЕ (QR + FALLBACK VPRBarcode)
    // =========================================================================
    function tryScanQrOnCanvas(canvas) {
        if (typeof window.jsQR !== 'function') return null;
        if (canvas.height <= canvas.width) return null; // Бланк должен быть в портретной ориентации
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const W = canvas.width, H = canvas.height;
        const isUprightQr = (hit) => {
            const loc = hit?.location;
            if (!loc?.topLeftCorner || !loc?.topRightCorner) return false;
            const dx = loc.topRightCorner.x - loc.topLeftCorner.x;
            const dy = loc.topRightCorner.y - loc.topLeftCorner.y;
            return dx > Math.abs(dy) * 0.6 && loc.topLeftCorner.x < W * 0.45 && loc.topLeftCorner.y < H * 0.40;
        };

        // Сначала проверяем зону QR (левый верхний квадрант)
        const qW = Math.min(W, Math.round(W * 0.36)), qH = Math.min(H, Math.round(H * 0.30));
        if (qW > 40 && qH > 40) {
            const im = ctx.getImageData(0, 0, qW, qH);
            const hit = window.jsQR(im.data, qW, qH, { inversionAttempts: 'dontInvert' });
            if (hit?.data && isUprightQr(hit)) {
                const dec = decodeBlankQR(hit.data);
                if (dec) return dec;
            }
        }
        // Fallback по всему листу, но принимаем только прямо ориентированный QR в верхней-левой части
        const full = ctx.getImageData(0, 0, W, H);
        const hitFull = window.jsQR(full.data, W, H, { inversionAttempts: 'attemptBoth' });
        if (hitFull?.data && isUprightQr(hitFull)) {
            return decodeBlankQR(hitFull.data);
        }
        return null;
    }

    function tryDecodeBlankBarcodes(rotCanvas) {
        const core = window.VPRScannerCore;
        if (!core || !window.VPRBarcode) return { main: null, answers: null };
        let main = null, answers = null, knownSkewDeg = 0, hasSkew = false;
        const w = rotCanvas.width, h = rotCanvas.height;

        const rotateSmall = (src, deg) => {
            if (!deg || Math.abs(deg) < 0.2) return src;
            const c = document.createElement('canvas');
            c.width = src.width; c.height = src.height;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
            ctx.translate(c.width * 0.5, c.height * 0.5);
            ctx.rotate((deg * Math.PI) / 180);
            ctx.drawImage(src, -src.width * 0.5, -src.height * 0.5);
            return c;
        };

        const scanCrop = (cropC, deskewDeg = 0) => {
            const up = (w < 2800) ? 2 : 1;
            let src = cropC;
            if (up > 1) {
                src = document.createElement('canvas');
                src.width = cropC.width * up; src.height = cropC.height * up;
                src.getContext('2d', { willReadFrequently: true }).drawImage(cropC, 0, 0, src.width, src.height);
            }
            src = rotateSmall(src, deskewDeg);
            const cg = core.canvasToGray(src);
            for (const cand of core.findStripeCandidates(cg.gray, cg.w, cg.h, 0, cg.h - 1)) {
                const r = core.tryDecodeCandidate(cg.gray, cg.w, cg.h, cand);
                if (!r) continue;
                if (!hasSkew && Number.isFinite(r.skewDeg)) { knownSkewDeg = r.skewDeg; hasSkew = true; }
                if (r.decoded.kind === 'main' && !main) main = r.decoded;
                if (r.decoded.kind === 'answers' && !answers) answers = r.decoded;
            }
        };

        // 1) Горизонтальный прямоугольник под QR-кодом
        const hx0 = Math.max(0, Math.floor(w * 0.05)), hy0 = Math.max(0, Math.floor(h * 0.10));
        const hw = Math.min(w - hx0, Math.ceil(w * 0.32)), hh = Math.min(h - hy0, Math.ceil(h * 0.12));
        let hc = null;
        if (hw > 40 && hh > 20) {
            hc = document.createElement('canvas');
            hc.width = hw; hc.height = hh;
            hc.getContext('2d', { willReadFrequently: true }).drawImage(rotCanvas, hx0, hy0, hw, hh, 0, 0, hw, hh);
            scanCrop(hc, 0);
            if (hasSkew && (!main || !answers)) scanCrop(hc, -knownSkewDeg);
        }

        // 2) Вертикальный прямоугольник справа в шапке (поворот на +90° по часовой стрелке)
        if (!main || !answers) {
            const vx0 = Math.max(0, Math.floor(w * 0.85)), vy0 = 0;
            const vw = Math.min(w - vx0, Math.ceil(w * 0.15)), vh = Math.min(h, Math.ceil(h * 0.23));
            if (vw > 20 && vh > 40) {
                const vc = document.createElement('canvas');
                vc.width = vh; vc.height = vw;
                const vctx = vc.getContext('2d', { willReadFrequently: true });
                vctx.translate(vc.width * 0.5, vc.height * 0.5);
                vctx.rotate(Math.PI / 2);
                vctx.drawImage(rotCanvas, vx0, vy0, vw, vh, -vw * 0.5, -vh * 0.5, vw, vh);
                scanCrop(vc, hasSkew ? -knownSkewDeg : 0);
                if (hasSkew && (!main || !answers)) scanCrop(vc, -knownSkewDeg);
                if (!main || !answers) {
                    for (const ang of [-2.5, 2.5, -4.5, 4.5]) {
                        scanCrop(vc, ang);
                        if (main && answers) break;
                    }
                }
            }
        }
        // Повторный проход по горизонтальному блоку, если угол узнали только из вертикального
        if (hc && hasSkew && (!main || !answers)) scanCrop(hc, -knownSkewDeg);
        return { main, answers };
    }

    async function tryDecodeBlank(workCanvas, baseRes) {
        const core = window.VPRScannerCore;
        if (!core) return null;

        for (const deg of [0, 180, 90, 270]) {
            const rotC = core.createRotatedCanvas(workCanvas, deg);
            if (rotC.height <= rotC.width) continue;
            const qrData = tryScanQrOnCanvas(rotC);
            let barFallback = null;
            if (!qrData) {
                // Если базовый сканер уже нашёл бланк на каком-то углу, или проверяем полосы в зонах бланка
                const fb = tryDecodeBlankBarcodes(rotC);
                if (fb.main?.pageNum === 3 || (fb.answers && baseRes?.main?.pageNum === 3)) {
                    barFallback = fb;
                }
            }
            if (!qrData && !barFallback) continue;

            const src = qrData || {};
            const main = {
                kind: 'main',
                version: 1,
                pageNum: 3,
                flags: 1,
                dateStr: src.dateStr || barFallback?.main?.dateStr || baseRes?.main?.dateStr || '',
                timeStr: src.timeStr || barFallback?.main?.timeStr || baseRes?.main?.timeStr || '',
                variantNum: src.variantNum || barFallback?.main?.variantNum || barFallback?.answers?.variantNum || baseRes?.main?.variantNum || 0,
                className: src.className || barFallback?.main?.className || baseRes?.main?.className || '',
                student: src.student || barFallback?.main?.student || baseRes?.main?.student || ''
            };
            const tasks = qrData
                ? qrData.tasks
                : (barFallback?.answers?.tasks || baseRes?.answers?.tasks || []).map((t, i) => ({
                    num: i + 1,
                    taskId: t.y7 || (i + 1),
                    answer: t.answer
                }));
            const answers = { kind: 'answers', version: 2, variantNum: main.variantNum, tasks };
            const blankOcr = await runBlankOcrOnCanvas(rotC, tasks.length || 10, tasks);

            return {
                found: true,
                isBlank: true,
                rotDeg: deg,
                main,
                answers,
                blankOcr,
                previewDataUrl: core.makeThumbDataUrl(rotC)
            };
        }
        return null;
    }

    async function runBlankOcrOnManualPage(srcCanvas, rotDeg, taskCount, expectedTasks = null) {
        const core = window.VPRScannerCore;
        const rotC = core ? core.createRotatedCanvas(srcCanvas, rotDeg) : srcCanvas;
        const blankOcr = await runBlankOcrOnCanvas(rotC, taskCount || 10, expectedTasks);
        return { blankOcr, previewDataUrl: core ? core.makeThumbDataUrl(rotC) : rotC.toDataURL('image/jpeg', 0.85) };
    }

    // =========================================================================
    // 5. ПРАВИЛА СВЕРКИ ОГЭ, ОЦЕНИВАНИЕ И ИНТЕРФЕЙС ПРОВЕРКИ
    // =========================================================================
    const HOMOGLYPHS = {
        'A': 'А', 'B': 'В', 'E': 'Е', 'K': 'К', 'M': 'М', 'H': 'Н', 'O': 'О', 'P': 'Р', 'C': 'С', 'T': 'Т', 'X': 'Х',
        'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X'
    };
    const CYR_RE = /[А-ЯЁ]/;
    const LAT_RE = /[A-Z]/;

    function normalizeForOgeCompare(recognized, expected) {
        const exp = String(expected ?? '').trim().toUpperCase().replace(/Ё/g, 'Е');
        const rec = String(recognized ?? '').trim().toUpperCase().replace(/Ё/g, 'Е');
        if (!rec || !exp) return { rec, exp, equal: rec === exp && exp.length > 0 };

        const expHasCyr = CYR_RE.test(exp), expHasLat = LAT_RE.test(exp);
        const expIsNumeric = /^[0-9,\-]+$/.test(exp);
        let mapped = '';
        for (let i = 0; i < rec.length; i++) {
            const ch = rec[i];
            const ech = exp[i] || '';
            if (ech && HOMOGLYPHS[ch] === ech) mapped += ech;
            else if (expIsNumeric && ch === 'З') mapped += '3';
            else if (expIsNumeric && ch === 'О') mapped += '0';
            else if (expHasCyr && !expHasLat && LAT_RE.test(ch) && HOMOGLYPHS[ch]) mapped += HOMOGLYPHS[ch];
            else if (expHasLat && !expHasCyr && CYR_RE.test(ch) && HOMOGLYPHS[ch]) mapped += HOMOGLYPHS[ch];
            else mapped += ch;
        }
        return { rec: mapped, exp, equal: mapped === exp };
    }

    function defaultThresholds(maxScore) {
        const m = Math.max(1, Math.round(maxScore));
        let t5 = Math.min(m, Math.max(3, Math.ceil(m * 17 / 21)));
        let t4 = Math.min(t5 - 1, Math.max(2, Math.ceil(m * 11 / 21)));
        let t3 = Math.min(t4 - 1, Math.max(1, Math.ceil(m * 5 / 21)));
        if (m < 4) { t5 = m; t4 = Math.max(1, m - 1); t3 = Math.max(1, m - 2); }
        return { t5, t4, t3 };
    }

    function computeGrade(score, cfg) {
        if (score >= cfg.t5) return 5;
        if (score >= cfg.t4) return 4;
        if (score >= cfg.t3) return 3;
        return 2;
    }

    function evaluateStudentGroup(grp, gradingConfig) {
        const blankPg = grp.pages.find(p => p.isBlank || p.manualAssign?.side === 'blank');
        const ansTasks = grp.answersData?.tasks || [];
        const ocrRows = blankPg?.blankOcr?.rows || [];
        const overrides = grp._manualCorrect || (grp._manualCorrect = {});
        const rejects = grp._manualReject || (grp._manualReject = {});

        if (!blankPg) {
            return {
                grp,
                hasBlank: false,
                items: [],
                wrongItems: [],
                ambiguousReplacements: [],
                score: 0,
                maxScore: ansTasks.reduce((s, _, i) => s + (gradingConfig.weights[i] ?? 1), 0),
                grade: null
            };
        }

        const count = Math.max(ansTasks.length, ocrRows.length);
        let score = 0, maxScore = 0;
        const items = [];
        for (let i = 0; i < count; i++) {
            const num = i + 1;
            const expected = String(ansTasks[i]?.answer ?? '');
            const row = ocrRows[i] || { rawText: '', replacedBy: null, effectiveText: '', img: '', replImg: null };
            const weight = Number(gradingConfig.weights[i] ?? 1) || 0;
            maxScore += weight;

            const borderlineHinted = Boolean(row.borderlineHinted);
            const manualRejected = borderlineHinted && Boolean(rejects[num]);
            const effectiveText = manualRejected ? (row.hintRawText || row.effectiveText) : row.effectiveText;
            const cmp = normalizeForOgeCompare(effectiveText, expected);
            const manualCorrect = Boolean(overrides[num]);
            const isCorrect = (cmp.equal && !manualRejected) || manualCorrect;
            if (isCorrect) score += weight;

            items.push({
                num,
                taskId: ansTasks[i]?.taskId || num,
                expected,
                rawRecognized: row.rawText,
                replacedBy: row.replacedBy,
                effectiveRecognized: effectiveText,
                excelValue: manualCorrect ? expected : (effectiveText || '—'),
                autoCorrect: cmp.equal && !manualRejected,
                borderlineHinted,
                hintRawText: row.hintRawText || null,
                manualRejected,
                manualCorrect,
                isCorrect,
                weight,
                img: row.img,
                replImg: row.replImg
            });
        }

        return {
            grp,
            hasBlank: true,
            items,
            wrongItems: items.filter(it => !it.isCorrect),
            ambiguousReplacements: blankPg.blankOcr?.ambiguousReplacements || [],
            score,
            maxScore,
            grade: computeGrade(score, gradingConfig)
        };
    }

    function ensureGradingConfig(state, groups) {
        let taskCount = 0;
        for (const g of groups) {
            const n = g.answersData?.tasks?.length || g.pages.find(p => p.isBlank)?.blankOcr?.rows?.length || 0;
            if (n > taskCount) taskCount = n;
        }
        taskCount = Math.max(1, taskCount);
        if (!state.gradingConfig) {
            const weights = new Array(taskCount).fill(1);
            const maxS = weights.reduce((a, b) => a + b, 0);
            state.gradingConfig = { weights, ...defaultThresholds(maxS), customThresholds: false };
        } else if (state.gradingConfig.weights.length !== taskCount) {
            const old = state.gradingConfig.weights;
            state.gradingConfig.weights = Array.from({ length: taskCount }, (_, i) => old[i] ?? 1);
            if (!state.gradingConfig.customThresholds) {
                const maxS = state.gradingConfig.weights.reduce((a, b) => a + b, 0);
                Object.assign(state.gradingConfig, defaultThresholds(maxS));
            }
        }
        return state.gradingConfig;
    }

    function renderOgeReviewUI(hostEl, state, { groups, incompleteWarnings, onAddMorePdf, onContinueAnyway, onConfigChanged }) {
        const cfg = ensureGradingConfig(state, groups);
        const maxScore = cfg.weights.reduce((a, b) => a + b, 0);
        const evals = groups.map(g => evaluateStudentGroup(g, cfg));
        state.evaluations = evals;

        const warnHtml = (incompleteWarnings.length && !state.ignoreIncomplete) ? `
            <div class="vpr-scan-section is-err" style="border-color:#f59e0b;background:#fffbeb;">
                <div class="vpr-scan-section-title" style="color:#b45309;">
                    <span>⚠️ Неполные комплекты (${incompleteWarnings.length} учен.)</span>
                    <span class="vpr-scan-hint">Рекомендуется дозагрузить недостающие бланки или задания</span>
                </div>
                <div style="font-size:12.5px;color:#78350f;margin-bottom:10px;line-height:1.45;">
                    ${incompleteWarnings.map(w => `• <b>${esc(w.student)}</b> (${esc(w.className)}): ${esc(w.reason)}`).join('<br>')}
                </div>
                <div style="display:flex;gap:10px;flex-wrap:wrap;">
                    <button type="button" class="vpr-btn-scan" id="ogeAddMorePdfBtn" style="padding:7px 14px;font-size:12.5px;">➕ Добавить ещё PDF</button>
                    <button type="button" class="vpr-btn-sec" id="ogeContinueAnywayBtn" style="flex:0 0 auto;padding:7px 14px;font-size:12.5px;">Продолжить как есть</button>
                </div>
            </div>` : '';

        const weightsHtml = cfg.weights.map((w, i) => `
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:3px 6px;">
                <span>№${i + 1}</span>
                <input type="number" class="oge-w-inp" data-idx="${i}" value="${w}" min="0" max="20" style="width:38px;padding:2px 4px;border:1px solid #cbd5e1;border-radius:4px;text-align:center;font-weight:700;">
            </label>`).join('');

        const studentsHtml = evals.map((ev, gIdx) => {
            const g = ev.grp;
            if (!ev.hasBlank) {
                return `<div class="vpr-rec-row is-incomplete" style="flex-direction:column;align-items:stretch;">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <div class="vpr-rec-title">${esc(g.className)} • Вар. ${g.variantNum || '—'} • ${esc(g.student)}</div>
                        <span class="vpr-pill vpr-pill-warn">Нет бланка ответов</span>
                    </div>
                </div>`;
            }
            const reviewItems = ev.items.filter(it => !it.isCorrect || it.manualCorrect || it.borderlineHinted);
            const ambHtml = ev.ambiguousReplacements.map(a => `
                <div style="display:flex;align-items:center;gap:10px;padding:6px 8px;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;margin-top:6px;flex-wrap:wrap;">
                    <span class="vpr-pill vpr-pill-warn">Замена #${a.slot} (№ не распознан: «${esc(a.rawNum || '—')}»)</span>
                    <img src="${a.img}" style="height:30px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;">
                    <span style="font-size:12px;color:#78350f;">Ответ в замене: <b>${esc(a.rawAns || '—')}</b></span>
                </div>`).join('');

            return `<div class="vpr-rec-row" style="flex-direction:column;align-items:stretch;gap:8px;">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                    <div class="vpr-rec-title">${esc(g.className)} • Вар. ${g.variantNum || '—'} • ${esc(g.student)}</div>
                    <div style="display:flex;gap:6px;align-items:center;">
                        <span class="vpr-pill vpr-pill-info">Баллы: ${ev.score} / ${ev.maxScore}</span>
                        <span class="vpr-pill ${ev.grade >= 4 ? 'vpr-pill-ok' : 'vpr-pill-warn'}">Оценка: ${ev.grade}</span>
                    </div>
                </div>
                ${reviewItems.length ? `<div style="display:flex;flex-direction:column;gap:6px;">
                    ${reviewItems.map(it => {
                        const isHintOk = it.borderlineHinted && !it.manualRejected && it.isCorrect;
                        const rowBorder = isHintOk ? '#fcd34d' : (it.isCorrect ? '#86efac' : '#fecaca');
                        const rowBg = isHintOk ? '#fffbeb' : (it.isCorrect ? '#f0fdf4' : '#fff5f5');
                        const btnHtml = it.borderlineHinted
                            ? `<button type="button" class="vpr-mini-btn oge-reject-hint-btn" data-g="${gIdx}" data-num="${it.num}"
                                style="background:${it.manualRejected ? '#dcfce7' : '#fee2e2'};color:${it.manualRejected ? '#166534' : '#991b1b'};border-color:${it.manualRejected ? '#86efac' : '#fca5a5'};">
                                ${it.manualRejected ? '↩ Вернуть зачёт' : '✕ Отменить зачёт'}
                            </button>`
                            : `<button type="button" class="vpr-mini-btn oge-override-btn" data-g="${gIdx}" data-num="${it.num}"
                                style="background:${it.manualCorrect ? '#e2e8f0' : '#dcfce7'};color:${it.manualCorrect ? '#334155' : '#166534'};border-color:${it.manualCorrect ? '#cbd5e1' : '#86efac'};">
                                ${it.manualCorrect ? '↩ Отменить зачёт' : '✓ Засчитать верным'}
                            </button>`;
                        return `
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 8px;border-radius:6px;border:1px solid ${rowBorder};background:${rowBg};flex-wrap:wrap;">
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                <b style="min-width:28px;">№${it.num}</b>
                                ${it.img ? `<img src="${it.img}" style="height:28px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;cursor:zoom-in;" class="vpr-rec-mini">` : ''}
                                ${it.replImg ? `<span style="font-size:11px;color:#64748b;">→ замена:</span><img src="${it.replImg}" style="height:28px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;cursor:zoom-in;" class="vpr-rec-mini">` : ''}
                                ${isHintOk ? `<span class="vpr-pill vpr-pill-warn" style="font-size:11px;">~ Пограничное (сырой OCR: «${esc(it.hintRawText || '')}»)</span>` : ''}
                                <span style="font-size:12.5px;">Распознано: <b>${esc(it.effectiveRecognized || 'пусто')}</b></span>
                                <span style="font-size:12.5px;color:#15803d;">Эталон: <b>${esc(it.expected || '—')}</b></span>
                            </div>
                            ${btnHtml}
                        </div>`;
                    }).join('')}
                </div>` : '<div style="font-size:12.5px;color:#15803d;font-weight:600;">✅ Все задания выполнены верно!</div>'}
                ${ambHtml}
            </div>`;
        }).join('');

        hostEl.innerHTML = `
            ${warnHtml}
            <div class="vpr-scan-section">
                <div class="vpr-scan-section-title">
                    <span>⚖️ Разбалловка и шкала оценок (ОГЭ)</span>
                    <span class="vpr-scan-hint">Макс. балл: ${maxScore}</span>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;align-items:center;">
                    <span style="font-size:12px;font-weight:700;color:#475569;">Веса заданий:</span>
                    ${weightsHtml}
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;font-size:12.5px;">
                    <span style="font-weight:700;color:#475569;">Пороги оценок:</span>
                    <label>«5» от <input type="number" id="ogeThr5" value="${cfg.t5}" min="1" max="${maxScore}" style="width:46px;padding:3px 5px;border:1px solid #cbd5e1;border-radius:6px;font-weight:700;text-align:center;"> б.</label>
                    <label>«4» от <input type="number" id="ogeThr4" value="${cfg.t4}" min="1" max="${maxScore}" style="width:46px;padding:3px 5px;border:1px solid #cbd5e1;border-radius:6px;font-weight:700;text-align:center;"> б.</label>
                    <label>«3» от <input type="number" id="ogeThr3" value="${cfg.t3}" min="1" max="${maxScore}" style="width:46px;padding:3px 5px;border:1px solid #cbd5e1;border-radius:6px;font-weight:700;text-align:center;"> б.</label>
                    <span style="color:#64748b;">(«2»: 0–${Math.max(0, cfg.t3 - 1)} б.)</span>
                </div>
            </div>
            <div class="vpr-scan-section">
                <div class="vpr-scan-section-title">
                    <span>📝 Автопроверка бланков ОГЭ (${evals.length} учен.)</span>
                    <span class="vpr-scan-hint">Показываются только неверные ответы для быстрой ручной сверки</span>
                </div>
                <div class="vpr-rec-list">${studentsHtml}</div>
            </div>`;

        hostEl.querySelector('#ogeAddMorePdfBtn')?.addEventListener('click', () => onAddMorePdf?.());
        hostEl.querySelector('#ogeContinueAnywayBtn')?.addEventListener('click', () => {
            state.ignoreIncomplete = true;
            onContinueAnyway?.();
        });
        hostEl.querySelectorAll('.oge-w-inp').forEach(inp => {
            inp.addEventListener('change', () => {
                const idx = Number(inp.dataset.idx);
                cfg.weights[idx] = Math.max(0, Math.min(20, parseInt(inp.value, 10) || 0));
                if (!cfg.customThresholds) {
                    const m = cfg.weights.reduce((a, b) => a + b, 0);
                    Object.assign(cfg, defaultThresholds(m));
                }
                onConfigChanged?.();
            });
        });
        ['ogeThr5', 'ogeThr4', 'ogeThr3'].forEach(id => {
            hostEl.querySelector(`#${id}`)?.addEventListener('change', () => {
                cfg.customThresholds = true;
                cfg.t5 = Math.max(1, parseInt(hostEl.querySelector('#ogeThr5').value, 10) || 1);
                cfg.t4 = Math.max(1, parseInt(hostEl.querySelector('#ogeThr4').value, 10) || 1);
                cfg.t3 = Math.max(1, parseInt(hostEl.querySelector('#ogeThr3').value, 10) || 1);
                onConfigChanged?.();
            });
        });
        hostEl.querySelectorAll('.oge-override-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const g = groups[Number(btn.dataset.g)];
                const num = Number(btn.dataset.num);
                g._manualCorrect = g._manualCorrect || {};
                g._manualCorrect[num] = !g._manualCorrect[num];
                onConfigChanged?.();
            });
        });
        hostEl.querySelectorAll('.oge-reject-hint-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const g = groups[Number(btn.dataset.g)];
                const num = Number(btn.dataset.num);
                g._manualReject = g._manualReject || {};
                g._manualReject[num] = !g._manualReject[num];
                onConfigChanged?.();
            });
        });
    }

    // =========================================================================
    // 6. АННОТАЦИЯ ПРАВОЙ ЧАСТИ БЛАНКА В PDF И ЭКСПОРТ EXCEL (.XLSX)
    // =========================================================================
    function renderResultOverlayPng(evaluation, cfg, boxWpt, boxHpt) {
        const sc = 3;
        const c = document.createElement('canvas');
        c.width = Math.max(120, Math.round(boxWpt * sc));
        c.height = Math.max(180, Math.round(boxHpt * sc));
        const ctx = c.getContext('2d');
        const W = c.width, H = c.height;
        const pad = 6 * sc;

        // Легенда баллов в чёрном цвете
        ctx.fillStyle = '#000000';
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        let y = pad;
        const maxS = evaluation.maxScore;
        const fHead = Math.round(10 * sc), fLine = Math.round(9 * sc), lh = Math.round(12.5 * sc);

        ctx.font = `700 ${fHead}px "Segoe UI", Arial, sans-serif`;
        ctx.fillText('Шкала оценивания:', pad, y, W - pad * 2);
        y += lh + 2 * sc;

        ctx.font = `400 ${fLine}px "Segoe UI", Arial, sans-serif`;
        const legendLines = [
            `«5» : ${cfg.t5}–${maxS} б.`,
            `«4» : ${cfg.t4}–${Math.max(cfg.t4, cfg.t5 - 1)} б.`,
            `«3» : ${cfg.t3}–${Math.max(cfg.t3, cfg.t4 - 1)} б.`,
            `«2» : 0–${Math.max(0, cfg.t3 - 1)} б.`,
            `Набрано: ${evaluation.score} из ${maxS} б.`
        ];
        for (const ln of legendLines) {
            ctx.fillText(ln, pad, y, W - pad * 2);
            y += lh;
        }

        // Разделитель и список неверных заданий (каждое с новой строки)
        y += 4 * sc;
        ctx.fillRect(pad, y, W - pad * 2, Math.max(1, Math.round(0.8 * sc)));
        y += 7 * sc;

        ctx.font = `700 ${fHead}px "Segoe UI", Arial, sans-serif`;
        if (!evaluation.wrongItems.length) {
            ctx.fillStyle = '#000000';
            ctx.fillText('Ошибок нет!', pad, y, W - pad * 2);
            y += lh + 6 * sc;
        } else {
            ctx.fillStyle = '#000000';
            ctx.fillText('Ошибки (прав. ответ):', pad, y, W - pad * 2);
            y += lh + 2 * sc;
            ctx.font = `600 ${fLine}px "Segoe UI", Arial, sans-serif`;
            ctx.fillStyle = '#8B0000';
            const maxListY = H - 82 * sc;
            for (const wItem of evaluation.wrongItems) {
                if (y > maxListY) break;
                ctx.fillText(`№${wItem.num} — ${wItem.expected || '—'}`, pad, y, W - pad * 2);
                y += lh;
            }
            y += 6 * sc;
        }

        // Крупная тёмно-красная цифра оценки ниже списка
        const gradeStr = String(evaluation.grade ?? '—');
        const gradeFontPx = Math.min(72 * sc, Math.max(38 * sc, Math.round((H - y) * 0.72)));
        ctx.font = `800 ${gradeFontPx}px "Times New Roman", Georgia, serif`;
        ctx.fillStyle = '#8B0000';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const gradeY = Math.min(H - gradeFontPx - 4 * sc, y + 6 * sc);
        ctx.fillText(gradeStr, W * 0.5, Math.max(y, gradeY));

        const bin = atob(c.toDataURL('image/png').split(',')[1]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
    }

    async function appendAnnotatedBlankPage(outDoc, srcPdfDoc, pg, evaluation, gradingConfig) {
        const srcRot = srcPdfDoc.getPage(pg.pageIdx).getRotation().angle || 0;
        const extraRot = pg.found ? pg.rotDeg : (pg.manualAssign?.manualRot || 0);
        const totalCw = (srcRot + extraRot) % 360;
        const ccw = (360 - totalCw) % 360;
        const [emb] = await outDoc.embedPdf(srcPdfDoc, [pg.pageIdx]);
        const swap = ccw === 90 || ccw === 270;
        const W = swap ? emb.height : emb.width;
        const H = swap ? emb.width : emb.height;

        const page = outDoc.addPage([W, H]);
        page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: window.PDFLib.rgb(1, 1, 1) });
        const pos = { 0: [0, 0], 90: [W, 0], 180: [W, H], 270: [0, H] }[ccw];
        page.drawPage(emb, { x: pos[0], y: pos[1], rotate: window.PDFLib.degrees(ccw) });

        if (!evaluation?.hasBlank) return;
        const [rx, ry, rw, rh] = LAYOUT.resultBox;
        const boxW = rw * W, boxH = rh * H;
        const pngBytes = renderResultOverlayPng(evaluation, gradingConfig, boxW, boxH);
        const png = await outDoc.embedPng(pngBytes);
        page.drawImage(png, {
            x: rx * W,
            y: H - (ry + rh) * H,
            width: boxW,
            height: boxH
        });
    }

    function xmlEsc(s) {
        return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function colLetter(idx0) {
        let n = idx0 + 1, s = '';
        while (n > 0) {
            const r = (n - 1) % 26;
            s = String.fromCharCode(65 + r) + s;
            n = Math.floor((n - 1) / 26);
        }
        return s;
    }

    async function buildResultsXlsxBytes(evaluations, gradingConfig) {
        const taskCount = gradingConfig?.weights?.length || Math.max(1, ...evaluations.map(e => e.items.length));
        const headers = ['Класс', 'Вариант', 'Фамилия Имя', ...Array.from({ length: taskCount }, (_, i) => `№${i + 1}`), 'Балл', 'Оценка'];

        const rows = [];
        rows.push(headers.map(v => ({ val: v, style: 1, num: false })));
        for (const ev of evaluations) {
            const g = ev.grp;
            const row = [
                { val: g.className || '', style: 2, num: false },
                { val: g.variantNum ? String(g.variantNum) : '—', style: 2, num: Boolean(g.variantNum) },
                { val: g.student || '', style: 2, num: false }
            ];
            if (ev.hasBlank) {
                for (let i = 0; i < taskCount; i++) {
                    const it = ev.items[i];
                    if (!it) row.push({ val: '', style: 2, num: false });
                    else row.push({ val: it.excelValue, style: it.isCorrect ? 3 : 4, num: false });
                }
                row.push({ val: String(ev.score), style: 2, num: true });
                row.push({ val: String(ev.grade ?? ''), style: 2, num: true });
            } else {
                for (let i = 0; i < taskCount; i++) row.push({ val: '', style: 2, num: false });
                row.push({ val: '—', style: 5, num: false });
                row.push({ val: 'Нет бланка', style: 5, num: false });
            }
            rows.push(row);
        }

        const sheetRowsXml = rows.map((r, rIdx) => {
            const cells = r.map((c, cIdx) => {
                const ref = `${colLetter(cIdx)}${rIdx + 1}`;
                if (c.num && /^\d+$/.test(c.val)) {
                    return `<c r="${ref}" s="${c.style}"><v>${c.val}</v></c>`;
                }
                return `<c r="${ref}" t="inlineStr" s="${c.style}"><is><t>${xmlEsc(c.val)}</t></is></c>`;
            }).join('');
            return `<row r="${rIdx + 1}">${cells}</row>`;
        }).join('');

        const colsXml = headers.map((h, i) => {
            const w = i === 0 ? 12 : i === 1 ? 10 : i === 2 ? 28 : i >= headers.length - 2 ? 14 : 13;
            return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
        }).join('');

        const zip = new window.JSZip();
        zip.file('[Content_Types].xml',
            '<?xml version="1.0" encoding="UTF-8"?>' +
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
            '<Default Extension="xml" ContentType="application/xml"/>' +
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
            '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
            '</Types>');
        zip.file('_rels/.rels',
            '<?xml version="1.0" encoding="UTF-8"?>' +
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
            '</Relationships>');
        zip.file('xl/workbook.xml',
            '<?xml version="1.0" encoding="UTF-8"?>' +
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
            '<sheets><sheet name="Результаты" sheetId="1" r:id="rId1"/></sheets></workbook>');
        zip.file('xl/_rels/workbook.xml.rels',
            '<?xml version="1.0" encoding="UTF-8"?>' +
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
            '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
            '</Relationships>');
        zip.file('xl/styles.xml',
            '<?xml version="1.0" encoding="UTF-8"?>' +
            '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
            '<fonts count="5">' +
            '<font><sz val="11"/><name val="Calibri"/></font>' +
            '<font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>' +
            '<font><sz val="11"/><color rgb="FF166534"/><name val="Calibri"/></font>' +
            '<font><sz val="11"/><color rgb="FF991B1B"/><name val="Calibri"/></font>' +
            '<font><sz val="11"/><color rgb="FF854D0E"/><name val="Calibri"/></font>' +
            '</fonts>' +
            '<fills count="6">' +
            '<fill><patternFill patternType="none"/></fill>' +
            '<fill><patternFill patternType="gray125"/></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>' +
            '<fill><patternFill patternType="solid"><fgColor rgb="FFFEF9C3"/></patternFill></fill>' +
            '</fills>' +
            '<borders count="2"><border/><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom></border></borders>' +
            '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
            '<cellXfs count="6">' +
            '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
            '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
            '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
            '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
            '<xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
            '<xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
            '</cellXfs>' +
            '</styleSheet>');
        zip.file('xl/worksheets/sheet1.xml',
            `<?xml version="1.0" encoding="UTF-8"?>` +
            `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
            `<cols>${colsXml}</cols><sheetData>${sheetRowsXml}</sheetData></worksheet>`);

        return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    }

    const rules9 = {
        maxTasks: 12,
        requireQtyOne: true,
        appendBlankSheetsToFragment,
        renderPrefilledBlankDataUrl,
        tryDecodeBlank,
        runBlankOcrOnManualPage,
        renderOgeReviewUI,
        evaluateStudentGroup,
        ensureGradingConfig,
        appendAnnotatedBlankPage,
        buildResultsXlsxBytes,
        compareOgeAnswer: normalizeForOgeCompare,
        formatClassForOgeCells,
        encodeBlankQR,
        decodeBlankQR,
        cnnPredict,
        loadOcrModel,
        LAYOUT,
        OGE_SUBJECTS
    };

    window.VPRScanRules['Информатика'] = {
        subject: 'Информатика',
        subjectCode: '25',
        subjectShort: 'ИНФ',
        OGE_SUBJECTS,
        classes: {
            '9 класс': rules9
        },
        // Удобные ссылки на уровне предмета для декодера
        ...rules9
    };
})();

/**
 * Модуль: vprScanner.js
 * Распознавание сканов ВПР из .pdf, автовыравнивание в портрет, предпросмотр
 * с ручной привязкой нераспознанных листов, дорисовка красных ответов и сборка .zip.
 */
(() => {
    const $ = id => document.getElementById(id);
    const scanBtn = $('scanPdfBtn'), fallbackInput = $('scanPdfFallbackInput');
    if (!scanBtn) return;

    let libsPromise = null;
    const loadScript = src => new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = src; s.onload = res; s.onerror = () => rej(new Error(`Не удалось загрузить ${src}`));
        document.head.appendChild(s);
    });
    const ensureLibsLoaded = () => (window.pdfjsLib && window.PDFLib && window.JSZip && window.jsQR)
        ? Promise.resolve()
        : (libsPromise ||= Promise.all([
            window.pdfjsLib ? Promise.resolve() : loadScript('../libs/pdf.min.js'),
            window.PDFLib ? Promise.resolve() : loadScript('../libs/pdf-lib.min.js'),
            window.JSZip ? Promise.resolve() : loadScript('../libs/jszip.min.js'),
            window.jsQR ? Promise.resolve() : loadScript('../libs/jsQR.min.js')
        ]).then(() => {
            if (window.pdfjsLib?.GlobalWorkerOptions) window.pdfjsLib.GlobalWorkerOptions.workerSrc = '../libs/pdf.worker.min.js';
        }));

    const esc = window.VPRUtils?.esc || (s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])));
    const pad2 = window.VPRUtils?.pad2 || (n => String(n).padStart(2, '0'));
    const sanitizePath = (s, fb = 'Без_названия') => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001F]/g, '-').replace(/\s+/g, ' ').replace(/[. ]+$/g, '').trim() || fb;

    // =========================================================================
    // 1. РАСТРОВЫЙ ДЕКОДЕР ПОЛОСОК VPRBarcode (0°, 90°, 180°, 270° + DESKEW)
    // =========================================================================
    function canvasToGray(canvas) {
        const { width: w, height: h } = canvas;
        const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
        const gray = new Uint8Array(w * h);
        for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
        return { gray, w, h };
    }

    function createRotatedCanvas(src, rotDeg) {
        const deg = ((rotDeg % 360) + 360) % 360;
        if (deg === 0) return src;
        const c = document.createElement('canvas'), swap = deg === 90 || deg === 270;
        c.width = swap ? src.height : src.width;
        c.height = swap ? src.width : src.height;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.translate(c.width / 2, c.height / 2);
        ctx.rotate((deg * Math.PI) / 180);
        ctx.drawImage(src, -src.width / 2, -src.height / 2);
        return c;
    }

    function linReg(pts) {
        if (!pts.length) return null;
        if (pts.length === 1) return { a: 0, b: pts[0].y };
        let sx = 0, sy = 0, sxx = 0, sxy = 0, n = pts.length;
        for (const p of pts) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; }
        const denom = n * sxx - sx * sx;
        if (Math.abs(denom) < 1e-6) return { a: 0, b: sy / n };
        const a = (n * sxy - sx * sy) / denom;
        return { a, b: (sy - a * sx) / n };
    }

    function sampleBox(gray, w, h, cx, cy, rx = 1, ry = 1) {
        const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(w - 1, Math.ceil(cx + rx));
        const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(h - 1, Math.ceil(cy + ry));
        let sum = 0, cnt = 0;
        for (let y = y0; y <= y1; y++) {
            const row = y * w;
            for (let x = x0; x <= x1; x++) { sum += gray[row + x]; cnt++; }
        }
        return cnt ? sum / cnt : 255;
    }

    function findStripeCandidates(gray, w, h, yStart = 0, yEnd = Math.floor(h * 0.92)) {
        const candidates = [], stripeW = Math.max(45, Math.floor(w * 0.08));
        for (const frac of [0.15, 0.28, 0.42, 0.56, 0.70, 0.84]) {
            const x0 = Math.max(4, Math.floor(w * frac - stripeW / 2)), x1 = Math.min(w - 4, x0 + stripeW), len = x1 - x0;
            if (len < 40) continue;

            const dark = new Float32Array(yEnd - yStart + 1), trans = new Uint16Array(yEnd - yStart + 1);
            for (let y = yStart; y <= yEnd; y++) {
                const row = y * w, idx = y - yStart;
                let minV = 255, maxV = 0;
                for (let x = x0; x < x1; x++) { const v = gray[row + x]; if (v < minV) minV = v; if (v > maxV) maxV = v; }
                if (maxV - minV < 32) { dark[idx] = maxV < 120 ? 1 : 0; continue; }
                const mid = (minV + maxV) * 0.5;
                let dCnt = 0, tCnt = 0, prev = gray[row + x0] < mid;
                for (let x = x0; x < x1; x++) {
                    const v = gray[row + x];
                    if (v < mid) dCnt++;
                    const st = v < mid - 8 ? true : (v > mid + 8 ? false : prev);
                    if (st !== prev) { tCnt++; prev = st; }
                }
                dark[idx] = dCnt / len;
                trans[idx] = tCnt;
            }

            for (let y = yStart; y <= yEnd - 12; y++) {
                const idx = y - yStart;
                if (trans[idx] < 9 || dark[idx] < 0.20 || dark[idx] > 0.80) continue;
                for (let dy = 12, maxDy = Math.min(140, yEnd - y); dy <= maxDy; dy++) {
                    const bIdx = idx + dy, gapIdx = idx + Math.round((dy * 6) / 7);
                    if (dark[bIdx] < 0.65 || gapIdx <= idx || gapIdx >= bIdx || dark[gapIdx] > 0.30) continue;

                    let bTop = y + dy, bBot = y + dy, tTop = y, tBot = y;
                    while (bTop > y && dark[bTop - 1 - yStart] > 0.52) bTop--;
                    while (bBot < yEnd && dark[bBot + 1 - yStart] > 0.52) bBot++;
                    while (tTop > yStart && trans[tTop - 1 - yStart] >= 8) tTop--;
                    while (tBot < y + dy && trans[tBot + 1 - yStart] >= 8) tBot++;

                    const yTop = (tTop + tBot) * 0.5, yBottom = (bTop + bBot) * 0.5;
                    if (yBottom - yTop >= 10) {
                        candidates.push({ xSeed: (x0 + x1) * 0.5, yTop, yBottom, score: trans[idx] + dark[bIdx] * 40 });
                        y = Math.max(y, tBot);
                    }
                    break;
                }
            }
        }

        candidates.sort((a, b) => a.yTop - b.yTop || b.score - a.score);
        const merged = [];
        for (const c of candidates) {
            const exist = merged.find(m => Math.abs(m.yTop - c.yTop) < 12 && Math.abs(m.yBottom - c.yBottom) < 12);
            if (!exist) merged.push(c);
            else if (c.score > exist.score) Object.assign(exist, c);
        }
        return merged;
    }

    function tryDecodeCandidate(gray, w, h, cand) {
        const H0 = cand.yBottom - cand.yTop, u = H0 / 7.0;
        if (u < 1.2 || u > 35) return null;

        const stepX = Math.max(6, Math.round(u * 3)), searchR = Math.max(3, Math.round(u * 1.1));
        const scoreBot = (x, y, rx = 2) => Math.min(sampleBox(gray, w, h, x, y - u, rx, 0.5), sampleBox(gray, w, h, x, y + u, rx, 0.5)) - sampleBox(gray, w, h, x, y, rx, 0.5);

        const traceSide = (dir) => {
            const pts = [];
            let curY = cand.yBottom, misses = 0;
            for (let x = Math.round(cand.xSeed); x >= 2 && x < w - 2; x += dir * stepX) {
                const y0 = Math.max(Math.round(u * 2), Math.floor(curY - searchR));
                const y1 = Math.min(h - Math.max(2, Math.round(u)) - 1, Math.ceil(curY + searchR));
                const scores = [];
                let best = -1e9;
                for (let y = y0; y <= y1; y++) { const sc = scoreBot(x, y); scores.push({ y, sc }); if (sc > best) best = sc; }
                if (best > 25) {
                    const sl = scores.filter(p => p.sc >= best * 0.88);
                    const cy = sl.reduce((s, p) => s + p.y, 0) / sl.length;
                    pts.push({ x, y: cy });
                    curY = curY * 0.4 + cy * 0.6;
                    misses = 0;
                } else if (++misses >= 3) break;
            }
            return pts;
        };

        const botPts = [...traceSide(-1).reverse(), ...traceSide(1).slice(1)];
        const botReg = botPts.length >= 10 ? linReg(botPts) : null;
        if (!botReg || Math.abs(botReg.a) > 0.25) return null;

        const findEdge = (startX, dir) => {
            let last = startX, misses = 0;
            for (let x = Math.round(startX); x >= 0 && x < w; x += dir * 2) {
                if (scoreBot(x, botReg.a * x + botReg.b, 1) > 22) { last = x; misses = 0; }
                else if (++misses > Math.max(4, u * 3)) break;
            }
            return last;
        };
        const xLeft = findEdge(botPts[0].x, -1), xRight = findEdge(botPts[botPts.length - 1].x, 1);
        if (xRight - xLeft < 40) return null;

        // Центр верхней тактовой решётки
        const offScores = [], sx = Math.max(1, Math.floor(u * 0.4));
        let bestVar = -1;
        for (let off = -H0 - 2.2 * u; off <= -H0 + 2.2 * u; off += 0.5) {
            let varSum = 0, prev = sampleBox(gray, w, h, xLeft, botReg.a * xLeft + botReg.b + off, 0, 0);
            for (let x = xLeft + sx; x <= xRight; x += sx) {
                const cur = sampleBox(gray, w, h, x, botReg.a * x + botReg.b + off, 0, 0);
                varSum += Math.abs(cur - prev);
                prev = cur;
            }
            offScores.push({ off, varSum });
            if (varSum > bestVar) bestVar = varSum;
        }
        const topSl = offScores.filter(p => p.varSum >= bestVar * 0.88);
        const bTop = botReg.b + (topSl.length ? topSl.reduce((s, p) => s + p.off, 0) / topSl.length : -H0);
        const H = botReg.b - bTop, uCur = H / 7.0;
        if (H < 10) return null;

        // Центры зубцов тактовой решётки с локальным порогом
        const lenX = xRight - xLeft + 1, clk = new Float32Array(lenX), winR = Math.max(8, Math.round(uCur * 6));
        for (let i = 0; i < lenX; i++) clk[i] = sampleBox(gray, w, h, xLeft + i, botReg.a * (xLeft + i) + bTop, 0.5, Math.max(0.5, uCur * 0.25));

        const rawPeaks = [];
        let inBlk = false, segStart = 0, minVal = 255, minPos = 0;
        for (let i = 0; i < lenX; i++) {
            let sMin = 255, sMax = 0;
            for (let j = Math.max(0, i - winR), j1 = Math.min(lenX - 1, i + winR); j <= j1; j++) {
                if (clk[j] < sMin) sMin = clk[j];
                if (clk[j] > sMax) sMax = clk[j];
            }
            const isBlk = clk[i] < (sMin + sMax) * 0.5 && (sMax - sMin) > 20;
            if (isBlk) {
                if (!inBlk) { inBlk = true; segStart = i; minVal = clk[i]; minPos = i; }
                else if (clk[i] < minVal) { minVal = clk[i]; minPos = i; }
            } else if (inBlk) {
                inBlk = false;
                rawPeaks.push((segStart + i - 1 + minPos * 2) / 4);
            }
        }
        if (inBlk) rawPeaks.push((segStart + lenX - 1) * 0.5);
        if (rawPeaks.length < 15) return null;

        const diffs = [];
        for (let i = 1; i < rawPeaks.length; i++) { const d = rawPeaks[i] - rawPeaks[i - 1]; if (d >= 1.5 && d <= uCur * 5) diffs.push(d); }
        if (!diffs.length) return null;
        const P2 = diffs.sort((a, b) => a - b)[Math.floor(diffs.length / 2)];
        if (P2 < 2.2) return null;

        const colXs = [];
        for (let i = 0; i < rawPeaks.length; i++) {
            const xCur = xLeft + rawPeaks[i];
            colXs.push(xCur);
            if (i + 1 < rawPeaks.length) {
                const dist = rawPeaks[i + 1] - rawPeaks[i], steps = Math.max(1, Math.round(dist / P2));
                if (steps <= 4) {
                    const step = dist / steps;
                    for (let k = 0; k < steps; k++) { if (k > 0) colXs.push(xCur + k * step); colXs.push(xCur + (k + 0.5) * step); }
                } else colXs.push(xCur + P2 * 0.5);
            } else if (xCur + P2 * 0.5 <= xRight) colXs.push(xCur + P2 * 0.5);
        }
        if (colXs.length < 40) return null;

        const bits = [], rx = Math.max(0.5, P2 * 0.12), ry = Math.max(0.5, uCur * 0.22);
        for (const cx of colXs) {
            const yt = botReg.a * cx + bTop, yb = botReg.a * cx + botReg.b, hL = yb - yt;
            const blkRef = sampleBox(gray, w, h, cx, yb, rx, ry);
            const whtRef = Math.max(sampleBox(gray, w, h, cx, yt + hL / 7, rx, ry), sampleBox(gray, w, h, cx, yt + (5.8 / 7) * hL, rx, ry));
            const thr = blkRef + (whtRef - blkRef) * 0.50;
            for (let r = 0; r < 4; r++) bits.push(sampleBox(gray, w, h, cx, yt + ((r + 2) / 7) * hL, rx, ry) < thr ? 1 : 0);
        }

        for (const sh of [0, 4, 1, 2, 3, 5, 6, 7]) {
            const bytes = [];
            for (let i = sh; i + 8 <= bits.length; i += 8) {
                let b = 0; for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k]; bytes.push(b);
            }
            for (let pos = 0; pos + 6 < bytes.length; pos++) {
                if (bytes[pos] === 0xEB && bytes[pos + 1] === 0x90) {
                    const decoded = window.VPRBarcode.decodeFrameBytes(bytes.slice(pos));
                    if (decoded) {
                        const barCx = (xLeft + xRight) * 0.5;
                        const yTopPx = botReg.a * barCx + bTop, yBottomPx = botReg.a * barCx + botReg.b;
                        return {
                            decoded,
                            yTopNorm: yTopPx / h,
                            yBottomNorm: yBottomPx / h,
                            yTopPx,
                            yBottomPx,
                            barCenterXNorm: barCx / w,
                            barWidthNorm: (xRight - xLeft) / w,
                            barHeightNorm: (yBottomPx - yTopPx) / h,
                            skewDeg: Math.atan(botReg.a) * (180 / Math.PI)
                        };
                    }
                }
            }
        }
        return null;
    }

    function decodePageFromCanvas(srcCanvas) {
        for (const rotDeg of [0, 180, 90, 270]) {
            const rotCanvas = createRotatedCanvas(srcCanvas, rotDeg);
            const { gray, w, h } = canvasToGray(rotCanvas);
            let mainHit = null, answersHit = null;

            for (const cand of findStripeCandidates(gray, w, h)) {
                const res = tryDecodeCandidate(gray, w, h, cand);
                if (!res) continue;
                if (res.decoded.kind === 'main' && !mainHit) mainHit = res;
                else if (res.decoded.kind === 'answers' && !answersHit) answersHit = res;
                if (mainHit && (answersHit || mainHit.decoded.pageNum === 2)) break;
            }

            if (mainHit && !answersHit && mainHit.decoded.pageNum !== 2) {
                const yFrom = Math.max(0, Math.floor(mainHit.yBottomPx + 2));
                const yTo = Math.min(h - 1, Math.ceil(mainHit.yBottomPx + Math.max(80, (mainHit.yBottomPx - mainHit.yTopPx) * 4)));
                for (const cand of findStripeCandidates(gray, w, h, yFrom, yTo)) {
                    const res = tryDecodeCandidate(gray, w, h, cand);
                    if (res?.decoded?.kind === 'answers') { answersHit = res; break; }
                }
            }

            if (answersHit && !mainHit) {
                const bandH = Math.max(20, answersHit.yBottomPx - answersHit.yTopPx);
                const yFrom = Math.max(0, Math.floor(answersHit.yTopPx - Math.max(80, bandH * 4)));
                const yTo = Math.min(h - 1, Math.ceil(answersHit.yTopPx - 2));
                if (yTo - yFrom >= 12) {
                    for (const cand of findStripeCandidates(gray, w, h, yFrom, yTo)) {
                        const res = tryDecodeCandidate(gray, w, h, cand);
                        if (res?.decoded?.kind === 'main') { mainHit = res; break; }
                    }
                }
            }

            if (mainHit || answersHit) {
                const ref = mainHit || answersHit;
                const anchorNorm = answersHit ? answersHit.yBottomNorm : (mainHit.decoded.pageNum === 2 ? mainHit.yBottomNorm : mainHit.yBottomNorm + (mainHit.yBottomNorm - mainHit.yTopNorm) * 1.45);
                return {
                    found: true,
                    rotDeg,
                    main: mainHit?.decoded || null,
                    answers: answersHit?.decoded || null,
                    anchorBottomNorm: Math.min(0.45, Math.max(0.02, anchorNorm)),
                    barGeo: {
                        centerXNorm: ref.barCenterXNorm,
                        widthNorm: ref.barWidthNorm,
                        heightNorm: ref.barHeightNorm,
                        topNorm: mainHit ? mainHit.yTopNorm : Math.max(0, answersHit.yTopNorm - answersHit.barHeightNorm * 1.45),
                        skewDeg: Math.max(-12, Math.min(12, ref.skewDeg))
                    },
                    previewDataUrl: makeThumbDataUrl(rotCanvas)
                };
            }
        }
        return { found: false, rotDeg: 0, main: null, answers: null, anchorBottomNorm: 0.1, barGeo: null, previewDataUrl: makeThumbDataUrl(srcCanvas) };
    }

    function makeThumbDataUrl(canvas, maxW = 1200) {
        const sc = Math.min(1, maxW / canvas.width), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(canvas.width * sc)); c.height = Math.max(1, Math.round(canvas.height * sc));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(canvas, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', 0.85);
    }

    function isBlankScannedCanvas(canvas) {
        const w = canvas.width, h = canvas.height;
        if (w < 20 || h < 20) return true;
        const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
        const x0 = Math.floor(w * 0.05), x1 = Math.ceil(w * 0.95);
        const y0 = Math.floor(h * 0.05), y1 = Math.ceil(h * 0.95);
        const step = 3;
        const hist = new Uint32Array(256);
        let total = 0;
        for (let y = y0; y < y1; y += step) {
            const row = y * w;
            for (let x = x0; x < x1; x += step) {
                const p = (row + x) * 4;
                const lum = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
                hist[lum]++;
                total++;
            }
        }
        if (!total) return true;
        let acc = 0, bg = 245;
        const target = Math.floor(total * 0.85);
        for (let i = 0; i < 256; i++) {
            acc += hist[i];
            if (acc >= target) { bg = i; break; }
        }
        const darkThr = Math.min(185, bg - 55);
        const veryDarkThr = Math.min(150, bg - 85);
        let darkCnt = 0, veryDarkCnt = 0;
        for (let i = 0; i < 256; i++) {
            if (i < darkThr) darkCnt += hist[i];
            if (i < veryDarkThr) veryDarkCnt += hist[i];
        }
        return (darkCnt / total) < 0.0012 && (veryDarkCnt / total) < 0.0005;
    }

    window.VPRScannerCore = {
        findStripeCandidates,
        tryDecodeCandidate,
        createRotatedCanvas,
        canvasToGray,
        makeThumbDataUrl,
        isBlankScannedCanvas
    };

    // =========================================================================
    // 2. РЕНДЕР КРАСНЫХ ОТВЕТОВ НА ЛЕВОЕ ПОЛЕ И ДИАЛОГ ФАЙЛОВ
    // =========================================================================
    function renderAnswerLabelPng(answerText, maxWidthPt, taskNum = null) {
        const sc = 3, wPx = Math.max(180, Math.round(maxWidthPt * sc)), padX = 6 * sc, padY = 3 * sc;
        const fTitle = Math.round(7.5 * sc), fAns = Math.round(9.5 * sc), lhTitle = Math.round(9.5 * sc), lhAns = Math.round(11.5 * sc);
        const c = document.createElement('canvas'), ctx = c.getContext('2d'), availW = wPx - padX * 2;
        ctx.font = `bold ${fAns}px "Segoe UI", Arial, sans-serif`;

        const lines = [];
        let cur = '';
        for (const ch of (String(answerText ?? '—').trim() || '—')) {
            if (ctx.measureText(cur + ch).width > availW && cur) { lines.push(cur); cur = ch; }
            else cur += ch;
        }
        if (cur) lines.push(cur);

        c.width = wPx; c.height = padY * 2 + lhTitle + lines.length * lhAns + 2 * sc;
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(padX - 3 * sc, padY, Math.round(1.6 * sc), c.height - padY * 2);
        ctx.textBaseline = 'top';
        ctx.font = `600 ${fTitle}px "Segoe UI", Arial, sans-serif`;
        ctx.fillStyle = '#b91c1c';
        const title = taskNum ? `${taskNum}) Правильный ответ:` : 'Правильный ответ:';
        ctx.fillText(title, padX, padY, availW);
        ctx.font = `bold ${fAns}px "Segoe UI", Arial, sans-serif`;
        ctx.fillStyle = '#dc2626';
        lines.forEach((ln, idx) => ctx.fillText(ln, padX, padY + lhTitle + idx * lhAns));

        const bin = atob(c.toDataURL('image/png').split(',')[1]), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return { bytes, widthPt: maxWidthPt, heightPt: c.height / sc };
    }

    async function pickPdfFiles() {
        if (typeof window.showOpenFilePicker === 'function') {
            try {
                const handles = await window.showOpenFilePicker({ id: 'mesh_vpr_scans', startIn: 'downloads', multiple: true, types: [{ description: 'PDF документы', accept: { 'application/pdf': ['.pdf'] } }] });
                return Promise.all(handles.map(h => h.getFile()));
            } catch (err) { if (err.name === 'AbortError') return []; }
        }
        return new Promise(res => { fallbackInput.value = ''; fallbackInput.onchange = () => res(Array.from(fallbackInput.files || [])); fallbackInput.click(); });
    }

    // =========================================================================
    // 3. ПРЕДПРОСМОТР, ГРУППИРОВКА И ПРИВЯЗКА НЕРАСПОЗНАННЫХ ЛИСТОВ
    // =========================================================================
    function computeBatchStats(scannedPages, classRoster = []) {
        const classFreq = new Map(), groups = new Map(), unrecognized = [];
        const now = new Date(), fbDate = `${pad2(now.getDate())}.${pad2(now.getMonth() + 1)}.${now.getFullYear()}`, fbTime = `${pad2(now.getHours())}.${pad2(now.getMinutes())}`;

        for (const pg of scannedPages) {
            if (pg.found && pg.main) {
                const c = pg.main.className || 'Без_класса';
                classFreq.set(c, (classFreq.get(c) || 0) + 1);
            }
        }
        let majorityClass = '', maxF = 0;
        classFreq.forEach((cnt, cls) => { if (cnt > maxF) { maxF = cnt; majorityClass = cls; } });
        if (!majorityClass) majorityClass = $('className')?.value.trim() || 'Класс';

        const firstMain = scannedPages.find(p => p.found && p.main)?.main;
        const defDate = firstMain?.dateStr || fbDate, defTime = firstMain?.timeStr || fbTime;

        const addToGroup = (pg, m) => {
            const key = `${m.className}__${m.student}__${m.dateStr}__${m.timeStr}__v${m.variantNum}`;
            if (!groups.has(key)) groups.set(key, { key, ...m, pages: [], answersData: null });
            const grp = groups.get(key);
            grp.pages.push(pg);
            if (pg.answers && !grp.answersData) grp.answersData = pg.answers;
        };

        // Сначала добавляем распознанные страницы, чтобы ручные привязки подхватили уже существующие группы
        for (const pg of scannedPages) if (pg.found && pg.main) addToGroup(pg, pg.main);
        for (const pg of scannedPages) {
            if (pg.found && pg.main) continue;
            if (pg.manualAssign.mode === 'assign' && pg.manualAssign.student.trim()) {
                const cls = pg.manualAssign.className.trim() || majorityClass, stu = pg.manualAssign.student.trim();
                const ex = Array.from(groups.values()).find(g => g.className === cls && g.student === stu);
                addToGroup(pg, { className: cls, student: stu, dateStr: ex?.dateStr || defDate, timeStr: ex?.timeStr || defTime, variantNum: ex?.variantNum || 0 });
            } else if (pg.manualAssign.mode !== 'skip') unrecognized.push(pg);
        }

        const sideOrder = p => (p.isBlank || p.manualAssign?.side === 'blank') ? 3 : ((p.found && p.main) ? p.main.pageNum : ({ front: 1, back: 2 }[p.manualAssign.side] ?? 9));
        const isBlankBatch = scannedPages.some(p => p.isBlank || ((p.main?.flags || 0) & 1) || p.manualAssign?.side === 'blank');
        const incompleteStudents = new Set();
        const ogeIncompleteWarnings = [];
        groups.forEach(grp => {
            const pNums = grp.pages.map(sideOrder);
            const hasBlank = pNums.includes(3);
            const hasTasks = pNums.some(n => n !== 3);
            const missingBack = pNums.includes(1) && !pNums.includes(2);
            if (isBlankBatch) {
                const miss = [];
                if (!hasBlank) miss.push('нет бланка ответов');
                if (!hasTasks) miss.push('нет листов с заданиями');
                if (missingBack) miss.push('нет 2-й стороны заданий');
                grp.isIncomplete = miss.length > 0;
                if (miss.length) ogeIncompleteWarnings.push({ student: grp.student, className: grp.className, reason: miss.join(', ') });
            } else {
                grp.isIncomplete = missingBack;
            }
            if (grp.isIncomplete && grp.className === majorityClass) incompleteStudents.add(grp.student);
            grp.pages.sort((a, b) => sideOrder(a) - sideOrder(b) || a.id - b.id);
        });

        const rosterSet = new Set(classRoster);
        groups.forEach(g => { if (g.className === majorityClass) rosterSet.add(g.student); });
        const allStu = Array.from(rosterSet).sort((a, b) => a.localeCompare(b, 'ru'));
        return {
            majorityClass, groups, unrecognized, isBlankBatch, ogeIncompleteWarnings,
            incompleteList: allStu.filter(s => incompleteStudents.has(s)),
            otherList: allStu.filter(s => !incompleteStudents.has(s))
        };
    }

    async function decodePageWithScanRules(workCanvas) {
        const baseRes = decodePageFromCanvas(workCanvas);
        const isTaskInBlankMode = baseRes.found && baseRes.main && ((baseRes.main.flags || 0) & 1) && baseRes.main.pageNum !== 3;
        if (isTaskInBlankMode) return baseRes;
        if ((!baseRes.found || baseRes.main?.pageNum === 3) && window.VPRScanRulesLoader) {
            const rules = await window.VPRScanRulesLoader.loadForSubject('Информатика');
            if (rules?.tryDecodeBlank) {
                const blankRes = await rules.tryDecodeBlank(workCanvas, baseRes);
                if (blankRes) return blankRes;
            }
        }
        return baseRes;
    }

    async function processPdfFiles(files) {
        if (!files.length) return;
        try { await ensureLibsLoaded(); } catch (e) { return meshToast(e.message, 'error'); }
        if (!window.pdfjsLib || !window.PDFLib || !window.JSZip) return meshToast('Не найдены библиотеки pdf.js / pdf-lib / JSZip в scripts/libs/.', 'error');

        document.querySelectorAll('.vpr-scan-overlay').forEach(e => e.remove());
        const ov = document.createElement('div');
        ov.className = 'vpr-scan-overlay';
        ov.innerHTML = `<div class="vpr-scan-modal"><div class="vpr-scan-head"><span>📂 Разбор отсканированных работ ВПР</span><button type="button" class="vpr-scan-close">&times;</button></div><div class="vpr-scan-body" id="vprScanBody"><div class="vpr-scan-progress-wrap"><div id="vprScanProgText" style="font-size:13.5px;font-weight:600;color:#1e293b;">⏳ Подготовка PDF...</div><div class="vpr-scan-bar-bg"><div class="vpr-scan-bar-fill" id="vprScanProgBar"></div></div></div></div><div class="vpr-scan-foot"><div id="vprScanFootInfo" style="font-size:12.5px;color:#475569;"></div><div style="display:flex;gap:10px;"><button type="button" id="vprScanCloseBtn" class="vpr-btn-sec" style="flex:0 0 auto;padding:8px 16px;">Закрыть</button><button type="button" id="vprScanZipBtn" class="vpr-btn-scan" style="display:none;padding:9px 18px;font-size:13.5px;">📦 Скачать .zip архив</button></div></div></div>`;
        document.body.appendChild(ov);
        const ui = { body: $('vprScanBody'), progText: $('vprScanProgText'), progBar: $('vprScanProgBar'), footInfo: $('vprScanFootInfo'), zipBtn: $('vprScanZipBtn') };
        ov.querySelector('.vpr-scan-close').onclick = ov.querySelector('#vprScanCloseBtn').onclick = () => ov.remove();

        const rawDocs = [], scannedPages = [], pdfDocs = [], ogeState = { gradingConfig: null, evaluations: [], ignoreIncomplete: false, droppedBlankPages: 0 };

        async function appendPdfFiles(nextFiles) {
            if (!nextFiles.length) return;
            ui.zipBtn.style.display = 'none';
            ui.body.innerHTML = `<div class="vpr-scan-progress-wrap"><div id="vprScanProgText" style="font-size:13.5px;font-weight:600;color:#1e293b;">⏳ Подготовка PDF...</div><div class="vpr-scan-bar-bg"><div class="vpr-scan-bar-fill" id="vprScanProgBar"></div></div></div>`;
            ui.progText = $('vprScanProgText');
            ui.progBar = $('vprScanProgBar');

            const startDocIdx = rawDocs.length;
            let totalPages = 0, processed = 0;
            for (const f of nextFiles) {
                ui.progText.textContent = `⏳ Чтение файла ${f.name}...`;
                const bytes = new Uint8Array(await f.arrayBuffer());
                rawDocs.push({ name: f.name, bytes });
                const doc = await window.pdfjsLib.getDocument({ data: bytes.slice() }).promise;
                pdfDocs.push(doc);
                totalPages += doc.numPages;
            }

            const workCanvas = document.createElement('canvas'), workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
            for (let d = startDocIdx; d < pdfDocs.length; d++) {
                for (let p = 1; p <= pdfDocs[d].numPages; p++) {
                    ui.progText.textContent = `🔍 Сканирование страницы ${++processed} из ${totalPages} (${rawDocs[d].name})...`;
                    ui.progBar.style.width = `${Math.round((processed / Math.max(1, totalPages)) * 100)}%`;
                    const page = await pdfDocs[d].getPage(p), vp1 = page.getViewport({ scale: 1 });
                    const vp = page.getViewport({ scale: Math.min(3.0, Math.max(1.8, 2200 / Math.max(vp1.width, vp1.height))) });
                    workCanvas.width = Math.round(vp.width); workCanvas.height = Math.round(vp.height);
                    workCtx.fillStyle = '#fff'; workCtx.fillRect(0, 0, workCanvas.width, workCanvas.height);
                    await page.render({ canvasContext: workCtx, viewport: vp }).promise;
                    if (isBlankScannedCanvas(workCanvas)) {
                        ogeState.droppedBlankPages = (ogeState.droppedBlankPages || 0) + 1;
                        continue;
                    }
                    const decoded = await decodePageWithScanRules(workCanvas);
                    scannedPages.push({ id: scannedPages.length, docIdx: d, pageIdx: p - 1, fileName: rawDocs[d].name, pageNumber: p, ...decoded, manualAssign: { mode: 'unrecognized', className: '', student: '', side: 'auto', manualRot: 0 } });
                }
            }

            ui.progText.textContent = '📊 Группировка работ и подгрузка класса...';
            await renderPreviewAndBind(ui, rawDocs, pdfDocs, scannedPages, ogeState, appendPdfFiles);
        }

        try {
            await appendPdfFiles(files);
        } catch (err) {
            ui.body.innerHTML = `<div style="color:#dc2626;padding:14px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;"><b>Ошибка обработки PDF:</b> ${esc(err.message)}</div>`;
        }
    }

    async function renderPreviewAndBind(ui, rawDocs, pdfDocs, scannedPages, ogeState, appendPdfFiles) {
        const pre = computeBatchStats(scannedPages);
        let classRoster = [];
        if (window.VPRClassesBridge?.getClasses().includes(pre.majorityClass)) {
            classRoster = await window.VPRClassesBridge.getClassStudents(pre.majorityClass);
        } else if ($('className')?.value.trim() === pre.majorityClass) {
            classRoster = $('studentsList').value.split(/\r?\n/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
        }

        const blankRules = pre.isBlankBatch && window.VPRScanRulesLoader
            ? await window.VPRScanRulesLoader.loadForSubject('Информатика')
            : null;

        const optGroup = (label, list, selectedStu, isWarn) => !list.length ? '' :
            `<optgroup label="${esc(label)}">${list.map(n => `<option value="stu:${esc(n)}" ${isWarn ? 'style="color:#dc2626;font-weight:700;"' : ''} ${selectedStu === n ? 'selected' : ''}>${isWarn ? '❗ ' : ''}${esc(n)}${isWarn ? ' (не хватает 2-го листа)' : ''}</option>`).join('')}</optgroup>`;

        const repaint = () => {
            const st = computeBatchStats(scannedPages, classRoster);
            const recCnt = scannedPages.filter(p => p.found && p.main).length, unrecPages = scannedPages.filter(p => !(p.found && p.main));
            const skipCnt = unrecPages.filter(p => p.manualAssign.mode === 'skip').length;
            const incCnt = Array.from(st.groups.values()).filter(g => g.isIncomplete).length;

            const buildOpts = (m) => {
                const selStu = (m.mode === 'assign' && !m._customText) ? m.student : '';
                return [
                    `<option value="__unrec__" ${m.mode === 'unrecognized' ? 'selected' : ''}>📂 Оставить в «Нераспознанные»</option>`,
                    optGroup(`❗ Неполный комплект (${st.majorityClass})`, st.incompleteList, selStu, true),
                    optGroup(`👥 Весь класс ${st.majorityClass}`, st.otherList, selStu, false),
                    `<option value="__manual__" ${m.mode === 'assign' && m._customText ? 'selected' : ''}>✏️ Ввести класс и ФИ вручную...</option>`,
                    `<option value="__skip__" ${m.mode === 'skip' ? 'selected' : ''}>🗑️ Пропустить лист (не добавлять в архив)</option>`
                ].join('');
            };

            const sortedGroups = Array.from(st.groups.values()).sort((a, b) => a.className.localeCompare(b.className, 'ru', { numeric: true }) || a.student.localeCompare(b.student, 'ru') || a.variantNum - b.variantNum);

            ui.body.innerHTML = `
                <div class="vpr-scan-summary">
                    <div class="vpr-scan-stat">📄 Всего страниц: ${scannedPages.length}</div>
                    <div class="vpr-scan-stat is-ok">✅ Автораспознано: ${recCnt}</div>
                    <div class="vpr-scan-stat">🏫 Класс большинства: ${esc(st.majorityClass)}</div>
                    ${st.unrecognized.length ? `<div class="vpr-scan-stat is-warn">⚠️ В «Нераспознанные»: ${st.unrecognized.length}</div>` : ''}
                    ${incCnt ? `<div class="vpr-scan-stat is-warn">❗ Неполный комплект: ${incCnt} учен.</div>` : ''}
                    ${ogeState.droppedBlankPages ? `<div class="vpr-scan-stat">🧹 Удалено чистых: ${ogeState.droppedBlankPages}</div>` : ''}
                    ${skipCnt ? `<div class="vpr-scan-stat">🗑️ Пропущено: ${skipCnt}</div>` : ''}
                </div>
                ${unrecPages.length ? `<div class="vpr-scan-section is-err">
                    <div class="vpr-scan-section-title" style="color:#b91c1c;"><span>⚠️ Нераспознанные листы (${unrecPages.length})</span><span class="vpr-scan-hint">Неотмеченные попадут в папку «Нераспознанные»</span></div>
                    <div class="vpr-unrec-grid">${unrecPages.map(pg => {
                        const m = pg.manualAssign, isMan = m.mode === 'assign' && m._customText;
                        return `<div class="vpr-unrec-card ${m.mode === 'assign' ? 'is-assigned' : (m.mode === 'skip' ? 'is-skipped' : '')}">
                            <div class="vpr-unrec-thumb-wrap"><img src="${pg.previewDataUrl}" class="vpr-unrec-thumb" style="transform:rotate(${m.manualRot}deg);" title="Увеличить"><button type="button" class="vpr-mini-btn vpr-rot-btn" data-pg="${pg.id}" style="width:100%;">↻ Повернуть 90°</button></div>
                            <div class="vpr-unrec-controls">
                                <div class="vpr-unrec-meta">${esc(pg.fileName)} • стр. ${pg.pageNumber}${pg.answers ? ' • ✓ ответы прочитаны' : ''}</div>
                                <select class="vpr-unrec-select" data-pg="${pg.id}">${buildOpts(m)}</select>
                                ${isMan ? `<input type="text" class="vpr-manual-cls" data-pg="${pg.id}" value="${esc(m.className || st.majorityClass)}" placeholder="Класс"><input type="text" class="vpr-manual-stu" data-pg="${pg.id}" value="${esc(m.student)}" placeholder="Фамилия Имя">` : ''}
                                ${m.mode === 'assign' ? `<select class="vpr-unrec-side" data-pg="${pg.id}"><option value="auto" ${m.side === 'auto' ? 'selected' : ''}>Сторона: Авто (в конец)</option><option value="front" ${m.side === 'front' ? 'selected' : ''}>Лицо (1-я стр.)</option><option value="back" ${m.side === 'back' ? 'selected' : ''}>Оборот (2-я стр.)</option>${st.isBlankBatch ? `<option value="blank" ${m.side === 'blank' ? 'selected' : ''}>Бланк ответов ОГЭ</option>` : ''}</select>` : ''}
                                <button type="button" class="vpr-mini-btn vpr-skip-btn" data-pg="${pg.id}" style="text-align:left;">${m.mode === 'skip' ? '↩️ Вернуть лист' : '🗑️ Пропустить лист'}</button>
                            </div>
                        </div>`;
                    }).join('')}</div>
                </div>` : ''}
                <div id="ogeReviewMount"></div>
                <div class="vpr-scan-section">
                    <div class="vpr-scan-section-title"><span>✅ Отсортированные работы (${sortedGroups.length} учен.)</span><span class="vpr-scan-hint">Работы / Класс / Ученик / Дата.pdf</span></div>
                    <div class="vpr-rec-list">${sortedGroups.length ? sortedGroups.map(g => {
                        const ansCnt = g.answersData?.tasks?.length || 0;
                        const sides = g.pages.map(p => (p.isBlank || p.manualAssign?.side === 'blank') ? 'Бланк ОГЭ' : ({ 1: 'Лицо', 2: 'Оборот' }[(p.found && p.main) ? p.main.pageNum : ({ front: 1, back: 2 }[p.manualAssign.side] || 0)] || 'Одностор.')).join(' + ');
                        return `<div class="vpr-rec-row ${g.isIncomplete ? 'is-incomplete' : ''}">
                            <div class="vpr-rec-info">
                                <div class="vpr-rec-title">${esc(g.className)} • ${esc(g.student)}${g.variantNum ? ` <small>(вар. ${g.variantNum})</small>` : ''}</div>
                                <div class="vpr-rec-pills">
                                    <span class="vpr-pill vpr-pill-info">📄 ${sides}</span>
                                    <span class="vpr-pill ${ansCnt ? 'vpr-pill-ok' : 'vpr-pill-warn'}">${ansCnt ? `✓ Ответы (${ansCnt})` : 'Нет кода ответов'}</span>
                                    ${g.isIncomplete ? '<span class="vpr-pill vpr-pill-warn">❗ Неполный комплект</span>' : ''}
                                    <span class="vpr-scan-hint">${esc(g.dateStr)} ${esc(g.timeStr)}.pdf</span>
                                </div>
                            </div>
                            <div class="vpr-rec-thumbs">${g.pages.map(p => `<img src="${p.previewDataUrl}" class="vpr-rec-mini" title="Стр. ${p.pageNumber} (${esc(p.fileName)})" style="transform:rotate(${(p.found && p.main) ? 0 : p.manualAssign.manualRot}deg);">`).join('')}</div>
                        </div>`;
                    }).join('') : '<div class="vpr-scan-hint">Пока нет привязанных работ.</div>'}</div>
                </div>`;

            const ogeMount = $('ogeReviewMount');
            if (st.isBlankBatch && blankRules && ogeMount) {
                blankRules.renderOgeReviewUI(ogeMount, ogeState, {
                    groups: sortedGroups,
                    incompleteWarnings: st.ogeIncompleteWarnings,
                    onAddMorePdf: async () => {
                        const more = await pickPdfFiles();
                        if (more.length) await appendPdfFiles(more);
                    },
                    onContinueAnyway: () => repaint(),
                    onConfigChanged: () => repaint()
                });
            }

            const blockedIncomplete = st.isBlankBatch && st.ogeIncompleteWarnings.length > 0 && !ogeState.ignoreIncomplete;
            ui.zipBtn.style.display = 'inline-flex';
            ui.zipBtn.disabled = blockedIncomplete;
            ui.zipBtn.title = blockedIncomplete ? 'Сначала дозагрузите бланки/задания или нажмите «Продолжить как есть»' : '';
            ui.footInfo.textContent = blockedIncomplete
                ? '⚠️ Есть неполные комплекты — выберите «Добавить ещё PDF» или «Продолжить как есть»'
                : `В архиве будет: ${sortedGroups.length} работ(ы)${st.unrecognized.length ? ` + ${st.unrecognized.length} в «Нераспознанные»` : ''}${st.isBlankBatch ? ' + Excel' : ''}`;
        };

        const runManualBlankOcr = async (pg) => {
            if (!blankRules) return;
            const st = computeBatchStats(scannedPages, classRoster);
            const grp = Array.from(st.groups.values()).find(g => g.pages.includes(pg));
            const taskCount = grp?.answersData?.tasks?.length || ogeState.gradingConfig?.weights?.length || 10;
            const page = await pdfDocs[pg.docIdx].getPage(pg.pageNumber), vp1 = page.getViewport({ scale: 1 });
            const vp = page.getViewport({ scale: Math.min(3.0, Math.max(1.8, 2200 / Math.max(vp1.width, vp1.height))) });
            const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true });
            c.width = Math.round(vp.width); c.height = Math.round(vp.height);
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            const ocrRes = await blankRules.runBlankOcrOnManualPage(c, pg.manualAssign.manualRot || 0, taskCount, grp?.answersData?.tasks || null);
            pg.isBlank = true;
            pg.blankOcr = ocrRes.blankOcr;
            repaint();
        };

        ui._ctx = { scannedPages, getClassRoster: () => classRoster, repaint, runManualBlankOcr, rawDocs, ogeState, getBlankRules: () => blankRules };
        if (!ui._bound) {
            ui._bound = true;
            ui.body.addEventListener('click', (e) => {
                const ctx = ui._ctx;
                const rotBtn = e.target.closest('.vpr-rot-btn'), skipBtn = e.target.closest('.vpr-skip-btn'), img = e.target.closest('.vpr-unrec-thumb, .vpr-rec-mini');
                if (rotBtn) { const pg = ctx.scannedPages[Number(rotBtn.dataset.pg)]; pg.manualAssign.manualRot = (pg.manualAssign.manualRot + 90) % 360; if (pg.manualAssign.side === 'blank') ctx.runManualBlankOcr(pg); else ctx.repaint(); }
                else if (skipBtn) { const m = ctx.scannedPages[Number(skipBtn.dataset.pg)].manualAssign; m.mode = m.mode === 'skip' ? 'unrecognized' : 'skip'; ctx.repaint(); }
                else if (img) {
                    const z = document.createElement('div');
                    z.className = 'vpr-scan-overlay'; z.style.zIndex = '10000';
                    z.innerHTML = `<img src="${img.src}" style="height:88vh;max-width:92vw;object-fit:contain;background:#fff;border-radius:8px;box-shadow:0 15px 40px rgba(0,0,0,0.45);transform:${img.style.transform || 'none'};cursor:zoom-out;">`;
                    z.onclick = () => z.remove();
                    document.body.appendChild(z);
                }
            });

            ui.body.addEventListener('change', (e) => {
                const ctx = ui._ctx;
                const sel = e.target.closest('.vpr-unrec-select'), sideSel = e.target.closest('.vpr-unrec-side');
                if (sel) {
                    const pg = ctx.scannedPages[Number(sel.dataset.pg)], m = pg.manualAssign, val = sel.value, st = computeBatchStats(ctx.scannedPages, ctx.getClassRoster());
                    if (val === '__unrec__' || val === '__skip__') { m.mode = val === '__skip__' ? 'skip' : 'unrecognized'; m._customText = false; }
                    else if (val === '__manual__') { m.mode = 'assign'; m._customText = true; m.className ||= st.majorityClass; }
                    else if (val.startsWith('stu:')) { m.mode = 'assign'; m._customText = false; m.className = st.majorityClass; m.student = val.slice(4); }
                    if (m.mode === 'assign' && m.side === 'blank') ctx.runManualBlankOcr(pg);
                    else ctx.repaint();
                } else if (sideSel) {
                    const pg = ctx.scannedPages[Number(sideSel.dataset.pg)];
                    pg.manualAssign.side = sideSel.value;
                    if (sideSel.value === 'blank') ctx.runManualBlankOcr(pg);
                    else { pg.isBlank = false; ctx.repaint(); }
                }
            });

            ui.body.addEventListener('input', (e) => {
                const inp = e.target.closest('.vpr-manual-cls, .vpr-manual-stu');
                if (!inp) return;
                ui._ctx.scannedPages[Number(inp.dataset.pg)].manualAssign[inp.classList.contains('vpr-manual-cls') ? 'className' : 'student'] = inp.value;
            });

            ui.zipBtn.onclick = async () => {
                const ctx = ui._ctx;
                ui.zipBtn.disabled = true; ui.zipBtn.textContent = '⏳ Сборка PDF и ZIP...';
                try { await buildAndDownloadZip(ctx.rawDocs, ctx.scannedPages, ctx.getClassRoster(), ui, ctx.ogeState, ctx.getBlankRules()); ui.zipBtn.textContent = '✅ Архив скачан!'; }
                catch (err) { meshToast('Ошибка сборки архива: ' + err.message, 'error'); }
                finally { setTimeout(() => { ui.zipBtn.disabled = false; ui.zipBtn.textContent = '📦 Скачать .zip архив'; }, 2000); }
            };
        }

        repaint();
    }

    // =========================================================================
    // 4. СБОРКА PDF С ЛЕВЫМ ПОЛЕМ И КРАСНЫМИ ОТВЕТАМИ + УПАКОВКА В ZIP
    // =========================================================================
    async function appendAlignedPageWithAnswers(outDoc, srcPdfDoc, pg, answersForSide) {
        const totalCw = ((srcPdfDoc.getPage(pg.pageIdx).getRotation().angle || 0) + (pg.found ? pg.rotDeg : 0) + ((pg.found && pg.main) ? 0 : pg.manualAssign.manualRot)) % 360;
        const ccw = (360 - totalCw) % 360, [emb] = await outDoc.embedPdf(srcPdfDoc, [pg.pageIdx]);
        const swap = ccw === 90 || ccw === 270, W = swap ? emb.height : emb.width, H = swap ? emb.width : emb.height;
        const hasAns = Array.isArray(answersForSide) && answersForSide.length > 0;
        const canNorm = pg.found && pg.barGeo && (pg.main || pg.manualAssign.manualRot === 0);

        let outW = W, outH = H, scale = 1, cropLeft = 0, cropTop = 0;
        let isA5 = false, sheetH = H, byAnchor = pg.anchorBottomNorm * H;
        let drawX = 0, drawY = 0, totalCcw = ccw;

        if (canNorm) {
            const geo = pg.barGeo;
            const bx = geo.centerXNorm * W, byTop = geo.topNorm * H;
            const barW = geo.widthNorm * W, barH = Math.max(1, geo.heightNorm * H);
            isA5 = (barW / barH) < 42;
            const ptPerMmH = barH / 4.55;
            const ptPerMm = isA5 ? Math.max(ptPerMmH * 0.80, Math.min(ptPerMmH * 1.15, barW / 134.5)) : ptPerMmH;
            const sheetW = (isA5 ? 148.5 : 297) * ptPerMm;
            sheetH = 210 * ptPerMm;

            if (isA5 && (sheetW < W * 0.90 || sheetH < H * 0.90)) {
                const A4_W = 595.28, A4_H = 841.89;
                let cropW = Math.min(W, 156 * ptPerMm);
                let cropH = cropW * (A4_H / A4_W);
                if (cropH > H) { cropH = H; cropW = cropH * (A4_W / A4_H); }
                cropLeft = Math.max(0, Math.min(W - cropW, bx - cropW * 0.5));
                cropTop = Math.max(0, Math.min(H - cropH, byTop - 18 * ptPerMm));
                outW = A4_W; outH = A4_H; scale = A4_W / cropW;
            }

            const leftM = hasAns ? Math.max(105, Math.round(outW * 0.24)) : 0;
            const ux = bx, uy = H - byAnchor;
            const [ex0, ey0] = ccw === 0 ? [ux, uy] : ccw === 90 ? [uy, W - ux] : ccw === 180 ? [W - ux, H - uy] : [H - uy, ux];
            const outBarX = leftM + (bx - cropLeft) * scale;
            const outBarY = outH - (byAnchor - cropTop) * scale;
            totalCcw = ccw + geo.skewDeg;
            const rad = (totalCcw * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
            drawX = outBarX - scale * (ex0 * cos - ey0 * sin);
            drawY = outBarY - scale * (ex0 * sin + ey0 * cos);
        }

        const leftM = hasAns ? Math.max(105, Math.round(outW * 0.24)) : 0;
        const page = outDoc.addPage([outW + leftM, outH]);
        page.drawRectangle({ x: 0, y: 0, width: outW + leftM, height: outH, color: window.PDFLib.rgb(1, 1, 1) });

        if (canNorm) {
            page.drawPage(emb, { x: drawX, y: drawY, xScale: scale, yScale: scale, rotate: window.PDFLib.degrees(totalCcw) });
        } else {
            const pos = { 0: [leftM, 0], 90: [leftM + W, 0], 180: [leftM + W, H], 270: [leftM, H] }[ccw];
            page.drawPage(emb, { x: pos[0], y: pos[1], rotate: window.PDFLib.degrees(ccw) });
        }

        if (!hasAns) return;
        if (canNorm && leftM > 0) page.drawRectangle({ x: 0, y: 0, width: leftM, height: outH, color: window.PDFLib.rgb(1, 1, 1) });
        page.drawLine({ start: { x: leftM - 2, y: 12 }, end: { x: leftM - 2, y: outH - 12 }, thickness: 0.7, color: window.PDFLib.rgb(0.82, 0.85, 0.89) });

        const contentH = (canNorm && isA5 ? Math.min(sheetH, H) : outH / scale) * scale;
        const anchorYOut = (byAnchor - cropTop) * scale;
        let minTopY = outH - 8;
        for (const t of [...answersForSide].sort((a, b) => a.y7 - b.y7)) {
            const lbl = renderAnswerLabelPng(t.answer, leftM - 10, t.num), png = await outDoc.embedPng(lbl.bytes);
            let topY = Math.min(minTopY, outH - (anchorYOut + (t.y7 / 127) * contentH));
            if (topY - lbl.heightPt < 6) topY = lbl.heightPt + 6;
            page.drawImage(png, { x: 4, y: topY - lbl.heightPt, width: lbl.widthPt, height: lbl.heightPt });
            minTopY = topY - lbl.heightPt - 4;
        }
    }

    async function buildAndDownloadZip(rawDocs, scannedPages, classRoster, ui, ogeState = null, blankRules = null) {
        const st = computeBatchStats(scannedPages, classRoster);
        const srcPdfDocs = await Promise.all(rawDocs.map(rd => window.PDFLib.PDFDocument.load(rd.bytes)));
        const zip = new window.JSZip(), root = zip.folder('Работы');

        const evalMap = new Map();
        if (st.isBlankBatch && blankRules && ogeState?.evaluations) {
            for (const ev of ogeState.evaluations) evalMap.set(ev.grp.key, ev);
        }

        const nameVars = new Map();
        st.groups.forEach(g => {
            const k = `${g.className}__${g.student}`, arr = nameVars.get(k) || [];
            if (!arr.includes(g.variantNum)) arr.push(g.variantNum);
            nameVars.set(k, arr);
        });

        let done = 0, total = st.groups.size + st.unrecognized.length;
        for (const grp of st.groups.values()) {
            ui.footInfo.textContent = `Сборка PDF: ${++done}/${total}...`;
            const outDoc = await window.PDFLib.PDFDocument.create(), ansTasks = grp.answersData?.tasks || [];
            const evaluation = evalMap.get(grp.key) || null;
            for (const pg of grp.pages) {
                if (st.isBlankBatch && blankRules && (pg.isBlank || pg.manualAssign?.side === 'blank')) {
                    await blankRules.appendAnnotatedBlankPage(outDoc, srcPdfDocs[pg.docIdx], pg, evaluation, ogeState.gradingConfig);
                } else {
                    const side = pg.found && pg.main ? (pg.main.pageNum === 2 ? 1 : 0) : (pg.manualAssign.side === 'back' ? 1 : 0);
                    const sideAnswers = st.isBlankBatch ? [] : ((pg.found && (pg.main || pg.manualAssign.manualRot === 0)) ? ansTasks.filter(t => (t.pageSide ? 1 : 0) === side) : []);
                    await appendAlignedPageWithAnswers(outDoc, srcPdfDocs[pg.docIdx], pg, sideAnswers);
                }
            }
            const sameVars = nameVars.get(`${grp.className}__${grp.student}`) || [grp.variantNum], nIdx = sameVars.indexOf(grp.variantNum);
            const stuFolder = nIdx > 0 ? `${sanitizePath(grp.student, 'Ученик')} (${nIdx})` : sanitizePath(grp.student, 'Ученик');
            const fBase = `${sanitizePath(grp.dateStr)} ${sanitizePath(grp.timeStr)}`;
            root.folder(sanitizePath(grp.className, 'Класс')).folder(stuFolder).file(sameVars.length > 1 && grp.variantNum ? `${fBase} (вар. ${grp.variantNum}).pdf` : `${fBase}.pdf`, await outDoc.save());
        }

        if (st.unrecognized.length) {
            const unrecFolder = root.folder('Нераспознанные');
            for (const pg of st.unrecognized) {
                ui.footInfo.textContent = `Нераспознанные: ${++done}/${total}...`;
                const outDoc = await window.PDFLib.PDFDocument.create();
                await appendAlignedPageWithAnswers(outDoc, srcPdfDocs[pg.docIdx], pg, []);
                unrecFolder.file(`стр_${String(pg.pageNumber).padStart(3, '0')}_${sanitizePath(pg.fileName.replace(/\.pdf$/i, ''), 'scan')}.pdf`, await outDoc.save());
            }
        }

        if (st.isBlankBatch && blankRules && ogeState?.evaluations?.length) {
            ui.footInfo.textContent = '📊 Формирование Excel таблицы...';
            const xlsxBytes = await blankRules.buildResultsXlsxBytes(ogeState.evaluations, ogeState.gradingConfig);
            zip.file(`Результаты_${sanitizePath(st.majorityClass, 'Класс')}.xlsx`, xlsxBytes);
        }

        const now = new Date();
        const zipName = `${pad2(now.getDate())}.${pad2(now.getMonth() + 1)}.${now.getFullYear()} ${pad2(now.getHours())}.${pad2(now.getMinutes())}.${pad2(now.getSeconds())}.zip`;
        ui.footInfo.textContent = '🗜️ Упаковка .zip архива...';
        const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = zipName;
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
    }

    scanBtn.addEventListener('click', async () => {
        const files = await pickPdfFiles();
        if (files.length) await processPdfFiles(files);
    });
})();

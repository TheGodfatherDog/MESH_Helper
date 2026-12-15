// scripts/noHomework.js

window.initNoHomework = function () {
    const SEL = {
        controls: '#mshhlpr-schedule-controls',
        btnId: 'mesh-no-hw-btn',
        modalId: 'mshhlpr-no-hw-ui',
        weekHeader: '.BGhWmbpXf3A9L1IQ span.BTBt1wRzNcfIB7cb'
    };

    const MONTHS_RU = {
        янв: 1, фев: 2, мар: 3, апр: 4, ма: 5, июн: 6,
        июл: 7, авг: 8, сен: 9, окт: 10, ноя: 11, дек: 12
    };
    const DAYS_RU = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

    let isRunning = false;
    const abortCtrl = { aborted: false };
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const pad = n => String(n).padStart(2, '0');
    const fmtIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const isoToRu = iso => (iso && iso.length >= 10) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : iso;
    const getApiBase = () => (typeof getMeshApiBase === 'function' ? getMeshApiBase() : (window.getMeshApiBase?.() || location.origin));

    function parseRuMonth(word) {
        const w = String(word || '').toLowerCase().trim();
        for (const [k, m] of Object.entries(MONTHS_RU)) {
            if (w.startsWith(k)) return m;
        }
        return null;
    }

    function getOpenWeekRange() {
        let perfRange = null;
        if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
            try {
                const entries = performance.getEntriesByType('resource');
                for (let i = entries.length - 1; i >= 0; i--) {
                    const url = entries[i]?.name || '';
                    if (!url.includes('schedule_items') || url.includes('class_unit_id=')) continue;
                    const mFrom = url.match(/[?&]from=(\d{4}-\d{2}-\d{2})/);
                    const mTo = url.match(/[?&]to=(\d{4}-\d{2}-\d{2})/);
                    if (mFrom && mTo && mFrom[1] < mTo[1]) {
                        const d1 = new Date(`${mFrom[1]}T12:00:00`);
                        const d2 = new Date(`${mTo[1]}T12:00:00`);
                        const diffDays = Math.round((d2 - d1) / 86400000);
                        if (diffDays >= 4 && diffDays <= 8) {
                            perfRange = { from: mFrom[1], to: mTo[1], source: 'performance_network' };
                            break;
                        }
                    }
                }
            } catch (e) {}
        }

        const refDate = perfRange ? new Date(`${perfRange.from}T12:00:00`) : new Date();
        const refYear = refDate.getFullYear(), refMonth = refDate.getMonth() + 1;
        const fixYear = (y, m) => (refMonth === 12 && m === 1) ? y + 1 : ((refMonth === 1 && m === 12) ? y - 1 : y);
        const weekFromDate = d => {
            const mon = new Date(d);
            mon.setHours(12, 0, 0, 0);
            mon.setDate(mon.getDate() - ((mon.getDay() || 7) - 1));
            const sun = new Date(mon);
            sun.setDate(mon.getDate() + 6);
            return { from: fmtIso(mon), to: fmtIso(sun), source: 'dom_header' };
        };

        const headerText = (document.querySelector(SEL.weekHeader)?.textContent || document.querySelector('.BGhWmbpXf3A9L1IQ')?.textContent || '').trim();
        if (headerText) {
            const fullNums = [...headerText.matchAll(/(\d{2})\.(\d{2})\.(\d{4})/g)];
            if (fullNums.length >= 2) {
                return weekFromDate(new Date(+fullNums[0][3], +fullNums[0][2] - 1, +fullNums[0][1], 12));
            }
            const year = Number(headerText.match(/\b(20\d{2})\b/)?.[1] || refYear);
            const mSame = headerText.match(/(\d{1,2})\s*[–\-—]\s*(\d{1,2})\s+([а-яё]+)\.?/i);
            const m = mSame ? parseRuMonth(mSame[3]) : null;
            if (m) return weekFromDate(new Date(fixYear(year, m), m - 1, +mSame[1], 12));
            const mDiff = headerText.match(/(\d{1,2})\s+([а-яё]+)\.?\s*[–\-—]\s*(\d{1,2})\s+([а-яё]+)\.?/i);
            const m1 = mDiff ? parseRuMonth(mDiff[2]) : null, m2 = mDiff ? parseRuMonth(mDiff[4]) : null;
            if (m1 && m2) return weekFromDate(new Date(m1 > m2 ? year - 1 : year, m1 - 1, +mDiff[1], 12));
        }

        for (const hdr of document.querySelectorAll('.BGhWmbpXf3A9L1IQ .QN6g3q4k70_f36be')) {
            const txt = (hdr.querySelector('span.BTBt1wRzNcfIB7cb')?.textContent || hdr.textContent || '').trim();
            const mDot = txt.match(/(\d{1,2})\.(\d{2})(?:\.(\d{4}))?/);
            if (mDot) return weekFromDate(new Date(mDot[3] ? +mDot[3] : fixYear(refYear, +mDot[2]), +mDot[2] - 1, +mDot[1], 12));
            const mWord = txt.match(/(\d{1,2})\s+([а-яё]+)\.?/i), mon = mWord ? parseRuMonth(mWord[2]) : null;
            if (mon) return weekFromDate(new Date(fixYear(refYear, mon), mon - 1, +mWord[1], 12));
        }

        if (perfRange) return perfRange;
        return { ...weekFromDate(new Date()), source: 'fallback_current_week' };
    }

    function isLessonPast(item, dateIso) {
        if (item?.iso_date_time) {
            const ts = new Date(item.iso_date_time).getTime();
            if (!Number.isNaN(ts)) return ts < Date.now();
        }
        if (dateIso) {
            const todayIso = fmtIso(new Date());
            if (dateIso < todayIso) return true;
            if (dateIso > todayIso) return false;
            if (Array.isArray(item?.time) && item.time.length >= 2) {
                const now = new Date();
                const nowMins = now.getHours() * 60 + now.getMinutes();
                const startMins = Number(item.time[0]) * 60 + Number(item.time[1]);
                return startMins < nowMins;
            }
        }
        return false;
    }

    async function postHomeworkAbsence(item, { apiBase, makeHeaders }) {
        const ruDate = isoToRu(item.date);
        try {
            const res = await fetch(`${apiBase}/api/ej/core/teacher/v1/homework_absences`, {
                method: 'POST',
                headers: makeHeaders('teacherweb', true),
                body: JSON.stringify({ comment: '', group_id: Number(item.group_id), date: ruDate })
            });
            const text = await res.text();
            if (!res.ok) {
                console.log(`[МЭШ][noHomework][API] Ошибка POST homework_absences (HTTP ${res.status}): ${text || '(пустое тело ответа)'}`);
            }
            return { ok: res.ok, status: res.status, date: ruDate, text };
        } catch (err) {
            const msg = err?.message || String(err);
            console.log(`[МЭШ][noHomework][API] Сбой POST homework_absences: ${msg}`);
            return { ok: false, status: 0, date: ruDate, text: msg };
        }
    }

    async function runProcess(mode) {
        isRunning = true;
        abortCtrl.aborted = false;
        let ui = null;

        try {
            const apiBase = getApiBase();
            const auth = typeof getMeshAuthSession === 'function' ? await getMeshAuthSession() : null;
            if (!auth?.token) {
                meshToast('Сессионный токен не найден. Обновите страницу и повторите попытку.', 'error');
                return;
            }

            let profileId = auth.profileId || '';
            if (!profileId && typeof getMeshSessionInfo === 'function') {
                const info = await getMeshSessionInfo({ apiBase, token: auth.token });
                profileId = info?.profileId || '';
            }
            const aid = typeof resolveMeshAcademicYearId === 'function'
                ? await resolveMeshAcademicYearId(auth.aid, { apiBase, token: auth.token, profileId })
                : String(auth.aid || '14');

            const { from, to, source } = getOpenWeekRange();
            console.log('[МЭШ][noHomework][API] Определена открытая неделя на странице:', { from, to, source });
            const makeHeaders = (sub = 'teacherweb', isPost = false) => ({
                authorization: `Bearer ${auth.token}`,
                ...(profileId ? { 'profile-id': String(profileId) } : {}),
                aid: String(aid),
                'x-mes-subsystem': sub,
                'x-mes-hostid': '9',
                'x-mes-roleid': '9',
                accept: 'application/json',
                ...(isPost ? { 'content-type': 'application/json' } : {})
            });

            const schUrl = `${apiBase}/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${aid}&teacher_id=${profileId}&from=${from}&to=${to}&without_canceled_lesson=true&with_group_class_subject_info=true&per_page=400`;
            let schRes = await fetch(schUrl, { headers: makeHeaders('teacherweb') });
            if (!schRes.ok) schRes = await fetch(schUrl, { headers: makeHeaders('journalw') });
            if (!schRes.ok) throw new Error(`Ошибка загрузки расписания: HTTP ${schRes.status}`);

            const schJson = await schRes.json();
            const rawItems = Array.isArray(schJson) ? schJson : (schJson?.schedule_items || schJson?.data || []);
            const items = rawItems.filter(i => i && !i.cancelled && !i.is_canceled && !i.deleted_at);
            const lessonIds = items.map(i => i.id).filter(Boolean);

            if (!lessonIds.length) {
                meshToast('На выбранной неделе уроки не найдены.', 'info');
                return;
            }

            const presenceData = [];
            for (let i = 0; i < lessonIds.length; i += 150) {
                const chunk = lessonIds.slice(i, i + 150);
                const pRes = await fetch(`${apiBase}/api/ej/core/teacher/v1/homework_presence?lesson_schedule_item_ids=${chunk.join(',')}`, {
                    headers: makeHeaders('teacherweb')
                });
                if (!pRes.ok) throw new Error(`Ошибка проверки статусов ДЗ: HTTP ${pRes.status}`);
                const pJson = await pRes.json();
                const list = Array.isArray(pJson) ? pJson : (pJson?.data || []);
                presenceData.push(...list);
            }

            const presenceMap = new Map();
            presenceData.forEach(p => presenceMap.set(Number(p.lesson_schedule_item_id), p));

            const seen = new Set();
            const targetsToPost = [];

            items.forEach(item => {
                const info = presenceMap.get(Number(item.id));
                if (!info || info.is_homework_exist || info.is_homework_absences) return;

                const date = normMeshIsoDate(item?.iso_date_time || item?.date || item?.iso_date);
                if (!date || !item.group_id) return;

                if (mode === 'past' && !(info.is_end_prev_lesson === true || isLessonPast(item, date))) return;

                const key = `${item.group_id}_${date}`;
                if (seen.has(key)) return;
                seen.add(key);

                const dObj = new Date(`${date}T12:00:00`);
                const dayName = DAYS_RU[(dObj.getDay() || 7) - 1] || date;
                targetsToPost.push({
                    group_id: Number(item.group_id),
                    date,
                    group_name: item.group_name || item.group?.name || item.class_unit_name || `Группа ${item.group_id}`,
                    dayName
                });
            });

            console.log('[МЭШ][noHomework][API] Анализ недели:', {
                mode,
                from,
                to,
                totalLessons: items.length,
                presenceData,
                targetsToPost
            });

            if (!targetsToPost.length) {
                meshToast(mode === 'past'
                    ? 'На этой неделе нет прошедших уроков без домашнего задания!'
                    : 'На этой неделе нет уроков, которым нужно выставить «Без ДЗ»!', 'info');
                return;
            }

            ui = createUI(targetsToPost.length);
            let success = 0;

            for (let i = 0; i < targetsToPost.length; i++) {
                if (abortCtrl.aborted) {
                    ui.done('Остановлено', false);
                    break;
                }
                const cur = targetsToPost[i];
                ui.update(i, targetsToPost.length, `${cur.group_name} (${cur.dayName})`);

                const res = await postHomeworkAbsence(cur, { apiBase, makeHeaders });

                console.log('[МЭШ][noHomework][API] Выставлено "Без ДЗ":', {
                    group_id: cur.group_id,
                    date: res.date,
                    group_name: cur.group_name,
                    ok: res.ok,
                    status: res.status
                });

                if (res.ok) success++;
                ui.log(cur.group_name, cur.dayName, res.ok);

                if (i < targetsToPost.length - 1) await sleep(100);
            }

            if (!abortCtrl.aborted) {
                ui.update(targetsToPost.length, targetsToPost.length, 'Готово!');
                ui.done(`🎉 Готово: ${success} из ${targetsToPost.length}. Обновите страницу.`);
            }
        } catch (e) {
            console.log('[МЭШ][noHomework][API] Ошибка выполнения:', { error: e?.message || String(e) });
            if (ui) ui.done(`Ошибка: ${e?.message || e}`, false);
            else meshToast(`Ошибка: ${e?.message || e}`, 'error');
        } finally {
            isRunning = false;
        }
    }

    function createUI(total) {
        document.getElementById(SEL.modalId)?.remove();
        const box = document.createElement('div');
        box.id = SEL.modalId;
        box.style.cssText = 'position:fixed!important;bottom:20px!important;left:20px!important;width:320px!important;background:#fff!important;border-radius:10px!important;box-shadow:0 8px 24px rgba(0,0,0,0.25)!important;z-index:9999999!important;overflow:hidden!important;font-family:sans-serif!important;font-size:12px!important;';
        box.innerHTML = `
            <div style="background:linear-gradient(135deg,#e74c3c,#c62828);color:#fff;padding:8px 12px;font-weight:700;display:flex;justify-content:space-between;align-items:center;">
                <span>🚫 Прогресс «Нет ДЗ»</span>
                <button id="msh-nhw-stp" style="background:rgba(255,255,255,0.2);border:none;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer;font-size:11px;">⏹️ Стоп</button>
            </div>
            <div style="padding:8px 12px;background:#fafafa;border-bottom:1px solid #eee;">
                <div style="display:flex;justify-content:space-between;margin-bottom:4px;font-weight:600;color:#555;">
                    <span id="msh-nhw-t">Подготовка...</span><span id="msh-nhw-p">0%</span>
                </div>
                <div style="width:100%;height:4px;background:#e0e0e0;border-radius:2px;overflow:hidden;">
                    <div id="msh-nhw-b" style="width:0%;height:100%;background:#2e7d32;transition:width .2s;"></div>
                </div>
            </div>
            <ul id="msh-nhw-l" style="list-style:none;margin:0;padding:6px 10px;max-height:120px;overflow-y:auto;display:flex;flex-direction:column;gap:3px;"></ul>`;
        document.body.appendChild(box);

        const stop = box.querySelector('#msh-nhw-stp');
        stop.onclick = () => { abortCtrl.aborted = true; stop.textContent = 'Остановка...'; };

        return {
            update(done, tot, txt) {
                const pct = tot > 0 ? Math.round((done / tot) * 100) : 100;
                box.querySelector('#msh-nhw-t').textContent = txt;
                box.querySelector('#msh-nhw-p').textContent = `${pct}%`;
                box.querySelector('#msh-nhw-b').style.width = `${pct}%`;
            },
            log(name, day, ok) {
                const li = document.createElement('li');
                li.style.cssText = `padding:2px 6px;border-radius:3px;font-size:11px;background:${ok ? '#e8f5e9' : '#ffebee'};color:${ok ? '#2e7d32' : '#c62828'};`;
                li.textContent = `${ok ? '✅' : '❌'} ${name} (${day})`;
                box.querySelector('#msh-nhw-l')?.prepend(li);
            },
            done(txt, ok = true) {
                const t = box.querySelector('#msh-nhw-t');
                if (t) { t.textContent = txt; t.style.color = ok ? '#2e7d32' : '#c62828'; }
                stop.textContent = 'Закрыть';
                stop.onclick = () => box.remove();
            }
        };
    }

    function showConfirmModal() {
        document.querySelectorAll('.mshhlpr-modal-overlay').forEach(el => el.remove());
        const ov = document.createElement('div');
        ov.className = 'mshhlpr-modal-overlay';
        ov.innerHTML = `
            <div class="mshhlpr-modal-content" style="width: 410px; text-align: center;">
                <div class="mshhlpr-modal-header" style="background: linear-gradient(135deg, #e74c3c, #c62828) !important;">
                    <span>⚠️ Выставить «Нет ДЗ»?</span>
                    <button class="mshhlpr-modal-close">&times;</button>
                </div>
                <div class="mshhlpr-modal-body" style="padding: 16px; font-size: 13.5px; color: #333;">
                    Каким урокам выставить «без ДЗ»?
                </div>
                <div class="mshhlpr-modal-footer" style="justify-content: flex-end; gap: 8px; flex-wrap: wrap;">
                    <button id="msh-nhw-c" class="mshhlpr-action-btn-secondary">Отмена</button>
                    <button id="msh-nhw-all" class="mshhlpr-btn" style="background:#f59e0b!important;color:#fff!important;border:none!important;">Всем</button>
                    <button id="msh-nhw-past" class="mshhlpr-btn mshhlpr-btn-danger">Только прошедшим</button>
                </div>
            </div>`;
        document.body.appendChild(ov);

        const close = () => ov.remove();
        ov.querySelector('.mshhlpr-modal-close').onclick = close;
        ov.querySelector('#msh-nhw-c').onclick = close;
        ov.onclick = e => e.target === ov && close();
        ov.querySelector('#msh-nhw-past').onclick = () => { close(); runProcess('past').catch(() => {}); };
        ov.querySelector('#msh-nhw-all').onclick = () => { close(); runProcess('all').catch(() => {}); };
    }

    function injectButton() {
        if (!location.pathname.includes('/schedule') || location.pathname.includes('/lesson') || document.getElementById(SEL.btnId)) return;
        const controls = document.querySelector(SEL.controls) || document.querySelector('#mesh-ndo-tgl')?.closest('label')?.parentElement;
        if (!controls) return;

        const btn = document.createElement('button');
        btn.id = SEL.btnId;
        btn.type = 'button';
        btn.className = 'mshhlpr-universal-toggle-btn mshhlpr-compact-toggle';
        btn.style.cssText = 'background:linear-gradient(135deg, #e74c3c, #c62828)!important;border:1px solid rgba(0,0,0,0.2)!important;margin-left:3px!important;cursor:pointer!important;';
        btn.innerHTML = '<span class="mshhlpr-universal-toggle-text" style="color:#fff!important;font-weight:700;">🚫 Всем "Нет ДЗ"</span>';
        btn.onclick = e => {
            e.preventDefault(); e.stopPropagation();
            if (isRunning) return meshToast('Процесс уже выполняется.', 'warning');
            showConfirmModal();
        };
        controls.appendChild(btn);
    }

    let scheduled = false;
    new MutationObserver(() => {
        if (!scheduled) {
            scheduled = true;
            window.requestAnimationFrame(() => { injectButton(); scheduled = false; });
        }
    }).observe(document.body, { childList: true, subtree: true });

    injectButton();
};

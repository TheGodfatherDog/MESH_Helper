// scripts/schedulePDF.js

(() => {
    const NDO_KEYS = ['ндо', 'на дому', 'индив'];
    const bellsCache = new Map();
    const bellsInFlight = new Map();
    const getApiBase = () => (typeof getMeshApiBase === 'function' ? getMeshApiBase() : (window.getMeshApiBase?.() || location.origin));
    const pad = n => String(n).padStart(2, '0');
    const fmtIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    window.initSchedulePDF = () => {
        if (location.href.includes('schedule')) injectPrintButton();

        let isScheduled = false;
        new MutationObserver(() => {
            if (isScheduled) return;
            isScheduled = true;
            window.requestAnimationFrame(() => {
                if (location.href.includes('schedule')) injectPrintButton();
                else document.getElementById('mesh-print-schedule-btn')?.remove();
                isScheduled = false;
            });
        }).observe(document.body, { childList: true, subtree: true });
    };

    function injectPrintButton() {
        if (document.getElementById('mesh-print-schedule-btn')) return;
        const aside = document.querySelector('aside.rUlQ9EWlNWIMbbZh.Et14spNe2tEZiyY3');
        if (!aside) return;

        const btn = document.createElement('button');
        btn.id = 'mesh-print-schedule-btn';
        btn.className = 'mshhlpr-universal-toggle-btn mshhlpr-compact-toggle';
        btn.style.cssText = 'margin-right: 6px !important;';
        btn.innerHTML = `<span class="mshhlpr-universal-toggle-text">🖨️ Печать расписания этой недели</span>`;
        btn.onclick = (e) => { e.preventDefault(); openPrintChoiceModal(); };
        aside.prepend(btn);
    }

    function openPrintChoiceModal() {
        document.querySelectorAll('.mshhlpr-modal-overlay').forEach(el => el.remove());
        const ov = document.createElement('div');
        ov.className = 'mshhlpr-modal-overlay';
        
        const opts = { subject: false, cabinet: false, ndo: false };
        const items = [['subject', 'Название предмета'], ['cabinet', 'Кабинет'], ['ndo', 'Добавить НДО']];

        // Предварительно считываем настройки из памяти, пока пользователь выбирает тумблеры,
        // чтобы вызов window.open при нажатии кнопки был строго синхронным (Safari не заблокирует поп-ап)
        let storageData = {};
        chrome.storage.local.get(['activeTeacher', 'profiles', 'globalBellSchedule'], res => {
            storageData = res || {};
        });

        ov.innerHTML = `
            <div class="mshhlpr-modal-content" style="width:400px;text-align:center;">
                <div class="mshhlpr-modal-header" style="padding:14px 18px;display:flex;justify-content:space-between;">
                    <span>🖨️ Настройка печати расписания</span>
                    <button class="mshhlpr-modal-close" style="cursor:pointer;background:0;border:0;font-size:18px;">&times;</button>
                </div>
                <div class="mshhlpr-modal-body" style="flex-direction:column;padding:18px;gap:12px;">
                    <div style="font-size:13px;color:#666;text-align:left;">Выберите данные для вывода (по умолчанию только класс):</div>
                    <div style="display:flex;flex-direction:column;gap:8px;background:#f5f5f5;padding:12px 16px;border-radius:8px;border:1px solid #e0e0e0;">
                        ${items.map(([k, lbl]) => `
                            <div class="msh-tgl-row" data-key="${k}" style="display:flex;justify-content:space-between;align-items:center;cursor:pointer;user-select:none;padding:4px 0;">
                                <span style="font-size:13px;font-weight:600;color:#333;">${lbl}</span>
                                <div style="width:34px;height:18px;background:#ccc;border-radius:10px;position:relative;transition:.25s;">
                                    <div style="width:14px;height:14px;background:#fff;border-radius:50%;position:absolute;top:2px;left:2px;transition:.25s;box-shadow:0 1px 2px rgba(0,0,0,.2);"></div>
                                </div>
                            </div>`).join('')}
                    </div>
                    <button id="msh-print-dom" class="mshhlpr-universal-toggle-btn" style="justify-content:center;cursor:pointer;width:100%;height:36px;margin-top:4px;">
                        <span class="mshhlpr-universal-toggle-text">📄 Сформировать расписание</span>
                    </button>
                </div>
            </div>`;

        document.body.appendChild(ov);
        const close = () => ov.remove();
        ov.querySelector('.mshhlpr-modal-close').onclick = close;
        ov.onclick = e => e.target === ov && close();

        // Компактное переключение тумблеров
        ov.querySelectorAll('.msh-tgl-row').forEach(row => {
            const k = row.dataset.key;
            const bar = row.lastElementChild;
            const knob = bar.firstElementChild;
            row.onclick = () => {
                opts[k] = !opts[k];
                bar.style.background = opts[k] ? '#4caf50' : '#ccc';
                knob.style.left = opts[k] ? '18px' : '2px';
            };
        });

        ov.querySelector('#msh-print-dom').onclick = () => {
            close();
            let printWin = null;
            try { printWin = window.open('', '_blank'); } catch (e) {}
            if (!printWin) {
                meshToast('Браузер заблокировал открытие вкладки. Пожалуйста, разрешите всплывающие окна в настройках браузера.', 'warning');
                return;
            }
            try {
                printWin.document.open();
                printWin.document.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Загрузка расписания...</title></head><body style="font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;color:#2e7d32;font-size:18px;font-weight:700;">⏳ Загрузка расписания и звонков из API МЭШ...</body></html>');
                printWin.document.close();
            } catch (e) {}
            printFromAPI({ showSubject: opts.subject, showCabinet: opts.cabinet, showNdo: opts.ndo }, storageData, printWin);
        };
    }

    const timeToMins = str => {
        const m = String(str || '').match(/(\d{1,2})[:.](\d{2})/);
        return m ? (+m[1] * 60 + +m[2]) : 0;
    };

    const isoDayOfWeek = raw => {
        if (!raw) return 1;
        const m = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})/);
        const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(raw);
        if (Number.isNaN(d.getTime())) return 1;
        return d.getDay() || 7;
    };

    async function fetchBellsTimetables(apiBase, bellIds, headers) {
        const uniq = [...new Set(bellIds.map(Number).filter(Boolean))].sort((a, b) => a - b);
        if (!uniq.length) return null;
        const key = `${apiBase}|${uniq.join(',')}`;
        if (bellsCache.has(key)) return bellsCache.get(key);
        if (bellsInFlight.has(key)) return bellsInFlight.get(key);

        const p = (async () => {
            try {
                const res = await fetch(`${apiBase}/api/ej/core/teacher/v1/bells_timetables?ids=${uniq.join(',')}&include=bells_day_timetables`, {
                    headers: { ...headers, 'x-mes-subsystem': 'teacherweb' }
                });
                if (!res.ok) return null;
                const raw = await res.json();
                const list = Array.isArray(raw) ? raw : (raw?.bells_timetables || raw?.data || []);
                if (!list.length) return null;

                const byId = new Map(), flat = [];
                list.forEach(tt => {
                    const dayMap = new Map();
                    (tt?.bells_day_timetables || []).forEach(dt => {
                        const bells = (dt?.bells || []).filter(b => b && b.is_lesson !== false).map(b => {
                            const start = timeToMins(b.begin_time), end = timeToMins(b.end_time);
                            return { num: Number(b.study_ordinal || b.ordinal) || null, start, duration: end > start ? (end - start) : 40 };
                        }).filter(b => b.num || b.start > 0);
                        if (bells.length) { dayMap.set(Number(dt.day_number || 0), bells); flat.push(...bells); }
                    });
                    if (dayMap.size) byId.set(Number(tt.id), dayMap);
                });
                if (!flat.length) return null;
                const result = { raw: list, byId, flat };
                bellsCache.set(key, result);
                return result;
            } catch (e) {
                return null;
            } finally {
                bellsInFlight.delete(key);
            }
        })();

        bellsInFlight.set(key, p);
        return p;
    }

    async function printFromAPI(options, storageData = {}, printWin = null) {
        const closeWithAlert = (msg) => {
            try { if (printWin && !printWin.closed) printWin.close(); } catch (e) {}
            meshToast(msg, 'error');
        };

        try {
            const apiBase = getApiBase();
            const auth = typeof getMeshAuthSession === 'function' ? await getMeshAuthSession() : null;
            if (!auth?.token) return closeWithAlert('Сессионный токен не найден. Обновите страницу.');

            let profileId = auth.profileId || '';
            if (!profileId && typeof getMeshSessionInfo === 'function') {
                const info = await getMeshSessionInfo({ apiBase, token: auth.token });
                profileId = info?.profileId || '';
            }
            const aid = typeof resolveMeshAcademicYearId === 'function'
                ? await resolveMeshAcademicYearId(auth.aid, { apiBase, token: auth.token, profileId })
                : String(auth.aid || '14');
            const activeTeacher = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(storageData) : storageData.activeTeacher) || 'Учитель';

            const headers = {
                authorization: `Bearer ${auth.token}`,
                ...(profileId ? { 'profile-id': String(profileId) } : {}),
                aid: String(aid),
                'x-mes-hostid': '9',
                'x-mes-roleid': '9',
                accept: 'application/json'
            };

            const now = new Date();
            const baseMon = new Date(now);
            baseMon.setDate(now.getDate() - ((now.getDay() || 7) - 1));

            let items = [];
            for (let attempt = 1; attempt <= 3; attempt++) {
                const mon = new Date(baseMon);
                mon.setDate(baseMon.getDate() + (attempt - 1) * 7);
                const sun = new Date(mon);
                sun.setDate(mon.getDate() + 6);
                const from = fmtIso(mon), to = fmtIso(sun);

                const url = `${apiBase}/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${aid}&teacher_id=${profileId}&from=${from}&to=${to}&with_group_class_subject_info=true&with_lesson_info=true&with_rooms_info=true&without_canceled_lesson=true&per_page=400`;
                const ecPromise = window.MeshEcApi?.loadSchedule({ apiBase, aid, teacherId: profileId, from, to, headers }).catch(() => []) || Promise.resolve([]);

                let res = await fetch(url, { headers: { ...headers, 'x-mes-subsystem': 'teacherweb' } });
                if (!res.ok) res = await fetch(url, { headers: { ...headers, 'x-mes-subsystem': 'journalw' } });

                const ecItems = await ecPromise;
                if (res.ok) {
                    const raw = await res.json();
                    const list = Array.isArray(raw) ? raw : (raw?.schedule_items || raw?.data || []);
                    items = [...list.filter(l => l && !l.cancelled && !l.is_canceled && !l.deleted_at), ...ecItems];
                } else {
                    items = ecItems;
                }

                console.log('[МЭШ][schedulePDF][API] Попытка загрузки недели #' + attempt, { from, to, foundLessons: items.length });
                if (items.length > 0) break;
            }

            if (!items.length) {
                return closeWithAlert('Уроки не найдены (проверено 3 недели подряд).');
            }

            const roomMap = new Map();
            items.forEach(l => {
                const rNum = l.room_number || l.room_name || l.room?.number || l.room?.name;
                if (l.room_id && rNum) roomMap.set(Number(l.room_id), String(rNum));
            });
            const missingRoomIds = [...new Set(items.filter(l => l.room_id && !roomMap.has(Number(l.room_id))).map(l => Number(l.room_id)))];
            if (missingRoomIds.length && window.MeshEcApi?.resolveRooms) {
                const resolvedRooms = await window.MeshEcApi.resolveRooms({ apiBase, roomIds: missingRoomIds, headers }).catch(() => new Map());
                resolvedRooms.forEach((v, k) => roomMap.set(k, v));
            }

            const bellIds = [...new Set(items.map(l => l.bell_timetable_id).filter(Boolean))];
            const bellsData = bellIds.length ? await fetchBellsTimetables(apiBase, bellIds, headers) : null;
            let fallbackBells = [];

            if (bellsData) {
                console.log('[МЭШ][schedulePDF][API] Расписание звонков получено из bells_timetables:', bellsData.raw);
            } else {
                console.log('[МЭШ][schedulePDF][FALLBACK] Используется резервное расписание звонков из профиля/дефолта');
                try {
                    if (window.MESH_AUTO_BELLS && window.MESH_AUTO_BELLS.length) {
                        fallbackBells = window.MESH_AUTO_BELLS;
                    } else {
                        const rawBells = storageData.profiles?.[activeTeacher]?.bellSchedule || storageData.globalBellSchedule || window.MESH_DEFAULT_BELLS || '';
                        fallbackBells = rawBells.split('\n').map(l => {
                            const m = l.match(/(?:(\d+)\s*урок\s*)?(\d{1,2}[:.]\d{2})/i);
                            return m ? { num: m[1] ? +m[1] : null, start: timeToMins(m[2]) } : null;
                        }).filter(Boolean);
                    }
                } catch (e) {}
            }

            const lessons = items.map((l, idx) => {
                const dNum = Number(l.day_number) || isoDayOfWeek(l.date || l.iso_date || l.iso_date_time);
                let sMins = 0;
                if (Array.isArray(l.time) && l.time.length >= 2) {
                    sMins = Number(l.time[0]) * 60 + Number(l.time[1]);
                } else if (l.iso_date_time) {
                    const dt = new Date(l.iso_date_time);
                    if (!Number.isNaN(dt.getTime())) sMins = dt.getHours() * 60 + dt.getMinutes();
                }

                const isEc = Boolean(l.is_extracurricular);
                let matchedBell = null;
                const findClosestBell = (list, mins, tol = 18) => {
                    if (!mins || !list?.length) return null;
                    let best = null, bestDiff = Infinity;
                    for (const b of list) {
                        const diff = Math.abs(b.start - mins);
                        if (diff <= tol && diff < bestDiff) { best = b; bestDiff = diff; }
                    }
                    return best;
                };
                if (bellsData) {
                    const dayMap = bellsData.byId.get(Number(l.bell_timetable_id));
                    const dayBells = dayMap?.get(dNum) || dayMap?.values().next().value || bellsData.flat;
                    if (!isEc && l.study_ordinal && dayBells?.length) {
                        matchedBell = dayBells.find(b => b.num === Number(l.study_ordinal));
                    }
                    if (!matchedBell && sMins) {
                        matchedBell = findClosestBell(dayBells, sMins, 18) || findClosestBell(bellsData.flat, sMins, 18);
                    }
                    if (!matchedBell && sMins && bellsData.flat?.length) {
                        const sorted = [...bellsData.flat].sort((a, b) => a.start - b.start);
                        if (sMins < sorted[0].start) matchedBell = { num: 1, start: sMins, duration: 40 };
                        else if (sMins > sorted[sorted.length - 1].start) matchedBell = { num: sorted[sorted.length - 1].num + 1, start: sMins, duration: 40 };
                    }
                } else if (sMins && fallbackBells.length) {
                    matchedBell = findClosestBell(fallbackBells, sMins, 18);
                }

                const rawGroup = String(l.group_name || l.group?.name || '').trim();
                const rawClassUnit = String(l.class_unit_name || l.class_unit?.name || '').trim();
                const rawRoom = String(l.room_number || l.room_name || l.room?.number || l.room?.name || roomMap.get(Number(l.room_id)) || '').replace(/^(каб\.?|кабинет)\s*/i, '').trim();
                const isNdo = !isEc && NDO_KEYS.some(kw => rawGroup.toLowerCase().includes(kw) || rawRoom.toLowerCase().includes(kw));

                let className = rawClassUnit || rawGroup;
                if (!isNdo && !rawClassUnit && rawGroup) {
                    const mCls = rawGroup.match(/\b\d{1,2}[-_ ]?[А-Яа-яA-Za-z]?\d*\b/);
                    if (mCls) className = mCls[0].replace('_', '-').replace(/\s+/g, '');
                }

                const rawSub = String(l.subject_name || l.subject?.name || '').trim();
                const finalStart = sMins || matchedBell?.start || 0;
                return {
                    lesson_number: isEc
                        ? Number(matchedBell?.num || l.lesson_number || l.ec_ordinal || (idx + 1))
                        : Number(l.study_ordinal || l.lesson_number || matchedBell?.num || (idx + 1)),
                    day_number: dNum,
                    class_unit_name: className,
                    group_name: rawGroup || className,
                    subject_name: rawSub,
                    cabinet: isNdo ? '' : rawRoom,
                    time: [Math.floor(finalStart / 60), finalStart % 60],
                    duration: Number(l.duration || matchedBell?.duration || 40),
                    time_is_ndo: isNdo,
                    is_extracurricular: isEc
                };
            });

            generateGridPrintView(lessons, activeTeacher, options, printWin);
        } catch (e) {
            console.log('[МЭШ][schedulePDF][API] Ошибка формирования расписания:', { error: e?.message || String(e) });
            closeWithAlert(`Ошибка загрузки расписания: ${e?.message || e}`);
        }
    }

    function generateGridPrintView(lessons, teacherName, { showSubject, showCabinet, showNdo }, existingWin = null) {
        const filtered = showNdo ? lessons : lessons.filter(l => !l.time_is_ndo);
        const daysToShow = [1, 2, 3, 4, 5];
        [6, 7].forEach(d => { if (filtered.some(l => l.day_number === d)) daysToShow.push(d); });
        
        const dayNames = ["", "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
        const grid = {}; 
        let maxNum = 0;

        filtered.forEach(l => {
            maxNum = Math.max(maxNum, l.lesson_number);
            if (!grid[l.lesson_number]) grid[l.lesson_number] = {};
            if (!grid[l.lesson_number][l.day_number]) grid[l.lesson_number][l.day_number] = [];
            grid[l.lesson_number][l.day_number].push(l);
        });

        const density = (maxNum + (showSubject ? 2 : 0) + (filtered.some(l => (l.class_unit_name.length + (showSubject ? (l.subject_name || '').length : 0)) > 30) ? 2 : 0) <= 5)
            ? "density-spacious" : (maxNum >= 10 ? "density-compact" : "density-comfortable");

        let rowsHtml = '', displayNum = 1;
        for (let i = 1; i <= maxNum; i++) {
            if (!daysToShow.some(d => grid[i]?.[d]?.length)) continue;
            const sample = daysToShow.flatMap(d => grid[i]?.[d] || []).find(l => !l.time_is_ndo) || daysToShow.flatMap(d => grid[i]?.[d] || [])[0];
            
            let timeStr = "";
            if (sample?.time) {
                const end = sample.time[0] * 60 + sample.time[1] + (sample.duration || 40);
                timeStr = `${String(sample.time[0]).padStart(2,'0')}:${String(sample.time[1]).padStart(2,'0')}-${String(Math.floor(end/60)).padStart(2,'0')}:${String(end%60).padStart(2,'0')}`;
            }

            rowsHtml += `<tr><td>${displayNum++}</td><td class="cell-time">${timeStr}</td>${daysToShow.map(d => {
                const cLs = grid[i]?.[d];
                if (!cLs?.length) return `<td class="cell-empty"></td>`;
                return `<td class="cell-lesson">${cLs.map((l, idx) => {
                    const c = l.class_unit_name || l.group_name || "", s = l.subject_name || "", cab = l.cabinet || "";
                    const cCls = c.length > 35 ? 'is-micro' : (c.length > 18 ? 'is-small' : '');
                    const sCls = s.length > 38 ? 'is-micro' : (s.length > 22 ? 'is-small' : '');
                    return `${idx > 0 ? '<div class="lesson-separator"></div>' : ''}
                        <div class="lesson-wrapper">
                            ${showSubject && s ? `<div class="subject-name ${sCls}">${s}</div>` : ''}
                            <div class="class-row"><span class="class-name ${cCls}">${c}</span>${showCabinet && cab ? `<span class="cabinet-name">${cab}</span>` : ''}</div>
                        </div>`;
                }).join('')}</td>`;
            }).join('')}</tr>`;
        }

        const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta name="color-scheme" content="light">
        <title>Расписание - ${teacherName}</title>
        <style>
            @page{size:landscape;margin:6mm 8mm}body{font-family:Arial,sans-serif;color:#000;background:#fff;margin:0;box-sizing:border-box}
            .header{text-align:center;margin-bottom:12px}h1{margin:0 0 6px;color:#2e7d32;font-size:24px;font-weight:700}
            .btn-print{background:#2e7d32;color:#fff;border:none;padding:8px 24px;cursor:pointer;border-radius:6px;font-size:14px;font-weight:700}
            table{width:100%;border-collapse:collapse;text-align:center;table-layout:fixed;background:#fff;margin:0 auto}
            th,td{border:1px solid #000;vertical-align:middle;word-wrap:break-word}th{background:#f0f0f0;font-weight:700;-webkit-print-color-adjust:exact}
            body.density-spacious{padding:15px}body.density-spacious h1{font-size:26px}body.density-spacious th{padding:10px 5px;font-size:15px}body.density-spacious td{padding:14px 6px}body.density-spacious .class-name{font-size:22px}body.density-spacious .subject-name,.density-spacious .cell-time{font-size:15px}body.density-spacious .cabinet-name{font-size:12px}body.density-spacious .col-num{width:45px}body.density-spacious .col-time{width:110px}
            body.density-comfortable{padding:10px}body.density-comfortable h1{font-size:22px}body.density-comfortable th{padding:6px 4px;font-size:13px}body.density-comfortable td{padding:7px 4px}body.density-comfortable .class-name{font-size:17px}body.density-comfortable .subject-name,.density-comfortable .cell-time{font-size:13px}body.density-comfortable .cabinet-name{font-size:11px}body.density-comfortable .col-num{width:40px}body.density-comfortable .col-time{width:100px}
            body.density-compact{padding:5px}body.density-compact h1{font-size:18px}body.density-compact th{padding:4px;font-size:12px}body.density-compact td{padding:3px 4px}body.density-compact .class-name{font-size:14px}body.density-compact .subject-name{font-size:11px}body.density-compact .cabinet-name{font-size:10px}body.density-compact .cell-time{font-size:12px}body.density-compact .col-num{width:35px}body.density-compact .col-time{width:90px}
            .class-name.is-small{font-size:11px!important;line-height:1.1!important}.subject-name.is-small{font-size:10px!important;line-height:1.1!important}
            .class-name.is-micro{font-size:9.5px!important;line-height:1.05!important}.subject-name.is-micro{font-size:9px!important;line-height:1.05!important}
            .lesson-wrapper{display:flex;flex-direction:column;gap:2px;align-items:center;justify-content:center;width:100%}
            .subject-name{font-weight:400;color:#444;line-height:1.15;word-break:break-word}
            .class-row{position:relative;display:flex;align-items:center;justify-content:center;width:100%;box-sizing:border-box}
            .class-name{font-weight:700;color:#000;line-height:1.15;word-break:break-word;text-align:center}
            .cabinet-name{position:absolute;right:0;top:50%;transform:translateY(-50%);font-weight:700;color:#333;border:1px solid #ccc;padding:0 3px;border-radius:3px;background:#f9f9f9;white-space:nowrap;-webkit-print-color-adjust:exact}
            .lesson-separator{border-top:1px dashed #ccc;margin:3px 0;width:100%}.cell-time{font-weight:700;white-space:nowrap}
            @media print{.btn-print,h1{display:none!important}.header{margin-bottom:8px!important}.header::after{content:"📅 Расписание: " attr(data-teacher);font-size:20px;font-weight:700;display:block;text-align:center}}
        </style></head><body class="${density}">
            <div class="header" data-teacher="${teacherName}"><h1>📅 Расписание: ${teacherName}</h1><button id="msh-print-btn" class="btn-print" type="button">🖨️ Напечатать</button></div>
            <table><thead><tr><th class="col-num">№</th><th class="col-time">Время</th>${daysToShow.map(d => `<th>${dayNames[d]}</th>`).join('')}</tr></thead><tbody>${rowsHtml}</tbody></table>
        </body></html>`;

        const attachPrint = (w) => {
            if (!w) return;
            const doBind = () => {
                try {
                    const btn = w.document?.querySelector('#msh-print-btn') || w.document?.querySelector('.btn-print');
                    if (btn && !btn._mshBound) {
                        btn._mshBound = true;
                        btn.onclick = (e) => {
                            e.preventDefault();
                            w.focus();
                            w.print();
                        };
                    }
                } catch (e) {}
            };
            doBind();
            w.onload = doBind;
            w.addEventListener?.('load', doBind);
            try {
                w.addEventListener?.('keydown', (e) => {
                    if ((e.ctrlKey || e.metaKey) && (e.key === 'p' || e.key === 'P' || e.key === 'з' || e.key === 'З')) {
                        e.preventDefault();
                        w.focus();
                        w.print();
                    }
                });
            } catch (e) {}
        };

        const win = existingWin || window.open('', '_blank');
        if (win && win.document) {
            win.document.open();
            win.document.write(html);
            win.document.close();
            win.document.title = `Расписание - ${teacherName}`;
            attachPrint(win);
        }
    }
})();